/*
 * NetLab Engine
 * - Network   : เก็บข้อมูลอุปกรณ์ (PC, Laptop, Server, Hub, Switch, Router, Access Point) และสายเชื่อม
 * - Simulator : จำลองการส่งเฟรม (ARP / ICMP / DHCP / DNS / TCP / HTTP / RIP / OSPF) ทีละ tick, ใช้ได้ทั้งโหมดเรียลไทม์และโหมดจำลองทีละขั้น
 */
'use strict';

(function () {
  const NL = (window.NL = window.NL || {});

  const BROADCAST = 'ff:ff:ff:ff:ff:ff';
  const MAX_HOPS = 48;          // กันเฟรมวนไม่รู้จบเมื่อต่อสายเป็นวงรอบ (loop)
  const WAIT_TICKS = 40;        // เวลารอคำตอบ ARP (หน่วย tick)
  const PING_TICKS = 400;       // เวลารอคำตอบ Ping (ต้องนานกว่า ARP ของ Router ทุกตัวระหว่างทางรวมกัน)
  const DEFAULT_TTL = 128;
  const WIFI_RANGE = 260;       // ระยะสัญญาณ Wi-Fi (หน่วยบนแคนวาส)
  const CHANNEL_GROUPS = 4;
  const CHANNEL_MODES = ['active', 'passive', 'on'];
  const SECURE_ACTIONS = ['shutdown', 'restrict', 'protect'];
  const SECURE_MAX = 50;        // จำนวน MAC สูงสุดที่ Port Security ยอมให้ตั้งต่อพอร์ต
  const PORT_TEXT = 40;         // ความยาวคำอธิบายพอร์ต
  const ANY_IP = '0.0.0.0';
  const HTTPS_PORT = 443;
  const RESEND_TICKS = 100;     // TCP รอคำตอบครั้งแรกเท่านี้ก่อนส่งซ้ำ แล้วรอนานขึ้นเท่าตัวทุกครั้ง (Exponential Backoff)
  const TCP_TRIES = 5;          // จำนวนครั้งที่ส่งทั้งหมด รวมครั้งแรก
  const LOSS_LEVELS = [0, 5, 10, 25, 100]; // สายทิ้งข้อมูลกี่เปอร์เซ็นต์ (100 = สายเสีย ไม่มีอะไรผ่านได้)
  const LOSS_SAFE = ['ARP', 'NDP', 'DHCP', 'DHCPV6', 'RIP', 'OSPF', 'BGP', 'CDP', 'LLDP']; // สายที่ยังไม่เสียสนิทไม่ทิ้งเฟรมกลุ่มนี้
  const RIP_MAX_HOPS = 15;
  const ROUTING_GROUP = { rip: '224.0.0.9', ospf: '224.0.0.5' };
  const ROUTING_MAC = { rip: '01:00:5e:00:00:09', ospf: '01:00:5e:00:00:05' };
  const DISTANCE = { connected: 0, static: 1, bgp: 20, ospf: 110, rip: 120 }; // Administrative Distance ยิ่งน้อยยิ่งน่าเชื่อถือ
  const MAX_AREA = 65535;
  const MAX_AS = 65535;
  const LIST_MAX = 50;          // จำนวนรายการสูงสุดของ NAT แบบ Static, การจอง IP และเพื่อนบ้าน BGP
  const ZONE_MAX = 10;          // จำนวน Zone ของ Firewall ต่อเครื่อง
  const VPN_MAX = 10;           // จำนวนอุโมงค์ VPN ต่อเครื่อง
  const ACL_KINDS = ['icmp', 'dns', 'dhcp', 'http', 'https', 'esp', 'ssh', 'telnet', 'snmp', 'syslog', 'ntp', 'tftp', 'radius', 'tacacs', 'smtp', 'pop3', 'ftp'];
  const MAX_QUEUE = 400;        // จำนวนเฟรมที่วิ่งพร้อมกันได้สูงสุด (กัน Broadcast Storm)

  /* ------------------------------------------------------------------ */
  /* ชนิดอุปกรณ์                                                          */
  /* ------------------------------------------------------------------ */
  const DEVICE_TYPES = {
    pc: { label: 'PC', prefix: 'PC', ports: 1, portName: (i) => (i ? 'pc' : 'eth0') },
    hub: { label: 'Hub', prefix: 'Hub', ports: 8, portName: (i) => 'p' + (i + 1) },
    switch: { label: 'Switch', prefix: 'Switch', ports: 8, portName: (i) => 'p' + (i + 1) },
    router: { label: 'Router', prefix: 'Router', ports: 4, portName: (i) => 'lan' + (i + 1) },
    server: { label: 'Server', prefix: 'Server', ports: 1, portName: () => 'eth0' },
    laptop: { label: 'Laptop', prefix: 'Laptop', ports: 1, portName: () => 'wlan0', wireless: () => true },
    ap: { label: 'Access Point', prefix: 'AP', ports: 9, portName: (i) => (i ? 'wifi' + i : 'eth0'), wireless: (i) => i > 0 },
    note: { label: 'โน้ต', prefix: 'โน้ต', ports: 0, portName: () => '' }, // ข้อความบนผัง ไม่เกี่ยวกับการจำลอง
  };
  const NOTE_COLORS = ['yellow', 'pink', 'green', 'blue', 'orange', 'purple', 'teal', 'red', 'white', 'dark', 'clear'];
  const NOTE_FONTS = ['sarabun', 'fahkwang', 'mali', 'chakra', 'k2d', 'koho', 'kodchasal', 'niramit', 'mono'];
  const NOTE_ALIGNS = ['left', 'center', 'right'];
  const NOTE_DEFAULT = { font: 'sarabun', size: 14, width: 180, align: 'left', ink: '', bold: false, italic: false, underline: false };
  const isHex = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const NOTE_LIMIT = 500;
  const AREA_MIN = 60;          // ด้านที่สั้นที่สุดของกรอบพื้นที่
  const AREA_MAX = 6000;

  /** รูปแบบตัวอักษรของโน้ต เก็บเฉพาะค่าที่ต่างจากปกติ  คืน null ถ้าเป็นแบบปกติทั้งหมด */
  function noteLook(src) {
    if (!src || typeof src !== 'object') return null;
    const within = (value, min, max, normal) => (Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : normal);
    const look = {
      font: NOTE_FONTS.includes(src.font) ? src.font : NOTE_DEFAULT.font,
      size: within(src.size, 10, 72, NOTE_DEFAULT.size),
      width: within(src.width, 100, 800, NOTE_DEFAULT.width),
      align: NOTE_ALIGNS.includes(src.align) ? src.align : NOTE_DEFAULT.align,
      ink: isHex(src.ink) ? src.ink.toLowerCase() : '',
      bold: src.bold === true,
      italic: src.italic === true,
      underline: src.underline === true,
    };
    const changed = Object.entries(look).filter(([key, value]) => value !== NOTE_DEFAULT[key]);
    return changed.length ? Object.fromEntries(changed) : null;
  }

  /** ขนาดกรอบพื้นที่ (โน้ตที่มี area คือกรอบ)  คืน null ถ้าเป็นโน้ตธรรมดา */
  function areaSize(src) {
    if (!src || !Number.isFinite(src.w) || !Number.isFinite(src.h)) return null;
    const fit = (value) => Math.round(Math.min(AREA_MAX, Math.max(AREA_MIN, value)));
    return { w: fit(src.w), h: fit(src.h) };
  }

  /** เครื่องปลายทางที่มี IP เดียวและใช้ Command Prompt ได้ */
  function isHost(dev) {
    return dev.type === 'pc' || dev.type === 'laptop' || dev.type === 'server';
  }

  /** ระยะสัญญาณของ Access Point ตัวนี้ */
  const wifiRange = (ap) => (NL.modelOf(ap) || {}).range || WIFI_RANGE;

  /** อุปกรณ์ที่ส่งต่อแพ็กเก็ตข้ามวงได้: Router และ Switch ที่เปิด Layer 3 */
  function isRouter(dev) {
    return dev.type === 'router' || (dev.type === 'switch' && dev.layer3);
  }

  /** มี IP ของตัวเองให้เข้าไปดูแลได้: Router, Switch Layer 3 หรือ Switch ธรรมดาที่ตั้ง IP ให้ VLAN ไว้ (ส่งต่อข้ามวงไม่ได้) */
  function hasStack(dev) {
    return isRouter(dev) || (dev.type === 'switch' && dev.svis.length > 0);
  }

  // ข้อความแจ้งปัญหาที่ Router ส่งกลับไปหาต้นทาง
  const ICMP_NAMES = {
    'echo-request': 'Echo Request',
    'echo-reply': 'Echo Reply',
    'time-exceeded': 'Time Exceeded',
    'net-unreachable': 'Network Unreachable',
    'host-unreachable': 'Host Unreachable',
    'admin-prohibited': 'Administratively Prohibited',
  };

  /* ------------------------------------------------------------------ */
  /* ตัวช่วย IP / MAC                                                    */
  /* ------------------------------------------------------------------ */
  function parseIp(str) {
    if (typeof str !== 'string') return null;
    const parts = str.trim().split('.');
    if (parts.length !== 4) return null;
    let value = 0;
    for (const part of parts) {
      if (!/^\d{1,3}$/.test(part)) return null;
      const n = Number(part);
      if (n > 255) return null;
      value = value * 256 + n;
    }
    return value >>> 0;
  }

  function ipToStr(value) {
    return [24, 16, 8, 0].map((s) => (value >>> s) & 255).join('.');
  }

  function isValidMask(str) {
    const m = parseIp(str);
    if (m === null || m === 0) return false;
    const inv = ~m >>> 0;
    return ((inv + 1) & inv) === 0; // บิต 1 ต้องเรียงติดกันจากซ้าย
  }

  function sameSubnet(a, b, mask) {
    const ia = parseIp(a);
    const ib = parseIp(b);
    const im = parseIp(mask);
    if (ia === null || ib === null || im === null) return false;
    return ((ia & im) >>> 0) === ((ib & im) >>> 0);
  }

  /** ตรวจ Subnet Mask ของเส้นทาง (ยอมให้เป็น 0.0.0.0 สำหรับ Default Route) */
  function isValidRouteMask(str) {
    return parseIp(str) === 0 || isValidMask(str);
  }

  /** คืน Network Address ของ IP เช่น 192.168.1.10/255.255.255.0 เป็น 192.168.1.0 */
  function networkOf(ip, mask) {
    return ipToStr((parseIp(ip) & parseIp(mask)) >>> 0);
  }

  function prefixLength(mask) {
    let value = parseIp(mask);
    let bits = 0;
    while (value) {
      bits += value & 1;
      value >>>= 1;
    }
    return bits;
  }

  function subnetsOverlap(ipA, maskA, ipB, maskB) {
    const wider = prefixLength(maskA) < prefixLength(maskB) ? maskA : maskB;
    return sameSubnet(ipA, ipB, wider);
  }

  function validateHostIp(ip, mask) {
    const i = parseIp(ip);
    if (i === null) return 'รูปแบบ IP ไม่ถูกต้อง (ตัวอย่าง 192.168.1.10)';
    if (!isValidMask(mask)) return 'Subnet Mask ไม่ถูกต้อง (ตัวอย่าง 255.255.255.0)';
    const m = parseIp(mask);
    const host = (i & ~m) >>> 0;
    const hostMax = ~m >>> 0;
    if (m !== 0xffffffff && m !== 0xfffffffe) {
      if (host === 0) return 'IP นี้เป็น Network Address ใช้กับเครื่องไม่ได้';
      if (host === hostMax) return 'IP นี้เป็น Broadcast Address ใช้กับเครื่องไม่ได้';
    }
    if (i >>> 24 === 127) return 'IP 127.x.x.x สงวนไว้สำหรับ Loopback';
    if (i >>> 24 >= 224) return 'IP นี้อยู่ในช่วง Multicast/สงวน ใช้กับเครื่องไม่ได้';
    if (i >>> 24 === 0) return 'IP ต้องไม่ขึ้นต้นด้วย 0';
    return null;
  }

  function randomMac() {
    const bytes = [0x02]; // locally administered
    for (let i = 0; i < 5; i++) bytes.push(Math.floor(Math.random() * 256));
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join(':');
  }

  function uid(prefix) {
    return prefix + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
  }

  /* ------------------------------------------------------------------ */
  /* ค่าตั้งเฉพาะชนิดอุปกรณ์ (ตรวจค่าทุกตัว เพราะอาจมาจากไฟล์ที่ผู้ใช้นำเข้า)      */
  /* ------------------------------------------------------------------ */
  const text = (value, fallback) => (typeof value === 'string' ? value : fallback || '');
  const ipOr = (value, fallback) => (parseIp(value) !== null ? value : fallback || '');
  const list = (value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);

  function validVlan(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 4094 ? n : 1;
  }

  /** แปลง "10,20,30-32" เป็นรายการเลข VLAN เรียงจากน้อยไปมาก  คืน null ถ้าผิดรูปแบบ */
  function parseVlans(value) {
    const found = new Set();
    for (const part of String(value).split(',')) {
      const hit = part.trim().match(/^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/);
      if (!hit) return null;
      const from = Number(hit[1]);
      const to = Number(hit[2] || hit[1]);
      if (from < 1 || to > 4094 || from > to) return null;
      for (let vlan = from; vlan <= to; vlan++) found.add(vlan);
    }
    return [...found].sort((a, b) => a - b);
  }

  /** เขียนรายการ VLAN แบบย่อ เช่น 10,20,30-32 */
  function formatVlans(vlans) {
    const runs = [];
    for (const vlan of vlans) {
      const last = runs[runs.length - 1];
      if (last && last[1] === vlan - 1) last[1] = vlan;
      else runs.push([vlan, vlan]);
    }
    return runs.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(',');
  }

  const vlanSets = new Map(); // ข้อความ -> Set ของ VLAN แปลงครั้งเดียวต่อข้อความ
  function trunkAllows(port, vlan) {
    if (!port.allowed) return true;
    if (!vlanSets.has(port.allowed)) {
      if (vlanSets.size > 200) vlanSets.clear();
      vlanSets.set(port.allowed, new Set(parseVlans(port.allowed)));
    }
    return vlanSets.get(port.allowed).has(vlan);
  }

  /** เฟรมที่เข้าพอร์ตนี้อยู่ใน VLAN ไหน  tag 0 = ไม่มี Tag  คืน 0 ถ้าพอร์ตไม่รับ */
  function vlanIn(port, tag) {
    if (port.mode === 'access') {
      if (tag && tag === port.voice) return tag;
      return tag && tag !== port.vlan ? 0 : port.vlan;
    }
    const vlan = tag || port.native;
    return trunkAllows(port, vlan) ? vlan : 0;
  }

  /** Tag ที่ต้องใส่เมื่อส่งออกพอร์ตนี้ (0 = ไม่มี Tag)  คืน null ถ้าพอร์ตไม่อยู่ใน VLAN นี้ */
  function vlanOut(port, vlan) {
    if (port.mode === 'access') {
      if (port.vlan === vlan) return 0;
      return port.voice && port.voice === vlan ? vlan : null; // เสียงของโทรศัพท์ติด Tag
    }
    if (!trunkAllows(port, vlan)) return null;
    return vlan === port.native ? 0 : vlan;
  }

  /** เขียน MAC เป็นรูปแบบเดียวกัน รับทั้ง aa:bb.. และ AA-BB..  คืน '' ถ้าผิดรูปแบบ */
  function normalMac(value) {
    const mac = String(value).trim().toLowerCase().replace(/-/g, ':');
    return /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac) ? mac : '';
  }

  function secureSettings(src) {
    const x = src && typeof src === 'object' ? src : {};
    const max = Number(x.max);
    const limit = Number.isInteger(max) && max >= 1 && max <= SECURE_MAX ? max : 1;
    const macs = [...new Set((Array.isArray(x.macs) ? x.macs : []).map(normalMac).filter(Boolean))].slice(0, limit);
    return { on: Boolean(x.on), max: limit, action: SECURE_ACTIONS.includes(x.action) ? x.action : SECURE_ACTIONS[0], sticky: Boolean(x.sticky), macs };
  }

  /** ค่าของพอร์ตที่ทั้ง Router และ Switch มี: เปิด/ปิด และคำอธิบาย */
  function commonPort(port, saved) {
    port.off = saved.off === true;
    port.desc = text(saved.desc).slice(0, PORT_TEXT);
  }

  function validPort(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 0;
  }

  function normalName(name) {
    return String(name).trim().toLowerCase().replace(/\.$/, '');
  }

  /** ค่า Cost ของพอร์ตที่ OSPF ใช้เลือกเส้นทาง (ยิ่งน้อยยิ่งดี) */
  function validCost(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 10;
  }

  const isMulticast = (mac) => mac === BROADCAST || mac.startsWith('01:00:') || mac.startsWith('01:80:c2') || mac.startsWith('33:33');

  const natRole = (value) => (value === 'inside' || value === 'outside' ? value : '');

  const wholeIn = (value, min, max) => value !== null && value !== '' && Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;

  /** ค่าเสริมของทางเข้าออก (พอร์ต, Sub-interface, SVI) มีเฉพาะค่าที่ไม่ใช่ค่าเริ่มต้น แล็บเก่าจึงได้วัตถุหน้าตาเดิม */
  function ifaceExtras(saved) {
    const out = {};
    if (wholeIn(saved.area, 1, MAX_AREA)) out.area = Number(saved.area);
    if (saved.passive === true) out.passive = true;
    const s = saved.standby;
    if (s && typeof s === 'object' && wholeIn(s.group, 1, 255)) {
      out.standby = { group: Number(s.group), ip: ipOr(s.ip), priority: wholeIn(s.priority, 0, 255) ? Number(s.priority) : 100, preempt: s.preempt === true };
    }
    if (zoneName(saved.zone)) out.zone = zoneName(saved.zone);
    return out;
  }

  /** ตั้งค่าเสริมให้พอร์ตเดิม โดยล้างค่าเก่าที่ไม่มีแล้วออก */
  function setExtras(target, saved) {
    for (const key of ['area', 'passive', 'standby', 'zone']) delete target[key];
    return Object.assign(target, ifaceExtras(saved));
  }

  /** ชื่อ Zone เป็นตัวพิมพ์ใหญ่ หรือ '' ถ้าใช้ไม่ได้ (SELF หมายถึงตัว Router เอง) */
  function zoneName(value) {
    const name = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return /^[A-Z0-9_-]{1,16}$/.test(name) && name !== 'SELF' ? name : '';
  }

  /** Zone ทั้งหมดของเครื่อง รวมชื่อที่พอร์ตใช้อยู่แม้ไม่มีในรายการ */
  function zoneList(src, ports) {
    const used = ports.flatMap((p) => [p.zone, ...p.subs.map((x) => x.zone)]);
    return [...new Set([...list(src).map(zoneName), ...used].filter(Boolean))].slice(0, ZONE_MAX);
  }

  /** กฎที่ให้ผ่านระหว่าง Zone: {from, to, proto} */
  function zoneRules(src, zones) {
    const seen = new Set();
    return list(src).map((x) => ({ from: zoneName(x && x.from), to: zoneName(x && x.to), proto: ACL_KINDS.includes(x && x.proto) ? x.proto : 'any' })).filter((x) => {
      const key = [x.from, x.to, x.proto].join('|');
      return zones.includes(x.from) && zones.includes(x.to) && x.from !== x.to && !seen.has(key) && seen.add(key);
    }).slice(0, LIST_MAX);
  }

  /** อุโมงค์ VPN: seq คือเลขข้อ ช่องที่ยังไม่ครบเก็บเป็น '' และบอกในสถานะว่าขาดอะไร */
  function vpnList(src) {
    const seen = new Set();
    const net = (ip, mask) => (parseIp(ip) !== null && isValidRouteMask(mask) ? [networkOf(ip, mask), mask] : ['', '']);
    return list(src).filter((x) => x && wholeIn(x.seq, 1, 65535) && !seen.has(Number(x.seq)) && seen.add(Number(x.seq))).slice(0, VPN_MAX).map((x) => {
      const [local, localMask] = net(x.local, x.localMask);
      const [remote, remoteMask] = net(x.remote, x.remoteMask);
      return { seq: Number(x.seq), peer: ipOr(x.peer), secret: text(x.secret).replace(/\s/g, '').slice(0, 64), local, localMask, remote, remoteMask };
    }).sort((a, b) => a.seq - b.seq);
  }

  /** ค่าที่เปิดเฉพาะบาง VLAN: vlans '' = ทุก VLAN */
  const vlanSwitch = (src) => ({ on: Boolean(src && src.on), vlans: src && src.vlans ? formatVlans(parseVlans(src.vlans) || []) : '' });
  const coversVlan = (x, vlan) => x.on && (!x.vlans || parseVlans(x.vlans).includes(vlan));

  /** รายการ MAC กับ IP ที่ Switch เชื่อ */
  function macIpList(src, limit) {
    const seen = new Set();
    return list(src).map((x) => ({ mac: normalMac((x && x.mac) || ''), vlan: validVlan(x && x.vlan), ip: ipOr(x && x.ip), ...(x && Number.isInteger(x.port) && x.port >= 0 && x.port < 64 ? { port: x.port } : {}) }))
      .filter((x) => x.mac && x.ip && !seen.has(x.vlan + x.mac + x.ip) && seen.add(x.vlan + x.mac + x.ip)).slice(0, limit);
  }

  /** ช่วง IP {start, end} ที่เรียงถูกต้อง */
  const isRange = (x) => Boolean(x) && parseIp(x.start) !== null && parseIp(x.end) !== null && parseIp(x.start) <= parseIp(x.end);
  const inRange = (ip, x) => parseIp(ip) >= parseIp(x.start) && parseIp(ip) <= parseIp(x.end);

  function bgpSettings(src) {
    const x = src && typeof src === 'object' ? src : {};
    const peers = new Map(list(x.peers).filter((p) => p && parseIp(p.ip) !== null && wholeIn(p.as, 1, MAX_AS)).map((p) => [p.ip, { ip: p.ip, as: Number(p.as) }]));
    const networks = new Map(list(x.networks).filter((n) => n && parseIp(n.dest) !== null && isValidRouteMask(n.mask)).map((n) => {
      const dest = networkOf(n.dest, n.mask);
      return [dest + '/' + n.mask, { dest, mask: n.mask }];
    }));
    if (!wholeIn(x.as, 1, MAX_AS)) return { as: 0, peers: [], networks: [] }; // ปิด BGP = ไม่มีค่าอื่นค้าง
    return { as: Number(x.as), peers: [...peers.values()].slice(0, LIST_MAX), networks: [...networks.values()].slice(0, LIST_MAX) };
  }

  /** การจอง IP ตาม MAC: MAC ละ 1 IP และ IP ละ 1 MAC */
  function reservations(src) {
    const seen = new Set();
    return list(src).map((x) => ({ mac: normalMac((x && x.mac) || ''), ip: ipOr(x && x.ip) })).filter((x) => {
      if (!x.mac || !x.ip || seen.has(x.mac) || seen.has(x.ip)) return false;
      seen.add(x.mac).add(x.ip);
      return true;
    }).slice(0, LIST_MAX);
  }

  /** NAT แบบ Static: 1 IP ข้างในต่อ 1 IP ข้างนอก ห้ามซ้ำทั้งสองฝั่ง */
  function natStatics(src) {
    const seen = new Set();
    return list(src).filter((x) => {
      if (!x || parseIp(x.inside) === null || parseIp(x.outside) === null || seen.has('i' + x.inside) || seen.has('o' + x.outside)) return false;
      seen.add('i' + x.inside).add('o' + x.outside);
      return true;
    }).slice(0, LIST_MAX).map((x) => ({ inside: x.inside, outside: x.outside }));
  }

  function applySettings(dev, src) {
    NL.V6.applySettings(dev, src);
    NL.L2.applySettings(dev, src);
    NL.Mgmt.applySettings(dev, src);
    NL.Apps.applySettings(dev, src);
    if (dev.type === 'note') {
      dev.text = text(src.text).slice(0, NOTE_LIMIT);
      dev.color = isHex(src.color) ? src.color.toLowerCase() : NOTE_COLORS.includes(src.color) ? src.color : NOTE_COLORS[0];
      dev.look = noteLook(src.look);
      dev.area = areaSize(src.area);
    }
    if (isHost(dev)) {
      dev.dns = ipOr(src.dns);
      dev.dhcp = dev.type === 'server' ? false : src.dhcp === undefined ? dev.type === 'laptop' : Boolean(src.dhcp);
      dev.dhcpServer = ipOr(src.dhcpServer);
    }
    if (dev.type === 'laptop') {
      const w = src.wifi || {};
      dev.wifi = { ssid: text(w.ssid), password: text(w.password) };
    }
    if (dev.type === 'ap') {
      dev.ssid = text(src.ssid, 'NetLab-WiFi');
      dev.password = text(src.password);
    }
    if (dev.type === 'server') {
      const dhcp = (src.services && src.services.dhcp) || {};
      const dns = (src.services && src.services.dns) || {};
      const web = (src.services && src.services.web) || {};
      const leases = {};
      for (const [mac, ip] of Object.entries(dhcp.leases || {})) if (parseIp(ip) !== null) leases[mac] = ip;
      dev.services = {
        dhcp: {
          on: Boolean(dhcp.on),
          pools: list(dhcp.pools)
            .filter((x) => parseIp(x.start) !== null && parseIp(x.end) !== null && isValidMask(x.mask))
            .map((x) => ({ start: x.start, end: x.end, mask: x.mask, gateway: ipOr(x.gateway), dns: ipOr(x.dns) })),
          leases,
          excluded: list(dhcp.excluded).filter(isRange).slice(0, LIST_MAX).map((x) => ({ start: x.start, end: x.end })),
          reserved: reservations(dhcp.reserved),
        },
        dhcp6: NL.V6.serviceSettings(src.services && src.services.dhcp6),
        dns: {
          on: Boolean(dns.on),
          records: list(dns.records)
            .filter((x) => text(x.name) && (parseIp(x.ip) !== null || NL.V6.normal(x.ip)))
            .map((x) => ({ name: normalName(x.name), ip: x.ip })),
          extra: NL.Apps.extraRecords(dns.extra), // CNAME, MX, NS, PTR
        },
        web: { on: Boolean(web.on), port: validPort(web.port) || 80, title: text(web.title, 'ยินดีต้อนรับ').slice(0, 200), https: Boolean(web.https), cert: normalName(text(web.cert)).slice(0, 100) },
        ...NL.Mgmt.serviceSettings(src.services),
        mail: NL.Apps.mailSettings(src.services && src.services.mail),
      };
      dev.offers6 = new Map();
      dev.offers = new Map(); // IP ที่เสนอไปแล้วแต่ยังไม่ได้ยืนยัน: mac -> ip
    }
    // startup-config เป็นข้อความคำสั่ง  '' = ยังไม่เคยบันทึก
    if (dev.type === 'switch' || dev.type === 'router') dev.startup = text(src.startup).slice(0, 200000);
    if (dev.type === 'switch') {
      dev.stp = src.stp !== false;
      const priority = Number(src.priority);
      dev.priority = src.priority !== undefined && Number.isInteger(priority) && priority >= 0 && priority <= 61440 ? priority : 32768;
      dev.ports.forEach((port, i) => {
        const saved = (src.ports && src.ports[i]) || {};
        port.mode = saved.mode === 'trunk' ? 'trunk' : 'access';
        port.vlan = validVlan(saved.vlan);
        port.native = validVlan(saved.native);
        port.allowed = saved.allowed ? formatVlans(parseVlans(saved.allowed) || []) : ''; // '' = ทุก VLAN
        port.group = Number.isInteger(saved.group) && saved.group >= 1 && saved.group <= CHANNEL_GROUPS ? saved.group : 0;
        port.lacp = CHANNEL_MODES.includes(saved.lacp) ? saved.lacp : CHANNEL_MODES[0];
        port.secure = secureSettings(saved.secure);
        commonPort(port, saved);
        port.dhcpTrust = saved.dhcpTrust === true; // พอร์ตที่ต่อไปหา DHCP Server จริง
        port.arpTrust = saved.arpTrust === true;   // พอร์ตที่ไม่ต้องตรวจ ARP
        if (!port.fakes) port.fakes = { dhcp: 0, arp: 0, ra: 0, last: '' }; // จำนวนที่ทิ้งไป ไม่บันทึกลงไฟล์
        port.stp = '';
        port.bundle = null; // {ports: [index]} เมื่อรวมเป็น EtherChannel สำเร็จ
        port.channelIssue = '';
        // สถานะขณะทำงานของ Port Security, BPDU Guard และ Storm Control ไม่บันทึกลงไฟล์
        const keep = port.guard && (port.guard.tripped && port.guard.why !== 'security' ? { bpdu: port.bpduGuard, storm: port.storm && port.stormAction === 'shutdown' }[port.guard.why] : port.secure.on);
        if (!keep) port.guard = { macs: new Set(), count: 0, tripped: false, why: '', last: '', link: port.link };
      });
      const names = new Map(list(src.vlans).filter((x) => Number(x.vlan) === validVlan(x.vlan) && text(x.name).trim()).map((x) => [Number(x.vlan), x.name.trim().slice(0, 24)]));
      dev.snooping = vlanSwitch(src.snooping);
      dev.inspection = vlanSwitch(src.inspection && src.inspection.on ? src.inspection : null);
      dev.bindings = macIpList(src.bindings, 200); // เครื่องที่ได้ IP จาก DHCP ผ่าน Switch นี้
      dev.arpAllow = macIpList(src.arpAllow, LIST_MAX).map(({ mac, vlan, ip }) => ({ mac, vlan, ip })); // เครื่องที่ตั้ง IP เอง
      dev.vlans = [...names].sort((a, b) => a[0] - b[0]).map(([vlan, name]) => ({ vlan, name }));
      // Layer 3: ทางเข้าออกของแต่ละ VLAN (SVI) ใช้ตาราง Routing แบบเดียวกับ Router
      dev.layer3 = Boolean(src.layer3);
      const seen = new Set();
      dev.svis = list(src.svis)
        .filter((x) => Number(x.vlan) === validVlan(x.vlan) && !seen.has(Number(x.vlan)) && seen.add(Number(x.vlan)) && parseIp(x.ip) !== null && isValidMask(x.mask))
        .map((x) => ({ vlan: Number(x.vlan), ip: x.ip, mask: x.mask, helper: ipOr(x.helper), ...ifaceExtras(x) }))
        .sort((a, b) => a.vlan - b.vlan);
      dev.routing = src.routing === 'rip' || src.routing === 'ospf' ? src.routing : '';
      // ส่วนที่ Router ใช้แต่ Switch ยังไม่มีหน้าตั้งค่า
      Object.assign(dev, { flows: new Map(), nat: new Map(), forwards: [], natStatic: [], natPool: { start: '', end: '', overload: false }, acl: [], aclDefault: 'permit', aclStateful: false, aclSilent: false, zones: [], zoneRules: [], vpns: [] });
    }
    if (dev.type === 'router') {
      dev.flows = new Map(); // การสนทนาที่ ACL อนุญาตแล้ว: id -> interface ที่ส่งออกไป
      dev.nat = new Map(); // id ของการสนทนา -> {proto, inside, outside, dst}
      dev.ports.forEach((port, i) => {
        const saved = (src.ports && src.ports[i]) || {};
        commonPort(port, saved);
        port.helper = ipOr(saved.helper);
        port.nat = natRole(saved.nat);
        port.cost = validCost(saved.cost);
        setExtras(port, saved);
        const seen = new Set();
        port.subs = list(saved.subs)
          .filter((x) => validVlan(x.vlan) > 1 && !seen.has(Number(x.vlan)) && seen.add(Number(x.vlan)) && parseIp(x.ip) !== null && isValidMask(x.mask))
          .map((x) => ({ vlan: Number(x.vlan), ip: x.ip, mask: x.mask, helper: ipOr(x.helper), nat: natRole(x.nat), ...NL.V6.portSettings(x), ...ifaceExtras(x) }));
      });
      dev.zones = zoneList(src.zones, dev.ports);
      dev.zoneRules = zoneRules(src.zoneRules, dev.zones);
      dev.vpns = vpnList(src.vpns);
      dev.forwards = list(src.forwards)
        .filter((x) => validPort(x.outPort) && validPort(x.inPort) && parseIp(x.ip) !== null)
        .map((x) => ({ outPort: Number(x.outPort), ip: x.ip, inPort: Number(x.inPort) }));
      dev.natStatic = natStatics(src.natStatic);
      dev.natPool = isRange(src.natPool) ? { start: src.natPool.start, end: src.natPool.end, overload: src.natPool.overload === true } : { start: '', end: '', overload: false };
      dev.bgp = bgpSettings(src.bgp);
      dev.routing = src.routing === 'rip' || src.routing === 'ospf' ? src.routing : '';
      dev.aclStateful = Boolean(src.aclStateful);
      dev.aclSilent = Boolean(src.aclSilent);
      dev.aclDefault = src.aclDefault === 'deny' ? 'deny' : 'permit';
      dev.acl = list(src.acl)
        .filter((x) => [x.src, x.dst].every((v) => parseIp(v) !== null) && [x.srcMask, x.dstMask].every(isValidRouteMask))
        .map((x) => ({
          action: x.action === 'permit' ? 'permit' : 'deny',
          proto: ACL_KINDS.includes(x.proto) ? x.proto : 'any',
          port: Number.isInteger(x.port) && x.port >= 0 && x.port < dev.ports.length ? x.port : -1,
          vlan: validVlan(x.vlan) > 1 ? Number(x.vlan) : 0,
          src: networkOf(x.src, x.srcMask),
          srcMask: x.srcMask,
          dst: networkOf(x.dst, x.dstMask),
          dstMask: x.dstMask,
        }));
    }
  }

  /** ค่าตั้งเฉพาะชนิดที่ต้องบันทึกลงไฟล์ */
  function exportSettings(dev) {
    const copy = (value) => JSON.parse(JSON.stringify(value));
    const out = { ...NL.V6.exportSettings(dev), ...NL.L2.exportSettings(dev), ...NL.Mgmt.exportSettings(dev), ...NL.Apps.exportSettings(dev) };
    if (isHost(dev)) Object.assign(out, { dns: dev.dns, dhcp: dev.dhcp, dhcpServer: dev.dhcpServer });
    if (dev.type === 'note') Object.assign(out, { text: dev.text, color: dev.color, look: dev.look ? { ...dev.look } : null, ...(dev.area ? { area: { ...dev.area } } : {}) });
    if (dev.type === 'laptop') out.wifi = copy(dev.wifi);
    if (dev.type === 'ap') Object.assign(out, { ssid: dev.ssid, password: dev.password });
    if (dev.type === 'server') out.services = copy(dev.services);
    if (dev.type === 'switch') Object.assign(out, { stp: dev.stp, priority: dev.priority, vlans: copy(dev.vlans), layer3: dev.layer3, svis: copy(dev.svis), routes: copy(dev.routes), routing: dev.routing, snooping: copy(dev.snooping), inspection: copy(dev.inspection), bindings: copy(dev.bindings), arpAllow: copy(dev.arpAllow) });
    if (dev.type === 'switch' || dev.type === 'router') out.startup = dev.startup;
    if (dev.type === 'router') Object.assign(out, { routes: copy(dev.routes), acl: copy(dev.acl), aclDefault: dev.aclDefault, aclStateful: dev.aclStateful, aclSilent: dev.aclSilent, routing: dev.routing, forwards: copy(dev.forwards), natStatic: copy(dev.natStatic), natPool: copy(dev.natPool), bgp: copy(dev.bgp), zones: copy(dev.zones), zoneRules: copy(dev.zoneRules), vpns: copy(dev.vpns) });
    return out;
  }

  function exportPort(dev, port) {
    const out = { name: port.name, mac: port.mac };
    if (dev.type === 'router') Object.assign(out, { ip: port.ip, mask: port.mask, helper: port.helper, nat: port.nat, cost: port.cost, ip6: port.ip6, prefix6: port.prefix6, ...(port.helper6 ? { helper6: port.helper6 } : {}), subs: port.subs.map((x) => JSON.parse(JSON.stringify(x))), ...JSON.parse(JSON.stringify(ifaceExtras(port))) });
    if (dev.type === 'switch') {
      Object.assign(out, { mode: port.mode, vlan: port.vlan });
      const { secure } = port;
      if (port.native !== 1) out.native = port.native;
      if (port.allowed) out.allowed = port.allowed;
      if (port.group) Object.assign(out, { group: port.group, lacp: port.lacp });
      if (port.dhcpTrust) out.dhcpTrust = true;
      if (port.arpTrust) out.arpTrust = true;
      if (JSON.stringify(secure) !== JSON.stringify(secureSettings())) out.secure = { ...secure, macs: [...secure.macs] };
    }
    if (port.off) out.off = true;
    if (port.desc) out.desc = port.desc;
    Object.assign(out, NL.L2.exportPort(dev, port));
    return out;
  }

  function exportDevice(d) {
    return {
      id: d.id,
      type: d.type,
      ...(d.model ? { model: d.model } : {}),
      name: d.name,
      x: d.x,
      y: d.y,
      ip: d.ip,
      mask: d.mask,
      gateway: d.gateway,
      ports: d.ports.map((p) => exportPort(d, p)),
      ...exportSettings(d),
    };
  }

  /** ชื่อที่ยังว่าง: PC0 เป็น PC1, Sales เป็น Sales2 */
  function freeName(name, names) {
    if (!names.has(name)) return name;
    const [, base, digits] = name.match(/^(.*?)(\d*)$/s);
    let n = digits ? Number(digits) + 1 : 2;
    while (names.has(base + n)) n++;
    return base + n;
  }

  /** IP ว่างถัดไปในวงเดียวกัน เลี่ยงช่วงที่ DHCP แจก  คืน '' ถ้าเต็ม */
  function freeIp(ip, mask, used, pools) {
    if (parseIp(ip) === null || !isValidMask(mask)) return '';
    const size = (~parseIp(mask) >>> 0) + 1;
    const base = (parseIp(ip) & parseIp(mask)) >>> 0;
    const start = parseIp(ip) - base;
    for (let i = 1; i < Math.min(size, 5000); i++) {
      const value = base + ((start + i) % size);
      const next = ipToStr(value);
      if (validateHostIp(next, mask) || used.has(next)) continue;
      if (pools.some((x) => value >= parseIp(x.start) && value <= parseIp(x.end))) continue;
      return next;
    }
    return '';
  }

  /** เทียบค่าทีละช่อง ใช้เลือกเส้นทางที่ดีที่สุดของ STP */
  function compareKeys(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  }

  /* ------------------------------------------------------------------ */
  /* Network                                                             */
  /* ------------------------------------------------------------------ */
  class Network {
    constructor() {
      this.devices = new Map();
      this.links = new Map();
      this.tests = []; // ชุดทดสอบที่เก็บไปกับแล็บ (suite.js)
      this.listeners = new Set();
      this.routingVersion = 0; // เพิ่มเมื่อผลของ RIP/OSPF เปลี่ยน
      this.routingState = '';
      this.standby = new Map(); // Gateway สำรอง: อุปกรณ์|ทางเข้าออก -> {role, active} คำนวณใหม่ทุกครั้งที่ผังเปลี่ยน
    }

    on(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    emit(type, data) {
      if (type === 'change') this.refresh();
      for (const fn of this.listeners) fn(type, data);
    }

    /** คำนวณสิ่งที่ขึ้นกับผังเครือข่ายใหม่ทุกครั้งที่มีการเปลี่ยนแปลง */
    refresh() {
      let again = true;
      while (again) { // BPDU Guard ปิดพอร์ตแล้วผังเปลี่ยน จึงคำนวณใหม่ (แต่ละรอบมีพอร์ตถูกปิดเพิ่มเสมอ จึงจบแน่นอน)
        this.computePower();
        this.checkCables();
        this.updateWireless();
        this.updatePorts();
        this.computeChannels();
        again = this.computeStp();
      }
      this.computeVoice();
      this.computeStandby();
      this.computeRouting();
      this.computeV6();
      this.watchPorts();
    }

    nextName(type, model) {
      const prefix = (model || DEVICE_TYPES[type]).prefix;
      const used = new Set([...this.devices.values()].map((d) => d.name));
      let n = 0;
      while (used.has(prefix + n)) n++;
      return prefix + n;
    }

    addDevice(type, x, y, data) {
      const def = DEVICE_TYPES[type];
      if (!def) throw new Error('ไม่รู้จักอุปกรณ์ชนิด ' + type);
      const src = data || {};
      const model = NL.modelOf({ type, model: src.model }); // รุ่นสำเร็จรูปจาก devices.js
      const dev = {
        id: src.id || uid('d'),
        type,
        model: model ? src.model : '',
        name: src.name || this.nextName(type, model),
        x: Math.round(x),
        y: Math.round(y),
        ports: [],
        ip: src.ip || '',
        mask: src.mask || '255.255.255.0',
        gateway: src.gateway || '',
        routes: [],          // Router และ Switch Layer 3: Static Route {dest, mask, via, distance?} ไม่มี distance = 1
        learned: [],         // Router: เส้นทางที่ได้จาก RIP/OSPF/BGP {kind, dest, mask, via, key, metric, inter?, path?}
        neighbors: [],       // Router: เพื่อนบ้านที่ใช้ RIP/OSPF เดียวกัน {key, id, ip}
        strangers: [],       // Router ที่ใช้ RIP/OSPF เดียวกันแต่เป็นเพื่อนบ้านไม่ได้ {key, id, ip, why}
        arp: new Map(),      // PC / Router: ip -> mac
        macTable: new Map(), // Switch: mac -> port index
      };
      for (let i = 0; i < ((model && model.ports) || def.ports); i++) {
        const savedPort = src.ports && src.ports[i];
        const port = {
          name: def.portName(i),
          mac: (savedPort && savedPort.mac) || randomMac(),
          link: null,
          wireless: Boolean(def.wireless && def.wireless(i)),
        };
        if (type === 'router') {
          port.ip = (savedPort && parseIp(savedPort.ip) !== null && savedPort.ip) || '';
          port.mask = (savedPort && isValidMask(savedPort.mask) && savedPort.mask) || '255.255.255.0';
        }
        dev.ports.push(port);
      }
      if ((type === 'router' || type === 'switch') && Array.isArray(src.routes)) {
        dev.routes = src.routes
          .filter((x) => x && parseIp(x.dest) !== null && isValidRouteMask(x.mask) && parseIp(x.via) !== null)
          .map((x) => ({ dest: networkOf(x.dest, x.mask), mask: x.mask, via: x.via, ...(wholeIn(x.distance, 2, 254) ? { distance: Number(x.distance) } : {}) }));
      }
      applySettings(dev, src);
      this.devices.set(dev.id, dev);
      this.emit('change', { what: 'device-add', id: dev.id });
      return dev;
    }

    updateDevice(id, patch) {
      const dev = this.devices.get(id);
      if (!dev) return;
      Object.assign(dev, patch);
      this.emit('change', { what: 'device-update', id });
    }

    moveDevice(id, x, y, silent) {
      const dev = this.devices.get(id);
      if (!dev) return;
      dev.x = Math.round(x);
      dev.y = Math.round(y);
      if (silent) this.refresh();
      else this.emit('change', { what: 'device-move', id });
    }

    removeDevice(id) {
      const dev = this.devices.get(id);
      if (!dev) return;
      for (const port of dev.ports) {
        if (port.link) this.removeLink(port.link, true);
      }
      this.devices.delete(id);
      this.emit('change', { what: 'device-remove', id });
    }

    /** ย้ายหลายชิ้นเป็นขั้นเดียว  items = [{id, x, y}] */
    moveDevices(items, silent) {
      const found = items.filter((item) => this.devices.has(item.id));
      if (!found.length) return;
      for (const item of found) Object.assign(this.devices.get(item.id), { x: Math.round(item.x), y: Math.round(item.y) });
      if (silent) this.refresh();
      else this.emit('change', { what: 'device-move', id: found[0].id, count: found.length });
    }

    /** ลบหลายชิ้นเป็นขั้นเดียว */
    removeDevices(ids) {
      const found = ids.filter((id) => this.devices.has(id));
      if (!found.length) return;
      for (const id of found) {
        for (const port of this.devices.get(id).ports) if (port.link) this.removeLink(port.link, true);
        this.devices.delete(id);
      }
      this.emit('change', { what: 'device-remove', id: found[0], count: found.length });
    }

    /**
     * วางสำเนา  clip = {devices, links}  ได้ id และ MAC ใหม่ทั้งหมด
     * ชื่อและ IP ที่ซ้ำกับของในแล็บจะถูกเปลี่ยน: เครื่องปลายทางได้ IP ว่างถัดไปในวงเดิม ส่วนพอร์ต Router ถูกเว้นว่าง
     * คืน {ids, changed} โดย changed = จำนวนอุปกรณ์ที่ถูกเปลี่ยน IP
     */
    paste(clip, dx, dy) {
      const names = new Set([...this.devices.values()].map((d) => d.name));
      const used = new Set([...this.devices.values()].flatMap((d) => [...this.ipsOf(d), ...this.spareIps(d)]));
      const used6 = new Set([...this.devices.values()].flatMap((d) => (d.v6 ? [d.v6.addr] : d.ports.flatMap((p) => [p.ip6, ...(p.subs || []).map((x) => x.ip6)]))).filter(Boolean));
      const pools = [...this.devices.values()].flatMap((d) => (d.services ? d.services.dhcp.pools : []));
      const map = new Map();
      let changed = 0;
      for (const source of list(clip.devices)) {
        if (!DEVICE_TYPES[source.type]) continue;
        const d = JSON.parse(JSON.stringify(source));
        const isRouter = d.type === 'router';
        d.id = undefined;
        d.name = freeName(text(d.name, (NL.modelOf(d) || DEVICE_TYPES[d.type]).prefix), names);
        names.add(d.name);
        d.ports = list(d.ports);
        for (const port of d.ports) port.mac = undefined;
        if (d.services && d.services.dhcp) Object.assign(d.services.dhcp, { leases: {}, reserved: [] }); // การจองผูกกับ MAC ของเครื่องต้นฉบับ
        if (d.services && d.services.dhcp6) d.services.dhcp6.leases = {};
        if (d.v6) Object.assign(d.v6, { lease: '', leaseDns: '' });
        if (d.type === 'switch') Object.assign(d, { bindings: [], arpAllow: [] });
        let touched = false;
        const take = (ip) => {
          if (!ip) return '';
          if (!used.has(ip)) return ip;
          touched = true;
          return '';
        };
        const take6 = (ip) => {
          if (!ip || !used6.has(ip)) return ip;
          touched = true;
          return '';
        };
        if (d.type === 'switch' || d.type === 'router') d.startup = ''; // ค่าที่บันทึกไว้มี IP ของเครื่องต้นฉบับ
        if (d.type === 'switch') {
          d.svis = list(d.svis).filter((x) => take(x.ip));
          for (const port of d.ports) if (port.secure) port.secure.macs = []; // เครื่องที่วางมาด้วยได้ MAC ใหม่
        } else if (isRouter) {
          for (const port of d.ports) {
            port.ip = take(port.ip);
            port.ip6 = take6(port.ip6);
            port.subs = list(port.subs).filter((x) => take(x.ip)).map((x) => ({ ...x, ip6: take6(x.ip6) }));
          }
          d.natStatic = list(d.natStatic).filter((x) => x && take(x.outside));
          const twin = isRange(d.natPool) && [...this.devices.values()].some((o) => o.natPool && isRange(o.natPool) && parseIp(o.natPool.start) <= parseIp(d.natPool.end) && parseIp(d.natPool.start) <= parseIp(o.natPool.end));
          if (twin) {
            d.natPool = null;
            touched = true;
          }
        } else if (d.dhcp) {
          Object.assign(d, { ip: '', gateway: '', dns: '', dhcpServer: '' });
        } else if (d.ip && !take(d.ip)) {
          d.ip = freeIp(d.ip, d.mask, new Set([...used, d.gateway]), pools);
        }
        if (d.v6 && d.v6.addr && !take6(d.v6.addr)) Object.assign(d.v6, { mode: 'off', addr: '' });
        if (touched) changed++;
        const dev = this.addDeviceSilent({ ...d, x: Number(d.x) + dx, y: Number(d.y) + dy });
        for (const ip of [...this.ipsOf(dev), ...this.spareIps(dev)]) used.add(ip);
        for (const ip of dev.v6 ? [dev.v6.addr] : dev.ports.flatMap((p) => [p.ip6, ...(p.subs || []).map((x) => x.ip6)])) if (ip) used6.add(ip);
        map.set(source.id, dev.id);
      }
      for (const link of list(clip.links)) {
        try {
          this.addLinkSilent({ a: { dev: map.get(link.a.dev), port: link.a.port }, b: { dev: map.get(link.b.dev), port: link.b.port }, loss: link.loss, cable: link.cable, length: link.length });
        } catch (err) {
          console.warn('ข้ามสายที่ต่อไม่ได้', link, err);
        }
      }
      const ids = [...map.values()];
      if (ids.length) this.emit('change', { what: 'paste', id: ids[0], count: ids.length });
      return { ids, changed };
    }

    freePort(dev) {
      return dev.ports.findIndex((p) => !p.link && !p.wireless);
    }

    addLink(idA, idB, portA, portB, linkId, loss, cable) {
      const a = this.devices.get(idA);
      const b = this.devices.get(idB);
      if (!a || !b) throw new Error('ไม่พบอุปกรณ์');
      if (a === b) throw new Error('ต่อสายเข้าหาตัวเองไม่ได้');
      const wireless = [a, b].find((d) => d.type === 'laptop');
      if (wireless) throw new Error(`${wireless.name} ใช้ Wi-Fi ไม่ต้องต่อสาย ให้ตั้ง SSID แทน`);
      const pa = portA === undefined ? this.freePort(a) : portA;
      const pb = portB === undefined ? this.freePort(b) : portB;
      if (pa < 0 || !a.ports[pa]) throw new Error(`${a.name} ไม่มีพอร์ตว่างแล้ว`);
      if (pb < 0 || !b.ports[pb]) throw new Error(`${b.name} ไม่มีพอร์ตว่างแล้ว`);
      if (a.ports[pa].link) throw new Error(`พอร์ต ${a.ports[pa].name} ของ ${a.name} ถูกใช้แล้ว`);
      if (b.ports[pb].link) throw new Error(`พอร์ต ${b.ports[pb].name} ของ ${b.name} ถูกใช้แล้ว`);
      const link = { id: linkId || uid('l'), a: { dev: a.id, port: pa }, b: { dev: b.id, port: pb }, loss: LOSS_LEVELS.includes(loss) ? loss : 0, ...NL.L2.cableSettings(cable) };
      a.ports[pa].link = link.id;
      b.ports[pb].link = link.id;
      this.links.set(link.id, link);
      this.emit('change', { what: 'link-add', id: link.id });
      return link;
    }

    /** ตั้งคุณภาพสาย  loss = เปอร์เซ็นต์ของข้อมูลที่สายทิ้ง */
    updateLink(id, loss) {
      const link = this.links.get(id);
      if (!link || link.wireless || !LOSS_LEVELS.includes(loss)) return;
      link.loss = loss;
      this.emit('change', { what: 'link-update', id });
    }

    removeLink(id, silent) {
      const link = this.links.get(id);
      if (!link) return;
      for (const end of [link.a, link.b]) {
        const dev = this.devices.get(end.dev);
        if (dev && dev.ports[end.port] && dev.ports[end.port].link === id) dev.ports[end.port].link = null;
      }
      this.links.delete(id);
      if (!silent) this.emit('change', { what: 'link-remove', id });
    }

    /* ---------- สถานะพอร์ต ---------- */
    /** พอร์ตใช้งานได้จริงหรือไม่: ต่อสายที่ใช้ได้แล้ว และไม่มีปลายไหนถูกปิด */
    isUp(port) {
      const link = port.link && this.links.get(port.link);
      return Boolean(link) && !(link.state && link.state.fault) && [link.a, link.b].every((end) => {
        const dev = this.devices.get(end.dev);
        return dev && !this.isClosed(dev.ports[end.port]);
      });
    }

    /** พอร์ตถูกปิดด้วยคำสั่ง หรือถูกปิดเพราะผิดกฎ */
    isClosed(port) {
      return Boolean(port.off || (port.guard && port.guard.tripped));
    }

    /** ล้างสถานะ Port Security ของพอร์ต (เปิดพอร์ตที่ถูกปิดกลับมาด้วย) */
    resetGuard(port) {
      Object.assign(port.guard, { count: 0, tripped: false, why: '', last: '' });
      port.guard.macs.clear();
    }

    updatePorts() {
      const closed = [];
      for (const dev of this.devices.values()) {
        if (dev.type !== 'switch') continue;
        for (const port of dev.ports) {
          if (port.off) this.resetGuard(port); // ปิดแล้วเปิดใหม่ = เริ่มนับใหม่ เหมือนเครื่องจริง
          if (port.guard.link !== port.link || (!port.guard.tripped && !this.isUp(port))) port.guard.macs.clear();
          port.guard.link = port.link;
        }
      }
      for (const link of this.links.values()) if (!this.isUp(this.devices.get(link.a.dev).ports[link.a.port])) closed.push(link.id);
      const now = closed.join();
      if (this.closedLinks !== undefined && now !== this.closedLinks) for (const dev of this.devices.values()) dev.macTable.clear();
      this.closedLinks = now;
    }

    /** ปัญหาของพอร์ตที่ควรบอกผู้ใช้ หรือ '' ถ้าปกติ */
    portIssue(dev, index) {
      const port = dev.ports[index];
      if (port.off) return 'ปิดอยู่';
      if (port.guard && port.guard.tripped) return this.tripText(port);
      const peer = this.peer(dev.id, index);
      if (!peer) return '';
      const other = peer.dev.ports[peer.port];
      if (this.isClosed(other)) return 'ปลายอีกด้านปิดอยู่';
      const layer2 = this.layer2Issue(dev, index);
      if (layer2) return layer2;
      if (dev.type !== 'switch') return '';
      if (port.channelIssue) return port.channelIssue;
      if (peer.dev.type !== 'switch') return '';
      if (port.mode !== other.mode) return `อีกด้านเป็น ${other.mode === 'trunk' ? 'Trunk' : 'Access'}`;
      if (port.mode === 'trunk' && port.native !== other.native) return `Native VLAN ไม่ตรงกัน (อีกด้านคือ ${other.native})`;
      if (port.mode === 'access' && port.vlan !== other.vlan) return `VLAN ไม่ตรงกัน (อีกด้านคือ ${other.vlan})`;
      return '';
    }

    /* ---------- EtherChannel: รวมสายระหว่าง Switch คู่เดียวกันเป็นเส้นเดียว ---------- */
    computeChannels() {
      const before = this.channelState;
      const found = new Map();
      for (const dev of this.devices.values()) {
        if (dev.type !== 'switch') continue;
        for (const port of dev.ports) Object.assign(port, { bundle: null, channelIssue: port.group && port.link ? 'ปลายอีกด้านไม่ได้ตั้ง EtherChannel' : '' });
      }
      for (const link of this.links.values()) {
        const ends = [link.a, link.b].map((x) => ({ dev: this.devices.get(x.dev), index: x.port })).sort((x, y) => (x.dev.id < y.dev.id ? -1 : 1));
        const [a, b] = ends.map((x) => x.dev.ports[x.index]);
        if (!a.group || !b.group || !this.isUp(a)) continue;
        // on คุยกับ on เท่านั้น ส่วน LACP ต้องมีอย่างน้อยหนึ่งฝั่งเป็น active
        const works = a.lacp === 'on' || b.lacp === 'on' ? a.lacp === b.lacp : a.lacp === 'active' || b.lacp === 'active';
        if (!works) {
          for (const port of [a, b]) port.channelIssue = `โหมด ${a.lacp} กับ ${b.lacp} จับคู่กันไม่ได้`;
          continue;
        }
        const sides = ends.map((x, i) => `${x.dev.id}|${[a, b][i].group}`);
        const key = sides.join('||');
        if (!found.has(key)) found.set(key, { sides, links: [] });
        found.get(key).links.push(ends);
      }
      const taken = new Set();
      const setup = (x) => {
        const port = x.dev.ports[x.index];
        return port.mode === 'trunk' ? `trunk ${port.native} ${port.allowed}` : `access ${port.vlan} ${port.voice}`;
      };
      for (const { sides, links } of [...found.values()].sort((x, y) => y.links.length - x.links.length || (x.sides.join() < y.sides.join() ? -1 : 1))) {
        const clash = sides.some((side) => taken.has(side));
        links.sort((x, y) => x[0].index - y[0].index);
        const good = links.filter((ends) => {
          const same = ends.every((x, i) => setup(x) === setup(links[0][i]));
          const issue = clash ? 'พอร์ตในกลุ่มเดียวกันต้องต่อไปหา Switch ตัวเดียวกัน' : same ? '' : 'โหมดหรือ VLAN ไม่ตรงกับพอร์ตอื่นในกลุ่ม';
          for (const x of ends) x.dev.ports[x.index].channelIssue = issue;
          return !issue;
        });
        if (clash) continue;
        sides.forEach((side, i) => {
          taken.add(side);
          const ports = good.map((ends) => ends[i].index).sort((x, y) => x - y);
          for (const index of ports) good[0][i].dev.ports[index].bundle = { ports };
        });
      }
      this.channelState = JSON.stringify([...this.devices.values()].filter((d) => d.type === 'switch').map((d) => [d.id, d.ports.map((p) => p.bundle && p.bundle.ports)]));
      if (before !== undefined && before !== this.channelState) for (const dev of this.devices.values()) dev.macTable.clear();
    }

    /** IP ทั้งหมดของอุปกรณ์ (PC มี 1 ค่า, Router มีได้พอร์ตละ 1 ค่า) */
    ipsOf(dev) {
      if (isHost(dev)) return dev.ip ? [dev.ip] : [];
      if (hasStack(dev)) return this.ifaces(dev).filter((x) => x.ip).map((x) => x.ip);
      return [];
    }

    /** IP ที่อุปกรณ์จองไว้นอกจาก IP ของพอร์ต: IP ร่วมของ Gateway สำรอง, NAT แบบ Static และ IP ที่ DHCP จองให้เครื่องอื่น */
    spareIps(dev) {
      if (dev.services) return dev.services.dhcp.reserved.map((x) => x.ip);
      if (!hasStack(dev)) return [];
      return [...this.ifaces(dev).filter((x) => x.standby).map((x) => x.standby.ip), ...dev.natStatic.map((x) => x.outside)].filter(Boolean);
    }

    /** IP ที่อุปกรณ์นี้ต้องรับเอง รวม IP ร่วมที่กำลังดูแลอยู่ */
    ownIps(dev) {
      return hasStack(dev) ? this.ifaces(dev).flatMap((x) => [x.ip, x.vip]).filter(Boolean) : this.ipsOf(dev);
    }

    /** IP ภายนอกที่ Router ใช้ทำ NAT แบบ Static หรือ Pool จึงต้องตอบ ARP แทน */
    isNatIp(dev, ip) {
      return dev.natStatic.some((x) => x.outside === ip) || (isRange(dev.natPool) && inRange(ip, dev.natPool));
    }

    /** ค่าเสริมของทางเข้าออก พร้อม IP และ MAC ร่วมเมื่อเครื่องนี้เป็นตัวหลัก */
    extrasOf(dev, key, x) {
      const live = x.standby && (this.standby.get(dev.id + '|' + key) || {}).role === 'active';
      return {
        area: x.area || 0,
        passive: Boolean(x.passive),
        standby: x.standby || null,
        zone: x.zone || '',
        vip: live ? x.standby.ip : '',
        vmac: live ? standbyMac(x.standby.group) : '',
      };
    }

    /** ทางเข้าออกทั้งหมดของ Router: ตัวพอร์ตเอง (vlan 0 = ไม่มี Tag) และ Sub-interface ของแต่ละ VLAN */
    ifaces(dev) {
      if (dev.type === 'switch') {
        // SVI ไม่ผูกกับพอร์ตใด (port -1) และใช้งานได้เมื่อมีพอร์ตของ VLAN นั้นทำงานอยู่
        return dev.svis.map((x) => ({
          port: -1,
          vlan: x.vlan,
          svi: true,
          key: 'v.' + x.vlan,
          name: 'vlan' + x.vlan,
          mac: dev.ports[0].mac,
          link: dev.ports.some((p) => this.carries(p, x.vlan)) ? 'svi' : null,
          ip: x.ip,
          mask: x.mask,
          nat: '',
          helper: x.helper,
          cost: 10,
          ...this.extrasOf(dev, 'v.' + x.vlan, x),
        }));
      }
      return dev.ports.flatMap((p, port) => [{ ...p, vlan: 0 }, ...p.subs].map((x) => ({
        port,
        vlan: x.vlan,
        key: port + '.' + x.vlan,
        name: x.vlan ? `${p.name}.${x.vlan}` : p.name,
        mac: p.mac,
        link: this.isUp(p) ? p.link : null,
        ip: x.ip,
        mask: x.mask,
        nat: x.nat,
        helper: x.helper,
        ip6: x.ip6 || '',
        prefix6: x.prefix6 || 64,
        helper6: x.helper6 || '',
        cost: p.cost,
        ...this.extrasOf(dev, port + '.' + x.vlan, x),
      })));
    }

    /** พอร์ตของ Switch พาเฟรมของ VLAN นี้ได้ในตอนนี้หรือไม่ */
    carries(port, vlan) {
      return this.isUp(port) && !this.stpBlocks(port, vlan) && vlanOut(port, vlan) !== null;
    }

    /** หาอุปกรณ์อื่นที่ใช้ IP นี้อยู่ */
    ownerOfIp(ip, exceptId) {
      return [...this.devices.values()].find((d) => d.id !== exceptId && (this.ipsOf(d).includes(ip) || (hasStack(d) && this.spareIps(d).includes(ip)))) || null;
    }

    /**
     * ตาราง Routing ของ Router: วงที่ต่อตรง + Static Route + ที่เรียนรู้จาก RIP/OSPF/BGP
     * เรียงจากเจาะจงที่สุดไปกว้างที่สุด แล้วตาม Administrative Distance
     * active = ทางนี้ใช้ได้  best = ทางที่ถูกเลือกใช้จริงของวงนั้น (ที่เหลือเป็นทางสำรอง)
     */
    routingTable(dev) {
      const table = [];
      const ifaces = this.ifaces(dev).filter((x) => x.ip);
      for (const iface of ifaces) {
        table.push({ kind: 'connected', dest: networkOf(iface.ip, iface.mask), mask: iface.mask, via: '', iface, active: Boolean(iface.link) });
      }
      const plain = dev.type === 'switch' && !dev.layer3; // Switch ธรรมดามีแค่ Default Gateway เหมือน PC
      (plain ? (parseIp(dev.gateway) !== null ? [{ dest: ANY_IP, mask: ANY_IP, via: dev.gateway }] : []) : dev.routes).forEach((route, routeIndex) => {
        const iface = ifaces.find((x) => x.link && sameSubnet(x.ip, route.via, x.mask)) || null;
        table.push({ kind: 'static', ...route, routeIndex, iface, active: Boolean(iface) });
      });
      for (const route of plain ? [] : dev.learned) {
        const iface = ifaces.find((x) => x.key === route.key) || null;
        table.push({ ...route, iface, active: Boolean(iface && iface.link) });
      }
      for (const route of table) route.distance = route.distance || DISTANCE[route.kind];
      table.sort((a, b) => prefixLength(b.mask) - prefixLength(a.mask) || a.distance - b.distance);
      const used = new Set();
      for (const route of table) {
        const name = route.dest + '/' + route.mask;
        route.best = route.active && !used.has(name);
        if (route.active) used.add(name);
      }
      return table;
    }

    /** เลือกเส้นทางไปหา IP ปลายทาง คืน {port, nextHop} หรือ null ถ้าไปไม่ได้ */
    routeTo(dev, dstIp) {
      if (isHost(dev)) {
        if (sameSubnet(dev.ip, dstIp, dev.mask)) return { port: 0, nextHop: dstIp };
        return dev.gateway ? { port: 0, nextHop: dev.gateway } : null;
      }
      const hit = this.routingTable(dev).find((x) => x.active && sameSubnet(x.dest, dstIp, x.mask));
      return hit ? { port: hit.iface.port, iface: hit.iface, nextHop: hit.via || dstIp } : null;
    }

    /* ---------- VPN ระหว่างสาขา (หลักการของ IPsec แบบ Tunnel) ---------- */
    /** อุโมงค์ที่ต้องใช้กับแพ็กเก็ตจาก src ไป dst หรือ undefined */
    vpnFor(dev, { src, dst }) {
      return (dev.vpns || []).find((x) => x.local && x.remote && sameSubnet(x.local, src, x.localMask) && sameSubnet(x.remote, dst, x.remoteMask));
    }

    /** ตรวจว่าสองฝั่งตั้งค่าตรงกันหรือไม่  คืน {up, why, id, from} from = IP ฝั่งนี้ที่ใช้สร้างอุโมงค์ */
    vpnState(dev, vpn) {
      const down = (why) => ({ up: false, why, id: '', from: '' });
      const missing = [['peer', 'IP ของ Router อีกฝั่ง'], ['secret', 'กุญแจ'], ['local', 'วงฝั่งนี้'], ['remote', 'วงอีกฝั่ง']].filter(([key]) => !vpn[key]).map(([, label]) => label);
      if (missing.length) return down(`ยังไม่ได้ตั้ง${missing.join(', ')}`);
      if (this.ownIps(dev).includes(vpn.peer)) return down(`${vpn.peer} เป็น IP ของเครื่องนี้เอง`);
      const route = this.routeTo(dev, vpn.peer);
      if (!route) return down(`ไม่มีเส้นทางไปหา ${vpn.peer}`);
      const from = route.iface.ip;
      const other = [...this.devices.values()].find((d) => d.type === 'router' && this.ipsOf(d).includes(vpn.peer));
      if (!other) return down(`ไม่พบ Router ที่ใช้ IP ${vpn.peer}`);
      const back = other.vpns.filter((x) => x.peer === from);
      if (!back.length) return down(`${other.name} ยังไม่ได้ตั้ง VPN มาหา ${from}`);
      const pair = back.find((x) => x.local === vpn.remote && x.localMask === vpn.remoteMask && x.remote === vpn.local && x.remoteMask === vpn.localMask);
      if (!pair) return down(`วงที่ป้องกันไม่ตรงกับ ${other.name} วงฝั่งนี้ต้องเป็นวงอีกฝั่งของเขา และกลับกัน`);
      if (pair.secret !== vpn.secret) return down(`กุญแจไม่ตรงกับ ${other.name}`);
      const home = this.routeTo(other, from);
      if (!home) return down(`${other.name} ไม่มีเส้นทางกลับมาหา ${from}`);
      if (home.iface.ip !== vpn.peer) return down(`${other.name} ส่งกลับทางพอร์ตอื่น ไม่ใช่ ${vpn.peer}`);
      return { up: true, why: '', id: other.id, from };
    }

    /* ---------- RIP / OSPF ---------- */
    /** ทางเข้าออกของ Router อื่นที่อยู่ใน Broadcast Domain เดียวกัน (เดินผ่าน Hub, Switch, AP ตามกติกา VLAN และ STP) */
    routersOnSegment(dev, iface, any, ra) { // ra = นับเฉพาะทางที่ Router Advertisement เดินมาถึงได้
      const found = [];
      const seen = new Set();
      const spread = (at, vlan, except) => at.ports.forEach((p, index) => {
        if (index !== except && !(ra && p.raGuard) && this.carries(p, vlan)) queue.push({ dev: at, port: index, tag: vlanOut(p, vlan) });
      });
      const queue = iface.svi ? [] : [{ dev, port: iface.port, tag: iface.vlan }];
      if (iface.svi) spread(dev, iface.vlan, -1);
      while (queue.length) {
        const from = queue.shift();
        const peer = this.peer(from.dev.id, from.port);
        if (!peer || !this.isUp(peer.dev.ports[peer.port])) continue;
        const key = peer.dev.id + '|' + peer.port + '|' + from.tag;
        if (seen.has(key)) continue;
        seen.add(key);
        const at = peer.dev;
        const others = () => at.ports.map((p, index) => ({ p, index })).filter((x) => x.p.link && x.index !== peer.port);
        if (at.type === 'router') {
          const hit = this.ifaces(at).find((x) => x.port === peer.port && x.vlan === from.tag);
          if (hit && (any || hit.ip) && at !== dev) found.push({ dev: at, iface: hit });
        } else if (at.type === 'hub' || at.type === 'ap' || (NL.isPhone(at) && !from.tag)) {
          for (const x of others()) queue.push({ dev: at, port: x.index, tag: from.tag });
        } else if (at.type === 'switch') {
          const port = at.ports[peer.port];
          const vlan = vlanIn(port, from.tag);
          if (!vlan || this.stpBlocks(port, vlan)) continue;
          const svi = at !== dev && this.ifaces(at).find((x) => x.vlan === vlan);
          if (svi && !found.some((x) => x.dev === at && x.iface.key === svi.key)) found.push({ dev: at, iface: svi });
          spread(at, vlan, peer.port);
        }
      }
      return found;
    }

    /** เหตุผลที่ทางเข้าออกสองฝั่งเป็นเพื่อนบ้านกันไม่ได้ หรือ '' ถ้าเป็นได้ */
    neighborIssue(dev, mine, other) {
      if (!sameSubnet(mine.ip, other.ip, mine.mask)) return 'อยู่คนละวง';
      if (mine.mask !== other.mask) return 'Subnet Mask ไม่ตรงกัน';
      if (dev.routing === 'ospf' && mine.area !== other.area) return `อยู่คนละ Area (ฝั่งนี้ ${mine.area} อีกฝั่ง ${other.area})`;
      if (mine.passive || other.passive) return `${mine.passive ? 'พอร์ตฝั่งนี้' : 'พอร์ตอีกฝั่ง'}เป็น Passive`;
      return '';
    }

    /**
     * คำนวณผลหลังทุก Router แลกเส้นทางกันเสร็จแล้ว (RIP นับ Router ที่ผ่าน, OSPF รวม Cost)
     * OSPF หลาย Area: เส้นทางใน Area เดียวกันก่อนเสมอ ส่วนข้าม Area ต้องผ่าน Router ที่ต่อกับ Area 0 (ABR)
     */
    computeRouting() {
      const routers = [...this.devices.values()].filter((d) => d.type === 'router' || d.type === 'switch');
      for (const dev of routers) Object.assign(dev, { bgpPeers: [], bgpTable: [] });
      this.solveRoutes(routers, {
        protocol: (dev) => dev.routing,
        address: (x) => x.ip,
        hop: (x) => x.ip,
        network: (x) => ({ dest: networkOf(x.ip, x.mask), mask: x.mask }),
        rank: (ip) => parseIp(ip) || 0,
        issue: (dev, mine, other) => this.neighborIssue(dev, mine, other),
        out: { learned: 'learned', neighbors: 'neighbors', strangers: 'strangers', border: 'border' },
      });
      this.solveRoutes(routers, this.family6());
      this.computeBgp(routers.filter((d) => d.bgp && d.bgp.as));
      const now = JSON.stringify(routers.filter((d) => d.routing || d.routing6 || d.bgpPeers.length).map((d) => [d.id, d.learned, d.neighbors, d.bgpPeers, d.bgpTable, d.learned6, d.neighbors6]));
      if (now !== this.routingState) this.routingVersion++;
      this.routingState = now;
    }

    /**
     * แลกเส้นทางของที่อยู่ตระกูลเดียว (IPv4 หรือ IPv6) แล้วเก็บผลไว้ที่ dev[out.…]
     * protocol(dev) = 'rip' | 'ospf' | '', hop(iface) = Next Hop ที่เพื่อนบ้านใช้, network(iface) = วงที่ประกาศ
     */
    solveRoutes(routers, { protocol, address, hop, network, rank, issue, out }) {
      const active = new Map();
      for (const dev of routers) {
        Object.assign(dev, { [out.learned]: [], [out.neighbors]: [], [out.strangers]: [] });
        if (protocol(dev) && isRouter(dev)) active.set(dev.id, this.ifaces(dev).filter((x) => address(x) && x.link));
      }
      const edges = new Map();
      for (const [id, ifaces] of active) {
        const dev = this.devices.get(id);
        const near = [];
        for (const iface of ifaces) {
          for (const other of this.routersOnSegment(dev, iface, true)) {
            if (!address(other.iface) || protocol(other.dev) !== protocol(dev) || address(other.iface) === address(iface)) continue;
            const spot = { key: iface.key, id: other.dev.id, ip: hop(other.iface) };
            const why = issue(dev, iface, other.iface);
            if (why) {
              dev[out.strangers].push({ ...spot, why });
              continue;
            }
            near.push({ id: other.dev.id, via: hop(other.iface), key: iface.key, area: iface.area, cost: protocol(dev) === 'rip' ? 1 : iface.cost });
            dev[out.neighbors].push(spot);
          }
        }
        edges.set(id, near);
      }
      // ค่าเท่ากันให้เลือก Next Hop ที่ IP น้อยกว่า ผลจึงเหมือนเดิมทุกครั้ง
      const better = (a, b) => !b || compareKeys([a.metric, rank(a.via)], [b.metric, rank(b.via)]) < 0;
      /** ทางที่ดีที่สุดจาก id ไปหา Router ทุกตัว  area = null คือไม่แบ่ง Area (RIP) */
      const pathsFrom = (id, area) => {
        const best = new Map([[id, { metric: 0, via: '', key: '' }]]);
        const done = new Set();
        for (;;) {
          let at = null;
          for (const [other, path] of best) if (!done.has(other) && (at === null || better(path, best.get(at)))) at = other;
          if (at === null) return best;
          done.add(at);
          const path = best.get(at);
          for (const edge of edges.get(at)) {
            if (area !== null && edge.area !== area) continue;
            const next = { metric: path.metric + edge.cost, via: at === id ? edge.via : path.via, key: at === id ? edge.key : path.key };
            if (area === null && next.metric > RIP_MAX_HOPS) continue;
            if (!done.has(edge.id) && better(next, best.get(edge.id))) best.set(edge.id, next);
          }
        }
      };
      const nameOf = (x) => `${x.dest}/${x.mask || x.prefix}`;
      const offer = (routes, route) => {
        if (better(route, routes.get(nameOf(route)))) routes.set(nameOf(route), route);
      };
      const maps = new Map(); // id -> {own, paths, intra, inter}  ทุกเส้นทางมี area ที่ได้มา
      for (const [id, ifaces] of active) {
        const rip = protocol(this.devices.get(id)) === 'rip';
        const kind = rip ? 'rip' : 'ospf';
        const own = new Map();
        for (const x of ifaces) {
          const route = { ...network(x), metric: rip ? 0 : x.cost, area: x.area };
          own.set(nameOf(route), route);
        }
        const paths = new Map((rip ? [null] : [...new Set(ifaces.map((x) => x.area))].sort((a, b) => a - b)).map((area) => [area, pathsFrom(id, area)]));
        const intra = new Map();
        for (const [area, best] of paths) {
          for (const [other, path] of best) {
            if (other === id) continue;
            for (const x of active.get(other)) {
              if (area !== null && x.area !== area) continue;
              const route = { kind, ...network(x), via: path.via, key: path.key, metric: path.metric + (rip ? 0 : x.cost), area };
              if (!own.has(nameOf(route))) offer(intra, route);
            }
          }
        }
        maps.set(id, { own, paths, intra, inter: new Map() });
      }
      const isBorder = (map) => map.paths.has(0) && map.paths.size > 1;
      const cross = (id, area, routesOf) => {
        const mine = maps.get(id);
        for (const [other, path] of mine.paths.get(area)) {
          if (other === id || !isBorder(maps.get(other))) continue;
          for (const x of routesOf(maps.get(other))) {
            const route = { kind: 'ospf', dest: x.dest, ...(x.mask ? { mask: x.mask } : { prefix: x.prefix }), via: path.via, key: path.key, metric: path.metric + x.metric, area, inter: true };
            if (x.area !== area && !mine.own.has(nameOf(route)) && !mine.intra.has(nameOf(route))) offer(mine.inter, route);
          }
        }
      };
      const inside = (map) => [...map.own.values(), ...map.intra.values()];
      for (const [id, map] of maps) if (map.paths.has(0)) cross(id, 0, inside);
      for (const [id, map] of maps) {
        if (map.paths.has(0) || map.paths.has(null)) continue;
        for (const area of map.paths.keys()) cross(id, area, (border) => [...inside(border), ...border.inter.values()]);
      }
      for (const [id, map] of maps) {
        const dev = this.devices.get(id);
        dev[out.learned] = [...map.intra.values(), ...map.inter.values()].map(({ area, ...route }) => route).sort((a, b) => compareKeys([rank(a.dest)], [rank(b.dest)]));
        dev[out.border] = isBorder(map);
      }
    }

    /* ---------- BGP เบื้องต้น (eBGP ระหว่าง Router ที่ต่ออยู่วงเดียวกัน) ---------- */
    /** ตรวจเพื่อนบ้าน BGP หนึ่งราย คืน {ip, as, key, id, up, why} */
    bgpPeer(dev, peer) {
      const iface = this.ifaces(dev).find((x) => x.ip && x.ip !== peer.ip && sameSubnet(x.ip, peer.ip, x.mask));
      const down = (why) => ({ ...peer, key: iface ? iface.key : '', id: '', up: false, why });
      if (peer.as === dev.bgp.as) return down('อยู่ AS เดียวกัน ซึ่งโปรแกรมนี้ยังรองรับเฉพาะเพื่อนบ้านต่าง AS');
      if (!iface) return down('ไม่ได้อยู่วงเดียวกับพอร์ตใดของ Router นี้');
      if (!iface.link) return down(`พอร์ต ${iface.name} ยังใช้งานไม่ได้`);
      const other = this.routersOnSegment(dev, iface).find((x) => x.iface.ip === peer.ip);
      if (!other) return down('ไม่พบ Router ที่ใช้ IP นี้ในวง');
      const theirs = other.dev.bgp;
      if (!theirs || !theirs.as) return down(`${other.dev.name} ยังไม่ได้เปิด BGP`);
      if (theirs.as !== peer.as) return down(`${other.dev.name} อยู่ AS ${theirs.as} ไม่ใช่ ${peer.as}`);
      const back = theirs.peers.find((x) => x.ip === iface.ip);
      if (!back) return down(`${other.dev.name} ยังไม่ได้เพิ่ม ${iface.ip} เป็นเพื่อนบ้าน`);
      if (back.as !== dev.bgp.as) return down(`${other.dev.name} ใส่ AS ของฝั่งนี้เป็น ${back.as}`);
      return { ...peer, key: iface.key, id: other.dev.id, up: true, why: '' };
    }

    /** แต่ละรอบทุก Router รับตารางของเพื่อนบ้านแล้วเลือกทางที่ผ่าน AS น้อยที่สุด ทิ้งทางที่มี AS ของตัวเองเพื่อกันวน */
    computeBgp(speakers) {
      let tables = new Map();
      const origins = new Map();
      for (const dev of speakers) {
        dev.bgpPeers = dev.bgp.peers.map((peer) => this.bgpPeer(dev, peer));
        const known = new Set(this.routingTable(dev).filter((x) => x.active).map((x) => x.dest + '/' + x.mask));
        origins.set(dev.id, dev.bgp.networks.filter((x) => known.has(x.dest + '/' + x.mask)).map((x) => ({ ...x, via: '', key: '', path: [] })));
        tables.set(dev.id, new Map(origins.get(dev.id).map((x) => [x.dest + '/' + x.mask, x])));
      }
      for (let round = 0; round < speakers.length; round++) {
        const next = new Map();
        for (const dev of speakers) {
          const table = new Map(origins.get(dev.id).map((x) => [x.dest + '/' + x.mask, x]));
          for (const peer of dev.bgpPeers) {
            if (!peer.up) continue;
            for (const [name, x] of tables.get(peer.id)) {
              const path = [peer.as, ...x.path];
              const old = table.get(name);
              if (path.includes(dev.bgp.as)) continue;
              if (!old || compareKeys([path.length, parseIp(peer.ip)], [old.path.length, parseIp(old.via || ANY_IP)]) < 0) table.set(name, { dest: x.dest, mask: x.mask, via: peer.ip, key: peer.key, path });
            }
          }
          next.set(dev.id, table);
        }
        tables = next;
      }
      for (const dev of speakers) {
        dev.bgpTable = [...tables.get(dev.id).values()].sort((a, b) => parseIp(a.dest) - parseIp(b.dest));
        const mine = new Set(this.ifaces(dev).filter((x) => x.ip && x.link).map((x) => networkOf(x.ip, x.mask) + '/' + x.mask));
        dev.learned.push(...dev.bgpTable.filter((x) => x.path.length && !mine.has(x.dest + '/' + x.mask)).map((x) => ({ kind: 'bgp', ...x, metric: x.path.length })));
      }
    }

    /* ---------- Gateway สำรอง (หลักการของ HSRP และ VRRP) ---------- */
    /**
     * เลือกตัวหลักของแต่ละกลุ่ม: Priority สูงสุด เท่ากันให้ IP สูงกว่าชนะ
     * ตัวหลักเดิมอยู่ต่อจนกว่าจะล่ม ยกเว้นตัวที่ดีกว่าเปิด Preempt ไว้
     */
    computeStandby() {
      const before = this.standby;
      const now = new Map();
      const keyOf = (x) => x.dev.id + '|' + x.iface.key;
      const ready = (x) => Boolean(x.iface.link && x.iface.ip && x.iface.standby && x.iface.standby.ip && x.iface.standby.ip !== x.iface.ip && sameSubnet(x.iface.ip, x.iface.standby.ip, x.iface.mask));
      const compare = (a, b) => compareKeys([b.iface.standby.priority, parseIp(b.iface.ip)], [a.iface.standby.priority, parseIp(a.iface.ip)]);
      const changed = new Set();
      for (const dev of this.devices.values()) {
        if (!isRouter(dev)) continue;
        for (const iface of this.ifaces(dev)) {
          if (!iface.standby) continue;
          const me = { dev, iface };
          const { group, ip } = iface.standby;
          if (!ready(me)) {
            now.set(keyOf(me), { role: 'down', active: '' });
            continue;
          }
          const members = [me, ...this.routersOnSegment(dev, iface).filter((x) => ready(x) && x.iface.standby.group === group && x.iface.standby.ip === ip)].sort(compare);
          const current = members.find((x) => (before.get(keyOf(x)) || {}).role === 'active');
          const winner = current ? members.find((x) => x === current || (x.iface.standby.preempt && compare(x, current) < 0)) : members[0];
          const next = members.find((x) => x !== winner);
          now.set(keyOf(me), { role: winner === me ? 'active' : next === me ? 'standby' : 'listen', active: winner.iface.ip });
        }
      }
      const isActive = (map, key) => (map.get(key) || {}).role === 'active';
      for (const key of new Set([...before.keys(), ...now.keys()])) if (isActive(before, key) !== isActive(now, key)) changed.add(key);
      this.standby = now;
      // ตัวหลักเปลี่ยน: Switch ต้องเรียนรู้ MAC ร่วมใหม่ (อุปกรณ์จริงทำด้วย Gratuitous ARP)
      if (changed.size) for (const dev of this.devices.values()) for (const key of [...dev.macTable.keys()]) if (key.includes('|00:00:5e:00:01:')) dev.macTable.delete(key);
    }

    /* ---------- Wi-Fi: จับคู่ Laptop กับ Access Point ที่ใกล้ที่สุดซึ่ง SSID และรหัสผ่านตรงกัน ---------- */
    apsInRange(dev) {
      return [...this.devices.values()]
        .filter((d) => d.type === 'ap' && !d.dark)
        .map((ap) => ({ ap, distance: Math.hypot(ap.x - dev.x, ap.y - dev.y) }))
        .filter((x) => x.distance <= wifiRange(x.ap))
        .sort((a, b) => a.distance - b.distance);
    }

    updateWireless() {
      let changed = false;
      for (const dev of this.devices.values()) {
        if (dev.type !== 'laptop') continue;
        const id = 'wifi_' + dev.id;
        const current = this.links.get(id);
        const match = this.apsInRange(dev)
          .map((x) => x.ap)
          .filter((ap) => ap.ssid && ap.ssid === dev.wifi.ssid && ap.password === dev.wifi.password);
        const target = match.find((ap) => (current && current.b.dev === ap.id) || ap.ports.some((p) => p.wireless && !p.link));
        if (current && target && current.b.dev === target.id) continue;
        if (current) {
          this.removeLink(id, true);
          changed = true;
        }
        if (!target) continue;
        changed = true;
        const port = target.ports.findIndex((p) => p.wireless && !p.link);
        dev.ports[0].link = id;
        target.ports[port].link = id;
        this.links.set(id, { id, wireless: true, a: { dev: dev.id, port: 0 }, b: { dev: target.id, port } });
      }
      // เครื่องย้ายจุดเชื่อมต่อแล้ว ให้ Switch และ Access Point เรียนรู้ MAC ใหม่
      if (changed) for (const dev of this.devices.values()) dev.macTable.clear();
    }

    /** คำอธิบายสถานะ Wi-Fi ของ Laptop */
    wifiStatus(dev) {
      const link = this.links.get(dev.ports[0].link);
      if (link) return { ok: true, text: `เชื่อมต่อกับ ${this.devices.get(link.b.dev).name} แล้ว` };
      if (!dev.wifi.ssid) return { ok: false, text: 'ยังไม่ได้เลือกเครือข่าย Wi-Fi' };
      const near = this.apsInRange(dev).filter((x) => x.ap.ssid === dev.wifi.ssid);
      if (!near.length) return { ok: false, text: `ไม่พบสัญญาณ “${dev.wifi.ssid}” ในระยะ` };
      if (!near.some((x) => x.ap.password === dev.wifi.password)) return { ok: false, text: 'รหัสผ่าน Wi-Fi ไม่ถูกต้อง' };
      return { ok: false, text: 'Access Point มีเครื่องเชื่อมต่อเต็มแล้ว' };
    }

    /** ปลายอีกด้านของสายที่ต่อกับ dev:port */
    peer(devId, portIdx) {
      const dev = this.devices.get(devId);
      if (!dev || !dev.ports[portIdx]) return null;
      const link = this.links.get(dev.ports[portIdx].link);
      if (!link) return null;
      const other = link.a.dev === devId && link.a.port === portIdx ? link.b : link.a;
      const otherDev = this.devices.get(other.dev);
      if (!otherDev) return null;
      return { dev: otherDev, port: other.port, link };
    }

    clearTables() {
      for (const dev of this.devices.values()) {
        dev.arp.clear();
        dev.macTable.clear();
        if (dev.nat) dev.nat.clear();
        if (dev.flows) dev.flows.clear();
        if (dev.type === 'switch') {
          for (const port of dev.ports) {
            this.resetGuard(port);
            port.fakes = { dhcp: 0, arp: 0, ra: 0, last: '' };
            port.errors = { crc: 0, late: 0 };
            port.stormSeen = { from: 0, count: 0, dropped: 0 };
          }
        }
      }
      this.refresh(); // พอร์ตที่ Port Security ปิดไว้กลับมาเปิด
      this.emit('tables', {});
    }

    clear() {
      this.devices.clear();
      this.links.clear();
      this.standby.clear();
      this.emit('change', { what: 'clear' });
    }

    toJSON() {
      return {
        app: 'NetLab',
        format: 1,
        savedAt: new Date().toISOString(),
        devices: [...this.devices.values()].map(exportDevice),
        links: [...this.links.values()].filter((l) => !l.wireless).map((l) => ({ id: l.id, a: { ...l.a }, b: { ...l.b }, ...(l.loss ? { loss: l.loss } : {}), ...NL.L2.cableSettings(l) })),
        ...(this.tests.length ? { tests: JSON.parse(JSON.stringify(this.tests)) } : {}),
      };
    }

    load(json) {
      if (!json || !Array.isArray(json.devices)) throw new Error('ไฟล์แล็บไม่ถูกต้อง');
      this.devices.clear();
      this.links.clear();
      this.standby.clear();
      this.tests = NL.Suite.clean(json.tests);
      this.loading = true; // เปิดแล็บไม่ใช่เหตุการณ์ จึงไม่จดบันทึกว่าพอร์ตขึ้น
      for (const d of json.devices) {
        if (!DEVICE_TYPES[d.type]) continue;
        const dev = this.addDeviceSilent(d);
        this.devices.set(dev.id, dev);
      }
      for (const l of json.links || []) {
        try {
          this.addLinkSilent(l);
        } catch (err) {
          console.warn('ข้ามสายที่เสียหาย', l, err);
        }
      }
      this.standby.clear(); // เปิดแล็บ = ทุกเครื่องเริ่มพร้อมกัน ตัวหลักจึงเลือกจาก Priority ไม่ใช่ลำดับที่สายถูกต่อ
      this.refresh();
      this.loading = false;
      this.emit('change', { what: 'load' });
    }

    /** อัปเดตอุปกรณ์เดิมให้ตรงกับข้อมูลที่ได้รับ โดยไม่ทิ้งสายและงานที่ค้างอยู่ */
    patchDevice(dev, d) {
      const { offers, offers6, flows, nat, services } = dev;
      const fresh = new Network().addDeviceSilent({ ...d, id: dev.id });
      for (const key of ['name', 'x', 'y', 'ip', 'mask', 'gateway', 'routes']) dev[key] = fresh[key];
      fresh.ports.forEach((port, i) => {
        for (const key of ['mac', 'ip', 'mask']) if (port[key] !== undefined) dev.ports[i][key] = port[key];
      });
      applySettings(dev, d);
      if (offers) Object.assign(dev, { offers, offers6 });
      if (flows) Object.assign(dev, { flows, nat });
      if (services) {
        // หน้าต่างตั้งค่าที่เปิดอยู่ยังถือวัตถุเดิม จึงแก้ค่าข้างในแทนการเปลี่ยนวัตถุ
        for (const key of Object.keys(services)) Object.assign(services[key], dev.services[key]);
        dev.services = services;
      }
    }

    /** เปลี่ยนค่าทั้งเครื่องเป็นขั้นเดียว (วาง Config หรือรีบูต) ตารางที่จำไว้จึงเริ่มใหม่ด้วย */
    configureDevice(id, json) {
      const dev = this.devices.get(id);
      if (!dev) return;
      this.patchDevice(dev, json);
      for (const d of this.devices.values()) {
        d.arp.clear();
        d.macTable.clear();
      }
      if (dev.flows) {
        dev.flows.clear();
        dev.nat.clear();
      }
      for (const port of dev.ports) if (port.guard) this.resetGuard(port);
      this.emit('change', { what: 'device-update', id });
    }

    /**
     * ปรับเครือข่ายให้ตรงกับสถานะของห้อง  state = {devices: Map(id -> ข้อมูล), links: Map(id -> ข้อมูล)}
     * แก้เฉพาะสิ่งที่ต่างกัน การจำลองที่กำลังวิ่งจึงเดินต่อได้  คืน id ของอุปกรณ์และสายที่ถูกเอาออก
     * what = 'remote' (คนอื่นในห้องแก้) หรือ 'history' (ผู้ใช้กดย้อนกลับหรือทำซ้ำ)
     */
    syncTo(state, what = 'remote') {
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const ends = (l) => [l.a.dev, l.a.port, l.b.dev, l.b.port];
      const removed = { devices: [], links: [] };
      let readdress = false;
      for (const link of [...this.links.values()]) {
        const wanted = state.links.get(link.id);
        if (link.wireless || (wanted && same(ends(wanted), ends(link)))) continue;
        this.removeLink(link.id, true);
        removed.links.push(link.id);
      }
      for (const dev of [...this.devices.values()]) {
        const wanted = state.devices.get(dev.id);
        if (wanted && wanted.type === dev.type && (wanted.model || '') === dev.model) continue;
        for (const port of dev.ports) if (port.link) this.removeLink(port.link, true);
        this.devices.delete(dev.id);
        removed.devices.push(dev.id);
        readdress = true;
      }
      for (const [id, d] of state.devices) {
        const dev = this.devices.get(id);
        if (!dev) {
          if (DEVICE_TYPES[d.type]) this.addDeviceSilent({ ...d, id });
          continue;
        }
        const now = exportDevice(dev);
        if (same(now, d)) continue;
        if (!same([now.ip, now.mask, now.ports], [d.ip, d.mask, d.ports])) readdress = true;
        this.patchDevice(dev, d);
      }
      for (const [id, l] of state.links) {
        const current = this.links.get(id);
        if (current) {
          current.loss = LOSS_LEVELS.includes(l.loss) ? l.loss : 0;
          NL.L2.setCable(current, l);
          continue;
        }
        try {
          this.addLinkSilent({ ...l, id });
        } catch (err) {
          console.warn('ข้ามสายที่ต่อไม่ได้', l, err);
        }
      }
      for (const dev of this.devices.values()) {
        if (readdress) dev.arp.clear();
        if (removed.links.length || removed.devices.length) dev.macTable.clear();
      }
      this.emit('change', { what });
      return removed;
    }

    addDeviceSilent(d) {
      const saved = this.listeners;
      this.listeners = new Set();
      try {
        return this.addDevice(d.type, Number(d.x) || 0, Number(d.y) || 0, d);
      } finally {
        this.listeners = saved;
      }
    }

    addLinkSilent(l) {
      const saved = this.listeners;
      this.listeners = new Set();
      try {
        return this.addLink(l.a.dev, l.b.dev, l.a.port, l.b.port, l.id, l.loss, l);
      } finally {
        this.listeners = saved;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Frame                                                               */
  /* ------------------------------------------------------------------ */
  let frameSeq = 0;

  function cloneFrame(frame) {
    const copy = JSON.parse(JSON.stringify(frame));
    copy.uid = ++frameSeq;
    return copy;
  }

  function describeFrame(f) {
    return describePacket(f) + (f.tcp && f.tcp.retry ? ` (ส่งซ้ำครั้งที่ ${f.tcp.retry})` : '');
  }

  function describePacket(f) {
    if (f.kind === 'ARP') {
      if (isGratuitous(f.arp)) return `ARP ประกาศ: ${f.arp.senderIp} อยู่ที่ ${f.arp.senderMac}`;
      if (f.arp.op === 'request') return `ARP ถาม: ใครมี ${f.arp.targetIp}? บอก ${f.arp.senderIp}`;
      return `ARP ตอบ: ${f.arp.senderIp} อยู่ที่ ${f.arp.senderMac}`;
    }
    if (f.kind === 'ICMP') {
      return `ICMP ${ICMP_NAMES[f.icmp.type]} ${f.ip.src} → ${f.ip.dst} (seq ${f.icmp.seq})`;
    }
    if (f.kind === 'DHCP') {
      const d = f.dhcp;
      const detail = { offer: `เสนอ ${d.yiaddr}`, ack: `ยืนยัน ${d.yiaddr}`, request: `ขอใช้ ${d.requested}`, release: `คืน ${d.requested}` }[d.op];
      return `DHCP ${d.op.toUpperCase()}${detail ? ' ' + detail : ''}`;
    }
    if (f.kind === 'DNS') {
      if (f.dns.type) return NL.Apps.describeDns(f.dns);
      return f.dns.op === 'query' ? `DNS ถาม: ${f.dns.name} คือ IP อะไร` : `DNS ตอบ: ${f.dns.name} = ${f.dns.ip || 'ไม่พบชื่อนี้'}`;
    }
    if (f.kind === 'HTTP') {
      return f.http.op === 'request' ? `HTTP ขอหน้าเว็บจาก ${f.ip.dst} พอร์ต ${f.tcp.server}` : `HTTP ตอบ 200 OK จาก ${f.ip.src}`;
    }
    if (f.kind === 'NDP' || f.kind === 'ICMPV6' || f.kind === 'DHCPV6') return NL.V6.describe(f);
    if (f.kind === 'ESP') return `ESP ข้อมูลเข้ารหัสในอุโมงค์ VPN ${f.ip.src} → ${f.ip.dst}`;
    if (f.kind === 'TLS') {
      if (f.tls.op === 'client-hello') return `TLS Client Hello ขอคุยกับ ${f.tls.name}`;
      if (f.tls.op === 'server-hello') return `TLS Server Hello ใบรับรองของ ${f.tls.cert || '(ไม่มีชื่อ)'}`;
      return `TLS ข้อมูลเข้ารหัส ${f.tcp.len} ไบต์ จาก ${f.ip.src}`;
    }
    if (f.kind === 'TCP') {
      const [from, to] = tcpPorts(f);
      return `TCP ${f.tcp.flags} ${f.ip.src}:${from} → ${f.ip.dst}:${to}`;
    }
    if (f.kind === 'RIP') return `RIP ${f.ip.src} ประกาศเส้นทาง ${f.routing.routes.length} วง`;
    if (f.kind === 'OSPF') {
      const area = f.routing.area ? ` Area ${f.routing.area}` : '';
      const name = isV6(f) ? 'OSPFv3' : 'OSPF';
      if (f.routing.op === 'hello') return `${name} Hello${area} จาก ${f.ip.src}`;
      return `${name} ${f.routing.op === 'summary' ? 'Summary LSA' : 'LSA'}${area} ของ ${f.routing.origin} (${f.routing.routes.length} วง)`;
    }
    if (f.kind === 'CDP' || f.kind === 'LLDP') return NL.L2.describe(f);
    if (NL.Mgmt.KINDS[f.kind]) return NL.Mgmt.describe(f);
    if (NL.Apps.KINDS[f.kind]) return NL.Apps.describe(f);
    if (f.kind === 'BGP') return `BGP Update จาก AS ${f.routing.as} (${f.routing.routes.length} วง)`;
    return f.kind;
  }

  /** พอร์ต [ต้นทาง, ปลายทาง] ของแพ็กเก็ต TCP ตามทิศที่กำลังวิ่ง */
  function tcpPorts(f) {
    return f.tcp.dir === 'out' ? [f.tcp.client, f.tcp.server] : [f.tcp.server, f.tcp.client];
  }

  /** รหัสที่ใช้จับคู่คำถามกับคำตอบ (NAT ใช้แทนหมายเลข ID/Port ของจริง) */
  function flowId(f) {
    if (f.icmp) return f.icmp.pingId;
    if (f.kind === 'DNS') return f.dns.id;
    if (f.mg) return f.mg.id;
    if (f.tcp) return f.tcp.id;
    return null;
  }

  /** รหัสการสนทนาที่ ACL ใช้จำ (รวม DHCP ซึ่งไม่ผ่าน NAT) */
  function conversationId(f) {
    if (f.kind === 'DHCPV6') return f.dhcp6.xid;
    if (f.kind === 'ESP') return 'esp ' + [f.ip.src, f.ip.dst].sort().join(' '); // ทั้งสองทิศเป็นอุโมงค์เดียวกัน
    return f.kind === 'DHCP' ? f.dhcp.xid : flowId(f);
  }

  /** เป็นคำตอบของการสนทนาที่มีคนเริ่มไว้ก่อนหรือไม่ */
  function isReply(f) {
    if (f.icmp) return f.icmp.type !== 'echo-request';
    if (f.kind === 'DHCP') return ['offer', 'ack', 'nak'].includes(f.dhcp.op);
    if (f.kind === 'DHCPV6') return ['advertise', 'reply'].includes(f.dhcp6.op);
    if (f.tcp) return f.tcp.dir === 'in';
    if (f.mg) return f.mg.op === 'reply';
    return Boolean(f.dns && f.dns.op === 'response');
  }

  /** MAC ร่วมของกลุ่ม Gateway สำรอง ใช้ช่วงเดียวกับมาตรฐาน VRRP */
  const isGratuitous = (a) => a.op === 'request' && a.senderIp === a.targetIp;
  const standbyMac = (group) => '00:00:5e:00:01:' + group.toString(16).padStart(2, '0');

  /** ตัดส่วนหัวชั้น 2 ออก เหลือแพ็กเก็ตที่ Router แก้และส่งต่อได้ */
  function packetOf(f) {
    return JSON.parse(JSON.stringify({ kind: f.kind, ip: f.ip, icmp: f.icmp, dns: f.dns, dhcp: f.dhcp, tcp: f.tcp, tls: f.tls, http: f.http, dhcp6: f.dhcp6, esp: f.esp, mg: f.mg, ssh: f.ssh, telnet: f.telnet, app: f.app }));
  }

  /** แพ็กเก็ตนี้ใช้ที่อยู่ IPv6 หรือไม่ */
  const isV6 = (f) => Boolean(f.ip && f.ip.dst.includes(':'));

  /** เลขสุ่ม 0 ถึง 1 ที่ได้ค่าเดิมเสมอเมื่อใส่ข้อความเดิม ผลของสายที่ทิ้งข้อมูลจึงทำซ้ำได้ */
  function steadyRandom(seed) {
    let h = 2166136261;
    for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  const randomId = () => Math.random().toString(36).slice(2, 8);

  /* ------------------------------------------------------------------ */
  /* Simulator                                                           */
  /* ------------------------------------------------------------------ */
  class Simulator {
    constructor(net) {
      this.net = net;
      this.tick = 0;
      this.queue = [];      // {frame, from, fromPort, to, toPort, linkId, tick}
      this.waits = [];      // {devId, match, resolve, deadline}
      this.events = [];
      this.eventSeq = 0;
      this.mode = 'realtime';
      this.playing = false;
      this.looping = false;
      this.busy = false;
      this.generation = 0;
      this.listeners = new Set();
      this.animate = null;  // (batch, mode) => Promise  (ตั้งจาก UI)
      this.loopWarned = false;
      this.passive = new Map(); // สายข้อมูล FTP ที่ Server รอรับ: devId|พอร์ต -> {verb, name}
      this.passiveSeq = 0;
      this.posting = new Set(); // จดหมายที่กำลังส่งต่อระหว่าง Server
      this.conns = new Map(); // การเชื่อมต่อ TCP ฝั่ง Server: devId|id -> {state: 'syn' | 'open' | 'closing', next: seq ถัดไปที่ควรได้}
      this.lossCount = new Map(); // จำนวนเฟรมที่วิ่งผ่านสายที่ทิ้งข้อมูล: linkId -> จำนวน
      this.announced = 0;     // routingVersion ล่าสุดที่ประกาศไปแล้ว
      this.seenLsa = new Set();
      this.standbySeen = new Set(); // ตัวหลักของ Gateway สำรองที่ประกาศตัวไปแล้ว
    }

    on(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    emit(type, data) {
      for (const fn of this.listeners) fn(type, data);
    }

    hasWork() {
      return this.queue.length > 0 || this.waits.length > 0;
    }

    setMode(mode) {
      this.mode = mode;
      this.playing = false;
      this.emit('mode', { mode });
      if (mode === 'realtime') this.run();
      this.emit('state', {});
    }

    /* ---------- การส่ง ---------- */
    /** สายเส้นนี้ทำให้เฟรมหายหรือไม่ */
    losesFrame(link, frame) {
      const loss = Math.max(link.loss || 0, (link.state && link.state.flaw) || 0);
      if (!loss || (loss < 100 && LOSS_SAFE.includes(frame.kind))) return false;
      const count = (this.lossCount.get(link.id) || 0) + 1;
      this.lossCount.set(link.id, count);
      return steadyRandom(`${link.id}#${count}`) * 100 < loss;
    }

    /** portIdx -1 = ส่งจาก SVI ของ Switch Layer 3 เข้า VLAN ใน frame.vlan */
    transmit(dev, portIdx, frame, delay) {
      if (portIdx < 0) return this.switchOut(dev, -1, frame.vlan, frame, delay).count > 0;
      if (!this.net.isUp(dev.ports[portIdx])) return false;
      const peer = this.net.peer(dev.id, portIdx);
      if (!peer) return false;
      if (frame.hops >= MAX_HOPS || this.queue.length >= MAX_QUEUE) {
        if (!this.loopWarned) {
          this.loopWarned = true;
          this.emit('warning', {
            text: 'ตรวจพบเฟรมวนซ้ำ (Loop) — มีการต่อสายเป็นวงรอบระหว่าง Hub/Switch ลองเปิด STP ที่ Switch',
          });
        }
        return false;
      }
      const copy = cloneFrame(frame);
      if (dev.voiceVlan && portIdx === 0 && frame.src === dev.ports[0].mac) copy.vlan = dev.voiceVlan; // โทรศัพท์ติด Tag ให้เสียงของตัวเอง
      const lost = this.losesFrame(peer.link, frame);
      if (lost) this.countError(peer.link, peer.dev, peer.port);
      copy.hops = (frame.hops || 0) + 1;
      this.queue.push({
        frame: copy,
        from: dev.id,
        fromPort: portIdx,
        to: peer.dev.id,
        toPort: peer.port,
        linkId: peer.link.id,
        tick: this.tick + (delay || 1),
        lost,
      });
      this.kick();
      return true;
    }

    waitFor(dev, match, ticks) {
      return new Promise((resolve) => {
        this.waits.push({ devId: dev.id, match, resolve, deadline: this.tick + (ticks || WAIT_TICKS) });
        this.kick();
      });
    }

    kick() {
      this.emit('state', {});
      if (this.mode === 'realtime' || this.playing) this.run();
    }

    /* ---------- วงรอบการทำงาน ---------- */
    async run() {
      if (this.looping) return;
      this.looping = true;
      try {
        while (this.hasWork() && (this.mode === 'realtime' || this.playing)) {
          await this.step();
        }
      } finally {
        this.looping = false;
        if (this.mode === 'simulation' && this.playing && !this.hasWork()) {
          this.playing = false;
        }
        this.emit('state', {});
      }
    }

    play() {
      if (this.mode !== 'simulation') return;
      this.playing = true;
      this.emit('state', {});
      this.run();
    }

    pause() {
      this.playing = false;
      this.emit('state', {});
    }

    /** drop = ทำให้เฟรมที่กำลังจะวิ่งในขั้นนี้หายกลางทาง */
    async manualStep(drop) {
      if (this.mode !== 'simulation' || this.busy || this.looping) return;
      this.looping = true;
      try {
        await this.step(drop);
      } finally {
        this.looping = false;
        this.emit('state', {});
      }
      // ผู้ใช้อาจสลับโหมดหรือกดเล่นต่อเนื่องระหว่างที่ขั้นนี้ยังวิ่งอยู่
      if (this.mode === 'realtime' || this.playing) this.run();
    }

    flush() {
      return new Promise((r) => setTimeout(r, 0));
    }

    async step(drop) {
      if (this.busy) return;
      this.busy = true;
      const gen = this.generation;
      try {
        await this.flush();
        if (this.queue.length === 0) {
          if (this.waits.length === 0) return;
          // ไม่มีเฟรมวิ่งอยู่ ข้ามเวลาไปจนถึงกำหนดหมดเวลารอที่ใกล้ที่สุด
          this.tick = Math.max(this.tick, Math.min(...this.waits.map((w) => w.deadline)));
          this.expireWaits();
          await this.flush();
          return;
        }
        const t = Math.min(...this.queue.map((q) => q.tick));
        this.tick = Math.max(this.tick, t);
        const batch = this.queue.filter((q) => q.tick === t);
        this.queue = this.queue.filter((q) => q.tick !== t);
        if (drop) for (const item of batch) item.lost = true;

        // ส่งให้ UI วาดเฟรมวิ่งตามสาย
        if (this.animate) await this.animate(batch, this.mode);
        if (gen !== this.generation) return;

        for (const item of batch) this.deliver(item);
        this.expireWaits();
        await this.flush();
      } finally {
        this.busy = false;
        this.emit('state', {});
      }
    }

    expireWaits() {
      const now = this.tick;
      const expired = this.waits.filter((w) => w.deadline <= now);
      if (!expired.length) return;
      this.waits = this.waits.filter((w) => w.deadline > now);
      for (const w of expired) w.resolve(null);
    }

    /* ---------- การรับเฟรมที่อุปกรณ์ ---------- */
    deliver(item) {
      const dev = this.net.devices.get(item.to);
      const fromDev = this.net.devices.get(item.from);
      if (!dev || !this.net.links.has(item.linkId)) return;
      let result;
      if (!this.net.isUp(dev.ports[item.toPort])) result = { action: 'drop', note: `พอร์ต ${dev.ports[item.toPort].name} ปิดไปแล้วระหว่างที่เฟรมกำลังมา จึงไม่ได้รับ` };
      else if (item.lost) result = { action: 'lost', note: `เฟรมหายระหว่างทาง ไปไม่ถึง ${dev.name} ผู้ส่งไม่รู้ตัวจนกว่าจะรอคำตอบจนหมดเวลา${item.frame.tcp ? ' ซึ่ง TCP จะส่งซ้ำให้เอง' : ''}` };
      else if ((item.frame.kind === 'CDP' || item.frame.kind === 'LLDP') && dev.type !== 'hub') result = this.nearbyReceive(dev, item.toPort, item.frame);
      else if (NL.isPhone(dev)) result = this.phoneReceive(dev, item.toPort, item.frame);
      else if (isHost(dev)) result = this.hostReceive(dev, item.toPort, item.frame);
      else if (dev.type === 'hub') result = this.hubReceive(dev, item.toPort, item.frame);
      else if (dev.type === 'ap') result = this.apReceive(dev, item.toPort, item.frame);
      else if (dev.type === 'router') result = this.routerReceive(dev, item.toPort, item.frame);
      else result = this.switchReceive(dev, item.toPort, item.frame);

      const ev = {
        n: ++this.eventSeq,
        tick: this.tick,
        from: fromDev ? fromDev.name : '?',
        fromId: item.from,
        to: dev.name,
        toId: dev.id,
        kind: item.frame.kind,
        info: describeFrame(item.frame),
        action: result.action,
        note: result.note,
        frame: item.frame,
        inPort: dev.ports[item.toPort] ? dev.ports[item.toPort].name : '',
      };
      this.events.push(ev);
      if (this.events.length > 2000) this.events.splice(0, this.events.length - 2000);
      this.emit('event', ev);
      this.emit('result', { devId: dev.id, action: result.action, kind: item.frame.kind });
    }

    resolveWaits(dev, frame) {
      const hits = this.waits.filter((w) => w.devId === dev.id && w.match(frame));
      if (!hits.length) return;
      this.waits = this.waits.filter((w) => !hits.includes(w));
      for (const w of hits) w.resolve(frame);
    }

    hubReceive(dev, inPort, frame) {
      let count = 0;
      dev.ports.forEach((p, idx) => {
        if (idx !== inPort && p.link && this.transmit(dev, idx, frame)) count++;
      });
      return {
        action: count ? 'flood' : 'drop',
        note: count
          ? `Hub ไม่รู้จัก MAC จึงทำสำเนาส่งออกทุกพอร์ต (${count} พอร์ต) ยกเว้นพอร์ตที่รับเข้ามา`
          : 'ไม่มีพอร์ตอื่นที่ต่อสายอยู่ เฟรมจึงหายไป',
      };
    }

    switchReceive(dev, inPort, frame) {
      const port = dev.ports[inPort];
      if (port.stp === 'blocked') {
        return { action: 'drop', note: `พอร์ต ${port.name} ถูก STP ปิดไว้เพื่อกันวงรอบ จึงไม่รับเฟรม${port.stpIssue ? ` (${port.stpIssue})` : ''}` };
      }
      const from = port.bundle ? port.bundle.ports[0] : inPort; // สายใน EtherChannel นับเป็นพอร์ตเดียว
      if (port.mode === 'access' && frame.vlan && frame.vlan !== port.vlan && frame.vlan !== port.voice) {
        return { action: 'drop', note: `เฟรมติด Tag VLAN ${frame.vlan} แต่พอร์ต ${port.name} เป็น Access VLAN ${port.vlan} จึงทิ้ง` };
      }
      const vlan = vlanIn(port, frame.vlan || 0);
      if (!vlan) return { action: 'drop', note: `Trunk ${port.name} ไม่ได้อนุญาต VLAN ${frame.vlan || port.native} (อนุญาตเฉพาะ ${port.allowed}) จึงทิ้ง` };
      if (this.net.stpBlocks(port, vlan)) return { action: 'drop', note: `พอร์ต ${port.name} ถูก STP ปิดไว้ใน VLAN ${vlan} เพื่อกันวงรอบ จึงไม่รับเฟรม` };
      const storm = this.stormCheck(dev, port, frame);
      if (storm) return { action: 'drop', note: storm };
      const refused = this.guardPort(dev, port, frame.src);
      if (refused) return { action: 'drop', note: refused };
      const usesVlan = vlan !== 1 || dev.ports.some((p) => p.mode === 'trunk' || p.vlan !== 1 || p.voice);
      const place = usesVlan ? ` ใน VLAN ${vlan}` : '';
      const notes = [];
      const srcKey = vlan + '|' + frame.src;
      const known = dev.macTable.get(srcKey);
      if (!known || known.port !== from) {
        dev.macTable.set(srcKey, { vlan, mac: frame.src, port: from });
        notes.push(`เรียนรู้: ${frame.src} อยู่ที่${port.bundle ? ` EtherChannel ${port.group}` : `พอร์ต ${port.name}`}${place}`);
        this.emit('tables', { devId: dev.id });
      }
      const fake = this.inspectFrame(dev, port, vlan, frame);
      if (fake) return { action: 'drop', note: [...notes, fake].join(' • ') };
      const svi = hasStack(dev) ? this.net.ifaces(dev).find((x) => x.vlan === vlan) : null;
      if (svi && (frame.dst === svi.mac || frame.dst === svi.vmac)) {
        const routed = this.routerReceive(dev, -1, frame, svi);
        return { action: routed.action, note: [...notes, `ส่งถึง ${svi.name} ของ Switch นี้${dev.layer3 ? ' จึงทำงานแบบ Layer 3' : ''}`, routed.note].join(' • ') };
      }
      const entry = isMulticast(frame.dst) ? null : dev.macTable.get(vlan + '|' + frame.dst);
      if (entry && entry.port === from) {
        notes.push('ปลายทางอยู่พอร์ตเดียวกับที่รับเข้ามา จึงทิ้งเฟรม (Filter)');
        return { action: 'drop', note: notes.join(' • ') };
      }
      const { count, via } = this.switchOut(dev, from, vlan, frame);
      if (!entry) {
        notes.push(
          isMulticast(frame.dst)
            ? `เป็น ${frame.dst === BROADCAST ? 'Broadcast' : 'Multicast'} จึงส่งออกทุกพอร์ต${place} (${count} พอร์ต)`
            : `ยังไม่รู้จัก ${frame.dst} จึงส่งออกทุกพอร์ต${place} (Flood ${count} พอร์ต)`
        );
        if (svi && this.sviWants(dev, svi, frame)) {
          const own = this.routerReceive(dev, -1, frame, svi);
          return { action: own.action === 'drop' && count ? 'flood' : own.action, note: [...notes, `${svi.name}: ${own.note}`].join(' • ') };
        }
        return { action: count ? 'flood' : 'drop', note: notes.join(' • ') };
      }
      const target = dev.ports[entry.port];
      notes.push(
        count
          ? target.bundle
            ? `รู้จัก ${frame.dst} อยู่ที่ EtherChannel ${target.group}${place} จึงเลือกส่งสาย ${via} จากคู่ MAC ต้นทางและปลายทาง (Forward)`
            : `รู้จัก ${frame.dst} อยู่พอร์ต ${target.name}${place} จึงส่งตรงไปพอร์ตเดียว (Forward)`
          : `พอร์ต ${target.name} ใช้ส่งไม่ได้แล้ว ทิ้งเฟรม`
      );
      return { action: count ? 'forward' : 'drop', note: notes.join(' • ') };
    }

    /**
     * ส่งเฟรมออกจาก Switch ใน VLAN ที่กำหนด  except = พอร์ตที่รับเข้ามา (-1 = มาจากตัว Switch เอง)
     * คืน {count: จำนวนพอร์ตที่ส่ง, via: ชื่อพอร์ตสุดท้ายที่ใช้}
     */
    switchOut(dev, except, vlan, frame, delay) {
      const entry = isMulticast(frame.dst) ? null : dev.macTable.get(vlan + '|' + frame.dst);
      let count = 0;
      let via = '';
      dev.ports.forEach((port, index) => {
        const main = port.bundle ? port.bundle.ports[0] : index;
        if (main !== index || index === except || (entry && entry.port !== index) || !this.net.carries(port, vlan)) return;
        const out = port.bundle ? port.bundle.ports[this.channelPick(frame, port.bundle.ports.length)] : index;
        if (!this.transmit(dev, out, { ...frame, vlan: vlanOut(port, vlan) || undefined }, delay)) return;
        count++;
        via = dev.ports[out].name;
      });
      return { count, via };
    }

    /** EtherChannel เลือกสายจากคู่ MAC การสนทนาเดียวกันจึงใช้สายเดิมเสมอและเฟรมไม่สลับลำดับ */
    channelPick(frame, size) {
      const last = (mac) => parseInt(mac.slice(-2), 16);
      return (last(frame.src) ^ last(frame.dst)) % size;
    }

    /** SVI ต้องรับเฟรมที่กระจายทั้ง VLAN นี้ด้วยหรือไม่ */
    sviWants(dev, svi, frame) {
      if (frame.kind === 'ARP') return frame.arp.targetIp === svi.ip || frame.arp.targetIp === svi.vip;
      if (frame.kind === 'DHCP') return Boolean(dev.layer3 && svi.helper && !frame.dhcp.giaddr && ['discover', 'request'].includes(frame.dhcp.op));
      return Boolean(frame.routing && dev.layer3 && !isV6(frame) && dev.routing === frame.kind.toLowerCase());
    }

    /** DHCP Snooping และ ARP Inspection: คืนเหตุผลที่ทิ้งเฟรม หรือ '' ถ้าผ่าน */
    inspectFrame(dev, port, vlan, frame) {
      const refuse = (kind, why) => {
        port.fakes[kind]++;
        port.fakes.last = why;
        this.emit('tables', { devId: dev.id });
        return why;
      };
      if (frame.kind === 'DHCP' && coversVlan(dev.snooping, vlan)) {
        const q = frame.dhcp;
        if (['offer', 'ack', 'nak'].includes(q.op) && !port.dhcpTrust) return refuse('dhcp', `DHCP Snooping: ${port.name} ไม่ใช่พอร์ตที่เชื่อถือ แต่มีคำตอบจาก DHCP Server ${q.serverId} จึงทิ้ง`);
        if (q.op === 'ack' && frame.dst === q.chaddr) this.bindHost(dev, vlan, q.chaddr, q.yiaddr);
        if (q.op === 'release' && frame.src === q.chaddr) this.bindHost(dev, vlan, q.chaddr, '');
      }
      if (frame.kind === 'NDP' && frame.ndp.op === 'ra' && port.raGuard) return refuse('ra', `RA Guard: ${port.name} ต่อกับเครื่องทั่วไป แต่มีประกาศของ Router (${frame.ndp.network}/${frame.ndp.prefix}) จึงทิ้ง`);
      if (frame.kind === 'ARP' && coversVlan(dev.inspection, vlan) && !port.arpTrust) {
        const { senderIp, senderMac } = frame.arp;
        const known = senderMac === frame.src && [...dev.bindings, ...dev.arpAllow].some((x) => x.vlan === vlan && x.mac === senderMac && x.ip === senderIp);
        if (!known) return refuse('arp', `ARP Inspection: ไม่มีหลักฐานว่า ${senderMac} เป็นเจ้าของ ${senderIp} จึงทิ้ง`);
      }
      return '';
    }

    /** จดว่า MAC นี้ได้ IP อะไรจาก DHCP  ip '' = คืน IP แล้ว */
    bindHost(dev, vlan, mac, ip) {
      const same = (x) => x.vlan === vlan && x.mac === mac;
      if (ip ? dev.bindings.some((x) => same(x) && x.ip === ip) : !dev.bindings.some(same)) return;
      const at = dev.macTable.get(vlan + '|' + mac);
      dev.bindings = dev.bindings.filter((x) => !same(x) && x.ip !== ip);
      if (ip) dev.bindings.push({ mac, vlan, ip, ...(at ? { port: at.port } : {}) });
      dev.bindings = dev.bindings.slice(-200);
      this.net.emit('change', { what: 'lease', id: dev.id });
    }

    /**
     * ส่ง ARP ปลอมไปหลอกเครื่องในวงเดียวกัน (ใช้สาธิตว่าทำไมต้องมี ARP Inspection)
     * คืน {ok, text}
     */
    async spoofArp(dev, victimIp, fakeIp) {
      const gen = this.generation;
      const no = (why) => ({ ok: false, text: why });
      if (!dev.ip || !this.net.isUp(dev.ports[0])) return no('เครื่องนี้ยังไม่มี IP หรือยังไม่ได้ต่อสาย');
      if ([victimIp, fakeIp].some((ip) => !sameSubnet(ip, dev.ip, dev.mask) || ip === dev.ip) || victimIp === fakeIp) return no('ทั้งสอง IP ต้องอยู่วงเดียวกับเครื่องนี้ และไม่ซ้ำกัน');
      const { mac } = dev.ports[0];
      const target = await this.resolveArp(dev, victimIp, 0);
      if (gen !== this.generation) return no('ยกเลิก (รีเซ็ตการจำลอง)');
      if (!target) return no(`หา ${victimIp} ในวงนี้ไม่พบ`);
      this.transmit(dev, 0, { kind: 'ARP', src: mac, dst: target, hops: 0, arp: { op: 'reply', senderIp: fakeIp, senderMac: mac, targetIp: victimIp, targetMac: target } });
      await this.waitFor(dev, () => false, WAIT_TICKS);
      const fooled = [...this.net.devices.values()].some((d) => d.arp.get(fakeIp) === mac && this.net.ownIps(d).includes(victimIp));
      return fooled ? { ok: true, text: `${victimIp} เชื่อแล้วว่า ${fakeIp} อยู่ที่ ${mac} ข้อมูลที่ส่งไปหา ${fakeIp} จึงมาที่เครื่องนี้แทน` } : no(`${victimIp} ไม่ได้รับ ARP ปลอม มีอุปกรณ์ระหว่างทางทิ้งไป`);
    }

    /** Port Security: คืนเหตุผลที่ทิ้งเฟรม หรือ '' ถ้าผ่าน */
    guardPort(dev, port, mac) {
      const { secure, guard } = port;
      if (!secure.on || port.mode !== 'access' || port.bundle || secure.macs.includes(mac) || guard.macs.has(mac)) return '';
      if (secure.macs.length + guard.macs.size < secure.max) {
        if (secure.sticky) {
          secure.macs.push(mac);
          this.net.emit('change', { what: 'port-state', id: dev.id });
        } else guard.macs.add(mac);
        this.emit('tables', { devId: dev.id });
        return '';
      }
      const why = `Port Security: ${mac} ไม่อยู่ในรายการของ ${port.name} (อนุญาต ${secure.max} เครื่อง)`;
      guard.last = mac;
      if (secure.action === 'protect') return `${why} จึงทิ้งเงียบ ๆ`;
      guard.count++;
      if (secure.action === 'restrict') {
        this.emit('tables', { devId: dev.id });
        return `${why} จึงทิ้งและนับไว้ ${guard.count} ครั้ง`;
      }
      this.net.tripPort(dev, port, 'security');
      this.net.emit('change', { what: 'port-state', id: dev.id });
      return `${why} จึงปิดพอร์ตนี้ ต้องเปิดใหม่ด้วยตัวเอง`;
    }

    /** Access Point: สะพานเชื่อม Wi-Fi กับสาย LAN */
    apReceive(dev, inPort, frame) {
      dev.macTable.set(frame.src, { vlan: 1, mac: frame.src, port: inPort });
      const entry = frame.dst === BROADCAST ? null : dev.macTable.get(frame.dst);
      if (entry && entry.port === inPort) return { action: 'drop', note: 'ปลายทางอยู่ฝั่งเดียวกับที่รับเข้ามา จึงทิ้งเฟรม' };
      if (entry && dev.ports[entry.port].link && this.transmit(dev, entry.port, frame)) {
        return { action: 'forward', note: entry.port ? 'ส่งต่อทาง Wi-Fi ไปหาเครื่องปลายทาง' : 'ส่งต่อจาก Wi-Fi ออกสาย LAN' };
      }
      let count = 0;
      dev.ports.forEach((p, index) => {
        if (index !== inPort && p.link && this.transmit(dev, index, frame)) count++;
      });
      return {
        action: count ? 'flood' : 'drop',
        note: count ? `ส่งออกทั้งสาย LAN และเครื่องที่ต่อ Wi-Fi อยู่ (${count} ทาง)` : 'ไม่มีเครื่องอื่นเชื่อมต่ออยู่',
      };
    }

    hostReceive(dev, inPort, frame) {
      const myMac = dev.ports[0].mac;
      if (frame.dst !== myMac && frame.dst !== BROADCAST && !frame.dst.startsWith('33:33')) {
        return { action: 'drop', note: `MAC ปลายทาง ${frame.dst} ไม่ใช่ของเครื่องนี้ จึงทิ้งเฟรม` };
      }
      if (frame.vlan) return { action: 'drop', note: `เฟรมติด Tag VLAN ${frame.vlan} ซึ่งเครื่องทั่วไปอ่านไม่ได้ (ต่อกับพอร์ต Trunk หรือพอร์ตที่มี Voice VLAN)` };
      if (frame.kind === 'DHCP') return this.dhcpReceive(dev, frame);
      if (isV6(frame)) return this.v6Receive(dev, inPort, frame);
      if (!dev.ip) return { action: 'drop', note: 'เครื่องนี้ยังไม่มี IP จึงไม่ตอบ' };

      if (frame.kind === 'ARP') {
        const a = frame.arp;
        if (isGratuitous(a) && a.targetIp !== dev.ip) return { action: 'accept', note: `${a.senderIp} ประกาศว่าใช้ MAC ${a.senderMac} ไม่ต้องตอบ` };
        if (a.op === 'request') {
          if (a.targetIp !== dev.ip) {
            return { action: 'drop', note: `ARP ถามหา ${a.targetIp} ซึ่งไม่ใช่ IP ของเครื่องนี้ จึงไม่ตอบ` };
          }
          dev.arp.set(a.senderIp, a.senderMac);
          this.emit('tables', { devId: dev.id });
          const reply = {
            kind: 'ARP',
            src: myMac,
            dst: a.senderMac,
            hops: 0,
            arp: { op: 'reply', senderIp: dev.ip, senderMac: myMac, targetIp: a.senderIp, targetMac: a.senderMac },
          };
          this.transmit(dev, 0, reply);
          return { action: 'accept', note: `IP ตรงกับเครื่องนี้ จดจำ ${a.senderIp} ลงตาราง ARP แล้วส่ง ARP Reply กลับ` };
        }
        if (a.targetIp === dev.ip) {
          dev.arp.set(a.senderIp, a.senderMac);
          this.emit('tables', { devId: dev.id });
          this.resolveWaits(dev, frame);
          return { action: 'accept', note: `ได้คำตอบ ARP บันทึก ${a.senderIp} = ${a.senderMac} ลงตาราง ARP` };
        }
        return { action: 'drop', note: 'ARP Reply นี้ไม่ใช่ของเครื่องนี้' };
      }

      if (frame.ip.dst !== dev.ip) {
        return { action: 'drop', note: `IP ปลายทาง ${frame.ip.dst} ไม่ใช่ของเครื่องนี้ จึงทิ้งแพ็กเก็ต` };
      }
      if (frame.kind === 'DNS') return this.dnsReceive(dev, frame);
      if (frame.mg) return this.manageReceive(dev, frame);
      if (frame.tcp) return this.tcpReceive(dev, frame);
      if (frame.kind === 'ICMP') {
        if (frame.icmp.type === 'echo-request') {
          const route = this.net.routeTo(dev, frame.ip.src);
          if (!route) {
            return {
              action: 'drop',
              note: `ได้รับ Echo Request แต่ตอบกลับไม่ได้ เพราะ ${frame.ip.src} อยู่ต่างวง และเครื่องนี้ไม่ได้ตั้ง Default Gateway`,
            };
          }
          this.sendPacket(dev, route, this.echoReply(dev.ip, frame));
          return {
            action: 'accept',
            note: route.nextHop === frame.ip.src
              ? 'ได้รับ Echo Request จึงตอบกลับด้วย Echo Reply'
              : `ได้รับ Echo Request จากต่างวง จึงส่ง Echo Reply กลับผ่าน Gateway ${route.nextHop}`,
          };
        }
        if (frame.icmp.type !== 'echo-reply') {
          this.resolveWaits(dev, frame);
          return { action: 'accept', note: `ได้รับแจ้งปัญหาจาก ${frame.ip.src}: ${ICMP_NAMES[frame.icmp.type]}` };
        }
        this.resolveWaits(dev, frame);
        return { action: 'accept', note: `ได้รับ Echo Reply จาก ${frame.ip.src} — Ping สำเร็จ` };
      }
      return { action: 'drop', note: 'ไม่รู้จักชนิดเฟรมนี้' };
    }

    /* ---------- DHCP ---------- */
    dhcpReceive(dev, frame) {
      const q = frame.dhcp;
      const fromClient = ['discover', 'request', 'release'].includes(q.op);
      if (!fromClient) {
        if (q.chaddr !== dev.ports[0].mac) return { action: 'drop', note: 'คำตอบ DHCP นี้ไม่ใช่ของเครื่องนี้' };
        this.resolveWaits(dev, frame);
        const note = {
          offer: `Server ${q.serverId} เสนอ IP ${q.yiaddr} ให้`,
          ack: `Server ${q.serverId} ยืนยันให้ใช้ IP ${q.yiaddr}`,
          nak: `Server ${q.serverId} ปฏิเสธคำขอ`,
        }[q.op];
        return { action: 'accept', note };
      }
      if (dev.type !== 'server' || !dev.services.dhcp.on) return { action: 'drop', note: 'เครื่องนี้ไม่ได้เปิดบริการ DHCP จึงไม่ตอบ' };
      if (!dev.ip) return { action: 'drop', note: 'Server ยังไม่มี IP จึงให้บริการ DHCP ไม่ได้' };
      return this.dhcpServe(dev, frame);
    }

    dhcpServe(dev, frame) {
      const q = frame.dhcp;
      const { pools, leases } = dev.services.dhcp;
      if (q.op === 'release') {
        if (leases[q.chaddr] !== q.requested) return { action: 'drop', note: 'ไม่มีรายการเช่า IP นี้' };
        delete leases[q.chaddr];
        this.net.emit('change', { what: 'lease', id: dev.id });
        return { action: 'accept', note: `รับ IP ${q.requested} คืนเข้าช่วงแจก` };
      }
      if (q.op === 'request' && q.serverId !== dev.ip) {
        dev.offers.delete(q.chaddr);
        return { action: 'drop', note: `เครื่องลูกเลือกใช้ IP จาก Server ${q.serverId} จึงยกเลิกข้อเสนอของตัวเอง` };
      }
      const near = q.giaddr || dev.ip;
      const pool = pools.find((x) => sameSubnet(x.start, near, x.mask));
      if (!pool) return { action: 'drop', note: `ไม่มีช่วงแจก IP สำหรับวงของ ${near}` };
      let op = 'offer';
      let ip;
      if (q.op === 'discover') {
        ip = this.dhcpPick(dev, pool, q.chaddr);
        if (!ip) return { action: 'drop', note: `IP ในช่วง ${pool.start} - ${pool.end} ถูกแจกหมดแล้ว` };
        dev.offers.set(q.chaddr, ip);
      } else {
        // มี Relay สองตัวในวงเดียวกัน (Gateway สำรอง) คำขอเดิมจะมาถึงสองครั้ง
        ip = dev.offers.get(q.chaddr) || (leases[q.chaddr] === q.requested ? q.requested : undefined);
        op = ip && ip === q.requested ? 'ack' : 'nak';
        dev.offers.delete(q.chaddr);
        if (op === 'ack') {
          leases[q.chaddr] = ip;
          this.net.emit('change', { what: 'lease', id: dev.id });
        }
      }
      const reply = {
        kind: 'DHCP',
        ip: { src: dev.ip, dst: q.giaddr || ip || '255.255.255.255', ttl: DEFAULT_TTL },
        dhcp: { op, xid: q.xid, chaddr: q.chaddr, yiaddr: ip || '', mask: pool.mask, gateway: pool.gateway, dns: pool.dns, serverId: dev.ip, giaddr: q.giaddr },
      };
      const verb = { offer: `เสนอ IP ${ip}`, ack: `บันทึกการเช่าและยืนยัน IP ${ip}`, nak: 'ปฏิเสธ เพราะ IP ที่ขอไม่ตรงกับที่เสนอ' }[op];
      if (q.giaddr) {
        const route = this.net.routeTo(dev, q.giaddr);
        if (!route) return { action: 'drop', note: `ไม่รู้เส้นทางกลับไปหา Relay ${q.giaddr} ให้ตั้ง Default Gateway ที่ Server` };
        this.sendPacket(dev, route, reply);
        return { action: 'accept', note: `${verb} ส่งกลับผ่าน Relay ${q.giaddr}` };
      }
      this.transmit(dev, 0, { ...reply, src: dev.ports[0].mac, dst: q.chaddr, hops: 0 });
      return { action: 'accept', note: verb };
    }

    /** เลือก IP ว่างจากช่วงแจก (เครื่องเดิมได้ IP เดิม) */
    dhcpPick(dev, pool, mac) {
      const start = parseIp(pool.start);
      const end = parseIp(pool.end);
      const { leases } = dev.services.dhcp;
      const { excluded, reserved } = dev.services.dhcp;
      const booked = reserved.find((x) => x.mac === mac && sameSubnet(x.ip, pool.start, pool.mask));
      const usedByOther = (ip) => Object.entries(leases).some(([owner, value]) => owner !== mac && value === ip);
      if (booked && !usedByOther(booked.ip)) return booked.ip;
      const kept = (ip) => excluded.some((x) => inRange(ip, x)) || reserved.some((x) => x.ip === ip && x.mac !== mac);
      const old = leases[mac];
      if (old && parseIp(old) >= start && parseIp(old) <= end && !kept(old)) return old;
      const taken = new Set([dev.ip, pool.gateway]);
      for (const [owner, ip] of Object.entries(leases)) if (owner !== mac) taken.add(ip);
      for (const [owner, ip] of dev.offers) if (owner !== mac) taken.add(ip);
      for (let value = start; value <= end && value - start < 65536; value++) {
        const ip = ipToStr(value);
        if (!taken.has(ip) && !kept(ip) && !validateHostIp(ip, pool.mask)) return ip;
      }
      return null;
    }

    setHostAddress(dev, values) {
      dev.arp.clear();
      if (values.ip) for (const d of this.net.devices.values()) d.arp.delete(values.ip);
      Object.assign(dev, { ip: '', mask: '255.255.255.0', gateway: '', dns: '', dhcpServer: '', ...values });
      this.net.emit('change', { what: 'lease', id: dev.id }); // ไม่ใช่สิ่งที่ผู้ใช้แก้ จึงไม่เข้าประวัติย้อนกลับ
    }

    /** ขอ IP จาก DHCP คืน 'ok' | 'failed' | 'cancelled' | 'nolink' | 'busy' */
    async dhcpRequest(dev) {
      if (dev.dhcpBusy) return 'busy';
      if (!this.net.isUp(dev.ports[0])) return 'nolink';
      const gen = this.generation;
      const mac = dev.ports[0].mac;
      const stopped = () => gen !== this.generation || this.net.devices.get(dev.id) !== dev || !dev.dhcp;
      const send = (dhcp) => this.transmit(dev, 0, {
        kind: 'DHCP',
        src: mac,
        dst: BROADCAST,
        hops: 0,
        ip: { src: ANY_IP, dst: '255.255.255.255', ttl: DEFAULT_TTL },
        dhcp: { chaddr: mac, giaddr: '', ...dhcp },
      });
      dev.dhcpBusy = true;
      dev.dhcpTried = dev.ports[0].link;
      try {
        if (dev.ip) this.setHostAddress(dev, {});
        for (let attempt = 0; attempt < 2; attempt++) {
          const xid = randomId();
          const answer = (ops) => this.waitFor(dev, (f) => f.kind === 'DHCP' && f.dhcp.xid === xid && ops.includes(f.dhcp.op), PING_TICKS);
          const offerWait = answer(['offer']);
          send({ op: 'discover', xid });
          const offer = await offerWait;
          if (stopped()) return 'cancelled';
          if (!offer) continue;
          const ackWait = answer(['ack', 'nak']);
          send({ op: 'request', xid, requested: offer.dhcp.yiaddr, serverId: offer.dhcp.serverId });
          const ack = await ackWait;
          if (stopped()) return 'cancelled';
          if (!ack || ack.dhcp.op !== 'ack') continue;
          const d = ack.dhcp;
          this.setHostAddress(dev, { ip: d.yiaddr, mask: d.mask, gateway: d.gateway, dns: d.dns, dhcpServer: d.serverId });
          return 'ok';
        }
        // ไม่มี Server ตอบ: Windows จะตั้ง IP ช่วง 169.254.x.x ให้ตัวเอง (APIPA)
        const tail = mac.split(':').slice(-2).map((x) => parseInt(x, 16));
        this.setHostAddress(dev, { ip: `169.254.${Math.min(254, Math.max(1, tail[0]))}.${Math.min(254, Math.max(1, tail[1]))}`, mask: '255.255.0.0' });
        return 'failed';
      } finally {
        dev.dhcpBusy = false;
        if (gen !== this.generation) dev.dhcpTried = null;
      }
    }

    async dhcpRelease(dev) {
      if (!dev.ip) return;
      const ip = dev.ip;
      dev.dhcpTried = dev.ports[0].link; // ผู้ใช้สั่งคืนเอง จึงไม่ต้องขอใหม่อัตโนมัติ
      const route = dev.dhcpServer && dev.ports[0].link ? this.net.routeTo(dev, dev.dhcpServer) : null;
      if (route) {
        await this.sendPacket(dev, route, {
          kind: 'DHCP',
          ip: { src: ip, dst: dev.dhcpServer, ttl: DEFAULT_TTL },
          dhcp: { op: 'release', xid: randomId(), chaddr: dev.ports[0].mac, requested: ip, serverId: dev.dhcpServer, giaddr: '' },
        });
      }
      if (this.net.devices.get(dev.id) === dev && dev.ip === ip) this.setHostAddress(dev, {});
    }

    /** เครื่องที่ตั้งรับ IP อัตโนมัติจะขอ IP เองเมื่อเพิ่งต่อสายหรือต่อ Wi-Fi */
    autoDhcp() {
      this.autoDhcp6();
      for (const dev of [...this.net.devices.values()]) {
        if (!isHost(dev) || !dev.dhcp || dev.dhcpBusy) continue;
        const link = this.net.isUp(dev.ports[0]) ? dev.ports[0].link : null;
        if (!link) dev.dhcpTried = null;
        else if (dev.dhcpTried !== link && (!dev.ip || dev.ip.startsWith('169.254.'))) this.dhcpRequest(dev);
      }
    }

    /* ---------- DNS ---------- */
    dnsReceive(dev, frame) {
      const q = frame.dns;
      if (q.op === 'response') {
        this.resolveWaits(dev, frame);
        if (q.type) return { action: 'accept', note: `ได้คำตอบแล้ว: ${NL.Apps.describeDns(q)}` };
        return { action: 'accept', note: q.ip ? `ได้คำตอบว่า ${q.name} คือ ${q.ip}` : `DNS Server ไม่รู้จักชื่อ ${q.name}` };
      }
      if (dev.type !== 'server' || !dev.services.dns.on) return { action: 'drop', note: 'เครื่องนี้ไม่ได้เปิดบริการ DNS จึงไม่ตอบ' };
      const six = isV6(frame);
      const route = six ? this.net.route6(dev, frame.ip.src) : this.net.routeTo(dev, frame.ip.src);
      if (!route) return { action: 'drop', note: `ไม่รู้เส้นทางกลับไปหา ${frame.ip.src} ให้ตั้ง Default Gateway ที่ Server` };
      const answer = ({ ip, answers, chain, failed }) => {
        const packet = {
          kind: 'DNS',
          ip: { src: frame.ip.dst, dst: frame.ip.src, ttl: DEFAULT_TTL },
          dns: { op: 'response', id: q.id, name: q.name, ip, ...(q.type ? { type: q.type, answers: answers || [] } : {}), ...(chain && chain.length ? { chain } : {}), ...(failed ? { failed } : {}) },
        };
        if (six) this.send6(dev, route, packet);
        else this.sendPacket(dev, route, packet);
      };
      const local = this.dnsLocal(dev, q);
      if (local.ask) {
        this.dnsSolve(dev, { name: q.name, type: q.type, want: q.want }, q.hops || 0).then((found) => {
          if (!found.cancelled && this.net.devices.has(dev.id)) answer(found);
        });
        return { action: 'accept', note: `โซน ${local.zone} อยู่ที่ DNS Server ${local.ask} (ระเบียน NS) จึงไปถามต่อก่อนแล้วค่อยตอบ` };
      }
      answer(local);
      if (q.type) return { action: 'accept', note: local.answers.length ? `พบระเบียน ${q.type} ${local.answers.length} รายการ จึงตอบกลับ` : `ไม่มีระเบียน ${q.type} ของ ${q.name} จึงตอบว่าไม่พบ` };
      const alias = local.chain.length ? ` (${q.name} เป็นชื่อเล่นของ ${local.chain[local.chain.length - 1]})` : '';
      return { action: 'accept', note: local.ip ? `พบ ${q.name} ในรายการ จึงตอบว่า ${local.ip}${alias}` : `ไม่มี ${q.name} ในรายการ จึงตอบว่าไม่พบ${alias}` };
    }

    /** want = '4' (A) หรือ '6' (AAAA) เมื่อผู้ถามใช้ได้แค่แบบเดียว  ไม่มีแบบนั้นก็ตอบรายการแรกที่ชื่อตรง */
    dnsLookup(server, name, want) {
      const hits = server.services.dns.records.filter((x) => x.name === name);
      const hit = (want && hits.find((x) => x.ip.includes(':') === (want === '6'))) || hits[0];
      return hit ? hit.ip : null;
    }

    /** แปลงชื่อเป็น IP คืน {ip} หรือ {error} */
    async resolveName(dev, target) {
      const name = normalName(target || '');
      if (parseIp(name) !== null) return { ip: ipToStr(parseIp(name)) };
      if (NL.V6.normal(name)) return { ip: NL.V6.normal(name) };
      if (!name) return { error: 'ไม่ได้ระบุปลายทาง' };
      if (!isHost(dev)) return { error: 'Router ไม่ได้ถาม DNS ให้ใช้ IP แทนชื่อ' };
      const { dns, server, error, cancelled } = await this.askDns(dev, { name });
      if (error) return { error, cancelled };
      if (dns.ip) return { ip: dns.ip, chain: dns.chain || [] };
      return { error: dns.failed ? `DNS Server ${server} ถามต่อแล้วไม่ได้คำตอบของ ${name}` : `ไม่พบชื่อ ${name}` };
    }

    /* ---------- TCP และเว็บ ---------- */
    /** สร้างแพ็กเก็ต TCP  flags เช่น SYN, SYN-ACK  len คือจำนวนไบต์ของข้อมูลที่แนบไป */
    tcpPacket(src, dst, tcp, data) {
      const kind = !data ? 'TCP' : data.tls ? 'TLS' : data.ssh ? 'SSH' : data.telnet ? 'TELNET' : data.app ? data.app.p : 'HTTP';
      return { kind, ip: { src, dst, ttl: DEFAULT_TTL }, tcp: { len: 0, ...tcp }, ...data };
    }

    /** บริการที่เปิดอยู่ที่พอร์ตนี้: 'http' | 'https' | '' */
    webService(dev, port) {
      const web = dev.type === 'server' ? dev.services.web : null;
      if (!web || !web.on) return '';
      if (web.https && port === HTTPS_PORT) return 'https';
      return web.port === port ? 'http' : '';
    }

    tcpReceive(dev, frame) {
      const q = frame.tcp;
      if (q.dir === 'in') {
        this.resolveWaits(dev, frame);
        const note = {
          'SYN-ACK': 'Server รับการเชื่อมต่อแล้ว ขั้นต่อไปตอบ ACK เพื่อให้ครบ 3 ขั้น (Three-way Handshake)',
          'RST-ACK': `ไม่มีบริการเปิดอยู่ที่พอร์ต ${q.server} การเชื่อมต่อจึงถูกปฏิเสธ`,
          'FIN-ACK': 'Server ยืนยันและขอปิดการเชื่อมต่อเช่นกัน',
        }[q.flags];
        if (frame.tls && frame.tls.op === 'server-hello') return { action: 'accept', note: `ได้ใบรับรองของ ${frame.tls.cert || '(ไม่มีชื่อ)'} ขั้นต่อไปตรวจว่าตรงกับชื่อเว็บที่เรียกหรือไม่` };
        if (frame.tls) return { action: 'accept', note: 'ถอดรหัสด้วยกุญแจที่ตกลงกันไว้ ได้หน้าเว็บแล้ว' };
        if (frame.ssh || frame.telnet) return { action: 'accept', note: frame.ssh ? 'ได้คำตอบที่เข้ารหัสไว้' : 'ได้คำตอบเป็นข้อความธรรมดา' };
        if (frame.app) return { action: 'accept', note: `ได้คำตอบแล้ว: ${NL.Apps.describe(frame)}` };
        return { action: 'accept', note: frame.http ? 'ได้รับหน้าเว็บแล้ว' : note };
      }
      const six = isV6(frame);
      const route = six ? this.net.route6(dev, frame.ip.src) : this.net.routeTo(dev, frame.ip.src);
      if (!route) return { action: 'drop', note: `ไม่รู้เส้นทางกลับไปหา ${frame.ip.src} ให้ตั้ง Default Gateway` };
      const key = dev.id + '|' + q.id;
      const conn = this.conns.get(key);
      const service = this.webService(dev, q.server) || this.manageService(dev, q.server) || this.appService(dev, q.server);
      const open = Boolean(service);
      // SYN และ FIN กินหมายเลขลำดับ 1 หมายเลขแม้ไม่มีข้อมูล
      const next = q.seq + q.len + (q.flags === 'SYN' || q.flags.startsWith('FIN') ? 1 : 0);
      const again = Boolean(conn && q.flags !== 'ACK' && conn.next >= next);
      const answer = (flags, note, data, len) => {
        const packet = this.tcpPacket(frame.ip.dst, frame.ip.src, {
          id: q.id, dir: 'in', flags, client: q.client, server: q.server, seq: q.ack || 0, ack: next, len: len || 0,
        }, data);
        if (six) this.send6(dev, route, packet);
        else this.sendPacket(dev, route, packet);
        return { action: 'accept', note: again ? `เคยได้รับชุดนี้แล้ว (Sequence ${q.seq}) แสดงว่าคำตอบเดิมหายระหว่างทาง จึงตอบแบบเดิมอีกครั้ง` : note };
      };
      const move = (step) => this.remember(this.conns, key, { ...conn, state: step, next: Math.max(next, conn ? conn.next : 0) });
      if (q.flags === 'SYN') {
        if (!open) return answer('RST-ACK', `ไม่มีบริการเปิดอยู่ที่พอร์ต ${q.server} จึงตอบ RST เพื่อปฏิเสธ`);
        move(conn ? conn.state : 'syn');
        return answer('SYN-ACK', `พอร์ต ${q.server} เปิดอยู่ จึงตอบ SYN-ACK และรอ ACK`);
      }
      if (q.flags === 'ACK') {
        if (!conn) return { action: 'drop', note: 'ไม่พบการเชื่อมต่อนี้แล้ว' };
        if (conn.state === 'closing') {
          this.conns.delete(key);
          return { action: 'accept', note: 'ปิดการเชื่อมต่อครบทั้งสองฝั่งแล้ว' };
        }
        move('open');
        return { action: 'accept', note: 'ครบ 3 ขั้นแล้ว การเชื่อมต่อเปิดใช้งาน (Established)' };
      }
      if (!conn || !open) {
        this.conns.delete(key);
        return answer('RST-ACK', 'ไม่มีการเชื่อมต่อนี้ จึงตอบ RST');
      }
      if (q.len && ['ssh', 'telnet', 'sftp'].includes(service)) {
        move('open');
        const live = this.conns.get(key);
        return this.manageData(dev, frame, live, again, answer);
      }
      if (q.len && ['smtp', 'pop3', 'ftp', 'ftp-data'].includes(service)) {
        move('open');
        return this.appData(dev, frame, service, this.conns.get(key), again, answer);
      }
      if (q.len) {
        if ((service === 'https') !== Boolean(frame.tls)) {
          this.conns.delete(key);
          return answer('RST-ACK', service === 'https' ? 'พอร์ตนี้รับเฉพาะ HTTPS แต่ได้รับ HTTP ธรรมดา จึงปฏิเสธ' : 'พอร์ตนี้รับเฉพาะ HTTP แต่ได้รับ TLS จึงปฏิเสธ');
        }
        move('open'); // ACK ขั้นที่ 3 อาจหายไป แต่ข้อมูลที่มาถึงก็ยืนยันแทนได้
        const { title, cert } = dev.services.web;
        if (frame.tls && frame.tls.op === 'client-hello') {
          return answer('PSH-ACK', 'ส่งใบรับรองและข้อมูลสำหรับสร้างกุญแจกลับไป', { tls: { op: 'server-hello', cert } }, 1200);
        }
        const page = { op: 'response', status: 200, title };
        if (frame.tls) return answer('PSH-ACK', 'ถอดรหัสคำขอได้ จึงเข้ารหัสหน้าเว็บส่งกลับ', { tls: { op: 'data', sealed: page } }, 90 + title.length);
        return answer('PSH-ACK', `ได้รับคำขอที่พอร์ต ${q.server} จึงส่งหน้าเว็บกลับ`, { http: page }, 60 + title.length);
      }
      move('closing');
      return answer('FIN-ACK', 'ฝั่งผู้ขอไม่มีข้อมูลจะส่งแล้ว จึงยืนยันและขอปิดเช่นกัน');
    }

    /**
     * ขอหน้าเว็บผ่าน TCP คืน {ok, ip, title, resent} หรือ {error, resent}  secure = ใช้ HTTPS  resent = จำนวนครั้งที่ต้องส่งซ้ำ
     * TLS ย่อเหลือ Client Hello, Server Hello + ใบรับรอง แล้วส่งข้อมูลเข้ารหัส  ตรวจเฉพาะชื่อในใบรับรอง ไม่มี CA
     * ฝั่งผู้ขอเป็นผู้จับเวลาและส่งซ้ำ ถ้าคำตอบหาย Server จะตอบใหม่เมื่อได้รับชุดเดิมอีกครั้ง
     */
    async httpGet(dev, target, port, secure) {
      const gen = this.generation;
      const cancelled = { error: 'ยกเลิก (รีเซ็ตการจำลอง)' };
      const found = await this.resolveName(dev, target);
      if (!found.ip) return { error: found.error };
      const ip = found.ip;
      const six = ip.includes(':');
      const refused = { error: `${ip} ปฏิเสธการเชื่อมต่อพอร์ต ${port}` };
      if (six && !dev.v6now) return { error: 'เครื่องนี้ยังไม่ได้เปิด IPv6' };
      if (!six && !dev.ip) return { error: 'เครื่องนี้ยังไม่มี IP' };
      const host = normalName(target);
      const badCert = (cert) => (cert === host ? null : { error: `ใบรับรองเป็นของ “${cert || '(ไม่มีชื่อ)'}” ไม่ใช่ “${host}” จึงไม่ส่งข้อมูลต่อ` });
      if (six ? this.net.addrs6(dev, 0).includes(ip) : ip === dev.ip) {
        if (this.webService(dev, port) !== (secure ? 'https' : 'http')) return refused;
        const { title, cert } = dev.services.web;
        return (secure && badCert(cert)) || { ok: true, ip, title, resent: 0 };
      }
      const link = await this.tcpConnect(dev, ip, port);
      if (link.error) return link;
      const len = 24 + String(target).length;
      if (secure) {
        const { error, reply, refused: no } = await link.exchange({ tls: { op: 'client-hello', name: host } }, 200);
        if (error) return { error: no ? `${ip} ไม่ได้ให้บริการ HTTPS ที่พอร์ต ${port}` : error, resent: link.resent() };
        const wrong = badCert(reply.tls && reply.tls.cert);
        if (wrong) {
          link.close();
          return wrong;
        }
      }
      const request = { op: 'request' };
      const { error, reply } = await link.exchange(secure ? { tls: { op: 'data', sealed: request } } : { http: request }, len);
      if (error) return { error, resent: link.resent() };
      const page = secure ? reply.tls && reply.tls.sealed : reply.http;
      const total = link.resent();
      link.close(); // ได้หน้าเว็บแล้ว ปิดการเชื่อมต่อต่อเบื้องหลัง
      return page ? { ok: true, ip, title: page.title, resent: total } : refused;
    }

    /**
     * เปิดการเชื่อมต่อ TCP ให้ครบ 3 ขั้น คืน {exchange(data, len, ticks), close(), resent()} หรือ {error, resent}
     * exchange ส่งข้อมูลแล้วรอคำตอบ คืน {reply} หรือ {error, refused}  ticks = เวลารอก่อนส่งซ้ำ เมื่อปลายทางต้องใช้เวลาทำงาน
     */
    async tcpConnect(dev, ip, port) {
      const gen = this.generation;
      const cancelled = { error: 'ยกเลิก (รีเซ็ตการจำลอง)' };
      const refused = { error: `${ip} ปฏิเสธการเชื่อมต่อพอร์ต ${port}`, refused: true };
      const six = ip.includes(':');
      if (!six && isHost(dev) && !dev.ip) return { error: 'เครื่องนี้ยังไม่มี IP' };
      if (!six && this.net.ownIps(dev).includes(ip)) return { error: `${ip} เป็นของเครื่องนี้เอง` };
      const linked = dev.ports.some((p) => this.net.isUp(p));
      const route = linked ? (six ? this.net.route6(dev, ip) : this.net.routeTo(dev, ip)) : null;
      if (!route) return { error: 'ไม่มีเส้นทางไปหาปลายทาง ตรวจสายและ Default Gateway' };
      const mac = six ? await this.resolveNdp(dev, route, route.nextHop, route.src) : await this.resolveArp(dev, route.nextHop, route.port, route.iface);
      if (gen !== this.generation) return cancelled;
      if (!mac) return { error: `หา ${route.nextHop} ในวงนี้ไม่พบ` };

      const base = { id: randomId(), dir: 'out', client: 49152 + Math.floor(Math.random() * 16384), server: port };
      const from = six ? route.src : route.iface ? route.iface.ip : dev.ip;
      if (route.iface && dev.flows) this.remember(dev.flows, base.id, route.iface.key); // ACL ต้องรู้ว่า Router เป็นผู้เริ่มเอง
      let resent = 0;
      const send = (tcp, data, delay) => {
        const packet = this.tcpPacket(from, ip, { ...base, ...tcp }, data);
        if (six) this.send6(dev, route, packet, null, delay);
        else this.sendPacket(dev, route, packet, null, delay);
      };
      /** ส่งแล้วรอคำตอบ ถ้าเงียบให้ส่งชุดเดิมซ้ำ คืนเฟรมคำตอบ หรือ null เมื่อครบจำนวนครั้ง */
      const deliver = async (tcp, data, delay, ticks) => {
        const next = tcp.seq + (tcp.len || 0) + (tcp.len ? 0 : 1);
        for (let n = 0; n < TCP_TRIES && this.net.devices.has(dev.id); n++) {
          const waiting = this.waitFor(
            dev,
            (f) => (f.tcp && f.tcp.id === base.id && f.tcp.dir === 'in' && (f.tcp.ack >= next || f.tcp.flags.startsWith('RST'))) || (f.icmp && f.icmp.pingId === base.id),
            (ticks || RESEND_TICKS) * 2 ** n
          );
          if (n) resent++;
          send(n ? { ...tcp, retry: n } : tcp, data, n ? 1 : delay);
          const reply = await waiting;
          if (reply || gen !== this.generation) return reply;
        }
        return null;
      };
      const problem = (reply) => {
        if (!reply) return { error: `รอคำตอบจาก ${ip} พอร์ต ${port} จนหมดเวลา (ส่งซ้ำแล้ว ${TCP_TRIES - 1} ครั้ง)`, resent };
        if (reply.icmp) return { error: `${reply.ip.src} แจ้งว่า ${ICMP_NAMES[reply.icmp.type]}`, resent };
        return reply.tcp.flags.startsWith('RST') ? refused : null;
      };

      let seq = 1;
      let ack = 1;
      const opened = await deliver({ flags: 'SYN', seq: 0, ack: 0 });
      if (gen !== this.generation) return cancelled;
      if (problem(opened)) return problem(opened);
      send({ flags: 'ACK', seq, ack });
      let delay = 2; // เว้น 1 tick ให้เห็น ACK แยกจากคำขอ
      return {
        resent: () => resent,
        exchange: async (data, len, ticks) => {
          if (gen !== this.generation) return cancelled;
          const reply = await deliver({ flags: 'PSH-ACK', seq, ack, len }, data, delay, ticks);
          delay = 1;
          if (gen !== this.generation) return cancelled;
          if (problem(reply)) return problem(reply);
          seq += len;
          ack += reply.tcp.len;
          return { reply };
        },
        close: async () => {
          if (gen !== this.generation) return;
          const reply = await deliver({ flags: 'FIN-ACK', seq, ack });
          if (reply && reply.tcp && reply.tcp.flags === 'FIN-ACK') send({ flags: 'ACK', seq: seq + 1, ack: ack + 1 });
        },
      };
    }

    /* ---------- Router ---------- */
    /** svi = ทางเข้าของ VLAN เมื่อผู้รับคือ Switch Layer 3 */
    routerReceive(dev, inPort, frame, svi) {
      const port = svi || this.net.ifaces(dev).find((x) => x.port === inPort && x.vlan === (frame.vlan || 0));
      if (!port) {
        return { action: 'drop', note: `เฟรมติด Tag VLAN ${frame.vlan} แต่พอร์ต ${dev.ports[inPort].name} ไม่มี Sub-interface ของ VLAN นี้` };
      }
      if (frame.dst !== port.mac && frame.dst !== port.vmac && !isMulticast(frame.dst)) {
        return { action: 'drop', note: `MAC ปลายทาง ${frame.dst} ไม่ใช่ของพอร์ต ${port.name} จึงทิ้งเฟรม` };
      }
      if (isV6(frame)) return svi ? { action: 'drop', note: 'Switch Layer 3 ยังส่งต่อ IPv6 ไม่ได้' } : this.v6Receive(dev, inPort, frame, port);
      if (!port.ip) return { action: 'drop', note: `พอร์ต ${port.name} ยังไม่ได้ตั้งค่า IP จึงไม่ตอบ` };

      if (frame.kind === 'ARP') {
        const a = frame.arp;
        if (isGratuitous(a) && a.targetIp !== port.ip) return { action: 'accept', note: `${a.senderIp} ประกาศว่าใช้ MAC ${a.senderMac} ไม่ต้องตอบ` };
        const shared = Boolean(port.vip) && a.targetIp === port.vip;
        const forNat = !shared && a.targetIp !== port.ip && port.nat === 'outside' && this.net.isNatIp(dev, a.targetIp);
        if (a.targetIp !== port.ip && !shared && !forNat) {
          const spare = port.standby && port.standby.ip === a.targetIp;
          return { action: 'drop', note: spare ? `${a.targetIp} เป็น IP ร่วม แต่ตอนนี้เครื่องนี้เป็นตัวสำรอง จึงให้ตัวหลักตอบ` : `ARP ถามหา ${a.targetIp} ซึ่งไม่ใช่ IP ของพอร์ตนี้ และ Router ไม่ส่ง Broadcast ข้ามวง` };
        }
        const mac = shared ? port.vmac : port.mac;
        dev.arp.set(a.senderIp, a.senderMac);
        this.emit('tables', { devId: dev.id });
        if (a.op === 'reply') {
          this.resolveWaits(dev, frame);
          return { action: 'accept', note: `ได้คำตอบ ARP บันทึก ${a.senderIp} = ${a.senderMac} แล้วส่งแพ็กเก็ตที่พักไว้ต่อ` };
        }
        this.transmit(dev, inPort, {
          kind: 'ARP',
          vlan: port.vlan || undefined,
          src: mac,
          dst: a.senderMac,
          hops: 0,
          arp: { op: 'reply', senderIp: a.targetIp, senderMac: mac, targetIp: a.senderIp, targetMac: a.senderMac },
        });
        if (shared) return { action: 'accept', note: `${a.targetIp} เป็น IP ร่วมและเครื่องนี้เป็นตัวหลัก จึงตอบด้วย MAC ร่วม ${mac}` };
        if (forNat) return { action: 'accept', note: `${a.targetIp} เป็น IP ภายนอกที่ใช้ทำ NAT จึงตอบ ARP แทนเครื่องข้างใน` };
        return { action: 'accept', note: `IP ตรงกับพอร์ต ${port.name} จึงส่ง ARP Reply กลับ` };
      }

      if (frame.routing) return this.routingReceive(dev, port, frame);
      if (frame.kind === 'DHCP' && frame.dst === BROADCAST) return this.relayRequest(dev, port, frame);

      const verdict = this.checkAcl(dev, port, frame);
      if (!verdict.permit) {
        if (!dev.aclSilent) this.sendIcmpError(dev, frame, 'admin-prohibited', port.ip);
        return { action: 'drop', note: `ACL ${verdict.rule} ไม่อนุญาตให้ผ่าน (${frame.ip.src} → ${frame.ip.dst})${dev.aclSilent ? ' และทิ้งแบบไม่แจ้งต้นทาง' : ''}${verdict.hint || ''}` };
      }

      const packet = packetOf(frame);
      const id = flowId(frame);
      const notes = verdict.known ? ['เป็นคำตอบของการสนทนาที่ ACL อนุญาตไว้แล้ว'] : [];
      const natIp = port.nat === 'outside' && packet.ip.dst !== port.ip && this.net.isNatIp(dev, packet.ip.dst);
      const fixed = natIp && dev.natStatic.find((x) => x.outside === packet.ip.dst);
      const session = port.nat === 'outside' && id && (packet.ip.dst === port.ip || natIp) ? dev.nat.get(id) : null;
      if (session && session.outside === packet.ip.dst) {
        packet.ip.dst = session.inside;
        if (session.inPort && packet.tcp) packet.tcp.server = session.inPort;
        notes.push(`NAT เปลี่ยน IP ปลายทาง ${session.outside} → ${session.inside}`);
      } else if (fixed && id) {
        // NAT แบบ Static: คนนอกเริ่มคุยเข้ามาก่อนได้ทุกพอร์ต
        this.remember(dev.nat, id, { proto: packet.tcp ? 'TCP' : packet.kind, inside: fixed.inside, outside: fixed.outside, dst: packet.ip.src, mode: 'static' });
        this.emit('tables', { devId: dev.id });
        packet.ip.dst = fixed.inside;
        notes.push(`NAT แบบ Static เปลี่ยน IP ปลายทาง ${fixed.outside} → ${fixed.inside}`);
      } else if (natIp) {
        return { action: 'drop', note: `${packet.ip.dst} อยู่ใน Pool ของ NAT แต่ไม่มีการสนทนานี้ในตาราง คนนอกจึงเริ่มเรียกเข้ามาก่อนไม่ได้` };
      } else if (port.nat === 'outside' && packet.tcp && packet.tcp.dir === 'out' && packet.ip.dst === port.ip) {
        // Port Forwarding: คนนอกเรียกเข้ามาที่ IP ภายนอก
        const outPort = packet.tcp.server;
        const rule = dev.forwards.find((x) => x.outPort === outPort);
        if (!rule && this.manageService(dev, outPort)) return this.routerOwnPacket(dev, frame); // เข้ามาดูแล Router ตัวนี้เอง
        if (!rule) return { action: 'drop', note: `ไม่มีกฎ Port Forwarding ของพอร์ต ${outPort} จึงไม่รู้ว่าจะส่งให้เครื่องไหนข้างใน` };
        this.remember(dev.nat, id, { proto: 'TCP', inside: rule.ip, inPort: rule.inPort, outside: port.ip, outPort, dst: packet.ip.src });
        this.emit('tables', { devId: dev.id });
        packet.ip.dst = rule.ip;
        packet.tcp.server = rule.inPort;
        notes.push(`Port Forwarding ${port.ip}:${outPort} → ${rule.ip}:${rule.inPort}`);
      }

      // แพ็กเก็ตที่ส่งถึงตัว Router เอง
      if (this.net.ownIps(dev).includes(packet.ip.dst)) return this.routerOwnPacket(dev, frame);

      // แพ็กเก็ตที่ต้องส่งต่อ
      if (!isRouter(dev)) return { action: 'drop', note: 'Switch นี้มี IP ไว้ดูแลเครื่องเท่านั้น ยังไม่ได้เปิด Layer 3 (ip routing) จึงไม่ส่งต่อข้ามวง' };
      if (packet.ip.ttl <= 1) {
        this.sendIcmpError(dev, frame, 'time-exceeded', port.ip);
        return { action: 'drop', note: 'TTL เหลือ 0 จึงทิ้งแพ็กเก็ต และแจ้ง Time Exceeded กลับไปหาต้นทาง' };
      }
      const vpn = this.net.vpnFor(dev, packet.ip);
      if (vpn) {
        const state = this.net.vpnState(dev, vpn);
        if (!state.up) {
          this.sendIcmpError(dev, frame, 'host-unreachable', port.ip);
          return { action: 'drop', note: `ต้องส่งผ่าน VPN ข้อ ${vpn.seq} แต่อุโมงค์ยังไม่ขึ้น: ${state.why}` };
        }
        packet.ip.ttl--;
        if (!isReply(frame)) this.remember(dev.flows, conversationId(frame), 'vpn');
        this.sendPacket(dev, null, packet);
        return { action: 'forward', note: [...notes, `เข้ารหัสทั้งแพ็กเก็ตแล้วห่อด้วยหัวใหม่ ${state.from} → ${vpn.peer} คนระหว่างทางจึงอ่านไม่ได้ (VPN ข้อ ${vpn.seq})`].join(' • ') };
      }
      const route = this.net.routeTo(dev, packet.ip.dst);
      if (!route) {
        this.sendIcmpError(dev, frame, 'net-unreachable', port.ip);
        return { action: 'drop', note: `ไม่มีเส้นทางไป ${packet.ip.dst} ในตาราง Routing จึงแจ้ง Network Unreachable กลับไปหาต้นทาง` };
      }
      const out = route.iface;
      const zone = this.checkZone(dev, port, out, packet);
      if (!zone.permit) return { action: 'drop', note: `Firewall: ${zone.why}` };
      if (zone.why) notes.push(`Firewall: ${zone.why}`);
      const hop = route.nextHop === packet.ip.dst ? 'วงนี้ต่อตรงกับ Router' : `Next Hop คือ ${route.nextHop}`;
      notes.push(`เลือกออกพอร์ต ${out.name} (${hop})`, `TTL ${packet.ip.ttl} → ${packet.ip.ttl - 1}`);
      packet.ip.ttl--;
      if (port.nat === 'inside' && out.nat === 'outside' && id) {
        if (!dev.nat.has(id)) {
          const picked = this.natSource(dev, packet.ip.src, out);
          if (!picked) {
            this.sendIcmpError(dev, frame, 'host-unreachable', port.ip);
            return { action: 'drop', note: `IP ใน Pool ${dev.natPool.start} - ${dev.natPool.end} ถูกใช้หมดแล้ว จึงแปลง IP ให้ ${packet.ip.src} ไม่ได้` };
          }
          this.remember(dev.nat, id, { proto: frame.tcp ? 'TCP' : frame.kind, inside: packet.ip.src, dst: packet.ip.dst, ...picked });
          this.emit('tables', { devId: dev.id });
        }
        const entry = dev.nat.get(id);
        const outside = entry.mode ? entry.outside : out.ip;
        notes.push(`NAT เปลี่ยน IP ต้นทาง ${packet.ip.src} → ${outside}`);
        if (entry.outPort && packet.tcp) packet.tcp.server = entry.outPort;
        packet.ip.src = outside;
      }
      if (!isReply(frame)) this.remember(dev.flows, conversationId(frame), out.key);
      notes.push(
        dev.arp.has(route.nextHop)
          ? 'เปลี่ยน MAC ต้นทางและปลายทางแล้วส่งต่อ'
          : `ยังไม่รู้ MAC ของ ${route.nextHop} จึงพักแพ็กเก็ตไว้และถาม ARP ก่อน`
      );
      this.sendPacket(dev, route, packet, () => this.sendIcmpError(dev, frame, 'host-unreachable', port.ip));
      return { action: 'forward', note: notes.join(' • ') };
    }

    /**
     * Firewall แบบ Zone: อยู่ Zone เดียวกันคุยได้เสมอ ต่าง Zone ต้องมีกฎให้ผ่าน และคำตอบของการสนทนาที่ผ่านแล้วกลับมาได้เอง
     * ไม่ตรวจแพ็กเก็ตที่ส่งถึงตัว Router เองและที่มาทาง VPN
     */
    checkZone(dev, from, to, frame) {
      if (!dev.zones.length || from.zone === to.zone) return { permit: true, why: '' };
      const known = (isReply(frame) || frame.kind === 'ESP') && dev.flows.get(conversationId(frame)) === from.key;
      const lost = [from, to].find((x) => !x.zone);
      if (lost) return { permit: false, why: `พอร์ต ${lost.name} ยังไม่อยู่ใน Zone ใด จึงคุยกับพอร์ตที่มี Zone ไม่ได้` };
      if (known) return { permit: true, why: `เป็นคำตอบของการสนทนาที่ ${to.zone} เริ่มไว้` };
      const kind = frame.icmp ? 'icmp' : this.aclKind(frame);
      const rule = dev.zoneRules.find((x) => x.from === from.zone && x.to === to.zone && (x.proto === 'any' || x.proto === kind));
      return rule ? { permit: true, why: `กฎ ${from.zone} → ${to.zone} อนุญาต ${rule.proto}` } : { permit: false, why: `ไม่มีกฎให้ ${kind} จาก ${from.zone} ไป ${to.zone} จึงทิ้งแบบไม่แจ้งต้นทาง` };
    }

    /** ถอดซองของ VPN แล้วส่งแพ็กเก็ตข้างในต่อ */
    leaveTunnel(dev, frame) {
      const inner = JSON.parse(JSON.stringify(frame.esp.sealed));
      const vpn = dev.vpns.find((x) => x.peer === frame.ip.src && x.local && x.remote && sameSubnet(x.remote, inner.ip.src, x.remoteMask) && sameSubnet(x.local, inner.ip.dst, x.localMask));
      const state = vpn ? this.net.vpnState(dev, vpn) : { up: false, why: 'ไม่มีอุโมงค์ที่ตรงกับแพ็กเก็ตนี้' };
      if (!state.up) return { action: 'drop', note: `ถอดรหัสไม่ได้: ${state.why}` };
      const opened = `ถอดรหัสจากอุโมงค์ VPN ข้อ ${vpn.seq} ได้แพ็กเก็ต ${inner.ip.src} → ${inner.ip.dst}`;
      const own = this.net.ownIps(dev);
      if (own.includes(inner.ip.dst)) {
        const result = this.routerOwnPacket(dev, inner);
        return { action: result.action, note: `${opened} • ${result.note}` };
      }
      const home = this.net.ifaces(dev).find((x) => x.ip && sameSubnet(x.ip, vpn.local, vpn.localMask));
      const from = home ? home.ip : state.from;
      if (inner.ip.ttl <= 1) {
        this.sendIcmpError(dev, inner, 'time-exceeded', from);
        return { action: 'drop', note: `${opened} • TTL เหลือ 0 จึงทิ้งและแจ้ง Time Exceeded กลับไป` };
      }
      const route = this.net.routeTo(dev, inner.ip.dst);
      if (!route) {
        this.sendIcmpError(dev, inner, 'net-unreachable', from);
        return { action: 'drop', note: `${opened} • ไม่มีเส้นทางไป ${inner.ip.dst}` };
      }
      inner.ip.ttl--;
      if (!isReply(inner)) this.remember(dev.flows, conversationId(inner), route.iface.key);
      this.sendPacket(dev, route, inner, () => this.sendIcmpError(dev, inner, 'host-unreachable', from));
      return { action: 'forward', note: `${opened} • ส่งต่อออกพอร์ต ${route.iface.name}` };
    }

    /** เลือก IP ภายนอกให้เครื่องข้างใน: Static ก่อน แล้ว Pool แล้วจึงใช้ IP ของพอร์ตร่วมกัน  คืน null ถ้า Pool เต็ม */
    natSource(dev, inside, out) {
      const fixed = dev.natStatic.find((x) => x.inside === inside);
      if (fixed) return { outside: fixed.outside, mode: 'static' };
      const { start, end, overload } = dev.natPool;
      if (!start) return { outside: out.ip };
      if (overload) return { outside: start, mode: 'pool' };
      const taken = new Set([...this.net.ownIps(dev), ...dev.natStatic.map((x) => x.outside)]);
      for (const x of dev.nat.values()) {
        if (x.mode !== 'pool') continue;
        if (x.inside === inside) return { outside: x.outside, mode: 'pool' };
        taken.add(x.outside);
      }
      for (let value = parseIp(start); value <= parseIp(end); value++) if (!taken.has(ipToStr(value))) return { outside: ipToStr(value), mode: 'pool' };
      return null;
    }

    /* ---------- เฟรมประกาศตัวของ Gateway สำรอง ---------- */
    /** ตัวหลักคนใหม่ส่ง Gratuitous ARP ให้ Switch รู้ว่า MAC ร่วมย้ายมาอยู่ทางนี้ */
    announceStandby() {
      const now = new Set();
      for (const [key, state] of this.net.standby) {
        if (state.role !== 'active') continue;
        now.add(key);
        if (this.standbySeen.has(key)) continue;
        const dev = this.net.devices.get(key.split('|')[0]);
        const iface = dev && this.net.ifaces(dev).find((x) => dev.id + '|' + x.key === key);
        if (!iface || !iface.vmac) continue;
        this.transmit(dev, iface.port, {
          kind: 'ARP',
          vlan: iface.vlan || undefined,
          src: iface.vmac,
          dst: BROADCAST,
          hops: 0,
          arp: { op: 'request', senderIp: iface.vip, senderMac: iface.vmac, targetIp: iface.vip, targetMac: '00:00:00:00:00:00' },
        });
      }
      this.standbySeen = now;
    }

    /* ---------- เฟรมประกาศเส้นทางของ RIP / OSPF / BGP ---------- */
    /** ส่งประกาศเมื่อเส้นทางเปลี่ยน  ผลในตารางคำนวณไว้แล้วที่ computeRouting() เฟรมนี้มีไว้ให้เห็นว่าแลกอะไรกัน */
    announceRoutes() {
      if (this.announced === this.net.routingVersion) return;
      this.announced = this.net.routingVersion;
      this.seenLsa.clear();
      for (const dev of this.net.devices.values()) {
        if (!isRouter(dev)) continue;
        this.announceBgp(dev);
        this.announceRoutes6(dev);
        if (!dev.routing || !dev.neighbors.length) continue;
        const table = this.net.routingTable(dev).filter((x) => x.active && (x.kind === 'connected' || x.kind === dev.routing));
        const facing = this.net.ifaces(dev).filter((x) => dev.neighbors.some((n) => n.key === x.key));
        for (const iface of facing) {
          if (dev.routing === 'rip') {
            // Split Horizon: ไม่ประกาศเส้นทางกลับไปทางที่เรียนรู้มา
            const routes = table.filter((x) => x.iface.key !== iface.key).map((x) => ({ dest: x.dest, mask: x.mask, metric: (x.metric || 0) + 1 }));
            this.sendRouting(dev, iface, { op: 'update', routes });
            continue;
          }
          const own = table.filter((x) => x.kind === 'connected' && x.iface.area === iface.area).map((x) => ({ dest: x.dest, mask: x.mask, metric: x.iface.cost }));
          const lsa = { op: 'lsa', origin: dev.name, originId: dev.id, version: this.announced, area: iface.area };
          this.sendRouting(dev, iface, { op: 'hello', routes: [], area: iface.area });
          this.sendRouting(dev, iface, { ...lsa, routes: own }, 2);
          if (!dev.border) continue;
          // ABR สรุปวงของ Area อื่นให้ โดยวงที่ได้จาก Area 0 จะไม่ส่งกลับเข้า Area 0
          const others = table.filter((x) => (x.kind === 'connected' ? x.iface.area !== iface.area : x.iface.area !== iface.area && !(iface.area === 0 && x.inter)));
          this.sendRouting(dev, iface, { ...lsa, op: 'summary', routes: others.map((x) => ({ dest: x.dest, mask: x.mask, metric: x.kind === 'connected' ? x.iface.cost : x.metric })) }, 3);
        }
      }
    }

    /** ส่งตารางให้เพื่อนบ้าน BGP แต่ละราย พร้อมรายชื่อ AS ที่ต้องผ่าน (ของจริงส่งผ่าน TCP พอร์ต 179) */
    announceBgp(dev) {
      for (const peer of dev.bgpPeers || []) {
        const iface = peer.up && this.net.ifaces(dev).find((x) => x.key === peer.key);
        if (!iface) continue;
        const routes = dev.bgpTable.filter((x) => x.via !== peer.ip).map((x) => ({ dest: x.dest, mask: x.mask, metric: x.path.length + 1, path: [dev.bgp.as, ...x.path] }));
        this.sendPacket(dev, { port: iface.port, iface, nextHop: peer.ip }, {
          kind: 'BGP',
          ip: { src: iface.ip, dst: peer.ip, ttl: 1 },
          routing: { op: 'update', as: dev.bgp.as, routes },
        });
      }
    }

    sendRouting(dev, iface, routing, delay) {
      this.transmit(dev, iface.port, {
        kind: dev.routing.toUpperCase(),
        vlan: iface.vlan || undefined,
        src: iface.mac,
        dst: ROUTING_MAC[dev.routing],
        hops: 0,
        ip: { src: iface.ip, dst: ROUTING_GROUP[dev.routing], ttl: 1 },
        routing,
      }, delay);
    }

    routingReceive(dev, port, frame) {
      if (frame.kind === 'BGP') {
        const from = (dev.bgpPeers || []).find((x) => x.up && x.ip === frame.ip.src);
        if (!from) return { action: 'drop', note: `${frame.ip.src} ไม่ใช่เพื่อนบ้าน BGP ที่เชื่อมต่อสำเร็จ` };
        const looped = frame.routing.routes.filter((x) => x.path.includes(dev.bgp.as)).length;
        const chosen = dev.learned.filter((x) => x.kind === 'bgp' && x.via === from.ip).length;
        return { action: 'accept', note: `ได้เส้นทาง ${frame.routing.routes.length} วงจาก AS ${from.as} ใช้เป็นทางที่ดีที่สุด ${chosen} วง${looped ? ` ทิ้ง ${looped} วงที่ผ่าน AS ของตัวเองแล้วเพื่อกันวน` : ''}` };
      }
      if (dev.routing !== frame.kind.toLowerCase()) return { action: 'drop', note: `Router นี้ไม่ได้เปิด ${frame.kind} จึงไม่สนใจ` };
      const peer = dev.neighbors.find((x) => x.key === port.key && x.ip === frame.ip.src);
      if (!peer) return { action: 'drop', note: `${frame.ip.src} ไม่ได้อยู่วงเดียวกับพอร์ต ${port.name} (ตรวจ IP และ Subnet Mask) จึงไม่นับเป็นเพื่อนบ้าน` };
      const { op, routes, origin, originId, version, area } = frame.routing;
      if (op === 'hello') return { action: 'accept', note: `รู้จัก ${frame.ip.src} เป็นเพื่อนบ้านทางพอร์ต ${port.name}` };
      if (op === 'update') {
        const used = dev.learned.filter((x) => x.via === frame.ip.src).length;
        return { action: 'accept', note: `ได้เส้นทาง ${routes.length} วงจาก ${frame.ip.src} ใช้เป็นทางที่ดีที่สุด ${used} วง` };
      }
      const key = [dev.id, originId, version, area, op].join('|');
      if (originId === dev.id || this.seenLsa.has(key)) return { action: 'drop', note: `มีข้อมูลของ ${origin} ชุดนี้แล้ว จึงไม่ส่งต่อซ้ำ` };
      this.seenLsa.add(key);
      const others = this.net.ifaces(dev).filter((x) => x.key !== port.key && x.area === area && dev.neighbors.some((n) => n.key === x.key));
      for (const iface of others) this.sendRouting(dev, iface, frame.routing);
      return { action: 'accept', note: `${op === 'summary' ? `จดวงของ Area อื่นที่ ${origin} สรุปมาให้` : `จดวงที่ต่อกับ ${origin} ลงแผนที่เครือข่าย`}${others.length ? ` แล้วส่งต่อให้เพื่อนบ้านอีก ${others.length} ทาง` : ''}` };
    }

    /** จำลงตารางแบบจำกัดขนาด (ลบรายการเก่าสุดเมื่อเต็ม) */
    remember(map, key, value) {
      map.set(key, value);
      if (map.size > 200) map.delete(map.keys().next().value);
    }

    routerOwnPacket(dev, frame) {
      if (frame.kind === 'ESP') return this.leaveTunnel(dev, frame);
      if (frame.kind === 'DHCP' && frame.dhcp.giaddr) {
        // คำตอบจาก DHCP Server กลับมาถึง Relay: ส่งต่อให้เครื่องลูกในวงนั้น
        const iface = this.net.ifaces(dev).find((x) => x.ip === frame.dhcp.giaddr);
        if (!iface) return { action: 'drop', note: 'ไม่พบพอร์ตของ Relay นี้แล้ว' };
        const packet = packetOf(frame);
        packet.ip.dst = packet.dhcp.yiaddr || '255.255.255.255';
        this.transmit(dev, iface.port, { ...packet, vlan: iface.vlan || undefined, src: iface.mac, dst: packet.dhcp.chaddr, hops: 0 });
        return { action: 'forward', note: `DHCP Relay ส่งคำตอบจาก Server ต่อให้เครื่องลูกทางพอร์ต ${iface.name}` };
      }
      if (frame.mg) return this.manageReceive(dev, frame);
      if (frame.tcp) return this.tcpReceive(dev, frame);
      if (frame.kind !== 'ICMP') return { action: 'drop', note: 'Router ไม่ได้เปิดบริการนี้' };
      if (frame.icmp.type !== 'echo-request') {
        this.resolveWaits(dev, frame);
        return { action: 'accept', note: `ได้รับ ${ICMP_NAMES[frame.icmp.type]} จาก ${frame.ip.src}` };
      }
      const back = this.net.routeTo(dev, frame.ip.src);
      if (!back) return { action: 'drop', note: `ไม่มีเส้นทางกลับไปหา ${frame.ip.src} จึงตอบไม่ได้` };
      this.sendPacket(dev, back, this.echoReply(frame.ip.dst, frame));
      return { action: 'accept', note: 'Ping ถึงตัว Router เอง จึงตอบกลับด้วย Echo Reply' };
    }

    /** DHCP Relay: เปลี่ยน Broadcast ของเครื่องลูกเป็นแพ็กเก็ตส่งตรงไปหา Server ต่างวง */
    relayRequest(dev, port, frame) {
      if (!port.helper) return { action: 'drop', note: `Router ไม่ส่ง Broadcast ข้ามวง และพอร์ต ${port.name} ไม่ได้ตั้ง DHCP Relay` };
      const route = this.net.routeTo(dev, port.helper);
      if (!route) return { action: 'drop', note: `ไม่มีเส้นทางไปหา DHCP Server ${port.helper}` };
      const packet = packetOf(frame);
      packet.ip = { src: port.ip, dst: port.helper, ttl: DEFAULT_TTL };
      packet.dhcp.giaddr = port.ip;
      this.remember(dev.flows, conversationId(frame), route.iface.key);
      this.sendPacket(dev, route, packet);
      return { action: 'forward', note: `DHCP Relay ส่งคำขอต่อไปหา Server ${port.helper} พร้อมแจ้งว่ามาจากวงของ ${port.ip}` };
    }

    /** กฎเว็บครอบ TCP ที่เปิดและปิดการเชื่อมต่อด้วย แยก HTTPS ด้วยพอร์ต 443 */
    aclKind(frame) {
      if (frame.tcp) return { [HTTPS_PORT]: 'https', [NL.Mgmt.PORT.ssh]: 'ssh', [NL.Mgmt.PORT.telnet]: 'telnet' }[frame.tcp.server] || NL.Apps.aclKind(frame.tcp.server) || 'http';
      if (frame.kind === 'DHCPV6') return 'dhcp';
      return frame.kind.toLowerCase();
    }

    /** ตรวจกฎ ACL จากบนลงล่าง กฎแรกที่ตรงเป็นผู้ตัดสิน */
    checkAcl(dev, iface, frame) {
      const reply = isReply(frame);
      if (dev.aclStateful && (reply || frame.kind === 'ESP') && dev.flows.get(conversationId(frame)) === iface.key) return { permit: true, known: true };
      const index = dev.acl.findIndex((rule) => (rule.port < 0 || (rule.port === iface.port && rule.vlan === iface.vlan))
        && (rule.proto === 'any' || rule.proto === this.aclKind(frame))
        && sameSubnet(rule.src, frame.ip.src, rule.srcMask)
        && sameSubnet(rule.dst, frame.ip.dst, rule.dstMask));
      const hint = reply && !dev.aclStateful ? ' แพ็กเก็ตนี้เป็นขากลับ ถ้าต้องการให้ผ่านเองให้เปิด “จำการสนทนา”' : '';
      if (index >= 0) return { permit: dev.acl[index].action === 'permit', rule: `กฎข้อ ${index + 1}`, hint };
      return { permit: dev.aclDefault === 'permit', rule: 'กฎสุดท้าย (ที่เหลือทั้งหมด)', hint };
    }

    echoReply(fromIp, frame) {
      return {
        ip: { src: fromIp, dst: frame.ip.src, ttl: DEFAULT_TTL },
        icmp: { type: 'echo-reply', seq: frame.icmp.seq, pingId: frame.icmp.pingId },
      };
    }

    /** แจ้งปัญหากลับไปหาต้นทาง (ไม่แจ้งซ้อนให้กับข้อความแจ้งปัญหาด้วยกัน) */
    sendIcmpError(dev, frame, type, fromIp) {
      if (frame.kind === 'DHCP' || isReply(frame)) return;
      const back = this.net.routeTo(dev, frame.ip.src);
      if (!back) return;
      this.sendPacket(dev, back, {
        ip: { src: fromIp, dst: frame.ip.src, ttl: DEFAULT_TTL },
        icmp: { type, seq: frame.kind === 'ICMP' ? frame.icmp.seq : 0, pingId: flowId(frame) },
      });
    }

    /* ---------- งานร่วมของ PC และ Router: ARP + ส่งแพ็กเก็ต ---------- */
    async resolveArp(dev, ip, portIdx, iface) {
      if (dev.arp.has(ip)) return dev.arp.get(ip);
      const { mac } = iface || dev.ports[portIdx];
      const request = {
        kind: 'ARP',
        vlan: (iface && iface.vlan) || undefined,
        src: mac,
        dst: BROADCAST,
        hops: 0,
        arp: {
          op: 'request',
          senderIp: isHost(dev) ? dev.ip : iface.ip,
          senderMac: mac,
          targetIp: ip,
          targetMac: '00:00:00:00:00:00',
        },
      };
      const waiting = this.waitFor(
        dev,
        (f) => f.kind === 'ARP' && f.arp.op === 'reply' && f.arp.senderIp === ip
      );
      this.transmit(dev, portIdx, request, 1);
      const reply = await waiting;
      return reply ? reply.arp.senderMac : null;
    }

    /** ใส่ MAC ของ Next Hop แล้วส่งแพ็กเก็ตออกไป  เรียก onFail เมื่อหา MAC ไม่เจอ */
    async sendPacket(dev, route, packet, onFail, delay) {
      const gen = this.generation;
      const vpn = packet.kind !== 'ESP' && this.net.vpnFor(dev, packet.ip);
      if (vpn) {
        // ทุกอย่างที่ตรงกับวงของ VPN ต้องเข้าอุโมงค์ รวมถึงที่ Router ส่งเอง เช่น คำตอบ Ping
        const state = this.net.vpnState(dev, vpn);
        if (!state.up) return;
        packet = { kind: 'ESP', ip: { src: state.from, dst: vpn.peer, ttl: DEFAULT_TTL }, esp: { sealed: { kind: 'ICMP', ...packet } } };
        route = this.net.routeTo(dev, vpn.peer);
        this.remember(dev.flows, conversationId(packet), route.iface.key);
      }
      const mac = await this.resolveArp(dev, route.nextHop, route.port, route.iface);
      if (gen !== this.generation || !this.net.devices.has(dev.id)) return;
      if (!mac) {
        if (onFail) onFail();
        return;
      }
      this.transmit(dev, route.port, { kind: 'ICMP', vlan: (route.iface && route.iface.vlan) || undefined, src: (route.iface || dev.ports[route.port]).mac, dst: mac, hops: 0, ...packet }, delay);
    }

    /**
     * ping 1 ครั้ง คืนค่า {ok, text, from, type}
     * type คือชนิด ICMP ที่ตอบกลับมา หรือ undefined ถ้าไม่มีคำตอบ
     */
    async pingOnce(dev, targetIp, seq, pingId, ttl) {
      const gen = this.generation;
      const cancelled = { ok: false, text: 'ยกเลิก (รีเซ็ตการจำลอง)', cancelled: true };
      if (targetIp.includes(':')) return this.ping6Once(dev, targetIp, seq, pingId, ttl);
      if (this.net.ownIps(dev).includes(targetIp)) {
        return { ok: true, text: `Reply from ${targetIp}: bytes=32 time<1ms TTL=${DEFAULT_TTL}`, from: targetIp, type: 'echo-reply' };
      }
      if (dev.ports.every((p) => !this.net.isUp(p))) return { ok: false, failed: true, text: 'PING: transmit failed. General failure. (ยังไม่ได้เชื่อมต่อเครือข่าย หรือพอร์ตปิดอยู่)' };
      const route = this.net.routeTo(dev, targetIp);
      if (!route) {
        return { ok: false, failed: true, text: `PING: transmit failed. General failure. (${isHost(dev) ? 'ปลายทางอยู่ต่างวง และไม่ได้ตั้ง Default Gateway' : 'ไม่มีเส้นทางไปปลายทางในตาราง Routing'})` };
      }
      const source = route.iface ? route.iface.ip : dev.ip;
      const mac = await this.resolveArp(dev, route.nextHop, route.port, route.iface);
      if (gen !== this.generation) return cancelled;
      if (!mac) return { ok: false, failed: true, text: `Reply from ${source}: Destination host unreachable.` };

      const waiting = this.waitFor(
        dev,
        (f) => f.kind === 'ICMP' && f.icmp.type !== 'echo-request' && f.icmp.pingId === pingId && f.icmp.seq === seq,
        PING_TICKS
      );
      if (route.iface) this.remember(dev.flows, pingId, route.iface.key); // ACL ต้องรู้ว่า Router เป็นผู้เริ่มถามเอง
      this.transmit(dev, route.port, {
        kind: 'ICMP',
        vlan: (route.iface && route.iface.vlan) || undefined,
        src: (route.iface || dev.ports[route.port]).mac,
        dst: mac,
        hops: 0,
        ip: { src: source, dst: targetIp, ttl: ttl || DEFAULT_TTL },
        icmp: { type: 'echo-request', seq, pingId },
      }, 1);
      const reply = await waiting;
      if (gen !== this.generation) return cancelled;
      if (!reply) return { ok: false, text: 'Request timed out.' };
      const from = reply.ip.src;
      const type = reply.icmp.type;
      if (type === 'echo-reply') return { ok: true, text: `Reply from ${from}: bytes=32 time<1ms TTL=${reply.ip.ttl}`, from, type };
      const reason = {
        'time-exceeded': 'TTL expired in transit.',
        'net-unreachable': 'Destination net unreachable.',
        'host-unreachable': 'Destination host unreachable.',
        'admin-prohibited': 'Destination net unreachable. (ถูก ACL ของ Router ปฏิเสธ)',
      }[type];
      return { ok: false, text: `Reply from ${from}: ${reason}`, from, type };
    }

    /** คำสั่ง tracert: เพิ่ม TTL ทีละ 1 เพื่อให้ Router แต่ละตัวระหว่างทางแสดงตัว */
    async tracert(dev, target, out) {
      const found = await this.resolveName(dev, target);
      if (!found.ip) {
        out(`Unable to resolve target system name ${target}. (${found.error})`);
        return;
      }
      const ip = found.ip;
      if (!this.net.ipsOf(dev).length && !ip.includes(':')) {
        out(`General failure. (${isHost(dev) ? 'เครื่องนี้' : 'Router นี้'}ยังไม่ได้ตั้งค่า IP)`);
        return;
      }
      const pingId = Math.random().toString(36).slice(2, 8);
      out(`Tracing route to ${ip} over a maximum of 30 hops`);
      out('');
      let silent = 0;
      for (let ttl = 1; ttl <= 30; ttl++) {
        const res = await this.pingOnce(dev, ip, ttl, pingId, ttl);
        if (res.cancelled || res.failed) {
          out(res.text);
          return;
        }
        const hop = String(ttl).padStart(3);
        if (!res.from) {
          out(`${hop}     *     Request timed out.`);
          silent++;
          if (silent === 3) {
            out('');
            out('หยุดก่อนกำหนด เพราะไม่มีคำตอบ 3 ครั้งติดกัน');
            return;
          }
          continue;
        }
        silent = 0;
        if (res.type === 'time-exceeded' || res.ok) out(`${hop}   <1 ms   ${res.from}`);
        else out(`${hop}  ${res.text}`);
        if (res.type !== 'time-exceeded') break;
      }
      out('');
      out('Trace complete.');
    }

    /**
     * คำสั่ง ping แบบเต็ม (ใช้ใน Command Prompt)  out(line) = ฟังก์ชันพิมพ์ผล
     */
    async ping(dev, target, count, out) {
      const found = await this.resolveName(dev, target);
      if (!found.ip) {
        out(`Ping request could not find host ${target}. (${found.error})`);
        return { sent: 0, received: 0 };
      }
      const ip = found.ip;
      if (!this.net.ipsOf(dev).length && !ip.includes(':')) {
        out(`PING: transmit failed. General failure. (${isHost(dev) ? 'เครื่องนี้' : 'Router นี้'}ยังไม่ได้ตั้งค่า IP)`);
        return { sent: 0, received: 0 };
      }
      const pingId = Math.random().toString(36).slice(2, 8);
      out(`Pinging ${ip === target ? ip : `${target} [${ip}]`} with 32 bytes of data:`);
      let sent = 0;
      let received = 0;
      for (let seq = 1; seq <= count; seq++) {
        sent++;
        const res = await this.pingOnce(dev, ip, seq, pingId);
        out(res.text);
        if (res.cancelled) break;
        if (res.ok) received++;
      }
      const lost = sent - received;
      out('');
      out(`Ping statistics for ${ip}:`);
      out(`    Packets: Sent = ${sent}, Received = ${received}, Lost = ${lost} (${sent ? Math.round((lost / sent) * 100) : 0}% loss),`);
      return { sent, received };
    }

    /* ---------- รีเซ็ต ---------- */
    reset(clearTables) {
      this.generation++;
      this.queue = [];
      const waits = this.waits;
      this.waits = [];
      for (const w of waits) w.resolve(null);
      this.events = [];
      this.eventSeq = 0;
      this.tick = 0;
      this.playing = false;
      this.loopWarned = false;
      this.conns.clear();
      this.passive.clear();
      this.lossCount.clear();
      if (clearTables) this.net.clearTables();
      this.emit('reset', {});
      this.emit('state', {});
    }

    /** ลบงานที่ค้างของอุปกรณ์ที่ถูกลบออกไป */
    forgetDevice(id) {
      this.queue = this.queue.filter((q) => q.to !== id && q.from !== id);
      const mine = this.waits.filter((w) => w.devId === id);
      this.waits = this.waits.filter((w) => w.devId !== id);
      for (const w of mine) w.resolve(null);
      this.emit('state', {});
    }

    forgetLink(id) {
      this.queue = this.queue.filter((q) => q.linkId !== id);
      this.emit('state', {});
    }
  }

  NL.BROADCAST = BROADCAST;
  NL.DEVICE_TYPES = DEVICE_TYPES;
  NL.NOTE_COLORS = NOTE_COLORS;
  NL.NOTE_LIMIT = NOTE_LIMIT;
  NL.areaSize = areaSize;
  NL.noteLook = noteLook;
  NL.NOTE_DEFAULT = NOTE_DEFAULT;
  NL.isMulticast = isMulticast;
  NL.vlanIn = vlanIn;
  NL.vlanOut = vlanOut;
  NL.parseIp = parseIp;
  NL.ipToStr = ipToStr;
  NL.isValidMask = isValidMask;
  NL.sameSubnet = sameSubnet;
  NL.validateHostIp = validateHostIp;
  NL.describeFrame = describeFrame;
  NL.isHost = isHost;
  NL.isRouter = isRouter;
  NL.hasStack = hasStack;
  NL.exportDevice = exportDevice;
  NL.parseVlans = parseVlans;
  NL.formatVlans = formatVlans;
  NL.normalMac = normalMac;
  NL.CHANNEL_GROUPS = CHANNEL_GROUPS;
  NL.CHANNEL_MODES = CHANNEL_MODES;
  NL.SECURE_ACTIONS = SECURE_ACTIONS;
  NL.SECURE_MAX = SECURE_MAX;
  NL.PORT_TEXT = PORT_TEXT;
  NL.normalName = normalName;
  NL.validPort = validPort;
  NL.wifiRange = wifiRange;
  NL.modelOf = () => undefined; // devices.js ใส่ของจริงให้
  NL.WIFI_RANGE = WIFI_RANGE;
  NL.isValidRouteMask = isValidRouteMask;
  NL.networkOf = networkOf;
  NL.prefixLength = prefixLength;
  NL.subnetsOverlap = subnetsOverlap;
  NL.ICMP_NAMES = ICMP_NAMES;
  NL.HTTPS_PORT = HTTPS_PORT;
  NL.tcpPorts = tcpPorts;
  NL.flowId = flowId;
  NL.conversationId = conversationId;
  NL.isReply = isReply;
  NL.packetOf = packetOf;
  NL.isV6 = isV6;
  NL.LOSS_LEVELS = LOSS_LEVELS;
  NL.validCost = validCost;
  NL.DISTANCE = DISTANCE;
  NL.MAX_AREA = MAX_AREA;
  NL.MAX_AS = MAX_AS;
  NL.LIST_MAX = LIST_MAX;
  NL.ZONE_MAX = ZONE_MAX;
  NL.VPN_MAX = VPN_MAX;
  NL.ACL_KINDS = ACL_KINDS;
  NL.PING_TICKS = PING_TICKS;
  NL.zoneName = zoneName;
  NL.coversVlan = coversVlan;
  NL.wholeIn = wholeIn;
  NL.inRange = inRange;
  NL.isRange = isRange;
  NL.setExtras = setExtras;
  NL.standbyMac = standbyMac;
  NL.Network = Network;
  NL.Simulator = Simulator;
})();
