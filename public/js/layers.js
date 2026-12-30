/*
 * NetLab - แยกแพ็กเก็ตตามชั้น OSI
 * สรุปของแผงเหตุการณ์ (summary), หัวของแต่ละชั้น (stack) และเส้นทางของแพ็กเก็ตเดียวกันทีละช่วง (trail)
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก suite.js  หน้าต่างอยู่ใน appsui.js
 *
 * ขนาดหัวเป็นขนาดจริงของโปรโตคอล (ไม่มี Option) ส่วนขนาดข้อมูลเป็นค่าประมาณ เพราะ NetLab ไม่ได้สร้างไบต์จริง
 */
'use strict';

(function () {
  const NL = window.NL;

  const NAMES = { 7: 'Application', 6: 'Presentation', 5: 'Session', 4: 'Transport', 3: 'Network', 2: 'Data Link', 1: 'Physical' };
  const ABOUT = {
    7: 'เนื้อหาที่โปรแกรมคุยกัน เช่น หน้าเว็บ อีเมล และชื่อใน DNS',
    6: 'รูปแบบและการเข้ารหัสของข้อมูล',
    5: 'การเปิดและปิดบทสนทนา ของจริงมักรวมอยู่ในโปรแกรมหรือ TCP จึงไม่มีหัวแยก',
    4: 'พอร์ตบอกว่าเป็นของโปรแกรมไหน และ TCP ยืนยันว่าข้อมูลถึงครบ',
    3: 'IP ต้นทางและปลายทาง ใช้หาทางข้ามวง ปกติไม่เปลี่ยนตลอดทาง ยกเว้นผ่าน NAT',
    2: 'MAC ใช้ส่งต่อภายในวงเดียวกัน เปลี่ยนใหม่ทุกครั้งที่ผ่าน Router',
    1: 'สัญญาณที่วิ่งในสายหรือคลื่น',
  };
  const NDP_NAMES = { rs: 'Router Solicitation', ra: 'Router Advertisement', ns: 'Neighbor Solicitation', na: 'Neighbor Advertisement' };
  // ชนิดที่ส่งบน UDP: [พอร์ตฝั่งถาม, พอร์ตฝั่งตอบ]  0 = พอร์ตชั่วคราว
  const UDP = { DNS: [0, 53], DHCP: [68, 67], DHCPV6: [546, 547], RIP: [520, 520], SYSLOG: [0, 514], NTP: [0, 123], SNMP: [0, 161], RADIUS: [0, 1812], TFTP: [0, 69] };
  const isSix = (f) => Boolean(f.ip && f.ip.src.includes(':'));

  /* ------------------------------------------------------------------ */
  /* แถวข้อมูล [ชื่อ, ค่า] ใช้ทั้งในสรุปและในแต่ละชั้น                          */
  /* ------------------------------------------------------------------ */
  const macRows = (f) => [
    ...(f.vlan ? [['VLAN Tag', f.vlan]] : []),
    ['MAC ต้นทาง', f.src],
    ['MAC ปลายทาง', f.dst === NL.BROADCAST ? f.dst + ' (ทุกเครื่อง)' : f.dst],
  ];
  const arpRows = (f) => [['ARP', f.arp.op === 'request' ? 'Request (ถาม)' : 'Reply (ตอบ)'], ['IP ผู้ส่ง', f.arp.senderIp], ['IP ที่ถามหา', f.arp.targetIp]];
  const nearRows = (f) => [['อุปกรณ์', `${f.near.name} (${f.near.label})`], ['พอร์ตที่ส่ง', f.near.port], ['ความสามารถ', f.near.kind], ['IP', f.near.ip || '-'], ...(f.near.voice ? [['Voice VLAN', String(f.near.voice)]] : [])];
  const ipRows = (f) => [['IP ต้นทาง', f.ip.src], ['IP ปลายทาง', f.ip.dst], ['TTL', f.ip.ttl]];
  const icmpRows = (f) => (f.icmp ? [[f.kind === 'ICMP' ? 'ICMP' : 'ICMPv6', `${NL.ICMP_NAMES[f.icmp.type]} seq ${f.icmp.seq}`]] : []);

  function tcpRows(f) {
    if (!f.tcp) return [];
    const [from, to] = NL.tcpPorts(f);
    return [
      ['พอร์ตต้นทาง', from], ['พอร์ตปลายทาง', to], ['TCP Flags', f.tcp.flags], ...(f.tcp.retry ? [['ส่งซ้ำ', `ครั้งที่ ${f.tcp.retry}`]] : []),
      ['Sequence', f.tcp.seq], ['Acknowledge', f.tcp.ack], ['ข้อมูล', `${f.tcp.len} ไบต์`],
    ];
  }

  function ndpRows(f) {
    if (!f.ndp) return [];
    return [
      ['NDP', NDP_NAMES[f.ndp.op]], ...(f.ndp.target ? [['ที่อยู่ที่ถามหา', f.ndp.target]] : []), ...(f.ndp.network ? [['Prefix', `${f.ndp.network}/${f.ndp.prefix}`]] : []),
    ];
  }

  function tlsRows(f) {
    if (!f.tls) return [];
    const rows = [['TLS', { 'client-hello': 'Client Hello', 'server-hello': 'Server Hello', data: 'Application Data' }[f.tls.op]]];
    if (f.tls.op === 'client-hello') rows.push(['ชื่อเว็บที่เรียก', f.tls.name]);
    else if (f.tls.op === 'server-hello') rows.push(['ใบรับรองของ', f.tls.cert || '(ไม่มีชื่อ)']);
    else rows.push(['เนื้อหา', 'เข้ารหัสไว้ เครื่องระหว่างทางอ่านไม่ได้']);
    return rows;
  }

  function dhcpRows(f) {
    const pick = (data, keys) => keys.filter(([key]) => data[key]).map(([key, label]) => [label, data[key]]);
    if (f.kind === 'DHCP') return [['DHCP', f.dhcp.op.toUpperCase()], ...pick(f.dhcp, [['requested', 'IP ที่ขอ'], ['yiaddr', 'IP ที่ให้'], ['mask', 'Subnet Mask'], ['gateway', 'Gateway'], ['dns', 'DNS'], ['serverId', 'Server'], ['giaddr', 'Relay']])];
    if (f.dhcp6) return [['DHCPv6', f.dhcp6.op.toUpperCase()], ...pick(f.dhcp6, [['addr', 'ที่อยู่'], ['dns', 'DNS'], ['serverId', 'Server'], ['relay', 'Relay']])];
    return [];
  }

  function routingRows(f) {
    if (!f.routing) return [];
    return [
      [f.kind, f.routing.op.toUpperCase()], ...(f.kind === 'EIGRP' ? [['AS', String(f.routing.as)]] : []), ...(f.routing.auth ? [['รหัสยืนยัน', 'แนบค่า MD5 มาด้วย']] : []), ...(f.kind === 'OSPF' ? [['Area', String(f.routing.area)]] : []),
      ...f.routing.routes.map((x) => [`${x.dest}/${x.mask ? NL.prefixLength(x.mask) : x.prefix}`, f.kind === 'BGP' ? `ผ่าน AS ${x.path.join(' ')}` : `${{ RIP: 'Hop', EIGRP: 'Metric' }[f.kind] || 'Cost'} ${x.metric}`]),
    ];
  }

  function dnsRows(f) {
    if (f.kind !== 'DNS') return [];
    const plain = f.dns.op === 'response' && !f.dns.type ? [['คำตอบ', f.dns.ip || 'ไม่พบ']] : [];
    return [['ชื่อที่ถาม', f.dns.name], ...plain, ...NL.Apps.dnsRows(f.dns)];
  }

  const greRows = (f) => (f.gre ? [['ข้างใน', NL.describeFrame(f.gre.inner)], ['ต้นทางข้างใน', f.gre.inner.ip.src], ['ปลายทางข้างใน', f.gre.inner.ip.dst], ['การเข้ารหัส', 'ไม่มี เครื่องระหว่างทางอ่านได้']] : []);
  const httpRows = (f) => (f.http ? [['HTTP', f.http.op === 'request' ? 'GET /' : '200 OK']] : []);

  /** เฟรมที่ไม่มี IP: ARP, CDP, LLDP และ 802.1X  คืนแถวของโปรโตคอลนั้น หรือ null */
  const linkRows = (f) => (f.arp ? arpRows(f) : f.near ? nearRows(f) : f.eap ? NL.Wifi.details(f) : null);

  /** แถวทั้งหมดของแผงเหตุการณ์ */
  function summary(ev) {
    const f = ev.frame;
    const rows = [['พอร์ตที่รับ', ev.inPort], ...macRows(f)];
    if (linkRows(f)) return [...rows, ...linkRows(f)];
    return [
      ...rows, ...ipRows(f), ...(NL.Mgmt.KINDS[f.kind] ? NL.Mgmt.details(f) : []), ...(f.app ? NL.Apps.details(f) : []), ...icmpRows(f), ...dhcpRows(f),
      ...(f.kind === 'ESP' ? [['ข้างใน', 'เข้ารหัสไว้ทั้งแพ็กเก็ต เครื่องระหว่างทางไม่เห็น IP และเนื้อหาจริง']] : []), ...greRows(f),
      ...tcpRows(f), ...httpRows(f), ...tlsRows(f), ...ndpRows(f), ...routingRows(f), ...dnsRows(f),
    ];
  }

  /* ------------------------------------------------------------------ */
  /* เส้นทางของแพ็กเก็ตเดียวกัน                                              */
  /* ------------------------------------------------------------------ */
  /** เฟรมที่เป็นแพ็กเก็ตเดียวกันได้รหัสเดียวกัน แม้ MAC, TTL หรือ IP (NAT) จะเปลี่ยน */
  function identity(f) {
    if (f.kind === 'ARP') return `ARP ${f.arp.op} ${f.arp.senderMac} ${f.arp.senderIp} ${f.arp.targetIp}`;
    if (f.near) return `${f.kind} ${f.src}`;
    if (f.eap) return `${f.kind} ${f.eap.id} ${f.eap.op}`;
    const part = f.icmp ? `${f.icmp.type} ${f.icmp.seq}` : f.tcp ? `${f.tcp.dir} ${f.tcp.flags} ${f.tcp.seq} ${f.tcp.retry || 0}` : f.dhcp ? f.dhcp.op : f.dhcp6 ? f.dhcp6.op : f.dns ? f.dns.op : f.mg ? f.mg.op : f.gre ? identity(f.gre.inner) : `${f.ip.src} ${f.ip.dst}`;
    return `${f.kind} ${NL.conversationId(f) || ''} ${part}`;
  }

  /** ทุกช่วงของแพ็กเก็ตนี้ตามลำดับ ถ้ามีการกระจายจะตามทางที่ไปไกลที่สุด */
  function trail(events, ev) {
    const key = identity(ev.frame);
    const same = events.filter((x) => identity(x.frame) === key);
    const next = (x) => same.filter((y) => y.fromId === x.toId && y.tick > x.tick && y.toId !== x.fromId);
    const before = (x) => same.filter((y) => y.toId === x.fromId && y.tick < x.tick && y.fromId !== x.toId).pop();
    const path = [ev];
    const seen = new Set([ev]);
    for (let x = before(ev); x && !seen.has(x); x = before(x)) {
      seen.add(x);
      path.unshift(x);
    }
    const longest = (x, depth) => {
      if (depth > 40) return [];
      let best = [];
      for (const y of next(x).slice(0, 8)) {
        if (seen.has(y)) continue;
        seen.add(y);
        const rest = [y, ...longest(y, depth + 1)];
        if (rest.length > best.length || (rest.length === best.length && rest[rest.length - 1].action === 'accept' && best[best.length - 1].action !== 'accept')) best = rest;
      }
      return best;
    };
    return [...path, ...longest(ev, 0)];
  }

  /* ------------------------------------------------------------------ */
  /* แยกตามชั้น                                                           */
  /* ------------------------------------------------------------------ */
  function etherType(f) {
    if (f.kind === 'ARP') return '0x0806 (ARP)';
    if (f.kind === 'LLDP') return '0x88CC (LLDP)';
    if (f.kind === 'EAPOL') return '0x888E (802.1X)';
    if (f.kind === 'CDP') return 'LLC/SNAP (CDP)';
    return isSix(f) ? '0x86DD (IPv6)' : '0x0800 (IPv4)';
  }

  /** โปรโตคอลที่ IP ห่ออยู่ [เลข, ชื่อ] */
  function carried(f) {
    if (f.kind === 'ESP') return [50, 'ESP'];
    if (f.kind === 'GRE') return [47, 'GRE'];
    if (f.kind === 'EIGRP') return [88, 'EIGRP'];
    if (f.kind === 'OSPF') return [89, 'OSPF'];
    if (f.icmp || f.ndp) return isSix(f) ? [58, 'ICMPv6'] : [1, 'ICMP'];
    return f.tcp || f.kind === 'BGP' || f.kind === 'TACACS' ? [6, 'TCP'] : [17, 'UDP'];
  }

  function physical(net, ev) {
    const dev = net.devices.get(ev.toId);
    const port = dev && dev.ports.find((p) => p.name === ev.inPort);
    const link = port ? net.links.get(port.link || (port.radio && 'wifi_' + ev.fromId)) : null;
    const rows = [['จาก', ev.from], ['ถึง', ev.to], ['พอร์ตที่รับ', ev.inPort || '-']];
    if (link) rows.push(['สื่อ', link.wireless ? 'คลื่นวิทยุ (Wi-Fi)' : link.cable === 'fiber' ? 'ไฟเบอร์ ส่งด้วยแสง' : 'สายทองแดง ส่งด้วยไฟฟ้า']);
    return { n: 1, proto: link && link.wireless ? 'Wi-Fi' : 'สัญญาณ', bytes: 0, rows };
  }

  /** ข้อมูลของโปรแกรมที่อยู่ในแพ็กเก็ต [ชื่อ, ไบต์โดยประมาณ, แถว] หรือ null */
  function payload(f) {
    const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
    if (f.tls && f.tls.op !== 'data') return null; // จับมือ TLS ยังไม่มีข้อมูลของโปรแกรม
    if (f.tls) return ['HTTP (เข้ารหัส)', f.tcp.len, [['เนื้อหา', 'เข้ารหัสไว้ เห็นได้เฉพาะต้นทางและปลายทาง']]];
    if (f.http) return ['HTTP', f.tcp.len, httpRows(f)];
    if (f.app) return [f.kind, f.tcp.len, NL.Apps.details(f)];
    if (f.ssh) return f.ssh.op === 'hello' ? null : ['SSH', f.tcp.len, [['เนื้อหา', 'เข้ารหัสไว้ คนดักฟังอ่านไม่ได้']]];
    if (f.telnet) return ['Telnet', f.tcp.len, NL.Mgmt.details(f)];
    if (f.mg) return [f.kind === 'TACACS' ? 'TACACS+' : f.kind, f.kind === 'NTP' ? 48 : size(f.mg), NL.Mgmt.details(f).filter(([label]) => label !== 'พอร์ตปลายทาง')];
    if (f.kind === 'DNS') return ['DNS', 18 + f.dns.name.length + (f.dns.op === 'response' ? 16 * Math.max(1, (f.dns.answers || []).length) : 0), dnsRows(f)];
    if (f.kind === 'DHCP') return ['DHCP', 300, dhcpRows(f)];
    if (f.dhcp6) return ['DHCPv6', 60, dhcpRows(f)];
    if (f.kind === 'RIP' || f.kind === 'BGP') return [f.kind, (f.kind === 'RIP' ? 4 : 23) + 20 * f.routing.routes.length, routingRows(f)];
    return null;
  }

  /** อุปกรณ์ที่รับเฟรมนี้เปิดอ่านถึงชั้นไหน */
  function readTo(net, ev) {
    const dev = net.devices.get(ev.toId);
    if (!dev) return 7;
    if (dev.type === 'hub') return 1;
    if (ev.action === 'accept') return 7;
    if (dev.type === 'ap') return 2;
    if (ev.frame.eap) return 2;
    if (dev.type === 'switch') return ev.action === 'forward' && dev.layer3 && dev.svis.length && ev.frame.ip && net.ifaces(dev).some((x) => x.mac === ev.frame.dst || x.vmac === ev.frame.dst) ? 3 : 2;
    if (dev.type === 'router') return dev.acl.length || dev.zones.length || dev.ports.some((p) => p.nat) ? 4 : 3;
    return ev.frame.dst !== dev.ports[0].mac && ev.frame.dst !== NL.BROADCAST ? 2 : 4;
  }

  /**
   * แยกเฟรมของเหตุการณ์ตามชั้น  events = เหตุการณ์ทั้งหมด ใช้เทียบกับช่วงก่อนหน้า
   * คืน {layers: [{n, name, about, proto, bytes, read, rows: [{label, value, was}]}], total, read, path, at}
   * เรียงจากชั้นบนลงล่าง  was = ค่าในช่วงก่อนหน้า มีเฉพาะแถวที่เปลี่ยน
   */
  function stack(net, ev, events) {
    const f = ev.frame;
    const layers = [physical(net, ev)];
    const l2 = [...macRows(f).filter(([label]) => label !== 'VLAN Tag'), ...(f.vlan ? [['VLAN Tag (802.1Q)', f.vlan]] : []), ['EtherType', etherType(f)]];
    const head = { n: 2, proto: f.vlan ? 'Ethernet + 802.1Q' : 'Ethernet', bytes: f.vlan ? 18 : 14, rows: l2 };
    layers.push(head);
    if (linkRows(f)) layers.push({ n: 2, proto: f.kind, bytes: f.arp ? 28 : 60, rows: linkRows(f) });
    else {
      const [number, name] = carried(f);
      layers.push({ n: 3, proto: isSix(f) ? 'IPv6' : 'IPv4', bytes: isSix(f) ? 40 : 20, rows: [...ipRows(f), ['ข้างในเป็น', `${number} (${name})`]] });
      if (f.icmp || f.ndp) layers.push({ n: 3, proto: name, bytes: f.ndp ? 32 : 40, rows: f.ndp ? ndpRows(f) : icmpRows(f) });
      else if (f.kind === 'ESP') layers.push({ n: 3, proto: 'ESP', bytes: 100, rows: [['ข้างใน', 'เข้ารหัสไว้ทั้งแพ็กเก็ต เครื่องระหว่างทางไม่เห็น IP และเนื้อหาจริง']] });
      else if (f.gre) layers.push({ n: 3, proto: 'GRE', bytes: 24, rows: greRows(f) });
      else if (f.kind === 'OSPF' || f.kind === 'EIGRP') layers.push({ n: 3, proto: f.kind, bytes: 24 + 20 * f.routing.routes.length, rows: routingRows(f) });
      else if (f.tcp) layers.push({ n: 4, proto: 'TCP', bytes: 20, rows: tcpRows(f) });
      else if (name === 'TCP') layers.push({ n: 4, proto: 'TCP', bytes: 20, rows: [['พอร์ตบริการ', f.kind === 'BGP' ? 179 : NL.Mgmt.PORT.tacacs]] });
      else {
        const ports = (f.mg && f.mg.port ? [0, f.mg.port] : UDP[f.kind] || [0, 0]).map((x) => (x ? String(x) : 'พอร์ตชั่วคราว'));
        if (NL.isReply(f)) ports.reverse();
        layers.push({ n: 4, proto: 'UDP', bytes: 8, rows: [['พอร์ตต้นทาง', ports[0]], ['พอร์ตปลายทาง', ports[1]], ['การยืนยัน', 'ไม่มี ถ้าหายจะไม่มีการส่งซ้ำ']] });
      }
      if (f.tls || f.ssh) layers.push({ n: 6, proto: f.tls ? 'TLS' : 'SSH', bytes: f.tls && f.tls.op !== 'data' ? f.tcp.len : 5, rows: f.tls ? tlsRows(f) : NL.Mgmt.details(f) });
      const data = payload(f);
      if (data) layers.push({ n: 7, proto: data[0], bytes: data[1], rows: data[2] });
    }

    const path = events ? trail(events, ev) : [ev];
    const at = path.indexOf(ev);
    const older = at > 0 ? new Map(stack(net, path[at - 1]).layers.map((x) => [x.n + x.proto.split(' ')[0], x])) : null;
    const read = readTo(net, ev);
    const total = layers.reduce((sum, x) => sum + x.bytes, 0);
    return {
      total, read, path, at,
      layers: layers.reverse().map((x) => {
        const old = older && x.n > 1 ? older.get(x.n + x.proto.split(' ')[0]) : null;
        return {
          ...x, name: NAMES[x.n], about: ABOUT[x.n], read: x.n <= read,
          rows: x.rows.map(([label, value]) => {
            const was = old ? (old.rows.find((y) => y.label === label) || { value: '(ไม่มี)' }).value : value;
            return { label, value: String(value), ...(String(was) !== String(value) ? { was: String(was) } : {}) };
          }),
        };
      }),
    };
  }

  NL.Layers = { NAMES, ABOUT, summary, identity, trail, stack, readTo };
})();
