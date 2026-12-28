/*
 * NetLab IPv6 (แบบย่อ)
 * - ที่อยู่ Link-local จาก MAC, รับที่อยู่อัตโนมัติ (SLAAC) หรือตั้งเอง
 * - NDP แทน ARP, Ping, Tracert และ Static Route ของ Router
 * - เว็บผ่าน TCP และกฎ ACL ของ Router (แยกรายการจาก IPv4)
 * - DHCPv6 (รวม Relay), DNS ผ่าน IPv6, Sub-interface และ OSPFv3 (ใช้ Area, Cost และ Passive ร่วมกับ OSPF ของ IPv4)
 * ยังไม่มี: RIPng, NAT และ IPv6 บน Switch Layer 3
 * ต้องโหลดต่อจาก engine.js (เพิ่มความสามารถให้ NL.Network และ NL.Simulator)
 */
'use strict';

(function () {
  const NL = window.NL;
  const HOP_LIMIT = 128;
  const PING_TICKS = 400;
  const ACL6_KINDS = ['icmp', 'dns', 'dhcp', 'http', 'https', 'smtp', 'pop3', 'ftp'];
  const ALL_NODES = '33:33:00:00:00:01';
  const ALL_ROUTERS = '33:33:00:00:00:02';
  const DHCP_GROUP = 'ff02::1:2';
  const DHCP_MAC = '33:33:00:01:00:02';
  const OSPF_GROUP = 'ff02::5';
  const OSPF_MAC = '33:33:00:00:00:05';

  /* ---------- ที่อยู่ ---------- */
  /** แปลงข้อความเป็นเลข 16 บิต 8 ชุด หรือ null ถ้าผิดรูปแบบ */
  function parse(str) {
    if (typeof str !== 'string' || !/^[0-9a-f:]{2,39}$/i.test(str.trim())) return null;
    const halves = str.trim().toLowerCase().split('::');
    if (halves.length > 2) return null;
    const groups = halves.map((half) => (half ? half.split(':') : []));
    if (groups.flat().some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
    const missing = 8 - groups.flat().length;
    if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
    const words = halves.length === 1 ? groups[0] : [...groups[0], ...Array(missing).fill('0'), ...groups[1]];
    return words.map((x) => parseInt(x, 16));
  }

  /** เขียนแบบย่อมาตรฐาน: ตัด 0 นำหน้า และย่อช่วง 0 ที่ยาวที่สุดเป็น :: */
  function format(words) {
    let best = { at: -1, size: 1 };
    for (let i = 0; i < 8; i++) {
      let size = 0;
      while (i + size < 8 && words[i + size] === 0) size++;
      if (size > best.size) best = { at: i, size };
    }
    const hex = words.map((x) => x.toString(16));
    if (best.at < 0) return hex.join(':');
    return hex.slice(0, best.at).join(':') + '::' + hex.slice(best.at + best.size).join(':');
  }

  function normal(str) {
    const words = parse(str);
    return words ? format(words) : '';
  }

  /** Network ของที่อยู่ตามความยาว Prefix */
  function networkOf(addr, prefix) {
    return format(parse(addr).map((word, i) => {
      const bits = Math.min(16, Math.max(0, prefix - i * 16));
      return word & (0xffff << (16 - bits)) & 0xffff;
    }));
  }

  const inside = (addr, network, prefix) => prefix === 0 || networkOf(addr, prefix) === networkOf(network, prefix);
  const isLinkLocal = (addr) => inside(addr, 'fe80::', 10);

  /** ส่วนท้าย 64 บิตจาก MAC (EUI-64) */
  function interfaceId(mac) {
    const b = mac.split(':').map((x) => parseInt(x, 16));
    return [((b[0] ^ 2) << 8) | b[1], (b[2] << 8) | 0xff, 0xfe00 | b[3], (b[4] << 8) | b[5]];
  }

  const linkLocal = (mac) => format([0xfe80, 0, 0, 0, ...interfaceId(mac)]);
  const autoAddress = (network, mac) => format([...parse(network).slice(0, 4), ...interfaceId(mac)]);
  const solicitedMac = (addr) => {
    const words = parse(addr);
    const hex = (x) => x.toString(16).padStart(2, '0');
    return ['33:33:ff', hex(words[6] & 255), hex(words[7] >> 8), hex(words[7] & 255)].join(':');
  };

  const solicitedAddress = (addr) => {
    const words = parse(addr);
    return format([0xff02, 0, 0, 0, 0, 1, 0xff00 | (words[6] & 255), words[7]]);
  };

  /** ตรวจที่อยู่ที่ใช้กับเครื่องหรือพอร์ต คืนข้อความผิดพลาด หรือ null */
  function problem(addr) {
    const words = parse(addr);
    if (!words) return 'รูปแบบ IPv6 ไม่ถูกต้อง (ตัวอย่าง 2001:db8:1::10)';
    if (words[0] >= 0xff00) return 'ที่อยู่ขึ้นต้นด้วย ff เป็น Multicast ใช้กับเครื่องไม่ได้';
    if (isLinkLocal(addr)) return 'ที่อยู่ fe80:: ระบบสร้างให้เองแล้ว ใส่ที่อยู่อื่น เช่น 2001:db8:1::10';
    if (words.slice(0, 7).every((x) => x === 0) && words[7] <= 1) return 'ที่อยู่ :: และ ::1 สงวนไว้';
    return null;
  }

  function validPrefix(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 128 ? n : 64;
  }

  const usable = (addr) => (normal(addr) && !problem(addr) ? normal(addr) : '');

  /* ---------- ค่าตั้ง (เรียกจาก engine.js) ---------- */
  /** IPv6 ของ Sub-interface มีเฉพาะค่าที่ตั้งไว้ แล็บเก่าจึงได้วัตถุหน้าตาเดิม */
  const portSettings = (x) => ({
    ...(usable(x.ip6) ? { ip6: usable(x.ip6), prefix6: validPrefix(x.prefix6) } : {}),
    ...(usable(x.helper6) ? { helper6: usable(x.helper6) } : {}),
  });

  const tail = (addr) => parse(addr)[7];

  /** ช่วงแจกของ DHCPv6: IP แรกและสุดท้ายต่างกันได้เฉพาะชุดท้าย และใช้ /64 เสมอ */
  const isPool6 = (x) => Boolean(x) && Boolean(usable(x.start)) && Boolean(usable(x.end)) && inside(x.start, x.end, 112) && tail(x.start) <= tail(x.end);

  function serviceSettings(src) {
    const x = src || {};
    const leases = {};
    for (const [mac, ip] of Object.entries(x.leases || {})) if (usable(ip)) leases[mac] = usable(ip);
    return {
      on: Boolean(x.on),
      pools: (Array.isArray(x.pools) ? x.pools : []).filter(isPool6).slice(0, 50).map((p) => ({ start: usable(p.start), end: usable(p.end), dns: usable(p.dns) })),
      leases,
    };
  }

  function applySettings(dev, src) {
    if (NL.isHost(dev)) {
      const v = src.v6 || {};
      dev.v6 = {
        mode: ['auto', 'static', 'dhcp'].includes(v.mode) ? v.mode : 'off',
        addr: usable(v.addr),
        prefix: validPrefix(v.prefix),
        gateway: normal(v.gateway),
        // มีเฉพาะเมื่อตั้งไว้: dns = DNS ที่ตั้งเอง, lease และ leaseDns = ค่าที่ได้จาก DHCPv6
        ...(usable(v.dns) ? { dns: usable(v.dns) } : {}),
        ...(v.mode === 'dhcp' && usable(v.lease) ? { lease: usable(v.lease) } : {}),
        ...(v.mode === 'dhcp' && usable(v.leaseDns) ? { leaseDns: usable(v.leaseDns) } : {}),
      };
      dev.v6now = null; // ค่าที่ใช้งานจริง {addr, prefix, gateway, dns, link} คำนวณใน computeV6()
    }
    if (dev.type === 'router') {
      dev.ports.forEach((port, i) => {
        const saved = (src.ports && src.ports[i]) || {};
        port.ip6 = usable(saved.ip6);
        port.prefix6 = validPrefix(saved.prefix6);
        port.helper6 = usable(saved.helper6);
      });
      dev.routing6 = src.routing6 === 'ospf' ? 'ospf' : '';
      dev.routes6 = (Array.isArray(src.routes6) ? src.routes6 : [])
        .filter((x) => x && parse(x.dest) && normal(x.via) && Number.isInteger(x.prefix) && x.prefix >= 0 && x.prefix <= 128)
        .map((x) => ({ dest: networkOf(x.dest, x.prefix), prefix: x.prefix, via: normal(x.via) }));
      const bits = (value) => (Number.isInteger(value) && value >= 0 && value <= 128 ? value : 128);
      dev.acl6Default = src.acl6Default === 'deny' ? 'deny' : 'permit';
      dev.acl6 = (Array.isArray(src.acl6) ? src.acl6 : [])
        .filter((x) => x && parse(x.src) && parse(x.dst))
        .map((x) => ({
          action: x.action === 'permit' ? 'permit' : 'deny',
          proto: ACL6_KINDS.includes(x.proto) ? x.proto : 'any',
          port: Number.isInteger(x.port) && x.port >= 0 && x.port < dev.ports.length ? x.port : -1,
          ...(Number.isInteger(x.vlan) && x.vlan > 1 && x.vlan < 4095 ? { vlan: x.vlan } : {}),
          src: networkOf(x.src, bits(x.srcPrefix)),
          srcPrefix: bits(x.srcPrefix),
          dst: networkOf(x.dst, bits(x.dstPrefix)),
          dstPrefix: bits(x.dstPrefix),
        }));
    }
  }

  function exportSettings(dev) {
    if (NL.isHost(dev)) return { v6: { ...dev.v6 } };
    if (dev.type === 'router') return { routes6: dev.routes6.map((x) => ({ ...x })), acl6: dev.acl6.map((x) => ({ ...x })), acl6Default: dev.acl6Default, routing6: dev.routing6 };
    return {};
  }

  function describe(f) {
    if (f.kind === 'ICMPV6') return `ICMPv6 ${NL.ICMP_NAMES[f.icmp.type]} ${f.ip.src} → ${f.ip.dst} (seq ${f.icmp.seq})`;
    if (f.kind === 'DHCPV6') {
      const q = f.dhcp6;
      const detail = { advertise: `เสนอ ${q.addr}`, reply: q.addr ? `ยืนยัน ${q.addr}` : 'ปฏิเสธ', request: `ขอใช้ ${q.addr}`, release: `คืน ${q.addr}` }[q.op];
      return `DHCPv6 ${q.op.toUpperCase()}${detail ? ' ' + detail : ''}`;
    }
    return {
      rs: 'NDP Router Solicitation: ในวงนี้มี Router ไหม',
      ra: `NDP Router Advertisement: ใช้ Prefix ${f.ndp.network}/${f.ndp.prefix}`,
      ns: `NDP ถาม: ใครมี ${f.ndp.target}? บอก ${f.ip.src}`,
      na: `NDP ตอบ: ${f.ndp.target} อยู่ที่ ${f.ndp.mac}`,
    }[f.ndp.op];
  }

  NL.V6 = { portSettings, serviceSettings, isPool6, usable, ACL6_KINDS, parse, normal, networkOf, inside, isLinkLocal, linkLocal, problem, validPrefix, applySettings, exportSettings, describe };

  /* ------------------------------------------------------------------ */
  /* Network                                                             */
  /* ------------------------------------------------------------------ */
  Object.assign(NL.Network.prototype, {
    /** หาที่อยู่ที่แต่ละเครื่องใช้จริง โหมดอัตโนมัติใช้ Prefix ของ Router ที่อยู่ในวงเดียวกัน (SLAAC) */
    computeV6() {
      this.v6Changed = this.v6Changed || new Set(); // เครื่องที่ได้ค่าใหม่และยังไม่ได้แสดงการถาม Router
      for (const dev of this.devices.values()) {
        if (!NL.isHost(dev)) continue;
        const before = JSON.stringify(dev.v6now);
        dev.v6now = this.resolveV6(dev);
        if (dev.v6now && dev.v6.mode === 'auto' && dev.v6now.addr && JSON.stringify(dev.v6now) !== before) this.v6Changed.add(dev.id);
      }
    },

    resolveV6(dev) {
      const { mode, addr, prefix, gateway } = dev.v6;
      if (mode === 'off') return null;
      const { mac } = dev.ports[0];
      const link = linkLocal(mac);
      const dns = dev.v6.leaseDns || dev.v6.dns || '';
      if (mode === 'static') return { addr, prefix, gateway, dns, link };
      const router = this.routersOnSegment(dev, { port: 0, vlan: dev.voiceVlan || 0 }, true, true)
        .map((x) => x.iface)
        .filter((iface) => iface.ip6 && iface.prefix6 === 64)
        .sort((a, b) => (a.ip6 < b.ip6 ? -1 : 1))[0];
      // DHCPv6 แจกแค่ที่อยู่และ DNS ส่วน Default Gateway มาจากประกาศของ Router เสมอ
      if (mode === 'dhcp') return { addr: dev.v6.lease || '', prefix: 64, gateway: router ? linkLocal(router.mac) : '', dns, link };
      if (!router) return { addr: '', prefix: 64, gateway: '', dns, link };
      return { addr: autoAddress(networkOf(router.ip6, 64), mac), prefix: 64, gateway: linkLocal(router.mac), dns, link };
    },

    /** ที่อยู่ IPv6 ทั้งหมดของทางเข้าออก (เครื่องปลายทางไม่ต้องระบุ iface) */
    addrs6(dev, iface) {
      if (NL.isHost(dev)) return dev.v6now ? [dev.v6now.addr, dev.v6now.link].filter(Boolean) : [];
      return iface && iface.ip6 ? [iface.ip6, linkLocal(iface.mac)] : [];
    },

    ifaces6(dev) {
      return dev.type === 'router' ? this.ifaces(dev).filter((x) => x.ip6) : [];
    },

    /** ที่อยู่ทั้งหมดของเครื่อง */
    ips6(dev) {
      return NL.isHost(dev) ? this.addrs6(dev) : this.ifaces6(dev).flatMap((x) => this.addrs6(dev, x));
    },

    /** กติกาของ OSPFv3 สำหรับ solveRoutes(): เพื่อนบ้านคุยกันด้วย Link-local จึงไม่ต้องอยู่ Prefix เดียวกัน */
    family6() {
      return {
        protocol: (dev) => dev.routing6 || '',
        address: (x) => x.ip6 || '',
        hop: (x) => linkLocal(x.mac),
        network: (x) => ({ dest: networkOf(x.ip6, x.prefix6), prefix: x.prefix6 }),
        rank: (addr) => (addr ? parse(addr).map((x) => x.toString(16).padStart(4, '0')).join('') : ''),
        issue: (_, mine, other) => {
          if (mine.area !== other.area) return `อยู่คนละ Area (ฝั่งนี้ ${mine.area} อีกฝั่ง ${other.area})`;
          return mine.passive || other.passive ? `${mine.passive ? 'พอร์ตฝั่งนี้' : 'พอร์ตอีกฝั่ง'}เป็น Passive` : '';
        },
        out: { learned: 'learned6', neighbors: 'neighbors6', strangers: 'strangers6', border: 'border6' },
      };
    },

    /** ตาราง Routing IPv6 ของ Router เรียงจาก Prefix ยาวไปสั้น แล้วตาม Distance  best = ทางที่ใช้จริง */
    routingTable6(dev) {
      const table = [];
      const ifaces = this.ifaces6(dev);
      const add = (row, iface, active) => table.push({ ...row, iface: iface || null, port: iface ? iface.port : -1, active: Boolean(active), distance: NL.DISTANCE[row.kind] });
      for (const x of ifaces) add({ kind: 'connected', dest: networkOf(x.ip6, x.prefix6), prefix: x.prefix6, via: '' }, x, x.link);
      dev.routes6.forEach((route, routeIndex) => {
        const iface = ifaces.find((x) => x.link && inside(route.via, x.ip6, x.prefix6));
        add({ kind: 'static', ...route, routeIndex }, iface, iface);
      });
      for (const route of dev.learned6 || []) {
        const iface = ifaces.find((x) => x.key === route.key);
        add(route, iface, iface && iface.link);
      }
      table.sort((a, b) => b.prefix - a.prefix || a.distance - b.distance);
      const used = new Set();
      for (const route of table) {
        const name = route.dest + '/' + route.prefix;
        route.best = route.active && !used.has(name);
        if (route.active) used.add(name);
      }
      return table;
    },

    /** คืน {port, vlan, iface, nextHop, src} หรือ null ถ้าไปไม่ได้ */
    route6(dev, dst) {
      if (NL.isHost(dev)) {
        const now = dev.v6now;
        if (!now) return null;
        if (isLinkLocal(dst)) return { port: 0, nextHop: dst, src: now.link };
        if (!now.addr) return null;
        if (inside(dst, now.addr, now.prefix)) return { port: 0, nextHop: dst, src: now.addr };
        return now.gateway ? { port: 0, nextHop: now.gateway, src: now.addr } : null;
      }
      const hit = this.routingTable6(dev).find((x) => x.active && inside(dst, x.dest, x.prefix));
      return hit ? { port: hit.port, vlan: hit.iface.vlan, iface: hit.iface, nextHop: hit.via || dst, src: hit.iface.ip6 } : null;
    },
  });

  /* ------------------------------------------------------------------ */
  /* Simulator                                                           */
  /* ------------------------------------------------------------------ */
  Object.assign(NL.Simulator.prototype, {
    /** at = {port, vlan} ทางที่ส่งออก */
    sendNdp(dev, at, dstMac, src, dst, ndp) {
      this.transmit(dev, at.port, { kind: 'NDP', vlan: at.vlan || undefined, src: dev.ports[at.port].mac, dst: dstMac, hops: 0, ip: { src, dst, ttl: 255 }, ndp });
    },

    /** เครื่องที่เพิ่งได้ที่อยู่อัตโนมัติถามหา Router ให้เห็น  ค่าคำนวณไว้แล้วใน computeV6() */
    announceV6() {
      const ids = [...(this.net.v6Changed || [])];
      if (this.net.v6Changed) this.net.v6Changed.clear();
      for (const id of ids) {
        const dev = this.net.devices.get(id);
        if (dev && dev.v6now) this.sendNdp(dev, { port: 0 }, ALL_ROUTERS, dev.v6now.link, 'ff02::2', { op: 'rs' });
      }
    },

    async resolveNdp(dev, at, target, src) {
      if (dev.arp.has(target)) return dev.arp.get(target);
      const waiting = this.waitFor(dev, (f) => f.kind === 'NDP' && f.ndp.op === 'na' && f.ndp.target === target);
      this.sendNdp(dev, at, solicitedMac(target), src, solicitedAddress(target), { op: 'ns', target, mac: dev.ports[at.port].mac });
      const reply = await waiting;
      return reply ? reply.ndp.mac : null;
    },

    async send6(dev, route, packet, onFail, delay) {
      const gen = this.generation;
      const own = dev.type === 'router' && isLinkLocal(route.nextHop) ? linkLocal(dev.ports[route.port].mac) : route.src;
      const mac = await this.resolveNdp(dev, route, route.nextHop, own);
      if (gen !== this.generation || !this.net.devices.has(dev.id)) return;
      if (mac) this.transmit(dev, route.port, { kind: 'ICMPV6', vlan: route.vlan || undefined, src: dev.ports[route.port].mac, dst: mac, hops: 0, ...packet }, delay);
      else if (onFail) onFail();
    },

    error6(dev, at, frame, type) {
      if (NL.isReply(frame) || frame.kind === 'DHCPV6') return;
      const back = this.net.route6(dev, frame.ip.src);
      if (!back) return;
      this.send6(dev, back, {
        ip: { src: at.ip6, dst: frame.ip.src, ttl: HOP_LIMIT },
        icmp: { type, seq: frame.icmp ? frame.icmp.seq : 0, pingId: NL.flowId(frame) },
      });
    },

    /** ตรวจกฎ ACL ของ IPv6 จากบนลงล่าง ใช้ “จำการสนทนา” และ “ทิ้งแบบไม่แจ้ง” ร่วมกับ IPv4 */
    checkAcl6(dev, at, frame) {
      const reply = NL.isReply(frame);
      if (dev.aclStateful && reply && dev.flows.get(NL.conversationId(frame)) === at.key) return { permit: true, known: true };
      const kind = frame.icmp ? 'icmp' : this.aclKind(frame);
      const index = dev.acl6.findIndex((rule) => (rule.port < 0 || (rule.port === at.port && (rule.vlan || 0) === at.vlan))
        && (rule.proto === 'any' || rule.proto === kind)
        && inside(frame.ip.src, rule.src, rule.srcPrefix)
        && inside(frame.ip.dst, rule.dst, rule.dstPrefix));
      const hint = reply && !dev.aclStateful ? ' แพ็กเก็ตนี้เป็นขากลับ ถ้าต้องการให้ผ่านเองให้เปิด “จำการสนทนา”' : '';
      if (index >= 0) return { permit: dev.acl6[index].action === 'permit', rule: `กฎ IPv6 ข้อ ${index + 1}`, hint };
      return { permit: dev.acl6Default === 'permit', rule: 'กฎสุดท้ายของ IPv6 (ที่เหลือทั้งหมด)', hint };
    },

    /** iface = ทางเข้าของ Router (เครื่องปลายทางไม่ต้องระบุ) */
    v6Receive(dev, inPort, frame, iface) {
      const at = iface || { port: inPort, vlan: 0, key: inPort + '.0', name: dev.ports[inPort].name };
      const mine = this.net.addrs6(dev, at);
      if (!mine.length) return { action: 'drop', note: 'ไม่ได้เปิดใช้ IPv6 จึงไม่สนใจ' };
      const { mac } = dev.ports[inPort];
      const learn = (ip, value) => {
        dev.arp.set(ip, value);
        this.emit('tables', { devId: dev.id });
      };
      if (frame.kind === 'NDP') {
        const q = frame.ndp;
        if (q.op === 'rs') {
          if (dev.type !== 'router') return { action: 'drop', note: 'คำถามนี้สำหรับ Router เท่านั้น' };
          const { ip6, prefix6 } = at;
          this.sendNdp(dev, at, frame.src, linkLocal(mac), frame.ip.src, { op: 'ra', network: networkOf(ip6, prefix6), prefix: prefix6 });
          return { action: 'accept', note: `ตอบว่าวงนี้ใช้ Prefix ${networkOf(ip6, prefix6)}/${prefix6}` };
        }
        if (q.op === 'ra') {
          const now = dev.v6now;
          return { action: 'accept', note: now && now.addr ? `นำ Prefix ${q.network}/${q.prefix} มาต่อกับเลขจาก MAC ได้ที่อยู่ ${now.addr}` : 'ได้ Prefix จาก Router แล้ว' };
        }
        if (q.op === 'ns') {
          if (!mine.includes(q.target)) return { action: 'drop', note: `NDP ถามหา ${q.target} ซึ่งไม่ใช่ของเครื่องนี้` };
          learn(frame.ip.src, q.mac);
          this.sendNdp(dev, at, frame.src, q.target, frame.ip.src, { op: 'na', target: q.target, mac });
          return { action: 'accept', note: `ที่อยู่ตรงกับเครื่องนี้ จึงตอบ MAC ${mac} กลับ` };
        }
        learn(q.target, q.mac);
        this.resolveWaits(dev, frame);
        return { action: 'accept', note: `ได้คำตอบ NDP: ${q.target} = ${q.mac}` };
      }

      if (frame.routing) return dev.type === 'router' ? this.routing6Receive(dev, at, frame) : { action: 'drop', note: 'ประกาศเส้นทางนี้สำหรับ Router เท่านั้น' };
      const all = this.net.ips6(dev);
      if (frame.kind === 'DHCPV6' && (NL.isHost(dev) || frame.ip.dst === DHCP_GROUP)) return this.dhcp6Receive(dev, at, frame);
      let known = false;
      if (dev.type === 'router') {
        const verdict = this.checkAcl6(dev, at, frame);
        if (!verdict.permit) {
          if (!dev.aclSilent) this.error6(dev, at, frame, 'admin-prohibited');
          return { action: 'drop', note: `ACL ${verdict.rule} ไม่อนุญาตให้ผ่าน (${frame.ip.src} → ${frame.ip.dst})${dev.aclSilent ? ' และทิ้งแบบไม่แจ้งต้นทาง' : ''}${verdict.hint || ''}` };
        }
        known = Boolean(verdict.known);
      }
      if (all.includes(frame.ip.dst)) {
        if (frame.tcp) return NL.isHost(dev) ? this.tcpReceive(dev, frame) : { action: 'drop', note: 'Router ไม่ได้เปิดบริการนี้' };
        if (frame.kind === 'DHCPV6') return this.relayBack6(dev, frame);
        if (frame.kind === 'DNS') return NL.isHost(dev) ? this.dnsReceive(dev, frame) : { action: 'drop', note: 'Router ไม่ได้เปิดบริการนี้' };
        if (frame.icmp.type !== 'echo-request') {
          this.resolveWaits(dev, frame);
          return { action: 'accept', note: `ได้รับ ${NL.ICMP_NAMES[frame.icmp.type]} จาก ${frame.ip.src}` };
        }
        const local = isLinkLocal(frame.ip.src);
        const back = local ? { port: at.port, vlan: at.vlan, nextHop: frame.ip.src, src: linkLocal(mac) } : this.net.route6(dev, frame.ip.src);
        if (!back) return { action: 'drop', note: `ได้รับ Echo Request แต่ไม่รู้เส้นทางกลับไปหา ${frame.ip.src}` };
        this.send6(dev, back, {
          ip: { src: frame.ip.dst, dst: frame.ip.src, ttl: HOP_LIMIT },
          icmp: { type: 'echo-reply', seq: frame.icmp.seq, pingId: frame.icmp.pingId },
        });
        return { action: 'accept', note: 'ได้รับ Echo Request จึงตอบกลับด้วย Echo Reply' };
      }
      if (dev.type !== 'router') return { action: 'drop', note: `ปลายทาง ${frame.ip.dst} ไม่ใช่ของเครื่องนี้` };
      if (isLinkLocal(frame.ip.dst) || isLinkLocal(frame.ip.src)) return { action: 'drop', note: 'ที่อยู่ Link-local (fe80::) ใช้ได้ในวงเดียวกันเท่านั้น Router ไม่ส่งต่อ' };
      if (frame.ip.ttl <= 1) {
        this.error6(dev, at, frame, 'time-exceeded');
        return { action: 'drop', note: 'Hop Limit เหลือ 0 จึงทิ้งและแจ้ง Time Exceeded กลับไป' };
      }
      const route = this.net.route6(dev, frame.ip.dst);
      if (!route) {
        this.error6(dev, at, frame, 'net-unreachable');
        return { action: 'drop', note: `ไม่มีเส้นทาง IPv6 ไป ${frame.ip.dst} จึงแจ้ง Network Unreachable กลับไป` };
      }
      const zone = this.checkZone(dev, at, route.iface, frame);
      if (!zone.permit) return { action: 'drop', note: `Firewall: ${zone.why}` };
      const packet = NL.packetOf(frame);
      packet.ip.ttl--;
      if (!NL.isReply(frame)) this.remember(dev.flows, NL.conversationId(frame), route.iface.key);
      this.send6(dev, route, packet, () => this.error6(dev, at, frame, 'host-unreachable'));
      return { action: 'forward', note: `${known ? 'เป็นคำตอบของการสนทนาที่ ACL อนุญาตไว้แล้ว • ' : ''}${zone.why ? `Firewall: ${zone.why} • ` : ''}เลือกออกพอร์ต ${route.iface.name} • Hop Limit ${frame.ip.ttl} → ${frame.ip.ttl - 1} • ไม่ต้องทำ NAT` };
    },

    /* ---------- OSPFv3 ---------- */
    sendRouting6(dev, iface, routing, delay) {
      this.transmit(dev, iface.port, {
        kind: 'OSPF', vlan: iface.vlan || undefined, src: iface.mac, dst: OSPF_MAC, hops: 0,
        ip: { src: linkLocal(iface.mac), dst: OSPF_GROUP, ttl: 1 },
        routing,
      }, delay);
    },

    /** เฟรมมีไว้ให้เห็นว่าแลกอะไรกัน ผลคำนวณไว้แล้วใน computeRouting() */
    announceRoutes6(dev) {
      if (!dev.routing6 || !dev.neighbors6.length) return;
      const table = this.net.routingTable6(dev).filter((x) => x.active && x.kind !== 'static');
      const short = (x) => ({ dest: x.dest, prefix: x.prefix, metric: x.kind === 'connected' ? x.iface.cost : x.metric });
      for (const iface of this.net.ifaces6(dev).filter((x) => dev.neighbors6.some((n) => n.key === x.key))) {
        const lsa = { op: 'lsa', origin: dev.name, originId: dev.id, version: this.announced, area: iface.area };
        this.sendRouting6(dev, iface, { op: 'hello', routes: [], area: iface.area });
        this.sendRouting6(dev, iface, { ...lsa, routes: table.filter((x) => x.kind === 'connected' && x.iface.area === iface.area).map(short) }, 2);
        if (dev.border6) this.sendRouting6(dev, iface, { ...lsa, op: 'summary', routes: table.filter((x) => x.iface.area !== iface.area && !(iface.area === 0 && x.inter)).map(short) }, 3);
      }
    },

    routing6Receive(dev, at, frame) {
      if (!dev.routing6) return { action: 'drop', note: 'Router นี้ไม่ได้เปิด OSPFv3 จึงไม่สนใจ' };
      if (!dev.neighbors6.some((x) => x.key === at.key && x.ip === frame.ip.src)) return { action: 'drop', note: `${frame.ip.src} ไม่ใช่เพื่อนบ้าน OSPFv3 ทางพอร์ต ${at.name} (ตรวจ Area และ Passive)` };
      const { op, origin, originId, version, area } = frame.routing;
      if (op === 'hello') return { action: 'accept', note: `รู้จัก ${frame.ip.src} เป็นเพื่อนบ้าน OSPFv3 ทางพอร์ต ${at.name}` };
      const key = ['six', dev.id, originId, version, area, op].join('|');
      if (originId === dev.id || this.seenLsa.has(key)) return { action: 'drop', note: `มีข้อมูลของ ${origin} ชุดนี้แล้ว จึงไม่ส่งต่อซ้ำ` };
      this.seenLsa.add(key);
      const others = this.net.ifaces6(dev).filter((x) => x.key !== at.key && x.area === area && dev.neighbors6.some((n) => n.key === x.key));
      for (const iface of others) this.sendRouting6(dev, iface, frame.routing);
      return { action: 'accept', note: `จดวง IPv6 ที่ได้จาก ${origin}${others.length ? ` แล้วส่งต่อให้เพื่อนบ้านอีก ${others.length} ทาง` : ''}` };
    },

    /* ---------- DHCPv6 ---------- */
    dhcp6Receive(dev, at, frame) {
      const q = frame.dhcp6;
      if (dev.type === 'router') {
        if (!at.helper6) return { action: 'drop', note: `พอร์ต ${at.name} ไม่ได้ตั้ง DHCPv6 Relay` };
        const route = this.net.route6(dev, at.helper6);
        if (!route) return { action: 'drop', note: `ไม่มีเส้นทาง IPv6 ไปหา DHCPv6 Server ${at.helper6}` };
        this.remember(dev.flows, q.xid, route.iface.key);
        this.send6(dev, route, { kind: 'DHCPV6', ip: { src: at.ip6, dst: at.helper6, ttl: HOP_LIMIT }, dhcp6: { ...q, relay: at.ip6 } });
        return { action: 'forward', note: `DHCPv6 Relay ส่งคำขอต่อไปหา Server ${at.helper6} พร้อมแจ้งว่ามาจากวงของ ${at.ip6}` };
      }
      if (['advertise', 'reply'].includes(q.op)) {
        if (q.chaddr !== dev.ports[0].mac) return { action: 'drop', note: 'คำตอบ DHCPv6 นี้ไม่ใช่ของเครื่องนี้' };
        this.resolveWaits(dev, frame);
        return { action: 'accept', note: q.op === 'advertise' ? `Server เสนอที่อยู่ ${q.addr} ให้` : q.addr ? `Server ยืนยันให้ใช้ ${q.addr}` : 'Server ปฏิเสธคำขอ' };
      }
      const service = dev.type === 'server' ? dev.services.dhcp6 : null;
      if (!service || !service.on) return { action: 'drop', note: 'เครื่องนี้ไม่ได้เปิดบริการ DHCPv6 จึงไม่ตอบ' };
      const me = dev.v6now.addr;
      if (!me) return { action: 'drop', note: 'Server ยังไม่มีที่อยู่ IPv6 จึงให้บริการ DHCPv6 ไม่ได้' };
      if (q.op === 'release') {
        if (service.leases[q.chaddr] !== q.addr) return { action: 'drop', note: 'ไม่มีรายการเช่าที่อยู่นี้' };
        delete service.leases[q.chaddr];
        this.net.emit('change', { what: 'lease', id: dev.id });
        return { action: 'accept', note: `รับที่อยู่ ${q.addr} คืนเข้าช่วงแจก` };
      }
      if (q.op === 'request' && q.serverId !== me) {
        dev.offers6.delete(q.chaddr);
        return { action: 'drop', note: `เครื่องลูกเลือก Server ${q.serverId} จึงยกเลิกข้อเสนอของตัวเอง` };
      }
      const pool = service.pools.find((x) => inside(q.relay || me, x.start, 64));
      if (!pool) return { action: 'drop', note: `ไม่มีช่วงแจกสำหรับวงของ ${q.relay || me}` };
      let addr = '';
      if (q.op === 'solicit') {
        addr = this.pick6(dev, pool, q.chaddr, q.relay);
        if (!addr) return { action: 'drop', note: `ที่อยู่ในช่วง ${pool.start} ถึง ${pool.end} ถูกแจกหมดแล้ว` };
        dev.offers6.set(q.chaddr, addr);
      } else {
        const offered = dev.offers6.get(q.chaddr) || service.leases[q.chaddr];
        if (offered === q.addr) addr = q.addr;
        dev.offers6.delete(q.chaddr);
        if (addr) {
          service.leases[q.chaddr] = addr;
          this.net.emit('change', { what: 'lease', id: dev.id });
        }
      }
      const answer = { kind: 'DHCPV6', dhcp6: { op: q.op === 'solicit' ? 'advertise' : 'reply', xid: q.xid, chaddr: q.chaddr, addr, dns: pool.dns, serverId: me, relay: q.relay } };
      const note = q.op === 'solicit' ? `เสนอที่อยู่ ${addr}` : addr ? `บันทึกการเช่าและยืนยัน ${addr}` : 'ปฏิเสธ เพราะที่อยู่ที่ขอไม่ตรงกับที่เสนอ';
      if (q.relay) {
        const route = this.net.route6(dev, q.relay);
        if (!route) return { action: 'drop', note: `ไม่รู้เส้นทางกลับไปหา Relay ${q.relay} ให้ตั้ง Default Gateway ของ IPv6 ที่ Server` };
        this.send6(dev, route, { ...answer, ip: { src: me, dst: q.relay, ttl: HOP_LIMIT } });
        return { action: 'accept', note: `${note} ส่งกลับผ่าน Relay ${q.relay}` };
      }
      this.transmit(dev, 0, { ...answer, src: dev.ports[0].mac, dst: frame.src, hops: 0, ip: { src: dev.v6now.link, dst: frame.ip.src, ttl: 1 } });
      return { action: 'accept', note };
    },

    /** เลือกที่อยู่ว่างจากช่วงแจก (เครื่องเดิมได้ที่อยู่เดิม) */
    pick6(dev, pool, mac, relay) {
      const { leases } = dev.services.dhcp6;
      const words = parse(pool.start);
      const taken = new Set([dev.v6now.addr, relay]);
      for (const [owner, addr] of [...Object.entries(leases), ...dev.offers6]) if (owner !== mac) taken.add(addr);
      const old = leases[mac];
      if (old && inside(old, pool.start, 112) && tail(old) >= tail(pool.start) && tail(old) <= tail(pool.end) && !taken.has(old)) return old;
      for (let n = tail(pool.start); n <= tail(pool.end); n++) {
        const addr = format([...words.slice(0, 7), n]);
        if (!taken.has(addr)) return addr;
      }
      return '';
    },

    /** คำตอบจาก Server กลับมาถึง Relay: ส่งต่อให้เครื่องลูกในวงนั้น */
    relayBack6(dev, frame) {
      const q = frame.dhcp6;
      const iface = this.net.ifaces6(dev).find((x) => x.ip6 === q.relay);
      if (!iface || !NL.isReply(frame)) return { action: 'drop', note: 'ไม่พบพอร์ตของ DHCPv6 Relay นี้แล้ว' };
      this.transmit(dev, iface.port, { kind: 'DHCPV6', vlan: iface.vlan || undefined, src: iface.mac, dst: q.chaddr, hops: 0, ip: { src: linkLocal(iface.mac), dst: linkLocal(q.chaddr), ttl: 1 }, dhcp6: q });
      return { action: 'forward', note: `DHCPv6 Relay ส่งคำตอบต่อให้เครื่องลูกทางพอร์ต ${iface.name}` };
    },

    setLease6(dev, lease, leaseDns) {
      const { mode, addr, prefix, gateway, dns } = dev.v6;
      dev.v6 = { mode, addr, prefix, gateway, ...(dns ? { dns } : {}), ...(lease ? { lease } : {}), ...(leaseDns ? { leaseDns } : {}) };
      for (const d of this.net.devices.values()) d.arp.delete(lease);
      this.net.emit('change', { what: 'lease', id: dev.id });
    },

    /** ขอที่อยู่จาก DHCPv6 คืน 'ok' | 'failed' | 'cancelled' | 'nolink' | 'busy' */
    async dhcp6Request(dev) {
      if (dev.dhcp6Busy) return 'busy';
      if (!this.net.isUp(dev.ports[0])) return 'nolink';
      const gen = this.generation;
      const { mac, link } = dev.ports[0];
      const stopped = () => gen !== this.generation || this.net.devices.get(dev.id) !== dev || dev.v6.mode !== 'dhcp';
      dev.dhcp6Busy = true;
      dev.dhcp6Tried = link;
      try {
        if (dev.v6.lease) this.setLease6(dev, '', '');
        for (let attempt = 0; attempt < 2; attempt++) {
          const xid = Math.random().toString(36).slice(2, 8);
          const send = (dhcp6) => this.transmit(dev, 0, { kind: 'DHCPV6', src: mac, dst: DHCP_MAC, hops: 0, ip: { src: linkLocal(mac), dst: DHCP_GROUP, ttl: 1 }, dhcp6: { xid, chaddr: mac, relay: '', ...dhcp6 } });
          const answer = (op) => this.waitFor(dev, (f) => f.kind === 'DHCPV6' && f.dhcp6.xid === xid && f.dhcp6.op === op, PING_TICKS);
          const offerWait = answer('advertise');
          send({ op: 'solicit' });
          const offer = await offerWait;
          if (stopped()) return 'cancelled';
          if (!offer) continue;
          const replyWait = answer('reply');
          send({ op: 'request', addr: offer.dhcp6.addr, serverId: offer.dhcp6.serverId });
          const reply = await replyWait;
          if (stopped()) return 'cancelled';
          if (!reply || !reply.dhcp6.addr) continue;
          this.setLease6(dev, reply.dhcp6.addr, reply.dhcp6.dns);
          return 'ok';
        }
        return 'failed';
      } finally {
        dev.dhcp6Busy = false;
        if (gen !== this.generation) dev.dhcp6Tried = null;
      }
    },

    /** คืนที่อยู่ให้ Server */
    async dhcp6Release(dev) {
      const { lease } = dev.v6;
      if (!lease) return;
      const { mac, link } = dev.ports[0];
      dev.dhcp6Tried = link;
      this.transmit(dev, 0, { kind: 'DHCPV6', src: mac, dst: DHCP_MAC, hops: 0, ip: { src: linkLocal(mac), dst: DHCP_GROUP, ttl: 1 }, dhcp6: { op: 'release', xid: Math.random().toString(36).slice(2, 8), chaddr: mac, addr: lease, relay: '' } });
      this.setLease6(dev, '', '');
    },

    /** เครื่องที่ตั้งรับที่อยู่จาก DHCPv6 ขอเองเมื่อเพิ่งต่อสาย */
    autoDhcp6() {
      for (const dev of [...this.net.devices.values()]) {
        if (!NL.isHost(dev) || dev.v6.mode !== 'dhcp' || dev.dhcp6Busy) continue;
        const link = this.net.isUp(dev.ports[0]) ? dev.ports[0].link : null;
        if (!link) dev.dhcp6Tried = null;
        else if (dev.dhcp6Tried !== link && !dev.v6.lease) this.dhcp6Request(dev);
      }
    },

    async ping6Once(dev, target, seq, pingId, ttl) {
      const gen = this.generation;
      const cancelled = { ok: false, text: 'ยกเลิก (รีเซ็ตการจำลอง)', cancelled: true };
      const general = (why) => ({ ok: false, failed: true, text: `PING: transmit failed. General failure. (${why})` });
      const isHost = NL.isHost(dev);
      if (isHost ? !dev.v6now : !this.net.ifaces6(dev).length) return general('เครื่องนี้ยังไม่ได้เปิด IPv6');
      if (!isHost && isLinkLocal(target)) return general('ที่อยู่ fe80:: ต้องระบุพอร์ต ให้ใช้ที่อยู่อื่นของปลายทางแทน');
      if (this.net.ips6(dev).includes(target)) return { ok: true, text: `Reply from ${target}: time<1ms`, from: target, type: 'echo-reply' };
      if (dev.ports.every((p) => !this.net.isUp(p))) return general('ยังไม่ได้เชื่อมต่อเครือข่าย หรือพอร์ตปิดอยู่');
      const route = this.net.route6(dev, target);
      if (!route && !isHost) return general('ไม่มีเส้นทาง IPv6 ไปปลายทาง');
      if (!route) return general(dev.v6now.addr ? 'ปลายทางอยู่ต่างวง และไม่มี Default Gateway' : 'มีแค่ที่อยู่ Link-local ยังไม่ได้ Prefix จาก Router');
      const mac = await this.resolveNdp(dev, route, route.nextHop, !isHost && isLinkLocal(route.nextHop) ? linkLocal(dev.ports[route.port].mac) : route.src);
      if (gen !== this.generation) return cancelled;
      if (!mac) return { ok: false, failed: true, text: 'Destination host unreachable.' };
      const waiting = this.waitFor(dev, (f) => f.kind === 'ICMPV6' && f.icmp.type !== 'echo-request' && f.icmp.pingId === pingId && f.icmp.seq === seq, PING_TICKS);
      if (!isHost) this.remember(dev.flows, pingId, route.iface.key);
      this.transmit(dev, route.port, {
        kind: 'ICMPV6', vlan: route.vlan || undefined, src: dev.ports[route.port].mac, dst: mac, hops: 0,
        ip: { src: route.src, dst: target, ttl: ttl || HOP_LIMIT },
        icmp: { type: 'echo-request', seq, pingId },
      });
      const reply = await waiting;
      if (gen !== this.generation) return cancelled;
      if (!reply) return { ok: false, text: 'Request timed out.' };
      const from = reply.ip.src;
      const { type } = reply.icmp;
      if (type === 'echo-reply') return { ok: true, text: `Reply from ${from}: time<1ms`, from, type };
      const reason = {
        'time-exceeded': 'Hop limit expired in transit.',
        'net-unreachable': 'Destination net unreachable.',
        'host-unreachable': 'Destination host unreachable.',
        'admin-prohibited': 'Destination net unreachable. (ถูก ACL ของ Router ปฏิเสธ)',
      }[type];
      return { ok: false, text: `Reply from ${from}: ${reason}`, from, type };
    },
  });
})();
