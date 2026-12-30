/*
 * NetLab Tools
 * ส่วนคำนวณของเครื่องมือตรวจเครือข่าย: ตรวจเส้นทาง, ตรวจทั้งระบบ, ดูตาราง, คำนวณ Subnet และตาราง IP
 * ไม่ยุ่งกับ DOM หน้าเว็บ (app.js) เป็นคนนำผลไปแสดง
 */
'use strict';

(function () {
  const NL = (window.NL = window.NL || {});
  const size = (mask) => NL.prefixLength(mask);
  const cidr = (ip, mask) => `${ip}/${size(mask)}`;
  const isApipa = (ip) => ip.startsWith('169.254.');

  /* ------------------------------------------------------------------ */
  /* ตรวจเส้นทาง                                                          */
  /* ------------------------------------------------------------------ */
  /** ข้อมูล ICMP ในเฟรม รวมที่ถูกห่ออยู่ในอุโมงค์ VPN หรือ GRE (ซ้อนกันได้) */
  function icmpOf(frame) {
    const inner = (frame.esp && frame.esp.sealed) || (frame.gre && frame.gre.inner);
    return frame.icmp || (inner && icmpOf(inner)) || null;
  }

  /** ที่อยู่ปลายทางที่ใช้ทดสอบ  คืน {target} หรือ {error} */
  function pickTarget(net, from, to) {
    const sixOf = (dev) => (NL.isHost(dev) ? [dev.v6now && dev.v6now.addr] : (dev.ports || []).map((p) => p.ip6)).filter(Boolean);
    const ips = net.ipsOf(to);
    if (net.ipsOf(from).length && ips.length) {
      // Router มีหลาย IP ให้เลือกพอร์ตที่อยู่วงเดียวกับต้นทางก่อน
      const near = NL.isHost(from) && ips.find((ip) => NL.sameSubnet(from.ip, ip, from.mask));
      return { target: near || ips[0] };
    }
    if (sixOf(from).length && sixOf(to).length) return { target: sixOf(to)[0] };
    const missing = !net.ipsOf(from).length && !sixOf(from).length ? from : to;
    return { error: `${missing.name} ยังไม่มี IP` };
  }

  /** ต่อเหตุการณ์เป็นสายจากต้นทาง  คืน [{ev, parent}] */
  function linkSteps(events, startId) {
    const steps = [];
    for (const ev of events) {
      let parent = null;
      for (let i = steps.length - 1; i >= 0 && !parent; i--) if (steps[i].ev.toId === ev.fromId) parent = steps[i];
      if (parent || ev.fromId === startId) steps.push({ ev, parent });
    }
    return steps;
  }

  function chainOf(step) {
    const chain = [];
    for (let at = step; at; at = at.parent) chain.unshift(at.ev);
    return chain;
  }

  /** หาว่าข้อมูลเดินไปถึงไหน  คืน {reached, chain} */
  function follow(net, events, startId, endId) {
    const steps = linkSteps(events, startId);
    // Hub กระจายไปทุกทาง เครื่องที่ไม่เกี่ยวข้องจะทิ้งเฟรม จึงไม่นับเป็นจุดที่หยุด
    const real = steps.filter(({ ev }) => !(ev.action === 'drop' && ev.note.startsWith('MAC ปลายทาง')));
    const arrived = real.find(({ ev }) => ev.toId === endId && ev.action !== 'forward' && ev.action !== 'lost' && ev.action !== 'flood');
    if (arrived) return { reached: true, chain: chainOf(arrived) };
    const isL3 = ({ ev }) => {
      const dev = net.devices.get(ev.toId);
      return Boolean(dev && (NL.isHost(dev) || NL.hasStack(dev)));
    };
    const last = real.filter(isL3).pop();
    const after = last ? real.filter((step) => step !== last && chainOf(step).includes(last.ev)) : real;
    const stop = after.filter(({ ev }) => ev.action === 'drop' || ev.action === 'lost').pop() || (last && last.ev.action === 'drop' ? last : after[after.length - 1]) || last;
    return { reached: false, chain: stop ? chainOf(stop) : [] };
  }

  /** เหตุผลที่ข้อมูลออกจากต้นทางไม่ได้เลย */
  function stuckAtSource(net, from, target) {
    if (from.ports.every((p) => !net.isUp(p))) return 'ยังไม่ได้ต่อสาย หรือพอร์ตปิดอยู่';
    const route = target.includes(':') ? net.route6(from, target) : net.routeTo(from, target);
    const gone = route && route.iface && route.iface.tunnel;
    if (gone) return `ส่งเข้า ${route.iface.name} แล้ว แต่ Router อีกฝั่งยังไม่ได้ตั้งอุโมงค์กลับมา`;
    if (!route) return NL.isHost(from) ? 'ปลายทางอยู่ต่างวง แต่เครื่องนี้ยังไม่ได้ตั้ง Default Gateway' : `ไม่มีเส้นทางไป ${target} ในตาราง Routing`;
    const what = route.nextHop === target ? 'ปลายทาง' : 'Default Gateway หรือ Router ตัวถัดไป';
    return `ถามหา ${route.nextHop} (${what}) ในวงเดียวกันแล้วไม่มีใครตอบ ตรวจสาย, VLAN และ IP ของเครื่องนั้น`;
  }

  function stopText(net, ev, target) {
    if (ev.action === 'drop' || ev.action === 'lost') return ev.note;
    const dev = net.devices.get(ev.toId);
    const route = dev && NL.hasStack(dev) && !target.includes(':') ? net.routeTo(dev, target) : null;
    return `ส่งต่อแล้วไม่มีเครื่องถัดไปรับ${route ? ` (ถามหา ${route.nextHop} แล้วไม่มีใครตอบ)` : ''} ตรวจสาย, VLAN และ IP ของเครื่องถัดไป`;
  }

  /**
   * ส่ง Ping จริง 1 ครั้งแล้วดูว่าผ่านอุปกรณ์ใดบ้าง
   * คืน {ok, target, path: [id], hops: [{id, action, note}], stopId, why, back} หรือ {error} / {cancelled}
   * back = true เมื่อขาไปถึงแล้วแต่คำตอบกลับมาไม่ถึง (path คือขาที่มีปัญหา)
   */
  async function trace(sim, from, to) {
    const { net } = sim;
    const { target, error } = pickTarget(net, from, to);
    if (error) return { error };
    const id = 't' + Math.random().toString(36).slice(2, 9);
    const events = [];
    const off = sim.on((type, ev) => {
      if (type !== 'event') return;
      const icmp = icmpOf(ev.frame);
      if (icmp && icmp.pingId === id) events.push(ev);
    });
    let result;
    try {
      result = await sim.pingOnce(from, target, 1, id);
    } finally {
      off();
    }
    if (result.cancelled) return { cancelled: true };
    const only = (type) => events.filter((ev) => icmpOf(ev.frame).type === type);
    const make = (startId, chain, extra) => ({
      ok: false, target, back: false, why: '', stopId: '',
      path: [startId, ...chain.map((ev) => ev.toId)],
      hops: chain.map((ev) => ({ id: ev.toId, action: ev.action, note: ev.note })),
      ...extra,
    });
    const go = follow(net, only('echo-request'), from.id, to.id);
    if (result.ok) return make(from.id, go.chain, { ok: true });
    if (!go.chain.length) return make(from.id, [], { stopId: from.id, why: stuckAtSource(net, from, target) });
    const end = go.chain[go.chain.length - 1];
    if (!go.reached) return make(from.id, go.chain, { stopId: end.toId, why: stopText(net, end, target) });
    const home = follow(net, only('echo-reply'), to.id, from.id);
    if (!home.chain.length) {
      const known = end.action === 'drop' || end.note.includes('ไม่ได้');
      return make(from.id, go.chain, { stopId: to.id, why: known ? end.note : 'ได้รับข้อมูลแล้ว แต่ส่งคำตอบกลับไม่ได้ ตรวจ Default Gateway หรือเส้นทางขากลับของเครื่องนี้' });
    }
    const last = home.chain[home.chain.length - 1];
    return make(to.id, home.chain, { back: true, stopId: last.toId, why: stopText(net, last, net.ipsOf(from)[0] || ':') });
  }

  /* ------------------------------------------------------------------ */
  /* วงเดียวกัน (Broadcast Domain)                                        */
  /* ------------------------------------------------------------------ */
  /** จุดที่มี IP ได้ทั้งหมด: เครื่องปลายทาง, พอร์ตและ Sub-interface ของ Router, SVI */
  function endpointsOf(net) {
    const list = [];
    for (const dev of net.devices.values()) {
      if (NL.isHost(dev) || (dev.type === 'ap' && dev.ip)) list.push({ key: dev.id + '|', dev, iface: null, ip: dev.ip, mask: dev.mask, port: 0, tag: dev.voiceVlan || 0, up: net.isUp(dev.ports[0]) });
      else if (NL.hasStack(dev)) for (const x of net.ifaces(dev)) list.push({ key: `${dev.id}|${x.key}`, dev, iface: x, ip: x.ip, mask: x.mask, port: x.port, tag: x.vlan, up: Boolean(x.link) });
    }
    return list;
  }

  /** แบ่งจุดที่ใช้งานได้เป็นกลุ่มที่ส่ง Broadcast ถึงกัน  คืน Map(key -> [endpoint]) */
  function segments(net, endpoints) {
    const byKey = new Map(endpoints.map((x) => [x.key, x]));
    const groups = new Map();
    for (const start of endpoints) {
      if (!start.up || groups.has(start.key)) continue;
      const members = [start];
      const seen = new Set();
      const queue = [];
      const spread = (dev, vlan, except) => dev.ports.forEach((p, index) => {
        if (index !== except && net.carries(p, vlan)) queue.push({ dev, port: index, tag: NL.vlanOut(p, vlan) });
      });
      const join = (key) => {
        const found = byKey.get(key);
        if (found && found.up && !members.includes(found)) members.push(found);
      };
      if (start.iface && start.iface.tunnel) { // อุโมงค์เป็นวงของสองฝั่งเท่านั้น
        const { peer } = net.tunnels.get(start.key) || {};
        if (peer) join(`${peer.id}|${peer.key}`);
      } else if (start.iface && start.iface.svi) spread(start.dev, start.tag, -1);
      else queue.push({ dev: start.dev, port: start.port, tag: start.tag });
      while (queue.length) {
        const from = queue.shift();
        for (const peer of net.peersAt(from.dev.id, from.port)) {
          if (!net.isUp(peer.dev.ports[peer.port])) continue;
          const mark = `${peer.dev.id}|${peer.port}|${from.tag}`;
          if (seen.has(mark)) continue;
          seen.add(mark);
          const at = peer.dev;
          if (NL.isHost(at)) {
            if (peer.port === 0 ? from.tag === (at.voiceVlan || 0) : !at.voiceVlan && !from.tag) join(at.id + '|');
            if (NL.isPhone(at) && !from.tag) queue.push({ dev: at, port: 1 - peer.port, tag: 0 }); // คอมพิวเตอร์ที่ต่อหลังโทรศัพท์
          } else if (at.type === 'router') {
            join(`${at.id}|${peer.port}.${from.tag}`);
            if (at.ports[peer.port].radio) queue.push({ dev: at, port: peer.port, tag: from.tag }); // เครื่องอื่นใน Wi-Fi เดียวกัน
          }
          else if (at.type === 'switch') {
            const port = at.ports[peer.port];
            const vlan = NL.vlanIn(port, from.tag);
            if (!vlan || net.stpBlocks(port, vlan)) continue;
            if (NL.hasStack(at)) join(`${at.id}|v.${vlan}`);
            spread(at, vlan, peer.port);
          } else {
            if (at.type === 'ap') join(at.id + '|');
            at.ports.forEach((p, index) => {
              if (p.link && index !== peer.port) queue.push({ dev: at, port: index, tag: from.tag });
            });
          }
        }
      }
      for (const x of members) if (!groups.has(x.key)) groups.set(x.key, members);
    }
    return groups;
  }

  /** เลขกลุ่มของอุปกรณ์ที่ต่อสายถึงกันได้ ไม่สนใจ VLAN  Map(id -> เลขกลุ่ม) */
  function islands(net) {
    const found = new Map();
    let number = 0;
    for (const start of net.devices.keys()) {
      if (found.has(start)) continue;
      number++;
      const queue = [start];
      found.set(start, number);
      while (queue.length) {
        const dev = net.devices.get(queue.shift());
        dev.ports.forEach((p, index) => {
          for (const peer of net.isUp(p) ? net.peersAt(dev.id, index) : []) {
            if (found.has(peer.dev.id)) continue;
            found.set(peer.dev.id, number);
            queue.push(peer.dev.id);
          }
        });
      }
    }
    return found;
  }

  /* ------------------------------------------------------------------ */
  /* ตรวจทั้งระบบ                                                         */
  /* ------------------------------------------------------------------ */
  /**
   * ตรวจค่าที่ตั้งไว้โดยไม่ส่งข้อมูล  คืน [{level: 'bad' | 'warn', id, link?, text, fix}]
   * bad = ใช้งานไม่ได้แน่ ๆ  warn = น่าสงสัย แต่อาจตั้งใจ
   */
  function audit(net) {
    const issues = [];
    const add = (level, dev, text, fix, link) => issues.push({ level, id: dev.id, name: dev.name, text, fix, ...(link ? { link } : {}) });
    const devices = [...net.devices.values()].filter((d) => d.type !== 'note');
    const endpoints = endpointsOf(net);
    const groups = segments(net, endpoints);
    const near = (key) => groups.get(key) || [];
    const owns = (x, ip) => x.ip === ip || Boolean(x.iface && x.iface.standby && x.iface.standby.ip === ip) || (NL.isRouter(x.dev) && net.isNatIp(x.dev, ip));
    const known = (ip) => endpoints.some((x) => owns(x, ip));
    const hasNat = devices.some((d) => d.type === 'router' && net.ifaces(d).some((x) => x.nat));
    const hasVpn = devices.some((d) => (d.vpns || []).length);

    auditLinks(net, add);

    // IP ซ้ำ: วงเดียวกันใช้ไม่ได้แน่ คนละวงอาจตั้งใจเมื่อมี NAT คั่น
    const byIp = new Map();
    for (const x of endpoints) if (x.ip && !isApipa(x.ip)) byIp.set(x.ip, [...(byIp.get(x.ip) || []), x]);
    for (const [ip, list] of byIp) {
      if (list.length < 2) continue;
      const together = list.filter((x) => list.some((y) => y !== x && near(x.key).includes(y)));
      const names = (items) => [...new Set(items.map((x) => x.dev.name))].join(', ');
      if (together.length) add('bad', together[1].dev, `IP ${ip} ซ้ำกัน: ${names(together)}`, 'เปลี่ยนให้แต่ละเครื่องใช้ IP ไม่ซ้ำกัน');
      else if (!hasNat) add('warn', list[1].dev, `IP ${ip} ถูกใช้หลายที่: ${names(list)}`, 'ถ้าจะให้คุยกันได้ ต้องเปลี่ยนไม่ให้ซ้ำ');
    }

    for (const dev of devices) {
      if (NL.isHost(dev)) auditHost(net, dev, near(dev.id + '|'), owns, known, add);
      else if (dev.type === 'hub' || dev.type === 'switch' || dev.type === 'ap' || dev.type === 'router') {
        if (NL.Wifi.hasRadio(dev)) auditAir(net, dev, add);
        if (!dev.ports.some((p) => p.link) && !(dev.type === 'router' && net.airLinks(dev).length)) add('warn', dev, 'ยังไม่ได้ต่อสาย', 'เดินสายไปหาอุปกรณ์อื่น หรือลบออกถ้าไม่ใช้');
      }
      if (NL.isRouter(dev)) auditRouter(net, dev, near, owns, add);
      if (dev.type === 'server') auditServer(net, dev, known, add);
    }

    // Router ที่ไม่รู้จักวงของเครื่องปลายทาง (NAT และ VPN ตั้งใจซ่อนวงภายใน จึงไม่ตรวจ)
    if (!hasNat && !hasVpn) {
      const group = islands(net);
      const wanted = new Map();
      for (const x of endpoints) {
        if (x.iface || !x.up || !x.ip || isApipa(x.ip)) continue;
        if (near(x.key).some((y) => y.iface && y.ip && NL.sameSubnet(x.ip, y.ip, y.mask))) wanted.set(`${NL.networkOf(x.ip, x.mask)}/${size(x.mask)}|${group.get(x.dev.id)}`, x);
      }
      for (const dev of devices) {
        if (!NL.isRouter(dev) || !net.ifaces(dev).some((x) => x.ip && x.link)) continue;
        const lost = [...wanted].filter(([, x]) => group.get(x.dev.id) === group.get(dev.id) && !net.routeTo(dev, x.ip)).map(([key]) => key.split('|')[0]);
        if (lost.length) add('warn', dev, `ไม่มีเส้นทางไปวง ${lost.slice(0, 4).join(', ')}${lost.length > 4 ? ` และอีก ${lost.length - 4} วง` : ''}`, 'เพิ่ม Static Route หรือเปิด RIP, OSPF หรือ EIGRP ในแท็บตาราง Routing');
      }
    }
    return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
  }

  function auditLinks(net, add) {
    for (const link of net.links.values()) {
      if (link.wireless) continue;
      const ends = [link.a, link.b].map((x) => ({ dev: net.devices.get(x.dev), index: x.port }));
      if (ends.some((x) => !x.dev)) continue;
      const other = (x) => ends[1 - ends.indexOf(x)].dev.name;
      const closed = ends.filter((x) => net.isClosed(x.dev.ports[x.index]));
      for (const x of closed) {
        const port = x.dev.ports[x.index];
        add('bad', x.dev, `พอร์ต ${port.name} (ไป ${other(x)}) ${port.off ? 'ปิดอยู่' : net.tripText(port)}`, port.off ? 'เปิดพอร์ตในหน้าตั้งค่า หรือใช้คำสั่ง no shutdown' : 'แก้ต้นเหตุก่อน แล้วกดเปิดพอร์ตใหม่ในหน้าตั้งค่า Switch');
      }
      if (!closed.length) {
        const odd = ends.find((x) => net.portIssue(x.dev, x.index));
        if (odd) add('bad', odd.dev, `พอร์ต ${odd.dev.ports[odd.index].name} (ไป ${other(odd)}): ${net.portIssue(odd.dev, odd.index)}`, net.layer2Issue(odd.dev, odd.index) ? 'ดูชนิดและความยาวของสาย (ดับเบิลคลิกที่สาย) ความเร็ว ไฟเลี้ยง และ Guard ของพอร์ตนี้' : 'ตั้งค่าพอร์ตสองฝั่งของสายให้ตรงกัน');
      }
      const need = NL.Site.measure(net, link);
      if (need && need.length !== (link.length || NL.L2.LENGTH)) add('warn', ends[0].dev, `สายไป ${ends[1].dev.name} ตั้งไว้ ${link.length || NL.L2.LENGTH} เมตร แต่ตามแปลนต้องใช้ ${need.length} เมตร`, 'เปิด “อาคารและตู้” แท็บความยาวสาย แล้วกดใช้ความยาวจากแปลน');
      if (link.loss) add(link.loss === 100 ? 'bad' : 'warn', ends[0].dev, `สายไป ${ends[1].dev.name} ${link.loss === 100 ? 'เสีย' : `ทิ้งข้อมูล ${link.loss}%`}`, 'ดับเบิลคลิกที่สาย แล้วเปลี่ยนสายใหม่', link.id);
    }
  }

  /** Access Point และ Router ที่มี Wi-Fi: ช่องชนกัน, 802.1X, ตัวควบคุม และช่วงแจก IP */
  function auditAir(net, dev, add) {
    const { Wifi } = NL;
    if (!Wifi.isOn(dev)) return;
    for (const { ap, kind } of net.airNear(dev)) {
      if (!kind || !dev.radio.channel || (ap.radio.channel && ap.id < dev.id)) continue; // คู่เดียวกันบอกครั้งเดียว
      add('warn', dev, `ช่อง ${dev.air.channel} ${kind === 'same' ? 'ชนกับ' : `ทับบางส่วนกับช่อง ${ap.air.channel} ของ`} ${ap.name} เครื่องที่อยู่ตรงกลางข้อมูลจะหาย`, dev.radio.band === '2.4' ? 'ใช้ช่อง 1, 6 หรือ 11 คนละช่อง หรือให้เลือกช่องเอง' : 'เปลี่ยนเป็นคนละช่อง หรือให้เลือกช่องเอง');
    }
    if (Wifi.SECURITY[Wifi.securityOf(dev)].login) {
      if (!dev.radius.ip) add('bad', dev, 'Wi-Fi ใช้ 802.1X แต่ยังไม่ได้ตั้ง RADIUS Server', 'ใส่ IP และกุญแจร่วมของ RADIUS Server ในหน้า Wi-Fi');
      else if (dev.type === 'ap' && !dev.ip) add('bad', dev, 'Access Point ไม่มี IP จึงถาม RADIUS Server ไม่ได้', 'ตั้ง IP ในแท็บ IP และตัวควบคุม');
    }
    const join = net.joinStatus(dev);
    if (join && !join.ok && !join.wait) add('bad', dev, join.text, 'ตรวจ IP ของ Access Point และเปิดบริการควบคุม AP ที่ Server');
    if (dev.airDhcp && dev.airDhcp.on) {
      const port = dev.ports[Wifi.radioPort(dev)];
      if (!port.ip || ![dev.airDhcp.start, dev.airDhcp.end].every((ip) => NL.sameSubnet(ip, port.ip, port.mask))) add('bad', dev, `ช่วงที่แจกทาง Wi-Fi อยู่คนละวงกับ ${port.name}`, `ตั้ง IP ของ ${port.name} และช่วงที่แจกให้อยู่วงเดียวกัน`);
    }
  }

  function auditHost(net, dev, segment, owns, known, add) {
    const port = dev.ports[0];
    if (!port.link) {
      if (dev.type === 'laptop') add('bad', dev, net.wifiStatus(dev).text, 'ตั้งชื่อ Wi-Fi และรหัสผ่านให้ตรงกับ Access Point แล้ววางไว้ในระยะสัญญาณ');
      else add('warn', dev, 'ยังไม่ได้ต่อสาย', 'เดินสายไปหา Switch หรือ Router');
      return;
    }
    const wifi = net.links.get(port.link);
    if (wifi.hold && wifi.auth.state === 'fail') add('bad', dev, net.wifiStatus(dev).text, 'ตรวจชื่อผู้ใช้และรหัสที่เครื่องนี้ กับกุญแจร่วมและผู้ใช้ที่ RADIUS Server');
    if (!net.isUp(port)) return; // แจ้งเรื่องพอร์ตปิดไปแล้ว
    if (!dev.ip) {
      if (dev.v6now && dev.v6now.addr) return;
      if (!dev.dhcp) add('warn', dev, 'ยังไม่ได้ตั้ง IP', 'ตั้ง IP และ Subnet Mask หรือเลือกรับอัตโนมัติ');
      else if (!dev.dhcpBusy) add('bad', dev, 'ยังไม่ได้รับ IP จาก DHCP', 'ตรวจว่ามี DHCP Server ในวง หรือ Router ตั้ง DHCP Relay ไว้');
      return;
    }
    if (isApipa(dev.ip)) {
      add('bad', dev, `ไม่มี DHCP Server ตอบ จึงได้ IP ชั่วคราว ${dev.ip}`, 'ตรวจ DHCP Server, VLAN และ DHCP Relay แล้วขอ IP ใหม่');
      return;
    }
    const problem = NL.validateHostIp(dev.ip, dev.mask);
    if (problem) {
      add('bad', dev, problem, 'แก้ IP และ Subnet Mask ของเครื่องนี้');
      return;
    }
    const others = segment.filter((x) => x.dev !== dev && x.ip && !isApipa(x.ip));
    const routers = others.filter((x) => x.iface);
    const mine = cidr(dev.ip, dev.mask);
    const home = routers.filter((x) => NL.sameSubnet(dev.ip, x.ip, x.mask));
    const outside = Boolean(dev.gateway) && !NL.sameSubnet(dev.ip, dev.gateway, dev.mask);
    if (outside) add('bad', dev, `Default Gateway ${dev.gateway} อยู่คนละวงกับ IP ${mine}`, 'แก้ IP, Subnet Mask หรือ Gateway ให้อยู่วงเดียวกัน');
    else if (routers.length && !home.length) add('bad', dev, `IP ${mine} อยู่คนละวงกับ Router (${[...new Set(routers.map((x) => `${x.dev.name} ${cidr(x.ip, x.mask)}`))].join(', ')})`, 'ใช้ IP ในวงเดียวกับพอร์ตของ Router');
    else if (home.length && !home.some((x) => x.mask === dev.mask)) add('bad', dev, `Subnet Mask /${size(dev.mask)} ไม่ตรงกับ ${home[0].dev.name} (/${size(home[0].mask)})`, `เปลี่ยน Subnet Mask เป็น ${home[0].mask}`);
    else if (dev.gateway && !segment.some((x) => x.dev !== dev && owns(x, dev.gateway))) add('bad', dev, `ไม่พบเครื่องที่ใช้ IP ${dev.gateway} ซึ่งตั้งเป็น Default Gateway`, home.length ? `Router ในวงนี้คือ ${home.map((x) => x.ip).join(', ')}` : 'ตรวจ IP ของ Router และสายที่ต่อไปหา');
    else if (dev.gateway && !segment.some((x) => x.iface && owns(x, dev.gateway))) add('bad', dev, `Default Gateway ${dev.gateway} เป็นเครื่องปลายทาง ไม่ใช่ Router`, 'ใช้ IP ของ Router ในวงนี้');
    else if (dev.gateway && segment.some((x) => x.iface && x.ip === dev.gateway && x.iface.standby && x.iface.standby.ip)) add('warn', dev, `Default Gateway ${dev.gateway} เป็น IP ของ Router ตัวเดียว ถ้าตัวนั้นล่มจะไม่สลับไปตัวสำรอง`, `ใช้ IP ร่วม ${segment.find((x) => x.ip === dev.gateway).iface.standby.ip}`);
    else if (!dev.gateway && home.length) add('warn', dev, 'ยังไม่ได้ตั้ง Default Gateway จึงออกนอกวงไม่ได้', `ตั้งเป็น ${home[0].iface.standby ? home[0].iface.standby.ip || home[0].ip : home[0].ip}`);
    else if (!routers.length && others.length) {
      const same = others.filter((x) => NL.sameSubnet(dev.ip, x.ip, dev.mask)).length;
      if (!same) add('warn', dev, `ไม่มีเครื่องอื่นในวง ${NL.networkOf(dev.ip, dev.mask)}/${size(dev.mask)}`, 'เครื่องที่ต่อถึงกันโดยไม่มี Router ต้องอยู่วงเดียวกัน');
    }
    if (dev.dns && dev.dns !== dev.ip && !isServing(net, dev.dns, known)) add('bad', dev, `DNS Server ${dev.dns} ไม่มีอยู่ หรือไม่ได้เปิดบริการ DNS`, 'ใส่ IP ของ Server ที่เปิด DNS');
  }

  /** IP นี้ให้บริการ DNS ได้ หรือเป็น IP ภายนอกของ Router ที่ส่งต่อไปให้ Server */
  function isServing(net, ip, known) {
    const host = [...net.devices.values()].find((d) => NL.isHost(d) && d.ip === ip);
    return host ? Boolean(host.services && host.services.dns.on) : known(ip);
  }

  function auditRouter(net, dev, near, owns, add) {
    const ifaces = net.ifaces(dev);
    for (const x of ifaces) {
      if (x.svi && x.ip && !x.link) add('warn', dev, `${x.name} ยังไม่ทำงาน เพราะไม่มีพอร์ตของ VLAN ${x.vlan} ที่ใช้อยู่`, 'ตั้งพอร์ตของ Switch ให้อยู่ใน VLAN นี้');
      if (!x.svi && !x.tunnel && !x.vlan && x.link && !x.ip && !x.ip6 && !dev.ports[x.port].subs.length) add('warn', dev, `พอร์ต ${x.name} ต่อสายแล้วแต่ยังไม่มี IP`, 'ตั้ง IP ให้พอร์ตนี้ เพื่อเป็น Default Gateway ของวง');
    }
    const used = ifaces.filter((x) => x.ip);
    used.forEach((a, i) => {
      const b = used.slice(i + 1).find((y) => NL.subnetsOverlap(a.ip, a.mask, y.ip, y.mask));
      if (b) add('bad', dev, `${a.name} กับ ${b.name} อยู่วงซ้อนกัน (${cidr(a.ip, a.mask)}, ${cidr(b.ip, b.mask)})`, 'แต่ละพอร์ตของ Router ต้องอยู่คนละวง');
    });
    for (const route of net.routingTable(dev)) {
      if (route.kind !== 'static') continue;
      const name = `${route.dest}/${size(route.mask)}`;
      if (route.track && route.iface && !route.active) add('warn', dev, `เส้นทางไป ${name} ผ่าน ${route.via} ถูกพักไว้: ${net.trackOf(dev, route).why}`, 'แก้ทางหลักให้กลับมาถึงปลายทางของ IP SLA หรือตรวจค่า IP SLA');
      else if (!route.active) add('bad', dev, `เส้นทางไป ${name} ใช้ไม่ได้ เพราะไม่มีพอร์ตที่ทำงานอยู่ในวงเดียวกับ ${route.via}`, 'แก้ Next Hop หรือตรวจพอร์ตที่ไปหา Router ตัวถัดไป');
      else if (!route.iface.tunnel && !near(`${dev.id}|${route.iface.key}`).some((x) => x.dev !== dev && owns(x, route.via))) add('bad', dev, `เส้นทางไป ${name} ชี้ไปที่ ${route.via} ซึ่งไม่มีเครื่องใดใช้`, 'ใช้ IP ของ Router ตัวถัดไปในวงเดียวกัน');
    }
    const sides = new Set(ifaces.map((x) => x.nat).filter(Boolean));
    if (sides.size === 1) add('warn', dev, `ตั้ง NAT ${sides.has('inside') ? 'Inside แล้วแต่ยังไม่มี Outside' : 'Outside แล้วแต่ยังไม่มี Inside'}`, 'ตั้งพอร์ตฝั่งภายในเป็น Inside และฝั่งอินเทอร์เน็ตเป็น Outside');
    if ((dev.zones || []).length) {
      const free = used.filter((x) => !x.zone && x.link);
      if (free.length) add('warn', dev, `พอร์ต ${free.map((x) => x.name).join(', ')} ยังไม่ได้อยู่ใน Zone ใดของ Firewall`, 'เลือก Zone ให้พอร์ตในแท็บ Firewall');
    }
    for (const x of dev.forwards || []) {
      const host = [...net.devices.values()].find((d) => d.services && d.ip === x.ip);
      const web = host && host.services.web;
      const open = web && web.on && (web.port === x.inPort || (web.https && x.inPort === NL.HTTPS_PORT));
      if (!open) add('warn', dev, `Port Forwarding ${x.outPort} ส่งไปที่ ${x.ip}:${x.inPort} ซึ่งไม่มี Server ให้บริการ`, 'ตรวจ IP และพอร์ตในแท็บ NAT หรือเปิดบริการเว็บที่ Server');
    }
    for (const x of used) {
      if (!x.standby || !x.standby.ip) continue;
      const twin = near(`${dev.id}|${x.key}`).find((y) => y.dev !== dev && y.iface && y.iface.standby && y.iface.standby.group === x.standby.group);
      if (twin && twin.iface.standby.ip !== x.standby.ip && dev.id < twin.dev.id) add('bad', dev, `Gateway สำรองกลุ่ม ${x.standby.group} ใช้ IP ร่วมไม่ตรงกับ ${twin.dev.name} (${x.standby.ip} กับ ${twin.iface.standby.ip})`, 'ตั้ง IP ร่วมให้เหมือนกันทั้งกลุ่ม');
    }
    for (const x of dev.strangers || []) if (!x.why.includes('Passive')) add('warn', dev, `ใช้ ${NL.Routing.NAMES[NL.Routing.protocolOf(dev, ifaces.find((i) => i.key === x.key))]} กับ ${net.devices.get(x.id).name} ไม่ได้: ${x.why}`, 'ตั้งค่าสองฝั่งให้ตรงกันในแท็บตาราง Routing');
    for (const x of dev.rt.tunnels) {
      const { why } = net.tunnelState(dev, x.id);
      if (why) add('bad', dev, `${NL.Routing.tunnelName(x.id)} ยังใช้ไม่ได้: ${why}`, 'แก้ในแท็บ Routing หัวข้อ GRE Tunnel ของ Router ทั้งสองฝั่ง');
    }
    const spoken = NL.Routing.protocolsOf(net, dev);
    for (const x of dev.rt.redistribute) {
      const idle = [x.to, x.from].find((p) => (NL.Routing.PROTOCOLS.includes(p) && !spoken.includes(p)) || (p === 'bgp' && !(dev.bgp && dev.bgp.as)));
      if (idle) add('warn', dev, `ตั้งให้นำ ${NL.Routing.NAMES[x.from]} ไปประกาศใน ${NL.Routing.NAMES[x.to]} แต่เครื่องนี้ไม่ได้ใช้ ${NL.Routing.NAMES[idle]}`, 'เลือกโปรโตคอลให้พอร์ตในแท็บตาราง Routing');
    }
    for (const x of dev.rt.policies) if (!used.some((i) => NL.sameSubnet(i.ip, x.via, i.mask))) add('warn', dev, `Policy Routing ลำดับ ${x.seq} ใช้ Next Hop ${x.via} ซึ่งไม่อยู่วงเดียวกับพอร์ตใด`, 'ใช้ IP ของ Router ตัวถัดไปที่ต่อตรงกัน');
    for (const x of dev.bgpPeers || []) if (!x.up) add('bad', dev, `BGP กับ ${x.ip} ยังไม่เชื่อมต่อ: ${x.why}`, 'ตรวจ AS และ IP เพื่อนบ้านในแท็บ BGP');
    for (const x of dev.vpns || []) {
      const state = net.vpnState(dev, x);
      if (!state.up) add('bad', dev, `VPN ข้อ ${x.seq} ยังไม่ขึ้น: ${state.why}`, 'แก้ในแท็บ VPN ของ Router ทั้งสองฝั่ง');
    }
  }

  /** อีเมล, FTP และระเบียน DNS ที่ชี้ไปหาชื่อซึ่งไม่มี */
  function auditApps(net, dev, add) {
    const { dns, mail, files } = dev.services;
    if (mail.on) {
      if (!dev.ip) add('bad', dev, 'เปิดอีเมลไว้ แต่ Server ยังไม่มี IP', 'ตั้ง IP ให้ Server ก่อน');
      if (!mail.domain) add('bad', dev, 'เปิดอีเมลไว้ แต่ยังไม่ได้ตั้งโดเมน', 'ใส่โดเมนในแท็บอีเมล');
      else if (!mail.users.length) add('warn', dev, `โดเมน ${mail.domain} ยังไม่มีผู้ใช้อีเมล`, 'เพิ่มผู้ใช้ในแท็บอีเมล');
      if (!dev.dns) add('warn', dev, 'Mail Server ยังไม่ได้ตั้ง DNS จึงส่งอีเมลข้ามโดเมนไม่ได้', 'ใส่ DNS Server ในแท็บตั้งค่า');
    }
    if ((files.ftp || files.sftp) && !files.secret) add('bad', dev, 'เปิด FTP หรือ SFTP ไว้ แต่ยังไม่มีผู้ใช้และรหัส จึงเข้าไม่ได้', 'ตั้งผู้ใช้ในแท็บดูแลเครือข่าย หน้าไฟล์');
    if (!dns.on) return;
    const servers = [...net.devices.values()].filter((d) => d.services && d.services.dns.on);
    const known = (name) => servers.some((d) => d.services.dns.records.some((x) => x.name === name) || d.services.dns.extra.some((x) => x.type === 'CNAME' && x.name === name));
    for (const x of dns.extra) if (x.type !== 'PTR' && !known(x.value)) add('warn', dev, `ระเบียน ${x.type} ของ ${x.name} ชี้ไปที่ ${x.value} ซึ่งไม่มี DNS Server ใดรู้จัก`, 'เพิ่มชื่อนั้นพร้อม IP ในแท็บ DNS หรือแก้ปลายทาง');
  }

  function auditServer(net, dev, known, add) {
    const { dhcp, dns } = dev.services;
    if (dhcp.on) {
      if (!dev.ip) add('bad', dev, 'เปิด DHCP ไว้ แต่ Server ยังไม่มี IP', 'ตั้ง IP ให้ Server ก่อน');
      if (!dhcp.pools.length) add('warn', dev, 'เปิด DHCP ไว้ แต่ยังไม่มีช่วง IP ที่จะแจก', 'เพิ่มช่วงแจกในแท็บ DHCP');
      for (const pool of dhcp.pools) if (pool.gateway && !NL.sameSubnet(pool.start, pool.gateway, pool.mask)) add('bad', dev, `ช่วงแจก ${pool.start} ให้ Gateway ${pool.gateway} ซึ่งอยู่คนละวง`, 'แก้ Gateway ของช่วงแจกในแท็บ DHCP');
    }
    auditApps(net, dev, add);
    if (dns.on) for (const x of dns.records) if (x.ip && !x.ip.includes(':') && !known(x.ip)) add('warn', dev, `DNS ชื่อ ${x.name} ชี้ไปที่ ${x.ip} ซึ่งไม่มีเครื่องใดใช้`, 'แก้ IP ของชื่อนี้ในแท็บ DNS');
  }

  /* ------------------------------------------------------------------ */
  /* ดูตาราง                                                              */
  /* ------------------------------------------------------------------ */
  /** ตารางทั้งหมดของอุปกรณ์  [{title, headers, rows, empty}] */
  function tablesOf(net, dev) {
    const list = [];
    if (dev.type === 'switch' || dev.type === 'ap') {
      list.push({
        title: 'ตาราง MAC', headers: ['MAC Address', 'VLAN', 'พอร์ต', 'เครื่อง'], empty: 'ยังว่าง จะเรียนรู้เมื่อมีเฟรมวิ่งผ่าน',
        rows: [...dev.macTable.values()].map((x) => [x.mac, String(x.vlan), dev.ports[x.port].name, macOwner(net, x.mac)]),
      });
    }
    if (NL.isRouter(dev)) {
      const origin = { connected: 'ต่อตรง', static: 'Static', rip: 'RIP', ospf: 'OSPF', eigrp: 'EIGRP', bgp: 'BGP' };
      const state = (x) => (x.best ? '' : x.active ? ' (สำรอง)' : ' (ใช้ไม่ได้)');
      list.push({
        title: 'ตาราง Routing', headers: ['ปลายทาง', 'ส่งต่อไปที่', 'พอร์ต', 'ที่มา'], empty: 'ยังว่าง ตั้ง IP ให้พอร์ตก่อน',
        rows: net.routingTable(dev).map((x) => [`${x.dest}/${size(x.mask)}`, x.via || '-', x.iface ? x.iface.name : '-', origin[x.kind] + (x.ext ? ' จากนอก' : '') + (x.drop ? ' (วงที่รวมไว้ ทิ้งวงย่อยที่ไม่มีจริง)' : '') + state(x)]),
      });
      const six = dev.type === 'router' ? net.routingTable6(dev) : [];
      if (six.length) {
        list.push({
          title: 'ตาราง Routing ของ IPv6', headers: ['ปลายทาง', 'ส่งต่อไปที่', 'พอร์ต', 'ที่มา'], empty: '',
          rows: six.map((x) => [`${x.dest}/${x.prefix}`, x.via || '-', x.iface ? x.iface.name : '-', { ...origin, ospf: 'OSPFv3' }[x.kind] + state(x)]),
        });
      }
    }
    if (NL.isHost(dev) || NL.isRouter(dev)) {
      list.push({
        title: 'ตาราง ARP', headers: ['IP Address', 'MAC Address', 'เครื่อง'], empty: 'ยังว่าง จะถาม ARP เมื่อต้องส่งข้อมูล',
        rows: [...dev.arp].map(([ip, mac]) => [ip, mac, macOwner(net, mac)]),
      });
    }
    if (dev.type === 'router') {
      list.push({
        title: 'ตาราง NAT', headers: ['ชนิด', 'ฝั่งภายใน', 'ฝั่งภายนอก', 'คุยกับ'], empty: 'ยังว่าง จะขึ้นเมื่อมีข้อมูลข้ามระหว่าง Inside กับ Outside',
        rows: [...dev.nat].map(([id, x]) => [x.proto, x.outPort ? `${x.inside}:${x.inPort}` : `${x.inside} #${id}`, x.outPort ? `${x.outside}:${x.outPort}` : `${x.outside} #${id}`, x.dst]).reverse(),
      });
    }
    return list;
  }

  function macOwner(net, mac) {
    const found = [...net.devices.values()].find((d) => d.ports.some((p) => p.mac === mac));
    return found ? found.name : '-';
  }

  /* ------------------------------------------------------------------ */
  /* คำนวณ Subnet                                                         */
  /* ------------------------------------------------------------------ */
  const maskOf = (bits) => NL.ipToStr(bits ? (0xffffffff << (32 - bits)) >>> 0 : 0);

  /** รับ 192.168.1.10/26, 192.168.1.10 255.255.255.192 หรือ IP เปล่า (ใช้ spare)  คืน {ip, bits} หรือ {error} */
  function parseCidr(text, spare) {
    const [ip, tail, more] = String(text).trim().split(/\s*\/\s*|\s+/);
    if (NL.parseIp(ip || '') === null) return { error: 'IP ไม่ถูกต้อง (ตัวอย่าง 192.168.1.10/24)' };
    if (more !== undefined) return { error: 'ใส่ได้ครั้งละ 1 วง (ตัวอย่าง 192.168.1.10/24)' };
    if (tail === undefined || tail === '') return { ip: NL.ipToStr(NL.parseIp(ip)), bits: spare };
    if (/^\d{1,2}$/.test(tail) && Number(tail) <= 32) return { ip: NL.ipToStr(NL.parseIp(ip)), bits: Number(tail) };
    if (NL.isValidRouteMask(tail)) return { ip: NL.ipToStr(NL.parseIp(ip)), bits: size(tail) };
    return { error: 'Subnet Mask ไม่ถูกต้อง ใช้ /0 ถึง /32 หรือรูปแบบ 255.255.255.0' };
  }

  function kindOfIp(ip) {
    const inside = (net, bits) => NL.sameSubnet(ip, net, maskOf(bits));
    if (inside('10.0.0.0', 8) || inside('172.16.0.0', 12) || inside('192.168.0.0', 16)) return 'IP ภายใน (Private) ใช้ในองค์กรหรือบ้านได้';
    if (inside('127.0.0.0', 8)) return 'Loopback ใช้ภายในเครื่องตัวเอง';
    if (inside('169.254.0.0', 16)) return 'APIPA ได้มาเมื่อไม่มี DHCP Server ตอบ';
    if (inside('100.64.0.0', 10)) return 'ช่วงที่ผู้ให้บริการใช้ทำ NAT (CGNAT)';
    if (inside('0.0.0.0', 8)) return 'ช่วงสงวน ใช้กับเครื่องไม่ได้';
    if (inside('224.0.0.0', 4)) return 'Multicast ใช้กับเครื่องไม่ได้';
    if (inside('240.0.0.0', 4)) return 'ช่วงสงวน ใช้กับเครื่องไม่ได้';
    return 'IP สาธารณะ (Public) ใช้บนอินเทอร์เน็ต';
  }

  function subnet(ip, bits) {
    const mask = maskOf(bits);
    const start = NL.parseIp(NL.networkOf(ip, mask));
    const total = 2 ** (32 - bits);
    const end = start + total - 1;
    const pair = bits >= 31; // /31 ใช้เชื่อม Router สองตัว และ /32 คือเครื่องเดียว จึงไม่มี Network กับ Broadcast แยก
    return {
      ip, bits, mask, total,
      wildcard: NL.ipToStr(~NL.parseIp(mask) >>> 0),
      network: NL.ipToStr(start),
      broadcast: pair ? '' : NL.ipToStr(end),
      first: NL.ipToStr(pair ? start : start + 1),
      last: NL.ipToStr(pair ? end : end - 1),
      hosts: pair ? total : total - 2,
      kind: kindOfIp(ip),
    };
  }

  /** แบ่งวงใหญ่ให้พอดีกับจำนวนเครื่องที่ต้องการ (VLSM) วงใหญ่ได้ก่อน  คืน {rows, left} หรือ {error} */
  function divide(ip, bits, needs) {
    const base = subnet(ip, bits);
    const end = NL.parseIp(base.network) + base.total;
    let at = NL.parseIp(base.network);
    const rows = [];
    for (const need of [...needs].sort((a, b) => b - a)) {
      let width = 2;
      while (2 ** width - 2 < need) width++;
      if (at + 2 ** width > end) return { error: `วง ${base.network}/${bits} มีที่ไม่พอ วงที่ต้องการ ${need} เครื่องใส่ไม่ลง` };
      rows.push({ need, ...subnet(NL.ipToStr(at), 32 - width) });
      at += 2 ** width;
    }
    return { rows, left: end - at };
  }

  /** แปลง "50, 20, 10" เป็นตัวเลข  คืน [ตัวเลข] หรือ null ถ้าผิดรูปแบบ */
  function parseNeeds(text) {
    const parts = String(text).split(/[\s,]+/).filter(Boolean);
    if (!parts.length || parts.length > 64 || !parts.every((x) => /^\d{1,8}$/.test(x) && Number(x) > 0)) return null;
    return parts.map(Number);
  }

  /* ------------------------------------------------------------------ */
  /* ตาราง IP ทั้งแล็บ                                                     */
  /* ------------------------------------------------------------------ */
  const PLAN_HEADERS = ['อุปกรณ์', 'ชนิด', 'พอร์ต', 'IP', 'Subnet Mask', 'Gateway', 'DNS', 'ที่มา', 'IPv6', 'MAC'];

  /** แถวของทุกเครื่องและทุกพอร์ตที่มีหรือควรมี IP  [{id, cells}] ตามลำดับ PLAN_HEADERS */
  function ipPlan(net) {
    const rows = [];
    for (const dev of net.devices.values()) {
      const kind = dev.type === 'note' ? '' : NL.kindLabel(dev);
      if (NL.isHost(dev)) {
        const six = (dev.v6now && dev.v6now.addr) || '';
        const source = dev.dhcp ? (isApipa(dev.ip) ? 'ชั่วคราว (APIPA)' : 'DHCP') : dev.ip ? 'ตั้งเอง' : '';
        rows.push({ id: dev.id, ip: dev.ip, cells: [dev.name, kind, dev.ports[0].name, dev.ip, dev.ip ? dev.mask : '', dev.gateway, dev.dns, source, six, dev.ports[0].mac] });
      } else if (NL.hasStack(dev)) {
        for (const x of net.ifaces(dev)) {
          if (!x.ip && !x.ip6) continue;
          rows.push({ id: dev.id, ip: x.ip, cells: [dev.name, kind, x.name, x.ip, x.ip ? x.mask : '', '', '', x.standby && x.standby.ip ? `ตั้งเอง, IP ร่วม ${x.standby.ip}` : 'ตั้งเอง', x.ip6 ? `${x.ip6}/${x.prefix6}` : '', x.mac] });
        }
      }
    }
    const rank = (x) => (x.ip ? NL.parseIp(x.ip) : Infinity);
    return rows.sort((a, b) => rank(a) - rank(b) || a.cells[0].localeCompare(b.cells[0], 'th', { numeric: true }));
  }

  /** ข้อความ CSV เปิดด้วย Excel ได้ (มี BOM ให้อ่านภาษาไทยถูก) ช่องที่ขึ้นต้นเหมือนสูตรจะถูกกันไว้ */
  function toCsv(headers, rows) {
    const cell = (value) => {
      const text = String(value);
      const safe = /^[=+\-@\t]/.test(text) ? "'" + text : text;
      return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    return '\ufeff' + [headers, ...rows].map((row) => row.map(cell).join(',')).join('\n');
  }

  NL.Tools = { trace, audit, segments, endpointsOf, tablesOf, parseCidr, subnet, divide, parseNeeds, ipPlan, PLAN_HEADERS, toCsv, maskOf };
})();
