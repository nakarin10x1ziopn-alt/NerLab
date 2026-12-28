/*
 * NetLab - ชั้นสายและ Switch (NL.L2)
 * สาย (ทองแดง/ไฟเบอร์ ความยาว ความเร็ว Duplex), PoE, Voice VLAN, STP แยกตาม VLAN, Guard ต่าง ๆ, Storm Control, RA Guard และ CDP/LLDP
 * ต่อเติม Network และ Simulator จาก engine.js  โหลดต่อจาก devices.js  ไม่ยุ่งกับ DOM และหน้าผู้สอนโหลดด้วย
 *
 * ค่าเริ่มต้นทุกตัวให้ผลเหมือนก่อนมีไฟล์นี้ แล็บเก่าจึงเปิดได้และทำงานเหมือนเดิม
 */
(() => {
  'use strict';

  const NL = window.NL;

  /* ------------------------------------------------------------------ */
  /* ค่าคงที่                                                            */
  /* ------------------------------------------------------------------ */
  const CABLES = ['auto', 'straight', 'cross', 'fiber']; // ต้องตรงกับ CABLES ใน server.py
  const CABLE_TEXT = { auto: 'ทองแดง เลือกหัวให้อัตโนมัติ', straight: 'ทองแดง สายตรง', cross: 'ทองแดง สายไขว้', fiber: 'ไฟเบอร์' };
  const LENGTH = 10;            // เมตร ค่าเริ่มต้นของสาย
  const LENGTH_MAX = 20000;     // เมตร ต้องตรงกับ server.py
  const COPPER_MAX = 100;       // เกินนี้สัญญาณเริ่มเพี้ยน
  const COPPER_DEAD = 150;      // เกินนี้ไม่มีสัญญาณเลย
  const FIBER_MAX = 10000;
  const LONG_LOSS = 25;         // ข้อมูลที่เสียเมื่อสายทองแดงยาวเกิน (%)
  const DUPLEX_LOSS = 10;       // ข้อมูลที่เสียเมื่อ Duplex ไม่ตรงกัน (%)
  const SPEEDS = ['auto', 10, 100, 1000];
  const DUPLEXES = ['auto', 'full', 'half'];
  const COST = { 10: 100, 100: 19, 1000: 4 }; // STP Cost ตามความเร็วของสาย
  const BUNDLE_COST = { 10: [100, 100, 56, 47, 41], 100: [19, 19, 12, 9, 8], 1000: [4, 4, 3, 3, 3] }; // รวม 1 ถึง 4 สาย
  const POE_BUDGET = 120;       // วัตต์
  const POE_MAX = 740;
  const AP_WATTS = 13;
  const STORM_TICKS = 10;       // ช่วงที่ใช้นับเฟรมของ Storm Control
  const STORM_MAX = 1000;
  const COST_MAX = 200000;
  const PRIORITY = 32768;
  const CDP_MAC = { cdp: '01:00:0c:cc:cc:cc', lldp: '01:80:c2:00:00:0e' };

  /* ------------------------------------------------------------------ */
  /* ค่าของพอร์ต: [ชื่อ, ค่าเริ่มต้น, ตรวจค่า, ใช้กับ]                          */
  /* ------------------------------------------------------------------ */
  const whole = (min, max, fallback) => (v) => (Number.isInteger(v) && v >= min && v <= max ? v : fallback);
  const oneOf = (list) => (v) => (list.includes(v) ? v : list[0]);
  const flag = (fallback) => (v) => (typeof v === 'boolean' ? v : fallback);
  const FIELDS = [
    ['speed', 'auto', oneOf(SPEEDS), 'both'],
    ['duplex', 'auto', oneOf(DUPLEXES), 'both'],
    ['cdp', true, flag(true), 'both'],
    ['lldp', true, flag(true), 'both'],
    ['mdix', true, flag(true), 'switch'],
    ['poe', true, flag(true), 'switch'],
    ['voice', 0, whole(1, 4094, 0), 'switch'],
    ['fast', false, flag(false), 'switch'],          // PortFast (Edge)
    ['bpduGuard', false, flag(false), 'switch'],
    ['bpduFilter', false, flag(false), 'switch'],    // ไม่ส่งและไม่ฟัง BPDU
    ['stpGuard', '', oneOf(['', 'root', 'loop']), 'switch'],
    ['stpCost', 0, whole(1, COST_MAX, 0), 'switch'], // 0 = ตามความเร็วของสาย
    ['storm', 0, whole(1, STORM_MAX, 0), 'switch'],  // 0 = ไม่จำกัด
    ['stormAction', 'drop', oneOf(['drop', 'shutdown']), 'switch'],
    ['raGuard', false, flag(false), 'switch'],
  ];
  const fieldsOf = (dev) => FIELDS.filter((x) => dev.type === 'switch' || (dev.type === 'router' && x[3] === 'both'));

  const isManaged = (dev) => dev.type === 'switch' || dev.type === 'router';
  const isPhone = (dev) => dev.type === 'pc' && dev.model === 'ipphone';
  /** กำลังไฟที่อุปกรณ์ใช้เมื่อรับไฟจากสาย LAN  0 = ใช้ PoE ไม่ได้ */
  const wattsOf = (dev) => (NL.modelOf(dev) || {}).watts || (dev.type === 'ap' ? AP_WATTS : 0);
  const givesPower = (dev) => dev.type === 'switch' && dev.model !== 'bridge';

  function vlanPriorities(src) {
    const found = new Map();
    for (const x of Array.isArray(src) ? src : []) {
      if (!x || !NL.wholeIn(x.vlan, 1, 4094) || !validPriority(x.priority)) continue;
      found.set(Number(x.vlan), Number(x.priority));
    }
    return [...found].sort((a, b) => a[0] - b[0]).slice(0, NL.LIST_MAX).map(([vlan, priority]) => ({ vlan, priority }));
  }
  const validPriority = (v) => NL.wholeIn(v, 0, 61440) && Number(v) % 4096 === 0;

  function applySettings(dev, src) {
    if (wattsOf(dev)) dev.power = src.power === 'poe' ? 'poe' : 'adapter';
    if (!isManaged(dev)) return;
    dev.cdp = src.cdp !== false;
    dev.lldp = src.lldp === true;
    dev.ports.forEach((port, i) => {
      const saved = (src.ports && src.ports[i]) || {};
      for (const [key, , read] of fieldsOf(dev)) port[key] = read(saved[key]);
      if (port.speed === 1000 && port.duplex === 'half') port.duplex = 'auto'; // 1000 Mbps ไม่มี Half Duplex
      if (!port.errors) port.errors = { crc: 0, late: 0 };                     // ตัวนับ ไม่บันทึกลงไฟล์
      if (dev.type === 'switch') {
        if (!port.roles) Object.assign(port, { roles: {}, heard: null, stpIssue: '' });
        if (!port.stormSeen) port.stormSeen = { from: 0, count: 0, dropped: 0 };
      }
    });
    if (dev.type !== 'switch') return;
    dev.stpVlans = vlanPriorities(src.stpVlans);
    dev.poeBudget = whole(0, POE_MAX, POE_BUDGET)(src.poeBudget);
  }

  /** ค่าระดับเครื่องส่งออกทุกครั้ง เพราะห้องเรียนร่วมไม่ส่งชื่อค่าที่หายไป */
  function exportSettings(dev) {
    return {
      ...(wattsOf(dev) ? { power: dev.power } : {}),
      ...(isManaged(dev) ? { cdp: dev.cdp, lldp: dev.lldp } : {}),
      ...(dev.type === 'switch' ? { stpVlans: dev.stpVlans.map((x) => ({ ...x })), poeBudget: dev.poeBudget } : {}),
    };
  }

  /** เฉพาะค่าที่ต่างจากค่าเริ่มต้น */
  function exportPort(dev, port) {
    const out = {};
    for (const [key, normal] of fieldsOf(dev)) if (port[key] !== normal) out[key] = port[key];
    return out;
  }

  /* ---------- สาย ---------- */
  /** ชนิดและความยาวของสาย มีเฉพาะค่าที่ต่างจากค่าเริ่มต้น */
  function cableSettings(src) {
    const out = {};
    if (src && CABLES.includes(src.cable) && src.cable !== 'auto') out.cable = src.cable;
    if (src && Number.isInteger(src.length) && src.length >= 1 && src.length <= LENGTH_MAX && src.length !== LENGTH) out.length = src.length;
    return out;
  }

  function setCable(link, src) {
    delete link.cable;
    delete link.length;
    return Object.assign(link, cableSettings(src));
  }

  const isConverter = (dev) => dev.model === 'converter';
  const isRealHub = (dev) => dev.type === 'hub' && !isConverter(dev);
  const hasFiber = (dev) => isManaged(dev) || isConverter(dev);
  /** Switch และ Hub สลับคู่สายไว้ข้างในแล้ว จึงต่อกับเครื่องทั่วไปด้วยสายตรง */
  const crossedInside = (dev) => dev.type === 'switch' || dev.type === 'hub';

  /** ตกลงความเร็วและ Duplex  คืน {fault} หรือ {speed, duplex: [ฝั่ง a, ฝั่ง b]} */
  function negotiate(ends) {
    const caps = ends.map(({ dev, port }) => {
      const speed = port.speed || 'auto';
      const duplex = isRealHub(dev) ? 'half' : port.duplex || 'auto';
      return { speed, duplex, max: isRealHub(dev) ? 100 : 1000, talks: !isRealHub(dev) && (speed === 'auto' || duplex === 'auto') };
    });
    const [a, b] = caps;
    const label = (i) => ends[i].dev.name;
    if (a.speed !== 'auto' && b.speed !== 'auto' && a.speed !== b.speed) return { fault: `ความเร็วไม่ตรงกัน (${label(0)} ${a.speed} กับ ${label(1)} ${b.speed} Mbps)` };
    const fixed = a.speed !== 'auto' ? a.speed : b.speed !== 'auto' ? b.speed : 0;
    const max = Math.min(a.max, b.max);
    if (fixed > max) return { fault: `${label(a.max < b.max ? 0 : 1)} รองรับสูงสุด ${max} Mbps แต่อีกด้านตั้งไว้ ${fixed}` };
    const speed = fixed || (a.duplex === 'half' || b.duplex === 'half' ? Math.min(max, 100) : max);
    const duplex = caps.map((me, i) => {
      const other = caps[1 - i];
      if (me.duplex !== 'auto') return me.duplex;
      if (!other.talks) return speed >= 1000 ? 'full' : 'half'; // อีกฝั่งไม่บอกอะไร มาตรฐานให้เดาว่า Half
      return other.duplex === 'auto' ? 'full' : other.duplex;
    });
    return { fault: '', speed, duplex };
  }

  /** ผลตรวจสาย: {fault: ใช้ไม่ได้เพราะ, flaw: ข้อมูลเสียกี่ %, why, speed, duplex} */
  function inspectCable(link, ends) {
    const bad = (fault) => ({ fault, flaw: 0, why: '', speed: 0, duplex: ['', ''] });
    const kind = link.cable || 'auto';
    const length = link.length || LENGTH;
    const dark = ends.find((x) => x.dev.dark);
    if (dark) return bad(`${dark.dev.name} ไม่มีไฟเลี้ยง: ${dark.dev.dark}`);
    if (kind === 'fiber') {
      const none = ends.find((x) => !hasFiber(x.dev));
      if (none) return bad(`${none.dev.name} ไม่มีช่องไฟเบอร์ ใช้สายทองแดง หรือคั่นด้วย Media Converter`);
      if (length > FIBER_MAX) return bad(`ไฟเบอร์ยาว ${length} เมตร เกิน ${FIBER_MAX} เมตร จึงไม่มีสัญญาณ`);
    } else {
      if (length > COPPER_DEAD) return bad(`สายทองแดงยาว ${length} เมตร จึงไม่มีสัญญาณ (ไม่ควรเกิน ${COPPER_MAX} เมตร)`);
      const alike = crossedInside(ends[0].dev) === crossedInside(ends[1].dev);
      const smart = ends.some((x) => x.dev.type === 'switch' && x.port.mdix);
      if (kind !== 'auto' && !smart && kind !== (alike ? 'cross' : 'straight')) {
        return bad(`${ends[0].dev.name} กับ ${ends[1].dev.name} ต้องใช้สาย${alike ? 'ไขว้' : 'ตรง'} และไม่มีฝั่งไหนสลับคู่สายให้เอง (Auto-MDIX)`);
      }
    }
    const deal = negotiate(ends);
    if (deal.fault) return bad(deal.fault);
    const { speed, duplex } = deal;
    if (kind !== 'fiber' && length > COPPER_MAX) return { fault: '', flaw: LONG_LOSS, why: `สายทองแดงยาว ${length} เมตร เกิน ${COPPER_MAX} เมตร ข้อมูลบางส่วนจึงเสีย`, speed, duplex };
    if (duplex[0] !== duplex[1]) return { fault: '', flaw: DUPLEX_LOSS, why: `Duplex ไม่ตรงกัน (${ends.map((x, i) => `${x.dev.name} ${duplex[i]}`).join(', ')}) ข้อมูลบางส่วนจึงชนกัน`, speed, duplex };
    return { fault: '', flaw: 0, why: '', speed, duplex };
  }

  /* ------------------------------------------------------------------ */
  /* Network                                                             */
  /* ------------------------------------------------------------------ */
  function compareKeys(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  }

  const TRIP_TEXT = {
    security: 'ถูกปิดเพราะผิดกฎ Port Security',
    bpdu: 'ถูก BPDU Guard ปิด เพราะมี Switch มาต่อ',
    storm: 'ถูก Storm Control ปิด เพราะ Broadcast มากเกินกำหนด',
  };

  Object.assign(NL.Network.prototype, {
    endsOf(link) {
      return [link.a, link.b].map((x) => {
        const dev = this.devices.get(x.dev);
        return { dev, index: x.port, port: dev.ports[x.port] };
      });
    },

    /** ตั้งชนิดหรือความยาวของสาย  values = {cable, length} */
    updateCable(id, values) {
      const link = this.links.get(id);
      if (!link || link.wireless) return;
      setCable(link, { cable: link.cable, length: link.length, ...values });
      this.emit('change', { what: 'link-update', id });
    },

    /* ---------- PoE: Switch จ่ายไฟให้อุปกรณ์ที่ตั้งให้รับไฟจากสาย ---------- */
    computePower() {
      for (const dev of this.devices.values()) {
        dev.dark = '';
        if (dev.type !== 'switch') continue;
        dev.poeUsed = 0;
        for (const port of dev.ports) port.watts = 0;
      }
      const hungry = [...this.devices.values()].filter((d) => d.power === 'poe' && wattsOf(d));
      const queue = [];
      for (const dev of hungry) {
        const peer = this.peer(dev.id, 0);
        if (!peer) dev.dark = 'ยังไม่ได้ต่อสายเข้า Switch ที่จ่ายไฟได้';
        else if (!givesPower(peer.dev)) dev.dark = `${peer.dev.name} จ่ายไฟผ่านสายไม่ได้`;
        else {
          const port = peer.dev.ports[peer.port];
          if (this.isClosed(port)) dev.dark = `พอร์ต ${port.name} ของ ${peer.dev.name} ปิดอยู่`;
          else if (!port.poe) dev.dark = `พอร์ต ${port.name} ของ ${peer.dev.name} ปิดการจ่ายไฟไว้`;
          else if (peer.link.cable === 'fiber') dev.dark = 'ไฟเบอร์ส่งไฟไม่ได้';
          else if ((peer.link.length || LENGTH) > COPPER_MAX) dev.dark = `สายยาวเกิน ${COPPER_MAX} เมตร ไฟไปไม่ถึง`;
          else queue.push({ dev, sw: peer.dev, port, index: peer.port });
        }
      }
      // ไฟมีจำกัด พอร์ตเลขน้อยได้ก่อน
      for (const x of queue.sort((a, b) => a.index - b.index)) {
        const need = wattsOf(x.dev);
        if (x.sw.poeUsed + need > x.sw.poeBudget) {
          x.dev.dark = `${x.sw.name} เหลือไฟ ${x.sw.poeBudget - x.sw.poeUsed} W ไม่พอ (ต้องใช้ ${need} W)`;
          continue;
        }
        x.sw.poeUsed += need;
        x.port.watts = need;
      }
    },

    checkCables() {
      for (const link of this.links.values()) {
        if (link.wireless) continue;
        const state = inspectCable(link, this.endsOf(link));
        Object.defineProperty(link, 'state', { value: state, configurable: true, enumerable: false }); // ผลคำนวณ ไม่ปนกับค่าที่บันทึก
      }
    },

    /** ผลตกลงความเร็วของพอร์ต {speed, duplex} หรือ null ถ้าไม่มีสัญญาณ */
    linkSpeed(dev, index) {
      const port = dev.ports[index];
      const link = this.links.get(port.link);
      if (!link || link.wireless || !link.state || !this.isUp(port)) return null;
      return { speed: link.state.speed, duplex: link.state.duplex[link.a.dev === dev.id && link.a.port === index ? 0 : 1] };
    },

    /** ปัญหาของสายและ STP ที่ต้องบอกผู้ใช้ หรือ '' */
    layer2Issue(dev, index) {
      const port = dev.ports[index];
      const link = this.links.get(port.link);
      if (link && link.state && (link.state.fault || link.state.why)) return link.state.fault || link.state.why;
      return port.stpIssue || '';
    },

    tripText(port) {
      return TRIP_TEXT[port.guard.why] || TRIP_TEXT.security;
    },

    /** ปิดพอร์ตเพราะผิดกฎ  why = security | bpdu | storm */
    tripPort(dev, port, why) {
      Object.assign(port.guard, { tripped: true, why });
      (this.notices = this.notices || []).push(`${dev.name} พอร์ต ${port.name} ${TRIP_TEXT[why]}`);
    },

    /* ---------- Voice VLAN: โทรศัพท์รู้เลข VLAN จาก CDP หรือ LLDP ของ Switch ---------- */
    computeVoice() {
      for (const dev of this.devices.values()) {
        if (!isPhone(dev)) continue;
        const peer = this.isUp(dev.ports[0]) && this.peer(dev.id, 0);
        const port = peer && peer.dev.type === 'switch' ? peer.dev.ports[peer.port] : null;
        const told = port && ['cdp', 'lldp'].some((proto) => this.speaks(peer.dev, port, proto));
        const voice = told && port.mode === 'access' && port.voice !== port.vlan ? port.voice : 0;
        if (dev.voiceVlan !== undefined && dev.voiceVlan !== voice && dev.dhcp && dev.ip) Object.assign(dev, { ip: '', gateway: '', dns: '', dhcpServer: '', dhcpTried: null }); // ย้ายวง ต้องขอ IP ใหม่
        dev.voiceVlan = voice;
      }
    },

    /* ---------- STP: หาพอร์ตที่ต้องปิดเพื่อไม่ให้เกิดวงรอบ แยกต้นไม้ของแต่ละ VLAN ---------- */
    /** VLAN ที่มีคนใช้ในแล็บ */
    vlansInUse() {
      const found = new Set([1]);
      for (const dev of this.devices.values()) {
        if (dev.type === 'switch') {
          for (const p of dev.ports) {
            found.add(p.mode === 'trunk' ? p.native : p.vlan);
            if (p.mode === 'access' && p.voice) found.add(p.voice);
          }
          if (dev.layer3) for (const x of dev.svis) found.add(x.vlan);
        } else if (dev.type === 'router') for (const p of dev.ports) for (const x of p.subs) found.add(x.vlan);
      }
      return [...found].sort((a, b) => a - b);
    },

    stpPriority(dev, vlan) {
      const own = dev.stpVlans.find((x) => x.vlan === vlan);
      return own ? own.priority : dev.priority;
    },

    /** STP ปิดพอร์ตนี้ใน VLAN นี้หรือไม่ */
    stpBlocks(port, vlan) {
      return ((port.roles && port.roles[vlan]) || port.stp) === 'blocked';
    },

    /** คำนวณบทบาทของทุกพอร์ต  คืน true ถ้ามีพอร์ตถูก BPDU Guard ปิดและต้องคำนวณใหม่ */
    computeStp() {
      const vlans = this.vlansInUse();
      const devices = [...this.devices.values()];
      const parent = new Map();
      const find = (key) => {
        if (!parent.has(key)) parent.set(key, key);
        let root = key;
        while (parent.get(root) !== root) root = parent.get(root);
        return root;
      };
      const join = (keys) => keys.slice(1).forEach((key) => parent.set(find(key), find(keys[0])));
      const spot = (port, tag) => port.link + '#' + tag;
      // Hub, Access Point, โทรศัพท์ และ Switch ที่ปิด STP ไม่คุย STP จึงนับสายที่ต่อกับมันเป็นช่วงเดียวกัน
      for (const dev of devices) {
        const up = dev.ports.filter((p) => this.isUp(p));
        if (dev.type === 'switch' && !dev.stp) {
          for (const vlan of vlans) join(up.filter((p) => NL.vlanOut(p, vlan) !== null).map((p) => spot(p, NL.vlanOut(p, vlan))));
        } else if (dev.type === 'hub' || dev.type === 'ap') for (const tag of [0, ...vlans]) join(up.map((p) => spot(p, tag)));
        else if (isPhone(dev)) join(up.map((p) => spot(p, 0)));
        // สายใน EtherChannel เดียวกันคือเส้นเดียวในสายตาของ STP
        for (const port of dev.ports) if (port.bundle) for (const tag of [0, ...vlans]) join([spot(dev.ports[port.bundle.ports[0]], tag), spot(port, tag)]);
      }
      const main = (port, index) => (port.bundle ? port.bundle.ports[0] : index);
      const costOf = (dev, port, index) => {
        if (port.stpCost) return port.stpCost;
        const deal = this.linkSpeed(dev, index);
        const speed = deal ? deal.speed : 100;
        return port.bundle ? BUNDLE_COST[speed][Math.min(4, port.bundle.ports.length)] : COST[speed];
      };
      // หนึ่ง Switch มีหนึ่งตัวแทนต่อ VLAN ที่มีพอร์ตใช้งานอยู่
      const bridges = [];
      const segments = new Map();
      for (const dev of devices) {
        if (dev.type !== 'switch') continue;
        dev.stpTrees = [];
        if (!dev.stp) continue;
        for (const vlan of vlans) {
          const ports = [];
          dev.ports.forEach((port, index) => {
            const tag = NL.vlanOut(port, vlan);
            if (tag === null || !this.isUp(port) || main(port, index) !== index) return;
            ports.push({ index, port, seg: find(spot(port, tag)), cost: costOf(dev, port, index) });
          });
          if (!ports.length) continue;
          const id = String(this.stpPriority(dev, vlan)).padStart(5, '0') + dev.ports[0].mac;
          const bridge = { dev, vlan, id, root: id, cost: 0, rootPort: -1, ports };
          bridges.push(bridge);
          for (const x of ports) {
            if (x.port.bpduFilter) continue;
            if (!segments.has(x.seg)) segments.set(x.seg, []);
            segments.get(x.seg).push({ bridge, index: x.index });
          }
        }
      }
      const offer = (x) => [x.bridge.root, x.bridge.cost, x.bridge.id, x.index];
      for (let round = 0; round <= bridges.length; round++) {
        const next = bridges.map((bridge) => {
          let best = [bridge.id, 0, '', 0, -1];
          for (const x of bridge.ports) {
            if (x.port.stpGuard === 'root') continue; // Root Guard: ไม่ยอมให้ทางนี้เป็นทางไปหา Root
            for (const other of x.port.bpduFilter ? [] : segments.get(x.seg)) {
              if (other.bridge === bridge) continue;
              const [root, cost, id, otherPort] = offer(other);
              const candidate = [root, cost + x.cost, id, otherPort, x.index];
              if (compareKeys(candidate, best) < 0) best = candidate;
            }
          }
          return best;
        });
        let moved = false;
        next.forEach((best, i) => {
          if (bridges[i].root !== best[0] || bridges[i].cost !== best[1] || bridges[i].rootPort !== best[4]) moved = true;
          [bridges[i].root, bridges[i].cost] = best;
          bridges[i].rootPort = best[4];
        });
        if (!moved) break;
      }

      // BPDU Guard: ได้ยิน Switch ตัวอื่น (หรือตัวเองวนกลับมา) ทางพอร์ตนี้
      let tripped = false;
      for (const bridge of bridges) {
        for (const x of bridge.ports) {
          if (!x.port.bpduGuard || x.port.bpduFilter || x.port.guard.tripped || segments.get(x.seg).length < 2) continue;
          for (const index of x.port.bundle ? x.port.bundle.ports : [x.index]) this.tripPort(bridge.dev, bridge.dev.ports[index], 'bpdu');
          tripped = true;
        }
      }
      if (tripped) return true;

      const before = this.stpState;
      const state = [];
      const byId = new Map(bridges.map((b) => [b.id, b.dev]));
      for (const dev of devices) {
        if (dev.type !== 'switch') continue;
        const mine = bridges.filter((b) => b.dev === dev);
        const roles = dev.ports.map(() => ({}));
        const issues = dev.ports.map(() => new Map()); // ข้อความ -> รายการ VLAN
        const note = (index, text, vlan) => issues[index].set(text, [...(issues[index].get(text) || []), vlan]);
        for (const bridge of mine) {
          const { vlan } = bridge;
          for (const x of bridge.ports) {
            const { port, index } = x;
            const all = port.bpduFilter ? [{ bridge, index }] : segments.get(x.seg);
            const best = [...all].sort((a, b) => compareKeys(offer(a), offer(b)))[0];
            const alone = all.length < 2;
            let role = index === bridge.rootPort ? 'root' : best.bridge === bridge && best.index === index ? 'designated' : 'blocked';
            if (port.stpGuard === 'root' && best.bridge !== bridge) {
              role = 'blocked';
              note(index, 'Root Guard ปิดไว้ เพราะอีกฝั่งประกาศทางไปหา Root Bridge ที่ดีกว่า', vlan);
            }
            // Loop Guard: ทางสำรองที่เคยได้ยิน BPDU แล้วเงียบไป ห้ามเปิดเอง
            if (!port.heard || port.heard.link !== port.link) port.heard = { link: port.link, vlans: new Set() };
            if (!alone && role !== 'designated') port.heard.vlans.add(vlan);
            else if (!alone) port.heard.vlans.delete(vlan);
            else if (port.stpGuard === 'loop' && port.heard.vlans.has(vlan)) {
              role = 'blocked';
              note(index, 'Loop Guard ปิดไว้ เพราะไม่ได้ยิน BPDU จากอีกฝั่งแล้ว', vlan);
            }
            for (const at of port.bundle ? port.bundle.ports : [index]) roles[at][vlan] = role;
          }
          const root = byId.get(bridge.root) || dev;
          dev.stpTrees.push({
            vlan, priority: this.stpPriority(dev, vlan), root: root === dev, rootId: root.id, rootName: root.name, rootPriority: Number(bridge.root.slice(0, 5)),
            cost: bridge.cost, rootPort: bridge.rootPort, shared: bridge.ports.some((x) => !x.port.bpduFilter && segments.get(x.seg).some((o) => o.bridge !== bridge)),
          });
        }
        // เป็น Root เมื่อชนะในทุก VLAN ที่มี Switch ตัวอื่นร่วมอยู่
        const contest = dev.stpTrees.filter((x) => x.shared);
        dev.isRoot = Boolean(dev.stp) && contest.every((x) => x.root);
        dev.ports.forEach((port, index) => {
          const list = Object.values(roles[index]);
          port.roles = roles[index];
          port.stp = !list.length ? '' : list.every((x) => x === 'blocked') ? 'blocked' : list.includes('root') ? 'root' : 'designated';
          port.stpIssue = [...issues[index]].map(([text, at]) => `${text}${vlans.length > 1 ? ` (VLAN ${NL.formatVlans(at)})` : ''}`).join(' ');
          if (!this.isUp(port)) port.heard = null;
        });
        state.push([dev.id, roles]);
      }
      this.stpState = JSON.stringify(state);
      if (before !== undefined && before !== this.stpState) for (const dev of devices) if (dev.type === 'switch') dev.macTable.clear();
      return false;
    },

    /** Priority ที่ทำให้เครื่องนี้เป็น Root ของ VLAN (primary) หรือตัวสำรอง (secondary) */
    rootPriority(dev, vlan, which) {
      if (which === 'secondary') return 28672;
      const tree = dev.stpTrees.find((x) => x.vlan === vlan);
      if (!tree || tree.root) return Math.min(24576, this.stpPriority(dev, vlan));
      return tree.rootPriority > 24576 ? 24576 : Math.max(0, tree.rootPriority - 4096);
    },

    /* ---------- CDP / LLDP: รู้จักอุปกรณ์ที่ต่ออยู่ปลายสาย ---------- */
    speaks(dev, port, proto) {
      if (isManaged(dev)) return dev[proto] && port[proto] !== false;
      return (dev.type === 'ap' && !port.wireless) || isPhone(dev);
    },

    /** อุปกรณ์ข้างเคียงที่ประกาศตัวเข้ามา  [{port, dev, remote, duplex, native, why}] */
    nearby(dev, proto) {
      const found = [];
      dev.ports.forEach((port, index) => {
        if (port.wireless || !this.isUp(port) || !this.speaks(dev, port, proto)) return;
        const seen = new Set();
        const queue = [{ dev, index }];
        while (queue.length) {
          const from = queue.shift();
          const peer = this.peer(from.dev.id, from.index);
          if (!peer || peer.link.loss === 100 || seen.has(peer.link.id) || !this.isUp(peer.dev.ports[peer.port])) continue;
          seen.add(peer.link.id);
          const at = peer.dev;
          if (at.type === 'hub') {
            at.ports.forEach((p, i) => {
              if (p.link && i !== peer.port) queue.push({ dev: at, index: i });
            });
          } else if (at !== dev && this.speaks(at, at.ports[peer.port], proto)) {
            found.push({ port: index, dev: at, remote: peer.port });
          }
        }
      });
      return found;
    },
  });

  /** สิ่งที่อุปกรณ์บอกเพื่อนบ้าน */
  function platformOf(dev) {
    const kind = dev.type === 'switch' ? (dev.layer3 ? 'Router Switch' : 'Switch') : dev.type === 'router' ? 'Router' : dev.type === 'ap' ? 'Access Point' : 'Phone';
    return { kind, label: NL.kindLabel(dev) };
  }

  /* ------------------------------------------------------------------ */
  /* Simulator                                                           */
  /* ------------------------------------------------------------------ */
  Object.assign(NL.Simulator.prototype, {
    /** ข้อมูลหายที่สาย: นับไว้ที่พอร์ตปลายทาง (CRC) และฝั่ง Half ของสายที่ Duplex ไม่ตรงกัน (Late Collision) */
    countError(link, toDev, toPort) {
      const ends = this.net.endsOf(link);
      ends.forEach(({ port }, i) => {
        if (!port.errors) return;
        const mismatch = link.state && link.state.duplex[0] !== link.state.duplex[1];
        if (ends[i].dev === toDev && ends[i].index === toPort) port.errors.crc++;
        if (mismatch && link.state.duplex[i] === 'half') port.errors.late++;
      });
      this.emit('tables', {});
    },

    /** Storm Control: คืนเหตุผลที่ทิ้ง หรือ '' ถ้ายังไม่เกิน */
    stormCheck(dev, port, frame) {
      if (!port.storm || !(frame.dst === NL.BROADCAST || NL.isMulticast(frame.dst))) return '';
      const seen = port.stormSeen;
      if (this.tick - seen.from >= STORM_TICKS || this.tick < seen.from) Object.assign(seen, { from: this.tick, count: 0 });
      seen.count++;
      if (seen.count <= port.storm) return '';
      seen.dropped++;
      const why = `Storm Control: ${port.name} รับ Broadcast เกิน ${port.storm} เฟรมใน ${STORM_TICKS} จังหวะ`;
      if (port.stormAction === 'shutdown') {
        this.net.tripPort(dev, port, 'storm');
        this.net.emit('change', { what: 'port-state', id: dev.id });
        return `${why} จึงปิดพอร์ตนี้ ต้องเปิดใหม่ด้วยตัวเอง`;
      }
      this.emit('tables', { devId: dev.id });
      return `${why} จึงทิ้ง`;
    },

    /** โทรศัพท์ IP มี Switch เล็กอยู่ข้างใน: เฟรมเสียงติด Tag ส่วนเฟรมของคอมพิวเตอร์ที่ต่อหลังโทรศัพท์ผ่านไปเฉย ๆ */
    phoneReceive(dev, inPort, frame) {
      const { mac } = dev.ports[0];
      const voice = dev.voiceVlan || 0;
      const group = frame.dst === NL.BROADCAST || NL.isMulticast(frame.dst);
      const mine = inPort === 0 ? (frame.vlan || 0) === voice : !voice && !frame.vlan;
      if (mine && frame.dst === mac) return this.hostReceive(dev, 0, { ...frame, vlan: undefined });
      if (frame.vlan) return mine && group ? this.hostReceive(dev, 0, { ...frame, vlan: undefined }) : { action: 'drop', note: `เฟรมติด Tag VLAN ${frame.vlan} ซึ่งไม่ใช่ Voice VLAN ของโทรศัพท์เครื่องนี้ จึงทิ้ง` };
      const passed = this.transmit(dev, 1 - inPort, frame);
      const note = passed ? (inPort ? 'รับจากคอมพิวเตอร์ที่ต่อหลังโทรศัพท์ แล้วส่งต่อไป Switch โดยไม่ติด Tag' : 'ไม่ใช่ข้อมูลเสียง จึงส่งต่อให้คอมพิวเตอร์ที่ต่อหลังโทรศัพท์') : '';
      if (mine && group) {
        const own = this.hostReceive(dev, 0, frame);
        return passed ? { action: own.action === 'drop' ? 'forward' : own.action, note: `${note} • ตัวโทรศัพท์เอง: ${own.note}` } : own;
      }
      return passed ? { action: 'forward', note } : { action: 'drop', note: `MAC ปลายทาง ${frame.dst} ไม่ใช่ของเครื่องนี้ จึงทิ้งเฟรม` };
    },

    /** ส่ง CDP หรือ LLDP ออกทุกพอร์ตให้เห็นว่าอุปกรณ์บอกอะไรกัน  คืนจำนวนพอร์ตที่ส่ง */
    announceNearby(dev, proto) {
      let count = 0;
      dev.ports.forEach((port, index) => {
        if (port.wireless || !this.net.speaks(dev, port, proto)) return;
        const { kind, label } = platformOf(dev);
        const sent = this.transmit(dev, index, {
          kind: proto.toUpperCase(), src: port.mac, dst: CDP_MAC[proto], hops: 0,
          near: { name: dev.name, port: port.name, kind, label, ip: this.net.ipsOf(dev)[0] || '', voice: port.voice || 0 },
        });
        if (sent) count++;
      });
      return count;
    },

    nearbyReceive(dev, inPort, frame) {
      const proto = frame.kind.toLowerCase();
      if (!this.net.speaks(dev, dev.ports[inPort], proto)) return { action: 'drop', note: `${dev.name} ไม่ได้ใช้ ${frame.kind} ที่พอร์ตนี้ จึงไม่สนใจ และไม่ส่งต่อ` };
      const { name, port, voice } = frame.near;
      return { action: 'accept', note: `รู้แล้วว่าพอร์ต ${dev.ports[inPort].name} ต่ออยู่กับ ${name} พอร์ต ${port}${voice && isPhone(dev) ? ` และต้องใช้ Voice VLAN ${voice}` : ''} (ไม่ส่งต่อให้ใคร)` };
    },
  });

  /* ------------------------------------------------------------------ */
  /* คำสั่งของพอร์ต (console.js และ cli.js ใช้ร่วมกัน)                         */
  /* ------------------------------------------------------------------ */
  const onOff = (v) => (v === 'on' ? true : v === 'off' ? false : undefined);
  const numberIn = (min, max, off) => (v) => (v === off ? 0 : NL.wholeIn(v, min, max) ? Number(v) : undefined);
  const toggle = (key, about, cli, normal) => ({ key, usage: 'on|off', read: onOff, about, cli: (v) => (v === normal ? '' : v ? cli : `no ${cli}`), text: (v) => (v ? 'on' : 'off') });
  // คำใน set port <พอร์ต> <คำ> <ค่า>  cli(ค่า) = บรรทัดใน running-config
  const WORDS = {
    speed: { key: 'speed', usage: 'auto|10|100|1000', read: (v) => (v === 'auto' ? v : SPEEDS.includes(Number(v)) ? Number(v) : undefined), about: 'ความเร็ว', cli: (v) => `speed ${v}`, text: String },
    duplex: { key: 'duplex', usage: 'auto|full|half', read: (v) => (DUPLEXES.includes(v) ? v : undefined), about: 'Duplex', cli: (v) => `duplex ${v}`, text: String },
    cdp: toggle('cdp', 'CDP ของพอร์ต', 'cdp enable', true),
    lldp: toggle('lldp', 'LLDP ของพอร์ต', 'lldp transmit', true),
    mdix: toggle('mdix', 'Auto-MDIX', 'mdix auto', true),
    poe: { ...toggle('poe', 'จ่ายไฟ PoE', '', true), cli: (v) => `power inline ${v ? 'auto' : 'never'}` },
    voice: { key: 'voice', usage: '<vlan>|off', read: numberIn(1, 4094, 'off'), about: 'Voice VLAN', cli: (v) => `switchport voice vlan ${v}`, text: (v) => String(v || 'off') },
    portfast: toggle('fast', 'PortFast', 'spanning-tree portfast', false),
    bpduguard: { ...toggle('bpduGuard', 'BPDU Guard', '', false), cli: () => 'spanning-tree bpduguard enable' },
    bpdufilter: { ...toggle('bpduFilter', 'BPDU Filter', '', false), cli: () => 'spanning-tree bpdufilter enable' },
    guard: { key: 'stpGuard', usage: 'root|loop|off', read: (v) => ({ root: 'root', loop: 'loop', off: '' })[v], about: 'Root/Loop Guard', cli: (v) => `spanning-tree guard ${v}`, text: (v) => v || 'off' },
    stpcost: { key: 'stpCost', usage: '<เลข>|auto', read: numberIn(1, COST_MAX, 'auto'), about: 'STP Cost', cli: (v) => `spanning-tree cost ${v}`, text: (v) => String(v || 'auto') },
    storm: { key: 'storm', usage: '<จำนวนเฟรม>|off', read: numberIn(1, STORM_MAX, 'off'), about: 'Storm Control', cli: (v) => `storm-control broadcast level pps ${v}`, text: (v) => String(v || 'off') },
    stormaction: { key: 'stormAction', usage: 'drop|shutdown', read: (v) => (['drop', 'shutdown'].includes(v) ? v : undefined), about: 'เมื่อเกินกำหนด', cli: (v) => `storm-control action ${v}`, text: String },
    raguard: toggle('raGuard', 'RA Guard', 'ipv6 nd raguard', false),
  };
  const wordsFor = (dev) => Object.entries(WORDS).filter(([, x]) => fieldsOf(dev).some(([key]) => key === x.key));

  /** ปัญหาของค่าพอร์ตที่กำลังจะตั้ง หรือ '' */
  function portProblem(port) {
    if (port.speed === 1000 && port.duplex === 'half') return 'ความเร็ว 1000 Mbps ใช้ Half Duplex ไม่ได้ ตั้ง duplex auto ก่อน';
    if (port.voice && port.voice === port.vlan) return 'Voice VLAN ต้องไม่ซ้ำกับ VLAN ของพอร์ต';
    return '';
  }

  /** set port <พอร์ต> <คำ> <ค่า>  คืน {text} หรือ {error} หรือ null ถ้าไม่ใช่คำของที่นี่ */
  function setPort(net, dev, port, word, value) {
    const found = wordsFor(dev).find(([name]) => name === word);
    if (!found) return null;
    const { key, usage, read, about, text } = found[1];
    const next = read(String(value === undefined ? '' : value).toLowerCase());
    if (next === undefined) return { error: `วิธีใช้: set port ${port.name} ${word} ${usage}` };
    const error = portProblem({ ...port, [key]: next });
    if (error) return { error };
    port[key] = next;
    for (const d of net.devices.values()) d.macTable.clear();
    net.updateDevice(dev.id, {});
    return { text: `${port.name} ${about}: ${text(next)}` };
  }

  const changed = (dev, port) => {
    const normal = new Map(FIELDS.map(([key, value]) => [key, value]));
    return wordsFor(dev).filter(([, x]) => port[x.key] !== normal.get(x.key));
  };
  /** ค่าของพอร์ตที่ต่างจากปกติ เป็นคำสั่งแบบ NetLab หรือแบบอุปกรณ์จริง */
  const setLines = (dev, port) => changed(dev, port).map(([word, x]) => `set port ${port.name} ${word} ${x.text(port[x.key])}`);
  const cliLines = (dev, port) => changed(dev, port).map(([, x]) => ` ${x.cli(port[x.key])}`);
  const portUsage = (dev) => wordsFor(dev).map(([word]) => word).join(', ');

  const describe = (f) => `${f.kind} ประกาศ: ${f.near.name} (${f.near.label}) พอร์ต ${f.near.port}${f.near.ip ? ` IP ${f.near.ip}` : ''}`;

  Object.assign(NL, { isPhone });
  NL.L2 = {
    CABLES, CABLE_TEXT, LENGTH, LENGTH_MAX, SPEEDS, DUPLEXES, POE_BUDGET, POE_MAX, STORM_TICKS, STORM_MAX, COST_MAX, PRIORITY,
    FIELDS, fieldsOf, applySettings, exportSettings, exportPort, cableSettings, setCable, wattsOf, givesPower, isManaged, isPhone, validPriority, platformOf, describe, setPort, setLines, cliLines, portUsage, portProblem,
  };
})();
