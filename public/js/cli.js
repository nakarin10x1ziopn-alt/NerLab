/*
 * NetLab CLI
 * โหมดคำสั่งแบบอุปกรณ์จริง (enable, configure terminal, interface, no ...) และ running-config / startup-config
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก console.js เพราะคำสั่งส่วนใหญ่แปลงเป็นคำสั่งของ NL.Console ให้ผลเหมือนกันทุกทาง
 *
 * NL.Cli.run(ctx, raw, print)            ctx เหมือน NL.Console บวก session = NL.Cli.session()
 * NL.Cli.help(dev, session, raw)         ข้อความเมื่อกด ?
 * NL.Cli.complete(dev, session, raw)     ข้อความที่เติมแล้วเมื่อกด Tab หรือ null
 * NL.Cli.config(dev)                     running-config เป็นข้อความ
 * NL.Cli.preview(dev, text, replace)     ลองใช้ Config โดยยังไม่แตะของจริง
 */
'use strict';

(function () {
  const NL = window.NL;
  const { Problem } = NL.Console;
  const fail = (text) => {
    throw new Problem(text);
  };

  /* ------------------------------------------------------------------ */
  /* running-config                                                      */
  /* ------------------------------------------------------------------ */
  const wild = (mask) => NL.ipToStr(~NL.parseIp(mask) >>> 0);
  const side4 = (ip, mask) => (mask === '0.0.0.0' ? 'any' : mask === '255.255.255.255' ? `host ${ip}` : `${ip} ${wild(mask)}`);
  const side6 = (ip, prefix) => (prefix === 0 ? 'any' : prefix === 128 ? `host ${ip}` : `${ip}/${prefix}`);
  const SERVICES = { esp: ['esp', 0], http: ['tcp', 80], https: ['tcp', 443], dns: ['udp', 53], dhcp: ['udp', 67], ssh: ['tcp', 22], telnet: ['tcp', 23], tacacs: ['tcp', 49], snmp: ['udp', 161], syslog: ['udp', 514], ntp: ['udp', 123], tftp: ['udp', 69], radius: ['udp', 1812], smtp: ['tcp', 25], pop3: ['tcp', 110], ftp: ['tcp', 21] };

  /** กฎ ACL หนึ่งข้อในรูปคำสั่ง */
  function ruleLine(dev, rule, six) {
    const [proto, port] = (six && rule.proto === 'dhcp' && ['udp', 547]) || SERVICES[rule.proto] || [rule.proto === 'any' ? (six ? 'ipv6' : 'ip') : rule.proto, 0];
    const src = six ? side6(rule.src, rule.srcPrefix) : side4(rule.src, rule.srcMask);
    const dst = six ? side6(rule.dst, rule.dstPrefix) : side4(rule.dst, rule.dstMask);
    const at = rule.port < 0 ? '' : ` interface ${dev.ports[rule.port].name}${rule.vlan ? '.' + rule.vlan : ''}`;
    return `${rule.action} ${proto} ${src} ${dst}${port ? ` eq ${port}` : ''}${at}`;
  }

  const portLines = (port) => [...(port.desc ? [` description ${port.desc}`] : []), ...(port.off ? [' shutdown'] : [])];
  const addressLines = (x, dev) => [
    ...(x.ip ? [` ip address ${x.ip} ${x.mask}`] : []),
    ...(x.nat ? [` ip nat ${x.nat}`] : []),
    ...(x.helper ? [` ip helper-address ${x.helper}`] : []),
    ...(x.area ? [` ip ospf 1 area ${x.area}`] : []),
    ...(x.passive && !dev.routing ? [' ip ospf passive-interface'] : []),
    ...(x.standby ? standbyLines(x.standby) : []),
    ...(x.ip6 ? [` ipv6 address ${x.ip6}/${x.prefix6}`] : []),
    ...(x.helper6 ? [` ipv6 dhcp relay destination ${x.helper6}`] : []),
    ...(x.zone ? [` zone-member security ${x.zone}`] : []),
    ...NL.Routing.ifaceCliLines(dev, x),
  ];
  const standbyLines = ({ group, ip, priority, preempt }) => [
    ` standby ${group}${ip ? ` ip ${ip}` : ''}`,
    ...(priority === 100 ? [] : [` standby ${group} priority ${priority}`]),
    ...(preempt ? [` standby ${group} preempt`] : []),
  ];

  function switchPortLines(port) {
    const lines = [];
    const { secure } = port;
    if (port.vlan !== 1) lines.push(` switchport access vlan ${port.vlan}`);
    if (port.mode === 'trunk') lines.push(' switchport mode trunk');
    if (port.native !== 1) lines.push(` switchport trunk native vlan ${port.native}`);
    if (port.allowed) lines.push(` switchport trunk allowed vlan ${port.allowed}`);
    if (secure.max !== 1) lines.push(` switchport port-security maximum ${secure.max}`);
    if (secure.action !== 'shutdown') lines.push(` switchport port-security violation ${secure.action}`);
    if (secure.sticky) lines.push(' switchport port-security mac-address sticky');
    for (const mac of secure.macs) lines.push(` switchport port-security mac-address ${mac}`);
    if (secure.on) lines.push(' switchport port-security');
    if (port.group) lines.push(` channel-group ${port.group} mode ${port.lacp}`);
    if (port.dhcpTrust) lines.push(' ip dhcp snooping trust');
    if (port.arpTrust) lines.push(' ip arp inspection trust');
    return lines;
  }

  /** ชื่อทางเข้าออกที่เป็น Passive */
  const passiveNames = (dev) => (dev.type === 'switch'
    ? dev.svis.filter((x) => x.passive).map((x) => 'vlan' + x.vlan)
    : [...dev.ports.flatMap((p) => [...(p.passive ? [p.name] : []), ...p.subs.filter((x) => x.passive).map((x) => `${p.name}.${x.vlan}`)]), ...dev.rt.tunnels.filter((x) => x.passive).map((x) => NL.Routing.tunnelName(x.id))]);

  /** ค่าทั้งหมดของเครื่อง วางกลับเข้าเครื่องเปล่าแล้วต้องได้ค่าเดิม ถ้าเพิ่มค่าตั้งใหม่ต้องเพิ่มที่นี่ด้วย */
  function config(dev) {
    const isSwitch = dev.type === 'switch';
    const near = [...(dev.cdp ? [] : ['no cdp run']), ...(dev.lldp ? ['lldp run'] : [])];
    const parts = [[`hostname ${dev.name}`], ...(near.length ? [near] : [])];
    if (isSwitch) {
      if (!dev.stp) parts.push(['no spanning-tree']);
      if (dev.priority !== 32768) parts.push([`spanning-tree priority ${dev.priority}`]);
      if (dev.stpVlans.length) parts.push(dev.stpVlans.map((x) => `spanning-tree vlan ${x.vlan} priority ${x.priority}`));
      if (dev.poeBudget !== NL.L2.POE_BUDGET) parts.push([`power inline budget ${dev.poeBudget}`]);
      for (const x of dev.vlans) parts.push([`vlan ${x.vlan}`, ` name ${x.name}`]);
      for (const port of dev.ports) parts.push([`interface ${port.name}`, ...switchPortLines(port), ...NL.L2.cliLines(dev, port), ...portLines(port)]);
      for (const x of dev.svis) parts.push([`interface vlan${x.vlan}`, ...addressLines(x, dev)]);
      if (dev.layer3) parts.push(['ip routing']);
      const guards = [
        ...(dev.snooping.vlans ? [`ip dhcp snooping vlan ${dev.snooping.vlans}`] : []),
        ...(dev.snooping.on ? ['ip dhcp snooping'] : []),
        ...(dev.inspection.on ? [dev.inspection.vlans ? `ip arp inspection vlan ${dev.inspection.vlans}` : 'ip arp inspection'] : []),
        ...dev.arpAllow.map((x) => `ip source binding ${x.mac} vlan ${x.vlan} ${x.ip}`),
      ];
      if (guards.length) parts.push(guards);
    } else {
      if (dev.zones.length) parts.push(dev.zones.map((x) => `zone security ${x}`));
      for (const port of dev.ports) {
        const extra = port.cost !== 10 ? [` ip ospf cost ${port.cost}`] : [];
        parts.push([`interface ${port.name}`, ...addressLines(port, dev), ...extra, ...NL.Wifi.cliLines(dev, port), ...NL.L2.cliLines(dev, port), ...portLines(port)]);
        for (const x of port.subs) parts.push([`interface ${port.name}.${x.vlan}`, ` encapsulation dot1q ${x.vlan}`, ...addressLines(x, dev)]);
      }
      for (const x of dev.rt.tunnels) parts.push([`interface ${NL.Routing.tunnelName(x.id)}`, ...addressLines(x, dev), ...NL.Routing.tunnelCliLines(x)]);
    }
    parts.push(...NL.Routing.routerParts(dev, passiveNames(dev)));
    if (!isSwitch && dev.bgp.as) {
      parts.push([`router bgp ${dev.bgp.as}`, ...dev.bgp.peers.map((x) => ` neighbor ${x.ip} remote-as ${x.as}`), ...dev.bgp.networks.map((x) => ` network ${x.dest} mask ${x.mask}`), ...NL.Routing.redistributeLines(dev, 'bgp')]);
    }
    parts.push(...NL.Mgmt.cliParts(dev));
    parts.push(...NL.Routing.slaParts(dev));
    if (dev.routes.length) parts.push(dev.routes.map((x) => `ip route ${x.dest} ${x.mask} ${x.via}${x.distance ? ` ${x.distance}` : ''}${x.track ? ` track ${x.track}` : ''}`));
    parts.push(...NL.Routing.policyParts(dev));
    if (!isSwitch) {
      if (dev.routing6) parts.push(['ipv6 router ospf 1']);
      const pairs = [...new Set(dev.zoneRules.map((x) => `${x.from} ${x.to}`))];
      for (const pair of pairs) {
        const [from, to] = pair.split(' ');
        parts.push([`zone-pair security ${from}-${to} source ${from} destination ${to}`, ...dev.zoneRules.filter((x) => x.from === from && x.to === to).map((x) => ` inspect ${x.proto}`)]);
      }
      for (const x of dev.vpns) {
        parts.push([`crypto map NETLAB ${x.seq} ipsec-isakmp`,
          ...(x.peer ? [` set peer ${x.peer}`] : []),
          ...(x.secret ? [` set pre-shared-key ${x.secret}`] : []),
          ...(x.local ? [` match local ${x.local} ${wild(x.localMask)}`] : []),
          ...(x.remote ? [` match remote ${x.remote} ${wild(x.remoteMask)}`] : [])]);
      }
      if (dev.routes6.length) parts.push(dev.routes6.map((x) => `ipv6 route ${x.dest}/${x.prefix} ${x.via}`));
      if (dev.forwards.length) parts.push(dev.forwards.map((x) => `ip nat inside source static tcp ${x.ip} ${x.inPort} ${x.outPort}`));
      if (dev.natStatic.length) parts.push(dev.natStatic.map((x) => `ip nat inside source static ${x.inside} ${x.outside}`));
      const pool = dev.natPool;
      if (pool.start) parts.push([`ip nat pool NETLAB ${pool.start} ${pool.end}`, `ip nat inside source list 1 pool NETLAB${pool.overload ? ' overload' : ''}`]);
      const four = [
        ...dev.acl.map((x) => ' ' + ruleLine(dev, x, false)),
        ...(dev.aclDefault === 'deny' ? [' default deny'] : []),
        ...(dev.aclStateful ? [' stateful'] : []),
        ...(dev.aclSilent ? [' silent'] : []),
      ];
      if (four.length) parts.push(['ip access-list extended NETLAB', ...four]);
      const six = [...dev.acl6.map((x) => ' ' + ruleLine(dev, x, true)), ...(dev.acl6Default === 'deny' ? [' default deny'] : [])];
      if (six.length) parts.push(['ipv6 access-list NETLAB6', ...six]);
    }
    return parts.map((lines) => lines.join('\n')).join('\n!\n') + '\n!\nend';
  }

  /** 'none' = ยังไม่เคยบันทึก, 'saved' = ตรงกัน, 'changed' = มีค่าที่ยังไม่ได้บันทึก */
  const savedState = (dev) => (!dev.startup ? 'none' : dev.startup === config(dev) ? 'saved' : 'changed');

  /* ------------------------------------------------------------------ */
  /* เทียบ Config                                                        */
  /* ------------------------------------------------------------------ */
  /** คืน [{type: 'same'|'add'|'del', text, head}]  head = หัวข้อที่บรรทัดย่อยนั้นอยู่ */
  function compare(before, after) {
    const read = (text) => {
      let head = '';
      return text.split('\n').filter((x) => x.trim() && x.trim() !== '!').map((line) => {
        if (!line.startsWith(' ')) head = line;
        return { text: line, head, key: head + '\n' + line };
      });
    };
    const a = read(before);
    const b = read(after);
    const size = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) size[i][j] = a[i].key === b[j].key ? size[i + 1][j + 1] + 1 : Math.max(size[i + 1][j], size[i][j + 1]);
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i].key === b[j].key) {
        out.push({ type: 'same', ...b[j++] });
        i++;
      } else if (j >= b.length || (i < a.length && size[i + 1][j] >= size[i][j + 1])) out.push({ type: 'del', ...a[i++] });
      else out.push({ type: 'add', ...b[j++] });
    }
    return out;
  }

  /** เฉพาะบรรทัดที่ต่าง พร้อมหัวข้อที่บรรทัดนั้นอยู่ */
  function changes(before, after) {
    const out = [];
    let shown = '';
    for (const x of compare(before, after)) {
      if (x.type === 'same') continue;
      if (x.text !== x.head && shown !== x.head) out.push({ type: 'same', text: x.head });
      shown = x.head;
      out.push({ type: x.type, text: x.text });
    }
    return out;
  }

  const MARK = { same: '  ', add: '+ ', del: '- ' };

  /* ------------------------------------------------------------------ */
  /* ใช้ Config ทั้งชุด                                                   */
  /* ------------------------------------------------------------------ */
  const copyOf = (value) => JSON.parse(JSON.stringify(value));

  /** เครื่องเดียวในเครือข่ายว่าง ใช้ลองค่าโดยไม่คำนวณทั้งแล็บใหม่ทุกบรรทัด */
  function sandbox(json) {
    const net = new NL.Network();
    net.load({ devices: [json], links: [] });
    return { net, sim: null, dev: net.devices.get(json.id) };
  }

  const exported = (dev) => copyOf(NL.exportDevice(dev));

  /** ค่าโรงงาน: เหลือแค่ตัวเครื่อง ชื่อบนผัง และ MAC */
  const blank = (json) => ({ id: json.id, type: json.type, ...(json.model ? { model: json.model } : {}), name: json.name, x: json.x, y: json.y, ports: json.ports.map(({ name, mac }) => ({ name, mac })), startup: json.startup, ...(json.place ? { place: json.place } : {}), ...(json.airLeases ? { airLeases: json.airLeases } : {}), ...(json.bindings ? { bindings: json.bindings } : {}) });

  const LINE_LIMIT = 2000;

  /**
   * ลองใช้ Config ในเครื่องจำลองแยก  replace = เริ่มจากเครื่องเปล่า
   * คืน {json, before, after, errors: [{line, text, why}], used}
   */
  async function preview(dev, text, replace) {
    const start = exported(dev);
    const box = sandbox(replace ? blank(start) : start);
    const session = { ...newSession(), mode: 'config' };
    const errors = [];
    let used = 0;
    const lines = String(text).split(/\r?\n/);
    for (const [index, raw] of lines.slice(0, LINE_LIMIT).entries()) {
      const line = raw.trim();
      if (line === '!') session.mode = 'config'; // จบหัวข้อ บรรทัดต่อไปเป็นค่าของทั้งเครื่อง เช่น radius-server ไม่ใช่ของพอร์ตก่อนหน้า
      if (!line || line.startsWith('!') || line.startsWith('#')) continue;
      if (/^(end|exit|enable|configure terminal|conf t|building configuration.*|current configuration.*)$/i.test(line)) {
        session.mode = 'config';
        continue;
      }
      try {
        await configLine({ ...box, session, refresh() {}, busy: () => fail('คำสั่งนี้ใช้ใน Config ไม่ได้') }, line, () => {});
        used++;
      } catch (err) {
        if (!(err instanceof Problem)) throw err;
        errors.push({ line: index + 1, text: line, why: err.message });
      }
    }
    if (lines.length > LINE_LIMIT) errors.push({ line: LINE_LIMIT + 1, text: '', why: `รับได้ไม่เกิน ${LINE_LIMIT} บรรทัด` });
    return { json: exported(box.dev), before: config(dev), after: config(box.dev), errors, used };
  }

  /** ใช้ผลจาก preview กับเครื่องจริงเป็นขั้นเดียว */
  const commit = (net, dev, result) => net.configureDevice(dev.id, { ...result.json, x: dev.x, y: dev.y, startup: dev.startup });

  const save = (net, dev) => net.updateDevice(dev.id, { startup: config(dev) });

  /** รีบูต: ค่าที่ไม่ได้บันทึกหายไป  คืนรายการบรรทัดที่อ่านไม่ได้ */
  async function reload(net, dev) {
    const result = await preview(dev, dev.startup, true);
    commit(net, dev, result);
    return result.errors;
  }

  /** เติม startup-config ให้ Router และ Switch ทุกตัวในแล็บ (ใช้สร้างแล็บตัวอย่างและโจทย์) */
  function saveLab(lab) {
    const net = new NL.Network();
    net.load(copyOf(lab));
    for (const item of lab.devices) if (item.type === 'router' || item.type === 'switch') item.startup = config(net.devices.get(item.id));
    return lab;
  }

  /* ------------------------------------------------------------------ */
  /* ตัวช่วยของคำสั่ง                                                     */
  /* ------------------------------------------------------------------ */
  const newSession = () => ({ mode: 'exec', targets: [], ask: null });

  /** ข้อความจากคำสั่งแบบเดิม เปลี่ยนวิธีแก้ที่แนะนำให้เป็นคำสั่งของโหมดนี้ */
  const reword = (text) => text
    .replace(/set port \S+ security off/g, 'no switchport port-security')
    .replace(/set port \S+ security clear/g, 'no switchport port-security mac-address')
    .replace(/set port \S+ security max/g, 'switchport port-security maximum')
    .replace(/set layer3 on/g, 'ip routing')
    .replace(/set bgp <เลข AS>/g, 'router bgp <AS>')
    .replace(/remove route/g, 'no ip route')
    .replace(/remove static/g, 'no ip nat inside source static')
    .replace(/ตั้งด้วย set standby/g, 'ตั้งที่พอร์ตด้วย standby 1 ip <ip ร่วม>')
    .replace(/set vpn <เลขข้อ>.*$/g, 'crypto map NETLAB <เลข> ipsec-isakmp แล้วตั้ง set peer, set pre-shared-key, match local และ match remote')
    .replace(/สร้างด้วย set vpn/g, 'สร้างด้วย crypto map NETLAB 10 ipsec-isakmp')
    .replace(/add zone/g, 'zone security')
    .replace(/set zone <พอร์ต>/g, 'zone-member security ที่พอร์ต เช่น')
    .replace(/add policy <Zone> to <Zone> any/g, 'zone-pair security <ชื่อ> source <Zone> destination <Zone> แล้ว inspect any')
    .replace(/set ip (\S+) <ip>\/<prefix>/g, 'ip address ที่ interface $1')
    .replace(/add peer <ip> as <AS>/g, 'neighbor <ip> remote-as <AS>');

  /** เรียกคำสั่งแบบเดิม เงียบเมื่อสำเร็จเหมือนเครื่องจริง และบอกเฉพาะสิ่งที่ต้องระวัง */
  async function old(cx, ...words) {
    const said = [];
    try {
      await NL.Console.execute(cx, words.map(String), (line) => said.push(line));
    } catch (err) {
      if (err instanceof Problem) throw new Problem(reword(err.message));
      throw err;
    }
    for (const line of said) if (/ซ้ำกับ|\(.+\)$|จะใช้งานได้เมื่อ/.test(line) && !/EtherChannel \d \(\w+\)$/.test(line)) cx.print(reword(line));
  }

  const show = (...words) => async (cx) => {
    try {
      await NL.Console.execute(cx, ['show', ...words], cx.print);
    } catch (err) {
      if (err instanceof Problem) throw new Problem(reword(err.message));
      throw err;
    }
  };

  const update = (cx, patch) => cx.net.updateDevice(cx.dev.id, patch);
  const number = (value, low, high, label) => (/^\d+$/.test(value) && Number(value) >= low && Number(value) <= high ? Number(value) : fail(`${label} ต้องเป็นเลข ${low} ถึง ${high}`));
  const ip4 = (value, label) => (NL.parseIp(value) === null ? fail(`${label} ไม่ถูกต้อง (${value})`) : NL.ipToStr(NL.parseIp(value)));

  /** "ip mask" หรือ "ip/prefix" -> ip/prefix */
  function cidr(rest) {
    const [ip, mask, extra] = rest.split(/\s+/);
    if (extra !== undefined) fail('วิธีใช้: ip address <ip> <mask> เช่น ip address 192.168.1.254 255.255.255.0');
    if (ip.includes('/') && !mask) return ip;
    if (!mask || !NL.isValidMask(mask)) fail('ต้องมี Subnet Mask เช่น ip address 192.168.1.254 255.255.255.0');
    return `${ip4(ip, 'IP')}/${NL.prefixLength(mask)}`;
  }

  /** ชื่อที่พิมพ์ -> ชื่อพอร์ตจริง รับ p1, lan1.10, vlan10, g0/1 และช่วง p1-4,p7 */
  function interfaces(dev, value, many) {
    const names = [];
    const add = (name) => names.includes(name) || names.push(name);
    const isSwitch = dev.type === 'switch';
    const wired = dev.ports.filter((p) => !p.radio);
    const radio = dev.ports.find((p) => p.radio);
    const last = `${wired[0].name} ถึง ${wired[wired.length - 1].name}${radio ? ` และ ${radio.name}` : ''}`;
    const real = (index) => (wired[index] ? wired[index].name : fail(`ไม่มีพอร์ตนี้ เครื่องนี้มี ${last}`));
    for (const part of value.toLowerCase().replace(/\s+/g, '').split(',')) {
      const svi = part.match(/^vlan(\d{1,4})$/);
      const sub = part.match(/^(?:lan(\d)|(?:g|gi|gigabitethernet|f|fa|fastethernet)0\/(\d))\.(\d{1,4})$/);
      const plain = part.match(/^(p|lan)(\d{1,2})(?:-(?:p|lan)?(\d{1,2}))?$/);
      // ชื่อพอร์ตของเครื่องจริง: Switch เริ่มที่ 0/1 ส่วน Router เริ่มที่ 0/0
      const other = part.match(/^(?:g|gi|gigabitethernet|f|fa|fastethernet)0\/(\d{1,2})(?:-(\d{1,2}))?$/);
      const tunnel = part.match(/^tunnel(\d{1,3})$/);
      if (tunnel && !isSwitch) add(`tunnel${number(tunnel[1], 1, 255, 'เลขอุโมงค์')}`);
      else if (radio && (part === radio.name || part === 'dot11radio0')) add(radio.name);
      else if (svi && isSwitch) add(`vlan${number(svi[1], 1, 4094, 'VLAN')}`);
      else if (sub && !isSwitch) add(`${real(sub[1] ? Number(sub[1]) - 1 : Number(sub[2]))}.${number(sub[3], 2, 4094, 'VLAN')}`);
      else if ((plain && (plain[1] === 'p') === isSwitch) || other) {
        const base = plain || isSwitch ? 1 : 0;
        const from = Number(plain ? plain[2] : other[1]) - base;
        const to = (plain ? plain[3] : other[2]) === undefined ? from : Number(plain ? plain[3] : other[2]) - base;
        if (to < from) fail(`ช่วงพอร์ต “${part}” ไม่ถูกต้อง`);
        for (let i = from; i <= to; i++) add(real(i));
      } else fail(`ไม่รู้จักพอร์ต “${part}” ของเครื่องนี้มี ${last}${isSwitch ? ' และ vlan10' : ' และ Sub-interface เช่น lan1.10'}`);
    }
    if (!many && names.length > 1) fail('เลือกหลายพอร์ตใช้ interface range');
    return names;
  }

  const kindOf = (dev, name) => (dev.type === 'switch' ? (name.startsWith('vlan') ? 'svi' : 'sport') : name.startsWith('tunnel') ? 'rtun' : name.includes('.') ? 'rsub' : 'rport');
  const portOf = (dev, name) => dev.ports.find((p) => p.name === name);

  /** แก้ค่าของ Routing เพิ่มเติม (routing.js) ค่าผิดให้ขึ้นข้อความแบบคำสั่งอื่น */
  function routing(cx, key, words, remove) {
    try {
      NL.Routing.edit(cx.net, cx.dev, key, words.map(String), remove);
    } catch (err) {
      fail(reword(err.message));
    }
  }

  function openInterface(cx, value, many) {
    const targets = interfaces(cx.dev, value, many);
    const kinds = new Set(targets.map((name) => kindOf(cx.dev, name)));
    if (kinds.size > 1) fail('ช่วงเดียวกันต้องเป็นพอร์ตชนิดเดียวกัน');
    if (kinds.has('rtun') && !NL.Routing.tunnelSlot(cx.dev, targets[0])) routing(cx, 'tunnel', [targets[0].slice(6)]);
    Object.assign(cx.session, { mode: [...kinds][0], targets });
  }

  /** ทำกับทุกพอร์ตที่เลือกไว้ */
  const each = (work) => async (cx, p) => {
    for (const name of cx.session.targets) {
      try {
        await work(cx, name, p);
      } catch (err) {
        if (err instanceof Problem && cx.session.targets.length > 1) throw new Problem(`${name}: ${err.message}`);
        throw err;
      }
    }
  };
  const setPort = (...words) => each((cx, name, p) => old(cx, 'set', 'port', name, ...words.map((x) => (typeof x === 'function' ? x(p) : x))));

  function setRoute(cx, rest, remove) {
    const words = rest.toLowerCase().split(/\s+/);
    const tracked = words.indexOf('track');
    const track = tracked < 0 ? 0 : number(words[tracked + 1] || '', 1, 255, 'เลข IP SLA');
    if (tracked >= 0) words.splice(tracked, 2);
    const [dest, mask, via, far, extra] = words;
    if (!mask || (!via && !remove) || extra !== undefined) fail('วิธีใช้: ip route <วง> <mask> <next-hop> [distance] [track <เลข IP SLA>] เช่น ip route 192.168.3.0 255.255.255.0 10.0.0.2');
    if (NL.parseIp(dest) === null || !NL.isValidRouteMask(mask)) fail('วงปลายทางหรือ Subnet Mask ไม่ถูกต้อง');
    const cleanMask = NL.ipToStr(NL.parseIp(mask));
    const distance = far === undefined ? 1 : number(far, 1, 254, 'Distance');
    const route = { dest: NL.networkOf(dest, cleanMask), mask: cleanMask, via: via ? ip4(via, 'Next Hop') : '', ...(distance > 1 ? { distance } : {}), ...(track ? { track } : {}) };
    const same = (x) => x.dest === route.dest && x.mask === route.mask;
    const { dev } = cx;
    if (remove) {
      const left = dev.routes.filter((x) => !(same(x) && (!via || x.via === route.via)));
      if (left.length === dev.routes.length) fail('ไม่มีเส้นทางนี้');
      update(cx, { routes: left });
      return;
    }
    const others = dev.routes.filter((x) => same(x) && x.via !== route.via);
    const twin = others.find((x) => (x.distance || 1) === distance);
    if (twin) fail(`มีเส้นทางไปวงนี้ผ่าน ${twin.via} อยู่แล้ว ลบก่อนด้วย no ip route ${route.dest} ${route.mask} หรือใส่ distance ต่อท้ายให้ต่างกันเพื่อทำเป็นทางสำรอง`);
    if (cx.net.ipsOf(dev).includes(route.via)) fail('Next Hop ต้องเป็นของ Router ตัวถัดไป ไม่ใช่ของตัวเอง');
    const at = dev.routes.findIndex((x) => same(x) && x.via === route.via);
    if (at >= 0 && (dev.routes[at].distance || 1) === distance && (dev.routes[at].track || 0) === track) return;
    update(cx, { routes: at >= 0 ? dev.routes.map((x, i) => (i === at ? route : x)) : [...dev.routes, route] });
    if (!cx.net.ifaces(dev).some((x) => x.ip && NL.sameSubnet(x.ip, route.via, x.mask))) cx.print('Next Hop ยังไม่อยู่วงเดียวกับพอร์ตใดของเครื่องนี้ เส้นทางนี้จึงยังไม่ทำงาน');
  }

  function setRoute6(cx, rest, remove) {
    const [dest, via, extra] = rest.split(/\s+/);
    const [addr, bits] = dest.split('/');
    if (!NL.V6.normal(addr) || !/^\d+$/.test(bits || '') || Number(bits) > 128 || (!via && !remove) || extra !== undefined) fail('วิธีใช้: ipv6 route <วง>/<prefix> <next-hop> เช่น ipv6 route 2001:db8:3::/64 2001:db8:12::2');
    const next = via ? NL.V6.normal(via) || fail('Next Hop ไม่ถูกต้อง') : '';
    const route = { dest: NL.V6.networkOf(NL.V6.normal(addr), Number(bits)), prefix: Number(bits), via: next };
    const same = (x) => x.dest === route.dest && x.prefix === route.prefix;
    const { dev } = cx;
    if (remove) {
      const left = dev.routes6.filter((x) => !(same(x) && (!next || x.via === next)));
      if (left.length === dev.routes6.length) fail('ไม่มีเส้นทางนี้');
      update(cx, { routes6: left });
      return;
    }
    const current = dev.routes6.find(same);
    if (current && current.via === next) return;
    if (current) fail(`มีเส้นทางไปวงนี้ผ่าน ${current.via} อยู่แล้ว ลบก่อนด้วย no ipv6 route ${route.dest}/${route.prefix}`);
    update(cx, { routes6: [...dev.routes6, route] });
    if (!cx.net.ifaces6(dev).some((x) => NL.V6.inside(next, x.ip6, x.prefix6))) cx.print('Next Hop ยังไม่อยู่วงเดียวกับพอร์ตใดของเครื่องนี้ เส้นทางนี้จึงยังไม่ทำงาน');
  }

  const RULE_USAGE = 'permit|deny ip|icmp|tcp|udp|esp <ต้นทาง> <ปลายทาง> [eq <พอร์ต>] [interface <พอร์ต>] โดยต้นทางและปลายทางเขียนเป็น any, host <ip> หรือ <วง> <wildcard>';
  const RULE_USAGE6 = 'permit|deny ipv6|icmp|tcp|udp <ต้นทาง> <ปลายทาง> [eq <พอร์ต>] [interface <พอร์ต>] โดยต้นทางและปลายทางเขียนเป็น any, host <ip> หรือ <วง>/<prefix>';

  /** อ่านกฎ ACL หนึ่งข้อ */
  function parseRule(dev, action, rest, six) {
    const words = rest.toLowerCase().split(/\s+/).filter(Boolean);
    const usage = () => fail('วิธีใช้: ' + (six ? RULE_USAGE6 : RULE_USAGE));
    const kind = words.shift();
    if (!(six ? ['ipv6', 'icmp', 'tcp', 'udp'] : ['ip', 'icmp', 'tcp', 'udp', 'esp']).includes(kind)) usage();
    const side = () => {
      const first = words.shift() || usage();
      if (first === 'any') return six ? ['::', 0] : ['0.0.0.0', '0.0.0.0'];
      const host = first === 'host';
      const [addr, bits] = (host ? words.shift() || usage() : first).split('/');
      if (six) {
        const size = host ? 128 : Number(bits);
        if (!NL.V6.normal(addr) || (!host && !/^\d+$/.test(bits || '')) || size > 128) usage();
        return [NL.V6.networkOf(NL.V6.normal(addr), size), size];
      }
      const ip = ip4(addr, 'ที่อยู่ในกฎ');
      if (host) return [ip, '255.255.255.255'];
      let mask;
      if (bits !== undefined) mask = /^\d+$/.test(bits) && Number(bits) <= 32 ? NL.ipToStr(Number(bits) ? (0xffffffff << (32 - Number(bits))) >>> 0 : 0) : usage();
      else {
        const text = words.shift() || usage();
        if (NL.parseIp(text) === null) usage();
        mask = wild(text);
        if (!NL.isValidRouteMask(mask)) fail(`“${text}” ไม่ใช่ Wildcard ให้กลับด้านจาก Subnet Mask เช่น 255.255.255.0 เขียนเป็น 0.0.0.255`);
      }
      return [NL.networkOf(ip, mask), mask];
    };
    const src = side();
    const dst = side();
    let proto = kind === 'ip' || kind === 'ipv6' ? 'any' : kind;
    if (kind === 'tcp' || kind === 'udp') {
      const names = { www: 80, http: 80, https: 443, domain: 53, bootps: 67, 'dhcpv6-server': 547 };
      const value = words.shift() === 'eq' ? words.shift() : '';
      const typed = names[value] || Number(value);
      const port = six && typed === 547 ? 67 : typed; // DHCPv6 ใช้พอร์ต 547 แทน 67
      const found = Object.entries(SERVICES).find(([name, [type, n]]) => type === kind && n === port && !(six && (typed === 67 || !NL.V6.ACL6_KINDS.includes(name))));
      proto = found ? found[0] : fail(six ? 'IPv6 กรองได้เฉพาะ tcp eq 80, tcp eq 443, udp eq 53 และ udp eq 547' : 'กรองได้เฉพาะ tcp eq 22, 23, 49, 80, 443 และ udp eq 53, 67, 69, 123, 161, 514, 1812');
    }
    let port = -1;
    let vlan = 0;
    if (words.length) {
      if (words.shift() !== 'interface' || !words.length) usage();
      const [name] = interfaces(dev, words.join(''), false);
      const [base, sub] = name.split('.');
      port = dev.ports.findIndex((p) => p.name === base);
      vlan = Number(sub) || 0;
      if (vlan && !dev.ports[port].subs.some((x) => x.vlan === vlan)) fail(`ยังไม่มี ${name} สร้างก่อนด้วย interface ${name}`);
    }
    return six
      ? { action, proto, port, ...(vlan ? { vlan } : {}), src: src[0], srcPrefix: src[1], dst: dst[0], dstPrefix: dst[1] }
      : { action, proto, port, vlan, src: src[0], srcMask: src[1], dst: dst[0], dstMask: dst[1] };
  }

  function changeRule(cx, action, rest, six, remove) {
    const { dev } = cx;
    const key = six ? 'acl6' : 'acl';
    const rule = parseRule(dev, action, rest, six);
    const line = ruleLine(dev, rule, six);
    const others = dev[key].filter((x) => ruleLine(dev, x, six) !== line);
    if (!remove && others.length < dev[key].length) return;
    if (remove && others.length === dev[key].length) fail('ไม่มีกฎข้อนี้');
    dev.flows.clear();
    update(cx, { [key]: remove ? others : [...dev[key], rule] });
    const rest6 = six ? dev.acl6Default : dev.aclDefault;
    if (!remove && dev[key].length === 1 && rest6 === 'permit') cx.print('แพ็กเก็ตที่ไม่ตรงกฎใดยังผ่านได้ เครื่องจริงจะปฏิเสธ ถ้าต้องการแบบนั้นพิมพ์ default deny');
  }

  /* ------------------------------------------------------------------ */
  /* ตารางคำสั่ง                                                          */
  /* ------------------------------------------------------------------ */
  // โหมด: exec, priv, config, sport (พอร์ต Switch), svi, rport (พอร์ต Router), rsub, vlan, router, bgp, acl, acl6
  // <x> = หนึ่งคำ, <x...> = ข้อความที่เหลือทั้งหมด
  const GRAMMAR = [];
  function on(modes, pattern, help, run, only) {
    const tokens = pattern.split(' ').map((x) => (x.startsWith('<') ? { param: x.replace(/[<>.]/g, ''), rest: x.endsWith('...>'), label: x.replace('...', '') } : { word: x }));
    GRAMMAR.push({ modes: modes.split(' '), tokens, help, run, only });
  }

  const CONFIG = 'config';
  const PORTS = 'sport rport';
  const IFACES = 'sport svi rport rsub rtun';
  const BOTH = 'exec priv';

  /** ถามต่อในหน้าคำสั่ง  secret = ไม่แสดงสิ่งที่พิมพ์ */
  const question = (cx, text, answer, secret) => {
    cx.session.ask = { text, answer, secret: Boolean(secret) };
  };
  function askEnable(cx, left) {
    question(cx, 'Password: ', (next, typed) => {
      if (typed === next.dev.mgmt.secret) {
        next.session.mode = 'priv';
        return;
      }
      if (left > 1) askEnable(next, left - 1);
      else next.print('% Bad secrets');
    }, true);
  }
  on('exec', 'enable', 'เข้าโหมดจัดการเครื่อง', (cx) => {
    if (cx.dev.mgmt.secret) {
      askEnable(cx, 3);
      return;
    }
    if (cx.session.via) fail('% No password set เข้าจากเครื่องอื่นต้องตั้ง enable secret ไว้ก่อน หรือใช้ผู้ใช้ระดับ 15');
    cx.session.mode = 'priv';
  });
  on('priv', 'enable', 'เข้าโหมดจัดการเครื่อง (อยู่แล้ว)', () => {});
  on('priv', 'disable', 'กลับไปโหมดดูอย่างเดียว', (cx) => {
    cx.session.mode = 'exec';
  });
  on(BOTH, 'exit', 'ออกจากโหมดนี้', (cx) => {
    cx.session.mode = 'exec';
  });
  on('exec', 'configure terminal', 'เข้าโหมดตั้งค่า (ต้อง enable ก่อน)', () => fail('ต้องพิมพ์ enable ก่อน'));
  on('priv', 'configure terminal', 'เข้าโหมดตั้งค่า', (cx) => {
    cx.session.mode = 'config';
    cx.print('ตั้งค่าทีละบรรทัด จบด้วย end');
  });
  on(BOTH, 'ping <ip>', 'ทดสอบว่าไปถึงหรือไม่', (cx, p) => NL.Console.execute(cx, ['ping', p.ip], cx.print));
  on(BOTH, 'ping <ip> <จำนวน>', 'ทดสอบตามจำนวนครั้ง', (cx, p) => NL.Console.execute(cx, ['ping', p.ip, p['จำนวน']], cx.print));
  on(BOTH, 'traceroute <ip>', 'ดู Router ที่ผ่านระหว่างทาง', (cx, p) => NL.Console.execute(cx, ['tracert', p.ip], cx.print));

  // ดูสถานะ
  const needEnable = () => fail('ต้องพิมพ์ enable ก่อน');
  const printText = (cx, text) => text.split('\n').forEach((line) => cx.print(line));
  on('exec', 'show running-config', 'ค่าที่ใช้อยู่ (ต้อง enable ก่อน)', needEnable);
  on('priv', 'show running-config', 'ค่าที่ใช้อยู่ตอนนี้', (cx) => printText(cx, config(cx.dev)));
  on('priv', 'show running-config interface <พอร์ต...>', 'ค่าของพอร์ตเดียว', (cx, p) => {
    const [name] = interfaces(cx.dev, p['พอร์ต'], false);
    printText(cx, config(cx.dev).split('\n!\n').find((x) => x.split('\n')[0] === `interface ${name}`) || fail(`ยังไม่ได้ตั้งค่า ${name}`));
  });
  on('exec', 'show startup-config', 'ค่าที่บันทึกไว้ (ต้อง enable ก่อน)', needEnable);
  on('priv', 'show startup-config', 'ค่าที่บันทึกไว้ใช้ตอนเปิดเครื่อง', (cx) => printText(cx, cx.dev.startup || 'startup-config is not present (ยังไม่เคยบันทึก)'));
  on('exec', 'show differences', 'เทียบค่าที่บันทึกกับค่าที่ใช้อยู่ (ต้อง enable ก่อน)', needEnable);
  on('priv', 'show differences', 'เทียบ startup-config กับ running-config', (cx) => {
    if (!cx.dev.startup) fail('ยังไม่เคยบันทึก startup-config');
    const list = changes(cx.dev.startup, config(cx.dev));
    if (!list.length) cx.print('running-config ตรงกับ startup-config');
    else {
      cx.print('- มีเฉพาะใน startup-config   + มีเฉพาะใน running-config');
      for (const x of list) cx.print(MARK[x.type] + x.text);
    }
  });
  on(BOTH, 'show version', 'ข้อมูลเครื่อง', (cx) => {
    const { dev } = cx;
    cx.print(`${dev.name}: ${NL.kindLabel(dev)} ${dev.ports.length} พอร์ต`);
    cx.print(`startup-config: ${{ none: 'ยังไม่เคยบันทึก', saved: 'ตรงกับค่าที่ใช้อยู่', changed: 'มีค่าที่ยังไม่ได้บันทึก' }[savedState(dev)]}`);
  });
  on(BOTH, 'show ip interface brief', 'IP และสถานะของทุกพอร์ต', (cx) => {
    if (cx.dev.type === 'router') return show('ports')(cx);
    const rows = cx.net.ifaces({ ...cx.dev, layer3: true });
    if (!rows.length) cx.print('ยังไม่มี VLAN ที่ตั้ง IP');
    for (const x of rows) cx.print(`${x.name.padEnd(10)}${`${x.ip}/${NL.prefixLength(x.mask)}`.padEnd(22)}${!cx.dev.layer3 ? 'ยังไม่ได้เปิด ip routing' : x.link ? 'up' : 'down'}`);
    return undefined;
  });
  on(BOTH, 'show ipv6 interface brief', 'IP และสถานะของทุกพอร์ต', show('ports'), 'router');
  on(BOTH, 'show ip route', 'ตาราง Routing', show('routes'));
  on(BOTH, 'show ipv6 route', 'ตาราง Routing', show('routes'), 'router');
  on(BOTH, 'show ip ospf neighbor', 'เพื่อนบ้านที่แลกเส้นทาง', show('neighbors'));
  on(BOTH, 'show ip ospf interface brief', 'Area, Cost และ Passive ของแต่ละพอร์ต', (cx) => {
    if (!NL.Routing.protocolsOf(cx.net, cx.dev).includes('ospf')) fail('ยังไม่ได้เปิด OSPF');
    cx.print(`${'Port'.padEnd(11)}${'Area'.padEnd(7)}${'Cost'.padEnd(7)}${'Passive'.padEnd(9)}Neighbors`);
    for (const x of cx.net.ifaces(cx.dev).filter((i) => i.ip && NL.Routing.protocolOf(cx.dev, i) === 'ospf')) cx.print(`${x.name.padEnd(11)}${String(x.area).padEnd(7)}${String(x.cost).padEnd(7)}${(x.passive ? 'yes' : 'no').padEnd(9)}${cx.dev.neighbors.filter((n) => n.key === x.key).length}`);
    if (cx.dev.border) cx.print('เครื่องนี้เป็น ABR ต่อ Area อื่นเข้ากับ Area 0');
  });
  on(BOTH, 'show ip ospf interface', 'DR และ BDR ของแต่ละพอร์ต', show('dr'));
  on(BOTH, 'show ip protocols', 'โปรโตคอลที่ใช้และสิ่งที่รับมาประกาศ', show('protocols'));
  on(BOTH, 'show ip eigrp neighbors', 'เพื่อนบ้านที่แลกเส้นทาง', show('neighbors'));
  on(BOTH, 'show ip eigrp topology', 'Successor และทางสำรองของ EIGRP', show('topology'));
  on(BOTH, 'show ip sla statistics', 'ผลตรวจของ IP SLA', show('sla'));
  on(BOTH, 'show track', 'ผลตรวจของ IP SLA', show('sla'));
  on(BOTH, 'show route-map', 'Policy Routing', show('pbr'));
  on(BOTH, 'show interfaces tunnel', 'สถานะของอุโมงค์ GRE', show('tunnel'), 'router');
  on(BOTH, 'show standby', 'สถานะ Gateway สำรอง', show('standby'));
  on(BOTH, 'show standby brief', 'สถานะ Gateway สำรอง', show('standby'));
  on(BOTH, 'show vrrp', 'สถานะ Gateway สำรอง', show('standby'));
  on(BOTH, 'show ip bgp', 'เพื่อนบ้านและเส้นทาง BGP', show('bgp'), 'router');
  on(BOTH, 'show ip bgp summary', 'เพื่อนบ้านและเส้นทาง BGP', show('bgp'), 'router');
  on(BOTH, 'show ip nat translations', 'การแปลง NAT ที่จำอยู่', show('nat'), 'router');
  on(BOTH, 'show access-lists', 'กฎ ACL', show('acl'), 'router');
  on(BOTH, 'show ipv6 ospf neighbor', 'เพื่อนบ้าน OSPFv3', show('neighbors'), 'router');
  on(BOTH, 'show zone security', 'Zone และกฎของ Firewall', show('zones'), 'router');
  on(BOTH, 'show zone-pair security', 'Zone และกฎของ Firewall', show('zones'), 'router');
  on(BOTH, 'show crypto map', 'สถานะอุโมงค์ VPN', show('vpn'), 'router');
  on(BOTH, 'show crypto session', 'สถานะอุโมงค์ VPN', show('vpn'), 'router');
  on(BOTH, 'show ip dhcp snooping', 'พอร์ตที่เชื่อถือและเครื่องที่ได้ IP', show('snooping'), 'switch');
  on(BOTH, 'show ip dhcp snooping binding', 'เครื่องที่ได้ IP จาก DHCP', show('snooping'), 'switch');
  on(BOTH, 'show ip arp inspection', 'สถานะการตรวจ ARP', show('inspection'), 'switch');
  on(BOTH, 'show interfaces status', 'สถานะของทุกพอร์ต', show('ports'));
  on(BOTH, 'show interfaces trunk', 'พอร์ต Trunk และ VLAN ที่ผ่าน', (cx) => {
    const trunks = cx.dev.ports.filter((p) => p.mode === 'trunk');
    if (!trunks.length) cx.print('ยังไม่มีพอร์ต Trunk');
    else cx.print(`${'Port'.padEnd(8)}${'Native'.padEnd(8)}Allowed`);
    for (const p of trunks) cx.print(`${p.name.padEnd(8)}${String(p.native).padEnd(8)}${p.allowed || 'all'}`);
  }, 'switch');
  on(BOTH, 'show interfaces <พอร์ต...>', 'รายละเอียดของพอร์ตเดียว', (cx, p) => {
    const [name] = interfaces(cx.dev, p['พอร์ต'], false);
    const index = cx.dev.ports.findIndex((x) => x.name === name);
    if (index < 0) fail('ดูได้เฉพาะพอร์ตจริง ส่วน VLAN และ Sub-interface ใช้ show ip interface brief');
    const port = cx.dev.ports[index];
    const peer = cx.net.peer(cx.dev.id, index);
    cx.print(`${name} is ${port.off ? 'administratively down' : cx.net.isUp(port) ? 'up' : 'down'}`);
    if (port.desc) cx.print(`  Description: ${port.desc}`);
    cx.print(`  MAC ${port.mac}${port.ip ? `  IP ${port.ip}/${NL.prefixLength(port.mask)}` : ''}`);
    cx.print(`  ต่อกับ ${peer ? `${peer.dev.name} ${peer.dev.ports[peer.port].name}` : 'ว่าง'}`);
    const deal = cx.net.linkSpeed(cx.dev, index);
    if (deal) cx.print(`  ${deal.duplex === 'half' ? 'Half' : 'Full'}-duplex, ${deal.speed} Mbps (speed ${port.speed}, duplex ${port.duplex})`);
    cx.print(`  ${port.errors.crc} CRC errors, ${port.errors.late} late collisions`);
    if (port.voice) cx.print(`  Voice VLAN ${port.voice}`);
    const issue = cx.net.portIssue(cx.dev, index);
    if (issue && !port.off) cx.print(`  ${issue}`);
  });
  on(BOTH, 'show vlan brief', 'VLAN และพอร์ต', show('vlan'), 'switch');
  on(BOTH, 'show mac address-table', 'MAC ที่เรียนรู้', show('mac'), 'switch');
  on(BOTH, 'show spanning-tree', 'บทบาทของพอร์ตใน STP แยกตาม VLAN', show('stp'), 'switch');
  on(BOTH, 'show spanning-tree vlan <เลข>', 'STP ของ VLAN เดียว', (cx, p) => show('stp', String(number(p['เลข'], 1, 4094, 'VLAN')))(cx), 'switch');
  on(BOTH, 'show interfaces counters errors', 'ความเร็ว Duplex และข้อผิดพลาดของสาย', show('links'));
  on(BOTH, 'show power inline', 'การจ่ายไฟ PoE', show('poe'), 'switch');
  on(BOTH, 'show storm-control', 'Storm Control และ RA Guard', show('storm'), 'switch');
  on(BOTH, 'show ipv6 nd raguard', 'Storm Control และ RA Guard', show('storm'), 'switch');
  for (const proto of ['cdp', 'lldp']) on(BOTH, `show ${proto} neighbors`, `อุปกรณ์ข้างเคียงที่พบด้วย ${proto.toUpperCase()}`, show(proto));
  on(BOTH, 'show port-security', 'สถานะ Port Security', show('security'), 'switch');
  on(BOTH, 'show etherchannel summary', 'สถานะ EtherChannel', show('channel'), 'switch');

  // บันทึก รีบูต ล้าง
  const saveNow = (cx) => {
    save(cx.net, cx.dev);
    cx.print('บันทึกลง startup-config แล้ว [OK]');
  };
  on('priv', 'copy running-config startup-config', 'บันทึกค่าที่ใช้อยู่', saveNow);
  on('priv', 'write', 'บันทึกค่าที่ใช้อยู่ (เหมือน copy run start)', saveNow);
  on('priv', 'write memory', 'บันทึกค่าที่ใช้อยู่ (เหมือน copy run start)', saveNow);
  on('priv', 'copy startup-config running-config', 'นำค่าที่บันทึกมาใช้ทับค่าเดิม', async (cx) => {
    if (!cx.dev.startup) fail('ยังไม่เคยบันทึก startup-config');
    const result = await preview(cx.dev, cx.dev.startup, false);
    commit(cx.net, cx.dev, result);
    cx.print(`ใช้แล้ว ${result.used} บรรทัด ค่าอื่นที่ตั้งเพิ่มไว้ยังอยู่`);
  });
  const erase = (cx) => {
    update(cx, { startup: '' });
    cx.print('ลบ startup-config แล้ว ค่าที่ใช้อยู่ยังไม่เปลี่ยนจนกว่าจะ reload');
  };
  on('priv', 'erase startup-config', 'ลบค่าที่บันทึกไว้', erase);
  on('priv', 'write erase', 'ลบค่าที่บันทึกไว้', erase);
  const restart = async (cx) => {
    const errors = await reload(cx.net, cx.dev);
    cx.session.mode = 'exec';
    cx.print(cx.dev.startup ? 'รีบูตแล้ว ใช้ค่าจาก startup-config' : 'รีบูตแล้ว ไม่มี startup-config เครื่องจึงกลับเป็นค่าโรงงาน');
    for (const x of errors) cx.print(`บรรทัด ${x.line} ใช้ไม่ได้: ${x.text} (${x.why})`);
  };
  on('exec', 'reload', 'รีบูตเครื่อง (ต้อง enable ก่อน)', needEnable);
  on('priv', 'reload', 'รีบูตเครื่อง ค่าที่ไม่ได้บันทึกจะหาย', (cx) => {
    const state = savedState(cx.dev);
    if (state === 'saved') return restart(cx);
    cx.session.ask = {
      text: `${state === 'none' ? 'ยังไม่เคยบันทึก Config' : 'มีค่าที่ยังไม่ได้บันทึก'} บันทึกก่อนรีบูตไหม [yes/no/cancel]:`,
      answer(next, value) {
        const word = value.trim().toLowerCase();
        if (word === 'yes' || word === 'y') saveNow(next);
        else if (word !== 'no' && word !== 'n') {
          next.print('ยกเลิกการรีบูต');
          return undefined;
        }
        return restart(next);
      },
    };
    return undefined;
  });
  on('priv', 'clear arp', 'ล้างตาราง ARP', (cx) => old(cx, 'clear', 'arp'));
  on('priv', 'clear mac address-table', 'ล้างตาราง MAC', (cx) => old(cx, 'clear', 'mac'), 'switch');
  on('priv', 'clear ip nat translation', 'ล้างตาราง NAT', (cx) => old(cx, 'clear', 'nat'), 'router');

  // ตั้งค่าทั่วไป
  const nameOf = (value) => (value.length > 24 ? fail('ชื่อยาวได้ไม่เกิน 24 ตัวอักษร') : value);
  on(CONFIG, 'hostname <ชื่อ...>', 'ชื่อเครื่อง', (cx, p) => update(cx, { name: nameOf(p['ชื่อ']) }));
  on(CONFIG, 'interface range <พอร์ต...>', 'เลือกหลายพอร์ต เช่น p1-4,p7', (cx, p) => openInterface(cx, p['พอร์ต'], true));
  on(CONFIG, 'interface <พอร์ต...>', 'เลือกพอร์ตที่จะตั้งค่า', (cx, p) => openInterface(cx, p['พอร์ต'], false));
  on(CONFIG, 'no interface <พอร์ต...>', 'ลบ Sub-interface, อุโมงค์ หรือ IP ของ VLAN', async (cx, p) => {
    const [name] = interfaces(cx.dev, p['พอร์ต'], false);
    if (kindOf(cx.dev, name) === 'rtun') {
      routing(cx, 'tunnel', [name], true);
      return;
    }
    if (!['svi', 'rsub'].includes(kindOf(cx.dev, name))) fail('ลบพอร์ตจริงไม่ได้ ถ้าต้องการปิดใช้ shutdown');
    await old(cx, 'set', 'ip', name, 'off');
  });
  on(CONFIG, 'ip route <วง...>', 'เพิ่ม Static Route: <วง> <mask> <next-hop> [distance] [track <เลข>]', (cx, p) => setRoute(cx, p['วง'], false));
  on(CONFIG, 'no ip route <วง...>', 'ลบ Static Route', (cx, p) => setRoute(cx, p['วง'], true));
  on(CONFIG, 'ipv6 route <วง...>', 'เพิ่ม Static Route: <วง>/<prefix> <next-hop>', (cx, p) => setRoute6(cx, p['วง'], false), 'router');
  on(CONFIG, 'no ipv6 route <วง...>', 'ลบ Static Route ของ IPv6', (cx, p) => setRoute6(cx, p['วง'], true), 'router');
  // โปรโตคอลหลักใช้กับทุกพอร์ต ถ้าเปิดตัวที่สองจะใช้เฉพาะพอร์ตที่เลือกด้วย network หรือ ip router
  const ROUTER_NAMES = { ospf: ['router ospf', 'router ospf <เลข>'], rip: ['router rip'], eigrp: ['router eigrp <AS>'] };
  function useRouting(cx, kind, p, selected) {
    if (kind === 'eigrp' && p.AS !== String(cx.dev.rt.as)) routing(cx, 'eigrpas', [p.AS]);
    if (!cx.dev.routing && !selected) update(cx, { routing: kind });
    if (cx.dev.routing && cx.dev.routing !== kind && !NL.Routing.protocolsOf(cx.net, cx.dev).includes(kind)) cx.print(`เครื่องนี้ใช้ ${cx.dev.routing.toUpperCase()} เป็นหลักอยู่ พอร์ตที่จะใช้ ${kind.toUpperCase()} ให้เลือกด้วย network <วง> <wildcard> (ถ้าจะเปลี่ยนทั้งเครื่อง พิมพ์ no router ${cx.dev.routing} ก่อน)`);
    Object.assign(cx.session, { mode: 'router', proto: kind });
  }
  for (const [kind, patterns] of Object.entries(ROUTER_NAMES)) {
    const name = kind.toUpperCase();
    for (const pattern of patterns) {
      on(CONFIG, pattern, `แลกเส้นทางด้วย ${name}`, (cx, p) => useRouting(cx, kind, p, false));
      if (pattern !== 'router ospf') on(CONFIG, `${pattern} selected-interfaces`, `แลกเส้นทางด้วย ${name} เฉพาะพอร์ตที่ตั้ง ip router ไว้`, (cx, p) => useRouting(cx, kind, p, true));
      on(CONFIG, `no ${pattern}`, `เลิกใช้ ${name}`, (cx) => (NL.Routing.uses(cx.net, cx.dev, kind) ? NL.Routing.stop(cx.net, cx.dev, kind) : fail(`ยังไม่ได้เปิด ${name}`)));
    }
  }
  /** วงแบบดั้งเดิมเมื่อไม่ได้พิมพ์ wildcard เช่น 10.0.0.0 คือ /8 */
  const classMask = (ip) => ['255.0.0.0', '255.255.0.0', '255.255.255.0'][[128, 192, 256].findIndex((x) => Number(ip.split('.')[0]) < x)];
  on('router', 'network <วง...>', 'พอร์ตในวงนี้ใช้โปรโตคอลนี้: <วง> [wildcard] [area <เลข>]', async (cx, p) => {
    const kind = cx.session.proto || cx.dev.routing;
    const words = p['วง'].toLowerCase().split(/\s+/);
    const at = words.indexOf('area');
    const value = at < 0 ? undefined : words[at + 1];
    const [net, wildcard, extra] = at < 0 ? words : words.slice(0, at);
    if (at < 0 && kind === cx.dev.routing && !cx.net.ifaces(cx.dev).some((x) => x.igp)) {
      cx.print('NetLab ประกาศทุกวงที่ต่อตรงให้เอง จึงไม่ต้องใช้ network');
      return;
    }
    if (at >= 0 && kind !== 'ospf') fail('area ใช้กับ OSPF เท่านั้น');
    const mask = wildcard === undefined && at < 0 && NL.parseIp(net) !== null ? classMask(net) : NL.parseIp(wildcard) === null ? '' : wild(wildcard);
    if (extra !== undefined || (at >= 0 && words.length > at + 2) || NL.parseIp(net) === null || !NL.isValidRouteMask(mask)) fail('วิธีใช้: network <วง> <wildcard> area <เลข> เช่น network 10.0.0.0 0.0.0.255 area 1');
    const area = at < 0 ? null : number(value || '', 0, NL.MAX_AREA, 'Area');
    const hits = cx.net.ifaces({ ...cx.dev, layer3: true }).filter((x) => x.ip && NL.sameSubnet(x.ip, net, mask));
    for (const x of hits) {
      if (NL.Routing.protocolOf(cx.dev, x) !== kind) routing(cx, 'igp', [x.name, kind === cx.dev.routing ? 'auto' : kind]);
      if (area !== null) await old(cx, 'set', 'area', x.name, area);
    }
    if (!hits.length) cx.print('ไม่มีพอร์ตที่ IP อยู่ในวงนี้ ตั้ง IP ให้พอร์ตก่อน');
  });
  const protoOf = (cx) => (cx.session.mode === 'bgp' ? 'bgp' : cx.session.proto || cx.dev.routing);
  const needOspf = (cx) => protoOf(cx) === 'ospf' || fail('คำสั่งนี้ใช้ใน router ospf เท่านั้น');
  const FROM = ['connected', 'static', 'rip', 'ospf', 'eigrp', 'bgp'];
  function redistribute(cx, text, remove) {
    const words = text.toLowerCase().split(/\s+/).filter((x) => x !== 'subnets');
    const from = words.shift();
    if (!FROM.includes(from)) fail(`วิธีใช้: redistribute ${FROM.join('|')} [เลข] [metric <เลข>]`);
    if (/^\d+$/.test(words[0] || '')) words.shift(); // เลข Process หรือ AS ของที่มา NetLab มีได้ชุดเดียว
    if (words.length && words[0] !== 'metric') fail(`ไม่รู้จัก “${words[0]}” หลัง redistribute ${from}`);
    const metric = words.length ? ['metric', words[1] || ''] : [];
    if (words.length > 2 && !(protoOf(cx) === 'eigrp' && words.length === 6)) fail(protoOf(cx) === 'eigrp' ? 'metric ของ EIGRP เขียนแบบ metric 100000 100 255 1 1500 (NetLab ใช้ตัวแรกคือ Bandwidth ส่วน Delay ใช้ 100)' : 'วิธีใช้: metric <เลข>');
    routing(cx, 'redistribute', [from, 'to', protoOf(cx), ...(remove ? [] : metric)], remove);
  }
  on('router bgp', 'redistribute <ที่มา...>', `นำเส้นทางจากที่อื่นมาประกาศ: ${FROM.join(', ')} [metric <เลข>]`, (cx, p) => redistribute(cx, p['ที่มา'], false));
  on('router bgp', 'no redistribute <ที่มา...>', 'เลิกนำเส้นทางจากที่นั้นมาประกาศ', (cx, p) => redistribute(cx, p['ที่มา'], true));
  on('router', 'default-information originate', 'แจก Default Route ให้ Router อื่น (เครื่องนี้ต้องมี Default Route)', (cx) => routing(cx, 'redistribute', ['default', 'to', protoOf(cx)]));
  on('router', 'default-information originate metric <เลข>', 'แจก Default Route พร้อมกำหนด metric', (cx, p) => routing(cx, 'redistribute', ['default', 'to', protoOf(cx), 'metric', p['เลข']]));
  on('router', 'default-information originate metric <เลข> <เพิ่มเติม...>', 'รูปแบบของ EIGRP: <bandwidth> 100 255 1 1500', (cx, p) => routing(cx, 'redistribute', ['default', 'to', protoOf(cx), 'metric', p['เลข']]));
  on('router', 'no default-information originate', 'เลิกแจก Default Route', (cx) => routing(cx, 'redistribute', ['default', 'to', protoOf(cx)], true));
  on('router', 'router-id <ip>', 'หมายเลขประจำ Router ใช้ตัดสิน DR เมื่อ Priority เท่ากัน', (cx, p) => routing(cx, 'routerid', [p.ip]));
  on('router', 'no router-id', 'ใช้ IP สูงสุดของเครื่องแทน', (cx) => routing(cx, 'routerid', ['off']));
  on('router', 'area <เลข> stub', 'Area นี้ไม่รับวงจากนอก OSPF ใช้ Default Route แทน (ตั้งทุก Router ใน Area)', (cx, p) => needOspf(cx) && routing(cx, 'stub', [p['เลข']]));
  on('router', 'area <เลข> stub no-summary', 'Totally Stub: ไม่รับวงของ Area อื่นด้วย (ตั้งที่ ABR)', (cx, p) => needOspf(cx) && routing(cx, 'stub', [p['เลข'], 'total']));
  on('router', 'no area <เลข> stub', 'กลับเป็น Area ปกติ', (cx, p) => needOspf(cx) && routing(cx, 'stub', [p['เลข']], true));
  const rangeWords = (p) => {
    if (!NL.isValidRouteMask(p.mask)) fail('Subnet Mask ไม่ถูกต้อง');
    return [`${ip4(p['วง'], 'วง')}/${NL.prefixLength(p.mask)}`];
  };
  on('router', 'area <เลข> range <วง> <mask>', 'รวมวงของ Area นี้เป็นวงเดียวก่อนประกาศข้าม Area (ตั้งที่ ABR)', (cx, p) => needOspf(cx) && routing(cx, 'range', [p['เลข'], ...rangeWords(p)]));
  on('router', 'no area <เลข> range <วง> <mask>', 'เลิกรวมวงนี้', (cx, p) => needOspf(cx) && routing(cx, 'range', [p['เลข'], ...rangeWords(p)], true));

  // ค่าของ Routing ที่พอร์ต
  const ROUTED = 'svi rport rsub rtun';
  const setIgp = (value) => each((cx, name, p) => {
    if (value === 'eigrp' && p.AS !== String(cx.dev.rt.as)) routing(cx, 'eigrpas', [p.AS]);
    routing(cx, 'igp', [name, value]);
  });
  on(ROUTED, 'ip router ospf <เลข>', 'พอร์ตนี้ใช้ OSPF แม้ตัวหลักของเครื่องเป็นแบบอื่น', setIgp('ospf'));
  on(ROUTED, 'ip router eigrp <AS>', 'พอร์ตนี้ใช้ EIGRP แม้ตัวหลักของเครื่องเป็นแบบอื่น', setIgp('eigrp'));
  on(ROUTED, 'ip router rip', 'พอร์ตนี้ใช้ RIP แม้ตัวหลักของเครื่องเป็นแบบอื่น', setIgp('rip'));
  on(ROUTED, 'ip router none', 'พอร์ตนี้ไม่แลกเส้นทางและไม่ประกาศวง', setIgp('off'));
  on(ROUTED, 'no ip router', 'ใช้ตามตัวหลักของเครื่อง', setIgp('auto'));
  on(ROUTED, 'ip ospf priority <เลข>', 'Priority ในการเลือก DR (0 = ไม่เป็น DR)', each((cx, name, p) => routing(cx, 'ospfpriority', [name, p['เลข']])));
  on(ROUTED, 'no ip ospf priority', 'Priority กลับเป็น 1', each((cx, name) => routing(cx, 'ospfpriority', [name, 1])));
  on(ROUTED, 'ip ospf message-digest-key <เลข> md5 <รหัส>', 'รหัสยืนยันเพื่อนบ้าน ต้องตรงกันทั้งสองฝั่ง (อย่าใช้รหัสจริง)', each((cx, name, p) => routing(cx, 'ospfkey', [name, p['รหัส']])));
  on(ROUTED, 'no ip ospf message-digest-key <เลข>', 'เลิกใช้รหัสยืนยัน', each((cx, name) => routing(cx, 'ospfkey', [name, 'off'])));
  for (const head of ['ip summary-address', 'ip summary-address rip', 'ip summary-address eigrp <AS>']) {
    on(ROUTED, `${head} <วง> <mask>`, 'รวมวงย่อยเป็นวงเดียวก่อนประกาศออกพอร์ตนี้ (RIP และ EIGRP)', each((cx, name, p) => routing(cx, 'summary', [name, ...rangeWords(p)])));
    on(ROUTED, `no ${head} <วง> <mask>`, 'เลิกรวมวงนี้', each((cx, name, p) => routing(cx, 'summary', [name, ...rangeWords(p)], true)));
  }

  // GRE Tunnel
  const setTunnel = (word, read) => each((cx, name, p) => routing(cx, 'tunnel', [name.slice(6), word, read(cx, p)]));
  on('rtun', 'tunnel source <พอร์ต...>', 'พอร์ตจริงที่เป็นต้นอุโมงค์', setTunnel('from', (cx, p) => interfaces(cx.dev, p['พอร์ต'], false)[0]));
  on('rtun', 'tunnel destination <ip>', 'IP ของ Router อีกฝั่งที่เป็นปลายอุโมงค์', setTunnel('to', (cx, p) => p.ip));
  on('rtun', 'tunnel mode gre ip', 'NetLab ใช้ GRE เสมอ', () => {});
  on('rtun', 'ip ospf cost <เลข>', 'Cost ของอุโมงค์ (ปกติ 1000)', setTunnel('cost', (cx, p) => p['เลข']));
  on('rtun', 'no ip ospf cost', 'Cost กลับเป็นค่าปกติ', setTunnel('cost', () => NL.Routing.TUNNEL_COST));

  // IP SLA
  const slaId = (p) => number(p['เลข'], 1, 255, 'เลข IP SLA');
  on(CONFIG, 'ip sla <เลข>', 'ตรวจว่ายังไปถึงปลายทางหรือไม่', (cx, p) => {
    if (!cx.dev.rt.slas.some((x) => x.id === slaId(p))) routing(cx, 'sla', [slaId(p)]);
    Object.assign(cx.session, { mode: 'sla', targets: [String(slaId(p))] });
  });
  on('sla', 'icmp-echo <ip>', 'IP ที่ใช้ตรวจ', (cx, p) => routing(cx, 'sla', [cx.session.targets[0], p.ip]));
  on(CONFIG, 'no ip sla <เลข>', 'ลบ IP SLA', (cx, p) => routing(cx, 'sla', [slaId(p)], true));
  on(CONFIG, 'ip sla schedule <เลข> <เวลา...>', 'NetLab ตรวจตลอดเวลาอยู่แล้ว', () => {});
  on(CONFIG, 'track <เลข> ip sla <sla> <แบบ...>', 'NetLab ใช้เลข IP SLA เป็นเลข track ได้เลย', (cx, p) => p['เลข'] === p.sla || fail(`NetLab ใช้เลขเดียวกันทั้งสองที่ พิมพ์ track ${p.sla} ต่อท้าย ip route ได้เลย`));

  // Policy Routing  รอจนมี set ip next-hop จึงเริ่มใช้
  const saveMap = (cx, change) => {
    const draft = { ...cx.session.draft, ...change };
    if (draft.via) routing(cx, 'policy', Object.entries(draft).flatMap(([key, value]) => (key === 'seq' ? [value] : [key, value])));
    cx.session.draft = draft;
  };
  on(CONFIG, 'route-map <ชื่อ> permit <เลข>', 'เลือกเส้นทางตามเงื่อนไข แทนตาราง Routing', (cx, p) => {
    const seq = number(p['เลข'], 1, 9999, 'ลำดับ');
    const x = cx.dev.rt.policies.find((y) => y.seq === seq);
    const side = (ip, mask) => `${ip}/${NL.prefixLength(mask)}`;
    const now = x ? { via: x.via, ...(x.port ? { in: x.port } : {}), ...(x.srcMask === '0.0.0.0' ? {} : { from: side(x.src, x.srcMask) }), ...(x.dstMask === '0.0.0.0' ? {} : { to: side(x.dst, x.dstMask) }), proto: x.proto } : {};
    Object.assign(cx.session, { mode: 'rmap', targets: [], draft: { seq, ...now } });
  });
  on(CONFIG, 'no route-map <ชื่อ> permit <เลข>', 'ลบลำดับนี้', (cx, p) => routing(cx, 'policy', [p['เลข']], true));
  on('rmap', 'match interface <พอร์ต...>', 'เฉพาะที่เข้ามาทางพอร์ตนี้', (cx, p) => saveMap(cx, { in: interfaces(cx.dev, p['พอร์ต'], false)[0] }));
  on('rmap', 'match source <วง> <wildcard>', 'เฉพาะที่มาจากวงนี้', (cx, p) => saveMap(cx, { from: spanOf(p) }));
  on('rmap', 'match destination <วง> <wildcard>', 'เฉพาะที่ไปวงนี้', (cx, p) => saveMap(cx, { to: spanOf(p) }));
  on('rmap', 'match protocol <ชนิด>', `เฉพาะชนิดนี้: ${NL.ACL_KINDS.join(', ')}`, (cx, p) => saveMap(cx, { proto: p['ชนิด'].toLowerCase() }));
  on('rmap', 'set ip next-hop <ip>', 'Router ตัวถัดไปที่ให้ส่งไป', (cx, p) => saveMap(cx, { via: p.ip }));

  const passive = (value) => async (cx, p) => {
    for (const name of interfaces(cx.dev, p['พอร์ต'], true)) await old(cx, 'set', 'passive', name, value);
  };
  on('router', 'passive-interface <พอร์ต...>', 'ประกาศวงของพอร์ตนี้ แต่ไม่คุยกับใครทางพอร์ตนี้', passive('on'));
  on('router', 'no passive-interface <พอร์ต...>', 'กลับมาคุยทางพอร์ตนี้', passive('off'));

  // BGP
  on(CONFIG, 'router bgp <AS>', 'แลกเส้นทางระหว่างองค์กรด้วย BGP', async (cx, p) => {
    if (cx.dev.bgp.as && String(cx.dev.bgp.as) !== p.AS) fail(`BGP ทำงานเป็น AS ${cx.dev.bgp.as} อยู่แล้ว ลบก่อนด้วย no router bgp ${cx.dev.bgp.as}`);
    if (!cx.dev.bgp.as) await old(cx, 'set', 'bgp', p.AS);
    cx.session.mode = 'bgp';
  }, 'router');
  const stopBgp = (cx, p) => (cx.dev.bgp.as && (!p.AS || String(cx.dev.bgp.as) === p.AS) ? old(cx, 'set', 'bgp', 'off') : fail('ยังไม่ได้เปิด BGP ของ AS นี้'));
  on(CONFIG, 'no router bgp', 'เลิกใช้ BGP', stopBgp, 'router');
  on(CONFIG, 'no router bgp <AS>', 'เลิกใช้ BGP', stopBgp, 'router');
  on('bgp', 'neighbor <ip> remote-as <AS>', 'Router อีกฝั่งและ AS ของฝั่งนั้น', async (cx, p) => {
    const ip = ip4(p.ip, 'IP ของเพื่อนบ้าน');
    await old(cx, 'add', 'peer', ip, 'as', p.AS);
    const peer = (cx.dev.bgpPeers || []).find((x) => x.ip === ip);
    if (cx.sim && peer && !peer.up) cx.print(`ยังไม่เชื่อมต่อ: ${peer.why}`);
  });
  for (const pattern of ['no neighbor <ip>', 'no neighbor <ip> remote-as <AS>']) on('bgp', pattern, 'ลบเพื่อนบ้าน', (cx, p) => old(cx, 'remove', 'peer', p.ip));
  const bgpNet = (p) => {
    if (!NL.isValidRouteMask(p.mask)) fail('Subnet Mask ไม่ถูกต้อง');
    return `${ip4(p['วง'], 'วง')}/${NL.prefixLength(p.mask)}`;
  };
  on('bgp', 'network <วง> mask <mask>', 'ประกาศวงนี้ (ต้องมีในตาราง Routing)', (cx, p) => {
    const value = bgpNet(p);
    const mask = NL.ipToStr(NL.parseIp(p.mask));
    const dest = NL.networkOf(p['วง'], mask);
    return cx.dev.bgp.networks.some((x) => x.dest === dest && x.mask === mask) ? undefined : old(cx, 'add', 'network', value);
  });
  on('bgp', 'no network <วง> mask <mask>', 'เลิกประกาศวงนี้', (cx, p) => old(cx, 'remove', 'network', bgpNet(p)));

  // Router: NAT และ ACL
  const forwardOf = (rest) => {
    const hit = rest.match(/^(\S+) (\d+)(?: interface \S+)? (\d+)$/i) || fail('วิธีใช้: ip nat inside source static tcp <ip ภายใน> <พอร์ต> <พอร์ตภายนอก>');
    return { ip: ip4(hit[1], 'IP ภายใน'), inPort: NL.validPort(hit[2]) || fail('พอร์ตไม่ถูกต้อง'), outPort: NL.validPort(hit[3]) || fail('พอร์ตไม่ถูกต้อง') };
  };
  on(CONFIG, 'ip nat inside source static tcp <ค่า...>', 'Port Forwarding: <ip> <พอร์ต> <พอร์ตภายนอก>', async (cx, p) => {
    const x = forwardOf(p['ค่า']);
    if (cx.dev.forwards.some((f) => JSON.stringify(f) === JSON.stringify({ outPort: x.outPort, ip: x.ip, inPort: x.inPort }))) return;
    await old(cx, 'add', 'forward', x.outPort, 'to', `${x.ip}:${x.inPort}`);
  }, 'router');
  on(CONFIG, 'no ip nat inside source static tcp <ค่า...>', 'ลบ Port Forwarding', (cx, p) => old(cx, 'remove', 'forward', forwardOf(p['ค่า']).outPort), 'router');
  const pairOf = (rest) => {
    const [inside, outside, extra] = rest.split(/\s+/);
    if (!outside || extra !== undefined) fail('วิธีใช้: ip nat inside source static <ip ภายใน> <ip ภายนอก>');
    return { inside: ip4(inside, 'IP ภายใน'), outside: ip4(outside, 'IP ภายนอก') };
  };
  on(CONFIG, 'ip nat inside source static <ค่า...>', 'NAT แบบ Static: <ip ภายใน> <ip ภายนอก>', (cx, p) => {
    const x = pairOf(p['ค่า']);
    return cx.dev.natStatic.some((n) => n.inside === x.inside && n.outside === x.outside) ? undefined : old(cx, 'add', 'static', x.inside, 'to', x.outside);
  }, 'router');
  on(CONFIG, 'no ip nat inside source static <ค่า...>', 'ลบ NAT แบบ Static', (cx, p) => old(cx, 'remove', 'static', pairOf(p['ค่า']).inside), 'router');
  on(CONFIG, 'ip nat pool <ชื่อชุด> <ค่า...>', 'IP ภายนอกหลายตัว: <ตั้งแต่> <ถึง> [netmask <mask>]', async (cx, p) => {
    const hit = p['ค่า'].match(/^(\S+) +(\S+)(?: +(?:netmask|prefix-length) +\S+)?$/i) || fail('วิธีใช้: ip nat pool <ชื่อ> <ตั้งแต่> <ถึง> netmask <mask>');
    await old(cx, 'set', 'natpool', `${ip4(hit[1], 'IP แรก')}-${ip4(hit[2], 'IP สุดท้าย')}`, ...(cx.dev.natPool.overload ? ['overload'] : []));
  }, 'router');
  const dropPool = (cx) => (cx.dev.natPool.start ? old(cx, 'set', 'natpool', 'off') : fail('ยังไม่มี Pool'));
  on(CONFIG, 'no ip nat pool <ชื่อชุด>', 'เลิกใช้ Pool', dropPool, 'router');
  on(CONFIG, 'ip nat inside source list <ค่า...>', 'ใช้ Pool: <เลข> pool <ชื่อ> [overload]', async (cx, p) => {
    const hit = p['ค่า'].match(/^\S+ +pool +\S+( +overload)?$/i);
    if (!hit) {
      cx.print('NetLab แปลงให้ทุกเครื่องฝั่ง inside เอง แค่ตั้ง ip nat inside และ ip nat outside ที่พอร์ต');
      return;
    }
    const { start, end } = cx.dev.natPool;
    if (!start) fail('ยังไม่มี Pool สร้างก่อนด้วย ip nat pool <ชื่อ> <ตั้งแต่> <ถึง> netmask <mask>');
    await old(cx, 'set', 'natpool', `${start}-${end}`, ...(hit[1] ? ['overload'] : []));
  }, 'router');
  const openAcl = (mode) => (cx) => {
    cx.session.mode = mode;
  };
  on(CONFIG, 'ip access-list extended <ชื่อ>', 'แก้กฎ ACL ของ IPv4 (มีชุดเดียวต่อเครื่อง)', openAcl('acl'), 'router');
  on(CONFIG, 'ipv6 access-list <ชื่อ>', 'แก้กฎ ACL ของ IPv6 (มีชุดเดียวต่อเครื่อง)', openAcl('acl6'), 'router');
  on(CONFIG, 'access-list <เลข> permit <กฎ...>', 'เพิ่มกฎที่ให้ผ่าน', (cx, p) => changeRule(cx, 'permit', p['กฎ'], false), 'router');
  on(CONFIG, 'access-list <เลข> deny <กฎ...>', 'เพิ่มกฎที่ห้าม', (cx, p) => changeRule(cx, 'deny', p['กฎ'], false), 'router');
  const dropAcl = (six) => (cx) => {
    cx.dev.flows.clear();
    update(cx, six ? { acl6: [], acl6Default: 'permit' } : { acl: [], aclDefault: 'permit', aclStateful: false, aclSilent: false });
  };
  on(CONFIG, 'no ip access-list extended <ชื่อ>', 'ลบกฎ ACL ของ IPv4 ทั้งหมด', dropAcl(false), 'router');
  on(CONFIG, 'no access-list <เลข>', 'ลบกฎ ACL ของ IPv4 ทั้งหมด', dropAcl(false), 'router');
  on(CONFIG, 'no ipv6 access-list <ชื่อ>', 'ลบกฎ ACL ของ IPv6 ทั้งหมด', dropAcl(true), 'router');
  for (const [mode, six] of [['acl', false], ['acl6', true]]) {
    const key = six ? 'acl6' : 'acl';
    const rest = six ? 'acl6Default' : 'aclDefault';
    for (const action of ['permit', 'deny']) {
      const what = action === 'permit' ? 'ให้ผ่าน' : 'ห้าม';
      on(mode, `${action} <กฎ...>`, `${what}: ${(six ? 'ipv6|icmp|tcp|udp' : 'ip|icmp|tcp|udp|esp')} <ต้นทาง> <ปลายทาง> [eq พอร์ต] [interface พอร์ต]`, (cx, p) => changeRule(cx, action, p['กฎ'], six));
      on(mode, `no ${action} <กฎ...>`, 'ลบกฎข้อนี้', (cx, p) => changeRule(cx, action, p['กฎ'], six, true));
      on(mode, `default ${action}`, `แพ็กเก็ตที่ไม่ตรงกฎใด: ${what}`, (cx) => {
        cx.dev.flows.clear();
        update(cx, { [rest]: action });
      });
    }
    on(mode, 'no <ข้อ>', 'ลบกฎตามเลขข้อใน show access-lists', (cx, p) => old(cx, 'remove', key, p['ข้อ']));
  }
  on('acl', 'stateful', 'ให้คำตอบของการสนทนาที่อนุญาตแล้วผ่านเอง', (cx) => old(cx, 'set', 'acl', 'stateful', 'on'));
  on('acl', 'no stateful', 'ตรวจขากลับแยก', (cx) => old(cx, 'set', 'acl', 'stateful', 'off'));
  on('acl', 'silent', 'ทิ้งโดยไม่แจ้งต้นทาง', (cx) => old(cx, 'set', 'acl', 'silent', 'on'));
  on('acl', 'no silent', 'แจ้งต้นทางเมื่อทิ้ง', (cx) => old(cx, 'set', 'acl', 'silent', 'off'));

  // Firewall Zone และ VPN
  on(CONFIG, 'zone security <ชื่อ>', 'สร้าง Zone ของ Firewall', (cx, p) => old(cx, 'add', 'zone', p['ชื่อ']), 'router');
  on(CONFIG, 'no zone security <ชื่อ>', 'ลบ Zone และกฎที่ใช้ Zone นี้', (cx, p) => old(cx, 'remove', 'zone', p['ชื่อ']), 'router');
  const pairZones = (cx, p) => [p.zone1, p.zone2].map((x) => {
    const zone = NL.zoneName(x);
    return cx.dev.zones.includes(zone) ? zone : fail(`ยังไม่มี Zone ${x} สร้างก่อนด้วย zone security ${x}`);
  });
  on(CONFIG, 'zone-pair security <ชื่อ> source <zone1> destination <zone2>', 'กฎจาก Zone หนึ่งไปอีก Zone', (cx, p) => {
    const targets = pairZones(cx, p);
    if (targets[0] === targets[1]) fail('Zone เดียวกันคุยกันได้อยู่แล้ว ไม่ต้องมีกฎ');
    Object.assign(cx.session, { mode: 'zpair', targets });
  }, 'router');
  on(CONFIG, 'no zone-pair security <ชื่อ> source <zone1> destination <zone2>', 'ลบกฎทั้งหมดของคู่นี้', (cx, p) => {
    const [from, to] = pairZones(cx, p);
    cx.dev.flows.clear();
    update(cx, { zoneRules: cx.dev.zoneRules.filter((x) => x.from !== from || x.to !== to) });
  }, 'router');
  const policy = (verb) => (cx, p) => old(cx, verb, 'policy', cx.session.targets[0], 'to', cx.session.targets[1], p['ชนิด']);
  on('zpair', 'inspect <ชนิด>', `ให้ผ่านและจำการสนทนา: any, ${NL.ACL_KINDS.join(', ')}`, policy('add'));
  on('zpair', 'no inspect <ชนิด>', 'เลิกให้ผ่าน', policy('remove'));
  const mapSeq = (p) => String(number(p['เลข'], 1, 65535, 'เลขข้อ'));
  const openMap = (cx, p) => {
    const seq = Number(mapSeq(p));
    if (!cx.dev.vpns.some((x) => x.seq === seq)) {
      if (cx.dev.vpns.length >= NL.VPN_MAX) fail(`สร้างได้ไม่เกิน ${NL.VPN_MAX} อุโมงค์`);
      update(cx, { vpns: [...cx.dev.vpns, { seq, peer: '', secret: '', local: '', localMask: '', remote: '', remoteMask: '' }].sort((a, b) => a.seq - b.seq) });
    }
    Object.assign(cx.session, { mode: 'crypto', targets: [String(seq)] });
  };
  on(CONFIG, 'crypto map <ชื่อ> <เลข>', 'สร้างหรือแก้อุโมงค์ VPN', openMap, 'router');
  on(CONFIG, 'crypto map <ชื่อ> <เลข> ipsec-isakmp', 'สร้างหรือแก้อุโมงค์ VPN', openMap, 'router');
  on(CONFIG, 'no crypto map <ชื่อ> <เลข>', 'ลบอุโมงค์ VPN', (cx, p) => old(cx, 'remove', 'vpn', mapSeq(p)), 'router');
  const setMap = (key, read) => (cx, p) => old(cx, 'set', 'vpn', cx.session.targets[0], key, read(p));
  const spanOf = (p) => {
    const mask = NL.parseIp(p.wildcard) === null ? '' : wild(p.wildcard);
    if (!NL.isValidRouteMask(mask)) fail(`“${p.wildcard}” ไม่ใช่ Wildcard ให้กลับด้านจาก Subnet Mask เช่น 255.255.255.0 เขียนเป็น 0.0.0.255`);
    return `${ip4(p['วง'], 'วง')}/${NL.prefixLength(mask)}`;
  };
  on('crypto', 'set peer <ip>', 'IP ของ Router อีกฝั่ง', setMap('peer', (p) => p.ip));
  on('crypto', 'set pre-shared-key <กุญแจ>', 'กุญแจที่ต้องตรงกันทั้งสองฝั่ง', setMap('secret', (p) => p['กุญแจ']));
  on('crypto', 'match local <วง> <wildcard>', 'วงฝั่งนี้ที่ต้องเข้าอุโมงค์', setMap('local', spanOf));
  on('crypto', 'match remote <วง> <wildcard>', 'วงอีกฝั่งที่อยู่ปลายอุโมงค์', setMap('remote', spanOf));
  on('rport rsub rtun', 'zone-member security <ชื่อ>', 'ใส่พอร์ตนี้ใน Zone', each((cx, name, p) => old(cx, 'set', 'zone', name, p['ชื่อ'])));
  for (const words of ['no zone-member security', 'no zone-member security <ชื่อ>']) on('rport rsub rtun', words, 'เอาพอร์ตออกจาก Zone', each((cx, name) => old(cx, 'set', 'zone', name, 'off')));

  // IPv6
  const useRouting6 = (cx) => {
    if (!cx.dev.routing6) update(cx, { routing6: 'ospf' });
    cx.session.mode = 'router6';
  };
  const stopRouting6 = (cx) => (cx.dev.routing6 ? update(cx, { routing6: '' }) : fail('ยังไม่ได้เปิด OSPFv3'));
  on(CONFIG, 'ipv6 unicast-routing', 'NetLab เปิดการส่งต่อ IPv6 ไว้เสมอ', () => {}, 'router');
  on(CONFIG, 'ipv6 router ospf <เลข>', 'แลกเส้นทาง IPv6 ด้วย OSPFv3', useRouting6, 'router');
  on(CONFIG, 'no ipv6 router ospf <เลข>', 'เลิกใช้ OSPFv3', stopRouting6, 'router');
  on('router6', 'passive-interface <พอร์ต...>', 'ประกาศวงของพอร์ตนี้ แต่ไม่คุยกับใครทางพอร์ตนี้ (ใช้ร่วมกับ OSPF ของ IPv4)', passive('on'));
  on('router6', 'no passive-interface <พอร์ต...>', 'กลับมาคุยทางพอร์ตนี้', passive('off'));
  on('rport rsub', 'ipv6 dhcp relay destination <ip>', 'DHCPv6 Relay ไปหา Server', each((cx, name, p) => old(cx, 'set', 'relay6', name, p.ip)));
  on('rport rsub', 'no ipv6 dhcp relay destination', 'เลิกใช้ DHCPv6 Relay', each((cx, name) => old(cx, 'set', 'relay6', name, 'off')));

  // กัน DHCP และ ARP ปลอม
  on(CONFIG, 'ip dhcp snooping', 'ทิ้งคำตอบ DHCP จากพอร์ตที่ไม่ได้ตั้ง Trust', (cx) => old(cx, 'set', 'snooping', 'on'), 'switch');
  on(CONFIG, 'no ip dhcp snooping', 'เลิกตรวจ DHCP', (cx) => old(cx, 'set', 'snooping', 'off'), 'switch');
  on(CONFIG, 'ip dhcp snooping vlan <รายการ...>', 'ตรวจเฉพาะ VLAN เหล่านี้', (cx, p) => old(cx, 'set', 'snooping', 'vlan', p['รายการ'].replace(/\s+/g, '')), 'switch');
  on(CONFIG, 'no ip dhcp snooping vlan', 'ตรวจทุก VLAN', (cx) => old(cx, 'set', 'snooping', 'vlan', 'all'), 'switch');
  on(CONFIG, 'ip arp inspection', 'ทิ้ง ARP ที่ MAC กับ IP ไม่ตรงรายการ', (cx) => old(cx, 'set', 'inspection', 'on'), 'switch');
  on(CONFIG, 'no ip arp inspection', 'เลิกตรวจ ARP', (cx) => old(cx, 'set', 'inspection', 'off'), 'switch');
  on(CONFIG, 'ip arp inspection vlan <รายการ...>', 'ตรวจ ARP เฉพาะ VLAN เหล่านี้', (cx, p) => old(cx, 'set', 'inspection', 'vlan', p['รายการ'].replace(/\s+/g, '')), 'switch');
  on(CONFIG, 'ip source binding <mac> vlan <เลข> <ip>', 'MAC กับ IP ของเครื่องที่ตั้ง IP เอง', (cx, p) => old(cx, 'add', 'binding', p.mac, 'vlan', p['เลข'], 'ip', p.ip), 'switch');
  on(CONFIG, 'no ip source binding <mac>', 'ลบรายการของ MAC นี้', (cx, p) => old(cx, 'remove', 'binding', p.mac), 'switch');
  on('priv', 'clear ip dhcp snooping binding', 'ล้างรายการเครื่องที่ได้ IP', (cx) => old(cx, 'clear', 'bindings'), 'switch');
  for (const [words, key, about] of [['ip dhcp snooping trust', 'dhcp', 'พอร์ตนี้ต่อไปหา DHCP Server จริง'], ['ip arp inspection trust', 'arp', 'ไม่ตรวจ ARP ที่พอร์ตนี้']]) {
    on('sport', words, about, setPort('trust', key, 'on'));
    on('sport', `no ${words}`, 'ไม่เชื่อถือพอร์ตนี้', setPort('trust', key, 'off'));
  }

  // Switch ทั่วไป
  const vlansOf = (value) => NL.parseVlans(value) || fail('VLAN ต้องเป็นเลข 1 ถึง 4094 เช่น 10 หรือ 10,20');
  on(CONFIG, 'vlan <เลข>', 'สร้าง VLAN แล้วตั้งชื่อ', (cx, p) => {
    const vlans = vlansOf(p['เลข']);
    if (vlans.length > 50) fail('สร้างได้ครั้งละไม่เกิน 50 VLAN');
    const fresh = vlans.filter((vlan) => vlan !== 1 && !cx.dev.vlans.some((x) => x.vlan === vlan)).map((vlan) => ({ vlan, name: `VLAN${String(vlan).padStart(4, '0')}` }));
    if (fresh.length) update(cx, { vlans: [...cx.dev.vlans, ...fresh].sort((a, b) => a.vlan - b.vlan) });
    Object.assign(cx.session, { mode: 'vlan', targets: vlans });
  }, 'switch');
  on(CONFIG, 'no vlan <เลข>', 'ลบ VLAN ออกจากรายการ', (cx, p) => {
    const gone = vlansOf(p['เลข']);
    update(cx, { vlans: cx.dev.vlans.filter((x) => !gone.includes(x.vlan)) });
  }, 'switch');
  on('vlan', 'name <ชื่อ...>', 'ชื่อ VLAN', (cx, p) => {
    if (cx.session.targets.length > 1) fail('ตั้งชื่อได้ทีละ VLAN');
    return old(cx, 'set', 'vlan', cx.session.targets[0], 'name', p['ชื่อ']);
  });
  on(CONFIG, 'ip routing', 'เปิด Layer 3', (cx) => old(cx, 'set', 'layer3', 'on'), 'switch');
  on(CONFIG, 'no ip routing', 'ปิด Layer 3', (cx) => old(cx, 'set', 'layer3', 'off'), 'switch');
  on(CONFIG, 'spanning-tree', 'เปิด STP', (cx) => old(cx, 'set', 'stp', 'on'), 'switch');
  on(CONFIG, 'no spanning-tree', 'ปิด STP', (cx) => old(cx, 'set', 'stp', 'off'), 'switch');
  on(CONFIG, 'spanning-tree priority <เลข>', 'Priority ของ STP (หารด้วย 4096 ลงตัว)', (cx, p) => old(cx, 'set', 'priority', p['เลข']), 'switch');
  on(CONFIG, 'spanning-tree vlan <vlan> priority <เลข>', 'Priority ของ STP เฉพาะ VLAN นี้', (cx, p) => old(cx, 'set', 'stp', 'vlan', p.vlan, 'priority', p['เลข']), 'switch');
  on(CONFIG, 'spanning-tree vlan <vlan> root primary', 'ให้เครื่องนี้เป็น Root ของ VLAN', (cx, p) => old(cx, 'set', 'stp', 'vlan', p.vlan, 'root', 'primary'), 'switch');
  on(CONFIG, 'spanning-tree vlan <vlan> root secondary', 'ให้เครื่องนี้เป็น Root สำรองของ VLAN', (cx, p) => old(cx, 'set', 'stp', 'vlan', p.vlan, 'root', 'secondary'), 'switch');
  on(CONFIG, 'no spanning-tree vlan <vlan> priority', 'กลับไปใช้ Priority ของเครื่อง', (cx, p) => old(cx, 'set', 'stp', 'vlan', p.vlan, 'priority', 'off'), 'switch');
  on(CONFIG, 'power inline budget <วัตต์>', 'กำลังไฟรวมที่จ่ายได้', (cx, p) => old(cx, 'set', 'poe', 'budget', p['วัตต์']), 'switch');
  on(CONFIG, 'no spanning-tree priority', 'Priority กลับเป็น 32768', (cx) => old(cx, 'set', 'priority', 32768), 'switch');

  // พอร์ต
  on(PORTS, 'shutdown', 'ปิดพอร์ต', setPort('down'));
  on(PORTS, 'no shutdown', 'เปิดพอร์ต', setPort('up'));
  on(PORTS, 'description <ข้อความ...>', 'คำอธิบายพอร์ต', setPort('desc', (p) => p['ข้อความ']));
  on(PORTS, 'no description', 'ล้างคำอธิบาย', setPort('desc'));
  on('svi rport rsub rtun', 'ip address <ที่อยู่...>', 'IP ของพอร์ต: <ip> <mask>', (cx, p) => {
    if (cx.session.targets.length > 1) fail('ตั้ง IP ได้ทีละพอร์ต');
    return old(cx, 'set', 'ip', cx.session.targets[0], cidr(p['ที่อยู่']));
  });
  on('sport', 'ip address <ที่อยู่...>', 'ใช้กับ interface vlan', () => fail('พอร์ตของ Switch ตั้ง IP ไม่ได้ ให้ตั้งที่ VLAN เช่น interface vlan 10'));
  on('svi rport rsub rtun', 'no ip address', 'ล้าง IP', each((cx, name) => old(cx, 'set', 'ip', name, 'off')));
  on('svi rport rsub', 'ip helper-address <ip>', 'DHCP Relay ไปหา DHCP Server', each((cx, name, p) => old(cx, 'set', 'relay', name, p.ip)));
  on('svi rport rsub', 'no ip helper-address', 'เลิกใช้ DHCP Relay', each((cx, name) => old(cx, 'set', 'relay', name, 'off')));
  const areaOf = (value) => number(value, 0, NL.MAX_AREA, 'Area');
  on('svi rport rsub rtun', 'ip ospf <เลข> area <area>', 'Area ของ OSPF', each((cx, name, p) => old(cx, 'set', 'area', name, areaOf(p.area))));
  on('svi rport rsub rtun', 'no ip ospf <เลข> area', 'กลับไป Area 0', each((cx, name) => old(cx, 'set', 'area', name, 0)));
  on('svi rport rsub rtun', 'ip ospf passive-interface', 'ประกาศวงของพอร์ตนี้ แต่ไม่คุยกับใครทางพอร์ตนี้', each((cx, name) => old(cx, 'set', 'passive', name, 'on')));
  on('svi rport rsub rtun', 'no ip ospf passive-interface', 'กลับมาคุยทางพอร์ตนี้', each((cx, name) => old(cx, 'set', 'passive', name, 'off')));

  // Gateway สำรอง: HSRP ใช้คำว่า standby ส่วน VRRP ใช้ vrrp ซึ่งเปิด Preempt ให้เองตั้งแต่แรก
  const slot = (dev, name) => (name.startsWith('vlan') ? dev.svis.find((x) => 'vlan' + x.vlan === name) : name.includes('.') ? portOf(dev, name.split('.')[0]).subs.find((x) => String(x.vlan) === name.split('.')[1]) : portOf(dev, name));
  const editStandby = (word, change) => each((cx, name, p) => {
    const at = slot(cx.dev, name) || fail(`ตั้ง ip address ให้ ${name} ก่อน`);
    const group = number(p['กลุ่ม'], 1, 255, 'กลุ่ม');
    if (at.standby && at.standby.group !== group) fail(`${name} ใช้กลุ่ม ${at.standby.group} อยู่ NetLab ใช้ได้ทางเข้าออกละหนึ่งกลุ่ม ลบก่อนด้วย no standby ${at.standby.group}`);
    const next = { group, ip: '', priority: 100, preempt: word === 'vrrp', ...at.standby, ...change(p) };
    return old(cx, 'set', 'standby', name, group, next.ip || 'none', 'priority', next.priority, ...(next.preempt ? ['preempt'] : []));
  });
  const dropStandby = each((cx, name, p) => {
    const at = slot(cx.dev, name);
    if (!at || !at.standby || String(at.standby.group) !== p['กลุ่ม']) fail('ยังไม่ได้ตั้งกลุ่มนี้');
    return old(cx, 'set', 'standby', name, 'off');
  });
  for (const word of ['standby', 'vrrp']) {
    const add = (pattern, about, change) => on('svi rport rsub', pattern.replace('$', word), about, editStandby(word, change));
    if (word === 'standby') add('$ <กลุ่ม>', 'สร้างกลุ่ม Gateway สำรอง', () => ({}));
    add('$ <กลุ่ม> ip <ip>', 'IP ร่วมที่เครื่องลูกใช้เป็น Gateway', (p) => ({ ip: ip4(p.ip, 'IP ร่วม') }));
    add('$ <กลุ่ม> priority <เลข>', 'เลขมากกว่าได้เป็นตัวหลัก (ปกติ 100)', (p) => ({ priority: number(p['เลข'], 0, 255, 'Priority') }));
    add('$ <กลุ่ม> preempt', 'แย่งกลับมาเป็นตัวหลักเมื่อฟื้น', () => ({ preempt: true }));
    add('no $ <กลุ่ม> priority', 'Priority กลับเป็น 100', () => ({ priority: 100 }));
    add('no $ <กลุ่ม> preempt', 'ไม่แย่งกลับ', () => ({ preempt: false }));
    add('no $ <กลุ่ม> ip', 'ล้าง IP ร่วม', () => ({ ip: '' }));
    on('svi rport rsub', `no ${word} <กลุ่ม>`, 'ออกจากกลุ่ม', dropStandby);
  }
  on('svi rsub rtun', 'no shutdown', 'เปิดอยู่เสมอ', () => {});
  on('rport rsub', 'ip nat inside', 'ฝั่งภายในของ NAT', each((cx, name) => old(cx, 'set', 'nat', name, 'inside')));
  on('rport rsub', 'ip nat outside', 'ฝั่งภายนอกของ NAT', each((cx, name) => old(cx, 'set', 'nat', name, 'outside')));
  for (const words of ['no ip nat', 'no ip nat inside', 'no ip nat outside']) on('rport rsub', words, 'เลิกใช้ NAT ที่พอร์ตนี้', each((cx, name) => old(cx, 'set', 'nat', name, 'off')));
  on('rport', 'ip ospf cost <เลข>', 'Cost ของ OSPF', each((cx, name, p) => old(cx, 'set', 'cost', name, p['เลข'])));
  on('rport', 'no ip ospf cost', 'Cost กลับเป็น 10', each((cx, name) => old(cx, 'set', 'cost', name, 10)));
  on('rport rsub', 'ipv6 ospf <เลข> area <area>', 'Area ของ OSPFv3 (ใช้ค่าเดียวกับ OSPF ของ IPv4)', each((cx, name, p) => old(cx, 'set', 'area', name, areaOf(p.area))));
  on('rport rsub', 'ipv6 address <ที่อยู่>', 'IPv6 ของพอร์ต: <ip>/<prefix>', (cx, p) => {
    if (cx.session.targets.length > 1) fail('ตั้ง IP ได้ทีละพอร์ต');
    if (!p['ที่อยู่'].includes(':')) fail('ที่อยู่ IPv6 ไม่ถูกต้อง เช่น 2001:db8:1::1/64');
    return old(cx, 'set', 'ip', cx.session.targets[0], p['ที่อยู่']);
  });
  on('rport rsub', 'no ipv6 address', 'ล้าง IPv6', each((cx, name) => old(cx, 'set', 'ip6', name, 'off')));
  on('rport rsub', 'ip access-group <ค่า...>', 'NetLab ระบุพอร์ตไว้ในกฎ', () => fail('NetLab มี ACL ชุดเดียวต่อเครื่อง ให้ระบุพอร์ตท้ายกฎ เช่น deny icmp any any interface lan1'));
  on('rsub', 'encapsulation dot1q <vlan>', 'VLAN ของ Sub-interface', each((cx, name, p) => {
    if (name.split('.')[1] !== p.vlan) fail(`NetLab ใช้เลขหลังจุดเป็นเลข VLAN ให้ใช้ interface ${name.split('.')[0]}.${p.vlan}`);
  }));

  // Wi-Fi ในตัวของ Router: อยู่ใต้ interface wlan1
  const air = (key, value) => each((cx, name, p) => {
    if (!portOf(cx.dev, name).radio) fail('คำสั่งนี้ใช้กับ interface wlan1 ของ Router ที่มี Wi-Fi');
    return old(cx, 'set', 'wifi', key, ...(typeof value === 'function' ? value(p) : value).split(' '));
  });
  on('rport', 'ssid <ชื่อ...>', 'ชื่อ Wi-Fi', air('ssid', (p) => p['ชื่อ']));
  on('rport', 'encryption <แบบ>', Object.keys(NL.Wifi.SECURITY).join(', '), air('security', (p) => p['แบบ'].toLowerCase()));
  on('rport', 'no encryption', 'เปิดให้เข้าโดยไม่ใช้รหัส', air('security', 'open'));
  on('rport', 'wpa-psk <รหัส>', 'รหัสผ่าน Wi-Fi 8 ตัวขึ้นไป', air('password', (p) => p['รหัส']));
  on('rport', 'no wpa-psk', 'ลบรหัสผ่าน Wi-Fi', air('password', 'off'));
  on('rport', 'band <คลื่น>', 'คลื่น 2.4, 5 หรือ 6 GHz', air('band', (p) => p['คลื่น']));
  on('rport', 'channel <ช่อง>', 'ช่องสัญญาณ หรือ auto', air('channel', (p) => p['ช่อง'].toLowerCase()));
  on('rport', 'no channel', 'เลือกช่องให้เอง', air('channel', 'auto'));
  on('rport', 'power local <ระดับ>', 'กำลังส่ง high, medium หรือ low', air('power', (p) => p['ระดับ'].toLowerCase()));
  on('rport', 'radius-server host <ip>', 'Server ที่ตรวจผู้ใช้ของ 802.1X', air('radius', (p) => p.ip));
  on('rport', 'radius-server host <ip> key <กุญแจ>', 'Server ที่ตรวจผู้ใช้ของ 802.1X', air('radius', (p) => `${p.ip} ${p['กุญแจ']}`));
  on('rport', 'no radius-server host', 'เลิกใช้ RADIUS', air('radius', 'off'));
  on('rport', 'ip dhcp pool <ตั้งแต่> <ถึง>', 'ช่วง IP ที่แจกทาง Wi-Fi', air('dhcp', (p) => `${p['ตั้งแต่']}-${p['ถึง']}`));
  on('rport', 'ip dhcp pool <ตั้งแต่> <ถึง> <dns>', 'ช่วง IP ที่แจกทาง Wi-Fi พร้อม DNS', air('dhcp', (p) => `${p['ตั้งแต่']}-${p['ถึง']} ${p.dns}`));
  on('rport', 'no ip dhcp pool', 'เลิกแจก IP ทาง Wi-Fi', air('dhcp', 'off'));
  on(BOTH, 'show wireless', 'Wi-Fi ช่องสัญญาณ และเครื่องที่เกาะอยู่', show('wifi'), 'router');

  // เพื่อนบ้าน ความเร็ว ไฟเลี้ยง และ STP ของพอร์ต
  for (const [proto, about] of [['cdp', 'บอกและฟังเพื่อนบ้านด้วย CDP'], ['lldp', 'บอกและฟังเพื่อนบ้านด้วย LLDP (มาตรฐานกลาง)']]) {
    on(CONFIG, `${proto} run`, about, (cx) => old(cx, 'set', proto, 'on'));
    on(CONFIG, `no ${proto} run`, `ปิด ${proto.toUpperCase()} ทั้งเครื่อง`, (cx) => old(cx, 'set', proto, 'off'));
  }
  const portWord = (modes, words, about, word, yes, no) => {
    on(modes, words, about, setPort(word, yes));
    on(modes, `no ${words}`, `ยกเลิก: ${about}`, setPort(word, no));
  };
  on(PORTS, 'speed <ค่า>', 'ความเร็ว auto, 10, 100 หรือ 1000', setPort('speed', (p) => p['ค่า']));
  on(PORTS, 'no speed', 'ความเร็วกลับเป็น auto', setPort('speed', 'auto'));
  on(PORTS, 'duplex <ค่า>', 'auto, full หรือ half', setPort('duplex', (p) => p['ค่า']));
  on(PORTS, 'no duplex', 'Duplex กลับเป็น auto', setPort('duplex', 'auto'));
  portWord(PORTS, 'cdp enable', 'ใช้ CDP ที่พอร์ตนี้', 'cdp', 'on', 'off');
  portWord(PORTS, 'lldp transmit', 'ใช้ LLDP ที่พอร์ตนี้', 'lldp', 'on', 'off');
  portWord('sport', 'mdix auto', 'สลับคู่สายให้เองเมื่อใช้สายผิดชนิด', 'mdix', 'on', 'off');
  on('sport', 'power inline auto', 'จ่ายไฟให้อุปกรณ์ที่ต้องการ', setPort('poe', 'on'));
  on('sport', 'power inline never', 'ไม่จ่ายไฟ', setPort('poe', 'off'));
  on('sport', 'switchport voice vlan <เลข>', 'VLAN ของเสียงจากโทรศัพท์ IP', setPort('voice', (p) => p['เลข']));
  on('sport', 'no switchport voice vlan', 'เลิกใช้ Voice VLAN', setPort('voice', 'off'));
  portWord('sport', 'spanning-tree portfast', 'พอร์ตของเครื่องปลายทาง เปิดใช้ทันที', 'portfast', 'on', 'off');
  portWord('sport', 'spanning-tree bpduguard enable', 'ปิดพอร์ตเมื่อมี Switch มาต่อ', 'bpduguard', 'on', 'off');
  portWord('sport', 'spanning-tree bpdufilter enable', 'ไม่ส่งและไม่ฟัง BPDU (เสี่ยงวน)', 'bpdufilter', 'on', 'off');
  on('sport', 'spanning-tree guard root', 'ไม่ยอมให้ทางนี้เป็นทางไปหา Root', setPort('guard', 'root'));
  on('sport', 'spanning-tree guard loop', 'ทางสำรองที่เงียบไปต้องไม่เปิดเอง', setPort('guard', 'loop'));
  on('sport', 'no spanning-tree guard', 'เลิกใช้ Root Guard และ Loop Guard', setPort('guard', 'off'));
  on('sport', 'spanning-tree cost <เลข>', 'Cost ของ STP ยิ่งน้อยยิ่งถูกเลือก', setPort('stpcost', (p) => p['เลข']));
  on('sport', 'no spanning-tree cost', 'Cost กลับไปตามความเร็วของสาย', setPort('stpcost', 'auto'));
  on('sport', 'storm-control broadcast level pps <จำนวน>', 'จำนวน Broadcast ที่รับได้ (ต่อ 10 จังหวะของการจำลอง)', setPort('storm', (p) => p['จำนวน']));
  on('sport', 'no storm-control broadcast', 'เลิกจำกัด Broadcast', setPort('storm', 'off'));
  on('sport', 'storm-control action shutdown', 'เกินแล้วปิดพอร์ต', setPort('stormaction', 'shutdown'));
  on('sport', 'no storm-control action', 'เกินแล้วทิ้งเฟรม', setPort('stormaction', 'drop'));
  portWord('sport', 'ipv6 nd raguard', 'ทิ้งประกาศ Router ปลอม', 'raguard', 'on', 'off');

  // พอร์ตของ Switch
  on('sport', 'switchport mode access', 'ใช้กับเครื่องทั่วไป', each((cx, name) => old(cx, 'set', 'port', name, 'access', portOf(cx.dev, name).vlan)));
  on('sport', 'switchport mode trunk', 'ส่งหลาย VLAN ในสายเดียว', setPort('trunk'));
  // เปลี่ยน VLAN ของ Access โดยไม่เปลี่ยนโหมด เหมือนเครื่องจริง
  const accessVlan = (cx, name, value) => {
    const port = portOf(cx.dev, name);
    port.vlan = number(value, 1, 4094, 'VLAN');
    for (const d of cx.net.devices.values()) d.macTable.clear();
    update(cx, {});
    if (port.mode === 'trunk') cx.print(`${name} เป็น Trunk อยู่ ค่านี้จะใช้เมื่อเปลี่ยนเป็น switchport mode access`);
  };
  on('sport', 'switchport access vlan <เลข>', 'VLAN ของพอร์ต Access', each((cx, name, p) => accessVlan(cx, name, p['เลข'])));
  on('sport', 'no switchport access vlan', 'VLAN กลับเป็น 1', each((cx, name) => accessVlan(cx, name, '1')));
  on('sport', 'switchport trunk native vlan <เลข>', 'VLAN ที่ไม่ติด Tag บน Trunk', setPort('native', (p) => p['เลข']));
  on('sport', 'no switchport trunk native vlan', 'Native กลับเป็น VLAN 1', setPort('native', '1'));
  on('sport', 'switchport trunk allowed vlan all', 'ให้ผ่านทุก VLAN', setPort('allowed', 'all'));
  on('sport', 'switchport trunk allowed vlan <รายการ...>', 'ให้ผ่านเฉพาะ VLAN เช่น 10,20,30-32', setPort('allowed', (p) => p['รายการ']));
  const editAllowed = (change) => each((cx, name, p) => {
    const now = NL.parseVlans(portOf(cx.dev, name).allowed || '1-4094');
    const list = change(now, vlansOf(p['รายการ']));
    if (!list.length) fail('ต้องเหลืออย่างน้อยหนึ่ง VLAN ถ้าไม่ต้องการให้ผ่านเลยใช้ shutdown');
    return old(cx, 'set', 'port', name, 'allowed', list.length === 4094 ? 'all' : NL.formatVlans([...new Set(list)].sort((a, b) => a - b)));
  });
  on('sport', 'switchport trunk allowed vlan add <รายการ...>', 'เพิ่ม VLAN ที่ผ่าน', editAllowed((now, more) => [...now, ...more]));
  on('sport', 'switchport trunk allowed vlan remove <รายการ...>', 'เอา VLAN ออก', editAllowed((now, less) => now.filter((x) => !less.includes(x))));
  on('sport', 'no switchport trunk allowed vlan', 'กลับเป็นทุก VLAN', setPort('allowed', 'all'));
  on('sport', 'switchport port-security', 'เปิด Port Security', setPort('security', 'on'));
  on('sport', 'no switchport port-security', 'ปิด Port Security', setPort('security', 'off'));
  on('sport', 'switchport port-security maximum <จำนวน>', 'จำนวนเครื่องที่อนุญาต', setPort('security', 'max', (p) => p['จำนวน']));
  on('sport', 'switchport port-security mac-address sticky', 'จำ MAC ที่เรียนรู้ลง Config', setPort('security', 'sticky', 'on'));
  on('sport', 'no switchport port-security mac-address sticky', 'เลิกจำ MAC', setPort('security', 'sticky', 'off'));
  on('sport', 'switchport port-security mac-address <mac>', 'MAC ที่อนุญาต', setPort('security', 'mac', (p) => p.mac));
  on('sport', 'no switchport port-security mac-address', 'ลบ MAC ที่อนุญาตทั้งหมด', setPort('security', 'clear'));
  for (const action of NL.SECURE_ACTIONS) on('sport', `switchport port-security violation ${action}`, { shutdown: 'ผิดกฎแล้วปิดพอร์ต', restrict: 'ผิดกฎแล้วทิ้งและนับ', protect: 'ผิดกฎแล้วทิ้งเงียบ' }[action], setPort('security', 'action', action));
  for (const mode of NL.CHANNEL_MODES) on('sport', `channel-group <กลุ่ม> mode ${mode}`, `รวมสายเป็น EtherChannel แบบ ${mode}`, setPort('channel', (p) => p['กลุ่ม'], mode));
  on('sport', 'no channel-group', 'ออกจาก EtherChannel', setPort('channel', 'off'));

  /* ---------- ดูแลเครื่อง: ผู้ใช้ SSH AAA Syslog NTP SNMP ---------- */
  /** values = ค่าคงที่ หรือฟังก์ชันที่อ่านจากคำสั่ง */
  const manage = (key, values, remove) => (cx, p) => {
    const words = (typeof values === 'function' ? values(p) : values || []).filter((x) => x !== undefined);
    try {
      NL.Mgmt.edit(cx.net, cx.dev, key, words, remove);
    } catch (err) {
      fail(err.message);
    }
  };
  on(CONFIG, 'enable secret <รหัส>', 'รหัสของคำสั่ง enable', manage('secret', (p) => [p['รหัส']]));
  on(CONFIG, 'no enable secret', 'เลิกใช้รหัส enable', manage('secret', [], true));
  on(CONFIG, 'username <ชื่อผู้ใช้> privilege <ระดับ> secret <รหัส>', 'เพิ่มผู้ใช้ ระดับ 1 = ดู, 15 = ตั้งค่าได้', manage('user', (p) => [p['ชื่อผู้ใช้'], p['ระดับ'], p['รหัส']]));
  on(CONFIG, 'username <ชื่อผู้ใช้> secret <รหัส>', 'เพิ่มผู้ใช้ระดับ 1', manage('user', (p) => [p['ชื่อผู้ใช้'], '1', p['รหัส']]));
  on(CONFIG, 'no username <ชื่อผู้ใช้>', 'ลบผู้ใช้', manage('user', (p) => [p['ชื่อผู้ใช้']], true));
  on(CONFIG, 'ip domain-name <โดเมน>', 'ชื่อโดเมน ต้องมีก่อนสร้างกุญแจ SSH', manage('domain', (p) => [p['โดเมน']]));
  on(CONFIG, 'no ip domain-name', 'ลบชื่อโดเมน', manage('domain', [], true));
  on(CONFIG, 'crypto key generate rsa', 'สร้างกุญแจของ SSH', manage('key'));
  on(CONFIG, 'crypto key zeroize rsa', 'ลบกุญแจของ SSH', manage('key', [], true));
  on(CONFIG, 'ip default-gateway <ip>', 'ทางออกของ Switch ที่ไม่ได้เปิด Layer 3', manage('gateway', (p) => [p.ip]), 'switch');
  on(CONFIG, 'no ip default-gateway', 'ลบ Default Gateway', manage('gateway', [], true), 'switch');
  on(CONFIG, 'line vty <แรก> <สุดท้าย>', 'การเข้าจากเครื่องอื่นด้วย SSH และ Telnet', (cx, p) => {
    if (number(p['แรก'], 0, 15, 'สาย vty') > number(p['สุดท้าย'], 0, 15, 'สาย vty')) fail('สายสุดท้ายต้องไม่น้อยกว่าสายแรก');
    Object.assign(cx.session, { mode: 'vty', targets: [] }); // ใช้ค่าเดียวกันทุกสาย
  });
  for (const [word, help] of [['ssh', 'เข้าได้เฉพาะ SSH'], ['telnet', 'เข้าได้เฉพาะ Telnet (ไม่เข้ารหัส)'], ['all', 'เข้าได้ทั้ง SSH และ Telnet'], ['none', 'ไม่ให้เข้าจากเครื่องอื่น']]) {
    on('vty', `transport input ${word}`, help, manage('transport', [word]));
  }
  on('vty', 'login', 'ถามเฉพาะรหัสของสาย (ตั้งด้วย password)', manage('login', ['password']));
  on('vty', 'login local', 'ถามชื่อและรหัสจาก username ในเครื่อง', manage('login', ['local']));
  on('vty', 'login authentication default', 'ถาม AAA Server ตามที่ตั้งไว้', manage('login', ['aaa']));
  on('vty', 'password <รหัส>', 'รหัสของสาย ใช้กับ login', manage('password', (p) => [p['รหัส']]));
  on('vty', 'no password', 'ลบรหัสของสาย', manage('password', [], true));
  for (const [word, proto, name] of [['radius', 'radius', 'RADIUS'], ['tacacs+', 'tacacs', 'TACACS+']]) {
    on(CONFIG, `aaa authentication login default group ${word}`, `ถาม ${name} อย่างเดียว ถ้า Server ไม่ตอบจะเข้าไม่ได้`, manage('aaa', [proto, 'only']));
    on(CONFIG, `aaa authentication login default group ${word} local`, `ถาม ${name} ก่อน ถ้า Server ไม่ตอบใช้ผู้ใช้ในเครื่อง`, manage('aaa', [proto, 'local']));
    const server = `${proto}-server`;
    const both = (key) => (cx, p) => {
      if (cx.dev.mgmt.aaa.proto !== proto) manage('aaa', [proto])(cx, p);
      manage(key, (q) => [q.ip || q['กุญแจ']])(cx, p);
    };
    on(CONFIG, `${server} host <ip>`, `IP ของ ${name} Server`, both('aaahost'));
    on(CONFIG, `${server} key <กุญแจ>`, 'กุญแจร่วม ต้องตรงกับที่ Server', both('aaakey'));
    on(CONFIG, `no ${server} host`, 'ลบ Server', manage('aaahost', [], true));
    on(CONFIG, `no ${server} key`, 'ลบกุญแจร่วม', manage('aaakey', [], true));
  }
  on(CONFIG, 'logging host <ip>', 'ส่งบันทึกไป Syslog Server', manage('log', (p) => [p.ip]));
  on(CONFIG, 'no logging host <ip>', 'เลิกส่งบันทึก', manage('log', (p) => [p.ip], true));
  on(CONFIG, 'logging trap <ระดับ>', 'ส่งเฉพาะระดับนี้และที่สำคัญกว่า เช่น 4 หรือ warnings', manage('loglevel', (p) => [p['ระดับ'].toLowerCase()]));
  on(CONFIG, 'no logging trap', 'กลับเป็นระดับ informational', manage('loglevel', [], true));
  on(CONFIG, 'ntp server <ip>', 'เทียบเวลากับ Server นี้', manage('ntp', (p) => [p.ip]));
  on(CONFIG, 'no ntp server <ip>', 'เลิกเทียบเวลา', manage('ntp', (p) => [p.ip], true));
  on(CONFIG, 'snmp-server community <ชื่อ-community> ro', 'ให้อ่านค่าด้วย SNMP', manage('snmpro', (p) => [p['ชื่อ-community']]));
  on(CONFIG, 'snmp-server community <ชื่อ-community> rw', 'ให้อ่านและแก้ค่าด้วย SNMP', manage('snmprw', (p) => [p['ชื่อ-community']]));
  on(CONFIG, 'no snmp-server community <ชื่อ-community>', 'ลบ Community', (cx, p) => {
    const name = p['ชื่อ-community'];
    const { snmpRo, snmpRw } = cx.dev.mgmt;
    if (snmpRo !== name && snmpRw !== name) fail(`ไม่มี Community ${name}`);
    if (snmpRo === name) manage('snmpro', [], true)(cx, p);
    if (snmpRw === name) manage('snmprw', [], true)(cx, p);
  });
  on(CONFIG, 'snmp-server host <ip>', 'แจ้งเหตุด้วย SNMP Trap ไปเครื่องนี้', manage('trap', (p) => [p.ip]));
  on(CONFIG, 'no snmp-server host <ip>', 'เลิกแจ้งเหตุ', manage('trap', (p) => [p.ip], true));
  on(CONFIG, 'banner motd <ข้อความ...>', 'ข้อความที่เห็นก่อนเข้าเครื่อง', manage('banner', (p) => [p['ข้อความ'].replace(/^([#^@%])(.*)\1$/, '$2')]));
  on(CONFIG, 'no banner motd', 'ลบข้อความ', manage('banner', [], true));

  on(BOTH, 'show logging', 'บันทึกเหตุการณ์ของเครื่อง', show('logging'));
  on(BOTH, 'show clock', 'เวลาของเครื่อง', show('clock'));
  on(BOTH, 'show ntp status', 'สถานะการเทียบเวลา', show('ntp'));
  on(BOTH, 'show snmp', 'ค่าของ SNMP', show('snmp'));
  on(BOTH, 'show ip ssh', 'SSH พร้อมใช้หรือไม่', show('ssh'));
  on(BOTH, 'show users', 'ผู้ใช้ และคนที่กำลังเข้าจากเครื่องอื่น', show('users'));
  on('priv', 'clear logging', 'ล้างบันทึกในเครื่อง', (cx) => {
    cx.dev.logs.length = 0;
  });

  /** ต่อไปเครื่องอื่น  หน้าจอเป็นผู้ให้ connect เพราะต้องถามชื่อและรหัส */
  const goto = (proto) => (cx, p) => {
    if (!cx.connect) fail('คำสั่งนี้ใช้ได้ในหน้าคำสั่งเท่านั้น');
    if (!NL.hasStack(cx.dev)) fail('เครื่องนี้ยังไม่มี IP ตั้งที่ interface vlan ก่อน');
    const [user, host] = p['ปลายทาง'].includes('@') ? p['ปลายทาง'].split('@') : [p['ชื่อผู้ใช้'] || '', p['ปลายทาง']];
    return cx.connect(cx.dev, { proto, target: host, user });
  };
  on(BOTH, 'ssh <ปลายทาง>', 'เข้าเครื่องอื่นแบบเข้ารหัส เช่น ssh admin@10.0.0.2', goto('ssh'));
  on(BOTH, 'ssh -l <ชื่อผู้ใช้> <ปลายทาง>', 'เข้าเครื่องอื่นแบบเข้ารหัส', goto('ssh'));
  on(BOTH, 'telnet <ปลายทาง>', 'เข้าเครื่องอื่นแบบไม่เข้ารหัส', goto('telnet'));

  /** ย้าย Config กับ Server  way = ผลของ parseUrl */
  function moveFile(cx, url, verb, text, done) {
    const way = NL.Mgmt.parseUrl(url);
    if (!way) fail('เขียนที่อยู่เป็น tftp://<ip>/<ชื่อไฟล์> หรือ sftp://<ผู้ใช้>@<ip>/<ชื่อไฟล์> (ใช้ ftp:// ก็ได้) เช่น tftp://10.0.0.5/r1.cfg');
    if (!NL.hasStack(cx.dev)) fail('เครื่องนี้ยังไม่มี IP ตั้งที่ interface vlan ก่อน');
    const go = async (next, pass) => {
      let result = null;
      await next.busy(async () => {
        result = await next.sim.transfer(next.dev, { ...way, pass }, verb, way.name, text);
      });
      if (!result) fail('% คำสั่งนี้ใช้ในที่นี้ไม่ได้');
      if (result.error) fail(`%Error ${way.proto}://${way.host}/${way.name}: ${result.error}`);
      await done(next, result.text);
    };
    if (way.proto === 'tftp') return go(cx, '');
    if (!way.user) fail(`${way.proto.toUpperCase()} ต้องระบุผู้ใช้ เช่น ${way.proto}://backup@10.0.0.5/r1.cfg`);
    question(cx, 'Password: ', go, true);
    return undefined;
  }
  const sent = (cx) => cx.print('ส่งไฟล์แล้ว [OK]');
  const startupOf = (cx) => cx.dev.startup || fail('ยังไม่เคยบันทึก startup-config');
  on('priv', 'copy running-config <ที่อยู่ไฟล์>', 'ส่ง Config ที่ใช้อยู่ไปเก็บที่ Server', (cx, p) => moveFile(cx, p['ที่อยู่ไฟล์'], 'put', config(cx.dev), sent));
  on('priv', 'copy startup-config <ที่อยู่ไฟล์>', 'ส่ง Config ที่บันทึกไว้ไปเก็บที่ Server', (cx, p) => moveFile(cx, p['ที่อยู่ไฟล์'], 'put', startupOf(cx), sent));
  on('priv', 'copy <ที่อยู่ไฟล์> running-config', 'นำไฟล์จาก Server มาใช้ทับค่าเดิม', (cx, p) => moveFile(cx, p['ที่อยู่ไฟล์'], 'get', '', async (next, text) => {
    const result = await preview(next.dev, text, false);
    commit(next.net, next.dev, result);
    next.print(`ใช้แล้ว ${result.used} บรรทัด`);
    for (const x of result.errors.slice(0, 20)) next.print(`บรรทัด ${x.line} ใช้ไม่ได้: ${x.text} (${x.why})`);
  }));
  on('priv', 'copy <ที่อยู่ไฟล์> startup-config', 'นำไฟล์จาก Server มาเป็นค่าที่ใช้ตอนเปิดเครื่อง', (cx, p) => moveFile(cx, p['ที่อยู่ไฟล์'], 'get', '', (next, text) => {
    if (!text.trim()) fail('ไฟล์ว่าง');
    update(next, { startup: text });
    next.print('บันทึกลง startup-config แล้ว มีผลเมื่อ reload');
  }));

  /** คำอธิบายของคำที่ยังต้องพิมพ์ต่อ */
  const GROUPS = {
    redistribute: 'นำเส้นทางจากที่อื่นมาประกาศ', 'default-information': 'แจก Default Route', area: 'ค่าของ Area', tunnel: 'อุโมงค์ GRE', sla: 'ตรวจว่ายังไปถึงปลายทาง', 'route-map': 'เลือกเส้นทางตามเงื่อนไข', 'summary-address': 'รวมวงก่อนประกาศ', eigrp: 'EIGRP', 'message-digest-key': 'รหัสยืนยันเพื่อนบ้าน',
    encryption: 'ความปลอดภัยของ Wi-Fi', 'radius-server': 'RADIUS Server ของ 802.1X', host: 'IP ของ Server', key: 'กุญแจร่วม', pool: 'ช่วง IP ที่แจก',
    username: 'ผู้ใช้ของเครื่องนี้', line: 'การเข้าจากเครื่องอื่น', vty: 'สาย SSH และ Telnet', transport: 'วิธีเข้าที่อนุญาต', input: 'วิธีเข้าที่อนุญาต', aaa: 'ตรวจผู้ใช้กับ Server กลาง', 'radius-server': 'RADIUS Server', 'tacacs-server': 'TACACS+ Server',
    logging: 'บันทึกเหตุการณ์ (Syslog)', ntp: 'เทียบเวลา', 'snmp-server': 'ให้ดูและแก้ค่าด้วย SNMP', community: 'รหัสของ SNMP', banner: 'ข้อความก่อนเข้าเครื่อง', key: 'กุญแจของ SSH', enable: 'รหัสของคำสั่ง enable', ssh: 'เข้าเครื่องอื่นแบบเข้ารหัส',
    zone: 'Zone ของ Firewall', 'zone-pair': 'กฎระหว่าง Zone', 'zone-member': 'Zone ของพอร์ต', security: 'Firewall แบบ Zone', crypto: 'VPN ระหว่างสาขา', dhcp: 'DHCP', arp: 'ตาราง ARP และการตรวจ ARP', snooping: 'กัน DHCP ปลอม', inspection: 'กัน ARP ปลอม', match: 'วงที่ต้องเข้าอุโมงค์',
    show: 'ดูสถานะและค่าที่ตั้ง', copy: 'คัดลอก Config', clear: 'ล้างตาราง', configure: 'ตั้งค่า', erase: 'ลบค่าที่บันทึก', no: 'ยกเลิกค่าที่ตั้ง', ip: 'ค่าของ IPv4', ipv6: 'ค่าของ IPv6',
    router: 'แลกเส้นทางอัตโนมัติ', switchport: 'โหมดและ VLAN ของพอร์ต', trunk: 'ค่าของ Trunk', access: 'ค่าของ Access', 'channel-group': 'รวมหลายสายเป็น EtherChannel', 'spanning-tree': 'STP กันสายวน', power: 'จ่ายไฟผ่านสาย (PoE)', inline: 'จ่ายไฟผ่านสาย (PoE)', cdp: 'เพื่อนบ้าน (CDP)', lldp: 'เพื่อนบ้าน (LLDP)', 'storm-control': 'กันข้อมูลท่วม', mdix: 'สลับคู่สายให้เอง', voice: 'VLAN ของเสียง', nd: 'NDP ของ IPv6', counters: 'ตัวนับของพอร์ต',
    'port-security': 'จำกัดเครื่องที่เสียบพอร์ต', nat: 'แปลงที่อยู่', default: 'แพ็กเก็ตที่ไม่ตรงกฎใด', interface: 'เลือกพอร์ต', interfaces: 'สถานะของพอร์ต', 'access-list': 'กฎ ACL', mac: 'ตาราง MAC',
    etherchannel: 'สถานะ EtherChannel', vlan: 'VLAN', mode: 'โหมดการทำงาน', encapsulation: 'VLAN ของ Sub-interface', ospf: 'OSPF', bgp: 'BGP', standby: 'Gateway สำรอง (HSRP)', vrrp: 'Gateway สำรอง (VRRP)', neighbor: 'เพื่อนบ้าน BGP', pool: 'IP ภายนอกหลายตัว', violation: 'เมื่อผิดกฎ', 'mac-address': 'MAC ที่อนุญาต',
  };
  const EXTRA = { do: 'ใช้คำสั่งของโหมด enable เช่น do show running-config', end: 'กลับไปโหมด enable', exit: 'ออกจากโหมดนี้', set: 'คำสั่งแบบ NetLab เดิม', add: 'คำสั่งแบบ NetLab เดิม', remove: 'คำสั่งแบบ NetLab เดิม' };

  /* ------------------------------------------------------------------ */
  /* อ่านคำสั่ง                                                           */
  /* ------------------------------------------------------------------ */
  const isConfig = (mode) => mode !== 'exec' && mode !== 'priv';
  const listFor = (dev, mode) => GRAMMAR.filter((x) => x.modes.includes(mode) && (!x.only || x.only === dev.type));

  /** แยกคำพร้อมตำแหน่ง เพื่อเก็บข้อความที่มีช่องว่างไว้ตามเดิม */
  function wordsOf(raw) {
    return [...raw.matchAll(/\S+/g)].map((x) => ({ text: x[0], at: x.index }));
  }

  /**
   * ไล่หารูปแบบที่ตรงกับคำที่พิมพ์ ย่อคำได้ถ้าไม่กำกวม
   * คืน {items, depth, problem}  items = [{entry, params}] ที่ยังเป็นไปได้หลังอ่านครบทุกคำ
   */
  function follow(list, words, raw) {
    let items = list.map((entry) => ({ entry, params: {}, closed: false }));
    for (const [i, { text, at }] of words.entries()) {
      const typed = text.toLowerCase();
      const open = items.filter((x) => x.closed || x.entry.tokens[i]);
      const literals = [...new Set(open.filter((x) => !x.closed && x.entry.tokens[i].word).map((x) => x.entry.tokens[i].word))].filter((x) => x.startsWith(typed));
      const word = literals.includes(typed) ? typed : literals.length === 1 ? literals[0] : '';
      if (word) {
        items = open.filter((x) => !x.closed && x.entry.tokens[i].word === word);
        continue;
      }
      const params = open.filter((x) => x.closed || x.entry.tokens[i].param);
      if (literals.length > 1 && !params.length) return { items: [], depth: i, problem: `% “${text}” กำกวม ตรงกับ ${literals.join(', ')}` };
      if (!params.length) return { items: [], depth: i, problem: i ? `% ไม่รู้จัก “${text}” ใน “${words.slice(0, i).map((x) => x.text).join(' ')}”` : `% ไม่รู้จักคำสั่ง “${text}”` };
      items = params.map((x) => {
        if (x.closed) return x;
        const token = x.entry.tokens[i];
        return { entry: x.entry, params: { ...x.params, [token.param]: token.rest ? raw.slice(at).trimEnd() : text }, closed: token.rest };
      });
    }
    return { items, depth: words.length, problem: '' };
  }

  function parse(list, raw) {
    const words = wordsOf(raw);
    const found = follow(list, words, raw);
    if (found.problem) return found;
    const exact = found.items.find((x) => x.closed || x.entry.tokens.length === words.length);
    return exact ? { ...found, hit: exact } : { ...found, problem: `% คำสั่งยังไม่ครบ ต้องตามด้วย ${choices(found.items, words.length).map((x) => x.text).slice(0, 8).join(', ')}` };
  }

  /** คำถัดไปที่พิมพ์ได้ */
  function choices(items, index) {
    const out = new Map();
    for (const { entry, closed } of items) {
      const token = entry.tokens[index];
      if (closed || !token) continue;
      const text = token.word || token.label;
      const last = entry.tokens.length === index + 1;
      if (!out.has(text) || (last && !GROUPS[text])) out.set(text, last ? entry.help : token.word ? GROUPS[token.word] || entry.help : entry.help);
    }
    return [...out].map(([text, help]) => ({ text, help })).sort((a, b) => (a.text.startsWith('<') ? 1 : 0) - (b.text.startsWith('<') ? 1 : 0) || (a.text < b.text ? -1 : 1));
  }

  /** ชุดคำสั่งที่ใช้ได้ในโหมดนี้: โหมดย่อยใช้คำสั่งของโหมด config ได้ด้วย */
  const tablesFor = (dev, mode) => (isConfig(mode) && mode !== 'config' ? [listFor(dev, mode), listFor(dev, 'config')] : [listFor(dev, mode)]);

  /** คำสั่งในโหมดตั้งค่าหนึ่งบรรทัด */
  async function configLine(cx, raw, print) {
    const { dev, session } = cx;
    const ctx = { ...cx, print };
    const [first] = wordsOf(raw);
    if (isLegacy(session, raw)) {
      await NL.Console.execute(ctx, wordsOf(raw).map((x) => x.text), print);
      return;
    }
    let best = null;
    const tables = tablesFor(dev, session.mode);
    const exact = (list) => list.some((x) => x.tokens[0].word === first.text.toLowerCase());
    for (const [i, list] of tables.entries()) {
      if (i === 0 && tables.length > 1 && !exact(list) && exact(tables[1])) continue; // พิมพ์เต็มคำของโหมด config เช่น router ไม่ใช่คำย่อของ router-id
      const found = parse(list, raw);
      if (found.hit) {
        if (i > 0) session.mode = 'config';
        await found.hit.entry.run(ctx, found.hit.params);
        return;
      }
      if (!best || found.depth > best.depth) best = found;
    }
    // ดูว่าเป็นคำสั่งของโหมด enable ที่พิมพ์ผิดที่หรือไม่
    if (/^(sh|sho|show|ping|copy|write|wr|reload)$/i.test(first.text)) fail(`% คำสั่งนี้อยู่ในโหมด enable ใช้ do ${raw.trim()} หรือพิมพ์ end ก่อน`);
    const elsewhere = best.depth === 0 && ['sport', 'svi', 'rport', 'rsub', 'rtun', 'vlan', 'acl', 'router', 'bgp', 'sla', 'rmap', 'router6', 'zpair', 'crypto', 'vty'].some((mode) => parse(listFor(dev, mode), raw).hit);
    fail(elsewhere ? `% “${raw.trim()}” ต้องเข้าโหมดย่อยก่อน เช่น interface ${dev.ports[0].name}` : best.problem);
  }

  const LEGACY = ['set', 'add', 'remove'];
  /** คำสั่งแบบ NetLab เดิมหรือไม่  ในโหมด crypto คำว่า set เป็นของอุโมงค์ เว้นแต่ตามด้วยหัวข้อที่โหมดนั้นไม่มี */
  function isLegacy(session, raw) {
    const [first, second] = wordsOf(raw).map((x) => x.text.toLowerCase());
    if (!LEGACY.includes(first)) return false;
    if (session.mode === 'rmap' && /^set\s+ip\s+n/i.test(raw.trim())) return false;
    return !(session.mode === 'crypto' && first === 'set' && (!second || 'peer'.startsWith(second) || 'pre-shared-key'.startsWith(second)));
  }
  const SHARED = ['show', 'clear', 'ping', 'tracert', 'help', '?'];

  async function execLine(cx, raw, print) {
    const words = wordsOf(raw);
    const first = words[0].text.toLowerCase();
    const old = () => NL.Console.execute({ ...cx, print }, words.map((x) => x.text), print);
    if (LEGACY.includes(first)) return old();
    const found = parse(listFor(cx.dev, cx.session.mode), raw);
    if (found.hit) return found.hit.entry.run({ ...cx, print }, found.hit.params);
    if (SHARED.includes(first)) return old(); // show ports, clear mac และคำสั่งเดิมอื่น ๆ
    if (cx.session.mode === 'exec' && parse(listFor(cx.dev, 'priv'), raw).hit) return needEnable();
    if (parse(listFor(cx.dev, 'config'), raw).hit) fail('% คำสั่งนี้อยู่ในโหมดตั้งค่า พิมพ์ enable แล้ว configure terminal ก่อน');
    return fail(`${found.problem}${found.depth ? '' : ' พิมพ์ help หรือกด ? เพื่อดูคำสั่ง'}`);
  }

  /** ทำคำสั่งหนึ่งบรรทัดตามโหมดปัจจุบัน */
  async function run(ctx, raw, print) {
    const { session, dev } = ctx;
    const line = raw.trim();
    try {
      if (session.ask) {
        const { answer } = session.ask;
        session.ask = null;
        await answer({ ...ctx, print }, line);
        print('');
        return;
      }
      if (!line || line.startsWith('!')) return;
      if (line.endsWith('?') && line !== '?' && !suggest(dev, session, raw.trimEnd().slice(0, -1)).inText) {
        help(dev, session, raw.trimEnd().slice(0, -1)).forEach(print);
        print('');
        return;
      }
      if (!isConfig(session.mode)) {
        await execLine(ctx, line, print);
        print('');
        return;
      }
      if (line === '?') {
        help(dev, session, '').forEach(print);
        return;
      }
      const word = line.toLowerCase();
      if (word === 'end') session.mode = 'priv';
      else if (word === 'exit') session.mode = session.mode === 'config' ? 'priv' : 'config';
      if (session.mode === 'priv') NL.Mgmt.log(ctx.net, dev, 5, `%SYS-5-CONFIG_I: Configured from ${session.via ? `vty by ${session.via.user} (${session.via.ip})` : 'console'}`);
      if (word === 'end' || word === 'exit') return;
      if (word === 'help') help(dev, session, '').forEach(print);
      else if (/^do\s/.test(word)) {
        await execLine({ ...ctx, session: { ...session, mode: 'priv' } }, line.slice(2).trim(), print);
        print('');
      } else await configLine(ctx, line, print);
    } catch (err) {
      if (!(err instanceof Problem)) throw err;
      print(err.message);
      if (!isConfig(session.mode)) print('');
    } finally {
      if (ctx.sim) {
        ctx.sim.flushLogs();
        ctx.sim.autoNtp();
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* ? และ Tab                                                           */
  /* ------------------------------------------------------------------ */
  /** คำที่พิมพ์ต่อได้จากข้อความ raw  คืน {options, partial, done} */
  function suggest(dev, session, raw) {
    let mode = session.mode;
    let text = raw;
    if (isConfig(mode) && /^\s*do\s/i.test(text)) {
      text = text.replace(/^\s*do\s+/i, '');
      mode = 'priv';
    }
    const words = wordsOf(text);
    const partial = /\S$/.test(text) ? words.pop().text : '';
    const options = new Map();
    let done = false;
    let inText = false; // กำลังพิมพ์ข้อความอิสระ เช่น คำอธิบายพอร์ต ซึ่งมี ? ได้
    const usage = []; // วิธีใช้ของค่าหลายคำที่พิมพ์ไปแล้วบางส่วน เช่น ip address 10.0.0.1
    const isFree = (token) => Boolean(token && token.rest && ['ข้อความ', 'ชื่อ'].includes(token.param));
    for (const list of tablesFor(dev, mode)) {
      const { items } = follow(list, words, text);
      if (!items.length) continue;
      if (items.some((x) => isFree(x.closed ? x.entry.tokens[x.entry.tokens.length - 1] : partial && x.entry.tokens[words.length]))) inText = true;
      for (const x of items) if (x.closed) usage.push([x.entry.tokens[x.entry.tokens.length - 1].label, x.entry.help]);
      if (words.length && items.some((x) => !x.closed && x.entry.tokens.length === words.length)) done = true;
      for (const x of choices(items, words.length)) if (!options.has(x.text)) options.set(x.text, x.help);
      if (words.length && items.length) break;
    }
    if (!words.length) for (const word of isConfig(mode) ? Object.keys(EXTRA) : ['set', 'add', 'remove']) options.set(word, EXTRA[word]);
    const typed = partial.toLowerCase();
    let names = [];
    // เติมชื่อพอร์ตให้ด้วย
    if (options.has('<พอร์ต>') && /^\s*(no\s+)?(sh\S*\s+.*)?int\S*\s/i.test(text)) names = dev.ports.map((p) => p.name).filter((x) => typed && x.startsWith(typed));
    const all = [...options].map(([word, about]) => ({ text: word, help: about }));
    return { options: all.filter((x) => (x.text.startsWith('<') ? true : x.text.startsWith(typed))), names, partial, done, inText, usage };
  }

  function help(dev, session, raw) {
    if (isLegacy(session, raw)) return ['  ดูวิธีใช้คำสั่งแบบ NetLab เดิมด้วย help (ในโหมด enable)'];
    const found = suggest(dev, session, raw);
    const rows = found.options.map((x) => [x.text, x.help]);
    if (found.done && !found.partial) rows.push(['<Enter>', 'ใช้คำสั่งนี้ได้เลย']);
    if (!rows.length) rows.push(...found.usage);
    if (!rows.length) return [found.inText ? 'พิมพ์ข้อความต่อได้เลย' : '% ไม่มีคำสั่งที่ขึ้นต้นแบบนี้'];
    const width = Math.max(...rows.map(([x]) => x.length)) + 2;
    return rows.map(([x, about]) => `  ${x.padEnd(width)}${about}`);
  }

  /** ข้อความทั้งบรรทัดหลังเติมคำ หรือ null ถ้าเติมไม่ได้ */
  function complete(dev, session, raw) {
    if (session.ask) return null;
    const { options, names, partial } = suggest(dev, session, raw);
    if (!partial) return null;
    const words = [...options.filter((x) => !x.text.startsWith('<')).map((x) => x.text), ...names];
    if (!words.length) return null;
    let shared = words[0];
    for (const word of words) while (!word.startsWith(shared)) shared = shared.slice(0, -1);
    if (words.length > 1 && shared.length <= partial.length) return null;
    return raw.slice(0, raw.length - partial.length) + shared + (words.length === 1 ? ' ' : '');
  }

  const SUFFIX = { exec: '>', priv: '#', config: '(config)#', sport: '(config-if)#', svi: '(config-if)#', rport: '(config-if)#', rsub: '(config-subif)#', rtun: '(config-if)#', sla: '(config-ip-sla)#', rmap: '(config-route-map)#', vlan: '(config-vlan)#', router: '(config-router)#', bgp: '(config-router)#', acl: '(config-acl)#', acl6: '(config-acl)#', router6: '(config-router)#', zpair: '(config-sec-zone-pair)#', crypto: '(config-crypto-map)#', vty: '(config-line)#' };
  const prompt = (dev, session) => (session.ask ? session.ask.text : dev.name + (session.targets.length > 1 && session.mode === 'sport' ? '(config-if-range)#' : SUFFIX[session.mode]));

  /* ------------------------------------------------------------------ */
  /* แม่แบบ                                                              */
  /* ------------------------------------------------------------------ */
  const branch = (name, lan, wan, other, next) => [
    `hostname ${name}`, '!', 'interface lan1', ' description LAN', ` ip address 192.168.${lan}.254 255.255.255.0`, ' no shutdown',
    '!', 'interface lan2', ' description WAN', ` ip address ${wan} 255.255.255.0`, ' no shutdown', '!', `ip route 192.168.${other}.0 255.255.255.0 ${next}`,
  ].join('\n');

  const standbyText = (name, host, extra) => [
    `hostname ${name}`, '!', 'interface lan1', ' description LAN', ` ip address 192.168.1.${host} 255.255.255.0`, ' standby 1 ip 192.168.1.254', ...extra.map((x) => ' ' + x), ' no shutdown',
  ].join('\n');

  const TEMPLATES = {
    router: [
      { key: 'office', title: 'สำนักงานเล็ก ออกอินเทอร์เน็ตด้วย NAT', about: 'lan1 = ภายใน, lan2 = ไปผู้ให้บริการ', text: [
        'hostname OfficeRouter', '!', 'interface lan1', ' description LAN', ' ip address 192.168.1.254 255.255.255.0', ' ip nat inside', ' no shutdown',
        '!', 'interface lan2', ' description Internet', ' ip address 203.0.113.2 255.255.255.0', ' ip nat outside', ' no shutdown', '!', 'ip route 0.0.0.0 0.0.0.0 203.0.113.1'].join('\n') },
      { key: 'branch-a', title: 'สองสาขา: Router สาขา A', about: 'lan1 = 192.168.1.0/24, lan2 = สายไปสาขา B', text: branch('BranchA', 1, '10.0.0.1', 2, '10.0.0.2') },
      { key: 'branch-b', title: 'สองสาขา: Router สาขา B', about: 'lan1 = 192.168.2.0/24, lan2 = สายไปสาขา A', text: branch('BranchB', 2, '10.0.0.2', 1, '10.0.0.1') },
      { key: 'standby-a', title: 'Gateway สำรอง: ตัวหลัก', about: 'lan1 = 192.168.1.252 ใช้ IP ร่วม 192.168.1.254', text: standbyText('GatewayA', 252, ['standby 1 priority 110', 'standby 1 preempt']) },
      { key: 'standby-b', title: 'Gateway สำรอง: ตัวสำรอง', about: 'lan1 = 192.168.1.253 ใช้ IP ร่วม 192.168.1.254', text: standbyText('GatewayB', 253, []) },
      { key: 'bgp', title: 'ต่อผู้ให้บริการด้วย BGP', about: 'AS 65001 ประกาศวง 192.168.1.0/24, lan2 = ไป AS 65002', text: [
        'hostname EdgeRouter', '!', 'interface lan1', ' description LAN', ' ip address 192.168.1.254 255.255.255.0', ' no shutdown', '!', 'interface lan2', ' description ISP', ' ip address 203.0.113.2 255.255.255.0', ' no shutdown',
        '!', 'router bgp 65001', ' neighbor 203.0.113.1 remote-as 65002', ' network 192.168.1.0 mask 255.255.255.0'].join('\n') },
      { key: 'stick', title: 'แยก VLAN: Router-on-a-stick', about: 'lan1 ต่อ Trunk ของ Switch', text: [
        'hostname Gateway', '!', 'interface lan1', ' description Trunk to Switch', ' no shutdown', '!', 'interface lan1.10', ' encapsulation dot1q 10', ' ip address 192.168.10.254 255.255.255.0',
        '!', 'interface lan1.20', ' encapsulation dot1q 20', ' ip address 192.168.20.254 255.255.255.0'].join('\n') },
    ],
    switch: [
      { key: 'office', title: 'สำนักงานเล็ก: จำกัดเครื่องต่อพอร์ต', about: 'p1-p6 รับพอร์ตละหนึ่งเครื่อง, p8 = ไป Router', text: [
        'hostname OfficeSwitch', '!', 'interface range p1-6', ' description User', ' switchport mode access', ' switchport port-security maximum 1', ' switchport port-security violation restrict', ' switchport port-security',
        '!', 'interface p8', ' description Uplink'].join('\n') },
      { key: 'vlan', title: 'แยก VLAN: พอร์ตผู้ใช้และ Trunk', about: 'p1-p3 = Sales, p4-p6 = HR, p7-p8 = Trunk', text: [
        'vlan 10', ' name Sales', 'vlan 20', ' name HR', '!', 'interface range p1-3', ' switchport mode access', ' switchport access vlan 10', '!', 'interface range p4-6', ' switchport mode access', ' switchport access vlan 20',
        '!', 'interface range p7-8', ' description Trunk', ' switchport mode trunk', ' switchport trunk allowed vlan 10,20'].join('\n') },
      { key: 'layer3', title: 'แยก VLAN: Switch Layer 3', about: 'ให้ Sales และ HR คุยกันโดยไม่ใช้ Router', text: [
        'vlan 10', ' name Sales', 'vlan 20', ' name HR', '!', 'interface range p1-3', ' switchport mode access', ' switchport access vlan 10', '!', 'interface range p4-6', ' switchport mode access', ' switchport access vlan 20',
        '!', 'interface vlan 10', ' ip address 192.168.10.254 255.255.255.0', 'interface vlan 20', ' ip address 192.168.20.254 255.255.255.0', '!', 'ip routing'].join('\n') },
    ],
  };

  NL.Cli = { session: newSession, run, help, complete, prompt, config, savedState, compare, changes, preview, commit, save, reload, saveLab, inText: (dev, session, raw) => suggest(dev, session, raw).inText, TEMPLATES };
})();
