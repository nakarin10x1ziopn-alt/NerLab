/*
 * NetLab - Routing เพิ่มเติม
 * EIGRP, RIP และ OSPF บนเครื่องเดียวกัน (เลือกรายพอร์ต), Redistribution, DR/BDR, Stub Area, รหัสยืนยันเพื่อนบ้าน,
 * Summary, Policy Routing, GRE Tunnel และ IP SLA
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก wifi.js  หน้าตั้งค่าอยู่ใน routingui.js ส่วนคำสั่งอยู่ใน console.js และ cli.js
 *
 * ค่าที่บันทึก
 *   dev.routing = โปรโตคอลหลักของเครื่อง ('' | 'rip' | 'ospf' | 'eigrp')
 *   ทางเข้าออก: igp ('' = ตามเครื่อง, 'rip' | 'ospf' | 'eigrp' | 'off'), ospfPriority, ospfKey, summaries [{dest, mask}]
 *   dev.rt = {as, id, redistribute [{from, to, metric}], stubs [{area, total}], ranges [{area, dest, mask}],
 *             policies [{seq, port, src, srcMask, dst, dstMask, proto, via}], slas [{id, target}],
 *             tunnels [{id, ip, mask, source, dest, cost, ...ค่าของทางเข้าออก}]}
 *   Static Route: track = เลข IP SLA
 * ค่าขณะทำงาน (ไม่บันทึก): dev.learned, neighbors, strangers, border, seats, topology, exports และ net.tunnels, net.tracks
 *
 * สิ่งที่ย่อจากของจริง: ผลคำนวณตอนที่ทุกตัวแลกเส้นทางเสร็จแล้ว, ใช้ทางที่ดีที่สุดทางเดียว (ไม่แบ่งโหลด),
 * DR เลือกใหม่ทันทีเมื่อค่าเปลี่ยน, OSPF รับวงจากนอกแบบ E2 อย่างเดียว, ไม่มี NSSA และ Virtual Link
 */
'use strict';

(function () {
  const NL = window.NL;
  const ANY = '0.0.0.0';
  const PROTOCOLS = ['rip', 'ospf', 'eigrp'];
  const NAMES = { rip: 'RIP', ospf: 'OSPF', eigrp: 'EIGRP', bgp: 'BGP', static: 'Static', connected: 'วงที่ต่อตรง', default: 'Default Route' };
  const SOURCES = ['connected', 'static', 'rip', 'ospf', 'eigrp', 'bgp', 'default'];
  const GROUP = { rip: '224.0.0.9', ospf: '224.0.0.5', eigrp: '224.0.0.10' };
  const GROUP_MAC = { rip: '01:00:5e:00:00:09', ospf: '01:00:5e:00:00:05', eigrp: '01:00:5e:00:00:0a' };
  const SEED = { rip: 1, ospf: 20, eigrp: 100000, bgp: 0 }; // Metric ของวงที่รับมาจากที่อื่น (EIGRP = Bandwidth เป็น Kbps)
  const RIP_MAX_HOPS = 15;
  const EXTERNAL_DISTANCE = 170; // EIGRP วงที่มาจากนอก
  const SUMMARY_DISTANCE = 5;
  const TUNNEL_COST = 1000;
  const TUNNEL_PORT = -2;       // อุโมงค์ไม่ผูกกับพอร์ตจริง (SVI ใช้ -1)
  const TUNNEL_MAX = 10;
  const ID_MAX = 255;
  const KEY_MAX = 16;
  const ROUNDS = 12;            // Redistribution, อุโมงค์ และ IP SLA ขึ้นกับผลของกันและกัน จึงคำนวณซ้ำจนนิ่ง

  const { parseIp, networkOf, sameSubnet, prefixLength, wholeIn, isValidRouteMask } = NL;
  const list = (value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const ipOr = (value) => (typeof value === 'string' && parseIp(value) !== null ? NL.ipToStr(parseIp(value)) : '');
  const nameOf = (x) => `${x.dest}/${x.mask}`;
  const spanText = (x) => `${x.dest}/${prefixLength(x.mask)}`;
  const covers = (big, small) => prefixLength(small.mask) >= prefixLength(big.mask) && sameSubnet(big.dest, small.dest, big.mask);
  const isDefault = (x) => x.dest === ANY && x.mask === ANY;
  const keyText = (value) => (typeof value === 'string' && /^[\x21-\x7e]{1,16}$/.test(value) ? value : '');

  /* ------------------------------------------------------------------ */
  /* ค่าที่บันทึก                                                         */
  /* ------------------------------------------------------------------ */
  /** วงที่ถูกต้องและไม่ซ้ำ */
  function spans(src, extra) {
    const seen = new Set();
    return list(src).filter((x) => parseIp(x.dest) !== null && isValidRouteMask(x.mask))
      .map((x) => ({ ...(extra ? extra(x) : {}), dest: networkOf(x.dest, x.mask), mask: x.mask }))
      .filter((x) => !seen.has(JSON.stringify(x)) && seen.add(JSON.stringify(x))).slice(0, NL.LIST_MAX);
  }

  /** เรียงแบบเดียวเสมอ running-config ที่วางกลับจึงได้ค่าเดิมทุกตัวอักษร */
  const inOrder = (rows) => {
    const rank = (x) => [...PROTOCOLS, 'bgp'].indexOf(x.to) * 10 + SOURCES.indexOf(x.from);
    return [...rows].sort((a, b) => rank(a) - rank(b));
  };

  const once = (rows, key) => {
    const seen = new Set();
    return rows.filter((x) => !seen.has(x[key]) && seen.add(x[key])).sort((a, b) => a[key] - b[key]);
  };

  /** ค่าเสริมของทางเข้าออก มีเฉพาะค่าที่ไม่ใช่ค่าเริ่มต้น */
  function ifaceExtras(saved) {
    const out = {};
    if ([...PROTOCOLS, 'off'].includes(saved.igp)) out.igp = saved.igp;
    if (wholeIn(saved.ospfPriority, 0, 255) && Number(saved.ospfPriority) !== 1) out.ospfPriority = Number(saved.ospfPriority);
    if (keyText(saved.ospfKey)) out.ospfKey = saved.ospfKey;
    const summaries = spans(saved.summaries);
    if (summaries.length) out.summaries = summaries;
    return out;
  }
  const EXTRA_KEYS = ['igp', 'ospfPriority', 'ospfKey', 'summaries'];

  const newTunnel = (id) => ({ id, ip: '', mask: '255.255.255.0', source: '', dest: '', cost: TUNNEL_COST });
  const portName = (value) => (typeof value === 'string' && /^[a-z]+\d+(\.\d+)?$/.test(value) ? value : '');

  function applySettings(dev, src) {
    if (dev.type !== 'router' && dev.type !== 'switch') return;
    const rt = src.rt && typeof src.rt === 'object' ? src.rt : {};
    const router = dev.type === 'router';
    const pairs = new Set();
    dev.routing = PROTOCOLS.includes(src.routing) ? src.routing : '';
    dev.rt = {
      as: wholeIn(rt.as, 1, NL.MAX_AS) ? Number(rt.as) : 1,
      id: ipOr(rt.id),
      redistribute: inOrder(list(rt.redistribute)
        .filter((x) => SOURCES.includes(x.from) && [...PROTOCOLS, ...(router ? ['bgp'] : [])].includes(x.to) && x.from !== x.to && !(x.from === 'default' && x.to === 'bgp') && (router || x.from !== 'bgp'))
        .filter((x) => !pairs.has(x.from + x.to) && pairs.add(x.from + x.to))
        .filter((x) => x.to !== 'bgp' || dev.bgp.as)
        .map((x) => ({ from: x.from, to: x.to, metric: validMetric(x.to, x.metric) }))),
      stubs: once(list(rt.stubs).filter((x) => wholeIn(x.area, 1, NL.MAX_AREA)).map((x) => ({ area: Number(x.area), total: x.total === true })), 'area'),
      ranges: spans(list(rt.ranges).filter((x) => wholeIn(x.area, 0, NL.MAX_AREA)), (x) => ({ area: Number(x.area) })),
      policies: once(list(rt.policies)
        .filter((x) => wholeIn(x.seq, 1, 9999) && ipOr(x.via))
        .map((x) => {
          const side = (ip, mask) => (ipOr(ip) && isValidRouteMask(mask) ? [networkOf(ip, mask), mask] : [ANY, ANY]);
          const [sourceNet, srcMask] = side(x.src, x.srcMask);
          const [dst, dstMask] = side(x.dst, x.dstMask);
          return { seq: Number(x.seq), port: portName(x.port), src: sourceNet, srcMask, dst, dstMask, proto: NL.ACL_KINDS.includes(x.proto) ? x.proto : 'any', via: ipOr(x.via) };
        }), 'seq').slice(0, NL.LIST_MAX),
      slas: once(list(rt.slas).filter((x) => wholeIn(x.id, 1, ID_MAX)).map((x) => ({ id: Number(x.id), target: ipOr(x.target) })), 'id').slice(0, NL.LIST_MAX),
      tunnels: router ? once(list(rt.tunnels).filter((x) => wholeIn(x.id, 1, ID_MAX)).map((x) => ({
        id: Number(x.id),
        ...(ipOr(x.ip) && NL.isValidMask(x.mask) ? { ip: ipOr(x.ip), mask: x.mask } : { ip: '', mask: '255.255.255.0' }),
        source: portName(x.source),
        dest: ipOr(x.dest),
        cost: wholeIn(x.cost, 1, 65535) ? Number(x.cost) : TUNNEL_COST,
        ...tunnelExtras(x),
      })), 'id').slice(0, TUNNEL_MAX) : [],
    };
  }

  const validMetric = (to, value) => (wholeIn(value, 1, { rip: RIP_MAX_HOPS, ospf: 16777214, eigrp: 10000000 }[to] || 0) ? Number(value) : 0); // 0 = ใช้ค่าปกติ

  /** อุโมงค์เป็นสายตรงสองฝั่ง จึงไม่มี Gateway สำรอง */
  function tunnelExtras(saved) {
    const { standby, ...rest } = NL.setExtras({}, saved);
    return rest;
  }

  const exportSettings = (dev) => (dev.rt ? { rt: copy(dev.rt) } : {});

  /** โปรโตคอลที่ทางเข้าออกนี้ใช้ หรือ '' */
  const protocolOf = (dev, iface) => (iface.igp ? (iface.igp === 'off' ? '' : iface.igp) : dev.routing);
  /** โปรโตคอลทั้งหมดของเครื่อง ตัวหลักมาก่อน */
  const protocolsOf = (net, dev) => [...new Set([dev.routing, ...net.ifaces(dev).filter((x) => x.ip).map((x) => protocolOf(dev, x))].filter(Boolean))];

  /** เลิกใช้โปรโตคอลทั้งเครื่อง: ล้างพอร์ตที่เลือกไว้และค่าที่ผูกกับโปรโตคอลนั้น */
  function stop(net, dev, proto) {
    const slots = [...dev.ports.flatMap((p) => [p, ...(p.subs || [])]), ...(dev.svis || []), ...dev.rt.tunnels];
    for (const slot of slots) if (slot.igp === proto) NL.setExtras(slot, { ...slot, igp: '' });
    dev.rt.redistribute = dev.rt.redistribute.filter((x) => x.to !== proto);
    if (proto === 'ospf') Object.assign(dev.rt, { stubs: [], ranges: [] });
    if (proto === 'eigrp') dev.rt.as = 1;
    net.updateDevice(dev.id, { ...(dev.routing === proto ? { routing: '' } : {}), ...(proto === 'bgp' ? { bgp: { as: 0, peers: [], networks: [] } } : {}) });
  }

  /** เครื่องนี้มีค่าของโปรโตคอลนี้อยู่หรือไม่ แม้ยังไม่มีพอร์ตใดใช้ */
  const uses = (net, dev, proto) => protocolsOf(net, dev).includes(proto) || dev.rt.redistribute.some((x) => x.to === proto)
    || (proto === 'ospf' && dev.rt.stubs.length + dev.rt.ranges.length > 0) || (proto === 'eigrp' && dev.rt.as !== 1);

  const tunnelName = (id) => 'tunnel' + id;
  /** ช่องที่เก็บค่าจริงของอุโมงค์จากชื่อ เช่น tunnel1 */
  const tunnelSlot = (dev, name) => ((dev.rt && dev.rt.tunnels) || []).find((x) => tunnelName(x.id) === name) || null;

  /* ------------------------------------------------------------------ */
  /* แก้ค่า (หน้าตั้งค่า console.js และ cli.js ใช้ร่วมกัน)                      */
  /* ------------------------------------------------------------------ */
  const wrong = (text) => {
    throw new Error(text);
  };
  const whole = (value, low, high, label) => (/^\d+$/.test(String(value === undefined ? '' : value)) && Number(value) >= low && Number(value) <= high ? Number(value) : wrong(`${label} ต้องเป็นเลข ${low} ถึง ${high}`));
  const address = (value, label) => ipOr(value) || wrong(`${label} ไม่ถูกต้อง (ตัวอย่าง 10.0.0.1)`);
  /** '10.1.0.0/16' หรือ 'any' */
  function spanOf(value, label) {
    if (value === 'any') return { dest: ANY, mask: ANY };
    const [ip, bits, extra] = String(value || '').split('/');
    if (!ipOr(ip) || !/^\d+$/.test(bits || '') || Number(bits) > 32 || extra !== undefined) wrong(`${label} ต้องเขียนแบบ 10.1.0.0/16`);
    const mask = NL.ipToStr(Number(bits) ? (0xffffffff << (32 - Number(bits))) >>> 0 : 0);
    return { dest: networkOf(ip, mask), mask };
  }
  const full = (rows, max) => rows.length >= max && wrong(`ตั้งได้ไม่เกิน ${max} รายการ`);
  /** ทางเข้าออกจากชื่อ คืนช่องที่เก็บค่าจริง */
  function slotNamed(net, dev, name) {
    const tunnel = tunnelSlot(dev, name);
    if (tunnel) return tunnel;
    const iface = net.ifaces(dev).find((x) => x.name === String(name || '').toLowerCase()) || wrong(`ไม่มีพอร์ต ${name || ''}`);
    if (iface.svi) return dev.svis.find((x) => x.vlan === iface.vlan);
    const port = dev.ports[iface.port];
    return iface.vlan ? port.subs.find((x) => x.vlan === iface.vlan) : port;
  }
  function changeSlot(net, dev, name, values) {
    const slot = slotNamed(net, dev, name);
    NL.setExtras(slot, { ...slot, ...values });
  }
  const without = (rows, test, text) => {
    const left = rows.filter((x) => !test(x));
    return left.length === rows.length ? wrong(text) : left;
  };
  const routerOnly = (dev) => dev.type !== 'router' && wrong('คำสั่งนี้ใช้ได้กับ Router เท่านั้น');

  // ชื่อ -> {usage, set(net, dev, คำ), remove(net, dev, คำ)}  แก้ค่าใน dev แล้วโยน Error เมื่อค่าผิด
  const EDIT = {
    igp: {
      usage: 'set igp <พอร์ต> rip|ospf|eigrp|off|auto',
      set(net, dev, [name, value]) {
        if (![...PROTOCOLS, 'off', 'auto'].includes(value)) wrong('วิธีใช้: ' + this.usage);
        changeSlot(net, dev, name, { igp: value === 'auto' ? '' : value });
      },
    },
    ospfpriority: {
      usage: 'set ospfpriority <พอร์ต> <0-255>',
      set: (net, dev, [name, value]) => changeSlot(net, dev, name, { ospfPriority: whole(value, 0, 255, 'Priority') }),
    },
    ospfkey: {
      usage: 'set ospfkey <พอร์ต> <รหัส>|off',
      set(net, dev, [name, value]) {
        if (value !== 'off' && !keyText(value)) wrong(`รหัสยืนยันต้องยาว 1 ถึง ${KEY_MAX} ตัว ใช้ตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง`);
        changeSlot(net, dev, name, { ospfKey: value === 'off' ? '' : value });
      },
    },
    routerid: {
      usage: 'set routerid <ip>|off',
      set: (net, dev, [value]) => { dev.rt.id = value === 'off' ? '' : address(value, 'Router ID'); },
    },
    eigrpas: {
      usage: 'set eigrpas <1-65535>',
      set: (net, dev, [value]) => { dev.rt.as = whole(value, 1, NL.MAX_AS, 'เลข AS ของ EIGRP'); },
    },
    summary: {
      usage: 'add summary <พอร์ต> <วง>/<prefix>',
      set(net, dev, [name, value]) {
        const span = spanOf(value, 'วงที่รวม');
        const old = slotNamed(net, dev, name).summaries || [];
        if (old.some((x) => nameOf(x) === nameOf(span))) return;
        full(old, 10);
        changeSlot(net, dev, name, { summaries: [...old, span] });
      },
      remove(net, dev, [name, value]) {
        const span = spanOf(value, 'วงที่รวม');
        changeSlot(net, dev, name, { summaries: without(slotNamed(net, dev, name).summaries || [], (x) => nameOf(x) === nameOf(span), 'ไม่มี Summary นี้') });
      },
    },
    redistribute: {
      usage: 'add redistribute <ที่มา> to <โปรโตคอล> [metric <เลข>]',
      set(net, dev, [from, word, to, extra, metric]) {
        const targets = [...PROTOCOLS, ...(dev.type === 'router' ? ['bgp'] : [])];
        if (word !== 'to' || !SOURCES.includes(from) || !targets.includes(to) || (extra !== undefined && extra !== 'metric')) wrong(`วิธีใช้: ${this.usage} ที่มาเป็น ${SOURCES.join(', ')} ส่วนโปรโตคอลเป็น ${targets.join(', ')}`);
        if (from === to) wrong('ที่มากับโปรโตคอลปลายทางต้องต่างกัน');
        if (from === 'default' && to === 'bgp') wrong('BGP ประกาศ Default Route จากที่นี่ไม่ได้');
        if (from === 'bgp' && dev.type !== 'router') wrong('Switch Layer 3 ไม่มี BGP');
        if (extra && !validMetric(to, metric)) wrong(to === 'bgp' ? 'BGP ไม่ใช้ metric' : `metric ของ ${NAMES[to]} ต้องเป็นเลข 1 ถึง ${{ rip: RIP_MAX_HOPS, ospf: 16777214, eigrp: '10000000 (Bandwidth เป็น Kbps)' }[to]}`);
        const row = { from, to, metric: extra ? Number(metric) : 0 };
        const at = dev.rt.redistribute.findIndex((x) => x.from === from && x.to === to);
        if (to === 'bgp' && !dev.bgp.as) wrong('ยังไม่ได้เปิด BGP เปิดก่อนด้วย set bgp <เลข AS>');
        dev.rt.redistribute = inOrder(at < 0 ? [...dev.rt.redistribute, row] : dev.rt.redistribute.map((x, i) => (i === at ? row : x)));
      },
      remove: (net, dev, [from, , to]) => { dev.rt.redistribute = without(dev.rt.redistribute, (x) => x.from === from && x.to === to, 'ไม่ได้ตั้ง Redistribution นี้ไว้'); },
    },
    stub: {
      usage: 'add stub <area> [total]',
      set(net, dev, [value, word]) {
        const area = whole(value, 1, NL.MAX_AREA, 'Area ที่เป็น Stub');
        if (word !== undefined && word !== 'total') wrong('วิธีใช้: ' + this.usage);
        dev.rt.stubs = [...dev.rt.stubs.filter((x) => x.area !== area), { area, total: word === 'total' }].sort((a, b) => a.area - b.area);
      },
      remove: (net, dev, [value]) => { dev.rt.stubs = without(dev.rt.stubs, (x) => String(x.area) === String(value), `Area ${value || ''} ไม่ได้ตั้งเป็น Stub`); },
    },
    range: {
      usage: 'add range <area> <วง>/<prefix>',
      set(net, dev, [value, text]) {
        const row = { area: whole(value, 0, NL.MAX_AREA, 'Area'), ...spanOf(text, 'วงที่รวม') };
        if (dev.rt.ranges.some((x) => x.area === row.area && nameOf(x) === nameOf(row))) return;
        full(dev.rt.ranges, NL.LIST_MAX);
        dev.rt.ranges = [...dev.rt.ranges, row];
      },
      remove(net, dev, [value, text]) {
        const span = spanOf(text, 'วงที่รวม');
        dev.rt.ranges = without(dev.rt.ranges, (x) => String(x.area) === String(value) && nameOf(x) === nameOf(span), 'ไม่มีการรวมวงนี้');
      },
    },
    policy: {
      usage: 'set pbr <ลำดับ> via <ip> [in <พอร์ต>] [from <วง>/<prefix>] [to <วง>/<prefix>] [proto <ชนิด>]',
      set(net, dev, [value, ...words]) {
        const seq = whole(value, 1, 9999, 'ลำดับ');
        const old = dev.rt.policies.find((x) => x.seq === seq);
        const row = { seq, port: '', src: ANY, srcMask: ANY, dst: ANY, dstMask: ANY, proto: 'any', via: '' };
        for (let i = 0; i < words.length; i += 2) {
          const at = words[i + 1];
          if (words[i] === 'via') row.via = address(at, 'Next Hop');
          else if (words[i] === 'in') row.port = (net.ifaces(dev).find((x) => x.name === at) || wrong(`ไม่มีพอร์ต ${at || ''}`)).name;
          else if (words[i] === 'from') [row.src, row.srcMask] = Object.values(spanOf(at, 'วงต้นทาง'));
          else if (words[i] === 'to') [row.dst, row.dstMask] = Object.values(spanOf(at, 'วงปลายทาง'));
          else if (words[i] === 'proto') row.proto = ['any', ...NL.ACL_KINDS].includes(at) ? at : wrong(`ชนิดต้องเป็น any, ${NL.ACL_KINDS.join(', ')}`);
          else wrong('วิธีใช้: ' + this.usage);
        }
        if (!row.via) wrong('ต้องระบุ Next Hop ด้วย via <ip>');
        if (net.ipsOf(dev).includes(row.via)) wrong('Next Hop ต้องเป็นของ Router ตัวถัดไป ไม่ใช่ของตัวเอง');
        if (!old) full(dev.rt.policies, NL.LIST_MAX);
        dev.rt.policies = [...dev.rt.policies.filter((x) => x.seq !== seq), row].sort((a, b) => a.seq - b.seq);
      },
      remove: (net, dev, [value]) => { dev.rt.policies = without(dev.rt.policies, (x) => String(x.seq) === String(value), `ไม่มี Policy ลำดับ ${value || ''}`); },
    },
    sla: {
      usage: 'add sla <เลข> <ip ที่ใช้ตรวจ>',
      set(net, dev, [value, ip]) {
        const id = whole(value, 1, ID_MAX, 'เลข IP SLA');
        const row = { id, target: ip === undefined ? '' : address(ip, 'IP ที่ใช้ตรวจ') };
        if (!dev.rt.slas.some((x) => x.id === id)) full(dev.rt.slas, NL.LIST_MAX);
        dev.rt.slas = [...dev.rt.slas.filter((x) => x.id !== id), row].sort((a, b) => a.id - b.id);
      },
      remove(net, dev, [value]) {
        if (dev.routes.some((x) => String(x.track) === String(value))) wrong(`ยังมี Static Route ที่ใช้ track ${value} ลบเส้นทางนั้นก่อน`);
        dev.rt.slas = without(dev.rt.slas, (x) => String(x.id) === String(value), `ไม่มี IP SLA ${value || ''}`);
      },
    },
    tunnel: {
      usage: 'set tunnel <เลข> [ip <ip>/<prefix>] [from <พอร์ต>] [to <ip ปลายอุโมงค์>] [cost <เลข>]',
      set(net, dev, [value, ...words]) {
        routerOnly(dev);
        const id = whole(value, 1, ID_MAX, 'เลขอุโมงค์');
        const old = dev.rt.tunnels.find((x) => x.id === id);
        if (!old) full(dev.rt.tunnels, TUNNEL_MAX);
        const row = { ...(old || newTunnel(id)) };
        for (let i = 0; i < words.length; i += 2) {
          const at = words[i + 1];
          if (words[i] === 'ip' && at === 'off') Object.assign(row, { ip: '', mask: '255.255.255.0' });
          else if (words[i] === 'ip') {
            const [ip, bits] = String(at || '').split('/');
            const { mask } = spanOf(at, 'IP ของอุโมงค์');
            const bad = bits === '32' ? 'ใช้ /32 กับอุโมงค์ไม่ได้' : NL.validateHostIp(ip, mask);
            if (bad) wrong(bad);
            const clash = net.ifaces(dev).find((x) => x.ip && x.name !== tunnelName(id) && NL.subnetsOverlap(x.ip, x.mask, ip, mask));
            if (clash) wrong(`อยู่วงเดียวกับ ${clash.name} แต่ละทางเข้าออกต้องอยู่คนละวง`);
            Object.assign(row, { ip: ipOr(ip), mask });
          } else if (words[i] === 'from') {
            const spot = net.ifaces(dev).find((x) => x.name === at) || wrong(`ไม่มีพอร์ต ${at || ''}`);
            if (spot.tunnel) wrong('ต้นอุโมงค์ต้องเป็นพอร์ตจริง ไม่ใช่อุโมงค์อื่น');
            row.source = spot.name;
          } else if (words[i] === 'to') row.dest = address(at, 'IP ปลายอุโมงค์');
          else if (words[i] === 'cost') row.cost = whole(at, 1, 65535, 'Cost');
          else wrong('วิธีใช้: ' + this.usage);
        }
        dev.rt.tunnels = [...dev.rt.tunnels.filter((x) => x.id !== id), row].sort((a, b) => a.id - b.id);
      },
      remove(net, dev, [value]) {
        const id = String(value || '').replace(/^tunnel/, '');
        dev.rt.tunnels = without(dev.rt.tunnels, (x) => String(x.id) === id, `ไม่มี tunnel${id}`);
        dev.rt.policies = dev.rt.policies.map((x) => (x.port === tunnelName(id) ? { ...x, port: '' } : x));
      },
    },
  };

  /** แก้หนึ่งค่า ถ้าค่าผิดโยน Error พร้อมข้อความและไม่แก้อะไร */
  function edit(net, dev, key, words, remove) {
    const run = EDIT[key][remove ? 'remove' : 'set'];
    if (!run) wrong('วิธีใช้: ' + EDIT[key].usage);
    run.call(EDIT[key], net, dev, words);
    net.updateDevice(dev.id, {});
  }

  /* ------------------------------------------------------------------ */
  /* พิมพ์ Config                                                        */
  /* ------------------------------------------------------------------ */
  const wild = (mask) => NL.ipToStr(~parseIp(mask) >>> 0);

  /** ค่าของทางเข้าออกแบบ NetLab */
  const ifaceSetLines = (name, x) => [
    ...(x.igp ? [`set igp ${name} ${x.igp}`] : []),
    ...(x.ospfPriority === undefined || x.ospfPriority === 1 ? [] : [`set ospfpriority ${name} ${x.ospfPriority}`]),
    ...(x.ospfKey ? [`set ospfkey ${name} ${x.ospfKey}`] : []),
    ...(x.summaries || []).map((s) => `add summary ${name} ${spanText(s)}`),
  ];

  /** ค่าของทางเข้าออกแบบอุปกรณ์จริง */
  const ifaceCliLines = (dev, x) => [
    ...(x.igp ? [` ip router ${{ off: 'none', ospf: 'ospf 1', eigrp: `eigrp ${dev.rt.as}`, rip: 'rip' }[x.igp]}`] : []),
    ...(x.ospfPriority === undefined || x.ospfPriority === 1 ? [] : [` ip ospf priority ${x.ospfPriority}`]),
    ...(x.ospfKey ? [` ip ospf message-digest-key 1 md5 ${x.ospfKey}`] : []),
    ...(x.summaries || []).map((s) => ` ip summary-address ${s.dest} ${s.mask}`),
  ];

  const tunnelSetLine = (x) => `set tunnel ${x.id}${x.ip ? ` ip ${x.ip}/${prefixLength(x.mask)}` : ''}${x.source ? ` from ${x.source}` : ''}${x.dest ? ` to ${x.dest}` : ''}${x.cost === TUNNEL_COST ? '' : ` cost ${x.cost}`}`;
  const policyLine = (x) => `set pbr ${x.seq} via ${x.via}${x.port ? ` in ${x.port}` : ''}${x.srcMask === ANY ? '' : ` from ${x.src}/${prefixLength(x.srcMask)}`}${x.dstMask === ANY ? '' : ` to ${x.dst}/${prefixLength(x.dstMask)}`}${x.proto === 'any' ? '' : ` proto ${x.proto}`}`;

  /** ค่าของทั้งเครื่องแบบ NetLab (อุโมงค์พิมพ์แยก เพราะต้องมาก่อนค่าของทางเข้าออก) */
  const setLines = (dev) => [
    ...(dev.rt.as === 1 ? [] : [`set eigrpas ${dev.rt.as}`]),
    ...(dev.rt.id ? [`set routerid ${dev.rt.id}`] : []),
    ...dev.rt.redistribute.map((x) => `add redistribute ${x.from} to ${x.to}${x.metric ? ` metric ${x.metric}` : ''}`),
    ...dev.rt.stubs.map((x) => `add stub ${x.area}${x.total ? ' total' : ''}`),
    ...dev.rt.ranges.map((x) => `add range ${x.area} ${spanText(x)}`),
    ...dev.rt.policies.map(policyLine),
    ...dev.rt.slas.map((x) => `add sla ${x.id}${x.target ? ` ${x.target}` : ''}`),
  ];

  const fromText = (dev, from) => ({ ospf: 'ospf 1', eigrp: `eigrp ${dev.rt.as}`, bgp: `bgp ${(dev.bgp && dev.bgp.as) || 1}` }[from] || from);
  const metricText = (x) => (x.metric ? ` metric ${x.metric}${x.to === 'eigrp' ? ' 100 255 1 1500' : ''}` : '');
  const redistributeLines = (dev, to) => dev.rt.redistribute.filter((x) => x.to === to).map((x) => (x.from === 'default'
    ? ` default-information originate${metricText(x)}`
    : ` redistribute ${fromText(dev, x.from)}${metricText(x)}`));

  /** หัวข้อ router ... ของแต่ละโปรโตคอล  ค่าที่ไม่ใช่ของตัวหลักพิมพ์เฉพาะเมื่อมีค่าให้บอก */
  function routerParts(dev, passive) {
    const parts = [];
    const order = [dev.routing, ...PROTOCOLS.filter((x) => x !== dev.routing)].filter(Boolean);
    const idHome = ['ospf', 'eigrp'].includes(dev.routing) ? dev.routing : 'ospf';
    for (const proto of order) {
      const lines = [];
      if (proto === idHome && dev.rt.id) lines.push(` router-id ${dev.rt.id}`);
      if (proto === 'ospf') {
        lines.push(...dev.rt.stubs.map((x) => ` area ${x.area} stub${x.total ? ' no-summary' : ''}`));
        lines.push(...dev.rt.ranges.map((x) => ` area ${x.area} range ${x.dest} ${x.mask}`));
      }
      lines.push(...redistributeLines(dev, proto));
      if (proto === dev.routing) lines.push(...passive.map((name) => ` passive-interface ${name}`));
      if (proto !== dev.routing && !lines.length && !(proto === 'eigrp' && dev.rt.as !== 1)) continue;
      // เมื่อเครื่องไม่มีตัวหลัก บรรทัด router ... จะตั้งเป็นตัวหลัก จึงต้องบอกว่าใช้เฉพาะพอร์ตที่เลือก
      parts.push([`router ${{ ospf: 'ospf 1', rip: 'rip', eigrp: `eigrp ${dev.rt.as}` }[proto]}${dev.routing ? '' : ' selected-interfaces'}`, ...lines]);
    }
    return parts;
  }

  /** Policy Routing และ IP SLA แบบอุปกรณ์จริง (IP SLA ต้องมาก่อน ip route ที่ใช้ track) */
  const slaParts = (dev) => dev.rt.slas.map((x) => [`ip sla ${x.id}`, ...(x.target ? [` icmp-echo ${x.target}`] : [])]);
  const policyParts = (dev) => dev.rt.policies.map((x) => [`route-map NETLAB permit ${x.seq}`,
    ...(x.port ? [` match interface ${x.port}`] : []),
    ...(x.srcMask === ANY ? [] : [` match source ${x.src} ${wild(x.srcMask)}`]),
    ...(x.dstMask === ANY ? [] : [` match destination ${x.dst} ${wild(x.dstMask)}`]),
    ...(x.proto === 'any' ? [] : [` match protocol ${x.proto}`]),
    ` set ip next-hop ${x.via}`]);
  const tunnelCliLines = (x) => [
    ...(x.source ? [` tunnel source ${x.source}`] : []),
    ...(x.dest ? [` tunnel destination ${x.dest}`] : []),
    ...(x.cost === TUNNEL_COST ? [] : [` ip ospf cost ${x.cost}`]),
  ];

  /* ------------------------------------------------------------------ */
  /* Network                                                             */
  /* ------------------------------------------------------------------ */
  /** รวมวงย่อยที่อยู่ในช่วงให้เหลือวงเดียว  ถ้าไม่มีวงย่อยเลยก็ไม่ประกาศวงรวม */
  function summarise(rows, summaries) {
    let out = rows;
    for (const span of summaries || []) {
      const inside = out.filter((x) => covers(span, x));
      if (!inside.length) continue;
      const best = inside.reduce((a, b) => (b.metric < a.metric ? b : a));
      const trail = [...new Set(inside.flatMap((x) => x.trail || []))];
      const { ext, ...rest } = best; // วงที่รวมแล้วเป็นของเครื่องนี้เอง
      out = [...out.filter((x) => !inside.includes(x)), { ...rest, dest: span.dest, mask: span.mask, summary: true, ...(trail.length ? { trail } : {}) }];
    }
    return out;
  }

  const eigrpMetric = ({ bw, delay }) => 256 * (Math.floor(10000000 / bw) + Math.floor(delay / 10));

  Object.assign(NL.Network.prototype, {
    /** ทางเข้าออกของอุโมงค์ GRE ต่อท้ายพอร์ตจริงของ Router */
    tunnelIfaces(dev) {
      return ((dev.rt && dev.rt.tunnels) || []).map((x) => {
        const key = 't.' + x.id;
        return {
          port: TUNNEL_PORT, vlan: 0, tunnel: true, key, name: tunnelName(x.id), mac: dev.ports[0].mac,
          link: (this.tunnels.get(dev.id + '|' + key) || {}).up ? 'gre' : null,
          ip: x.ip, mask: x.mask, nat: '', helper: '', ip6: '', prefix6: 64, helper6: '', cost: x.cost,
          ...this.extrasOf(dev, key, x),
        };
      });
    },

    /** ความเร็ว (Kbps) และความหน่วง (ไมโครวินาที) ของทางเข้าออก ที่ EIGRP ใช้คิด Metric */
    speedOf(dev, iface) {
      if (iface.tunnel) return { bw: 100, delay: 50000 };
      const deal = iface.svi ? { speed: 1000 } : this.linkSpeed(dev, iface.port);
      const speed = deal ? deal.speed : 100;
      return { bw: speed * 1000, delay: { 1000: 10, 100: 100, 10: 1000 }[speed] || 100 };
    },

    /** หมายเลขประจำ Router: ที่ตั้งเอง หรือ IP สูงสุดของเครื่อง */
    routerId(dev) {
      if (dev.rt && dev.rt.id) return dev.rt.id;
      const ips = this.ifaces(dev).filter((x) => x.ip && x.link).map((x) => parseIp(x.ip));
      return ips.length ? NL.ipToStr(Math.max(...ips)) : ANY;
    },

    stubOf: (dev, area) => ((dev.rt && dev.rt.stubs) || []).find((x) => x.area === area) || null,

    /** เหตุผลที่ทางเข้าออกสองฝั่งเป็นเพื่อนบ้านกันไม่ได้ หรือ '' ถ้าเป็นได้ */
    neighborIssue(proto, dev, mine, otherDev, other) {
      if (!sameSubnet(mine.ip, other.ip, mine.mask)) return 'อยู่คนละวง';
      if (mine.mask !== other.mask) return 'Subnet Mask ไม่ตรงกัน';
      if (proto === 'ospf' && mine.area !== other.area) return `อยู่คนละ Area (ฝั่งนี้ ${mine.area} อีกฝั่ง ${other.area})`;
      if (mine.passive || other.passive) return `${mine.passive ? 'พอร์ตฝั่งนี้' : 'พอร์ตอีกฝั่ง'}เป็น Passive`;
      if (proto === 'eigrp' && dev.rt.as !== otherDev.rt.as) return `เลข AS ของ EIGRP ไม่ตรงกัน (ฝั่งนี้ ${dev.rt.as} อีกฝั่ง ${otherDev.rt.as})`;
      if (proto !== 'ospf') return '';
      if (mine.ospfKey !== other.ospfKey) return !mine.ospfKey ? 'อีกฝั่งใช้รหัสยืนยัน แต่พอร์ตฝั่งนี้ยังไม่ได้ตั้ง' : !other.ospfKey ? 'พอร์ตฝั่งนี้ใช้รหัสยืนยัน แต่อีกฝั่งยังไม่ได้ตั้ง' : 'รหัสยืนยันไม่ตรงกัน';
      if (Boolean(this.stubOf(dev, mine.area)) !== Boolean(this.stubOf(otherDev, other.area))) return `ตั้ง Stub ของ Area ${mine.area} ไว้ฝั่งเดียว Router ทุกตัวใน Area ต้องตั้งเหมือนกัน`;
      const members = mine.tunnel ? [] : [mine, ...this.segmentOf(dev, mine).filter((x) => x.iface.ip && protocolOf(x.dev, x.iface) === 'ospf').map((x) => x.iface)];
      if (members.length && members.every((x) => x.ospfPriority === 0)) return 'ทุกฝั่งตั้ง Priority เป็น 0 จึงไม่มีใครเป็น DR';
      return '';
    },

    /** routersOnSegment() ที่จำผลไว้ระหว่างคำนวณ (สายไม่เปลี่ยน มีแต่อุโมงค์ที่ขึ้นและลง) */
    segmentOf(dev, iface) {
      if (iface.tunnel || !this.segments) return this.routersOnSegment(dev, iface, true);
      const key = dev.id + '|' + iface.key;
      if (!this.segments.has(key)) this.segments.set(key, this.routersOnSegment(dev, iface, true));
      return this.segments.get(key).map((x) => ({ dev: x.dev, iface: x.iface }));
    },

    /**
     * คำนวณผลหลังทุก Router แลกเส้นทางกันเสร็จแล้ว
     * RIP นับ Router ที่ผ่าน, EIGRP คิดจากความเร็วและความหน่วง, OSPF รวม Cost และแบ่ง Area
     * แล้วเก็บเส้นทาง BGP และเส้นทาง IPv6 ต่อท้าย
     */
    computeRouting() {
      const routers = [...this.devices.values()].filter((d) => d.type === 'router' || d.type === 'switch');
      for (const dev of routers) Object.assign(dev, { bgpPeers: [], bgpTable: [], learned: [], neighbors: [], strangers: [], border: false, seats: [], topology: [], exports: {} });
      this.tunnels = new Map();
      this.tracks = new Map();
      this.segments = new Map();
      this.loops = new Set(); // อุโมงค์ที่เส้นทางไปปลายทางวนกลับเข้าตัวเอง ปิดไว้จนจบการคำนวณนี้
      const linked = routers.some((d) => d.rt.redistribute.length || d.rt.tunnels.length || d.routes.some((x) => x.track));
      let last = '';
      for (let round = 0; round < (linked ? ROUNDS : 1); round++) {
        this.checkTunnels(routers);
        if (round) this.checkTracks(routers);
        const nodes = this.findNeighbors(routers);
        this.nameDomains(routers, nodes);
        for (const dev of routers) dev.exports = isRouting(dev) ? Object.fromEntries([...PROTOCOLS, 'bgp'].map((to) => [to, this.redistributed(dev, to)])) : {};
        const found = new Map(routers.map((d) => [d.id, []]));
        for (const proto of ['rip', 'eigrp']) this.solveVector(nodes[proto], proto, found);
        this.solveOspf(nodes.ospf, found);
        for (const dev of routers) dev.learned = found.get(dev.id);
        this.computeBgp(routers.filter((d) => d.bgp && d.bgp.as));
        const now = JSON.stringify([routers.map((d) => d.learned), [...this.tunnels], [...this.tracks]]);
        if (now === last) break;
        last = now;
      }
      this.solveRoutes(routers, this.family6());
      this.segments = null;
      const now = JSON.stringify(routers.filter((d) => d.routing || d.routing6 || d.bgpPeers.length || d.neighbors.length).map((d) => [d.id, d.learned, d.neighbors, d.bgpPeers, d.bgpTable, d.learned6, d.neighbors6, d.exports, d.seats]));
      if (now !== this.routingState) this.routingVersion++;
      this.routingState = now;
    },

    /** จับคู่เพื่อนบ้านของแต่ละโปรโตคอล  คืน {rip, ospf, eigrp} เป็น Map ของ id -> {dev, ifaces, edges} */
    findNeighbors(routers) {
      const nodes = Object.fromEntries(PROTOCOLS.map((proto) => [proto, new Map()]));
      for (const dev of routers) {
        Object.assign(dev, { neighbors: [], strangers: [], seats: [] });
        if (!isRouting(dev)) continue;
        for (const iface of this.ifaces(dev)) {
          const proto = iface.ip && iface.link && protocolOf(dev, iface);
          if (!proto) continue;
          if (!nodes[proto].has(dev.id)) nodes[proto].set(dev.id, { dev, ifaces: [], edges: [] });
          const node = nodes[proto].get(dev.id);
          node.ifaces.push(iface);
          for (const other of this.segmentOf(dev, iface)) {
            if (!isRouting(other.dev) || !other.iface.ip || other.iface.ip === iface.ip || !other.iface.link || protocolOf(other.dev, other.iface) !== proto) continue;
            const spot = { key: iface.key, id: other.dev.id, ip: other.iface.ip };
            const why = this.neighborIssue(proto, dev, iface, other.dev, other.iface);
            if (why) dev.strangers.push({ ...spot, why });
            else {
              dev.neighbors.push(spot);
              node.edges.push({ id: other.dev.id, via: other.iface.ip, key: iface.key, area: iface.area, cost: iface.cost, iface, there: other.iface });
            }
          }
          if (proto === 'ospf' && !iface.tunnel && !iface.passive) dev.seats.push(this.electDr(dev, iface, node.edges.filter((x) => x.key === iface.key)));
        }
      }
      return nodes;
    },

    /** เลือก DR และ BDR ของวง: Priority สูงสุดก่อน แล้ว Router ID สูงสุด  Priority 0 ไม่ลงเลือก */
    electDr(dev, iface, edges) {
      const people = [{ id: dev.id, rid: this.routerId(dev), priority: iface.ospfPriority }, ...edges.map((x) => ({ id: x.id, rid: this.routerId(this.devices.get(x.id)), priority: x.there.ospfPriority }))];
      const ranked = people.filter((x) => x.priority > 0).sort((a, b) => b.priority - a.priority || parseIp(b.rid) - parseIp(a.rid) || (a.id < b.id ? -1 : 1));
      const [dr, bdr] = ranked.map((x) => x.id);
      return { key: iface.key, dr: dr || '', bdr: bdr || '', role: dr === dev.id ? 'DR' : bdr === dev.id ? 'BDR' : 'DROTHER' };
    },

    /** ตั้งชื่อกลุ่ม Router ที่แลกเส้นทางถึงกัน ใช้กันเส้นทางวนกลับเมื่อแลกข้ามโปรโตคอลหลายจุด */
    nameDomains(routers, nodes) {
      this.domains = new Map(routers.map((d) => [d.id, { ...(d.bgp && d.bgp.as ? { bgp: 'bgp:' + d.bgp.as } : {}) }]));
      for (const proto of PROTOCOLS) {
        for (const id of nodes[proto].keys()) {
          if (this.domains.get(id)[proto]) continue;
          const queue = [id];
          this.domains.get(id)[proto] = `${proto}:${id}`;
          while (queue.length) {
            for (const edge of nodes[proto].get(queue.shift()).edges) {
              const home = this.domains.get(edge.id);
              if (home[proto]) continue;
              home[proto] = `${proto}:${id}`;
              queue.push(edge.id);
            }
          }
        }
      }
    },

    /** วงที่เครื่องนี้นำจากที่อื่นมาประกาศใน to: [{dest, mask, metric, trail?}]  trail = กลุ่มที่วงนี้ผ่านมาแล้ว */
    redistributed(dev, to) {
      const rules = dev.rt.redistribute.filter((x) => x.to === to);
      const home = this.domains.get(dev.id);
      if (!rules.length || !home[to]) return [];
      const table = this.routingTable(dev).filter((x) => x.best && !x.drop);
      const out = new Map();
      for (const { from, metric } of rules) {
        for (const row of table) {
          const spoken = row.kind === 'connected' ? protocolOf(dev, row.iface) : '';
          const fits = from === 'default' ? isDefault(row) && row.kind !== to
            : !isDefault(row) && spoken !== to && (from === 'connected' ? row.kind === 'connected' : row.kind === from || spoken === from);
          if (!fits || out.has(nameOf(row))) continue;
          const source = PROTOCOLS.includes(row.kind) ? row.kind : PROTOCOLS.includes(from) ? from : '';
          const trail = [...new Set([...(row.trail || []), ...(row.path || []).map((as) => 'bgp:' + as), ...(source && home[source] ? [home[source]] : [])])];
          if (trail.includes(home[to])) continue;
          out.set(nameOf(row), { dest: row.dest, mask: row.mask, metric: metric || (from === 'default' && to === 'ospf' ? 1 : SEED[to]), ...(trail.length ? { trail } : {}) });
        }
      }
      return [...out.values()].sort((a, b) => parseIp(a.dest) - parseIp(b.dest) || prefixLength(a.mask) - prefixLength(b.mask));
    },

    /** เครื่องนี้อยู่ในกลุ่มที่วงนี้ผ่านมาแล้ว จึงรู้จักวงนี้จากต้นทางอยู่แล้ว */
    looped(id, route) {
      return Boolean(route.trail) && Object.values(this.domains.get(id)).some((x) => route.trail.includes(x));
    },

    /** RIP และ EIGRP: แต่ละรอบทุก Router ส่งตารางให้เพื่อนบ้าน แล้วเลือกทางที่ดีที่สุด จนไม่มีอะไรเปลี่ยน */
    solveVector(nodes, proto, found) {
      if (!nodes.size) return;
      const rip = proto === 'rip';
      const base = new Map();
      for (const [id, { dev, ifaces }] of nodes) {
        const own = new Map();
        for (const x of ifaces) own.set(`${networkOf(x.ip, x.mask)}/${x.mask}`, { dest: networkOf(x.ip, x.mask), mask: x.mask, metric: 0, key: x.key, own: true, ...(rip ? {} : this.speedOf(dev, x)) });
        for (const x of dev.exports[proto]) {
          if (!own.has(nameOf(x))) own.set(nameOf(x), { ...x, metric: rip ? x.metric - 1 : 0, key: '', own: true, ...(rip ? {} : { ext: true, bw: x.metric, delay: 100 }) });
        }
        if (!rip) for (const x of own.values()) x.metric = eigrpMetric(x);
        base.set(id, own);
      }
      const better = (a, b) => !b || (Number(Boolean(a.ext)) - Number(Boolean(b.ext)) || a.metric - b.metric || parseIp(a.via) - parseIp(b.via)) < 0;
      /** สิ่งที่ Router ตัวนี้บอกเพื่อนบ้านทาง iface: ไม่บอกวงที่ได้มาจากทางนั้นเอง (Split Horizon) */
      const tell = (table, iface) => summarise([...table.values()].filter((x) => x.key !== iface.key), iface.summaries);
      let tables = base;
      let offers = new Map();
      let last = '';
      for (let round = 0; round < nodes.size * 2 + 2; round++) {
        const next = new Map();
        offers = new Map();
        for (const [id, { dev, edges }] of nodes) {
          const table = new Map(base.get(id));
          const heard = new Map();
          for (const edge of edges) {
            const link = rip ? null : this.speedOf(dev, edge.iface);
            for (const x of tell(tables.get(edge.id), edge.there)) {
              const name = nameOf(x);
              if (base.get(id).has(name) || this.looped(id, x)) continue;
              const cost = rip ? {} : { bw: Math.min(x.bw, link.bw), delay: x.delay + link.delay };
              const route = { kind: proto, dest: x.dest, mask: x.mask, via: edge.via, key: edge.key, metric: rip ? x.metric + 1 : eigrpMetric(cost), ...cost, ...(x.ext ? { ext: true } : {}), ...(x.trail ? { trail: x.trail } : {}) };
              if (rip && route.metric > RIP_MAX_HOPS) continue;
              if (!rip) heard.set(name, [...(heard.get(name) || []), { via: route.via, key: route.key, metric: route.metric, reported: x.metric }]);
              if (better(route, table.get(name))) table.set(name, route);
            }
          }
          next.set(id, table);
          offers.set(id, heard);
        }
        tables = next;
        const now = JSON.stringify([...tables].map(([id, table]) => [id, [...table.values()]]));
        if (now === last) break;
        last = now;
      }
      for (const [id, { dev, ifaces }] of nodes) {
        const rows = [...tables.get(id).values()].filter((x) => !x.own).sort((a, b) => parseIp(a.dest) - parseIp(b.dest));
        found.get(id).push(...rows.map(({ bw, delay, ...x }) => ({ ...x, ...(x.ext ? { distance: EXTERNAL_DISTANCE } : {}) })));
        found.get(id).push(...dropRoutes(proto, [...tables.get(id).values()], ifaces.flatMap((x) => x.summaries)));
        if (rip) continue;
        // ตาราง Topology: ทางสำรองใช้ได้ทันทีเมื่อเพื่อนบ้านรายนั้นอยู่ใกล้ปลายทางกว่าเรา (Reported Distance < Feasible Distance)
        dev.topology = rows.map((x) => ({
          dest: x.dest, mask: x.mask, fd: x.metric, ext: Boolean(x.ext),
          paths: offers.get(id).get(nameOf(x)).map((p) => ({ ...p, role: p.via === x.via ? 'successor' : p.reported < x.metric ? 'feasible' : '' })).sort((a, b) => a.metric - b.metric),
        }));
      }
    },

    /**
     * OSPF: เส้นทางใน Area เดียวกันก่อน แล้วข้าม Area (ผ่าน ABR) แล้วจึงวงจากนอก OSPF
     */
    solveOspf(nodes, found) {
      const better = (a, b) => !b || (a.metric - b.metric || (a.forward || 0) - (b.forward || 0) || (parseIp(a.via) || 0) - (parseIp(b.via) || 0)) < 0;
      const offer = (routes, route) => {
        if (better(route, routes.get(nameOf(route)))) routes.set(nameOf(route), route);
      };
      /** ทางที่สั้นที่สุดจาก id ไปหา Router ทุกตัวใน Area  เท่ากันให้เลือก Next Hop ที่ IP น้อยกว่า */
      const pathsFrom = (id, area) => {
        const best = new Map([[id, { metric: 0, via: '', key: '' }]]);
        const done = new Set();
        for (;;) {
          let at = null;
          for (const [other, path] of best) if (!done.has(other) && (at === null || better(path, best.get(at)))) at = other;
          if (at === null) return best;
          done.add(at);
          const path = best.get(at);
          for (const edge of nodes.get(at).edges) {
            if (edge.area !== area) continue;
            const next = { metric: path.metric + edge.cost, via: at === id ? edge.via : path.via, key: at === id ? edge.key : path.key };
            if (!done.has(edge.id) && better(next, best.get(edge.id))) best.set(edge.id, next);
          }
        }
      };
      const maps = new Map(); // id -> {dev, own, paths, intra, inter, ext}
      for (const [id, { dev, ifaces }] of nodes) {
        const own = new Map();
        for (const x of ifaces) own.set(`${networkOf(x.ip, x.mask)}/${x.mask}`, { dest: networkOf(x.ip, x.mask), mask: x.mask, metric: x.cost, area: x.area });
        const paths = new Map([...new Set(ifaces.map((x) => x.area))].sort((a, b) => a - b).map((area) => [area, pathsFrom(id, area)]));
        const intra = new Map();
        for (const [area, best] of paths) {
          for (const [other, path] of best) {
            if (other === id) continue;
            for (const x of nodes.get(other).ifaces) {
              if (x.area !== area) continue;
              const route = { kind: 'ospf', dest: networkOf(x.ip, x.mask), mask: x.mask, via: path.via, key: path.key, metric: path.metric + x.cost, area };
              if (!own.has(nameOf(route))) offer(intra, route);
            }
          }
        }
        maps.set(id, { dev, own, paths, intra, inter: new Map(), ext: new Map() });
      }
      const isBorder = (map) => map.paths.has(0) && map.paths.size > 1;
      const known = (map, name) => map.own.has(name) || map.intra.has(name);
      /** วงใน Area ของ ABR หลังรวมตามที่ตั้งไว้ */
      const inside = (map) => {
        const rows = [...map.own.values(), ...map.intra.values()];
        return [...new Set(rows.map((x) => x.area))].flatMap((area) => summarise(rows.filter((x) => x.area === area), map.dev.rt.ranges.filter((x) => x.area === area)));
      };
      const cross = (id, area, routesOf) => {
        const mine = maps.get(id);
        for (const [other, path] of mine.paths.get(area)) {
          const border = maps.get(other);
          if (other === id || !isBorder(border)) continue;
          const stub = area ? this.stubOf(border.dev, area) : null;
          const send = (x) => {
            const route = { kind: 'ospf', dest: x.dest, mask: x.mask, via: path.via, key: path.key, metric: path.metric + x.metric, area, inter: true };
            if (x.area !== area && !known(mine, nameOf(route))) offer(mine.inter, route);
          };
          if (stub) send({ dest: ANY, mask: ANY, metric: 1 }); // Stub ไม่รับวงจากนอก ABR จึงแจก Default Route ให้แทน
          if (!stub || !stub.total) routesOf(border).forEach(send);
        }
      };
      for (const [id, map] of maps) if (map.paths.has(0)) cross(id, 0, inside);
      for (const [id, map] of maps) {
        if (map.paths.has(0)) continue;
        for (const area of map.paths.keys()) cross(id, area, (border) => [...inside(border), ...border.inter.values()]);
      }
      // วงจากนอก OSPF (E2): Metric คงที่ตามที่ผู้ประกาศตั้ง ถ้าเท่ากันเลือกผู้ประกาศที่ใกล้กว่า
      const open = (map, area) => !area || !this.stubOf(map.dev, area);
      const near = (map, target) => {
        let best = null;
        for (const [area, paths] of map.paths) if (open(map, area) && paths.has(target) && open(maps.get(target), area) && better(paths.get(target), best)) best = paths.get(target);
        return best;
      };
      const through = (id, areas, next) => {
        let best = null;
        for (const area of areas) {
          for (const [other, path] of maps.get(id).paths.get(area)) {
            const rest = other !== id && isBorder(maps.get(other)) && next(other);
            if (rest && better({ ...path, metric: path.metric + rest.metric }, best)) best = { ...path, metric: path.metric + rest.metric };
          }
        }
        return best;
      };
      for (const [target, source] of maps) {
        const routes = source.dev.exports.ospf;
        if (!routes.length || ![...source.paths.keys()].some((area) => open(source, area))) continue;
        const backbone = new Map(); // ระยะจาก Router ใน Area 0 ไปหาผู้ประกาศ
        for (const [id, map] of maps) {
          if (map.paths.has(0)) backbone.set(id, near(map, target) || through(id, [0], (other) => near(maps.get(other), target)));
        }
        for (const [id, map] of maps) {
          if (id === target) continue;
          const path = map.paths.has(0) ? backbone.get(id) : near(map, target) || through(id, [...map.paths.keys()].filter((area) => open(map, area)), (other) => backbone.get(other));
          if (!path) continue;
          for (const x of routes) {
            const route = { kind: 'ospf', dest: x.dest, mask: x.mask, via: path.via, key: path.key, metric: x.metric, forward: path.metric, ext: true, ...(x.trail ? { trail: x.trail } : {}) };
            if (!known(map, nameOf(x)) && !map.inter.has(nameOf(x)) && !this.looped(id, x)) offer(map.ext, route);
          }
        }
      }
      for (const [id, map] of maps) {
        const rows = [...map.intra.values(), ...map.inter.values(), ...map.ext.values()].map(({ area, forward, ...route }) => route);
        found.get(id).push(...rows.sort((a, b) => parseIp(a.dest) - parseIp(b.dest)));
        if (isBorder(map)) {
          for (const range of map.dev.rt.ranges) found.get(id).push(...dropRoutes('ospf', [...map.own.values(), ...map.intra.values()].filter((x) => x.area === range.area), [range]));
        }
        map.dev.border = isBorder(map);
      }
    },

    /* ---------- GRE Tunnel ---------- */
    /** ตรวจอุโมงค์ทั้งหมด  up = มีเส้นทางไปปลายทาง (เหมือนของจริง ไม่ได้แปลว่าอีกฝั่งตอบ)  peer = อีกฝั่งที่ตั้งค่าตรงกันและขึ้นอยู่ */
    checkTunnels(routers) {
      const states = new Map();
      for (const dev of routers) {
        for (const x of dev.rt.tunnels) states.set(`${dev.id}|t.${x.id}`, { dev, x, ...this.tunnelCheck(dev, x) });
      }
      const now = new Map();
      for (const [key, { dev, x, up, why, from }] of states) {
        const pair = up && [...states.values()].find((o) => o.dev !== dev && o.up && o.from === x.dest && o.x.dest === from);
        now.set(key, { up, from, why: up && !pair ? this.pairIssue(dev, x, from, states) : why, peer: pair ? { id: pair.dev.id, key: 't.' + pair.x.id } : null });
      }
      this.tunnels = now;
    },

    tunnelCheck(dev, x) {
      const down = (why, from) => ({ up: false, why, from: from || '' });
      const missing = [['ip', 'IP ของอุโมงค์'], ['source', 'พอร์ตต้นทาง'], ['dest', 'IP ปลายอุโมงค์']].filter(([key]) => !x[key]).map(([, label]) => label);
      if (missing.length) return down(`ยังไม่ได้ตั้ง${missing.join(', ')}`);
      const source = this.ifaces(dev).find((i) => i.name === x.source);
      if (!source || !source.ip) return down(`พอร์ต ${x.source} ยังไม่มี IP`);
      if (!source.link) return down(`พอร์ต ${x.source} ยังใช้งานไม่ได้`);
      if (this.ownIps(dev).includes(x.dest)) return down(`${x.dest} เป็น IP ของเครื่องนี้เอง`);
      const looping = `เส้นทางไป ${x.dest} วนกลับเข้าอุโมงค์เอง ปลายอุโมงค์ต้องไปถึงได้ทางพอร์ตจริง`;
      const key = `${dev.id}|t.${x.id}`;
      if (this.loops.has(key)) return down(looping, source.ip);
      const route = this.routeTo(dev, x.dest);
      if (!route) return down(`ไม่มีเส้นทางไปหา ${x.dest}`, source.ip);
      if (route.iface.tunnel) {
        this.loops.add(key);
        return down(looping, source.ip);
      }
      return { up: true, why: '', from: source.ip };
    },

    /** อุโมงค์ฝั่งนี้ขึ้นแล้วแต่ข้อมูลไปไม่ถึงอีกฝั่ง เพราะอะไร */
    pairIssue(dev, x, from, states) {
      const other = [...this.devices.values()].find((d) => d !== dev && d.type === 'router' && this.ipsOf(d).includes(x.dest));
      if (!other) return `ไม่พบ Router ที่ใช้ IP ${x.dest}`;
      const theirs = [...states.values()].filter((o) => o.dev === other);
      const back = theirs.find((o) => o.x.dest === from);
      if (!back) return `${other.name} ยังไม่ได้ตั้งอุโมงค์กลับมาหา ${from}`;
      if (!back.up) return `อุโมงค์ฝั่ง ${other.name} ยังไม่ขึ้น: ${back.why}`;
      return `${other.name} ใช้ ${back.from} เป็นต้นอุโมงค์ ไม่ใช่ ${x.dest}`;
    },

    tunnelState(dev, id) {
      return this.tunnels.get(`${dev.id}|t.${id}`) || { up: false, why: '', from: '', peer: null };
    },

    /* ---------- IP SLA ---------- */
    /** ผลตรวจของเส้นทางที่ใช้ track: {up, why} */
    trackOf(dev, route) {
      return this.tracks.get(`${dev.id}|${route.track}|${route.via}`) || { up: true, why: '' };
    },

    checkTracks(routers) {
      const now = new Map();
      for (const dev of routers) {
        for (const route of dev.routes) if (route.track) now.set(`${dev.id}|${route.track}|${route.via}`, this.probe(dev, route.track, route.via));
      }
      this.tracks = now;
    },

    /** ตรวจว่าไปถึงปลายทางของ IP SLA และกลับมาได้หรือไม่ โดยออกทาง via  (via ว่าง = ตามตาราง Routing) */
    probe(dev, id, via) {
      const sla = dev.rt.slas.find((x) => x.id === id);
      const no = (why) => ({ up: false, why });
      if (!sla || !sla.target) return no(`ยังไม่ได้ตั้ง IP SLA ${id}`);
      let first = null;
      if (via) {
        const iface = this.ifaces(dev).find((x) => x.ip && x.link && sameSubnet(x.ip, via, x.mask));
        if (!iface) return no(`ไม่มีพอร์ตที่ใช้งานได้ไปหา ${via}`);
        first = { iface, nextHop: via };
      } else first = this.routeTo(dev, sla.target);
      if (!first) return no(`ไม่มีเส้นทางไป ${sla.target}`);
      const there = this.walk(dev, sla.target, first);
      if (!there.end) return no(`ไป ${sla.target} ไม่ถึง (หยุดที่ ${there.at.name})`);
      const back = this.walk(there.end, first.iface.ip);
      return back.end === dev ? { up: true, why: '' } : no(`${sla.target} ตอบกลับมาไม่ถึง (หยุดที่ ${back.at.name})`);
    },

    /** เดินตามตาราง Routing ทีละเครื่องไปหา ip  คืน {end: เครื่องปลายทางหรือ null, at: เครื่องสุดท้ายที่ไปถึง} */
    walk(dev, ip, first) {
      let at = dev;
      for (let hops = 0; hops < 30; hops++) {
        if (this.ownIps(at).includes(ip)) return { end: at, at };
        if (hops && !NL.isRouter(at)) break;
        const route = (!hops && first) || this.routeTo(at, ip);
        const next = route && this.routersOnSegment(at, route.iface || { port: 0, vlan: at.voiceVlan || 0 }, false, false, true).find((x) => x.iface.ip === route.nextHop || x.iface.vip === route.nextHop);
        if (!next) break;
        at = next.dev;
      }
      return { end: null, at };
    },

    /* ---------- Policy Routing ---------- */
    /** เส้นทางที่ Policy กำหนดให้แพ็กเก็ตนี้ หรือ null ถ้าไม่มีข้อที่ตรงหรือ Next Hop ใช้ไม่ได้ */
    policyRoute(dev, port, frame, kind) {
      const rule = ((dev.rt && dev.rt.policies) || []).find((x) => (!x.port || x.port === port.name)
        && (x.proto === 'any' || x.proto === kind) && sameSubnet(x.src, frame.ip.src, x.srcMask) && sameSubnet(x.dst, frame.ip.dst, x.dstMask));
      if (!rule) return null;
      const iface = this.ifaces(dev).find((x) => x.ip && x.link && sameSubnet(x.ip, rule.via, x.mask));
      return iface ? { port: iface.port, iface, nextHop: rule.via, rule } : null;
    },
  });

  const isRouting = (dev) => NL.isRouter(dev);

  /** Router ที่รวมวงต้องทิ้งแพ็กเก็ตไปวงย่อยที่ไม่มีจริง ไม่อย่างนั้นจะวนกับ Default Route */
  const dropRoutes = (proto, rows, summaries) => {
    const seen = new Set();
    return summaries.filter((s) => !seen.has(nameOf(s)) && seen.add(nameOf(s)) && rows.some((x) => covers(s, x)) && !rows.some((x) => nameOf(x) === nameOf(s)))
      .map((s) => ({ kind: proto, dest: s.dest, mask: s.mask, via: '', key: '', drop: true, distance: SUMMARY_DISTANCE }));
  };

  /* ------------------------------------------------------------------ */
  /* Simulator: เฟรมประกาศเส้นทาง                                          */
  /* ------------------------------------------------------------------ */
  Object.assign(NL.Simulator.prototype, {
    /** ส่งประกาศเมื่อเส้นทางเปลี่ยน  ผลในตารางคำนวณไว้แล้วที่ computeRouting() เฟรมนี้มีไว้ให้เห็นว่าแลกอะไรกัน */
    announceRoutes() {
      if (this.announced === this.net.routingVersion) return;
      this.announced = this.net.routingVersion;
      this.seenLsa.clear();
      for (const dev of this.net.devices.values()) {
        if (!NL.isRouter(dev)) continue;
        this.announceBgp(dev);
        this.announceRoutes6(dev);
        if (!dev.neighbors.length) continue;
        const active = this.net.routingTable(dev).filter((x) => x.active && x.iface);
        for (const iface of this.net.ifaces(dev).filter((x) => dev.neighbors.some((n) => n.key === x.key))) {
          const proto = protocolOf(dev, iface);
          const table = active.filter((x) => (x.kind === 'connected' ? protocolOf(dev, x.iface) === proto : x.kind === proto));
          const outside = dev.exports[proto] || [];
          if (proto !== 'ospf') {
            // Split Horizon: ไม่ประกาศเส้นทางกลับไปทางที่เรียนรู้มา
            const rows = [...table.filter((x) => x.iface.key !== iface.key).map((x) => ({ dest: x.dest, mask: x.mask, metric: proto === 'rip' ? (x.metric || 0) + 1 : x.metric || eigrpMetric(this.net.speedOf(dev, x.iface)) })),
              ...outside.map((x) => ({ dest: x.dest, mask: x.mask, metric: proto === 'rip' ? x.metric : eigrpMetric({ bw: x.metric, delay: 100 }) }))];
            if (proto === 'eigrp') this.sendRouting(dev, iface, { op: 'hello', routes: [], as: dev.rt.as });
            this.sendRouting(dev, iface, { op: 'update', routes: summarise(rows, iface.summaries).map(({ dest, mask, metric }) => ({ dest, mask, metric })), ...(proto === 'eigrp' ? { as: dev.rt.as } : {}) }, proto === 'eigrp' ? 2 : undefined);
            continue;
          }
          const own = table.filter((x) => x.kind === 'connected' && x.iface.area === iface.area).map((x) => ({ dest: x.dest, mask: x.mask, metric: x.iface.cost }));
          const lsa = { op: 'lsa', origin: dev.name, originId: dev.id, version: this.announced, area: iface.area };
          this.sendRouting(dev, iface, { op: 'hello', routes: [], area: iface.area });
          this.sendRouting(dev, iface, { ...lsa, routes: own }, 2);
          const stub = iface.area ? this.net.stubOf(dev, iface.area) : null;
          if (outside.length && !stub) this.sendRouting(dev, iface, { ...lsa, op: 'external', routes: outside.map(({ dest, mask, metric }) => ({ dest, mask, metric })) }, 4);
          if (!dev.border) continue;
          // ABR สรุปวงของ Area อื่นให้ โดยวงที่ได้จาก Area 0 จะไม่ส่งกลับเข้า Area 0
          const others = table.filter((x) => !x.ext && (x.kind === 'connected' ? x.iface.area !== iface.area : x.iface.area !== iface.area && !(iface.area === 0 && x.inter)));
          const rows = others.map((x) => ({ dest: x.dest, mask: x.mask, metric: x.kind === 'connected' ? x.iface.cost : x.metric, area: x.iface.area }));
          const routes = stub && stub.total ? [] : [...new Set(rows.map((x) => x.area))].flatMap((area) => summarise(rows.filter((x) => x.area === area), dev.rt.ranges.filter((x) => x.area === area)));
          this.sendRouting(dev, iface, { ...lsa, op: 'summary', routes: [...(stub ? [{ dest: ANY, mask: ANY, metric: 1 }] : []), ...routes.map(({ dest, mask, metric }) => ({ dest, mask, metric }))] }, 3);
        }
      }
    },

    sendRouting(dev, iface, routing, delay) {
      const proto = protocolOf(dev, iface);
      const packet = { kind: proto.toUpperCase(), ip: { src: iface.ip, dst: GROUP[proto], ttl: 1 }, routing: proto === 'ospf' && iface.ospfKey ? { ...routing, auth: true } : routing };
      if (iface.tunnel) this.sendPacket(dev, { port: iface.port, iface, nextHop: GROUP[proto] }, packet, null, delay);
      else {
        const { kind, ip } = packet;
        this.transmit(dev, iface.port, { kind, vlan: iface.vlan || undefined, src: iface.mac, dst: GROUP_MAC[proto], hops: 0, ip, routing: packet.routing }, delay);
      }
    },

    routingReceive(dev, port, frame) {
      if (frame.kind === 'BGP') {
        const from = (dev.bgpPeers || []).find((x) => x.up && x.ip === frame.ip.src);
        if (!from) return { action: 'drop', note: `${frame.ip.src} ไม่ใช่เพื่อนบ้าน BGP ที่เชื่อมต่อสำเร็จ` };
        const looped = frame.routing.routes.filter((x) => x.path.includes(dev.bgp.as)).length;
        const chosen = dev.learned.filter((x) => x.kind === 'bgp' && x.via === from.ip).length;
        return { action: 'accept', note: `ได้เส้นทาง ${frame.routing.routes.length} วงจาก AS ${from.as} ใช้เป็นทางที่ดีที่สุด ${chosen} วง${looped ? ` ทิ้ง ${looped} วงที่ผ่าน AS ของตัวเองแล้วเพื่อกันวน` : ''}` };
      }
      if (protocolOf(dev, port) !== frame.kind.toLowerCase()) return { action: 'drop', note: protocolOf(dev, port) === dev.routing ? `Router นี้ไม่ได้เปิด ${frame.kind} จึงไม่สนใจ` : `พอร์ต ${port.name} ไม่ได้ใช้ ${frame.kind} จึงไม่สนใจ` };
      const peer = dev.neighbors.find((x) => x.key === port.key && x.ip === frame.ip.src);
      if (!peer) return { action: 'drop', note: `${frame.ip.src} ไม่ได้อยู่วงเดียวกับพอร์ต ${port.name} (ตรวจ IP และ Subnet Mask) จึงไม่นับเป็นเพื่อนบ้าน` };
      const { op, routes, origin, originId, version, area } = frame.routing;
      if (op === 'hello') return { action: 'accept', note: `รู้จัก ${frame.ip.src} เป็นเพื่อนบ้านทางพอร์ต ${port.name}${frame.routing.auth ? ' (รหัสยืนยันตรงกัน)' : ''}` };
      if (op === 'update') {
        const used = dev.learned.filter((x) => x.via === frame.ip.src).length;
        return { action: 'accept', note: `ได้เส้นทาง ${routes.length} วงจาก ${frame.ip.src} ใช้เป็นทางที่ดีที่สุด ${used} วง` };
      }
      const key = [dev.id, originId, version, op === 'external' ? '' : area, op].join('|');
      if (originId === dev.id || this.seenLsa.has(key)) return { action: 'drop', note: `มีข้อมูลของ ${origin} ชุดนี้แล้ว จึงไม่ส่งต่อซ้ำ` };
      this.seenLsa.add(key);
      const reach = (x) => (op === 'external' ? !x.area || !this.net.stubOf(dev, x.area) : x.area === area); // วงจากนอกกระจายทุก Area ยกเว้น Stub
      const others = this.net.ifaces(dev).filter((x) => x.key !== port.key && protocolOf(dev, x) === 'ospf' && reach(x) && dev.neighbors.some((n) => n.key === x.key));
      for (const iface of others) this.sendRouting(dev, iface, op === 'external' ? { ...frame.routing, area: iface.area } : frame.routing);
      const did = { summary: `จดวงของ Area อื่นที่ ${origin} สรุปมาให้`, external: `จดวงจากนอก OSPF ที่ ${origin} นำเข้ามา` }[op] || `จดวงที่ต่อกับ ${origin} ลงแผนที่เครือข่าย`;
      return { action: 'accept', note: `${did}${others.length ? ` แล้วส่งต่อให้เพื่อนบ้านอีก ${others.length} ทาง` : ''}` };
    },

    /* ---------- GRE ---------- */
    /** ห่อแพ็กเก็ตที่ต้องออกทางอุโมงค์  คืน {packet, route} ของแพ็กเก็ตชั้นนอก หรือ null ถ้าอุโมงค์ไม่ขึ้น */
    wrapGre(dev, iface, packet) {
      const x = tunnelSlot(dev, iface.name);
      const state = x && this.net.tunnelState(dev, x.id);
      if (!state || !state.up) return null;
      const outer = { kind: 'GRE', ip: { src: state.from, dst: x.dest, ttl: 64 }, gre: { inner: { kind: 'ICMP', ...packet } } };
      const route = this.net.routeTo(dev, x.dest);
      return route ? { packet: outer, route } : null;
    },

    /** แกะแพ็กเก็ตที่มาทางอุโมงค์ แล้วทำเหมือนเพิ่งเข้ามาทางพอร์ต tunnel นั้น */
    leaveGre(dev, frame) {
      const port = this.net.ifaces(dev).find((x) => {
        const slot = x.tunnel && tunnelSlot(dev, x.name);
        return slot && slot.dest === frame.ip.src && this.net.tunnelState(dev, slot.id).from === frame.ip.dst;
      });
      if (!port) return { action: 'drop', note: `ไม่มีอุโมงค์ที่ตั้งปลายทางเป็น ${frame.ip.src} จึงแกะไม่ได้` };
      if (!port.link) return { action: 'drop', note: `${port.name} ยังไม่ขึ้น: ${this.net.tunnelState(dev, tunnelSlot(dev, port.name).id).why}` };
      const inner = { ...copy(frame.gre.inner), src: port.mac, dst: port.mac, hops: 0 };
      const result = this.routerReceive(dev, TUNNEL_PORT, inner, port);
      return { action: result.action, note: `แกะซอง GRE จาก ${port.name} ได้แพ็กเก็ต ${inner.ip.src} → ${inner.ip.dst} • ${result.note}` };
    },
  });

  /* ------------------------------------------------------------------ */
  /* คำสั่ง show                                                         */
  /* ------------------------------------------------------------------ */
  function grid(headers, rows) {
    const width = headers.map((h, i) => Math.max(h.length, ...rows.map((row) => String(row[i]).length)));
    return [headers, ...rows].map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : String(cell).padEnd(width[i] + 2))).join('').trimEnd());
  }

  const SHOW = {
    /** บทบาท DR/BDR ของแต่ละพอร์ต */
    dr(net, dev) {
      if (!dev.seats.length) return ['ยังไม่มีพอร์ตที่ใช้ OSPF'];
      const name = (id) => (id ? net.devices.get(id).name : '-');
      const ifaces = net.ifaces(dev);
      return [`Router ID ${net.routerId(dev)}`, ...grid(['Port', 'Priority', 'Role', 'DR', 'BDR'], dev.seats.map((x) => {
        const iface = ifaces.find((i) => i.key === x.key);
        return [iface.name, iface.ospfPriority, x.role, name(x.dr), name(x.bdr)];
      }))];
    },
    topology(net, dev) {
      if (!dev.topology.length) return ['ยังไม่มีเส้นทางจาก EIGRP'];
      return dev.topology.flatMap((x) => [`${spanText(x)}  FD ${x.fd}${x.ext ? '  (จากนอก EIGRP)' : ''}`,
        ...x.paths.map((p) => `   via ${p.via}  (${p.metric}/${p.reported})  ${{ successor: 'Successor', feasible: 'Feasible Successor' }[p.role] || 'ไม่ผ่านเงื่อนไขทางสำรอง'}`)]);
    },
    tunnel(net, dev) {
      if (!dev.rt.tunnels.length) return ['ยังไม่มีอุโมงค์ GRE'];
      return [...grid(['Tunnel', 'Address', 'Source', 'Destination', 'State'], dev.rt.tunnels.map((x) => [tunnelName(x.id), x.ip ? `${x.ip}/${prefixLength(x.mask)}` : '-', x.source || '-', x.dest || '-', net.tunnelState(dev, x.id).up ? 'up' : 'down'])),
        ...dev.rt.tunnels.filter((x) => net.tunnelState(dev, x.id).why).map((x) => `${tunnelName(x.id)}: ${net.tunnelState(dev, x.id).why}`)];
    },
    sla(net, dev) {
      if (!dev.rt.slas.length) return ['ยังไม่มี IP SLA'];
      const rows = slaRows(net, dev);
      return [...grid(['ID', 'Target', 'Next hop', 'State'], rows.map((x) => [x.id, x.target || '-', x.via || '-', x.up ? 'up' : 'down'])), ...rows.filter((x) => x.why).map((x) => `IP SLA ${x.id}: ${x.why}`)];
    },
    pbr(net, dev) {
      if (!dev.rt.policies.length) return ['ยังไม่มี Policy Routing'];
      const side = (ip, mask) => (mask === ANY ? 'any' : `${ip}/${prefixLength(mask)}`);
      return grid(['Seq', 'In', 'From', 'To', 'Proto', 'Next hop'], dev.rt.policies.map((x) => [x.seq, x.port || 'any', side(x.src, x.srcMask), side(x.dst, x.dstMask), x.proto, x.via]));
    },
    protocols(net, dev) {
      const used = protocolsOf(net, dev);
      if (!used.length && !(dev.bgp && dev.bgp.as)) return ['ยังไม่ได้เปิดการแลกเส้นทางอัตโนมัติ'];
      const ifaces = net.ifaces(dev).filter((x) => x.ip);
      const lines = used.flatMap((proto) => [
        `${NAMES[proto]}${proto === 'eigrp' ? ` AS ${dev.rt.as}` : ''}${proto === 'rip' ? '' : `  Router ID ${net.routerId(dev)}`}${proto === dev.routing ? '  (ตัวหลักของเครื่อง)' : ''}`,
        `   พอร์ต: ${ifaces.filter((x) => protocolOf(dev, x) === proto).map((x) => x.name).join(', ') || '-'}`,
        ...(proto === 'ospf' ? dev.rt.stubs.map((x) => `   Area ${x.area} เป็น ${x.total ? 'Totally Stub' : 'Stub'}`) : []),
        ...dev.rt.redistribute.filter((x) => x.to === proto).map((x) => `   รับ ${NAMES[x.from]} เข้ามาประกาศ${x.metric ? ` metric ${x.metric}` : ''}`),
      ]);
      if (dev.bgp && dev.bgp.as) lines.push(`BGP AS ${dev.bgp.as}`, ...dev.rt.redistribute.filter((x) => x.to === 'bgp').map((x) => `   รับ ${NAMES[x.from]} เข้ามาประกาศ`));
      return lines;
    },
  };

  /** ผลของ IP SLA แต่ละข้อ แยกตาม Next Hop ของเส้นทางที่ใช้  ข้อที่ยังไม่มีเส้นทางใช้ ตรวจตามตาราง Routing */
  const slaRows = (net, dev) => dev.rt.slas.flatMap((x) => {
    const hops = [...new Set(dev.routes.filter((r) => r.track === x.id).map((r) => r.via))];
    return (hops.length ? hops : ['']).map((via) => ({ ...x, via, ...net.probe(dev, x.id, via) }));
  });

  NL.Routing = {
    PROTOCOLS, NAMES, SOURCES, SEED, TUNNEL_COST, EXTRA_KEYS, ANY,
    applySettings, exportSettings, ifaceExtras, protocolOf, protocolsOf, tunnelSlot, tunnelName, newTunnel,
    EDIT, edit, stop, uses, spanText, setLines, ifaceSetLines, ifaceCliLines, tunnelSetLine, tunnelCliLines, routerParts, redistributeLines, slaParts, policyParts, SHOW, slaRows,
  };
})();
