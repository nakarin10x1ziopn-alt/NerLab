/*
 * NetLab Console
 * คำสั่งบน Router และ Switch: ดูสถานะ ทดสอบ และตั้งค่า ให้ผลเหมือนหน้าต่างตั้งค่าทุกอย่าง
 * NL.Console.run(ctx, raw, print)  ctx = {net, sim, dev, busy(work), refresh()}
 * ตัวคำสั่งเป็นรูปแบบของ NetLab เอง ส่วนโหมดแบบอุปกรณ์จริงอยู่ใน cli.js ซึ่งเรียกใช้คำสั่งจากไฟล์นี้
 */
'use strict';

(function () {
  const NL = window.NL;

  /** ข้อผิดพลาดที่ต้องแสดงให้ผู้ใช้เห็น */
  class Problem extends Error {}
  const fail = (text) => {
    throw new Problem(text);
  };

  /* ---------- อ่านค่าที่พิมพ์มา ---------- */
  const maskOf = (bits) => NL.ipToStr(bits ? (0xffffffff << (32 - bits)) >>> 0 : 0);
  const cleanIp = (value) => NL.ipToStr(NL.parseIp(value));
  const isSix = (value) => String(value || '').includes(':');

  /** แยก "ที่อยู่/ความยาว"  fallback = ความยาวเมื่อไม่ได้พิมพ์ (ไม่ใส่ = บังคับพิมพ์) */
  function splitPrefix(value, fallback) {
    const six = isSix(value);
    const [ip, bits = fallback, extra] = String(value || '').split('/');
    const size = Number(bits);
    if (extra !== undefined || bits === undefined || !/^\d{1,3}$/.test(String(bits)) || size > (six ? 128 : 32)) fail(`“${value || ''}” ต้องมีความยาว Prefix ต่อท้าย เช่น ${six ? '2001:db8:1::1/64' : '192.168.1.254/24'}`);
    if (six ? !NL.V6.normal(ip) : NL.parseIp(ip) === null) fail(`“${ip}” ไม่ใช่ที่อยู่ IP ที่ถูกต้อง`);
    return { six, ip: six ? NL.V6.normal(ip) : cleanIp(ip), bits: size };
  }

  function portIndex(dev, name) {
    const index = dev.ports.findIndex((p) => p.name === String(name || '').toLowerCase());
    if (index < 0) fail(`ไม่มีพอร์ต “${name || ''}” พอร์ตของเครื่องนี้คือ ${dev.ports[0].name} ถึง ${dev.ports[dev.ports.length - 1].name}`);
    return index;
  }

  /** ชื่อ SVI ของ Switch เช่น vlan10 คืนเลข VLAN */
  function sviVlan(name) {
    const hit = String(name || '').match(/^vlan(\d{1,4})$/);
    const vlan = hit ? Number(hit[1]) : 0;
    return vlan >= 1 && vlan <= 4094 ? vlan : fail('ต้องระบุเป็น vlan ตามด้วยเลข 1 ถึง 4094 เช่น vlan10');
  }

  const needLayer3 = (dev) => (dev.layer3 ? true : fail('Switch นี้ยังไม่ได้เปิด Layer 3 เปิดด้วย set layer3 on'));

  /** ชื่อทางเข้าออกของ Router เช่น lan1 หรือ lan1.10 คืน {port, vlan} */
  function ifaceOf(dev, name) {
    const [base, tag, extra] = String(name || '').split('.');
    const port = portIndex(dev, base);
    if (tag === undefined) return { port, vlan: 0 };
    if (dev.ports[port].radio) fail(`${base} เป็น Wi-Fi จึงแบ่ง Sub-interface ไม่ได้`);
    const vlan = Number(tag);
    if (extra !== undefined || !Number.isInteger(vlan) || vlan < 2 || vlan > 4094) fail('Sub-interface ต้องเป็นชื่อพอร์ตตามด้วย VLAN 2 ถึง 4094 เช่น lan1.10');
    return { port, vlan };
  }

  /** ช่องที่เก็บค่าของทางเข้าออก: ตัวพอร์ต หรือ Sub-interface ที่มีอยู่แล้ว */
  function slotOf(dev, name) {
    const at = ifaceOf(dev, name);
    if (!at.vlan) return dev.ports[at.port];
    return dev.ports[at.port].subs.find((x) => x.vlan === at.vlan) || fail(`ยังไม่มี ${name} สร้างก่อนด้วย set ip ${name} <ip>/<prefix>`);
  }

  /** ช่องที่เก็บค่าเสริมของทางเข้าออก ใช้ได้ทั้ง Router และ VLAN ของ Switch Layer 3 */
  function anySlot(dev, name) {
    if (/^tunnel/.test(String(name || ''))) return NL.Routing.tunnelSlot(dev, name) || fail(`ยังไม่มี ${name} สร้างด้วย set tunnel <เลข>`);
    if (dev.type !== 'switch') return slotOf(dev, name);
    const vlan = sviVlan(name);
    return dev.svis.find((x) => x.vlan === vlan) || fail(`vlan${vlan} ยังไม่ได้ตั้ง IP`);
  }

  const oneOf = (value, options, usage) => (options.includes(value) ? value : fail(`วิธีใช้: ${usage}`));

  function wholeNumber(value, low, high, label) {
    const n = Number(value);
    return /^\d+$/.test(String(value || '')) && n >= low && n <= high ? n : fail(`${label} ต้องเป็นเลข ${low} ถึง ${high}`);
  }

  /* ---------- พิมพ์ตาราง ---------- */
  /** คอลัมน์สุดท้ายไม่จัดช่อง จึงใส่ชื่ออุปกรณ์ภาษาไทยได้โดยตารางไม่เบี้ยว */
  function table(print, headers, rows) {
    const width = headers.map((h, i) => Math.max(h.length, ...rows.map((row) => String(row[i]).length)));
    for (const row of [headers, ...rows]) print(row.map((cell, i) => (i === row.length - 1 ? cell : String(cell).padEnd(width[i] + 2))).join('').trimEnd());
  }

  function peerText(net, dev, port) {
    if (dev.ports[port].radio) return `Wi-Fi ${net.airLinks(dev).length} clients`;
    const peer = net.peer(dev.id, port);
    return peer ? `${peer.dev.name} ${peer.dev.ports[peer.port].name}` : '-';
  }

  const cidr = (ip, bits) => (bits === 0 ? 'any' : `${ip}/${bits}`);
  const ruleText = (dev, rule, six) => {
    const src = six ? cidr(rule.src, rule.srcPrefix) : cidr(rule.src, NL.prefixLength(rule.srcMask));
    const dst = six ? cidr(rule.dst, rule.dstPrefix) : cidr(rule.dst, NL.prefixLength(rule.dstMask));
    const where = rule.port < 0 ? '' : ` in ${dev.ports[rule.port].name}${rule.vlan ? '.' + rule.vlan : ''}`;
    return `${rule.action} ${rule.proto} from ${src} to ${dst}${where}`;
  };

  /* ---------- บันทึกค่า ---------- */
  /** ค่า IP เปลี่ยน ตารางที่ทุกเครื่องจำไว้ใช้ไม่ได้แล้ว */
  function saveAddress({ net, dev }) {
    for (const d of net.devices.values()) d.arp.clear();
    dev.nat.clear();
    dev.flows.clear();
    net.updateDevice(dev.id, {});
  }

  function setAddress(ctx, name, value) {
    const { net, dev } = ctx;
    if (/^tunnel/.test(name || '')) {
      anySlot(dev, name);
      return advanced('tunnel', false)(ctx, [name.slice(6), 'ip', value]);
    }
    const at = ifaceOf(dev, name);
    const port = dev.ports[at.port];
    const label = port.name + (at.vlan ? '.' + at.vlan : '');
    if (value === 'off') {
      if (at.vlan) {
        slotOf(dev, name);
        port.subs = port.subs.filter((x) => x.vlan !== at.vlan);
      } else port.ip = '';
      saveAddress(ctx);
      return at.vlan ? `ลบ ${label} แล้ว` : `ล้าง IPv4 ของ ${label} แล้ว`;
    }
    const { six, ip, bits } = splitPrefix(value);
    if (six) {
      const slot = slotOf(dev, name); // Sub-interface ต้องมี IPv4 ก่อน เพราะใช้ช่องเดียวกัน
      if (NL.V6.problem(ip)) fail(NL.V6.problem(ip));
      if (bits < 1) fail('ความยาว Prefix ต้องเป็นเลข 1 ถึง 128');
      const twin = net.ifaces6(dev).find((x) => !(x.port === at.port && x.vlan === at.vlan) && NL.V6.inside(ip, x.ip6, Math.min(bits, x.prefix6)));
      if (twin) fail(`อยู่วงเดียวกับ ${twin.name} แต่ละทางเข้าออกต้องอยู่คนละวง`);
      Object.assign(slot, { ip6: ip, prefix6: bits });
    } else {
      const mask = maskOf(bits);
      const wrong = NL.validateHostIp(ip, mask);
      if (wrong) fail(wrong);
      const clash = net.ifaces(dev).find((x) => x.ip && !(x.port === at.port && x.vlan === at.vlan) && NL.subnetsOverlap(x.ip, x.mask, ip, mask));
      if (clash) fail(`อยู่วงเดียวกับ ${clash.name} แต่ละทางเข้าออกต้องอยู่คนละวง`);
      if (!at.vlan) Object.assign(port, { ip, mask });
      else {
        const old = port.subs.find((x) => x.vlan === at.vlan) || { vlan: at.vlan, ip, mask, helper: '', nat: '' };
        port.subs = [...port.subs.filter((x) => x.vlan !== at.vlan), { ...old, ip, mask }].sort((a, b) => a.vlan - b.vlan);
      }
    }
    saveAddress(ctx);
    const owner = six ? null : net.ownerOfIp(ip, dev.id);
    return `ตั้ง ${label} เป็น ${ip}/${bits} แล้ว${owner ? ` แต่ IP นี้ซ้ำกับ ${owner.name}` : ''}`;
  }

  /** IP ของ VLAN บน Switch Layer 3 */
  function setSvi(ctx, name, value) {
    const { net, dev } = ctx;
    const vlan = sviVlan(name);
    const others = dev.svis.filter((x) => x.vlan !== vlan);
    if (value === 'off') {
      if (others.length === dev.svis.length) fail(`vlan${vlan} ยังไม่ได้ตั้ง IP`);
      dev.svis = others;
      saveAddress(ctx);
      return `ลบ IP ของ vlan${vlan} แล้ว`;
    }
    const { six, ip, bits } = splitPrefix(value);
    if (six) fail('Switch Layer 3 ยังใช้ IPv6 ไม่ได้');
    const mask = maskOf(bits);
    const wrong = NL.validateHostIp(ip, mask);
    if (wrong) fail(wrong);
    const clash = others.find((x) => NL.subnetsOverlap(x.ip, x.mask, ip, mask));
    if (clash) fail(`อยู่วงเดียวกับ vlan${clash.vlan} แต่ละ VLAN ต้องอยู่คนละวง`);
    const old = dev.svis.find((x) => x.vlan === vlan) || { vlan, ip, mask, helper: '' };
    dev.svis = [...others, { ...old, ip, mask }].sort((a, b) => a.vlan - b.vlan);
    saveAddress(ctx);
    const owner = net.ownerOfIp(ip, dev.id);
    return `ตั้ง vlan${vlan} เป็น ${ip}/${bits} แล้ว${owner ? ` แต่ IP นี้ซ้ำกับ ${owner.name}` : ''}${dev.layer3 ? '' : ' ใช้ดูแลเครื่องนี้ได้แล้ว ส่วนการส่งต่อข้าม VLAN จะใช้งานได้เมื่อ set layer3 on'}`;
  }

  function addRoute({ net, dev }, dest, via, ...options) {
    const at = options.indexOf('track');
    const track = at < 0 ? 0 : wholeNumber(options[at + 1], 1, 255, 'เลข IP SLA');
    if (at >= 0) options.splice(at, 2);
    const [word, value] = options;
    const { six, ip, bits } = splitPrefix(dest);
    if (six && dev.type === 'switch') fail('Switch Layer 3 ยังใช้ IPv6 ไม่ได้');
    if (word !== undefined && (word !== 'distance' || value === undefined)) fail('วิธีใช้: add route <วง>/<prefix> via <ip ของ Router ถัดไป> [distance <1-254>] [track <เลข IP SLA>]');
    if (six && (word || track)) fail('distance และ track ใช้ได้กับ IPv4 เท่านั้น');
    if (isSix(via) !== six) fail('วงปลายทางและ Next Hop ต้องเป็น IPv4 หรือ IPv6 เหมือนกัน');
    if (six) {
      const next = NL.V6.normal(via) || fail('Next Hop ไม่ถูกต้อง');
      if (net.ifaces6(dev).some((x) => x.ip6 === next)) fail('Next Hop ต้องเป็นของ Router ตัวถัดไป ไม่ใช่ของตัวเอง');
      if (!net.ifaces6(dev).some((x) => NL.V6.inside(next, x.ip6, x.prefix6))) fail('Next Hop ต้องอยู่วงเดียวกับพอร์ตใดพอร์ตหนึ่งของ Router นี้');
      const route = { dest: NL.V6.networkOf(ip, bits), prefix: bits, via: next };
      if (dev.routes6.some((x) => x.dest === route.dest && x.prefix === bits)) fail('มีเส้นทางไปวงนี้อยู่แล้ว ลบของเดิมก่อนด้วย remove route');
      net.updateDevice(dev.id, { routes6: [...dev.routes6, route] });
      return `เพิ่มเส้นทาง ${route.dest}/${bits} ผ่าน ${next} แล้ว`;
    }
    if (NL.parseIp(via) === null) fail('Next Hop ไม่ถูกต้อง');
    const next = cleanIp(via);
    const mask = maskOf(bits);
    if (net.ipsOf(dev).includes(next)) fail('Next Hop ต้องเป็นของ Router ตัวถัดไป ไม่ใช่ของตัวเอง');
    if (!net.ifaces(dev).some((x) => x.ip && NL.sameSubnet(x.ip, next, x.mask))) fail('Next Hop ต้องอยู่วงเดียวกับพอร์ตใดพอร์ตหนึ่งของ Router นี้');
    const distance = word ? wholeNumber(value, 1, 254, 'Distance') : 1;
    const route = { dest: NL.networkOf(ip, mask), mask, via: next, ...(distance > 1 ? { distance } : {}), ...(track ? { track } : {}) };
    const twin = dev.routes.find((x) => x.dest === route.dest && x.mask === mask && (x.via === next || (x.distance || 1) === distance));
    if (twin) fail(twin.via === next ? 'มีเส้นทางไปวงนี้อยู่แล้ว ลบของเดิมก่อนด้วย remove route' : `มีเส้นทางไปวงนี้อยู่แล้ว ลบของเดิมก่อนด้วย remove route หรือใส่ distance ให้ต่างกันเพื่อทำเป็นทางสำรอง`);
    net.updateDevice(dev.id, { routes: [...dev.routes, route] });
    return `เพิ่มเส้นทาง ${route.dest}/${bits} ผ่าน ${next} แล้ว${distance > 1 ? ` ระยะ ${distance}` : ''}${track ? ` ใช้เมื่อ IP SLA ${track} ผ่าน` : ''}`;
  }

  function removeRoute({ net, dev }, dest, word, via) {
    const { six, ip, bits } = splitPrefix(dest);
    if (six && dev.type === 'switch') fail('Switch Layer 3 ยังใช้ IPv6 ไม่ได้');
    const target = six ? NL.V6.networkOf(ip, bits) : NL.networkOf(ip, maskOf(bits));
    const key = six ? 'routes6' : 'routes';
    if (word !== undefined && (word !== 'via' || !via)) fail('วิธีใช้: remove route <วง>/<prefix> [via <ip ของ Router ถัดไป>]');
    const left = dev[key].filter((x) => x.dest !== target || (six ? x.prefix : NL.prefixLength(x.mask)) !== bits || (via && x.via !== via));
    if (left.length === dev[key].length) fail(`ไม่มี Static Route ไป ${target}/${bits}`);
    net.updateDevice(dev.id, { [key]: left });
    return `ลบเส้นทาง ${target}/${bits} แล้ว`;
  }

  const ACL_USAGE = (name) => `add ${name} permit|deny <ชนิด> from <วง หรือ any> to <วง หรือ any> [in <พอร์ต>]`;

  function addRule({ net, dev }, name, words) {
    const six = name === 'acl6';
    const [action, proto, from, src, to, dst, inWord, portName, extra] = words;
    if (from !== 'from' || to !== 'to' || !dst || extra || (inWord && (inWord !== 'in' || !portName))) fail('วิธีใช้: ' + ACL_USAGE(name));
    oneOf(action, ['permit', 'deny'], ACL_USAGE(name));
    const kinds = ['any', ...(six ? NL.V6.ACL6_KINDS : NL.ACL_KINDS)];
    if (!kinds.includes(proto)) fail(`ชนิดที่ใช้ได้: ${kinds.join(', ')}`);
    const side = (value) => {
      const parsed = value === 'any' ? { six, ip: six ? '::' : '0.0.0.0', bits: 0 } : splitPrefix(value, isSix(value) ? 128 : 32);
      return parsed.six === six ? parsed : fail(six ? 'acl6 ใช้กับที่อยู่ IPv6 เท่านั้น' : 'acl ใช้กับ IPv4 ถ้าเป็น IPv6 ให้ใช้ acl6');
    };
    const [a, b] = [side(src), side(dst)];
    const at = portName ? ifaceOf(dev, portName) : { port: -1, vlan: 0 };
    if (at.vlan) slotOf(dev, portName);
    const rule = six
      ? { action, proto, port: at.port, ...(at.vlan ? { vlan: at.vlan } : {}), src: NL.V6.networkOf(a.ip, a.bits), srcPrefix: a.bits, dst: NL.V6.networkOf(b.ip, b.bits), dstPrefix: b.bits }
      : { action, proto, port: at.port, vlan: at.vlan, src: NL.networkOf(a.ip, maskOf(a.bits)), srcMask: maskOf(a.bits), dst: NL.networkOf(b.ip, maskOf(b.bits)), dstMask: maskOf(b.bits) };
    dev.flows.clear();
    net.updateDevice(dev.id, { [name]: [...dev[name], rule] });
    return `เพิ่มกฎข้อ ${dev[name].length}: ${ruleText(dev, rule, six)}`;
  }

  function removeRule({ net, dev }, name, value) {
    if (!dev[name].length) fail('ยังไม่มีกฎให้ลบ');
    const n = wholeNumber(value, 1, dev[name].length, 'เลขข้อ');
    dev.flows.clear();
    net.updateDevice(dev.id, { [name]: dev[name].filter((_, i) => i !== n - 1) });
    return `ลบกฎข้อ ${n} แล้ว`;
  }

  function setAcl({ net, dev }, name, [key, value]) {
    const usage = name === 'acl6' ? 'set acl6 default permit|deny' : 'set acl default permit|deny หรือ set acl stateful|silent on|off';
    if (key === 'default') {
      oneOf(value, ['permit', 'deny'], usage);
      dev.flows.clear();
      net.updateDevice(dev.id, { [name === 'acl6' ? 'acl6Default' : 'aclDefault']: value });
      return `กฎสุดท้ายเป็น ${value} แล้ว`;
    }
    if (name === 'acl6' || !['stateful', 'silent'].includes(key)) fail('วิธีใช้: ' + usage);
    oneOf(value, ['on', 'off'], usage);
    if (key === 'stateful') dev.flows.clear();
    net.updateDevice(dev.id, { [key === 'stateful' ? 'aclStateful' : 'aclSilent']: value === 'on' });
    return `${key === 'stateful' ? 'จำการสนทนา' : 'ทิ้งแบบไม่แจ้งต้นทาง'}: ${value} (ใช้ทั้ง IPv4 และ IPv6)`;
  }

  function setName({ net, dev }, words) {
    const name = words.join(' ').trim();
    if (!name) fail('วิธีใช้: set name <ชื่อ>');
    if (name.length > 24) fail('ชื่อยาวได้ไม่เกิน 24 ตัวอักษร');
    net.updateDevice(dev.id, { name });
    return `เปลี่ยนชื่อเป็น ${name} แล้ว`;
  }

  /* ---------- Area, Passive และ Gateway สำรอง ---------- */
  const EXTRA_SET = {
    area({ net, dev }, [name, value]) {
      const slot = anySlot(dev, name);
      const area = wholeNumber(value, 0, NL.MAX_AREA, 'Area');
      NL.setExtras(slot, { ...slot, area });
      net.updateDevice(dev.id, {});
      return `${name} อยู่ OSPF Area ${area} แล้ว`;
    },
    passive({ net, dev }, [name, value]) {
      const slot = anySlot(dev, name);
      oneOf(value, ['on', 'off'], 'set passive <พอร์ต> on|off');
      NL.setExtras(slot, { ...slot, passive: value === 'on' });
      net.updateDevice(dev.id, {});
      return `Passive ของ ${name}: ${value}`;
    },
    standby({ net, dev }, [name, group, ip, ...rest]) {
      const usage = 'set standby <พอร์ต> <กลุ่ม 1-255> <ip ร่วม> [priority <0-255>] [preempt] หรือ set standby <พอร์ต> off';
      const slot = anySlot(dev, name);
      if (group === 'off') {
        NL.setExtras(slot, { ...slot, standby: null });
        net.updateDevice(dev.id, {});
        return `เลิกใช้ Gateway สำรองที่ ${name} แล้ว`;
      }
      if (ip !== 'none' && NL.parseIp(ip) === null) fail('วิธีใช้: ' + usage);
      const standby = { group: wholeNumber(group, 1, 255, 'กลุ่ม'), ip: ip === 'none' ? '' : cleanIp(ip), priority: 100, preempt: false };
      while (rest.length) {
        const word = rest.shift();
        if (word === 'preempt') standby.preempt = true;
        else if (word === 'priority') standby.priority = wholeNumber(rest.shift(), 0, 255, 'Priority');
        else fail('วิธีใช้: ' + usage);
      }
      NL.setExtras(slot, { ...slot, standby });
      net.updateDevice(dev.id, {});
      const problem = standbyProblem(slot);
      return `${name} อยู่กลุ่ม ${standby.group} IP ร่วม ${standby.ip || 'ยังไม่ได้ตั้ง'}${problem ? ` (${problem})` : ''}`;
    },
  };

  /* ---------- Firewall Zone และ VPN ---------- */
  const zoneOf = (value) => NL.zoneName(value) || fail('ชื่อ Zone ใช้ได้แค่ A-Z, 0-9, _ และ - ไม่เกิน 16 ตัว และห้ามใช้ชื่อ SELF');
  const knownZone = (dev, value) => (dev.zones.includes(zoneOf(value)) ? zoneOf(value) : fail(`ยังไม่มี Zone ${zoneOf(value)} สร้างก่อนด้วย add zone ${zoneOf(value)}`));

  function saveZones({ net, dev }, patch) {
    dev.flows.clear();
    net.updateDevice(dev.id, patch);
  }

  /** ตัดสินใจจากคู่ Zone และชนิด: add/remove policy A to B <ชนิด> */
  function policyOf(dev, [from, word, to, proto = 'any', extra]) {
    if (word !== 'to' || !to || extra !== undefined || !['any', ...NL.ACL_KINDS].includes(proto)) fail(`วิธีใช้: add policy <Zone ต้นทาง> to <Zone ปลายทาง> any|${NL.ACL_KINDS.join('|')}`);
    const rule = { from: knownZone(dev, from), to: knownZone(dev, to), proto };
    return rule.from === rule.to ? fail('Zone เดียวกันคุยกันได้อยู่แล้ว ไม่ต้องมีกฎ') : rule;
  }
  const samePolicy = (a, b) => a.from === b.from && a.to === b.to && a.proto === b.proto;

  const VPN_USAGE = 'set vpn <เลขข้อ> peer <ip อีกฝั่ง> secret <กุญแจ> local <วงฝั่งนี้>/<prefix> remote <วงอีกฝั่ง>/<prefix> (ตั้งทีละค่าก็ได้)';
  function setVpn({ net, dev }, raw) {
    const seq = wholeNumber(raw[0], 1, 65535, 'เลขข้อ');
    if (raw.length < 3 || raw.length % 2 === 0) fail('วิธีใช้: ' + VPN_USAGE);
    const old = dev.vpns.find((x) => x.seq === seq);
    if (!old && dev.vpns.length >= NL.VPN_MAX) fail(`สร้างได้ไม่เกิน ${NL.VPN_MAX} อุโมงค์`);
    const next = { seq, peer: '', secret: '', local: '', localMask: '', remote: '', remoteMask: '', ...old };
    for (let i = 1; i < raw.length; i += 2) {
      const key = raw[i].toLowerCase();
      const value = raw[i + 1];
      if (key === 'peer') next.peer = NL.parseIp(value) === null ? fail('IP ของ Router อีกฝั่งไม่ถูกต้อง') : cleanIp(value);
      else if (key === 'secret') next.secret = value.length <= 64 ? value : fail('กุญแจยาวได้ไม่เกิน 64 ตัวอักษร');
      else if (key === 'local' || key === 'remote') {
        const { six, ip, bits } = splitPrefix(value);
        if (six) fail('VPN ใช้ได้กับ IPv4 เท่านั้น');
        Object.assign(next, { [key]: NL.networkOf(ip, maskOf(bits)), [key + 'Mask']: maskOf(bits) });
      } else fail('วิธีใช้: ' + VPN_USAGE);
    }
    net.updateDevice(dev.id, { vpns: [...dev.vpns.filter((x) => x.seq !== seq), next].sort((a, b) => a.seq - b.seq) });
    const state = net.vpnState(dev, next);
    return `บันทึก VPN ข้อ ${seq} แล้ว${state.up ? ' อุโมงค์ขึ้นแล้ว' : ` แต่อุโมงค์ยังไม่ขึ้น: ${state.why}`}`;
  }
  const vpnLine = (x) => `set vpn ${x.seq}${x.peer ? ` peer ${x.peer}` : ''}${x.secret ? ` secret ${x.secret}` : ''}${x.local ? ` local ${x.local}/${NL.prefixLength(x.localMask)}` : ''}${x.remote ? ` remote ${x.remote}/${NL.prefixLength(x.remoteMask)}` : ''}`;

  /* ---------- DHCP Snooping และ ARP Inspection ---------- */
  function setGuarding({ net, dev }, key, label, [value, list]) {
    const usage = `วิธีใช้: set ${key} on|off หรือ set ${key} vlan <10,20 หรือ all>`;
    const now = { ...dev[key] };
    if (value === 'on') now.on = true;
    else if (value === 'off') Object.assign(now, { on: false, ...(key === 'inspection' ? { vlans: '' } : {}) });
    else if (value === 'vlan' && list) {
      now.vlans = list === 'all' ? '' : NL.formatVlans(NL.parseVlans(list) || fail(usage));
      if (key === 'inspection') now.on = true;
    } else fail(usage);
    net.updateDevice(dev.id, { [key]: now });
    return `${label}: ${now.on ? 'เปิด' : 'ปิด'} ${now.vlans ? `VLAN ${now.vlans}` : 'ทุก VLAN'}`;
  }

  /** เหตุผลที่กลุ่ม Gateway สำรองยังทำงานไม่ได้เพราะค่าที่ตั้ง หรือ '' */
  function standbyProblem({ ip, mask, standby }) {
    if (!standby) return '';
    if (!standby.ip) return 'ยังไม่ได้ตั้ง IP ร่วม';
    if (!ip) return 'พอร์ตนี้ยังไม่มี IP';
    if (ip === standby.ip) return 'IP ร่วมต้องไม่ใช่ IP ของพอร์ตเอง';
    return NL.sameSubnet(ip, standby.ip, mask) ? '' : 'IP ร่วมต้องอยู่วงเดียวกับพอร์ต';
  }

  const extraConfig = (name, x) => [
    ...(x.area ? [`set area ${name} ${x.area}`] : []),
    ...(x.passive ? [`set passive ${name} on`] : []),
    ...(x.standby ? [`set standby ${name} ${x.standby.group} ${x.standby.ip || 'none'}${x.standby.priority === 100 ? '' : ` priority ${x.standby.priority}`}${x.standby.preempt ? ' preempt' : ''}`] : []),
    ...(x.zone ? [`set zone ${name} ${x.zone}`] : []),
    ...NL.Routing.ifaceSetLines(name, x),
  ];
  const routeLine = (x) => `add route ${x.dest}/${NL.prefixLength(x.mask)} via ${x.via}${x.distance ? ` distance ${x.distance}` : ''}${x.track ? ` track ${x.track}` : ''}`;

  /* ---------- BGP ---------- */
  const needBgp = (dev) => (dev.bgp.as ? dev.bgp : fail('ยังไม่ได้เปิด BGP เปิดด้วย set bgp <เลข AS>'));
  const saveBgp = ({ net, dev }, patch) => net.updateDevice(dev.id, { bgp: { ...dev.bgp, ...patch } });
  const bgpNetwork = (value) => {
    const { six, ip, bits } = splitPrefix(value);
    if (six) fail('BGP ใช้ได้กับ IPv4 เท่านั้น');
    return { dest: NL.networkOf(ip, maskOf(bits)), mask: maskOf(bits) };
  };

  /* ---------- ค่าทั้งหมดในรูปคำสั่ง ---------- */
  const commonConfig = (port) => [...(port.desc ? [`set port ${port.name} desc ${port.desc}`] : []), ...(port.off ? [`set port ${port.name} down`] : [])];

  const nearbyConfig = (dev) => [...(dev.cdp ? [] : ['set cdp off']), ...(dev.lldp ? ['set lldp on'] : [])];

  function routerConfig(net, dev) {
    const lines = [`set name ${dev.name}`, ...NL.Mgmt.setLines(dev), ...nearbyConfig(dev), ...dev.zones.map((x) => `add zone ${x}`)];
    for (const iface of net.ifaces(dev)) {
      if (iface.tunnel) {
        lines.push(NL.Routing.tunnelSetLine(NL.Routing.tunnelSlot(dev, iface.name)), ...extraConfig(iface.name, iface));
        continue;
      }
      const port = dev.ports[iface.port];
      if (iface.ip) lines.push(`set ip ${iface.name} ${iface.ip}/${NL.prefixLength(iface.mask)}`);
      if (iface.ip6) lines.push(`set ip ${iface.name} ${iface.ip6}/${iface.prefix6}`);
      if (iface.helper6) lines.push(`set relay6 ${iface.name} ${iface.helper6}`);
      if (iface.nat) lines.push(`set nat ${iface.name} ${iface.nat}`);
      if (iface.helper) lines.push(`set relay ${iface.name} ${iface.helper}`);
      if (!iface.vlan && port.cost !== 10) lines.push(`set cost ${iface.name} ${port.cost}`);
      lines.push(...extraConfig(iface.name, iface));
    }
    for (const port of dev.ports) lines.push(...NL.L2.setLines(dev, port), ...commonConfig(port));
    lines.push(...NL.Wifi.setLines(dev));
    if (dev.routing) lines.push(`set routing ${dev.routing}`);
    if (dev.routing6) lines.push(`set routing6 ${dev.routing6}`);
    for (const x of dev.zoneRules) lines.push(`add policy ${x.from} to ${x.to} ${x.proto}`);
    for (const x of dev.vpns) lines.push(vpnLine(x));
    for (const x of dev.routes) lines.push(routeLine(x));
    for (const x of dev.routes6) lines.push(`add route ${x.dest}/${x.prefix} via ${x.via}`);
    for (const x of dev.forwards) lines.push(`add forward ${x.outPort} to ${x.ip}:${x.inPort}`);
    for (const x of dev.natStatic) lines.push(`add static ${x.inside} to ${x.outside}`);
    if (dev.natPool.start) lines.push(`set natpool ${dev.natPool.start}-${dev.natPool.end}${dev.natPool.overload ? ' overload' : ''}`);
    if (dev.bgp.as) lines.push(`set bgp ${dev.bgp.as}`);
    for (const x of dev.bgp.peers) lines.push(`add peer ${x.ip} as ${x.as}`);
    for (const x of dev.bgp.networks) lines.push(`add network ${x.dest}/${NL.prefixLength(x.mask)}`);
    lines.push(...NL.Routing.setLines(dev));
    for (const x of dev.acl) lines.push(`add acl ${ruleText(dev, x, false)}`);
    if (dev.aclDefault === 'deny') lines.push('set acl default deny');
    for (const x of dev.acl6) lines.push(`add acl6 ${ruleText(dev, x, true)}`);
    if (dev.acl6Default === 'deny') lines.push('set acl6 default deny');
    if (dev.aclStateful) lines.push('set acl stateful on');
    if (dev.aclSilent) lines.push('set acl silent on');
    return lines;
  }

  function switchConfig(dev) {
    const lines = [`set name ${dev.name}`, ...NL.Mgmt.setLines(dev)];
    for (const x of dev.vlans) lines.push(`set vlan ${x.vlan} name ${x.name}`);
    for (const port of dev.ports) {
      const at = `set port ${port.name}`;
      if (port.vlan !== 1) lines.push(`${at} access ${port.vlan}`);
      if (port.mode === 'trunk') lines.push(`${at} trunk`);
      if (port.native !== 1) lines.push(`${at} native ${port.native}`);
      if (port.allowed) lines.push(`${at} allowed ${port.allowed}`);
      const { secure } = port;
      if (secure.max !== 1) lines.push(`${at} security max ${secure.max}`);
      if (secure.action !== 'shutdown') lines.push(`${at} security action ${secure.action}`);
      if (secure.sticky) lines.push(`${at} security sticky on`);
      for (const mac of secure.macs) lines.push(`${at} security mac ${mac}`);
      if (secure.on) lines.push(`${at} security on`);
      if (port.group) lines.push(`${at} channel ${port.group} ${port.lacp}`);
      if (port.dhcpTrust) lines.push(`${at} trust dhcp on`);
      if (port.arpTrust) lines.push(`${at} trust arp on`);
      lines.push(...NL.L2.setLines(dev, port), ...commonConfig(port));
    }
    lines.push(...nearbyConfig(dev));
    if (dev.poeBudget !== NL.L2.POE_BUDGET) lines.push(`set poe budget ${dev.poeBudget}`);
    for (const x of dev.stpVlans) lines.push(`set stp vlan ${x.vlan} priority ${x.priority}`);
    for (const x of dev.svis) {
      lines.push(`set ip vlan${x.vlan} ${x.ip}/${NL.prefixLength(x.mask)}`);
      if (x.helper) lines.push(`set relay vlan${x.vlan} ${x.helper}`);
      lines.push(...extraConfig(`vlan${x.vlan}`, x));
    }
    if (dev.layer3) lines.push('set layer3 on');
    for (const x of dev.routes) lines.push(routeLine(x));
    if (dev.routing) lines.push(`set routing ${dev.routing}`);
    lines.push(...NL.Routing.setLines(dev));
    for (const key of ['snooping', 'inspection']) {
      if (dev[key].vlans) lines.push(`set ${key} vlan ${dev[key].vlans}`);
      if (dev[key].on) lines.push(`set ${key} on`);
    }
    for (const x of dev.arpAllow) lines.push(`add binding ${x.mac} vlan ${x.vlan} ip ${x.ip}`);
    if (!dev.stp) lines.push('set stp off');
    if (dev.priority !== 32768) lines.push(`set priority ${dev.priority}`);
    return lines;
  }

  /* ---------- คำสั่ง show ---------- */
  /** คำอธิบายและปัญหาของแต่ละพอร์ต พิมพ์ต่อท้ายตาราง */
  function notesOf(net, dev, print) {
    dev.ports.forEach((port, i) => {
      const text = [port.desc, net.portIssue(dev, i)].filter(Boolean).join(' • ');
      if (text) print(`${port.name}: ${text}`);
    });
  }

  /** ที่มาของเส้นทาง เช่น ospf 20 [110]  เลขในวงเล็บคือ Administrative Distance */
  const sourceText = (x) => x.kind + (x.kind === 'bgp' ? ` AS ${x.path.join(' ')}` : x.metric === undefined ? '' : ` ${x.metric}`) + (x.inter ? ' inter-area' : '') + (x.ext ? ' external' : '') + (x.drop ? ' summary (discard)' : '') + (x.track ? ` track ${x.track}` : '') + (x.kind === 'connected' || (x.kind === 'static' && x.distance === 1) ? '' : ` [${x.distance}]`);
  const routeState = (x) => (x.best ? 'active' : x.active ? 'backup' : 'inactive');

  const NEAR_SHOW = Object.fromEntries(['cdp', 'lldp'].map((proto) => [proto, ({ net, dev }, print) => {
    const name = proto.toUpperCase();
    if (!dev[proto]) {
      print(`${name} ปิดอยู่ เปิดด้วย set ${proto} on`);
      return;
    }
    const rows = net.nearby(dev, proto).map((x) => {
      const { kind, label } = NL.L2.platformOf(x.dev);
      return [x.dev.name, dev.ports[x.port].name, x.dev.ports[x.remote].name, kind, net.ipsOf(x.dev)[0] || '-', label];
    });
    if (!rows.length) print(`ยังไม่พบเพื่อนบ้านที่ใช้ ${name}`);
    else table(print, ['Device', 'Local port', 'Remote port', 'Capability', 'IP', 'Platform'], rows);
  }]));

  /** ความเร็ว Duplex และตัวนับข้อผิดพลาดของพอร์ต */
  function showLinks({ net, dev }, print) {
    table(print, ['Port', 'Link', 'Speed', 'Duplex', 'Cable', 'CRC', 'Late coll.'], dev.ports.map((p, i) => {
      const deal = net.linkSpeed(dev, i);
      const link = net.links.get(p.link);
      const auto = (key) => (p[key] === 'auto' ? 'a-' : '');
      return [p.name, linkState(net, p), deal ? auto('speed') + deal.speed : p.speed, deal ? auto('duplex') + deal.duplex : p.duplex, link ? `${link.cable || 'copper'} ${link.length || NL.L2.LENGTH}m` : '-', p.errors.crc, p.errors.late];
    }));
    notesOf(net, dev, print);
  }

  const linkState = (net, port) => (net.isClosed(port) ? 'closed' : net.isUp(port) ? 'up' : 'down');

  const ROUTER_SHOW = {
    ...NEAR_SHOW,
    wifi({ net, dev }, print) {
      if (!NL.Wifi.hasRadio(dev)) fail('Router รุ่นนี้ไม่มี Wi-Fi');
      NL.Wifi.showLines(net, dev).forEach((x) => print(x));
    },
    links: showLinks,
    ports({ net, dev }, print) {
      const rows = net.ifaces(dev).flatMap((x) => {
        const port = dev.ports[x.port];
        const link = linkState(net, port);
        const peer = x.vlan ? `VLAN ${x.vlan}` : peerText(net, dev, x.port);
        const row = [x.name, link, x.ip ? `${x.ip}/${NL.prefixLength(x.mask)}` : '-', x.nat || '-', peer];
        return x.ip6 ? [row, ['', '', `${x.ip6}/${x.prefix6}`, '', '']] : [row];
      });
      table(print, ['Port', 'Link', 'Address', 'NAT', 'Peer'], rows);
      notesOf(net, dev, print);
    },
    routes({ net, dev }, print) {
      const four = net.routingTable(dev).map((x) => [`${x.dest}/${NL.prefixLength(x.mask)}`, x.via || '-', x.iface ? x.iface.name : '-', sourceText(x), routeState(x)]);
      const six = net.routingTable6(dev).map((x) => [`${x.dest}/${x.prefix}`, x.via || '-', x.iface ? x.iface.name : '-', sourceText(x), routeState(x)]);
      if (!four.length && !six.length) print('ตารางยังว่าง ตั้ง IP ให้พอร์ตก่อน');
      else table(print, ['Destination', 'Next hop', 'Port', 'Source', 'State'], [...four, ...six]);
    },
    arp({ dev }, print) {
      if (!dev.arp.size) print('ตารางยังว่าง');
      else table(print, ['Address', 'MAC'], [...dev.arp]);
    },
    acl({ dev }, print) {
      for (const [name, rest, six] of [['acl', dev.aclDefault, false], ['acl6', dev.acl6Default, true]]) {
        print(six ? 'IPv6 (acl6)' : 'IPv4 (acl)');
        dev[name].forEach((rule, i) => print(`  ${i + 1}  ${ruleText(dev, rule, six)}`));
        print(`  default  ${rest}`);
      }
      print(`stateful ${dev.aclStateful ? 'on' : 'off'}, silent ${dev.aclSilent ? 'on' : 'off'}`);
    },
    nat({ dev }, print) {
      for (const x of dev.forwards) print(`forward ${x.outPort} to ${x.ip}:${x.inPort}`);
      for (const x of dev.natStatic) print(`static ${x.inside} to ${x.outside}`);
      if (dev.natPool.start) print(`pool ${dev.natPool.start}-${dev.natPool.end}${dev.natPool.overload ? ' overload' : ''}`);
      if (!dev.nat.size) print('ยังไม่มีการแปลงที่จำอยู่');
      else table(print, ['Type', 'Inside', 'Outside', 'Remote'], [...dev.nat.values()].map((x) => [x.proto, x.inside + (x.inPort ? ':' + x.inPort : ''), x.outside + (x.outPort ? ':' + x.outPort : ''), x.dst]));
    },
    neighbors({ net, dev }, print) {
      if (dev.routing6) {
        print('OSPFv3 (IPv6)');
        if (!dev.neighbors6.length) print('ยังไม่มีเพื่อนบ้าน');
        else table(print, ['Port', 'Address', 'Router'], dev.neighbors6.map((x) => [net.ifaces(dev).find((i) => i.key === x.key).name, x.ip, net.devices.get(x.id).name]));
        for (const x of dev.strangers6) print(`${net.devices.get(x.id).name} (${x.ip}) ยังไม่เป็นเพื่อนบ้าน: ${x.why}`);
        if (!dev.routing) return;
        print(`${dev.routing.toUpperCase()} (IPv4)`);
      }
      if (!NL.Routing.protocolsOf(net, dev).length) print('ยังไม่ได้เปิดการแลกเส้นทาง เปิดด้วย set routing rip, set routing ospf หรือ set routing eigrp');
      else if (!dev.neighbors.length) print('ยังไม่มีเพื่อนบ้าน');
      else table(print, ['Port', 'Address', 'Router'], dev.neighbors.map((x) => [net.ifaces(dev).find((i) => i.key === x.key).name, x.ip, net.devices.get(x.id).name]));
      for (const x of dev.strangers) print(`${net.devices.get(x.id).name} (${x.ip}) ยังไม่เป็นเพื่อนบ้าน: ${x.why}`);
    },
    standby({ net, dev }, print) {
      const rows = net.ifaces(dev).filter((x) => x.standby).map((x) => {
        const live = net.standby.get(dev.id + '|' + x.key) || { role: 'down', active: '' };
        return [x.name, x.standby.group, x.standby.priority, x.standby.preempt ? 'yes' : 'no', live.role, live.role === 'active' ? 'local' : live.active || '-', x.standby.ip || '-'];
      });
      if (!rows.length) print('ยังไม่ได้ตั้ง Gateway สำรอง ตั้งด้วย set standby');
      else table(print, ['Port', 'Group', 'Priority', 'Preempt', 'State', 'Active', 'Virtual IP'], rows);
      for (const x of net.ifaces(dev)) if (standbyProblem(x)) print(`${x.name}: ${standbyProblem(x)}`);
    },
    bgp({ net, dev }, print) {
      const { as, networks } = needBgp(dev);
      print(`Local AS ${as}`);
      if (!dev.bgpPeers.length) print('ยังไม่มีเพื่อนบ้าน เพิ่มด้วย add peer <ip> as <AS>');
      else table(print, ['Neighbor', 'AS', 'State', 'Router'], dev.bgpPeers.map((x) => [x.ip, x.as, x.up ? 'established' : 'idle', x.up ? net.devices.get(x.id).name : x.why]));
      if (dev.bgpTable.length) table(print, ['Network', 'Next hop', 'AS path'], dev.bgpTable.map((x) => [`${x.dest}/${NL.prefixLength(x.mask)}`, x.via || 'local', x.path.join(' ') || '-']));
      for (const x of networks) if (!dev.bgpTable.some((t) => !t.path.length && t.dest === x.dest && t.mask === x.mask)) print(`${x.dest}/${NL.prefixLength(x.mask)}: ยังไม่ประกาศ เพราะไม่มีวงนี้ในตาราง Routing`);
    },
    zones({ net, dev }, print) {
      if (!dev.zones.length) {
        print('ยังไม่มี Zone สร้างด้วย add zone <ชื่อ>');
        return;
      }
      const ports = net.ifaces(dev);
      table(print, ['Zone', 'Ports'], dev.zones.map((zone) => [zone, ports.filter((x) => x.zone === zone).map((x) => x.name).join(' ') || '-']));
      const open = ports.filter((x) => !x.zone && (x.ip || x.ip6)).map((x) => x.name);
      if (open.length && ports.some((x) => x.zone)) print(`${open.join(' ')}: ยังไม่อยู่ใน Zone ใด จึงคุยกับพอร์ตที่มี Zone ไม่ได้`);
      if (dev.zoneRules.length) table(print, ['From', 'To', 'Allow'], dev.zoneRules.map((x) => [x.from, x.to, x.proto]));
      else print('ยังไม่มีกฎ ต่าง Zone จึงคุยกันไม่ได้ เพิ่มด้วย add policy <Zone> to <Zone> any');
    },
    vpn({ net, dev }, print) {
      if (!dev.vpns.length) {
        print('ยังไม่มี VPN สร้างด้วย set vpn');
        return;
      }
      const span = (ip, mask) => (ip ? `${ip}/${NL.prefixLength(mask)}` : '-');
      const states = dev.vpns.map((x) => [x, net.vpnState(dev, x)]);
      table(print, ['No', 'Peer', 'Local', 'Remote', 'State'], states.map(([x, s]) => [x.seq, x.peer || '-', span(x.local, x.localMask), span(x.remote, x.remoteMask), s.up ? 'up' : 'down']));
      for (const [x, s] of states) if (!s.up) print(`ข้อ ${x.seq}: ${s.why}`);
    },
    config({ net, dev }, print) {
      for (const line of routerConfig(net, dev)) print(line);
    },
  };

  const SWITCH_SHOW = {
    ...NEAR_SHOW,
    links: showLinks,
    poe({ net, dev }, print) {
      print(`PoE: ใช้ ${dev.poeUsed} จาก ${dev.poeBudget} W`);
      table(print, ['Port', 'PoE', 'Watts', 'Device'], dev.ports.map((p, i) => {
        const peer = net.peer(dev.id, i);
        const dark = peer && peer.dev.dark;
        return [p.name, p.poe ? 'auto' : 'never', p.watts || '-', peer ? `${peer.dev.name}${dark ? ` (ไม่มีไฟ: ${dark})` : ''}` : '-'];
      }));
    },
    storm({ dev }, print) {
      const rows = dev.ports.filter((p) => p.storm || p.raGuard).map((p) => [p.name, p.storm || '-', p.storm ? p.stormAction : '-', p.stormSeen.dropped, p.raGuard ? 'on' : 'off', p.fakes.ra]);
      if (!rows.length) print('ยังไม่มีพอร์ตที่เปิด Storm Control หรือ RA Guard เปิดด้วย set port p1 storm 20 หรือ set port p1 raguard on');
      else table(print, ['Port', 'Limit', 'Action', 'Dropped', 'RA Guard', 'RA dropped'], rows);
    },
    ports({ net, dev }, print) {
      table(print, ['Port', 'Link', 'Mode', 'VLAN', 'STP', 'Peer'], dev.ports.map((p, i) => [p.name, linkState(net, p), p.mode, p.mode === 'trunk' ? `${p.allowed || 'all'}${p.native === 1 ? '' : ` native ${p.native}`}` : p.vlan, p.stp || '-', peerText(net, dev, i)]));
      notesOf(net, dev, print);
    },
    vlan({ dev }, print) {
      const vlans = [...new Set([1, ...dev.vlans.map((x) => x.vlan), ...dev.ports.filter((p) => p.mode === 'access').map((p) => p.vlan)])].sort((a, b) => a - b);
      const names = (list) => list.map((p) => p.name).join(' ') || '-';
      const label = (v) => (dev.vlans.find((x) => x.vlan === v) || { name: v === 1 ? 'default' : '-' }).name;
      table(print, ['VLAN', 'Access ports', 'Name'], vlans.map((v) => [v, names(dev.ports.filter((p) => p.mode === 'access' && p.vlan === v)), label(v)]));
      print(`Trunk ports: ${names(dev.ports.filter((p) => p.mode === 'trunk'))}`);
    },
    mac({ dev }, print) {
      if (!dev.macTable.size) print('ตารางยังว่าง Switch จะเรียนรู้เมื่อมีเฟรมวิ่งผ่าน');
      else table(print, ['MAC', 'VLAN', 'Port'], [...dev.macTable.values()].map((x) => [x.mac, x.vlan, dev.ports[x.port].name]));
    },
    stp({ net, dev }, print, words) {
      if (!dev.stp) {
        print('STP ปิดอยู่ เปิดด้วย set stp on');
        return;
      }
      const vlan = words && words[0] === 'vlan' ? Number(words[1]) : Number(words && words[0]);
      const trees = dev.stpTrees.filter((x) => !vlan || x.vlan === vlan);
      if (!trees.length) print(vlan ? `VLAN ${vlan} ไม่มีพอร์ตที่ใช้งานอยู่` : 'ยังไม่มีพอร์ตที่ใช้งานอยู่');
      for (const x of trees) {
        print(`VLAN ${x.vlan}  Priority ${x.priority}  ${x.root ? 'เครื่องนี้เป็น Root Bridge' : `Root คือ ${x.rootName} (Priority ${x.rootPriority}) Cost ${x.cost} ทาง ${dev.ports[x.rootPort].name}`}`);
        table(print, ['Port', 'Role', 'State', 'Type', 'Peer'], dev.ports.map((p, i) => [p.name, p.roles[x.vlan], p.roles[x.vlan] === 'blocked' ? 'discarding' : 'forwarding', p.fast ? 'edge' : 'p2p', peerText(net, dev, i)]).filter((row) => row[1]));
      }
      for (const p of dev.ports) if (p.stpIssue) print(`${p.name}: ${p.stpIssue}`);
    },
    security({ dev }, print) {
      const rows = dev.ports.filter((p) => p.secure.on).map((p) => [p.name, `${p.secure.macs.length + p.guard.macs.size}/${p.secure.max}`, p.secure.action, p.guard.count, p.guard.tripped ? 'closed' : 'ok', p.guard.last || '-']);
      if (!rows.length) print('ยังไม่มีพอร์ตที่เปิด Port Security เปิดด้วย set port p1 security on');
      else table(print, ['Port', 'MACs', 'Action', 'Violations', 'State', 'Last violation'], rows);
      for (const p of dev.ports) for (const mac of p.secure.on ? [...p.secure.macs, ...p.guard.macs] : []) print(`${p.name}  ${mac}  ${p.secure.macs.includes(mac) ? 'saved' : 'learned'}`);
    },
    channel({ net, dev }, print) {
      const rows = dev.ports.map((p, i) => [p, i]).filter(([p]) => p.group).map(([p, i]) => [p.name, p.group, p.lacp, p.bundle ? 'bundled' : 'alone', peerText(net, dev, i)]);
      if (!rows.length) print('ยังไม่มี EtherChannel สร้างด้วย set port p7 channel 1 active');
      else table(print, ['Port', 'Group', 'Mode', 'State', 'Peer'], rows);
      for (const p of dev.ports) if (p.channelIssue) print(`${p.name}: ${p.channelIssue}`);
    },
    routes(ctx, print) {
      needLayer3(ctx.dev);
      const rows = ctx.net.routingTable(ctx.dev).map((x) => [`${x.dest}/${NL.prefixLength(x.mask)}`, x.via || '-', x.iface ? x.iface.name : '-', sourceText(x), routeState(x)]);
      if (!rows.length) print('ตารางยังว่าง ตั้ง IP ให้ VLAN ก่อน เช่น set ip vlan10 192.168.10.254/24');
      else table(print, ['Destination', 'Next hop', 'Port', 'Source', 'State'], rows);
    },
    arp(ctx, print) {
      needLayer3(ctx.dev);
      ROUTER_SHOW.arp(ctx, print);
    },
    neighbors(ctx, print) {
      needLayer3(ctx.dev);
      ROUTER_SHOW.neighbors(ctx, print);
    },
    standby(ctx, print) {
      needLayer3(ctx.dev);
      ROUTER_SHOW.standby(ctx, print);
    },
    snooping({ dev }, print) {
      const { on, vlans } = dev.snooping;
      print(`DHCP Snooping: ${on ? 'on' : 'off'} (${vlans ? `VLAN ${vlans}` : 'ทุก VLAN'})`);
      print(`Trusted ports: ${dev.ports.filter((p) => p.dhcpTrust).map((p) => p.name).join(' ') || '-'}`);
      const dropped = dev.ports.filter((p) => p.fakes.dhcp).map((p) => `${p.name} ${p.fakes.dhcp}`);
      if (dropped.length) print(`Dropped: ${dropped.join(', ')}`);
      if (!dev.bindings.length) print('ยังไม่มีเครื่องที่ได้ IP จาก DHCP ผ่าน Switch นี้');
      else table(print, ['MAC', 'IP', 'VLAN', 'Port'], dev.bindings.map((x) => [x.mac, x.ip, x.vlan, dev.ports[x.port] ? dev.ports[x.port].name : '-']));
    },
    inspection({ dev }, print) {
      const { on, vlans } = dev.inspection;
      print(`ARP Inspection: ${on ? 'on' : 'off'} (${vlans ? `VLAN ${vlans}` : 'ทุก VLAN'})`);
      print(`Trusted ports: ${dev.ports.filter((p) => p.arpTrust).map((p) => p.name).join(' ') || '-'}`);
      for (const p of dev.ports) if (p.fakes.arp) print(`${p.name}: ทิ้งแล้ว ${p.fakes.arp} เฟรม ล่าสุด ${p.fakes.last}`);
      if (dev.arpAllow.length) table(print, ['MAC', 'IP', 'VLAN'], dev.arpAllow.map((x) => [x.mac, x.ip, x.vlan]));
      if (on && !dev.bindings.length && !dev.arpAllow.length) print('ยังไม่มีรายการ MAC กับ IP ที่เชื่อถือ ARP จากพอร์ตที่ไม่ได้ตั้ง Trust จะถูกทิ้งทั้งหมด');
    },
    config({ dev }, print) {
      for (const line of switchConfig(dev)) print(line);
    },
  };

  /** ชื่อเรียกอื่นที่ผู้ใช้อาจคุ้น */
  const ALIAS = { zone: 'zones', policy: 'zones', vpns: 'vpn', bindings: 'snooping', binding: 'snooping', hsrp: 'standby', vrrp: 'standby', peers: 'bgp', ip: 'ports', interfaces: 'ports', port: 'ports', route: 'routes', vlans: 'vlan', 'port-security': 'security', etherchannel: 'channel', channels: 'channel', neighbor: 'neighbors', acl6: 'acl' };

  /* ---------- คำสั่ง set ---------- */
  /** สิ่งที่พอร์ตของ Router และ Switch ทำได้เหมือนกัน  คืน null ถ้าไม่ใช่คำสั่งกลุ่มนี้ */
  function commonPort({ net, dev }, port, action, raw) {
    if (action === 'up' || action === 'down') {
      port.off = action === 'down';
      if (port.guard) net.resetGuard(port);
      net.updateDevice(dev.id, {});
      return `${port.name} ${port.off ? 'ปิดแล้ว' : 'เปิดแล้ว'}`;
    }
    if (action === 'desc') {
      const text = raw.slice(2).join(' ');
      if (text.length > NL.PORT_TEXT) fail(`คำอธิบายยาวได้ไม่เกิน ${NL.PORT_TEXT} ตัวอักษร`);
      port.desc = text;
      net.updateDevice(dev.id, {});
      return text ? `คำอธิบายของ ${port.name}: ${text}` : `ล้างคำอธิบายของ ${port.name} แล้ว`;
    }
    const done = NL.L2.setPort(net, dev, port, action, raw[2]);
    if (done) return done.text || fail(done.error);
    return null;
  }

  const SECURITY_USAGE = 'set port <พอร์ต> security on|off, max <จำนวน>, action shutdown|restrict|protect, sticky on|off, mac <MAC>, clear';

  function setSecurity(port, [key, value]) {
    const { secure } = port;
    if (key === 'on') {
      if (port.mode !== 'access') fail('Port Security ใช้ได้กับพอร์ต Access เท่านั้น');
      if (port.group) fail('พอร์ตนี้อยู่ใน EtherChannel จึงใช้ Port Security ไม่ได้');
      secure.on = true;
    } else if (key === 'off') secure.on = false;
    else if (key === 'max') {
      const max = wholeNumber(value, 1, NL.SECURE_MAX, 'จำนวนเครื่อง');
      if (secure.macs.length > max) fail(`บันทึก MAC ไว้แล้ว ${secure.macs.length} ตัว ล้างก่อนด้วย set port ${port.name} security clear`);
      secure.max = max;
    } else if (key === 'action') secure.action = oneOf(value, NL.SECURE_ACTIONS, SECURITY_USAGE);
    else if (key === 'sticky') secure.sticky = oneOf(value, ['on', 'off'], SECURITY_USAGE) === 'on';
    else if (key === 'mac') {
      const mac = NL.normalMac(value || '') || fail('MAC ไม่ถูกต้อง (ตัวอย่าง 02:11:22:33:44:55)');
      if (!secure.macs.includes(mac) && secure.macs.length >= secure.max) fail(`เต็มแล้ว (${secure.max} เครื่อง) เพิ่มได้ด้วย set port ${port.name} security max`);
      if (!secure.macs.includes(mac)) secure.macs.push(mac);
    } else if (key === 'clear') secure.macs = [];
    else fail('วิธีใช้: ' + SECURITY_USAGE);
  }

  const PORT_USAGE = 'set port <พอร์ต> ตามด้วย up, down, desc <ข้อความ>, access <vlan>, trunk, allowed <vlan|all>, native <vlan>, security ..., trust ..., channel ... หรือ speed, duplex, mdix, poe, voice, portfast, bpduguard, bpdufilter, guard, stpcost, storm, stormaction, raguard, cdp, lldp';

  /** ค่าของ Routing เพิ่มเติม: ใช้กติกาชุดเดียวกับหน้าตั้งค่า (routing.js) */
  const advanced = (key, remove) => ({ net, dev }, args, raw) => {
    try {
      NL.Routing.edit(net, dev, key, key === 'ospfkey' && raw ? [args[0], raw[1]] : args, remove); // รหัสต้องไม่ถูกแปลงเป็นตัวพิมพ์เล็ก
    } catch (err) {
      fail(err.message);
    }
    return remove ? 'ลบแล้ว' : 'บันทึกแล้ว';
  };

  const ROUTER_SET = {
    wifi({ net, dev }, [key], raw) {
      try {
        NL.Wifi.edit(net, dev, key, raw.slice(1).join(' '));
      } catch (err) {
        fail(err.message);
      }
      return 'บันทึกแล้ว';
    },
    cdp: (ctx, words) => setNearby(ctx, 'cdp', words),
    lldp: (ctx, words) => setNearby(ctx, 'lldp', words),
    name: (ctx, words) => setName(ctx, words),
    port: (ctx, [name, action], raw) => commonPort(ctx, ctx.dev.ports[portIndex(ctx.dev, name)], action, raw) || fail('วิธีใช้: set port <พอร์ต> up|down, desc <ข้อความ>, speed, duplex, cdp หรือ lldp'),
    ip: (ctx, [port, value]) => (value ? setAddress(ctx, port, value) : fail('วิธีใช้: set ip <พอร์ต> <ip>/<prefix> หรือ set ip <พอร์ต> off')),
    ip6(ctx, [name, value]) {
      if (value !== 'off') fail('วิธีใช้: set ip6 <พอร์ต> off ส่วนการตั้งที่อยู่ใช้ set ip ได้ทั้ง IPv4 และ IPv6');
      const slot = slotOf(ctx.dev, name);
      if (slot.vlan) delete slot.ip6;
      else slot.ip6 = '';
      saveAddress(ctx);
      return `ล้าง IPv6 ของ ${name} แล้ว`;
    },
    relay6(ctx, [name, value]) {
      const slot = slotOf(ctx.dev, name);
      const ip = value === 'off' ? '' : NL.V6.usable(value) || fail('วิธีใช้: set relay6 <พอร์ต> <IPv6 ของ DHCPv6 Server> หรือ off');
      if (ip || !slot.vlan) slot.helper6 = ip;
      else delete slot.helper6;
      ctx.net.updateDevice(ctx.dev.id, {});
      return `DHCPv6 Relay ของ ${name}: ${value}${ip && !slot.ip6 ? ' (จะทำงานเมื่อพอร์ตนี้มี IPv6)' : ''}`;
    },
    routing6({ net, dev }, [value]) {
      oneOf(value, ['off', 'ospf'], 'set routing6 off|ospf');
      net.updateDevice(dev.id, { routing6: value === 'off' ? '' : value });
      return `แลกเส้นทาง IPv6 อัตโนมัติ: ${value === 'ospf' ? 'OSPFv3' : 'off'}`;
    },
    zone(ctx, [name, value]) {
      const slot = anySlot(ctx.dev, name);
      if (!value) fail('วิธีใช้: set zone <พอร์ต> <ชื่อ Zone> หรือ off');
      const zone = value === 'off' ? '' : knownZone(ctx.dev, value);
      NL.setExtras(slot, { ...slot, zone });
      saveZones(ctx, {});
      return zone ? `${name} อยู่ใน Zone ${zone} แล้ว` : `เอา ${name} ออกจาก Zone แล้ว`;
    },
    vpn: (ctx, words, raw) => setVpn(ctx, raw),
    nat(ctx, [name, value]) {
      oneOf(value, ['inside', 'outside', 'off'], 'set nat <พอร์ต> inside|outside|off');
      slotOf(ctx.dev, name).nat = value === 'off' ? '' : value;
      saveAddress(ctx);
      return `NAT ของ ${name}: ${value}`;
    },
    relay(ctx, [name, value]) {
      if (value !== 'off' && NL.parseIp(value) === null) fail('วิธีใช้: set relay <พอร์ต> <ip ของ DHCP Server> หรือ off');
      slotOf(ctx.dev, name).helper = value === 'off' ? '' : cleanIp(value);
      ctx.net.updateDevice(ctx.dev.id, {});
      return `DHCP Relay ของ ${name}: ${value}`;
    },
    cost(ctx, [name, value]) {
      const { net, dev } = ctx;
      if (/^tunnel\d+$/.test(name || '')) return advanced('tunnel', false)(ctx, [name.slice(6), 'cost', value]);
      const port = dev.ports[portIndex(dev, name)];
      port.cost = wholeNumber(value, 1, 65535, 'Cost');
      net.updateDevice(dev.id, {});
      return `Cost ของ ${port.name} เป็น ${port.cost} แล้ว`;
    },
    routing({ net, dev }, [value, as]) {
      oneOf(value, ['off', ...NL.Routing.PROTOCOLS], 'set routing off|rip|ospf หรือ set routing eigrp [เลข AS]');
      if (as !== undefined) {
        if (value !== 'eigrp') fail('เลข AS ใช้กับ eigrp เท่านั้น');
        dev.rt.as = wholeNumber(as, 1, NL.MAX_AS, 'เลข AS ของ EIGRP');
      }
      net.updateDevice(dev.id, { routing: value === 'off' ? '' : value });
      return `แลกเส้นทางอัตโนมัติ: ${value}`;
    },
    ...EXTRA_SET,
    natpool({ net, dev }, [value, word, extra]) {
      const usage = 'วิธีใช้: set natpool <ip แรก>-<ip สุดท้าย> [overload] หรือ set natpool off';
      let natPool = { start: '', end: '', overload: false };
      if (value !== 'off') {
        const [start, end = start, more] = String(value || '').split('-');
        if (more !== undefined || extra !== undefined || (word && word !== 'overload') || !NL.isRange({ start, end })) fail(usage);
        natPool = { start: cleanIp(start), end: cleanIp(end), overload: word === 'overload' };
      }
      dev.nat.clear();
      net.updateDevice(dev.id, { natPool });
      return value === 'off' ? 'เลิกใช้ Pool แล้ว' : `ใช้ Pool ${natPool.start} ถึง ${natPool.end} แล้ว`;
    },
    bgp(ctx, [value]) {
      if (value === 'off') {
        NL.Routing.stop(ctx.net, ctx.dev, 'bgp');
        return 'ปิด BGP แล้ว';
      }
      saveBgp(ctx, { as: wholeNumber(value, 1, NL.MAX_AS, 'เลข AS') });
      return `เปิด BGP เป็น AS ${ctx.dev.bgp.as} แล้ว`;
    },
    acl: (ctx, words) => setAcl(ctx, 'acl', words),
    acl6: (ctx, words) => setAcl(ctx, 'acl6', words),
  };

  function setNearby({ net, dev, sim }, proto, [value]) {
    oneOf(value, ['on', 'off'], `set ${proto} on|off`);
    net.updateDevice(dev.id, { [proto]: value === 'on' });
    const sent = value === 'on' && sim && sim.net === net ? sim.announceNearby(dev, proto) : 0;
    return `${proto.toUpperCase()}: ${value}${sent ? ` ประกาศออกไป ${sent} พอร์ต` : ''}`;
  }

  /** Priority ของ STP เฉพาะบาง VLAN */
  function setTree({ net, dev }, list, word, level) {
    const usage = 'วิธีใช้: set stp vlan <เลข> priority <0-61440>|off หรือ set stp vlan <เลข> root primary|secondary';
    const vlans = NL.parseVlans(list || '') || fail(usage);
    if (vlans.length > NL.LIST_MAX) fail(`ตั้งได้ครั้งละไม่เกิน ${NL.LIST_MAX} VLAN`);
    if (word === 'root' ? !['primary', 'secondary'].includes(level) : word !== 'priority') fail(usage);
    if (word === 'priority' && level !== 'off' && !NL.L2.validPriority(level)) fail('Priority ต้องเป็นเลข 0 ถึง 61440 ที่หารด้วย 4096 ลงตัว');
    const others = dev.stpVlans.filter((x) => !vlans.includes(x.vlan));
    const fresh = level === 'off' ? [] : vlans.map((vlan) => ({ vlan, priority: word === 'root' ? net.rootPriority(dev, vlan, level) : Number(level) }));
    if (others.length + fresh.length > NL.LIST_MAX) fail(`ตั้งแยกได้ไม่เกิน ${NL.LIST_MAX} VLAN`);
    net.updateDevice(dev.id, { stpVlans: [...others, ...fresh].sort((a, b) => a.vlan - b.vlan) });
    return fresh.length ? `Priority ของ VLAN ${list}: ${[...new Set(fresh.map((x) => x.priority))].join(', ')}` : `VLAN ${list} กลับไปใช้ Priority ${dev.priority}`;
  }

  const SWITCH_SET = {
    name: (ctx, words) => setName(ctx, words),
    port(ctx, [name, action, ...rest], raw) {
      const { net, dev } = ctx;
      const port = dev.ports[portIndex(dev, name)];
      const common = commonPort(ctx, port, action, raw);
      if (common) return common;
      let text;
      if (action === 'access') {
        Object.assign(port, { mode: 'access', vlan: wholeNumber(rest[0], 1, 4094, 'VLAN') });
        text = `เป็น Access VLAN ${port.vlan} แล้ว`;
      } else if (action === 'trunk') {
        if (port.secure.on) fail(`ปิด Port Security ก่อนด้วย set port ${port.name} security off`);
        port.mode = 'trunk';
        text = 'เป็น Trunk แล้ว';
      } else if (action === 'native') {
        port.native = wholeNumber(rest[0], 1, 4094, 'Native VLAN');
        text = `ใช้ Native VLAN ${port.native}${port.mode === 'trunk' ? '' : ' เมื่อเป็น Trunk'}`;
      } else if (action === 'allowed') {
        const value = rest.join('');
        const vlans = value === 'all' ? [] : (value && NL.parseVlans(value)) || fail('วิธีใช้: set port <พอร์ต> allowed 10,20,30-32 หรือ all');
        port.allowed = NL.formatVlans(vlans);
        text = `ให้ผ่าน ${port.allowed ? `VLAN ${port.allowed}` : 'ทุก VLAN'}${port.mode === 'trunk' ? '' : ' เมื่อเป็น Trunk'}`;
      } else if (action === 'channel') {
        const usage = 'วิธีใช้: set port <พอร์ต> channel <กลุ่ม 1-4> active|passive|on หรือ set port <พอร์ต> channel off';
        if (rest[0] === 'off') port.group = 0;
        else {
          if (port.secure.on) fail(`ปิด Port Security ก่อนด้วย set port ${port.name} security off`);
          const group = Number(rest[0]);
          if (!Number.isInteger(group) || group < 1 || group > NL.CHANNEL_GROUPS || !NL.CHANNEL_MODES.includes(rest[1] || 'active')) fail(usage);
          Object.assign(port, { group, lacp: rest[1] || 'active' });
        }
        text = port.group ? `อยู่ใน EtherChannel ${port.group} (${port.lacp})` : 'ออกจาก EtherChannel แล้ว';
      } else if (action === 'trust') {
        const key = { dhcp: 'dhcpTrust', arp: 'arpTrust' }[rest[0]];
        if (!key || !['on', 'off'].includes(rest[1])) fail('วิธีใช้: set port <พอร์ต> trust dhcp|arp on|off');
        port[key] = rest[1] === 'on';
        text = `เชื่อถือ ${rest[0].toUpperCase()}: ${rest[1]}`;
      } else if (action === 'security') {
        setSecurity(port, rest);
        net.resetGuard(port);
        text = `Port Security ${port.secure.on ? 'เปิด' : 'ปิด'} สูงสุด ${port.secure.max} เครื่อง ผิดกฎแล้ว ${port.secure.action}`;
      } else fail('วิธีใช้: ' + PORT_USAGE);
      for (const d of net.devices.values()) d.macTable.clear();
      net.updateDevice(dev.id, {});
      const issue = net.portIssue(dev, dev.ports.indexOf(port));
      return `${port.name} ${text}${issue ? ` (${issue})` : ''}`;
    },
    vlan({ net, dev }, [value, word], raw) {
      const vlan = wholeNumber(value, 1, 4094, 'VLAN');
      const name = raw.slice(2).join(' ').trim();
      if (word !== 'name' || !name) fail('วิธีใช้: set vlan <เลข> name <ชื่อ>');
      if (name.length > 24) fail('ชื่อยาวได้ไม่เกิน 24 ตัวอักษร');
      net.updateDevice(dev.id, { vlans: [...dev.vlans.filter((x) => x.vlan !== vlan), { vlan, name }].sort((a, b) => a.vlan - b.vlan) });
      return `VLAN ${vlan} ชื่อ ${name}`;
    },
    snooping: (ctx, words) => setGuarding(ctx, 'snooping', 'DHCP Snooping', words),
    inspection: (ctx, words) => setGuarding(ctx, 'inspection', 'ARP Inspection', words),
    layer3(ctx, [value]) {
      ctx.dev.layer3 = oneOf(value, ['on', 'off'], 'set layer3 on|off') === 'on';
      saveAddress(ctx);
      return `Layer 3: ${value}${value === 'on' && !ctx.dev.svis.length ? ' ขั้นต่อไปตั้ง IP ให้ VLAN เช่น set ip vlan10 192.168.10.254/24' : ''}`;
    },
    ...EXTRA_SET,
    ip: (ctx, [name, value]) => (value ? setSvi(ctx, name, value) : fail('วิธีใช้: set ip vlan10 <ip>/<prefix> หรือ set ip vlan10 off')),
    relay(ctx, [name, value]) {
      const vlan = sviVlan(name);
      const svi = ctx.dev.svis.find((x) => x.vlan === vlan) || fail(`vlan${vlan} ยังไม่ได้ตั้ง IP`);
      if (value !== 'off' && NL.parseIp(value) === null) fail('วิธีใช้: set relay vlan10 <ip ของ DHCP Server> หรือ off');
      svi.helper = value === 'off' ? '' : cleanIp(value);
      ctx.net.updateDevice(ctx.dev.id, {});
      return `DHCP Relay ของ vlan${vlan}: ${value}`;
    },
    routing(ctx, words) {
      needLayer3(ctx.dev);
      return ROUTER_SET.routing(ctx, words);
    },
    cdp: (ctx, words) => setNearby(ctx, 'cdp', words),
    lldp: (ctx, words) => setNearby(ctx, 'lldp', words),
    poe({ net, dev }, [word, value]) {
      if (word !== 'budget') fail('วิธีใช้: set poe budget <วัตต์> ส่วนการเปิดปิดรายพอร์ตใช้ set port p1 poe on|off');
      net.updateDevice(dev.id, { poeBudget: wholeNumber(value, 0, NL.L2.POE_MAX, 'กำลังไฟ') });
      return `จ่ายไฟได้รวม ${dev.poeBudget} W ใช้อยู่ ${dev.poeUsed} W`;
    },
    stp({ net, dev }, [value, list, word, level]) {
      if (value === 'vlan') return setTree({ net, dev }, list, word, level);
      oneOf(value, ['on', 'off'], 'set stp on|off');
      for (const d of net.devices.values()) d.macTable.clear();
      net.updateDevice(dev.id, { stp: value === 'on' });
      return `STP: ${value}`;
    },
    priority({ net, dev }, [value]) {
      const priority = wholeNumber(value, 0, 61440, 'Priority');
      if (priority % 4096) fail('Priority ต้องหารด้วย 4096 ลงตัว เช่น 4096 หรือ 8192');
      net.updateDevice(dev.id, { priority });
      return `Priority เป็น ${priority} แล้ว`;
    },
  };

  /* ---------- add / remove / clear ---------- */
  const ROUTER_ADD = {
    zone(ctx, [value]) {
      const zone = zoneOf(value);
      if (ctx.dev.zones.includes(zone)) return `มี Zone ${zone} อยู่แล้ว`;
      if (ctx.dev.zones.length >= NL.ZONE_MAX) fail(`สร้างได้ไม่เกิน ${NL.ZONE_MAX} Zone`);
      saveZones(ctx, { zones: [...ctx.dev.zones, zone] });
      return `สร้าง Zone ${zone} แล้ว ขั้นต่อไปใส่พอร์ตด้วย set zone <พอร์ต> ${zone}`;
    },
    policy(ctx, words) {
      const rule = policyOf(ctx.dev, words);
      if (ctx.dev.zoneRules.some((x) => samePolicy(x, rule))) return 'มีกฎนี้อยู่แล้ว';
      if (ctx.dev.zoneRules.length >= NL.LIST_MAX) fail(`เพิ่มได้ไม่เกิน ${NL.LIST_MAX} กฎ`);
      saveZones(ctx, { zoneRules: [...ctx.dev.zoneRules, rule] });
      return `ให้ ${rule.proto} จาก ${rule.from} ไป ${rule.to} ผ่านแล้ว คำตอบกลับมาได้เอง`;
    },
    route: (ctx, [dest, word, via, ...rest]) => (word === 'via' && via ? addRoute(ctx, dest, via, ...rest) : fail('วิธีใช้: add route <วง>/<prefix> via <ip ของ Router ถัดไป> [distance <1-254>]')),
    static({ net, dev }, [inside, word, outside]) {
      if (word !== 'to' || NL.parseIp(inside) === null || NL.parseIp(outside) === null) fail('วิธีใช้: add static <ip ภายใน> to <ip ภายนอก>');
      const rule = { inside: cleanIp(inside), outside: cleanIp(outside) };
      if (dev.natStatic.some((x) => x.inside === rule.inside || x.outside === rule.outside)) fail('IP ภายในหรือ IP ภายนอกนี้ถูกจับคู่ไว้แล้ว ลบของเดิมก่อนด้วย remove static <ip ภายใน>');
      if (dev.natStatic.length >= NL.LIST_MAX) fail(`เพิ่มได้ไม่เกิน ${NL.LIST_MAX} คู่`);
      dev.nat.clear();
      net.updateDevice(dev.id, { natStatic: [...dev.natStatic, rule] });
      const own = net.ipsOf(dev).includes(rule.outside);
      return `จับคู่ ${rule.inside} กับ ${rule.outside} แล้ว${own ? ' (IP ภายนอกนี้เป็นของพอร์ตเอง ต้องใช้ IP อื่นในวงเดียวกัน)' : ''}`;
    },
    peer(ctx, [ip, word, as]) {
      const { peers } = needBgp(ctx.dev);
      if (word !== 'as' || NL.parseIp(ip) === null) fail('วิธีใช้: add peer <ip ของ Router อีกฝั่ง> as <เลข AS>');
      const peer = { ip: cleanIp(ip), as: wholeNumber(as, 1, NL.MAX_AS, 'เลข AS') };
      if (peers.length >= NL.LIST_MAX) fail(`เพิ่มได้ไม่เกิน ${NL.LIST_MAX} ราย`);
      saveBgp(ctx, { peers: [...peers.filter((x) => x.ip !== peer.ip), peer] });
      const now = ctx.dev.bgpPeers.find((x) => x.ip === peer.ip);
      return `เพิ่มเพื่อนบ้าน ${peer.ip} AS ${peer.as} แล้ว${now.up ? ' เชื่อมต่อสำเร็จ' : ` แต่ยังไม่เชื่อมต่อ: ${now.why}`}`;
    },
    network(ctx, [value]) {
      const { networks } = needBgp(ctx.dev);
      const x = bgpNetwork(value);
      if (networks.some((n) => n.dest === x.dest && n.mask === x.mask)) fail('ประกาศวงนี้อยู่แล้ว');
      if (networks.length >= NL.LIST_MAX) fail(`ประกาศได้ไม่เกิน ${NL.LIST_MAX} วง`);
      saveBgp(ctx, { networks: [...networks, x] });
      return `ประกาศ ${x.dest}/${NL.prefixLength(x.mask)} ผ่าน BGP แล้ว`;
    },
    acl: (ctx, words) => addRule(ctx, 'acl', words),
    acl6: (ctx, words) => addRule(ctx, 'acl6', words),
    forward({ net, dev }, [outside, word, target]) {
      const usage = 'วิธีใช้: add forward <พอร์ตภายนอก> to <ip>:<พอร์ต>';
      const [ip, inside, extra] = String(target || '').split(':');
      if (word !== 'to' || NL.parseIp(ip) === null || extra !== undefined) fail(usage);
      const outPort = NL.validPort(outside) || fail(usage);
      const inPort = NL.validPort(inside) || fail(usage);
      if (dev.forwards.some((x) => x.outPort === outPort)) fail(`พอร์ตภายนอก ${outPort} ถูกใช้แล้ว ลบของเดิมก่อน`);
      net.updateDevice(dev.id, { forwards: [...dev.forwards, { outPort, ip: cleanIp(ip), inPort }] });
      return `ส่งต่อพอร์ต ${outPort} ไป ${cleanIp(ip)}:${inPort} แล้ว`;
    },
  };

  const ROUTER_REMOVE = {
    zone(ctx, [value]) {
      const { dev } = ctx;
      const zone = zoneOf(value);
      if (!dev.zones.includes(zone)) fail(`ไม่มี Zone ${zone}`);
      for (const slot of [...dev.ports.flatMap((p) => [p, ...p.subs]), ...dev.rt.tunnels]) if (slot.zone === zone) NL.setExtras(slot, { ...slot, zone: '' });
      saveZones(ctx, { zones: dev.zones.filter((x) => x !== zone), zoneRules: dev.zoneRules.filter((x) => x.from !== zone && x.to !== zone) });
      return `ลบ Zone ${zone} และกฎที่ใช้ Zone นี้แล้ว`;
    },
    policy(ctx, words) {
      const rule = policyOf(ctx.dev, words);
      const left = ctx.dev.zoneRules.filter((x) => !samePolicy(x, rule));
      if (left.length === ctx.dev.zoneRules.length) fail('ไม่มีกฎนี้');
      saveZones(ctx, { zoneRules: left });
      return 'ลบกฎแล้ว';
    },
    vpn({ net, dev }, [value]) {
      const left = dev.vpns.filter((x) => x.seq !== Number(value));
      if (left.length === dev.vpns.length) fail(`ไม่มี VPN ข้อ ${value || ''}`);
      net.updateDevice(dev.id, { vpns: left });
      return `ลบ VPN ข้อ ${value} แล้ว`;
    },
    route: (ctx, words) => removeRoute(ctx, ...words),
    static({ net, dev }, [ip]) {
      const left = dev.natStatic.filter((x) => x.inside !== ip);
      if (left.length === dev.natStatic.length) fail(`ไม่มี NAT แบบ Static ของ ${ip || ''}`);
      dev.nat.clear();
      net.updateDevice(dev.id, { natStatic: left });
      return `ลบ NAT แบบ Static ของ ${ip} แล้ว`;
    },
    peer(ctx, [ip]) {
      const { peers } = needBgp(ctx.dev);
      if (!peers.some((x) => x.ip === ip)) fail(`ไม่มีเพื่อนบ้าน ${ip || ''}`);
      saveBgp(ctx, { peers: peers.filter((x) => x.ip !== ip) });
      return `ลบเพื่อนบ้าน ${ip} แล้ว`;
    },
    network(ctx, [value]) {
      const { networks } = needBgp(ctx.dev);
      const x = bgpNetwork(value);
      const left = networks.filter((n) => n.dest !== x.dest || n.mask !== x.mask);
      if (left.length === networks.length) fail('ไม่ได้ประกาศวงนี้อยู่');
      saveBgp(ctx, { networks: left });
      return `เลิกประกาศ ${x.dest}/${NL.prefixLength(x.mask)} แล้ว`;
    },
    acl: (ctx, [n]) => removeRule(ctx, 'acl', n),
    acl6: (ctx, [n]) => removeRule(ctx, 'acl6', n),
    forward({ net, dev }, [value]) {
      const left = dev.forwards.filter((x) => x.outPort !== Number(value));
      if (left.length === dev.forwards.length) fail(`ไม่มี Port Forwarding ของพอร์ต ${value || ''}`);
      net.updateDevice(dev.id, { forwards: left });
      return `ลบ Port Forwarding ของพอร์ต ${value} แล้ว`;
    },
  };

  const SWITCH_ADD = {
    binding({ net, dev }, [value, word, tag, word2, ip, extra]) {
      const mac = NL.normalMac(value || '');
      if (!mac || word !== 'vlan' || word2 !== 'ip' || NL.parseIp(ip) === null || extra !== undefined) fail('วิธีใช้: add binding <MAC> vlan <เลข> ip <ip>');
      const item = { mac, vlan: wholeNumber(tag, 1, 4094, 'VLAN'), ip: cleanIp(ip) };
      const others = dev.arpAllow.filter((x) => x.vlan !== item.vlan || x.mac !== mac);
      if (others.length >= NL.LIST_MAX) fail(`เพิ่มได้ไม่เกิน ${NL.LIST_MAX} เครื่อง`);
      net.updateDevice(dev.id, { arpAllow: [...others, item] });
      return `เชื่อว่า ${mac} ใช้ ${item.ip} ใน VLAN ${item.vlan}`;
    },
    route(ctx, words) {
      needLayer3(ctx.dev);
      return ROUTER_ADD.route(ctx, words);
    },
  };

  const SWITCH_REMOVE = {
    binding({ net, dev }, [value]) {
      const mac = NL.normalMac(value || '');
      const left = dev.arpAllow.filter((x) => x.mac !== mac);
      if (left.length === dev.arpAllow.length) fail(`ไม่มีรายการของ ${value || ''}`);
      net.updateDevice(dev.id, { arpAllow: left });
      return `ลบรายการของ ${mac} แล้ว`;
    },
    route: (ctx, words) => removeRoute(ctx, ...words),
    vlan({ net, dev }, [value]) {
      const left = dev.vlans.filter((x) => x.vlan !== Number(value));
      if (left.length === dev.vlans.length) fail(`VLAN ${value || ''} ยังไม่ได้ตั้งชื่อ`);
      net.updateDevice(dev.id, { vlans: left });
      return `ลบชื่อของ VLAN ${value} แล้ว พอร์ตที่ใช้ VLAN นี้ยังทำงานเหมือนเดิม`;
    },
  };

  const clearTable = (key) => ({ dev, refresh }) => {
    dev[key].clear();
    refresh();
    return 'ล้างตารางแล้ว';
  };

  /** ผู้ใช้ การเข้าจากเครื่องอื่น บันทึก เวลา และ SNMP */
  const manage = (remove) => ({ net, dev }, args, raw) => {
    if (!args[0]) fail(`วิธีใช้: ${remove ? 'remove' : 'set'} manage <${Object.keys(NL.Mgmt.EDIT).join('|')}> ${remove ? '[ค่าที่จะลบ]' : '<ค่า>'}`);
    try {
      NL.Mgmt.edit(net, dev, args[0], raw.slice(1), remove);
    } catch (err) {
      fail(err.message);
    }
    return remove ? 'ลบแล้ว' : 'บันทึกแล้ว';
  };
  // Routing เพิ่มเติม (routing.js)  คำสั่ง -> หัวข้อที่แก้
  const ROUTING_WORDS = {
    set: { igp: 'igp', ospfpriority: 'ospfpriority', ospfkey: 'ospfkey', routerid: 'routerid', eigrpas: 'eigrpas', tunnel: 'tunnel', pbr: 'policy' },
    add: { summary: 'summary', redistribute: 'redistribute', stub: 'stub', range: 'range', sla: 'sla' },
    remove: { summary: 'summary', redistribute: 'redistribute', stub: 'stub', range: 'range', sla: 'sla', pbr: 'policy', tunnel: 'tunnel' },
  };
  for (const [router, onSwitch, words] of [[ROUTER_SET, SWITCH_SET, ROUTING_WORDS.set], [ROUTER_ADD, SWITCH_ADD, ROUTING_WORDS.add], [ROUTER_REMOVE, SWITCH_REMOVE, ROUTING_WORDS.remove]]) {
    for (const [word, key] of Object.entries(words)) {
      router[word] = advanced(key, words === ROUTING_WORDS.remove);
      if (word !== 'tunnel') onSwitch[word] = router[word];
    }
  }
  for (const [key, lines] of Object.entries(NL.Routing.SHOW)) {
    ROUTER_SHOW[key] = ({ net, dev }, print) => lines(net, dev).forEach((x) => print(x));
    if (key !== 'tunnel') SWITCH_SHOW[key] = (ctx, print) => needLayer3(ctx.dev) && ROUTER_SHOW[key](ctx, print);
  }
  for (const menu of [ROUTER_SET, SWITCH_SET]) menu.manage = manage(false);
  for (const menu of [ROUTER_REMOVE, SWITCH_REMOVE]) menu.manage = manage(true);
  for (const menu of [ROUTER_SHOW, SWITCH_SHOW]) {
    for (const [key, lines] of Object.entries(NL.Mgmt.SHOW)) menu[key] = ({ net, dev, sim }, print) => lines(net, dev, sim).forEach((x) => print(x));
  }

  const MENUS = {
    router: { show: ROUTER_SHOW, set: ROUTER_SET, add: ROUTER_ADD, remove: ROUTER_REMOVE, clear: { arp: clearTable('arp'), nat: clearTable('nat') } },
    switch: { show: SWITCH_SHOW, set: SWITCH_SET, add: SWITCH_ADD, remove: SWITCH_REMOVE, clear: { mac: clearTable('macTable'), arp: clearTable('arp'), bindings: ({ net, dev }) => {
      net.updateDevice(dev.id, { bindings: [] });
      return 'ล้างรายการแล้ว เครื่องที่ใช้ DHCP ต้องขอ IP ใหม่จึงจะกลับเข้ารายการ';
    } } },
  };

  const MODE_HELP = [
    'แบบอุปกรณ์จริง (กด ? ดูคำสั่งที่ใช้ได้ กด Tab เติมคำ ย่อคำได้)',
    '  enable     configure terminal     interface <พอร์ต>     no <คำสั่ง>     exit | end',
    '  show running-config     copy running-config startup-config     reload',
  ];

  const HELP = {
    router: [
      'ดูสถานะ',
      '  show ports | links | cdp | lldp | routes | arp | acl | nat | neighbors | standby | bgp | zones | vpn | config',
      '  show protocols | dr | topology | tunnel | sla | pbr',
      'ทดสอบ',
      '  ping <ip> [จำนวน]     tracert <ip>',
      'ตั้งค่า (ใช้ได้ทั้ง IPv4 และ IPv6)',
      '  set ip lan1 192.168.1.254/24     set ip lan1.10 192.168.10.254/24',
      '  set ip lan1 2001:db8:1::1/64     set ip lan1 off     set ip6 lan1 off',
      '  add route 192.168.3.0/24 via 10.0.0.2     remove route 192.168.3.0/24',
      '  add route 192.168.3.0/24 via 10.0.1.2 distance 200 [track 1]     (ทางสำรอง ยิ่งเลขน้อยยิ่งถูกเลือกก่อน)',
      '  set routing off|rip|ospf     set routing eigrp 100     set cost lan1 10     set area lan1 1     set passive lan1 on|off',
      '  set port lan1 up|down     set port lan1 desc <ข้อความ>',
      '  set port lan1 speed auto|10|100|1000     set port lan1 duplex auto|full|half     set cdp|lldp on|off',
      '  set nat lan1 inside|outside|off     set relay lan1 <ip>|off',
      '  add forward 8080 to 192.168.1.10:80     remove forward 8080',
      '  add static 192.168.1.10 to 203.0.113.10     remove static 192.168.1.10',
      '  set natpool 203.0.113.20-203.0.113.30 [overload]     set natpool off',
      'Gateway สำรอง',
      '  set standby lan1 1 192.168.1.254 [priority 110] [preempt]     set standby lan1 off',
      'BGP',
      '  set bgp 65001|off     add peer 203.0.113.1 as 65002     add network 192.168.1.0/24',
      '  remove peer 203.0.113.1     remove network 192.168.1.0/24',
      'Routing เพิ่มเติม',
      '  set igp lan1 rip|ospf|eigrp|off|auto     (พอร์ตนี้ใช้คนละโปรโตคอลกับตัวหลัก)     set routerid 1.1.1.1|off',
      '  add redistribute static|connected|rip|ospf|eigrp|bgp|default to ospf [metric 20]     remove redistribute rip to ospf',
      '  set ospfpriority lan1 100     set ospfkey lan1 <รหัส>|off     add stub 1 [total]     add range 1 10.1.0.0/16',
      '  add summary lan1 10.1.0.0/16     (รวมวงที่ประกาศทาง lan1 ของ RIP และ EIGRP)',
      '  set tunnel 1 ip 172.16.0.1/30 from lan2 to 198.51.100.1     remove tunnel 1',
      '  add sla 1 8.8.8.8     add route 0.0.0.0/0 via 203.0.113.1 track 1',
      '  set pbr 10 via 10.0.0.2 [in lan1] [from 192.168.1.0/24] [to 10.9.0.0/16] [proto http]     remove pbr 10',
      'ACL (IPv6 ใช้คำว่า acl6)',
      '  add acl deny icmp from 192.168.2.0/24 to any in lan1     remove acl 1',
      '  set acl default permit|deny     set acl stateful|silent on|off',
      'Wi-Fi (Router รุ่นที่มี wlan1)',
      '  show wifi     set wifi ssid <ชื่อ>     set wifi password <รหัส>|off     set wifi band 2.4|5|6     set wifi channel <เลข>|auto',
      `  set wifi security ${Object.keys(NL.Wifi.SECURITY).join('|')}`,
      '  set wifi power high|medium|low     set wifi radius <ip> <กุญแจ>|off     set wifi dhcp <ip แรก>-<ip สุดท้าย> [dns]|off',
      'Firewall แบบ Zone (ต่าง Zone คุยไม่ได้จนกว่าจะมีกฎ)',
      '  add zone INSIDE     set zone lan1 INSIDE|off     remove zone INSIDE',
      '  add policy INSIDE to OUTSIDE any|icmp|dns|dhcp|http|https|esp     remove policy INSIDE to OUTSIDE any',
      'VPN ระหว่างสาขา',
      '  set vpn 10 peer 203.0.113.2 secret <กุญแจ> local 192.168.1.0/24 remote 192.168.2.0/24     remove vpn 10',
      'IPv6 เพิ่มเติม',
      '  set ip lan1.10 2001:db8:10::1/64     set relay6 lan1 <IPv6 ของ Server>|off     set routing6 off|ospf',
      'ดูแลเครื่อง (ผู้ใช้ SSH AAA Syslog NTP SNMP)',
      '  show logging | clock | ntp | snmp | ssh | users',
      '  set manage user admin 15 <รหัส>     set manage domain lab.local     set manage key     set manage transport ssh     set manage login local',
      '  set manage log|ntp|trap <ip>     set manage snmpro <community>     remove manage <หัวข้อ> [ค่า]',
      'อื่น ๆ',
      '  set name <ชื่อ>     clear arp | nat     cls',
      ...MODE_HELP,
    ],
    switch: [
      'ดูสถานะ',
      '  show ports | links | vlan | mac | stp [vlan] | poe | cdp | lldp | storm | security | channel | snooping | inspection | config',
      'พอร์ตและ VLAN',
      '  set port p1 up|down     set port p1 desc <ข้อความ>',
      '  set port p1 access 10     set vlan 10 name <ชื่อ>     remove vlan 10',
      '  set port p8 trunk     set port p8 allowed 10,20|all     set port p8 native 99',
      'สาย ไฟเลี้ยง และเสียง',
      '  set port p1 speed auto|10|100|1000     set port p1 duplex auto|full|half     set port p1 mdix on|off',
      '  set port p1 poe on|off     set poe budget 120     set port p1 voice 20|off',
      '  set cdp on|off     set lldp on|off     set port p1 cdp|lldp on|off',
      'STP (แยกตาม VLAN)',
      '  set stp on|off     set priority 4096     set stp vlan 10 priority 4096|off',
      '  set stp vlan 10 root primary|secondary     set port p1 stpcost 10|auto',
      '  set port p1 portfast|bpduguard|bpdufilter on|off     set port p1 guard root|loop|off',
      'กันข้อมูลท่วมและ Router ปลอม',
      '  set port p1 storm 20|off     set port p1 stormaction drop|shutdown     set port p1 raguard on|off',
      'Port Security',
      '  set port p1 security on|off     set port p1 security max 2',
      '  set port p1 security action shutdown|restrict|protect',
      '  set port p1 security sticky on|off | mac <MAC> | clear',
      'กัน DHCP และ ARP ปลอม',
      '  set snooping on|off     set snooping vlan 10,20|all     set port p8 trust dhcp on|off',
      '  set inspection on|off     set inspection vlan 10,20|all     set port p8 trust arp on|off',
      '  add binding <MAC> vlan 10 ip 192.168.10.5     remove binding <MAC>',
      'EtherChannel',
      '  set port p7 channel 1 active|passive|on     set port p7 channel off',
      'Layer 3',
      '  set layer3 on|off     set ip vlan10 192.168.10.254/24     set relay vlan10 <ip>|off',
      '  add route 192.168.3.0/24 via 10.0.0.2     set routing off|rip|ospf',
      '  set area vlan10 1     set passive vlan10 on|off     set standby vlan10 1 192.168.10.1 [priority 110] [preempt]',
      '  show routes | arp | neighbors | standby     ping <ip>     tracert <ip>',
      'ดูแลเครื่อง (ผู้ใช้ SSH AAA Syslog NTP SNMP)',
      '  show logging | clock | ntp | snmp | ssh | users',
      '  set manage user admin 15 <รหัส>     set manage domain lab.local     set manage key     set manage transport ssh     set manage login local',
      '  set manage log|ntp|trap <ip>     set manage snmpro <community>     remove manage <หัวข้อ> [ค่า]',
      'อื่น ๆ',
      '  set name <ชื่อ>     clear mac | arp | bindings     cls',
      ...MODE_HELP,
    ],
  };

  async function execute(ctx, words, print) {
    const { sim, dev, busy, refresh } = ctx;
    const command = words[0].toLowerCase();
    const rest = words.slice(1);
    if (command === 'help' || command === '?') {
      for (const line of HELP[dev.type]) print(line);
      return;
    }
    if (NL.hasStack(dev) && (command === 'ping' || command === 'tracert')) {
      const count = command === 'ping' && rest[1] !== undefined ? wholeNumber(rest[1], 1, 50, 'จำนวนครั้ง') : 4;
      if (!rest[0]) fail(`วิธีใช้: ${command} <ip>${command === 'ping' ? ' [จำนวน 1-50]' : ''}`);
      const out = (line) => {
        print(line);
        refresh();
      };
      await busy(() => (command === 'ping' ? sim.ping(dev, rest[0], count, out) : sim.tracert(dev, rest[0], out)));
      return;
    }
    if (command === 'ping' || command === 'tracert') fail('Switch นี้ยังไม่มี IP ของตัวเอง จึง Ping ไม่ได้ ตั้งก่อนด้วย set ip vlan1 <ip>/<prefix> หรือ interface vlan 1');
    const menus = MENUS[dev.type];
    const menu = Object.hasOwn(menus, command) ? menus[command] : fail(`ไม่รู้จักคำสั่ง “${words[0]}” พิมพ์ help เพื่อดูคำสั่งทั้งหมด`);
    let topic = (rest[0] || '').toLowerCase();
    // "show ip route" และ "show mac address-table" ให้ผลเหมือน show routes และ show mac
    if (command === 'show' && topic === 'ip' && /^routes?$/i.test(rest[1] || '')) topic = 'routes';
    else if (command === 'show' && Object.hasOwn(ALIAS, topic)) topic = ALIAS[topic];
    if (!Object.hasOwn(menu, topic)) fail(`${command} ต้องตามด้วย ${Object.keys(menu).join(', ')}`);
    const args = topic === 'name' ? rest.slice(1) : rest.slice(1).map((x) => x.toLowerCase());
    const done = menu[topic](ctx, command === 'show' ? print : args, rest.slice(1));
    if (typeof done === 'string') print(done);
  }

  async function run(ctx, raw, print) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    try {
      await execute(ctx, words, print);
    } catch (err) {
      if (!(err instanceof Problem)) throw err;
      print(err.message);
    }
    print('');
  }

  NL.Console = { run, execute, Problem, standbyProblem };
})();
