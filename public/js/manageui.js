/*
 * NetLab - หน้าตั้งค่าของการดูแลอุปกรณ์
 * Router และ Switch: ผู้ใช้และรหัส, เข้าจากเครื่องอื่น (SSH/Telnet/AAA), Syslog NTP SNMP, บันทึก
 * Server: AAA, รับบันทึกและเวลา, ไฟล์ (TFTP/SFTP)
 * app.js เรียก NL.manageUi({...ตัวช่วย}) ครั้งเดียว แล้วได้ฟังก์ชันวาดแต่ละหน้า (dev, body)  กติกาทั้งหมดอยู่ใน manage.js
 */
(() => {
  'use strict';

  const NL = window.NL;
  const { Mgmt } = NL;

  NL.manageUi = ({ net, sim, el, toast, dropdown, smallButton, wideTable, gridForm, serviceToggle, refresh }) => {
    const note = (text) => el('p', { className: 'muted dialog-foot', textContent: text });
    const title = (text) => el('h4', { className: 'section-title', textContent: text });
    const plain = (text) => el('p', { className: 'muted', textContent: text });
    const WARNING = 'รหัสในแล็บเก็บเป็นข้อความธรรมดาและติดไปกับไฟล์ที่ส่งออก อย่าใช้รหัสจริงของคุณ';
    const ON_OFF = [['off', 'ปิด'], ['on', 'เปิด']];

    /** แก้หลายหัวข้อพร้อมกัน ถ้าหัวข้อใดผิดจะไม่บันทึกเลย คืนข้อความผิดพลาด หรือ ''  steps = [[key, คำ, ลบ]] */
    function apply(dev, steps, done) {
      const before = { mgmt: dev.mgmt, gateway: dev.gateway };
      const draft = { id: dev.id, type: dev.type, ...before };
      const quiet = { updateDevice: (id, patch) => Object.assign(draft, patch) };
      try {
        for (const [key, words, remove] of steps) Mgmt.edit(quiet, draft, key, words, remove);
      } catch (err) {
        return err.message;
      }
      net.updateDevice(dev.id, { mgmt: draft.mgmt, ...(dev.type === 'switch' ? { gateway: draft.gateway } : {}) });
      toast(done || 'บันทึกแล้ว', 'ok');
      refresh();
      return '';
    }
    /** ช่องว่าง = ลบค่า */
    const setOrClear = (key, value) => [key, value ? [value] : [], !value];
    const splitIps = (value) => value.split(/[\s,]+/).filter(Boolean);
    const replaceAll = (key, value) => [[key, [], true], ...splitIps(value).map((ip) => [key, [ip]])];
    const fill = (form, values) => {
      for (const [key, value] of Object.entries(values)) form.elements[key].value = value;
    };

    /* ---------- ผู้ใช้และรหัส ---------- */
    function renderUsers(dev, body) {
      const m = dev.mgmt;
      body.append(note(WARNING));
      if (m.users.length) {
        body.append(wideTable(['ชื่อผู้ใช้', 'สิทธิ์', 'รหัส', ''], m.users.map((x) => [
          x.name, x.level === 15 ? '15 ตั้งค่าได้' : '1 ดูอย่างเดียว', x.secret, smallButton('ลบ', () => apply(dev, [['user', [x.name], true]], 'ลบผู้ใช้แล้ว'), true),
        ])));
      } else body.append(plain('ยังไม่มีผู้ใช้ในเครื่องนี้'));
      body.append(title('เพิ่มผู้ใช้'));
      const [form, error] = gridForm([
        ['name', 'ชื่อผู้ใช้', 'admin'], ['pass', 'รหัส', 'lab123'],
        ['level', 'สิทธิ์', '', dropdown([['15', '15 ตั้งค่าได้'], ['1', '1 ดูอย่างเดียว']], '15', 'สิทธิ์')],
      ], 'เพิ่มผู้ใช้', (v) => apply(dev, [['user', [v.name, v.level, v.pass]]], 'เพิ่มผู้ใช้แล้ว'));
      form.id = 'mg-user';
      body.append(form, error, title('รหัส enable และข้อความก่อนเข้า'));
      const [more, moreError] = gridForm([['secret', 'รหัส enable', 'ว่าง = ไม่ถามรหัส'], ['banner', 'ข้อความก่อนเข้า', 'เฉพาะผู้ดูแลเท่านั้น']], 'บันทึก', (v) => (
        apply(dev, [setOrClear('secret', v.secret), ['banner', v.banner ? [v.banner] : [], !v.banner]])));
      more.id = 'mg-secret';
      fill(more, { secret: m.secret, banner: m.banner });
      body.append(more, moreError, note('ผู้ใช้ใส่ชื่อเดิมซ้ำเพื่อเปลี่ยนรหัส ส่วนรหัส enable ต้องมีเมื่อเข้าจากเครื่องอื่นด้วยผู้ใช้ระดับ 1'));
    }

    /* ---------- เข้าจากเครื่องอื่น ---------- */
    function renderRemote(dev, body) {
      const m = dev.mgmt;
      const ips = net.ownIps(dev);
      const wantsSsh = ['ssh', 'all'].includes(m.transport);
      const problem = !ips.length
        ? dev.type === 'switch' ? 'Switch นี้ยังไม่มี IP ให้ตั้งที่แท็บเพิ่มเติม เลือก Layer 3 (ไม่ต้องเปิด Layer 3 ก็ได้)' : 'ยังไม่มี IP ที่พอร์ตใด'
        : wantsSsh ? Mgmt.sshProblem(dev) : '';
      const ways = [...(wantsSsh && !Mgmt.sshProblem(dev) ? [`ssh ${(m.users[0] || { name: 'admin' }).name}@${ips[0]}`] : []), ...(Mgmt.takesTelnet(dev) ? [`telnet ${ips[0]}`] : [])];
      if (m.transport === 'none') body.append(plain('ตอนนี้เข้าได้จากหน้าคำสั่งของเครื่องนี้เท่านั้น'));
      else if (problem) body.append(el('p', { className: 'form-error', textContent: problem }));
      if (m.transport !== 'none' && ips.length && ways.length) body.append(plain(`ลองจากเครื่องอื่น: ${ways.join(' หรือ ')}`));
      const [form, error] = gridForm([
        ['transport', 'ให้เข้าด้วย', '', dropdown([['none', 'ไม่ให้เข้า'], ['ssh', 'SSH (เข้ารหัส)'], ['telnet', 'Telnet (ไม่เข้ารหัส)'], ['all', 'ทั้งสองแบบ']], m.transport, 'ให้เข้าด้วย')],
        ['login', 'ตรวจผู้ใช้ด้วย', '', dropdown([['password', 'รหัสเดียวของสาย vty'], ['local', 'ผู้ใช้ในเครื่อง'], ['aaa', 'AAA Server']], m.login, 'ตรวจผู้ใช้ด้วย')],
        ['password', 'รหัสของสาย vty', 'ใช้เมื่อเลือกรหัสเดียว'],
        ['domain', 'ชื่อโดเมน', 'lab.local'],
        ['key', 'กุญแจ SSH', '', dropdown([['off', 'ยังไม่สร้าง'], ['on', 'สร้างแล้ว']], m.key ? 'on' : 'off', 'กุญแจ SSH')],
        ...(dev.type === 'switch' && !dev.layer3 ? [['gateway', 'Default Gateway', '192.168.1.254']] : []),
      ], 'บันทึก', (v) => apply(dev, [
        ['transport', [v.transport]], ['login', [v.login]], setOrClear('password', v.password), setOrClear('domain', v.domain), ['key', [], v.key !== 'on'],
        ...(v.gateway === undefined ? [] : [setOrClear('gateway', v.gateway)]),
      ]));
      form.id = 'mg-remote';
      fill(form, { password: m.password, domain: m.domain, ...(form.elements.gateway ? { gateway: dev.gateway } : {}) });
      body.append(form, error, title('AAA Server'));
      const [aaa, aaaError] = gridForm([
        ['proto', 'แบบ', '', dropdown([['radius', 'RADIUS (udp 1812)'], ['tacacs', 'TACACS+ (tcp 49)']], m.aaa.proto, 'แบบของ AAA')],
        ['host', 'IP ของ Server', '192.168.1.10'], ['shared', 'กุญแจร่วม', 'ต้องตรงกับที่ Server'],
        ['fallback', 'ถ้า Server ไม่ตอบ', '', dropdown([['local', 'ใช้ผู้ใช้ในเครื่อง'], ['only', 'ไม่ให้เข้า']], m.aaa.fallback ? 'local' : 'only', 'ถ้า Server ไม่ตอบ')],
      ], 'บันทึก', (v) => apply(dev, [['aaa', [v.proto, v.fallback]], setOrClear('aaahost', v.host), setOrClear('aaakey', v.shared)]));
      aaa.id = 'mg-aaa';
      fill(aaa, { host: m.aaa.host, shared: m.aaa.key });
      body.append(aaa, aaaError, note('มีผลเมื่อเลือกตรวจผู้ใช้ด้วย AAA Server ถ้า Server ตอบว่ารหัสผิดจะไม่ไปดูผู้ใช้ในเครื่องต่อ'));
    }

    /* ---------- Syslog NTP SNMP ---------- */
    function renderMonitor(dev, body) {
      const m = dev.mgmt;
      body.append(plain(`เวลาของเครื่อง: ${Mgmt.clockText(dev)} ${dev.clock.from ? `(จาก ${dev.clock.from})` : '(ยังไม่ได้เทียบเวลา)'}`));
      const [form, error] = gridForm([
        ['log', 'Syslog Server', '192.168.1.10'],
        ['level', 'ส่งตั้งแต่ระดับ', '', dropdown(Mgmt.SEVERITY.map((x, i) => [String(i), `${i} ${x}`]), String(m.logLevel), 'ส่งตั้งแต่ระดับ')],
        ['ntp', 'NTP Server', '192.168.1.10'],
        ['ro', 'SNMP อ่านอย่างเดียว', 'ว่าง = ปิด'], ['rw', 'SNMP อ่านและแก้', 'ว่าง = ปิด'], ['trap', 'ส่ง SNMP Trap ไปที่', '192.168.1.10'],
      ], 'บันทึก', (v) => apply(dev, [
        ...replaceAll('log', v.log), ['loglevel', [v.level]], ...replaceAll('ntp', v.ntp), setOrClear('snmpro', v.ro), setOrClear('snmprw', v.rw), ...replaceAll('trap', v.trap),
      ]));
      form.id = 'mg-monitor';
      fill(form, { log: m.logHosts.join(', '), ntp: m.ntp.join(', '), ro: m.snmpRo, rw: m.snmpRw, trap: m.trapHosts.join(', ') });
      body.append(form, error, note('ช่อง Server ใส่ได้หลาย IP คั่นด้วยจุลภาค ระดับยิ่งน้อยยิ่งสำคัญ ส่วน Community ของ SNMP ส่งไปแบบไม่เข้ารหัส'));
      if (dev.mgmt.ntp.length) {
        body.append(smallButton('เทียบเวลาตอนนี้', async () => {
          const from = await sim.syncClock(dev);
          toast(from ? `ได้เวลาจาก ${from} แล้ว` : 'ไม่มี NTP Server ตอบ', from ? 'ok' : 'error');
          refresh();
        }));
      }
    }

    /* ---------- บันทึกในเครื่อง ---------- */
    function renderLogs(dev, body) {
      if (!dev.logs.length) body.append(plain('ยังไม่มีบันทึก จะจดเมื่อพอร์ตขึ้นหรือลง มีคนเข้าเครื่อง หรือมีการตั้งค่าผ่านหน้าคำสั่ง'));
      else {
        body.append(wideTable(['เวลา', 'ระดับ', 'ข้อความ'], [...dev.logs].reverse().map((x) => [x.at, `${x.sev} ${Mgmt.SEVERITY[x.sev]}`, x.text])));
        body.append(smallButton('ล้างบันทึก', () => {
          dev.logs.length = 0;
          refresh();
        }));
      }
      body.append(note('เก็บล่าสุด 100 รายการและหายเมื่อเปิดแล็บใหม่ เวลาที่มี * คือยังไม่ได้เทียบกับ NTP Server'));
    }

    /* ---------- Server: AAA ---------- */
    const save = (dev) => {
      net.updateDevice(dev.id, {});
      refresh();
    };
    function renderAaa(dev, body) {
      const service = dev.services.aaa;
      body.append(serviceToggle('เปิดบริการ AAA (ตอบทั้ง RADIUS และ TACACS+)', service, dev), note(WARNING));
      if (service.on && !service.key) body.append(el('p', { className: 'form-error', textContent: 'ยังไม่ได้ตั้งกุญแจร่วม Server จึงยังไม่ตอบใคร' }));
      const [form, error] = gridForm([['shared', 'กุญแจร่วม', 'ต้องตรงกับที่ Router และ Switch']], 'บันทึก', (v) => {
        if (v.shared && !Mgmt.isToken(v.shared)) return 'กุญแจต้องเป็นตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง';
        service.key = v.shared;
        save(dev);
        toast('บันทึกแล้ว', 'ok');
        return '';
      });
      form.id = 'mg-aaakey';
      form.elements.shared.value = service.key;
      body.append(form, error, title('ผู้ใช้กลาง'));
      if (service.users.length) {
        body.append(wideTable(['ชื่อผู้ใช้', 'สิทธิ์', 'รหัส', ''], service.users.map((x) => [
          x.name, x.level === 15 ? '15 ตั้งค่าได้' : '1 ดูอย่างเดียว', x.secret,
          smallButton('ลบ', () => {
            service.users = service.users.filter((y) => y !== x);
            save(dev);
          }, true),
        ])));
      } else body.append(plain('ยังไม่มีผู้ใช้'));
      const [add, addError] = gridForm([
        ['name', 'ชื่อผู้ใช้', 'admin'], ['pass', 'รหัส', 'lab123'], ['level', 'สิทธิ์', '', dropdown([['15', '15 ตั้งค่าได้'], ['1', '1 ดูอย่างเดียว']], '15', 'สิทธิ์')],
      ], 'เพิ่มผู้ใช้', (v) => {
        if (!Mgmt.isToken(v.name) || !Mgmt.isToken(v.pass)) return 'ชื่อและรหัสต้องเป็นตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง';
        const others = service.users.filter((x) => x.name !== v.name);
        if (others.length >= Mgmt.USER_MAX) return `มีผู้ใช้ได้ไม่เกิน ${Mgmt.USER_MAX} คน`;
        service.users = [...others, { name: v.name, secret: v.pass, level: Number(v.level) }];
        save(dev);
        return '';
      });
      add.id = 'mg-aaauser';
      body.append(add, addError);
    }

    /* ---------- Server: รับบันทึกและเวลา ---------- */
    function renderInbox(dev, body) {
      body.append(serviceToggle('รับบันทึก (Syslog และ SNMP Trap)', dev.services.syslog, dev), serviceToggle('เปิดบริการบอกเวลา (NTP)', dev.services.ntp, dev));
      if (!dev.inbox.length) body.append(plain('ยังไม่มีบันทึกเข้ามา'));
      else {
        body.append(wideTable(['เวลาที่ได้รับ', 'จาก', 'ชนิด', 'ระดับ', 'เวลาที่อุปกรณ์บอก', 'ข้อความ'], [...dev.inbox].reverse().map((x) => [x.got, `${x.from} (${x.ip})`, x.kind, String(x.sev), x.at, x.text])));
        body.append(smallButton('ล้างบันทึก', () => {
          dev.inbox.length = 0;
          refresh();
        }));
      }
      body.append(note('บันทึกอยู่จนกว่าจะเปิดแล็บใหม่ ถ้าเวลาที่อุปกรณ์บอกมี * ให้ตั้ง NTP ที่อุปกรณ์นั้น'));
    }

    /* ---------- Server: ไฟล์ ---------- */
    function renderFiles(dev, body) {
      const store = dev.services.files;
      const toggle = (key, label) => {
        const pick = dropdown(ON_OFF, store[key] ? 'on' : 'off', label);
        return [key, label, '', pick];
      };
      const [form, error] = gridForm([
        toggle('tftp', 'TFTP (ไม่มีรหัส)'), toggle('sftp', 'SFTP (เข้ารหัส)'), toggle('ftp', 'FTP (ไม่เข้ารหัส)'), ['user', 'ผู้ใช้ SFTP/FTP', 'backup'], ['pass', 'รหัส SFTP/FTP', 'lab123'],
      ], 'บันทึก', (v) => {
        if ([v.user, v.pass].some((x) => x && !Mgmt.isToken(x))) return 'ชื่อและรหัสต้องเป็นตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง';
        if ((v.sftp === 'on' || v.ftp === 'on') && (!v.user || !v.pass)) return 'SFTP และ FTP ต้องมีชื่อผู้ใช้และรหัส';
        Object.assign(store, { tftp: v.tftp === 'on', sftp: v.sftp === 'on', ftp: v.ftp === 'on', user: v.user, secret: v.pass });
        save(dev);
        toast('บันทึกแล้ว', 'ok');
        return '';
      });
      form.id = 'mg-files';
      fill(form, { user: store.user, pass: store.secret });
      body.append(form, error, title('ไฟล์ใน Server'));
      if (!store.files.length) body.append(plain('ยังไม่มีไฟล์'));
      for (const x of store.files) {
        body.append(el('details', { className: 'mg-file' }, [
          el('summary', { textContent: `${x.name} (${x.text.length} ไบต์)` }), el('pre', { className: 'mono', textContent: x.text }),
          smallButton('ลบไฟล์', () => {
            store.files = store.files.filter((y) => y !== x);
            save(dev);
          }, true),
        ]));
      }
      const ip = dev.ip || '<ip>';
      body.append(note(`เก็บ Config ของ Router หรือ Switch ด้วย copy running-config tftp://${ip}/r1.cfg หรือ sftp://${store.user || 'backup'}@${ip}/r1.cfg และนำกลับด้วย copy tftp://${ip}/r1.cfg running-config`));
    }

    return { renderUsers, renderRemote, renderMonitor, renderLogs, renderAaa, renderInbox, renderFiles };
  };
})();
