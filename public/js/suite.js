/*
 * NetLab - ชุดทดสอบ
 * รายการทดสอบที่เก็บไปกับไฟล์แล็บและรันซ้ำได้ แต่ละข้อบอกว่าควรสำเร็จหรือควรไม่สำเร็จ
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก apps.js  หน้าต่างอยู่ใน appsui.js
 *
 * net.tests = [{name, items: [{kind, from, to, port, expect}]}]  from = id ของอุปกรณ์
 * to = id ของอุปกรณ์ (ping, mail, ftp) หรือชื่อหรือ IP (web, https, dns)  port ใช้เฉพาะ web
 */
'use strict';

(function () {
  const NL = window.NL;
  const SET_MAX = 8;
  const ITEM_MAX = 40;

  // target: device = เลือกอุปกรณ์, text = พิมพ์ชื่อหรือ IP
  const KINDS = {
    ping: { label: 'Ping', target: 'device' },
    web: { label: 'เปิดเว็บ (HTTP)', target: 'text' },
    https: { label: 'เปิดเว็บ (HTTPS)', target: 'text' },
    dns: { label: 'ถาม DNS', target: 'text' },
    mail: { label: 'ส่งและรับอีเมล', target: 'device' },
    ftp: { label: 'เข้า FTP', target: 'device' },
  };

  const words = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

  /** ตรวจหนึ่งข้อ คืนข้อที่สะอาดแล้ว หรือ null */
  function cleanItem(x) {
    const kind = x && typeof x === 'object' && KINDS[x.kind] ? x.kind : '';
    const [from, to] = [words(x && x.from, 100), words(x && x.to, 100)];
    if (!kind || !from || !to || /\s/.test(from + to)) return null;
    return { kind, from, to, port: kind === 'web' ? NL.validPort(x.port) || 80 : 0, expect: x.expect === 'fail' ? 'fail' : 'ok' };
  }

  /** ค่าจากไฟล์แล็บ ข้ามข้อที่ผิดรูปแบบ */
  function clean(value) {
    return (Array.isArray(value) ? value : []).filter((x) => x && typeof x === 'object').slice(0, SET_MAX).map((x, i) => ({
      name: words(x.name, 40) || `ชุดที่ ${i + 1}`,
      items: (Array.isArray(x.items) ? x.items : []).map(cleanItem).filter(Boolean).slice(0, ITEM_MAX),
    }));
  }

  /** ข้อความของหนึ่งข้อ */
  function label(net, item) {
    const name = (id) => (net.devices.get(id) || { name: '(เครื่องถูกลบแล้ว)' }).name;
    const to = KINDS[item.kind].target === 'device' ? name(item.to) : item.to;
    return `${name(item.from)} ${{
      ping: `Ping ไป ${to}`, web: `เปิด http://${to}${item.port === 80 ? '' : `:${item.port}`}`, https: `เปิด https://${to}`, dns: `ถามชื่อ ${to}`, mail: `ส่งอีเมลถึง ${to}`, ftp: `เข้า FTP ของ ${to}`,
    }[item.kind]}`;
  }

  /** ลองจริงหนึ่งข้อบน sim ที่ให้มา คืน {ok, text}  ok = ทำสำเร็จ (ยังไม่เทียบกับที่คาดไว้) */
  async function attempt(sim, item) {
    const { net } = sim;
    const from = net.devices.get(item.from);
    const to = KINDS[item.kind].target === 'device' ? net.devices.get(item.to) : null;
    if (!from || (KINDS[item.kind].target === 'device' && !to)) return { ok: false, broken: true, text: 'เครื่องในข้อนี้ถูกลบแล้ว' };
    if (!NL.isHost(from)) return { ok: false, broken: true, text: 'ต้นทางต้องเป็น PC, Laptop หรือ Server' };
    if (item.kind === 'ping') {
      const ip = to.ip || net.ownIps(to)[0];
      if (!from.ip || !ip) return { ok: false, text: `${from.ip ? to.name : from.name} ยังไม่มี IP` };
      for (let i = 0; i < 2; i++) { // ครั้งแรกอาจหมดเวลาเพราะ ARP เหมือนของจริง
        if ((await sim.pingOnce(from, ip, i + 1, 'suite' + Math.random())).ok) return { ok: true, text: `ได้คำตอบจาก ${ip}` };
      }
      return { ok: false, text: `ไม่ได้คำตอบจาก ${ip}` };
    }
    if (item.kind === 'dns') {
      const found = await sim.resolveName(from, item.to);
      return found.ip ? { ok: true, text: `ได้ ${found.ip}` } : { ok: false, text: found.error };
    }
    if (item.kind === 'web' || item.kind === 'https') {
      const page = await sim.httpGet(from, item.to, item.kind === 'https' ? NL.HTTPS_PORT : item.port, item.kind === 'https');
      return page.ok ? { ok: true, text: `ได้หน้าเว็บ “${page.title}”` } : { ok: false, text: page.error };
    }
    if (item.kind === 'ftp') {
      if (!to.services) return { ok: false, broken: true, text: 'ปลายทางต้องเป็น Server' };
      const { user, secret } = to.services.files;
      if (!to.ip) return { ok: false, text: `${to.name} ยังไม่มี IP` };
      const done = await sim.ftp(from, { host: to.ip, user, pass: secret }, 'list');
      return done.error ? { ok: false, text: done.error } : { ok: true, text: `เห็นไฟล์ ${done.names.length} รายการ` };
    }
    if (!to.email || !to.email.address) return { ok: false, text: `${to.name} ยังไม่ได้ตั้งบัญชีอีเมล` };
    const subject = 'ทดสอบ ' + Math.random().toString(36).slice(2, 8);
    const sent = await sim.sendMail(from, to.email.address, subject, 'จดหมายจากชุดทดสอบ');
    if (sent.error) return { ok: false, text: sent.error };
    await sim.mailSettled();
    const got = await sim.fetchMail(to);
    if (got.error) return { ok: false, text: `ส่งได้ แต่ ${to.name} รับไม่ได้: ${got.error}` };
    if (got.letters.some((x) => x.subject === subject)) return { ok: true, text: `${to.email.address} ได้รับจดหมายแล้ว` };
    const back = from.email.address ? await sim.fetchMail(from) : {};
    const bounce = (back.letters || []).find((x) => x.bounce && x.subject.endsWith(subject));
    return { ok: false, text: bounce ? bounce.text : 'ส่งได้ แต่จดหมายไปไม่ถึงผู้รับ' };
  }

  /** สำเนาของแล็บสำหรับทดสอบ เพื่อไม่ให้กระทบแล็บที่เปิดอยู่ */
  function copyOf(net) {
    const copy = new NL.Network();
    copy.load(JSON.parse(JSON.stringify(net.toJSON())));
    copy.standby = new Map(net.standby);
    copy.refresh();
    return new NL.Simulator(copy);
  }

  /** รันทั้งชุดในสำเนา  onResult(ลำดับ, {ok, pass, text}) ถูกเรียกทีละข้อ */
  async function run(net, items, onResult) {
    const sim = copyOf(net);
    await sim.wifiReady(); // เครื่องที่ใช้ 802.1X ต้องยืนยันตัวตนในสำเนาก่อน
    const results = [];
    for (const [i, item] of items.entries()) {
      const result = await attempt(sim, item);
      const done = { ...result, pass: !result.broken && result.ok === (item.expect === 'ok') };
      results.push(done);
      if (onResult) onResult(i, done);
    }
    return results;
  }

  NL.Suite = { KINDS, SET_MAX, ITEM_MAX, clean, cleanItem, label, attempt, run };
})();
