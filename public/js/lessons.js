/*
 * NetLab Lessons
 * โจทย์แต่ละบท: แล็บเริ่มต้น เป้าหมาย คำใบ้ และตัวตรวจคำตอบ
 * ตัวตรวจทำงานบนสำเนาของแล็บ จึงไม่กระทบสิ่งที่ผู้เรียนกำลังทำอยู่
 */
'use strict';

(function () {
  const NL = window.NL;
  const MASK = '255.255.255.0';

  /* ---------- ตัวช่วยสร้างแล็บ ---------- */
  const host = (type) => (id, name, x, y, ip, gateway, extra) => ({ id, type, name, x, y, ip: ip || '', mask: MASK, gateway: gateway || '', ...extra });
  const pc = host('pc');
  const server = host('server');
  const laptop = host('laptop');
  const box = (type, id, name, x, y, extra) => ({ id, type, name, x, y, ...extra });
  const wire = (a, portA, b, portB) => ({ id: `${a}.${portA}-${b}.${portB}`, a: { dev: a, port: portA }, b: { dev: b, port: portB } });
  const lan = (ip, extra) => ({ ip, mask: MASK, ...extra });

  const room = (id, name, floor, x, y, w, h) => ({ id, type: 'note', name, x: 0, y: 0, site: { kind: 'room', floor, x, y, w, h } });
  const rack = (id, name, floor, x, y, size) => ({ id, type: 'note', name, x: 0, y: 0, site: { kind: 'rack', floor, x, y, size } });

  /* ---------- ตัวช่วยตรวจคำตอบ ---------- */
  /** อุปกรณ์อยู่ในห้องชื่อนี้ */
  function inRoom(c, id, name) {
    const at = NL.Site.placeOf(c.net, c.find(id));
    const found = at && NL.Site.roomAt(c.net, at.floor, at.x, at.y);
    return Boolean(found) && found.name === name;
  }

  /** วางครบทั้งสองฝั่งของสายทุกเส้น และความยาวตรงกับแปลน */
  const plannedCables = (c) => {
    const list = NL.Site.cables(c.net);
    return list.length > 0 && list.every((x) => x.need && !x.off);
  };

  /** ไปถึงปลายทางโดยผ่าน through และไม่ผ่าน without */
  async function passes(c, from, to, through, without) {
    const [a, b] = [c.find(from), c.find(to)];
    if (!a || !b) return false;
    const found = await NL.Tools.trace(c.sim, a, b);
    return Boolean(found.ok) && found.path.includes(through) && !found.path.includes(without);
  }

  class Checker {
    constructor(net) {
      this.source = net;
      this.net = new NL.Network();
      this.net.load(JSON.parse(JSON.stringify(net.toJSON())));
      this.net.standby = new Map(net.standby); // ตัวหลักของ Gateway สำรองตามที่ผู้เรียนเห็นอยู่
      this.net.refresh();
      this.sim = new NL.Simulator(this.net);
    }

    find(id) {
      const wanted = id.toLowerCase();
      return this.net.devices.get(id) || [...this.net.devices.values()].find((d) => d.name.toLowerCase() === wanted) || null;
    }

    all(type) {
      return [...this.net.devices.values()].filter((d) => d.type === type);
    }

    /** Ping จริงในสำเนา  target เป็น id อุปกรณ์ หรือ IP หรือชื่อ DNS */
    async reach(from, target) {
      const a = this.find(from);
      const b = this.find(target);
      if (!a || !a.ip || (b && !b.ip)) return false;
      const found = b ? { ip: b.ip } : await this.sim.resolveName(a, target);
      if (!found.ip) return false;
      return (await this.sim.pingOnce(a, found.ip, 1, 'check' + Math.random())).ok;
    }

    /** รอให้เฟรมที่ยังวิ่งอยู่หมดก่อน เพราะเฟรมที่วนซ้ำจะยังวิ่งต่อหลัง Ping สำเร็จแล้ว */
    async settle() {
      while (this.sim.hasWork()) await this.sim.flush();
      return true;
    }

    async reachAll(pairs) {
      for (const [a, b] of pairs) if (!(await this.reach(a, b))) return false;
      return true;
    }

    /** ต้องมีครบทุกเครื่องและ Ping ไม่ถึงกันเลย */
    async blocked(pairs) {
      for (const [a, b] of pairs) {
        const from = this.find(a);
        const to = this.find(b);
        if (!from || !to || !from.ip || !to.ip || (await this.reach(a, b))) return false;
      }
      return true;
    }

    /** เปิดหน้าเว็บจริงในสำเนา */
    async opensHttps(from, name) {
      const a = this.find(from);
      return Boolean(a && (await this.sim.httpGet(a, name, NL.HTTPS_PORT, true)).ok);
    }

    /** Ping ด้วยที่อยู่ IPv6 ที่ใช้ข้ามวงได้ */
    async reach6(from, target) {
      const a = this.find(from);
      const b = this.find(target);
      if (!a || !b || !b.v6now || !b.v6now.addr) return false;
      return (await this.sim.pingOnce(a, b.v6now.addr, 1, 'check' + Math.random())).ok;
    }

    /** Ping ไปหา IP โดยตรง ใช้ได้ทั้ง IPv4 และ IPv6 */
    async pings(from, ip) {
      const a = this.find(from);
      return Boolean(a && (await this.sim.pingOnce(a, ip, 1, 'check' + Math.random())).ok);
    }

    /** เปิดเว็บด้วยชื่อหรือ IP ตามที่ผู้ใช้พิมพ์ */
    async fetches(from, target, port) {
      const a = this.find(from);
      return Boolean(a && (await this.sim.httpGet(a, target, port)).ok);
    }

    async opens(from, target, port) {
      const a = this.find(from);
      const b = this.find(target);
      return Boolean(a && b && b.ip && (await this.sim.httpGet(a, b.ip, port)).ok);
    }

    /** รีบูต Router และ Switch ทุกตัวในสำเนา ค่าที่ไม่ได้บันทึกลง startup-config จะหาย */
    async reboot() {
      for (const dev of [...this.net.devices.values()]) if (dev.type === 'router' || dev.type === 'switch') await NL.Cli.reload(this.net, dev);
      return true;
    }

    /** เข้าเครื่องนี้ด้วย SSH หรือ Telnet จริงในสำเนา คืนระดับสิทธิ์ หรือ 0 ถ้าเข้าไม่ได้ */
    async login(from, ip, proto, user, pass) {
      const a = this.find(from);
      if (!a) return 0;
      const link = await this.sim.openManage(a, ip, NL.Mgmt.PORT[proto]);
      if (link.error) return 0;
      const auth = await link.send({ op: 'auth', user, pass }, 1000);
      if (!auth.error) await link.close();
      return auth.ok ? auth.level : 0;
    }

    /** พอร์ตนี้ของเครื่องไม่เปิดให้เข้าเลย ทั้งที่เครื่องยังไปถึงได้ */
    async refuses(from, ip, proto) {
      const a = this.find(from);
      return Boolean(a && (await this.pings(from, ip)) && (await this.sim.openManage(a, ip, NL.Mgmt.PORT[proto])).error);
    }

    /** บันทึกของเครื่องนี้ไปถึง Server จริง  trap = ดูว่า SNMP Trap ไปถึงด้วย */
    async logsReach(id, serverId, trap) {
      const [dev, sv] = [this.find(id), this.find(serverId)];
      if (!dev || !dev.mgmt || !sv || !sv.inbox) return false;
      const text = 'check' + Math.random();
      NL.Mgmt.log(this.net, dev, 4, text, true);
      this.sim.flushLogs();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await this.settle();
      return sv.inbox.some((x) => x.text === text && x.kind === (trap ? 'Trap' : 'Syslog'));
    }

    /** เทียบเวลากับ Server ได้จริง */
    async timed(id) {
      const dev = this.find(id);
      return Boolean(dev && dev.mgmt && (await this.sim.syncClock(dev)));
    }

    /** ส่งอีเมลจริงในสำเนาแล้วดูว่าผู้รับเปิดอ่านได้ */
    async mails(from, to) {
      const item = { kind: 'mail', from: (this.find(from) || {}).id, to: (this.find(to) || {}).id };
      return Boolean(item.from && item.to && item.from !== item.to) && (await NL.Suite.attempt(this.sim, item)).ok;
    }

    /** ถามระเบียน DNS คืนรายการปลายทาง */
    async asks(from, name, type) {
      const a = this.find(from);
      return a ? ((await this.sim.dnsQuery(a, name, type)).answers || []).map((x) => x.value) : [];
    }

    /** เข้า FTP ด้วยรหัสนี้แล้วเห็นรายชื่อไฟล์ คืนรายชื่อ หรือ null */
    async ftpNames(from, host, user, pass) {
      const a = this.find(from);
      return (a && (await this.sim.ftp(a, { host, user, pass }, 'list')).names) || null;
    }

    async snmp(from, ip, verb, community, name, value) {
      const a = this.find(from);
      return a ? this.sim.snmp(a, ip, verb, community, name, value) : { error: 'ไม่พบเครื่อง' };
    }

    saved(id) {
      const dev = this.find(id);
      return Boolean(dev && dev.startup !== undefined && NL.Cli.savedState(dev) === 'saved');
    }

    /** ได้ที่อยู่ IPv6 จาก DHCPv6 */
    leased6(id) {
      const dev = this.find(id);
      return Boolean(dev && dev.v6 && dev.v6.mode === 'dhcp' && dev.v6.lease);
    }

    /** ขอ IP ใหม่ในสำเนา แล้วคืน IP ของ Server ที่ให้มา */
    async renewFrom(id) {
      const dev = this.find(id);
      if (!dev || !dev.dhcp) return '';
      return (await this.sim.dhcpRequest(dev)) === 'ok' ? dev.dhcpServer : '';
    }

    keepsIp(ips) {
      return Object.entries(ips).every(([id, ip]) => this.find(id) && this.find(id).ip === ip);
    }

    /** ทางเข้าออกของ Router ที่ใช้ IP นี้ */
    iface(id, ip) {
      const dev = this.find(id);
      return (dev && this.net.ifaces(dev).find((x) => x.ip === ip)) || null;
    }

    /** IP ของ Router ตัวถัดไปที่ใช้ไปหาเครื่องปลายทาง */
    nextHop(id, target) {
      const [dev, to] = [this.find(id), this.find(target)];
      const route = dev && to && to.ip ? this.net.routeTo(dev, to.ip) : null;
      return route ? route.nextHop : '';
    }

    /** ปิดพอร์ตที่ IP ขึ้นต้นตามที่ระบุ (จำลองสายขาด) */
    portOff(id, prefix) {
      const dev = this.find(id);
      if (!dev) return;
      for (const port of dev.ports) if (port.ip && port.ip.startsWith(prefix)) port.off = true;
      this.net.updateDevice(dev.id, {});
    }

    /** บทบาทในกลุ่ม Gateway สำรองที่ใช้ IP ร่วมนี้ */
    standbyRole(id, ip) {
      const dev = this.find(id);
      const iface = dev && this.net.ifaces(dev).find((x) => x.standby && x.standby.ip === ip);
      return iface ? this.net.standby.get(dev.id + '|' + iface.key).role : '';
    }

    leased(id) {
      const dev = this.find(id);
      return Boolean(dev && dev.dhcp && dev.ip && dev.dhcpServer);
    }
  }

  /* ---------- บทเรียน ---------- */
  const LESSONS = [
    {
      id: 'first-lan',
      title: 'ต่อ LAN วงแรก',
      goal: 'ต่อ PC ทั้งสองเครื่องเข้ากับ Switch ตั้ง IP ให้อยู่วงเดียวกัน แล้วทำให้ Ping หากันได้',
      hints: ['เลือก “เดินสาย” แล้วคลิก PC0 ตามด้วย Switch0 ทำแบบเดียวกันกับ PC1', 'ดับเบิลคลิก PC เพื่อตั้ง IP เช่น 192.168.1.1 และ 192.168.1.2 โดยใช้ Subnet Mask 255.255.255.0'],
      lab: () => ({
        devices: [box('switch', 'sw0', 'Switch0', 0, -90), pc('pc0', 'PC0', -160, 100), pc('pc1', 'PC1', 160, 100)],
        links: [],
      }),
      tasks: [
        ['PC0 และ PC1 ต่อสายแล้ว', (c) => ['pc0', 'pc1'].every((id) => c.find(id) && c.find(id).ports[0].link)],
        ['ทั้งสองเครื่องมี IP', (c) => ['pc0', 'pc1'].every((id) => c.find(id) && c.find(id).ip)],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'wrong-subnet',
      title: 'IP ผิดวง',
      goal: 'PC1 Ping ใครไม่ได้เลย หาสาเหตุแล้วแก้ที่ PC1 เครื่องเดียว',
      hints: ['ดู IP ของทั้งสามเครื่อง มีเครื่องหนึ่งที่ตัวเลขชุดที่สามไม่เหมือนเพื่อน', 'เปลี่ยน IP ของ PC1 เป็นเลขที่ยังว่างในวง 192.168.1.x'],
      lab: () => ({
        devices: [box('switch', 'sw0', 'Switch0', 0, -90), pc('pc0', 'PC0', -190, 100, '192.168.1.1'), pc('pc1', 'PC1', 0, 100, '192.168.2.2'), pc('pc2', 'PC2', 190, 100, '192.168.1.3')],
        links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('pc2', 0, 'sw0', 2)],
      }),
      tasks: [
        ['ไม่ได้เปลี่ยน IP ของ PC0 และ PC2', (c) => c.keepsIp({ pc0: '192.168.1.1', pc2: '192.168.1.3' })],
        ['PC1 Ping ไป PC0 และ PC2 ได้', (c) => c.reachAll([['pc1', 'pc0'], ['pc1', 'pc2']])],
      ],
    },
    {
      id: 'hub-to-switch',
      title: 'เปลี่ยน Hub เป็น Switch',
      goal: 'Hub ส่งข้อมูลไปทุกเครื่อง เปลี่ยนไปใช้ Switch แทน โดยทุกเครื่องยังคุยกันได้',
      hints: ['ใช้ “ลบ” คลิกที่ Hub0 สายที่ต่ออยู่จะหายไปด้วย', 'วาง Switch ใหม่ แล้วเดินสายจาก PC ทุกเครื่องเข้าหา Switch'],
      lab: () => ({
        devices: [box('hub', 'hub0', 'Hub0', 0, -90), pc('pc0', 'PC0', -190, 100, '192.168.1.1'), pc('pc1', 'PC1', 0, 100, '192.168.1.2'), pc('pc2', 'PC2', 190, 100, '192.168.1.3')],
        links: [wire('pc0', 0, 'hub0', 0), wire('pc1', 0, 'hub0', 1), wire('pc2', 0, 'hub0', 2)],
      }),
      tasks: [
        ['ไม่มี Hub เหลืออยู่', (c) => c.all('hub').length === 0],
        ['มี Switch ในแล็บ', (c) => c.all('switch').length > 0],
        ['PC ทุกเครื่อง Ping หากันได้', (c) => c.reachAll([['pc0', 'pc1'], ['pc1', 'pc2'], ['pc0', 'pc2']])],
      ],
    },
    {
      id: 'gateway',
      title: 'Default Gateway',
      goal: 'Router ตั้งค่าถูกแล้ว แต่ PC สองวงยังคุยกันไม่ได้ ทำให้ PC0 Ping ไป PC1 ได้',
      hints: ['เครื่องต้องรู้ว่าจะฝากข้อมูลไว้กับใครเมื่อปลายทางอยู่คนละวง', 'Gateway ของ PC0 คือ 192.168.1.254 ส่วนของ PC1 คือ 192.168.2.254 ต้องตั้งทั้งสองเครื่อง'],
      lab: () => ({
        devices: [box('router', 'r0', 'Router0', 0, -90, { ports: [lan('192.168.1.254'), lan('192.168.2.254')] }), pc('pc0', 'PC0', -240, 80, '192.168.1.1'), pc('pc1', 'PC1', 240, 80, '192.168.2.1')],
        links: [wire('pc0', 0, 'r0', 0), wire('pc1', 0, 'r0', 1)],
      }),
      tasks: [
        ['PC0 และ PC1 ยังอยู่คนละวง', (c) => c.keepsIp({ pc0: '192.168.1.1', pc1: '192.168.2.1' })],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'static-route',
      title: 'Static Route',
      goal: 'Router แต่ละตัวรู้จักเฉพาะวงที่ต่อตรง เพิ่มเส้นทางให้ PC0 กับ PC1 คุยกันได้',
      hints: ['ข้อมูลต้องไปถึงและกลับมาได้ จึงต้องเพิ่มเส้นทางที่ Router ทั้งสองตัว', 'Router0: วง 192.168.3.0 ไปทาง 10.0.0.2', 'Router1: วง 192.168.1.0 ไปทาง 10.0.0.1'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -400, 80, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Router0', -160, -60, { ports: [lan('192.168.1.254'), lan('10.0.0.1')] }),
          box('router', 'r1', 'Router1', 160, -60, { ports: [lan('10.0.0.2'), lan('192.168.3.254')] }),
          pc('pc1', 'PC1', 400, 80, '192.168.3.1', '192.168.3.254'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'pc1', 0)],
      }),
      tasks: [
        ['Router ทั้งสองตัวมี Static Route', (c) => ['r0', 'r1'].every((id) => c.find(id) && c.find(id).routes.length > 0)],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'dhcp',
      title: 'แจก IP ด้วย DHCP',
      goal: 'เปิด DHCP ที่ Server แล้วให้ PC ทุกเครื่องรับ IP อัตโนมัติ',
      hints: ['ดับเบิลคลิก Server0 ไปที่แท็บ DHCP เพิ่มช่วงแจก เช่น 192.168.1.100 ถึง 192.168.1.150 แล้วเปิดบริการ', 'ที่ PC เลือก “รับ IP อัตโนมัติ (DHCP)” แล้วกดบันทึก', 'ถ้า PC ได้ IP ขึ้นต้นด้วย 169.254 แปลว่าไม่มี Server ตอบ ให้พิมพ์ ipconfig /renew เพื่อขอใหม่'],
      lab: () => ({
        devices: [box('switch', 'sw0', 'Switch0', 0, -60), server('sv0', 'Server0', 0, -220, '192.168.1.10'), pc('pc0', 'PC0', -190, 110), pc('pc1', 'PC1', 0, 110), pc('pc2', 'PC2', 190, 110)],
        links: [wire('sv0', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('pc2', 0, 'sw0', 2)],
      }),
      tasks: [
        ['Server0 เปิดบริการ DHCP', (c) => Boolean(c.find('sv0') && c.find('sv0').services.dhcp.on)],
        ['PC ทุกเครื่องได้ IP จาก DHCP', (c) => ['pc0', 'pc1', 'pc2'].every((id) => c.leased(id))],
        ['PC0 Ping ไป PC2 ได้', (c) => c.reach('pc0', 'pc2')],
      ],
    },
    {
      id: 'dns',
      title: 'เรียกด้วยชื่อผ่าน DNS',
      goal: 'ทำให้ PC0 ใช้คำสั่ง ping web.lab ได้ โดยชื่อนี้ต้องชี้ไปที่ WebServer',
      hints: ['ที่ DnsServer ไปแท็บ DNS เพิ่มชื่อ web.lab ให้ตรงกับ 192.168.1.20 แล้วเปิดบริการ', 'PC0 ต้องรู้ด้วยว่าจะถามใคร ให้ตั้งช่อง DNS Server เป็น 192.168.1.10'],
      lab: () => ({
        devices: [box('switch', 'sw0', 'Switch0', 0, 0), server('sv0', 'DnsServer', -180, -170, '192.168.1.10'), server('sv1', 'WebServer', 180, -170, '192.168.1.20'), pc('pc0', 'PC0', 0, 170, '192.168.1.1')],
        links: [wire('sv0', 0, 'sw0', 6), wire('sv1', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0)],
      }),
      tasks: [
        ['PC0 ตั้ง DNS Server แล้ว', (c) => Boolean(c.find('pc0') && c.find('pc0').dns)],
        ['web.lab ชี้ไปที่ WebServer', async (c) => {
          const [from, web] = [c.find('pc0'), c.find('sv1')];
          return Boolean(from && web && web.ip && (await c.sim.resolveName(from, 'web.lab')).ip === web.ip);
        }],
        ['PC0 ping web.lab ได้', (c) => c.reach('pc0', 'web.lab')],
      ],
    },
    {
      id: 'vlan',
      title: 'แยกแผนกด้วย VLAN',
      goal: 'ทุกเครื่องอยู่บน Switch ตัวเดียวกัน แยก Sales1 กับ Sales2 ออกจาก HR1 กับ HR2 โดยไม่ย้ายสายและไม่เปลี่ยน IP',
      hints: ['ดับเบิลคลิก Switch0 แล้วดูว่าพอร์ตไหนต่อกับเครื่องไหน', 'ตั้งพอร์ตของ Sales เป็น VLAN 10 และพอร์ตของ HR เป็น VLAN 20'],
      lab: () => ({
        devices: [box('switch', 'sw0', 'Switch0', 0, -90), pc('s1', 'Sales1', -270, 100, '192.168.1.1'), pc('s2', 'Sales2', -90, 100, '192.168.1.2'), pc('h1', 'HR1', 90, 100, '192.168.1.3'), pc('h2', 'HR2', 270, 100, '192.168.1.4')],
        links: ['s1', 's2', 'h1', 'h2'].map((id, i) => wire(id, 0, 'sw0', i)),
      }),
      tasks: [
        ['IP และสายของทุกเครื่องยังอยู่ครบ', (c) => c.keepsIp({ s1: '192.168.1.1', s2: '192.168.1.2', h1: '192.168.1.3', h2: '192.168.1.4' }) && ['s1', 's2', 'h1', 'h2'].every((id) => c.find(id).ports[0].link)],
        ['เครื่องในแผนกเดียวกัน Ping หากันได้', (c) => c.reachAll([['s1', 's2'], ['h1', 'h2']])],
        ['เครื่องต่างแผนก Ping หากันไม่ได้', (c) => c.blocked([['s1', 'h1'], ['s2', 'h2']])],
      ],
    },
    {
      id: 'stp',
      title: 'กันสายวนด้วย STP',
      goal: 'Switch สามตัวต่อกันเป็นวงเพื่อให้มีสายสำรอง แต่ข้อมูลวนไม่รู้จบ แก้โดยไม่ถอดสายออก',
      hints: ['ลอง Ping ดูก่อน จะเห็นเฟรมวนไปเรื่อย ๆ', 'ดับเบิลคลิก Switch แล้วเปิด STP ให้ครบทั้งสามตัว จะมีไฟสีส้มขึ้นที่พอร์ตซึ่งถูกปิดไว้'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', 0, -170, { stp: false }), box('switch', 'sw1', 'Switch1', -200, 60, { stp: false }), box('switch', 'sw2', 'Switch2', 200, 60, { stp: false }),
          pc('pc0', 'PC0', -340, 210, '192.168.1.1'), pc('pc1', 'PC1', 340, 210, '192.168.1.2'),
        ],
        links: [wire('sw0', 0, 'sw1', 0), wire('sw1', 1, 'sw2', 1), wire('sw2', 0, 'sw0', 1), wire('pc0', 0, 'sw1', 7), wire('pc1', 0, 'sw2', 7)],
      }),
      tasks: [
        ['สายระหว่าง Switch ยังครบ 3 เส้น', (c) => [...c.net.links.values()].filter((l) => [l.a, l.b].every((e) => c.net.devices.get(e.dev).type === 'switch')).length >= 3],
        ['Switch ทุกตัวเปิด STP', (c) => c.all('switch').length >= 3 && c.all('switch').every((d) => d.stp)],
        ['PC0 Ping ไป PC1 ได้โดยไม่มีเฟรมวน', async (c) => (await c.reach('pc0', 'pc1')) && (await c.settle()) && !c.sim.loopWarned],
      ],
    },
    {
      id: 'acl',
      title: 'จำกัดสิทธิ์ด้วย ACL',
      goal: 'วง Guest ต้องเข้าถึง Server ไม่ได้ แต่ Staff ยังเข้าได้ตามปกติ และ Guest ยังคุยกับ Staff ได้',
      hints: ['ดับเบิลคลิก Router0 ไปที่แท็บ ACL', 'เพิ่มกฎห้าม: ต้นทาง 192.168.2.0/24 ปลายทาง 192.168.3.0/24', 'กฎสุดท้ายต้องเป็นอนุญาต ไม่งั้นทุกอย่างจะถูกปิดหมด'],
      lab: () => ({
        devices: [
          box('router', 'r0', 'Router0', 0, -20, { ports: [lan('192.168.1.254'), lan('192.168.2.254'), lan('192.168.3.254')] }),
          pc('staff', 'Staff', -270, 150, '192.168.1.1', '192.168.1.254'), pc('guest', 'Guest', 270, 150, '192.168.2.1', '192.168.2.254'), server('sv0', 'Server0', 0, -210, '192.168.3.10', '192.168.3.254'),
        ],
        links: [wire('staff', 0, 'r0', 0), wire('guest', 0, 'r0', 1), wire('sv0', 0, 'r0', 2)],
      }),
      tasks: [
        ['Staff Ping ไป Server0 ได้', (c) => c.reach('staff', 'sv0')],
        ['Guest Ping ไป Server0 ไม่ได้ เพราะ ACL', async (c) => (await c.blocked([['guest', 'sv0']])) && c.all('router').some((d) => d.acl.length > 0)],
        ['Guest Ping ไป Staff ได้', (c) => c.reach('guest', 'staff')],
      ],
    },
    {
      id: 'nat',
      title: 'ออกอินเทอร์เน็ตด้วย NAT',
      goal: 'Router ของ ISP ไม่รู้จัก IP ภายในบ้าน ตั้ง NAT ที่ HomeRouter ให้ PC0 Ping ไป WebServer ได้',
      hints: ['ข้อมูลไปถึง WebServer แล้ว แต่ ISP ไม่รู้ว่าจะส่งกลับไปที่ 192.168.1.1 ทางไหน', 'ที่ HomeRouter ตั้ง NAT ของ lan1 เป็น Inside และ lan2 เป็น Outside'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -420, 90, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'HomeRouter', -170, -50, { ports: [lan('192.168.1.254'), lan('203.0.113.2')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }] }),
          box('router', 'r1', 'ISP', 170, -50, { ports: [lan('203.0.113.1'), lan('198.51.100.1')] }),
          server('sv0', 'WebServer', 420, 90, '198.51.100.10', '198.51.100.1'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sv0', 0)],
      }),
      tasks: [
        ['ไม่ได้เพิ่มเส้นทางเข้าบ้านที่ ISP', (c) => Boolean(c.find('r1') && c.find('r1').routes.length === 0)],
        ['PC0 ยังใช้ IP ภายใน', (c) => c.keepsIp({ pc0: '192.168.1.1' })],
        ['PC0 Ping ไป WebServer ได้', (c) => c.reach('pc0', 'sv0')],
      ],
    },
    {
      id: 'wifi',
      title: 'ต่อ Wi-Fi',
      goal: 'เชื่อม Laptop0 เข้ากับ Wi-Fi ของ AP0 แล้ว Ping ไป Server0 ให้ได้',
      hints: ['Laptop ต้องอยู่ในวงสัญญาณของ AP คลิกที่ AP0 เพื่อดูระยะ แล้วลาก Laptop0 เข้ามา', 'ดับเบิลคลิก AP0 เพื่อดู SSID และรหัสผ่าน แล้วใส่ให้ตรงกันที่ Laptop0', 'Server0 แจก IP ให้อยู่แล้ว เมื่อต่อ Wi-Fi ได้ Laptop จะขอ IP เอง'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', -160, -60), box('ap', 'ap0', 'AP0', 60, -60, { ssid: 'Office', password: 'netlab1234' }),
          server('sv0', 'Server0', -160, -220, '192.168.1.10', '', { services: { dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: MASK, gateway: '', dns: '' }] } } }),
          laptop('lt0', 'Laptop0', 400, 130, '', '', { dhcp: true }),
        ],
        links: [wire('sv0', 0, 'sw0', 7), wire('ap0', 0, 'sw0', 0)],
      }),
      tasks: [
        ['Laptop0 ต่อ Wi-Fi แล้ว', (c) => Boolean(c.find('lt0') && c.find('lt0').ports[0].link)],
        ['Wi-Fi ของ AP0 ยังมีรหัสผ่าน', (c) => Boolean(c.find('ap0') && c.find('ap0').password)],
        ['Laptop0 Ping ไป Server0 ได้', (c) => c.reach('lt0', 'sv0')],
      ],
    },
    {
      id: 'router-on-a-stick',
      title: 'Router สายเดียว หลาย VLAN',
      goal: 'Sales อยู่ VLAN 10 และ HR อยู่ VLAN 20 ทำให้สองแผนกคุยกันผ่าน Router ได้ โดยใช้สายจาก Router ไป Switch แค่เส้นเดียว',
      hints: ['พอร์ต p8 ของ Switch0 ที่ต่อกับ Router ต้องเป็น Trunk จึงจะส่งหลาย VLAN ในสายเดียวได้', 'ที่ Router0 ไปแท็บ Sub-interface เพิ่ม lan1 VLAN 10 เป็น 192.168.10.254 และ VLAN 20 เป็น 192.168.20.254', 'PC ตั้ง Gateway ไว้ให้แล้ว ไม่ต้องแก้'],
      lab: () => ({
        devices: [
          box('router', 'r0', 'Router0', 0, -220), box('switch', 'sw0', 'Switch0', 0, -40, { ports: [{ vlan: 10 }, { vlan: 20 }] }),
          pc('s1', 'Sales1', -190, 130, '192.168.10.1', '192.168.10.254'), pc('h1', 'HR1', 190, 130, '192.168.20.1', '192.168.20.254'),
        ],
        links: [wire('r0', 0, 'sw0', 7), wire('s1', 0, 'sw0', 0), wire('h1', 0, 'sw0', 1)],
      }),
      tasks: [
        ['Router ใช้สายแค่เส้นเดียว', (c) => Boolean(c.find('r0') && c.find('r0').ports.filter((p) => p.link).length === 1)],
        ['Sales1 กับ HR1 ยังอยู่คนละ VLAN', (c) => {
          const vlanOf = (id) => {
            const peer = c.find(id) && c.net.peer(c.find(id).id, 0);
            return peer && peer.dev.type === 'switch' && peer.dev.ports[peer.port].mode === 'access' ? peer.dev.ports[peer.port].vlan : null;
          };
          return Boolean(vlanOf('s1') && vlanOf('h1') && vlanOf('s1') !== vlanOf('h1'));
        }],
        ['Sales1 Ping ไป HR1 ได้', (c) => c.reach('s1', 'h1')],
      ],
    },
    {
      id: 'stateful-acl',
      title: 'ACL ที่จำการสนทนา',
      goal: 'พนักงานต้องเรียก Server ข้างนอกได้ แต่ข้างนอกต้องเริ่มติดต่อเข้ามาหาพนักงานไม่ได้ กฎสุดท้ายต้องเป็น “ห้าม”',
      hints: ['ตอนนี้ขาไปผ่านแล้ว แต่คำตอบขากลับโดนกฎสุดท้ายทิ้ง คลิกดูแถวที่ถูกทิ้งได้', 'อย่าเพิ่มกฎอนุญาตขากลับทั้งวง เพราะข้างนอกจะเริ่มติดต่อเข้ามาได้ด้วย', 'ที่ Router0 แท็บ ACL เปิด “จำการสนทนา”'],
      lab: () => ({
        devices: [
          pc('pc0', 'Staff', -260, 90, '192.168.1.1', '192.168.1.254'), server('sv0', 'OutServer', 260, 90, '203.0.113.10', '203.0.113.1'),
          box('router', 'r0', 'Router0', 0, -80, {
            ports: [lan('192.168.1.254'), lan('203.0.113.1')],
            aclDefault: 'deny',
            acl: [{ action: 'permit', proto: 'any', port: -1, src: '192.168.1.0', srcMask: MASK, dst: '0.0.0.0', dstMask: '0.0.0.0' }],
          }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'sv0', 0)],
      }),
      tasks: [
        ['กฎสุดท้ายยังเป็น “ห้าม”', (c) => Boolean(c.find('r0') && c.find('r0').aclDefault === 'deny')],
        ['Staff Ping ไป OutServer ได้', (c) => c.reach('pc0', 'sv0')],
        ['OutServer เริ่ม Ping เข้ามาหา Staff ไม่ได้', (c) => c.blocked([['sv0', 'pc0']])],
      ],
    },
    {
      id: 'port-forward',
      title: 'เปิดเว็บในบ้านให้คนนอกเข้า',
      goal: 'HomeWeb เปิดเว็บที่พอร์ต 80 อยู่ในบ้าน ทำให้ Visitor เปิด http://203.0.113.2:8080 แล้วเห็นเว็บนี้',
      hints: ['คนนอกรู้จักแค่ IP ภายนอกของ HomeRouter ไม่รู้จัก 192.168.1.10', 'ที่ HomeRouter แท็บ NAT เพิ่ม Port Forwarding: พอร์ตภายนอก 8080 ไปที่ 192.168.1.10 พอร์ต 80', 'ทดสอบเองได้ที่ Command Prompt ของ Visitor: curl http://203.0.113.2:8080'],
      lab: () => ({
        devices: [
          server('sv0', 'HomeWeb', -270, 90, '192.168.1.10', '192.168.1.254', { services: { web: { on: true, port: 80, title: 'เว็บของบ้านเรา' } } }),
          box('router', 'r0', 'HomeRouter', 0, -70, { ports: [lan('192.168.1.254', { nat: 'inside' }), lan('203.0.113.2', { nat: 'outside' })] }),
          pc('pc0', 'Visitor', 270, 90, '203.0.113.50'),
        ],
        links: [wire('sv0', 0, 'r0', 0), wire('r0', 1, 'pc0', 0)],
      }),
      tasks: [
        ['Visitor ไม่ได้ตั้งเส้นทางเข้าบ้านเอง', (c) => Boolean(c.find('pc0') && !c.find('pc0').gateway)],
        ['Visitor เปิด http://203.0.113.2:8080 ได้', async (c) => {
          const from = c.find('pc0');
          return Boolean(from && (await c.sim.httpGet(from, '203.0.113.2', 8080)).ok);
        }],
      ],
    },
    {
      id: 'tcp-refused-or-silent',
      title: 'พอร์ตปิด หรือไม่มีคำตอบ',
      goal: 'PC0 เปิดเว็บพอร์ต 80 ของ WebA และ WebB ไม่ได้ทั้งคู่ แต่เสียคนละแบบ ใช้ curl ดูอาการแล้วแก้ให้ตรงจุด',
      hints: [
        'ที่ PC0 พิมพ์ curl http://192.168.2.10 และ curl http://192.168.2.11 แล้วเทียบข้อความ',
        '“ปฏิเสธการเชื่อมต่อ” คือได้ RST กลับมา แปลว่าไปถึงเครื่องแล้วแต่ไม่มีบริการที่พอร์ตนั้น ให้ดูพอร์ตของบริการเว็บที่ WebA',
        '“หมดเวลา” คือ SYN หายไปกลางทาง ให้ดู ACL ของ Router0 ว่ากฎข้อไหนทิ้ง HTTP',
      ],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -340, 60, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Router0', -110, -60, {
            ports: [lan('192.168.1.254'), lan('192.168.2.254')],
            aclSilent: true,
            acl: ['icmp', 'http'].map((proto) => ({ action: 'deny', proto, port: -1, src: '0.0.0.0', srcMask: '0.0.0.0', dst: '192.168.2.11', dstMask: '255.255.255.255' })),
          }),
          box('switch', 'sw0', 'Switch0', 120, -60),
          server('sv0', 'WebA', 320, -160, '192.168.2.10', '192.168.2.254', { services: { web: { on: true, port: 8080, title: 'เว็บของ WebA' } } }),
          server('sv1', 'WebB', 320, 90, '192.168.2.11', '192.168.2.254', { services: { web: { on: true, port: 80, title: 'เว็บของ WebB' } } }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'sw0', 7), wire('sw0', 0, 'sv0', 0), wire('sw0', 1, 'sv1', 0)],
      }),
      tasks: [
        ['PC0 เปิดเว็บ WebA ที่พอร์ต 80 ได้', (c) => c.opens('pc0', 'sv0', 80)],
        ['PC0 เปิดเว็บ WebB ที่พอร์ต 80 ได้', (c) => c.opens('pc0', 'sv1', 80)],
        ['PC0 ยัง Ping ไป WebB ไม่ได้ตามเดิม', (c) => c.blocked([['pc0', 'sv1']])],
      ],
    },
    {
      id: 'rip',
      title: 'ให้ Router แลกเส้นทางด้วย RIP',
      goal: 'มี Router 3 ตัวต่อกันเป็นแถว ทำให้ PC0 กับ PC1 คุยกันได้ โดยไม่เขียน Static Route เลย',
      hints: ['ดับเบิลคลิก Router ไปที่แท็บ “ตาราง Routing” แล้วเลือก RIP', 'ต้องเปิดให้ครบทุกตัว ตัวที่ไม่เปิดจะไม่ฟังและไม่ส่งต่อ', 'ดูที่ตาราง: เส้นทางที่มาจาก RIP จะบอกจำนวน Router ที่ต้องผ่าน'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -430, 110, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Router0', -250, -60, { ports: [lan('192.168.1.254'), lan('10.0.1.1')] }),
          box('router', 'r1', 'Router1', 0, -60, { ports: [lan('10.0.1.2'), lan('10.0.2.1')] }),
          box('router', 'r2', 'Router2', 250, -60, { ports: [lan('10.0.2.2'), lan('192.168.3.254')] }),
          pc('pc1', 'PC1', 430, 110, '192.168.3.1', '192.168.3.254'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'r2', 0), wire('r2', 1, 'pc1', 0)],
      }),
      tasks: [
        ['ไม่มี Static Route', (c) => c.all('router').length >= 3 && c.all('router').every((d) => d.routes.length === 0)],
        ['Router ทุกตัวใช้ RIP', (c) => c.all('router').length >= 3 && c.all('router').every((d) => d.routing === 'rip')],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'ospf-cost',
      title: 'เลือกทางด้วย Cost ของ OSPF',
      goal: 'สายตรงระหว่าง Router0 กับ Router1 ช้ามาก ให้ข้อมูลอ้อมผ่าน Router2 ทั้งขาไปและขากลับ แต่ถ้า Router2 ล่มต้องกลับมาใช้สายตรงได้เอง',
      hints: ['OSPF รวม Cost ของทุกพอร์ตขาออกตลอดทาง แล้วเลือกทางที่รวมน้อยที่สุด', 'ตอนนี้ทุกพอร์ต Cost 10 ทางตรงจึงถูกกว่า เพิ่ม Cost ของสายตรงในแท็บ “ตั้งค่า” ของ Router', 'ขาไปดู Cost ที่ Router0 lan2 ขากลับดูที่ Router1 lan2 จึงต้องแก้ทั้งสองฝั่ง และอย่าถอดสายตรงออก'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -400, 110, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Router0', -200, 40, { routing: 'ospf', ports: [lan('192.168.1.254'), lan('10.0.1.1'), lan('10.0.2.1')] }),
          box('router', 'r1', 'Router1', 200, 40, { routing: 'ospf', ports: [lan('192.168.3.254'), lan('10.0.1.2'), lan('10.0.3.1')] }),
          box('router', 'r2', 'Router2', 0, -170, { routing: 'ospf', ports: [lan('10.0.2.2'), lan('10.0.3.2')] }),
          pc('pc1', 'PC1', 400, 110, '192.168.3.1', '192.168.3.254'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 1), wire('r0', 2, 'r2', 0), wire('r2', 1, 'r1', 2), wire('r1', 0, 'pc1', 0)],
      }),
      tasks: [
        ['Router ทุกตัวใช้ OSPF และไม่มี Static Route', (c) => c.all('router').length >= 3 && c.all('router').every((d) => d.routing === 'ospf' && d.routes.length === 0)],
        ['ทั้งขาไปและขากลับผ่าน Router2', (c) => {
          const ips = c.find('r2') ? c.net.ipsOf(c.find('r2')) : [];
          const passes = (router, target) => {
            const hop = c.find(router) && c.find(target) && c.find(target).ip && c.net.routeTo(c.find(router), c.find(target).ip);
            return Boolean(hop && ips.includes(hop.nextHop));
          };
          return passes('r0', 'pc1') && passes('r1', 'pc0');
        }],
        ['ถ้า Router2 ล่ม PC0 ยัง Ping ไป PC1 ได้', async (c) => {
          if (!c.find('r2')) return false;
          c.net.removeDevice(c.find('r2').id);
          return c.reach('pc0', 'pc1');
        }],
      ],
    },
    {
      id: 'https-cert',
      title: 'เปิดเว็บแบบ HTTPS',
      goal: 'ทำให้ PC0 เปิด https://shop.lab ได้ โดยใบรับรองต้องตรงกับชื่อเว็บ',
      hints: ['ลอง curl http://shop.lab ก่อน จะเห็นว่าใช้ได้ แต่ข้อมูลไม่ได้เข้ารหัส', 'ที่ Server0 แท็บ “เว็บ” เปิด HTTPS แล้วลอง curl https://shop.lab อีกครั้ง', 'ถ้าขึ้นว่าใบรับรองเป็นของชื่ออื่น ให้แก้ “ชื่อในใบรับรอง” เป็น shop.lab'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -260, 70, '192.168.1.1', '', { dns: '192.168.1.10' }), box('switch', 'sw0', 'Switch0', 0, -60),
          server('sv0', 'Server0', 260, 70, '192.168.1.10', '', {
            services: { dns: { on: true, records: [{ name: 'shop.lab', ip: '192.168.1.10' }] }, web: { on: true, port: 80, https: false, cert: 'old-shop.lab', title: 'ร้านค้าตัวอย่าง' } },
          }),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1)],
      }),
      tasks: [
        ['Server0 เปิด HTTPS แล้ว', (c) => Boolean(c.find('sv0') && c.find('sv0').services.web.on && c.find('sv0').services.web.https)],
        ['PC0 เปิด https://shop.lab ได้', (c) => c.opensHttps('pc0', 'shop.lab')],
      ],
    },
    {
      id: 'ipv6-slaac',
      title: 'IPv6 ตั้งที่อยู่เองได้',
      goal: 'Router0 แจก Prefix 2001:db8:1::/64 อยู่แล้ว ทำให้ PC0 และ PC1 รับที่อยู่อัตโนมัติ แล้ว Ping หากันด้วย IPv6',
      hints: ['ดับเบิลคลิก PC ไปที่แท็บ IPv6 แล้วเลือก “รับอัตโนมัติจาก Router (SLAAC)”', 'ที่อยู่ที่ได้มาจาก Prefix ของ Router ต่อกับเลขที่สร้างจาก MAC จึงไม่ซ้ำกันโดยไม่ต้องมี DHCP Server'],
      lab: () => ({
        devices: [
          box('router', 'r0', 'Router0', 0, -210, { ports: [{ ip6: '2001:db8:1::1', prefix6: 64 }] }), box('switch', 'sw0', 'Switch0', 0, -40),
          pc('pc0', 'PC0', -190, 130), pc('pc1', 'PC1', 190, 130),
        ],
        links: [wire('r0', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1)],
      }),
      tasks: [
        ['PC ทั้งสองได้ที่อยู่อัตโนมัติ', (c) => ['pc0', 'pc1'].every((id) => c.find(id) && c.find(id).v6.mode === 'auto' && c.find(id).v6now.addr)],
        ['PC0 Ping ไป PC1 ด้วย IPv6 ได้', (c) => c.reach6('pc0', 'pc1')],
      ],
    },
    {
      id: 'ipv6-route',
      title: 'IPv6 ข้าม Router',
      goal: 'PC ทั้งสองมีที่อยู่ IPv6 แล้วแต่คุยข้ามวงไม่ได้ เพิ่มเส้นทาง IPv6 ให้ Router ทั้งสองตัว',
      hints: ['Router รู้จักแค่วงที่ต่อตรง ดูได้ที่แท็บ IPv6 ของ Router', 'ที่ Router0 เพิ่มวง 2001:db8:3::/64 ไปทาง 2001:db8:12::2', 'ขากลับต้องมีด้วย: ที่ Router1 เพิ่มวง 2001:db8:1::/64 ไปทาง 2001:db8:12::1'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -430, 110, '', '', { v6: { mode: 'auto' } }),
          box('router', 'r0', 'Router0', -170, -60, { ports: [{ ip6: '2001:db8:1::1', prefix6: 64 }, { ip6: '2001:db8:12::1', prefix6: 64 }] }),
          box('router', 'r1', 'Router1', 170, -60, { ports: [{ ip6: '2001:db8:12::2', prefix6: 64 }, { ip6: '2001:db8:3::1', prefix6: 64 }] }),
          pc('pc1', 'PC1', 430, 110, '', '', { v6: { mode: 'auto' } }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'pc1', 0)],
      }),
      tasks: [
        ['PC ทั้งสองยังรับที่อยู่อัตโนมัติ', (c) => ['pc0', 'pc1'].every((id) => c.find(id) && c.find(id).v6.mode === 'auto' && c.find(id).v6now.addr)],
        ['PC0 Ping ไป PC1 ด้วย IPv6 ได้', (c) => c.reach6('pc0', 'pc1')],
      ],
    },
    {
      id: 'port-security',
      title: 'เปิดพอร์ตและ Port Security',
      goal: 'พอร์ตของ PC1 ถูกปิดไว้ ให้เปิดใช้ แล้วตั้งพอร์ต p3 ของ Switch0 ให้รับเฉพาะ PC2 เครื่องอื่นที่มาต่อ Hub0 ต้องใช้ไม่ได้',
      hints: [
        'ดับเบิลคลิก Switch0 ดูว่าพอร์ตไหนไม่ได้ติ๊ก “เปิด” ไฟบนสายของพอร์ตนั้นเป็นสีแดง',
        'แท็บความปลอดภัย เลือก Port Security เปิดที่ p3 จำนวนสูงสุด 1 แล้วใส่ MAC ของ PC2 (ดูด้วย ipconfig /all ที่ PC2) หรือติ๊ก “จำถาวร” แล้ว Ping จาก PC2 เป็นเครื่องแรก',
      ],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', -40, -120, { ports: [{}, { off: true }] }),
          box('hub', 'hub0', 'Hub0', 190, 0),
          pc('pc0', 'PC0', -260, 60, '192.168.1.1'), pc('pc1', 'PC1', -90, 140, '192.168.1.2'),
          pc('pc2', 'PC2', 100, 160, '192.168.1.3'), pc('visitor', 'Visitor', 290, 160, '192.168.1.99'),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('hub0', 7, 'sw0', 2), wire('pc2', 0, 'hub0', 0), wire('visitor', 0, 'hub0', 1)],
      }),
      tasks: [
        ['PC1 Ping ไป PC0 ได้', (c) => c.reach('pc1', 'pc0')],
        ['PC2 Ping ไป PC0 ได้', (c) => c.reach('pc2', 'pc0')],
        ['Visitor Ping ไป PC0 ไม่ได้', (c) => c.blocked([['visitor', 'pc0']])],
        ['พอร์ต p3 เปิด Port Security โดย PC2 และ Visitor ยังต่อผ่าน Hub0', (c) => Boolean(
          c.find('sw0') && c.find('sw0').ports[2].secure.on && c.net.isUp(c.find('sw0').ports[2]) &&
          ['pc2', 'visitor'].every((id) => c.find(id) && c.net.peer(id, 0) && c.net.peer(id, 0).dev.id === 'hub0')
        )],
      ],
    },
    {
      id: 'trunk-vlans',
      title: 'VLAN ที่ผ่าน Trunk',
      goal: 'ให้ Trunk ระหว่าง Switch ส่งเฉพาะ VLAN 10 และ 20 ทั้งสองฝั่ง โดย Guest (VLAN 30) ข้ามไปหากันไม่ได้ และใช้ Native VLAN 99 ให้ตรงกัน',
      hints: ['ดับเบิลคลิก Switch แล้วดูพอร์ต p8 ช่อง “VLAN ที่ผ่าน” และ “Native” ตอนนี้ฝั่ง Switch0 ไม่ยอมให้ VLAN 20 ผ่าน', 'ตั้ง p8 ของทั้งสองตัวเหมือนกัน: VLAN ที่ผ่าน 10,20 และ Native 99'],
      lab: () => {
        const ports = (trunk) => [{ vlan: 10 }, { vlan: 20 }, { vlan: 30 }, {}, {}, {}, {}, { mode: 'trunk', ...trunk }];
        return {
          devices: [
            box('switch', 'sw0', 'Switch0', -200, -100, { ports: ports({ allowed: '10,30' }) }), box('switch', 'sw1', 'Switch1', 200, -100, { ports: ports({}) }),
            pc('s1', 'Sales1', -330, 80, '192.168.10.1'), pc('h1', 'HR1', -200, 140, '192.168.20.1'), pc('g1', 'Guest1', -70, 80, '192.168.30.1'),
            pc('s2', 'Sales2', 70, 80, '192.168.10.2'), pc('h2', 'HR2', 200, 140, '192.168.20.2'), pc('g2', 'Guest2', 330, 80, '192.168.30.2'),
          ],
          links: [wire('sw0', 7, 'sw1', 7), ...['s', 'h', 'g'].flatMap((id, i) => [wire(id + 1, 0, 'sw0', i), wire(id + 2, 0, 'sw1', i)])],
        };
      },
      tasks: [
        ['Sales1 Ping ไป Sales2 และ HR1 Ping ไป HR2 ได้', (c) => c.reachAll([['s1', 's2'], ['h1', 'h2']])],
        ['Guest1 Ping ไป Guest2 ไม่ได้', (c) => c.blocked([['g1', 'g2']])],
        ['Trunk ทั้งสองฝั่งให้ผ่านเฉพาะ VLAN 10 และ 20', (c) => ['sw0', 'sw1'].every((id) => c.find(id) && c.find(id).ports[7].mode === 'trunk' && c.find(id).ports[7].allowed === '10,20')],
        ['Native VLAN เป็น 99 ทั้งสองฝั่ง', (c) => ['sw0', 'sw1'].every((id) => c.find(id) && c.find(id).ports[7].native === 99)],
      ],
    },
    {
      id: 'etherchannel',
      title: 'EtherChannel',
      goal: 'Switch ต่อกัน 2 สายแต่ STP ปิดไว้หนึ่งสาย รวมทั้งสองสายเป็น EtherChannel ด้วย LACP ให้ใช้งานได้ทั้งคู่',
      hints: ['ดับเบิลคลิก Switch แล้วเปิดแท็บเพิ่มเติม เลือก EtherChannel ใส่ p7 และ p8 ไว้กลุ่มเดียวกัน', 'ต้องตั้งทั้ง Switch0 และ Switch1 โดยมีอย่างน้อยหนึ่งฝั่งเป็น LACP Active'],
      lab: () => ({
        devices: [box('switch', 'sw0', 'Switch0', -180, -80), box('switch', 'sw1', 'Switch1', 180, -80), pc('pc0', 'PC0', -180, 110, '192.168.1.1'), pc('pc1', 'PC1', 180, 110, '192.168.1.2')],
        links: [wire('sw0', 6, 'sw1', 6), wire('sw0', 7, 'sw1', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw1', 0)],
      }),
      tasks: [
        ['รวมสายระหว่าง Switch ได้อย่างน้อย 2 สาย', (c) => ['sw0', 'sw1'].every((id) => c.find(id) && c.find(id).ports.filter((p) => p.bundle && p.bundle.ports.length >= 2).length >= 2)],
        ['ใช้ LACP ไม่ใช่โหมด On', (c) => ['sw0', 'sw1'].every((id) => c.find(id) && c.find(id).ports.some((p) => p.bundle) && c.find(id).ports.every((p) => !p.bundle || p.lacp !== 'on'))],
        ['ไม่มีพอร์ตที่ STP ปิดไว้ และ STP ยังเปิดอยู่', (c) => c.all('switch').length >= 2 && c.all('switch').every((d) => d.stp && d.ports.every((p) => p.stp !== 'blocked'))],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'layer3-switch',
      title: 'Switch Layer 3',
      goal: 'ให้ Sales (VLAN 10) และ HR (VLAN 20) คุยข้ามกันได้ด้วย Switch0 ตัวเดียว โดยไม่ใช้ Router',
      hints: ['ดับเบิลคลิก Switch0 เปิดแท็บเพิ่มเติม เลือก Layer 3 แล้วเปิดใช้งาน', 'ตั้ง IP ให้ vlan10 เป็น 192.168.10.254 และ vlan20 เป็น 192.168.20.254 ตาม Default Gateway ที่ PC ตั้งไว้'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', 0, -100, { ports: [{ vlan: 10 }, { vlan: 10 }, { vlan: 20 }, { vlan: 20 }] }),
          pc('s1', 'Sales1', -300, 80, '192.168.10.1', '192.168.10.254'), pc('s2', 'Sales2', -110, 130, '192.168.10.2', '192.168.10.254'),
          pc('h1', 'HR1', 110, 130, '192.168.20.1', '192.168.20.254'), pc('h2', 'HR2', 300, 80, '192.168.20.2', '192.168.20.254'),
        ],
        links: [wire('s1', 0, 'sw0', 0), wire('s2', 0, 'sw0', 1), wire('h1', 0, 'sw0', 2), wire('h2', 0, 'sw0', 3)],
      }),
      tasks: [
        ['Sales1 Ping ไป HR1 และ Sales2 Ping ไป HR2 ได้', (c) => c.reachAll([['s1', 'h1'], ['s2', 'h2']])],
        ['ไม่มี Router ในแล็บ', (c) => c.all('router').length === 0],
        ['Sales ยังอยู่ VLAN 10 และ HR ยังอยู่ VLAN 20', (c) => Boolean(c.find('sw0')) && c.keepsIp({ s1: '192.168.10.1', s2: '192.168.10.2', h1: '192.168.20.1', h2: '192.168.20.2' }) &&
          [['s1', 10], ['s2', 10], ['h1', 20], ['h2', 20]].every(([id, vlan]) => {
            const peer = c.net.peer(id, 0);
            return peer && peer.dev.type === 'switch' && peer.dev.ports[peer.port].mode === 'access' && peer.dev.ports[peer.port].vlan === vlan;
          })],
      ],
    },
    {
      id: 'cli-modes',
      title: 'ตั้งค่าด้วยคำสั่ง',
      goal: 'Router0 เพิ่งแกะกล่อง ใช้แท็บ “คำสั่ง” เปลี่ยนชื่อเป็น Edge แล้วตั้ง IP และเปิดพอร์ต lan1 กับ lan2 ให้ PC0 คุยกับ PC1 ได้',
      hints: ['พิมพ์ enable แล้ว configure terminal จึงจะตั้งค่าได้ กด ? เพื่อดูคำสั่งที่ใช้ได้ในโหมดนั้น และกด Tab เพื่อเติมคำ', 'hostname Edge จากนั้น interface lan1, ip address 192.168.1.254 255.255.255.0, no shutdown แล้วทำแบบเดียวกันที่ lan2 ด้วย 192.168.2.254'],
      lab: () => ({
        devices: [box('router', 'r0', 'Router0', 0, -70, { ports: [{ off: true }, { off: true }] }), pc('pc0', 'PC0', -210, 90, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 210, 90, '192.168.2.1', '192.168.2.254')],
        links: [wire('pc0', 0, 'r0', 0), wire('pc1', 0, 'r0', 1)],
      }),
      tasks: [
        ['Router ชื่อ Edge', (c) => c.all('router').some((d) => d.name.toLowerCase() === 'edge')],
        ['lan1 และ lan2 เปิดอยู่และมี IP', (c) => c.all('router').some((d) => [0, 1].every((i) => d.ports[i].ip && !d.ports[i].off))],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'save-config',
      title: 'บันทึก Config ก่อนรีบูต',
      goal: 'Router0 ใช้งานได้แต่ยังไม่เคยบันทึก ถ้าไฟดับค่าจะหายหมด ใส่คำอธิบาย WAN ให้พอร์ต lan2 แล้วทำให้ทุกอย่างยังใช้ได้หลังรีบูต',
      hints: ['ค่าที่ใช้อยู่เรียกว่า running-config ส่วนค่าที่ใช้ตอนเปิดเครื่องเรียกว่า startup-config ดูทั้งสองชุดได้ในแท็บ Config', 'ที่ interface lan2 พิมพ์ description WAN แล้ว end ตามด้วย copy running-config startup-config ลองพิมพ์ reload เพื่อดูผล'],
      lab: () => ({
        devices: [box('router', 'r0', 'Router0', 0, -70, { ports: [lan('192.168.1.254'), lan('192.168.2.254')] }), pc('pc0', 'PC0', -210, 90, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 210, 90, '192.168.2.1', '192.168.2.254')],
        links: [wire('pc0', 0, 'r0', 0), wire('pc1', 0, 'r0', 1)],
      }),
      tasks: [
        ['lan2 มีคำอธิบาย WAN', (c) => Boolean(c.find('r0')) && c.find('r0').ports[1].desc.toLowerCase() === 'wan'],
        ['startup-config ตรงกับ running-config', (c) => c.saved('r0')],
        ['รีบูต Router0 แล้ว PC0 ยัง Ping ไป PC1 ได้', async (c) => Boolean(c.find('r0')) && (await c.reboot()) && c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'config-template',
      title: 'วาง Config ทั้งชุด',
      goal: 'Switch0 และ Router0 ยังเป็นค่าโรงงาน ใช้แม่แบบ “แยก VLAN” ในแท็บคำสั่ง เลือก Config ให้ Sales อยู่ VLAN 10 และ HR อยู่ VLAN 20 โดยคุยข้ามกันได้ แล้วบันทึกทั้งสองเครื่อง',
      hints: ['เปิดแท็บคำสั่งของ Switch0 เลือก Config กด “วาง Config” เลือกแม่แบบ “แยก VLAN: พอร์ตผู้ใช้และ Trunk” แล้วกด “ตรวจก่อนใช้”', 'ที่ Router0 ใช้แม่แบบ Router-on-a-stick แล้วกด “บันทึกเป็น startup-config” ทั้งสองเครื่อง'],
      lab: () => ({
        devices: [
          box('router', 'r0', 'Router0', 0, -190), box('switch', 'sw0', 'Switch0', 0, -40),
          pc('s1', 'Sales1', -190, 120, '192.168.10.1', '192.168.10.254'), pc('h1', 'HR1', 190, 120, '192.168.20.1', '192.168.20.254'),
        ],
        links: [wire('r0', 0, 'sw0', 7), wire('s1', 0, 'sw0', 0), wire('h1', 0, 'sw0', 3)],
      }),
      tasks: [
        ['Sales1 อยู่ VLAN 10 และ HR1 อยู่ VLAN 20', (c) => [['s1', 10], ['h1', 20]].every(([id, vlan]) => {
          const peer = c.net.peer(id, 0);
          return peer && peer.dev.type === 'switch' && peer.dev.ports[peer.port].mode === 'access' && peer.dev.ports[peer.port].vlan === vlan;
        })],
        ['Sales1 Ping ไป HR1 ได้', (c) => c.reach('s1', 'h1')],
        ['รีบูต Switch0 และ Router0 แล้วยัง Ping ได้', async (c) => (await c.reboot()) && c.reach('s1', 'h1')],
      ],
    },
    {
      id: 'floating-static',
      title: 'เส้นทางสำรองด้วย Distance',
      goal: 'สองสาขามีสายหลัก (10.0.1.0) และสายสำรอง (10.0.2.0) เพิ่มเส้นทางสำรองให้ Router ทั้งสองตัว โดยปกติต้องใช้สายหลัก และเมื่อสายหลักขาดต้องเปลี่ยนไปใช้สายสำรองเอง',
      hints: ['ในแท็บตาราง Routing เพิ่มเส้นทางไปวงเดิมผ่านสายสำรอง แต่ใส่ Distance ให้มากกว่า 1 เช่น 200 ทางที่ Distance น้อยกว่าจะถูกใช้ก่อน', 'ที่ BranchA: ip route 192.168.2.0 255.255.255.0 10.0.2.2 200 และที่ BranchB: ip route 192.168.1.0 255.255.255.0 10.0.2.1 200'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -420, 100, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'BranchA', -180, -40, { ports: [lan('192.168.1.254'), lan('10.0.1.1'), lan('10.0.2.1')], routes: [{ dest: '192.168.2.0', mask: MASK, via: '10.0.1.2' }] }),
          box('router', 'r1', 'BranchB', 180, -40, { ports: [lan('192.168.2.254'), lan('10.0.1.2'), lan('10.0.2.2')], routes: [{ dest: '192.168.1.0', mask: MASK, via: '10.0.1.1' }] }),
          box('switch', 'sw0', 'BackupLine', 0, 130),
          pc('pc1', 'PC1', 420, 100, '192.168.2.1', '192.168.2.254'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 1), wire('r0', 2, 'sw0', 0), wire('r1', 2, 'sw0', 1), wire('r1', 0, 'pc1', 0)],
      }),
      tasks: [
        ['ไม่ได้เปิด RIP, OSPF หรือ BGP', (c) => ['r0', 'r1'].every((id) => c.find(id) && !c.find(id).routing && !c.find(id).bgp.as)],
        ['ปกติใช้สายหลักทั้งขาไปและขากลับ', async (c) => c.nextHop('r0', 'pc1') === '10.0.1.2' && c.nextHop('r1', 'pc0') === '10.0.1.1' && c.reach('pc0', 'pc1')],
        ['ปิดสายหลักแล้ว PC0 ยัง Ping ไป PC1 ได้', async (c) => {
          for (const id of ['r0', 'r1']) c.portOff(id, '10.0.1.');
          return c.reach('pc0', 'pc1');
        }],
      ],
    },
    {
      id: 'ospf-area',
      title: 'OSPF หลาย Area และ Passive',
      goal: 'ให้ทั้งวงของ BranchA และสายระหว่าง BranchA กับ Core อยู่ Area 1 ส่วนสายระหว่าง Core กับ HeadOffice อยู่ Area 0 แล้วตั้งพอร์ตที่มีแต่เครื่องผู้ใช้เป็น Passive โดย PC0 ต้อง Ping ไป PC1 ได้',
      hints: ['สองฝั่งของสายเดียวกันต้องอยู่ Area เดียวกัน ไม่อย่างนั้นจะไม่เป็นเพื่อนบ้าน ดูและแก้ Area ได้ในแท็บตาราง Routing', 'Area 1 คือ lan1 และ lan2 ของ BranchA กับ lan1 ของ Core ส่วน Passive คือ lan1 ของ BranchA และ lan2 ของ HeadOffice'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -430, 120, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'BranchA', -260, -40, { routing: 'ospf', ports: [lan('192.168.1.254'), lan('10.1.0.1', { area: 1 })] }),
          box('router', 'r1', 'Core', 0, -40, { routing: 'ospf', ports: [lan('10.1.0.2'), lan('10.0.0.1')] }),
          box('router', 'r2', 'HeadOffice', 260, -40, { routing: 'ospf', ports: [lan('10.0.0.2'), lan('192.168.2.254')] }),
          pc('pc1', 'PC1', 430, 120, '192.168.2.1', '192.168.2.254'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'r2', 0), wire('r2', 1, 'pc1', 0)],
      }),
      tasks: [
        ['ใช้ OSPF ทุกตัวและไม่มี Static Route', (c) => ['r0', 'r1', 'r2'].every((id) => c.find(id) && c.find(id).routing === 'ospf' && !c.find(id).routes.length)],
        ['BranchA อยู่ Area 1 ทั้งตัว และ Core ต่อ Area 1 เข้ากับ Area 0', (c) => {
          const area = (id, ip) => (c.iface(id, ip) || {}).area;
          return area('r0', '192.168.1.254') === 1 && area('r0', '10.1.0.1') === 1 && area('r1', '10.1.0.2') === 1 && area('r1', '10.0.0.1') === 0 && area('r2', '10.0.0.2') === 0;
        }],
        ['พอร์ตของเครื่องผู้ใช้เป็น Passive', (c) => [['r0', '192.168.1.254'], ['r2', '192.168.2.254']].every(([id, ip]) => (c.iface(id, ip) || {}).passive)],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'bgp',
      title: 'เชื่อมสององค์กรด้วย BGP',
      goal: 'Company (AS 65001) ต่อกับ Partner (AS 65002) ผ่านวง 203.0.113.0 เปิด BGP ทั้งสองฝั่ง แล้วประกาศวงของตัวเองให้อีกฝั่งรู้ จน PC0 Ping ไป PC1 ได้',
      hints: ['ในแท็บ BGP ใส่เลข AS ของ Router นั้น แล้วเพิ่มเพื่อนบ้านเป็น IP และ AS ของอีกฝั่ง ต้องเพิ่มทั้งสองฝั่งจึงจะเชื่อมต่อกัน', 'Company ประกาศ 192.168.1.0/24 ส่วน Partner ประกาศ 192.168.2.0/24 ใช้คำสั่งก็ได้: router bgp 65001, neighbor 203.0.113.2 remote-as 65002, network 192.168.1.0 mask 255.255.255.0'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -400, 100, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Company', -160, -40, { ports: [lan('192.168.1.254'), lan('203.0.113.1')] }),
          box('router', 'r1', 'Partner', 160, -40, { ports: [lan('192.168.2.254'), lan('203.0.113.2')] }),
          pc('pc1', 'PC1', 400, 100, '192.168.2.1', '192.168.2.254'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 1), wire('r1', 0, 'pc1', 0)],
      }),
      tasks: [
        ['Company เป็น AS 65001 และ Partner เป็น AS 65002', (c) => [['r0', 65001], ['r1', 65002]].every(([id, as]) => c.find(id) && c.find(id).bgp.as === as)],
        ['ทั้งสองฝั่งเชื่อมต่อกันแล้ว', (c) => ['r0', 'r1'].every((id) => c.find(id) && c.find(id).bgpPeers.some((x) => x.up))],
        ['ไม่ได้ใช้ Static Route, RIP หรือ OSPF', (c) => ['r0', 'r1'].every((id) => c.find(id) && !c.find(id).routes.length && !c.find(id).routing)],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'standby',
      title: 'Gateway สำรอง',
      goal: 'ให้ GatewayA และ GatewayB ใช้ IP ร่วม 192.168.1.254 เป็น Default Gateway ของ PC0 โดย GatewayA เป็นตัวหลัก และถ้า GatewayA ล่ม PC0 ต้องยังไปถึง Server0 ได้',
      hints: ['แท็บ Gateway สำรอง ของทั้งสองตัว ใส่กลุ่มเดียวกันและ IP ร่วม 192.168.1.254 ที่ lan1 แล้วให้ GatewayA มี Priority มากกว่า 100', 'GatewayA ต้องเปิด “แย่งกลับ” (Preempt) ด้วย ถ้า GatewayB ได้เป็นตัวหลักไปก่อน แล้วเปลี่ยน Default Gateway ของ PC0 เป็น 192.168.1.254'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', 0, 240, '192.168.1.1', '192.168.1.252'), box('switch', 'sw0', 'Switch0', 0, 110),
          box('router', 'r0', 'GatewayA', -190, -20, { routing: 'ospf', ports: [lan('192.168.1.252'), lan('10.0.0.1')] }),
          box('router', 'r1', 'GatewayB', 190, -20, { routing: 'ospf', ports: [lan('192.168.1.253'), lan('10.0.0.2')] }),
          box('switch', 'sw1', 'Switch1', 0, -130),
          box('router', 'r2', 'Core', 0, -250, { routing: 'ospf', ports: [lan('10.0.0.3'), lan('172.16.1.254')] }),
          server('sv0', 'Server0', 260, -250, '172.16.1.10', '172.16.1.254'),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('r0', 0, 'sw0', 6), wire('r1', 0, 'sw0', 7), wire('r0', 1, 'sw1', 0), wire('r1', 1, 'sw1', 1), wire('r2', 0, 'sw1', 7), wire('r2', 1, 'sv0', 0)],
      }),
      tasks: [
        ['PC0 ใช้ 192.168.1.254 เป็น Default Gateway', (c) => Boolean(c.find('pc0') && c.find('pc0').gateway === '192.168.1.254')],
        ['GatewayA เป็นตัวหลัก และ GatewayB เป็นตัวสำรอง', (c) => c.standbyRole('r0', '192.168.1.254') === 'active' && c.standbyRole('r1', '192.168.1.254') === 'standby'],
        ['PC0 Ping ไป Server0 ได้', (c) => c.reach('pc0', 'sv0')],
        ['ถ้า GatewayA ล่ม PC0 ยัง Ping ไป Server0 ได้', async (c) => {
          if (!c.find('r0') || !c.find('r1')) return false;
          c.net.removeDevice(c.find('r0').id);
          return c.reach('pc0', 'sv0');
        }],
      ],
    },
    {
      id: 'dhcp-reserve',
      title: 'จอง IP และกันช่วงที่ไม่แจก',
      goal: 'Printer ต้องได้ 192.168.1.50 เสมอ และห้ามแจก 192.168.1.100 ถึง 192.168.1.109 เพราะเก็บไว้ให้กล้องวงจรปิด ส่วน PC0 รับ IP อัตโนมัติตามปกติ',
      hints: ['แท็บ DHCP ของ Server0 มีหัวข้อ “IP ที่ไม่แจก” และ “จอง IP ตาม MAC”', 'เครื่องที่ได้ IP ไปก่อนแล้วจะยังใช้ค่าเดิม ให้พิมพ์ ipconfig /renew ที่ Printer และ PC0'],
      lab: () => ({
        devices: [
          server('sv0', 'Server0', 0, -210, '192.168.1.10', '', { services: { dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: MASK, gateway: '', dns: '' }] } } }),
          box('switch', 'sw0', 'Switch0', 0, -50), pc('pc0', 'PC0', -170, 120, '', '', { dhcp: true }), pc('pc1', 'Printer', 170, 120, '', '', { dhcp: true }),
        ],
        links: [wire('sv0', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1)],
      }),
      tasks: [
        ['Server0 กันช่วง 192.168.1.100 ถึง 192.168.1.109 ไว้', (c) => {
          const service = c.find('sv0') && c.find('sv0').services.dhcp;
          return Boolean(service && service.on) && Array.from({ length: 10 }, (_, i) => `192.168.1.${100 + i}`).every((ip) => service.excluded.some((x) => NL.inRange(ip, x)));
        }],
        ['Printer ได้ 192.168.1.50 จาก DHCP', (c) => c.leased('pc1') && c.find('pc1').ip === '192.168.1.50'],
        ['PC0 ได้ IP ที่ไม่อยู่ในช่วงที่กันไว้', (c) => c.leased('pc0') && !NL.inRange(c.find('pc0').ip, { start: '192.168.1.100', end: '192.168.1.109' })],
        ['PC0 Ping ไป Printer ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'nat-static',
      title: 'NAT แบบ Static และ Pool',
      goal: 'บริษัทเช่า IP ภายนอกไว้หลายตัว ให้คนนอกเปิดเว็บของ CompanyWeb ที่ 203.0.113.10 และให้ PC0 กับ PC1 ออกเน็ตด้วย IP จาก Pool 203.0.113.20 ถึง 203.0.113.30',
      hints: ['แท็บ NAT ของ EdgeRouter จับคู่ 192.168.1.10 กับ 203.0.113.10 ในหัวข้อ NAT แบบ Static', 'หัวข้อ Pool ใส่ 203.0.113.20 และ 203.0.113.30 แล้วบันทึก Router จะตอบ ARP แทน IP เหล่านี้เอง'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -330, -150, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', -330, 0, '192.168.1.2', '192.168.1.254'),
          server('sv0', 'CompanyWeb', -330, 150, '192.168.1.10', '192.168.1.254', { services: { web: { on: true, port: 80, title: 'เว็บของบริษัท' } } }),
          box('switch', 'sw0', 'Switch0', -140, 0),
          box('router', 'r0', 'EdgeRouter', 80, 0, { ports: [lan('192.168.1.254', { nat: 'inside' }), lan('203.0.113.2', { nat: 'outside' })] }),
          pc('pc2', 'Visitor', 340, 0, '203.0.113.50'),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sv0', 0, 'sw0', 2), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'pc2', 0)],
      }),
      tasks: [
        ['Visitor เปิดเว็บที่ 203.0.113.10 ได้', (c) => c.fetches('pc2', '203.0.113.10', 80)],
        ['PC0 และ PC1 Ping ไป Visitor ได้ โดยใช้ IP จาก Pool', async (c) => {
          if (!(await c.reachAll([['pc0', 'pc2'], ['pc1', 'pc2']]))) return false;
          const seen = c.sim.events.filter((e) => c.find('pc2') && e.toId === c.find('pc2').id && e.kind === 'ICMP').map((e) => e.frame.ip.src);
          return seen.length > 0 && seen.every((ip) => NL.inRange(ip, { start: '203.0.113.20', end: '203.0.113.30' }));
        }],
        ['ทุกเครื่องยังใช้ IP เดิม', (c) => c.keepsIp({ pc0: '192.168.1.1', pc1: '192.168.1.2', sv0: '192.168.1.10', pc2: '203.0.113.50' })],
      ],
    },
    {
      id: 'firewall-zone',
      title: 'Firewall แบบ Zone',
      goal: 'แบ่ง Firewall เป็น INSIDE (lan1), OUTSIDE (lan2) และ DMZ (lan3) ให้ภายในไปได้ทุกที่ คนนอกเปิดได้แค่เว็บใน DMZ และไม่มีใครเริ่มคุยเข้าเครื่องภายในได้',
      hints: ['แท็บ Firewall สร้าง Zone ทั้งสาม แล้วเลือก Zone ให้แต่ละพอร์ต พอตั้งแล้วต่าง Zone จะคุยกันไม่ได้จนกว่าจะเพิ่มกฎ', 'ต้องมี 3 กฎ: INSIDE ไป OUTSIDE ทั้งหมด, INSIDE ไป DMZ ทั้งหมด และ OUTSIDE ไป DMZ เฉพาะ HTTP คำตอบกลับมาได้เองโดยไม่ต้องเพิ่มกฎ'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -330, 90, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Firewall', 0, 0, { ports: [lan('192.168.1.254'), lan('203.0.113.1'), lan('172.16.1.254')] }),
          server('sv0', 'WebServer', 0, 190, '172.16.1.10', '172.16.1.254', { services: { web: { on: true, port: 80, title: 'เว็บของบริษัท' } } }),
          pc('pc1', 'Visitor', 330, 90, '203.0.113.50', '203.0.113.1'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'pc1', 0), wire('r0', 2, 'sv0', 0)],
      }),
      tasks: [
        ['PC0 Ping ไป Visitor และ WebServer ได้', (c) => c.reachAll([['pc0', 'pc1'], ['pc0', 'sv0']])],
        ['Visitor เปิดเว็บของ WebServer ได้ แต่ Ping ไม่ได้', async (c) => (await c.opens('pc1', 'sv0', 80)) && c.blocked([['pc1', 'sv0']])],
        ['Visitor และ WebServer Ping ไป PC0 ไม่ได้', (c) => c.blocked([['pc1', 'pc0'], ['sv0', 'pc0']])],
        ['ใช้ Zone โดยไม่ใช้ ACL', (c) => Boolean(c.find('r0') && c.find('r0').zoneRules.length && !c.find('r0').acl.length)],
      ],
    },
    {
      id: 'vpn-site',
      title: 'VPN ระหว่างสาขา',
      goal: 'ให้วง 192.168.1.0/24 ของ HeadOffice คุยกับ 192.168.2.0/24 ของ Branch ผ่านอินเทอร์เน็ตในอุโมงค์เข้ารหัส โดยไม่แก้ Router ชื่อ Internet',
      hints: ['แท็บ VPN ของ HeadOffice ใส่ IP ของ Branch คือ 198.51.100.2, วงฝั่งนี้ 192.168.1.0/24 และวงอีกฝั่ง 192.168.2.0/24', 'ที่ Branch ใส่กลับด้าน: อีกฝั่งคือ 203.0.113.2, วงฝั่งนี้ 192.168.2.0/24, วงอีกฝั่ง 192.168.1.0/24 และใช้กุญแจเดียวกัน'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -440, 110, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'HeadOffice', -250, -40, { ports: [lan('192.168.1.254'), lan('203.0.113.2')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }] }),
          box('router', 'r1', 'Internet', 0, -140, { ports: [lan('203.0.113.1'), lan('198.51.100.1')] }),
          box('router', 'r2', 'Branch', 250, -40, { ports: [lan('192.168.2.254'), lan('198.51.100.2')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '198.51.100.1' }] }),
          server('sv0', 'BranchServer', 440, 110, '192.168.2.10', '192.168.2.254', { services: { web: { on: true, port: 80, title: 'ข้อมูลภายในสาขา' } } }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'r2', 1), wire('r2', 0, 'sv0', 0)],
      }),
      tasks: [
        ['PC0 Ping ไป BranchServer และเปิดเว็บได้', async (c) => (await c.reach('pc0', 'sv0')) && c.opens('pc0', 'sv0', 80)],
        ['BranchServer Ping ไป PC0 ได้', (c) => c.reach('sv0', 'pc0')],
        ['Internet เห็นเฉพาะแพ็กเก็ตที่เข้ารหัส', async (c) => {
          const middle = c.find('r1');
          if (!middle || !(await c.reach('pc0', 'sv0'))) return false;
          const seen = c.sim.events.filter((e) => e.toId === middle.id && e.frame.ip);
          return seen.length > 0 && seen.every((e) => e.kind === 'ESP');
        }],
        ['ไม่ได้เพิ่มเส้นทางใน Router ชื่อ Internet', (c) => Boolean(c.find('r1') && !c.find('r1').routes.length && !c.find('r1').routing)],
      ],
    },
    {
      id: 'dhcp-snooping',
      title: 'กัน DHCP ปลอม',
      goal: 'มีคนเสียบ FakeDHCP เข้ามาแจก Gateway ปลอม ให้ PC0 และ PC1 รับ IP จาก RealDHCP (192.168.1.10) เท่านั้น โดยไม่ถอดหรือปิด FakeDHCP',
      hints: ['แท็บความปลอดภัย เลือก กัน DHCP/ARP ปลอม ของ Switch0 เปิด DHCP Snooping แล้วตั้งเชื่อถือ DHCP เฉพาะพอร์ต p8 ที่ไปหา RealDHCP', 'เครื่องที่รับค่าปลอมไปแล้วต้องขอใหม่ พิมพ์ ipconfig /renew ที่ PC0 และ PC1'],
      lab: () => {
        const dhcp = (from, gateway) => ({ services: { dhcp: { on: true, pools: [{ start: `192.168.1.${from}`, end: `192.168.1.${from + 20}`, mask: MASK, gateway, dns: '' }] } } });
        return {
          devices: [
            server('sv0', 'RealDHCP', 230, -200, '192.168.1.10', '', dhcp(100, '192.168.1.254')),
            box('switch', 'sw1', 'Switch1', 0, -200), box('switch', 'sw0', 'Switch0', 0, -40),
            pc('pc0', 'PC0', -240, 130, '', '', { dhcp: true }), pc('pc1', 'PC1', 0, 130, '', '', { dhcp: true }),
            server('sv1', 'FakeDHCP', 240, 130, '192.168.1.66', '', dhcp(200, '192.168.1.66')),
          ],
          links: [wire('sv0', 0, 'sw1', 0), wire('sw1', 7, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sv1', 0, 'sw0', 2)],
        };
      },
      tasks: [
        ['Switch0 เปิด DHCP Snooping', (c) => Boolean(c.find('sw0') && c.find('sw0').snooping.on)],
        ['PC0 และ PC1 ใช้ IP จาก RealDHCP อยู่', (c) => ['pc0', 'pc1'].every((id) => c.leased(id) && c.find(id).dhcpServer === '192.168.1.10')],
        ['ขอ IP ใหม่กี่ครั้งก็ได้จาก RealDHCP', async (c) => (await c.renewFrom('pc0')) === '192.168.1.10' && (await c.renewFrom('pc1')) === '192.168.1.10'],
        ['FakeDHCP ยังเปิดอยู่และยังเสียบสาย', (c) => Boolean(c.find('sv1') && c.find('sv1').services.dhcp.on && c.find('sv1').ports[0].link)],
      ],
    },
    {
      id: 'arp-inspection',
      title: 'กัน ARP ปลอม',
      goal: 'Attacker ใช้ ARP ปลอมแอบอ้างเป็น Server0 ได้ (ลองพิมพ์ arpspoof 192.168.1.100 192.168.1.10 ที่ Attacker) ให้ Switch0 ทิ้ง ARP ปลอม โดยทุกเครื่องยังใช้งานได้ปกติ',
      hints: ['ต้องเปิด DHCP Snooping ก่อน เพื่อให้ Switch จดว่าเครื่องไหนได้ IP อะไร แล้วให้ PC0 และ Attacker พิมพ์ ipconfig /renew', 'Server0 ตั้ง IP เองจึงไม่อยู่ในรายการ ให้ตั้งเชื่อถือ DHCP และ ARP ที่พอร์ต p8 จากนั้นจึงเปิด ARP Inspection'],
      lab: () => ({
        devices: [
          server('sv0', 'Server0', 0, -200, '192.168.1.10', '', { services: { dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: MASK, gateway: '', dns: '' }] } } }),
          box('switch', 'sw0', 'Switch0', 0, -40), pc('pc0', 'PC0', -200, 130, '', '', { dhcp: true }), pc('pc1', 'Attacker', 200, 130, '', '', { dhcp: true }),
        ],
        links: [wire('sv0', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1)],
      }),
      tasks: [
        ['PC0 และ Attacker ได้ IP จาก DHCP', (c) => c.leased('pc0') && c.leased('pc1')],
        ['PC0 Ping ไป Server0 และ Attacker ได้', async (c) => {
          for (const dev of c.net.devices.values()) dev.arp.clear(); // ต้องถาม ARP ใหม่ได้จริง ไม่ใช่ใช้ค่าที่จำไว้
          return c.reachAll([['pc0', 'sv0'], ['pc0', 'pc1']]);
        }],
        ['Attacker แอบอ้างเป็น Server0 ไม่สำเร็จ', async (c) => {
          const [pc0, bad, real] = ['pc0', 'pc1', 'sv0'].map((id) => c.find(id));
          if (!pc0 || !bad || !real || !pc0.ip || !bad.ip || !(await c.reach('pc1', 'pc0'))) return false;
          await c.sim.spoofArp(bad, pc0.ip, real.ip);
          return pc0.arp.get(real.ip) !== bad.ports[0].mac;
        }],
      ],
    },
    {
      id: 'ipv6-campus',
      title: 'IPv6 หลาย VLAN',
      goal: 'ให้ Sales (VLAN 10) และ HR (VLAN 20) ได้ IPv6 จาก DHCPv6 ของ Server0 และเปิด http://web.lab ผ่าน IPv6 โดยแลกเส้นทางด้วย OSPFv3 Server0 ตั้งไว้ครบแล้ว',
      hints: ['แท็บ IPv6 ของ Router0 ใส่ 2001:db8:10::1/64 ที่ lan1.10 และ 2001:db8:20::1/64 ที่ lan1.20 แล้วใส่ DHCPv6 Relay เป็น 2001:db8:30::10 ทั้งสองแถว', 'เลือก OSPFv3 ในแท็บ IPv6 ของทั้ง Router0 และ Router1 จากนั้นพิมพ์ ipconfig /renew6 ที่ Sales และ HR'],
      lab: () => {
        const pool = (vlan) => ({ start: `2001:db8:${vlan}::100`, end: `2001:db8:${vlan}::1ff`, dns: '2001:db8:30::10' });
        const sub = (vlan) => ({ vlan, ip: `192.168.${vlan}.254`, mask: MASK });
        return {
          devices: [
            pc('pc0', 'Sales', -330, 160, '', '', { v6: { mode: 'dhcp' } }), pc('pc1', 'HR', -110, 160, '', '', { v6: { mode: 'dhcp' } }),
            box('switch', 'sw0', 'Switch0', -220, 20, { ports: [{ vlan: 10 }, { vlan: 20 }, {}, {}, {}, {}, {}, { mode: 'trunk' }] }),
            box('router', 'r0', 'Router0', -120, -130, { ports: [{ subs: [sub(10), sub(20)] }, { ip6: '2001:db8:12::1' }] }),
            box('router', 'r1', 'Router1', 230, -130, { ports: [{ ip6: '2001:db8:12::2' }, { ip6: '2001:db8:30::1' }] }),
            server('sv0', 'Server0', 390, 60, '', '', {
              v6: { mode: 'static', addr: '2001:db8:30::10', prefix: 64, gateway: '2001:db8:30::1' },
              services: { dhcp6: { on: true, pools: [pool(10), pool(20)] }, dns: { on: true, records: [{ name: 'web.lab', ip: '2001:db8:30::10' }] }, web: { on: true, port: 80, title: 'เว็บที่ใช้ IPv6 ล้วน' } },
            }),
          ],
          links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sv0', 0)],
        };
      },
      tasks: [
        ['Sales และ HR ได้ที่อยู่จาก DHCPv6', (c) => c.leased6('pc0') && c.leased6('pc1')],
        ['Sales Ping ไป HR ด้วย IPv6 ได้', (c) => c.reach6('pc0', 'pc1')],
        ['Sales และ HR เปิด http://web.lab ได้', async (c) => (await c.fetches('pc0', 'web.lab', 80)) && c.fetches('pc1', 'web.lab', 80)],
        ['ใช้ OSPFv3 โดยไม่มี Static Route ของ IPv6', (c) => ['r0', 'r1'].every((id) => c.find(id) && c.find(id).routing6 === 'ospf' && !c.find(id).routes6.length)],
      ],
    },
    {
      id: 'cable-speed',
      title: 'สาย ความเร็ว และ Duplex',
      goal: 'สองตึกห่างกัน 300 เมตรแต่ต่อด้วยสายทองแดงจึงไม่มีสัญญาณ และพอร์ตของ PC1 ถูกตั้งความเร็วค้างไว้จนข้อมูลเสีย แก้ให้ PC0 คุยกับ PC1 ได้โดยไม่มีข้อมูลเสีย',
      hints: ['ดับเบิลคลิกที่สายระหว่าง Switch แล้วดูสถานะ สายทองแดงใช้ได้ไม่เกิน 100 เมตร', 'เปลี่ยนชนิดสายเป็นไฟเบอร์ แล้วเปิด Switch1 แท็บพอร์ต เลือก สายและความเร็ว ตั้ง p1 ให้เป็นอัตโนมัติทั้งความเร็วและ Duplex'],
      lab: () => ({
        devices: [box('switch', 'sw0', 'Switch0', -200, -60), box('switch', 'sw1', 'Switch1', 200, -60, { ports: [{ speed: 100, duplex: 'full' }] }), pc('pc0', 'PC0', -200, 120, '192.168.1.1'), pc('pc1', 'PC1', 200, 120, '192.168.1.2')],
        links: [{ ...wire('sw0', 7, 'sw1', 7), length: 300 }, wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw1', 0)],
      }),
      tasks: [
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
        ['สายระหว่างตึกยังยาว 300 เมตร และเป็นไฟเบอร์', (c) => [...c.net.links.values()].some((l) => [l.a.dev, l.b.dev].sort().join() === 'sw0,sw1' && l.cable === 'fiber' && l.length === 300)],
        ['Duplex ตรงกันทุกสาย และไม่มีสายที่ทำให้ข้อมูลเสีย', (c) => c.net.links.size >= 3 && [...c.net.links.values()].every((l) => l.wireless || (!l.loss && !l.state.fault && !l.state.flaw))],
      ],
    },
    {
      id: 'poe-voice',
      title: 'โทรศัพท์ IP: PoE และ Voice VLAN',
      goal: 'โต๊ะทำงานมีสายเส้นเดียว: คอมพิวเตอร์ต่อหลังโทรศัพท์ ให้เสียงอยู่ VLAN 20 ข้อมูลอยู่ VLAN 10 โดยโทรศัพท์และ Access Point รับไฟจาก Switch',
      hints: ['ดับเบิลคลิก Switch0 แท็บพอร์ต เลือก PoE และเสียง ตอนนี้ p1 และ p2 ปิดการจ่ายไฟไว้', 'ใส่ Voice VLAN 20 ที่ p1 โดย p1 ยังเป็น Access VLAN 10 โทรศัพท์จะรู้เลข VLAN เองจาก CDP'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', 0, -80, { ports: [{ vlan: 10, poe: false }, { vlan: 10, poe: false }, { vlan: 10 }, { vlan: 20 }] }),
          pc('ph', 'IPPhone0', -240, 60, '192.168.20.1', '', { model: 'ipphone', power: 'poe' }), pc('pc0', 'PC0', -330, 190, '192.168.10.1'),
          box('ap', 'ap0', 'AP0', -40, 130, { power: 'poe' }),
          server('sv0', 'FileServer', 170, 130, '192.168.10.10'), server('sv1', 'VoiceServer', 330, 40, '192.168.20.10'),
        ],
        links: [wire('ph', 0, 'sw0', 0), wire('pc0', 0, 'ph', 1), wire('ap0', 0, 'sw0', 1), wire('sv0', 0, 'sw0', 2), wire('sv1', 0, 'sw0', 3)],
      }),
      tasks: [
        ['โทรศัพท์และ Access Point ได้ไฟจาก Switch', (c) => ['ph', 'ap0'].every((id) => c.find(id) && c.find(id).power === 'poe' && !c.find(id).dark)],
        ['PC0 ที่ต่อหลังโทรศัพท์ Ping ไป FileServer ได้', (c) => c.net.peer('pc0', 0) && c.net.peer('pc0', 0).dev.id === 'ph' && c.reach('pc0', 'sv0')],
        ['โทรศัพท์อยู่ Voice VLAN 20 และ Ping ไป VoiceServer ได้', (c) => Boolean(c.find('ph')) && c.find('ph').voiceVlan === 20 && c.reach('ph', 'sv1')],
      ],
    },
    {
      id: 'stp-vlan',
      title: 'STP แยกตาม VLAN',
      goal: 'ตอนนี้ทุก VLAN ใช้สายเส้นเดียวกันและอีกเส้นว่าง ให้ CoreA เป็น Root ของ VLAN 10 และ CoreB เป็น Root ของ VLAN 20 สายจึงได้ใช้งานทั้งสองเส้น',
      hints: ['ดับเบิลคลิก CoreA แล้วเปิดแท็บ STP กด “ให้เป็น Root” ที่แถว VLAN 10', 'ทำแบบเดียวกันที่ CoreB กับ VLAN 20 หรือพิมพ์ spanning-tree vlan 20 root primary'],
      lab: () => {
        const trunk = { mode: 'trunk' };
        return {
          devices: [
            box('switch', 'a', 'CoreA', -200, -130, { ports: [trunk, trunk, { vlan: 10 }] }), box('switch', 'b', 'CoreB', 200, -130, { ports: [trunk, trunk, { vlan: 20 }] }),
            box('switch', 'c', 'Access0', 0, 40, { priority: 4096, ports: [trunk, trunk, { vlan: 10 }, { vlan: 20 }] }),
            server('v10', 'Server10', -380, -20, '192.168.10.10'), server('v20', 'Server20', 380, -20, '192.168.20.10'),
            pc('s1', 'Sales1', -130, 180, '192.168.10.1'), pc('h1', 'HR1', 130, 180, '192.168.20.1'),
          ],
          links: [wire('a', 0, 'b', 0), wire('a', 1, 'c', 0), wire('b', 1, 'c', 1), wire('v10', 0, 'a', 2), wire('v20', 0, 'b', 2), wire('s1', 0, 'c', 2), wire('h1', 0, 'c', 3)],
        };
      },
      tasks: [
        ['CoreA เป็น Root ของ VLAN 10 และ CoreB เป็น Root ของ VLAN 20', (c) => [['a', 10], ['b', 20]].every(([id, vlan]) => c.find(id) && (c.find(id).stpTrees || []).some((x) => x.vlan === vlan && x.root && x.shared))],
        ['สายระหว่าง Switch ยังครบ 3 เส้น และทุกตัวเปิด STP', (c) => c.all('switch').every((d) => d.stp) && [...c.net.links.values()].filter((l) => [l.a, l.b].every((x) => ['a', 'b', 'c'].includes(x.dev))).length === 3],
        ['Sales1 Ping ไป Server10 และ HR1 Ping ไป Server20 ได้', (c) => c.reachAll([['s1', 'v10'], ['h1', 'v20']])],
      ],
    },
    {
      id: 'stp-guard',
      title: 'กัน Switch แปลกปลอม',
      goal: 'มีคนเอา Switch มาเสียบที่ p4 แล้วแย่งเป็น Root Bridge ตั้งพอร์ตของเครื่องทั่วไป (p1 ถึง p4) ให้เปิดใช้ทันทีและปิดตัวเองเมื่อมี Switch มาเสียบ',
      hints: ['ดับเบิลคลิก Switch0 แล้วเปิดแท็บ STP ดูช่อง PortFast และ BPDU Guard', 'เปิดทั้งสองช่องที่ p1 ถึง p4 พอร์ต p4 จะถูกปิดเอง ส่วนพอร์ต p8 ที่ไป Switch1 ไม่ต้องเปิด'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', -120, -100, { priority: 4096 }), box('switch', 'sw1', 'Switch1', 220, -100), box('switch', 'bad', 'Unknown', 80, 90, { priority: 0 }),
          pc('pc0', 'PC0', -300, 90, '192.168.1.1'), pc('pc1', 'PC1', -120, 130, '192.168.1.2'), pc('pc2', 'PC2', 300, 90, '192.168.1.3'),
        ],
        links: [wire('sw0', 7, 'sw1', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sw0', 3, 'bad', 0), wire('pc2', 0, 'sw1', 0)],
      }),
      tasks: [
        ['p1 ถึง p4 ของ Switch0 เปิด PortFast และ BPDU Guard', (c) => Boolean(c.find('sw0')) && c.find('sw0').ports.slice(0, 4).every((p) => p.fast && p.bpduGuard)],
        ['พอร์ต p4 ถูกปิดเพราะมี Switch มาต่อ', (c) => Boolean(c.find('sw0')) && c.find('sw0').ports[3].guard.tripped && c.find('sw0').ports[3].guard.why === 'bpdu'],
        ['Switch0 กลับมาเป็น Root Bridge', (c) => Boolean(c.find('sw0')) && c.find('sw0').isRoot && c.net.peer('sw0', 7) !== null],
        ['PC0 Ping ไป PC1 และ PC2 ได้', (c) => c.reachAll([['pc0', 'pc1'], ['pc0', 'pc2']])],
      ],
    },
    {
      id: 'ra-guard',
      title: 'กัน Router ปลอมของ IPv6',
      goal: 'มี Router แปลกปลอมประกาศ Prefix ผิด PC0 จึงได้ที่อยู่ 2001:db8:1:: แทน 2001:db8:5:: ตั้ง RA Guard ให้ทิ้งประกาศปลอม และจำกัด Broadcast ที่พอร์ตของเครื่องทั่วไป',
      hints: ['ดับเบิลคลิก Switch0 แท็บความปลอดภัย เลือก กันข้อมูลท่วม/RA เปิด RA Guard ที่ p3 ซึ่งต่อกับ Rogue', 'ใส่ Broadcast สูงสุดที่ p1 เช่น 20 และอย่าเปิด RA Guard ที่ p8 ซึ่งไปหา Router จริง'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', 0, -20), pc('pc0', 'PC0', -250, 110, '', '', { v6: { mode: 'auto' } }),
          box('router', 'r0', 'Router0', 220, -140, { ports: [{ ip6: '2001:db8:5::1' }, { ip6: '2001:db8:6::1' }] }), box('router', 'bad', 'Rogue', 40, 150, { ports: [{ ip6: '2001:db8:1::1' }] }),
          server('sv0', 'Server0', 380, 60, '', '', { v6: { mode: 'static', addr: '2001:db8:6::10', prefix: 64, gateway: '2001:db8:6::1' } }),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('bad', 0, 'sw0', 2), wire('r0', 0, 'sw0', 7), wire('r0', 1, 'sv0', 0)],
      }),
      tasks: [
        ['PC0 ได้ที่อยู่ในวง 2001:db8:5::/64 เอง', (c) => Boolean(c.find('pc0')) && c.find('pc0').v6.mode === 'auto' && Boolean(c.find('pc0').v6now) && c.find('pc0').v6now.addr.startsWith('2001:db8:5:')],
        ['PC0 Ping ไป Server0 ด้วย IPv6 ได้', (c) => c.reach6('pc0', 'sv0')],
        ['Rogue ยังเสียบอยู่ แต่พอร์ตนั้นเปิด RA Guard', (c) => {
          const peer = c.net.peer('bad', 0);
          return Boolean(peer) && peer.dev.type === 'switch' && peer.dev.ports[peer.port].raGuard && c.net.isUp(peer.dev.ports[peer.port]);
        }],
        ['พอร์ตของ PC0 จำกัด Broadcast ไว้', (c) => {
          const peer = c.net.peer('pc0', 0);
          return Boolean(peer) && peer.dev.type === 'switch' && peer.dev.ports[peer.port].storm > 0;
        }],
      ],
    },
    {
      id: 'neighbors',
      title: 'รู้จักเพื่อนบ้านด้วย CDP และ LLDP',
      goal: 'ให้ Router0 กับ Switch0 รู้จักกันด้วย LLDP ซึ่งใช้ได้กับทุกยี่ห้อ แต่พอร์ต lan2 ของ Router0 ที่ไปหาผู้ให้บริการต้องไม่บอกข้อมูลของเราให้คนนอกเห็น',
      hints: ['ดับเบิลคลิก Switch0 แท็บเพิ่มเติม เลือก เพื่อนบ้าน แล้วเปิด LLDP ทำแบบเดียวกันที่ Router0', 'ที่ Router0 เอาเครื่องหมาย CDP และ LLDP ของ lan2 ออก หรือพิมพ์ no cdp enable และ no lldp transmit ใน interface lan2'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', -230, 0), box('router', 'r0', 'Router0', 0, 0, { ports: [lan('192.168.1.254'), lan('203.0.113.2')] }),
          box('router', 'isp', 'ISP', 250, 0, { lldp: true, ports: [lan('203.0.113.1')] }), pc('pc0', 'PC0', -230, 160, '192.168.1.1', '192.168.1.254'),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'isp', 0)],
      }),
      tasks: [
        ['Router0 เห็น Switch0 ด้วย LLDP', (c) => Boolean(c.find('r0')) && c.net.nearby(c.find('r0'), 'lldp').some((x) => x.dev.id === 'sw0')],
        ['ISP ไม่เห็น Router0 ทั้งทาง CDP และ LLDP', (c) => Boolean(c.find('isp')) && c.find('isp').cdp && c.find('isp').lldp && ['cdp', 'lldp'].every((x) => !c.net.nearby(c.find('isp'), x).length)],
        ['สายไป ISP ยังใช้งานได้ และ PC0 Ping ไป 192.168.1.254 ได้', (c) => Boolean(c.net.peer('isp', 0)) && c.net.isUp(c.find('isp').ports[0]) && c.reach('pc0', '192.168.1.254')],
      ],
    },
    {
      id: 'secure-remote',
      title: 'เลิกใช้ Telnet แล้วเข้าด้วย SSH',
      goal: 'ตอนนี้ Router0 ให้เข้าด้วย Telnet ใครดักฟังก็เห็นรหัส เปลี่ยนให้เข้าได้เฉพาะ SSH ด้วยผู้ใช้ admin รหัส lab123 สิทธิ์ระดับ 15',
      hints: ['ที่ AdminPC ลองพิมพ์ telnet 192.168.2.254 (รหัส cisco) แล้วเปิดดูแพ็กเก็ต Telnet จะเห็นรหัส', 'ดับเบิลคลิก Router0 แท็บดูแลเครื่อง เพิ่มผู้ใช้ก่อน แล้วไปหน้าเข้าจากเครื่องอื่น ตั้งชื่อโดเมน สร้างกุญแจ เลือก SSH และตรวจด้วยผู้ใช้ในเครื่อง', 'หรือใช้คำสั่ง username admin privilege 15 secret lab123, ip domain-name lab.local, crypto key generate rsa, line vty 0 4, login local, transport input ssh'],
      lab: () => ({
        devices: [
          pc('pc0', 'AdminPC', -250, 60, '192.168.1.1', '192.168.1.254'),
          box('router', 'r1', 'Router1', -60, -80, { ports: [lan('192.168.1.254'), lan('192.168.2.1')] }),
          box('router', 'r0', 'Router0', 180, -80, { ports: [lan('192.168.2.254')], routes: [{ dest: '192.168.1.0', mask: MASK, via: '192.168.2.1' }], mgmt: { transport: 'telnet', password: 'cisco' } }),
        ],
        links: [wire('pc0', 0, 'r1', 0), wire('r1', 1, 'r0', 0)],
      }),
      tasks: [
        ['AdminPC เข้า Router0 ด้วย SSH ผู้ใช้ admin ได้ และมีสิทธิ์ระดับ 15', async (c) => (await c.login('pc0', '192.168.2.254', 'ssh', 'admin', 'lab123')) === 15],
        ['Telnet เข้า Router0 ไม่ได้แล้ว', (c) => c.refuses('pc0', '192.168.2.254', 'telnet')],
      ],
    },
    {
      id: 'switch-manage',
      title: 'ตั้ง IP ให้ Switch เพื่อดูแล',
      goal: 'Switch0 อยู่คนละวงกับ AdminPC และยังไม่มี IP ตั้ง IP 192.168.1.2/24 ที่ VLAN 1 พร้อม Default Gateway แล้วเปิด SSH ให้ผู้ใช้ admin รหัส lab123 โดยไม่ต้องเปิด Layer 3',
      hints: ['ดับเบิลคลิก Switch0 แท็บเพิ่มเติม เลือก Layer 3 ใส่ VLAN 1 และ IP แต่ไม่ต้องติ๊กเปิด Layer 3', 'Switch ต้องมี Default Gateway 192.168.1.254 เหมือน PC ไม่งั้นตอบกลับข้ามวงไม่ได้ ตั้งที่แท็บดูแลเครื่อง หน้าเข้าจากเครื่องอื่น', 'SSH ต้องมีผู้ใช้ ชื่อโดเมน และกุญแจครบ'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -290, 80, '192.168.1.1', '192.168.1.254'), box('switch', 'sw0', 'Switch0', -110, -60), box('router', 'r0', 'Router0', 110, -60, { ports: [lan('192.168.1.254'), lan('192.168.9.254')] }),
          pc('pc1', 'AdminPC', 290, 80, '192.168.9.1', '192.168.9.254'),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'pc1', 0)],
      }),
      tasks: [
        ['AdminPC Ping ไป 192.168.1.2 ได้', (c) => Boolean(c.find('sw0')) && c.net.ipsOf(c.find('sw0')).includes('192.168.1.2') && c.pings('pc1', '192.168.1.2')],
        ['AdminPC เข้า Switch0 ด้วย SSH ผู้ใช้ admin ได้', async (c) => (await c.login('pc1', '192.168.1.2', 'ssh', 'admin', 'lab123')) > 0],
        ['Switch0 ไม่ได้เปิด Layer 3', (c) => Boolean(c.find('sw0')) && !c.find('sw0').layer3],
      ],
    },
    {
      id: 'aaa-server',
      title: 'ผู้ใช้กลางด้วย RADIUS',
      goal: 'ให้ Router0 ถามรหัสจาก AAAServer (กุญแจร่วม lab-key มีผู้ใช้ somsri รหัส lab456) และถ้า Server ดับต้องยังเข้าด้วยผู้ใช้ในเครื่อง rescue รหัส lab789 ได้',
      hints: ['ดับเบิลคลิก Router0 แท็บดูแลเครื่อง หน้าเข้าจากเครื่องอื่น เลือกตรวจผู้ใช้ด้วย AAA Server แล้วใส่ IP กับกุญแจร่วม', 'กุญแจร่วมต้องตรงกันทุกตัวอักษร ถ้าไม่ตรง Server จะเงียบเหมือนดับไปแล้ว', 'เพิ่มผู้ใช้ rescue ในเครื่อง และเลือก ถ้า Server ไม่ตอบ ใช้ผู้ใช้ในเครื่อง'],
      lab: () => ({
        devices: [
          pc('pc0', 'AdminPC', -260, 70, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Router0', 0, -70, { ports: [lan('192.168.1.254'), lan('192.168.2.254')], mgmt: { transport: 'ssh', domain: 'lab.local', key: true, login: 'local', users: [{ name: 'admin', secret: 'lab123', level: 15 }], aaa: { proto: 'radius', fallback: false } } }),
          server('sv0', 'AAAServer', 260, 70, '192.168.2.10', '192.168.2.254', { services: { aaa: { on: true, key: 'lab-key', users: [{ name: 'somsri', secret: 'lab456', level: 15 }] } } }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'sv0', 0)],
      }),
      tasks: [
        ['somsri เข้า Router0 ด้วย SSH ได้ ทั้งที่ไม่มีชื่อในเครื่อง', async (c) => Boolean(c.find('r0')) && !c.find('r0').mgmt.users.some((x) => x.name === 'somsri') && (await c.login('pc0', '192.168.1.254', 'ssh', 'somsri', 'lab456')) > 0],
        ['ขณะ AAAServer ทำงาน rescue เข้าไม่ได้', async (c) => {
          const sv = c.find('sv0');
          return Boolean(sv) && sv.services.aaa.on && Boolean(c.find('r0')) && c.find('r0').mgmt.login === 'aaa' && (await c.login('pc0', '192.168.1.254', 'ssh', 'rescue', 'lab789')) === 0;
        }],
        ['เมื่อ AAAServer ดับ rescue เข้าได้', async (c) => {
          const sv = c.find('sv0');
          if (!sv || !c.find('r0') || c.find('r0').mgmt.login !== 'aaa') return false;
          sv.services.aaa.on = false;
          return (await c.login('pc0', '192.168.1.254', 'ssh', 'rescue', 'lab789')) > 0;
        }],
      ],
    },
    {
      id: 'syslog-ntp',
      title: 'รวมบันทึกและเทียบเวลา',
      goal: 'ให้ Router0 และ Switch0 ส่งบันทึกไป LogServer (192.168.2.10) และเทียบเวลากับเครื่องเดียวกัน เพื่อให้เรียงเหตุการณ์ข้ามเครื่องได้',
      hints: ['ที่ LogServer แท็บดูแลเครือข่าย หน้าบันทึกและเวลา ต้องเปิดทั้งรับบันทึกและ NTP', 'ที่ Router0 และ Switch0 แท็บดูแลเครื่อง หน้า Syslog NTP SNMP ใส่ 192.168.2.10 ทั้งสองช่อง หรือใช้คำสั่ง logging host และ ntp server', 'ลองปิดแล้วเปิดพอร์ตที่ว่าง แล้วดูบันทึกใน LogServer'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -290, 80, '192.168.1.1', '192.168.1.254'), box('switch', 'sw0', 'Switch0', -110, -60, { svis: [{ vlan: 1, ip: '192.168.1.2', mask: MASK }], gateway: '192.168.1.254' }),
          box('router', 'r0', 'Router0', 110, -60, { ports: [lan('192.168.1.254'), lan('192.168.2.254')] }), server('sv0', 'LogServer', 290, 80, '192.168.2.10', '192.168.2.254'),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'sv0', 0)],
      }),
      tasks: [
        ['บันทึกของ Router0 ไปถึง LogServer', (c) => c.logsReach('r0', 'sv0')],
        ['บันทึกของ Switch0 ไปถึง LogServer', (c) => c.logsReach('sw0', 'sv0')],
        ['ทั้งสองเครื่องเทียบเวลากับ LogServer ได้', async (c) => (await c.timed('r0')) && c.timed('sw0')],
      ],
    },
    {
      id: 'snmp-monitor',
      title: 'เฝ้าดูด้วย SNMP',
      goal: 'ให้ NMS ถามสถานะพอร์ตของ Router0 ด้วย Community ชื่อ lab-read ได้แต่แก้ค่าไม่ได้ เลิกใช้ public และให้ Router0 แจ้งเหตุด้วย Trap ไปที่ NMS',
      hints: ['ที่ NMS ลองพิมพ์ snmpwalk 192.168.1.254 public จะเห็นว่าใครก็อ่านได้ และ snmpset แก้ค่าได้ด้วย', 'ที่ Router0 แท็บดูแลเครื่อง หน้า Syslog NTP SNMP ใส่ lab-read ในช่องอ่านอย่างเดียว และเว้นช่องอ่านและแก้', 'ผู้รับ Trap คือ 192.168.1.10 และ NMS ต้องเปิดรับบันทึกไว้'],
      lab: () => ({
        devices: [
          server('sv0', 'NMS', -200, 70, '192.168.1.10', '192.168.1.254', { services: { syslog: { on: true } } }),
          box('router', 'r0', 'Router0', 0, -70, { ports: [lan('192.168.1.254'), lan('192.168.2.254')], mgmt: { snmpRw: 'public' } }), pc('pc0', 'PC0', 200, 70, '192.168.2.1', '192.168.2.254'),
        ],
        links: [wire('sv0', 0, 'r0', 0), wire('r0', 1, 'pc0', 0)],
      }),
      tasks: [
        ['NMS อ่านสถานะพอร์ตด้วย lab-read ได้', async (c) => Boolean((await c.snmp('sv0', '192.168.1.254', 'walk', 'lab-read', 'ifOperStatus')).values)],
        ['lab-read แก้ค่าไม่ได้', async (c) => /noAccess/.test((await c.snmp('sv0', '192.168.1.254', 'set', 'lab-read', 'sysName.0', 'Test')).error || '')],
        ['public ใช้ไม่ได้แล้ว', async (c) => (await c.pings('sv0', '192.168.1.254')) && Boolean((await c.snmp('sv0', '192.168.1.254', 'get', 'public', 'sysName')).error)],
        ['Trap ของ Router0 ไปถึง NMS', (c) => c.logsReach('r0', 'sv0', true)],
      ],
    },
    {
      id: 'config-backup',
      title: 'เก็บและกู้ Config ด้วย TFTP',
      goal: 'เก็บ Config ของ Router0 ไว้ที่ FileServer ชื่อไฟล์ r0.cfg แล้วกู้ Switch0 ที่เพิ่งเปลี่ยนเครื่องใหม่จากไฟล์ sw0.cfg ที่เก็บไว้ก่อนหน้า',
      hints: ['ที่ Router0 โหมด enable พิมพ์ copy running-config tftp://192.168.1.10/r0.cfg', 'ที่ Switch0 ต้องมี IP ก่อนจึงจะคุยกับ Server ได้ ในโจทย์ตั้งไว้ให้แล้ว พิมพ์ copy tftp://192.168.1.10/sw0.cfg running-config', 'กู้แล้วใช้ write เพื่อให้ยังอยู่หลังรีบูต'],
      lab: () => ({
        devices: [
          pc('pc0', 'Sales1', -300, 100, '192.168.10.1', '192.168.10.254'), pc('pc1', 'HR1', -120, 130, '192.168.20.1', '192.168.20.254'),
          box('switch', 'sw0', 'Switch', -120, -50, { svis: [{ vlan: 1, ip: '192.168.1.2', mask: MASK }] }),
          box('router', 'r0', 'Router0', 130, -50, { ports: [{ ...lan('192.168.1.254'), subs: [{ vlan: 10, ip: '192.168.10.254', mask: MASK }, { vlan: 20, ip: '192.168.20.254', mask: MASK }] }] }),
          server('sv0', 'FileServer', 100, 130, '192.168.1.10', '192.168.1.254', {
            services: { files: { tftp: true, files: [{ name: 'sw0.cfg', text: ['hostname Switch0', '!', 'vlan 10', ' name Sales', 'vlan 20', ' name HR', '!', 'interface p1', ' switchport access vlan 10', 'interface p2', ' switchport access vlan 20', '!', 'interface p8', ' description Uplink', ' switchport mode trunk', '!', 'end'].join('\n') }] } },
          }),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sv0', 0, 'sw0', 2), wire('sw0', 7, 'r0', 0)],
      }),
      tasks: [
        ['FileServer มีไฟล์ r0.cfg ที่ตรงกับ Router0', (c) => {
          const [sv, r0] = [c.find('sv0'), c.find('r0')];
          const file = sv && r0 && sv.services.files.files.find((x) => x.name === 'r0.cfg');
          return Boolean(file) && file.text === NL.Cli.config(r0);
        }],
        ['Sales1 Ping ไป HR1 ได้', (c) => c.reach('pc0', 'pc1')],
        ['Switch บันทึก Config แล้ว รีบูตแล้วยังใช้ได้', async (c) => {
          const sw = c.find('sw0');
          return Boolean(sw) && Boolean(sw.startup) && (await c.reboot()) && sw.ports[7].mode === 'trunk' && sw.ports[0].vlan === 10;
        }],
      ],
    },
    {
      id: 'dns-names',
      title: 'ชื่อเล่นและชื่อย้อนกลับใน DNS',
      goal: 'เว็บอยู่ที่ web01.shop.lab อยู่แล้ว ให้ลูกค้าเรียก www.shop.lab ได้โดยใช้ CNAME (ไม่ใส่ IP ซ้ำ) และให้ถามจาก 192.168.1.10 แล้วได้ชื่อ web01.shop.lab',
      hints: ['ดับเบิลคลิก Server0 แท็บ DNS เลื่อนลงไปที่ระเบียนชนิดอื่น', 'CNAME: ชื่อ www.shop.lab ชี้ไปที่ web01.shop.lab ข้อดีคือถ้า IP เปลี่ยน แก้ที่ web01 จุดเดียว', 'PTR: ช่องแรกใส่ 192.168.1.10 ช่องที่สองใส่ web01.shop.lab แล้วลอง nslookup 192.168.1.10'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -220, 80, '192.168.1.1', '', { dns: '192.168.1.10' }), box('switch', 'sw0', 'Switch0', 0, -60),
          server('sv0', 'Server0', 220, 80, '192.168.1.10', '', { services: { dns: { on: true, records: [{ name: 'web01.shop.lab', ip: '192.168.1.10' }] }, web: { on: true, port: 80, title: 'ร้านค้าของเรา' } } }),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1)],
      }),
      tasks: [
        ['PC0 เปิดเว็บ www.shop.lab ได้', async (c) => Boolean(c.find('pc0')) && (await c.sim.httpGet(c.find('pc0'), 'www.shop.lab', 80)).ok],
        ['www.shop.lab เป็น CNAME ของ web01.shop.lab', async (c) => (await c.asks('pc0', 'www.shop.lab', 'CNAME')).includes('web01.shop.lab')],
        ['ถาม 192.168.1.10 แล้วได้ web01.shop.lab', async (c) => (await c.asks('pc0', '192.168.1.10', 'PTR')).includes('web01.shop.lab')],
      ],
    },
    {
      id: 'dns-zone',
      title: 'ยกโซนให้ DNS อีกตัวดูแล',
      goal: 'PC0 ถาม DNS ของสำนักงานใหญ่ (192.168.1.10) เพียงตัวเดียว ให้สำนักงานใหญ่ส่งต่อชื่อที่ลงท้ายด้วย branch.lab ไปถาม DNS ของสาขา (192.168.2.10) ห้ามเพิ่มชื่อ www.branch.lab ที่สำนักงานใหญ่',
      hints: ['ลอง nslookup www.branch.lab ที่ PC0 ก่อน จะไม่พบ แต่ชื่อนี้มีอยู่ใน BranchDNS', 'ที่ HeadDNS เพิ่มระเบียน NS: ชื่อ branch.lab ชี้ไปที่ ns.branch.lab', 'HeadDNS ต้องรู้ด้วยว่า ns.branch.lab คือ IP ไหน ให้เพิ่มชื่อนี้พร้อม IP 192.168.2.10 ในรายการชื่อด้านบน (เรียกว่า Glue Record)'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -340, 90, '192.168.1.1', '192.168.1.254', { dns: '192.168.1.10' }), server('sv0', 'HeadDNS', -180, 90, '192.168.1.10', '192.168.1.254', { services: { dns: { on: true, records: [{ name: 'www.head.lab', ip: '192.168.1.10' }] } } }),
          box('switch', 'sw0', 'Switch0', -240, -60), box('router', 'r0', 'Router0', 20, -60, { ports: [lan('192.168.1.254'), lan('192.168.2.254')] }),
          server('sv1', 'BranchDNS', 260, 60, '192.168.2.10', '192.168.2.254', { services: { dns: { on: true, records: [{ name: 'www.branch.lab', ip: '192.168.2.10' }] }, web: { on: true, port: 80, title: 'เว็บของสาขา' } } }),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'sv1', 0)],
      }),
      tasks: [
        ['HeadDNS บอกได้ว่า branch.lab ดูแลโดย Server ไหน', async (c) => (await c.asks('pc0', 'branch.lab', 'NS')).length > 0],
        ['PC0 เปิดเว็บ www.branch.lab ได้ โดยถาม HeadDNS', async (c) => Boolean(c.find('pc0')) && c.find('pc0').dns === '192.168.1.10' && (await c.sim.httpGet(c.find('pc0'), 'www.branch.lab', 80)).ok],
        ['HeadDNS ไม่ได้จดชื่อ www.branch.lab ไว้เอง', (c) => Boolean(c.find('sv0')) && ![...c.find('sv0').services.dns.records, ...c.find('sv0').services.dns.extra].some((x) => x.name === 'www.branch.lab')],
      ],
    },
    {
      id: 'mail-office',
      title: 'อีเมลภายในองค์กร',
      goal: 'เปิด Mail Server ของโดเมน a.lab ที่ Server0 มีผู้ใช้ somsri และ somchai แล้วตั้งบัญชีที่ PC0 (somsri) และ PC1 (somchai) ให้ส่งหากันได้ โดยใช้ชื่อ mail.a.lab',
      hints: ['ดับเบิลคลิก Server0 แท็บอีเมล เปิดบริการ ใส่โดเมน a.lab แล้วเพิ่มผู้ใช้ทั้งสองคน', 'แท็บ DNS ของ Server0 ต้องมีชื่อ mail.a.lab ชี้ไปที่ 192.168.1.10', 'ที่ PC แต่ละเครื่อง แท็บอีเมล ใส่ที่อยู่เต็ม เช่น somsri@a.lab รหัสที่ตั้งไว้ และ Mail Server เป็น mail.a.lab'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -260, 90, '192.168.1.1', '', { dns: '192.168.1.10' }), pc('pc1', 'PC1', 0, 120, '192.168.1.2', '', { dns: '192.168.1.10' }), box('switch', 'sw0', 'Switch0', 0, -60),
          server('sv0', 'Server0', 260, 90, '192.168.1.10', '', { dns: '192.168.1.10', services: { dns: { on: true, records: [{ name: 'intra.a.lab', ip: '192.168.1.10' }] } } }),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sv0', 0, 'sw0', 2)],
      }),
      tasks: [
        ['PC0 และ PC1 ใช้บัญชี somsri@a.lab และ somchai@a.lab ผ่าน mail.a.lab', (c) => [['pc0', 'somsri@a.lab'], ['pc1', 'somchai@a.lab']].every(([id, address]) => Boolean(c.find(id)) && c.find(id).email && c.find(id).email.address === address && c.find(id).email.server === 'mail.a.lab')],
        ['somsri ส่งถึง somchai แล้วเปิดอ่านได้', (c) => c.mails('pc0', 'pc1')],
        ['somchai ส่งถึง somsri แล้วเปิดอ่านได้', (c) => c.mails('pc1', 'pc0')],
      ],
    },
    {
      id: 'mail-domains',
      title: 'อีเมลข้ามองค์กรด้วย MX',
      goal: 'สองบริษัทใช้ DNS กลางตัวเดียวกัน อีเมลภายในใช้ได้แล้วแต่ส่งข้ามบริษัทไม่ได้ เพิ่มระเบียน MX ให้ Mail Server ทั้งสองหากันเจอ',
      hints: ['ลองส่งจาก PC0 ไปหา somchai@b.lab แล้วกดรับจดหมาย จะมีจดหมายแจ้งกลับบอกเหตุผล', 'MX บอกว่าโดเมนหลัง @ ให้ส่งไปที่เครื่องไหน ถามได้ด้วย nslookup -type=mx b.lab', 'ที่ PublicDNS แท็บ DNS เพิ่ม MX สองรายการ: a.lab ไปที่ mail.a.lab และ b.lab ไปที่ mail.b.lab'],
      lab: () => {
        const mail = (domain, user) => ({ services: { mail: { on: true, domain, users: [{ name: user, secret: 'lab123' }] } }, dns: '192.168.9.10' });
        const account = (address, serverName) => ({ dns: '192.168.9.10', email: { address, secret: 'lab123', server: serverName } });
        return {
          devices: [
            pc('pc0', 'PC0', -400, 100, '192.168.1.1', '192.168.1.254', account('somsri@a.lab', 'mail.a.lab')), server('sv0', 'MailA', -230, 100, '192.168.1.10', '192.168.1.254', mail('a.lab', 'somsri')), box('switch', 'sw0', 'Switch0', -310, -50),
            box('router', 'r0', 'Router0', 0, -50, { ports: [lan('192.168.1.254'), lan('192.168.2.254'), lan('192.168.9.254')] }),
            server('sv2', 'PublicDNS', 0, 110, '192.168.9.10', '192.168.9.254', { dns: '192.168.9.10', services: { dns: { on: true, records: [{ name: 'mail.a.lab', ip: '192.168.1.10' }, { name: 'mail.b.lab', ip: '192.168.2.10' }] } } }),
            box('switch', 'sw1', 'Switch1', 310, -50), server('sv1', 'MailB', 230, 100, '192.168.2.10', '192.168.2.254', mail('b.lab', 'somchai')), pc('pc1', 'PC1', 400, 100, '192.168.2.1', '192.168.2.254', account('somchai@b.lab', 'mail.b.lab')),
          ],
          links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'sw1', 7), wire('r0', 2, 'sv2', 0), wire('sv1', 0, 'sw1', 0), wire('pc1', 0, 'sw1', 1)],
        };
      },
      tasks: [
        ['โดเมน a.lab และ b.lab มีระเบียน MX', async (c) => (await c.asks('pc0', 'a.lab', 'MX')).length > 0 && (await c.asks('pc0', 'b.lab', 'MX')).length > 0],
        ['PC0 ส่งอีเมลถึง PC1 ได้', (c) => c.mails('pc0', 'pc1')],
        ['PC1 ส่งอีเมลถึง PC0 ได้', (c) => c.mails('pc1', 'pc0')],
      ],
    },
    {
      id: 'ftp-files',
      title: 'FTP และสายข้อมูล',
      goal: 'เปิด FTP ที่ FileServer ให้ผู้ใช้ team รหัส lab123 โดย Router0 ยอมให้ PC0 ใช้ได้เฉพาะ FTP เท่านั้น เว็บของ FileServer ต้องยังเข้าไม่ได้',
      hints: ['ดับเบิลคลิก FileServer แท็บดูแลเครือข่าย หน้าไฟล์ เปิด FTP แล้วใส่ผู้ใช้และรหัส', 'FTP ใช้สองสาย: สายคำสั่งที่พอร์ต 21 และสายข้อมูลอีกพอร์ตที่ Server เลือกให้ ลอง ftp team@192.168.2.10 ls แล้วเปิดดูแพ็กเก็ต', 'Router0 ห้ามทุกอย่างไว้ ให้เพิ่มกฎ ACL ที่ยอมให้ FTP ผ่าน ชนิด ftp ครอบคลุมทั้งสองสาย'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -240, 80, '192.168.1.1', '192.168.1.254'), box('router', 'r0', 'Router0', 0, -60, { ports: [lan('192.168.1.254'), lan('192.168.2.254')], aclDefault: 'deny', aclStateful: true }),
          server('sv0', 'FileServer', 240, 80, '192.168.2.10', '192.168.2.254', { services: { web: { on: true, port: 80 }, files: { files: [{ name: 'report.txt', text: 'รายงานประจำเดือน' }] } } }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'sv0', 0)],
      }),
      tasks: [
        ['PC0 เข้า FTP ด้วยผู้ใช้ team แล้วเห็น report.txt', async (c) => ((await c.ftpNames('pc0', '192.168.2.10', 'team', 'lab123')) || []).includes('report.txt')],
        ['รหัสผิดเข้าไม่ได้', async (c) => (await c.ftpNames('pc0', '192.168.2.10', 'team', 'lab123')) !== null && (await c.ftpNames('pc0', '192.168.2.10', 'team', 'wrong')) === null],
        ['PC0 เปิดเว็บของ FileServer ไม่ได้ แต่บริการเว็บยังเปิดอยู่', async (c) => Boolean(c.find('pc0') && c.find('sv0') && c.find('sv0').ip && c.find('sv0').services.web.on) && !(await c.opens('pc0', 'sv0', c.find('sv0').services.web.port))],
      ],
    },
    {
      id: 'wifi-channel',
      title: 'Wi-Fi: ช่องสัญญาณชนกัน',
      goal: 'AP สามตัวใช้คลื่น 2.4 GHz และช่องทับกัน ข้อมูลจึงหาย จัดช่องใหม่ให้ไม่มีใครกวนกัน โดยยังใช้ 2.4 GHz ครบทั้งสามตัว',
      hints: ['ดับเบิลคลิก AP1 แท็บคลื่นและความปลอดภัย ดูตาราง “Wi-Fi อื่นที่คลื่นทับกัน”', 'คลื่น 2.4 GHz ช่องที่อยู่ใกล้กันจะทับกัน ช่องที่ไม่ทับกันเลยมีแค่ 1, 6 และ 11', 'ให้ AP ทั้งสามตัวใช้ช่อง 1, 6 และ 11 ตัวละช่อง แล้วลอง Ping หลายครั้งเทียบกับตอนแรก'],
      lab: () => {
        const ap = (id, name, x, channel) => box('ap', id, name, x, -40, { ssid: 'Office', password: 'netlab1234', radio: { band: '2.4', channel, power: 'high' } });
        const wifi = { ssid: 'Office', password: 'netlab1234' };
        return {
          devices: [
            box('switch', 'sw0', 'Switch0', 0, -200), server('sv0', 'Server0', 220, -200, '192.168.1.10'),
            ap('ap0', 'AP0', -230, 1), ap('ap1', 'AP1', 0, 3), ap('ap2', 'AP2', 230, 6),
            laptop('lt0', 'Laptop0', -110, 130, '192.168.1.1', '', { wifi }), laptop('lt1', 'Laptop1', 110, 130, '192.168.1.2', '', { wifi }),
          ],
          links: [wire('sv0', 0, 'sw0', 7), wire('ap0', 0, 'sw0', 0), wire('ap1', 0, 'sw0', 1), wire('ap2', 0, 'sw0', 2)],
        };
      },
      tasks: [
        ['AP ทั้งสามตัวยังปล่อย Wi-Fi ที่คลื่น 2.4 GHz', (c) => ['ap0', 'ap1', 'ap2'].every((id) => c.find(id) && c.find(id).ssid && c.find(id).radio.band === '2.4')],
        ['ช่องของ AP ทั้งสามตัวไม่ทับกัน', (c) => {
          const list = ['ap0', 'ap1', 'ap2'].map((id) => c.find(id));
          return list.every(Boolean) && list.every((a, i) => list.slice(i + 1).every((b) => Math.abs(a.air.channel - b.air.channel) >= 5));
        }],
        ['Laptop ทั้งสองเครื่องต่อ Wi-Fi โดยไม่มีข้อมูลหาย', (c) => ['lt0', 'lt1'].every((id) => {
          const link = c.find(id) && c.net.links.get(c.find(id).ports[0].link);
          return Boolean(link) && !link.loss;
        })],
        ['Laptop0 และ Laptop1 Ping ไป Server0 ได้', (c) => c.reachAll([['lt0', 'sv0'], ['lt1', 'sv0']])],
      ],
    },
    {
      id: 'wifi-wpa',
      title: 'Wi-Fi: WPA2 และ WPA3',
      goal: 'Wi-Fi ของร้านเปิดให้ใครก็เข้าได้ ตั้งรหัสผ่านและใช้ WPA3 กับเครื่องใหม่ โดยเครื่องรุ่นเก่าที่รองรับแค่ WPA2 ต้องยังเข้าได้',
      hints: ['ดับเบิลคลิก AP0 แท็บคลื่นและความปลอดภัย ลองเลือก WPA3 แล้วดูว่าเครื่องใดหลุด', 'OldLaptop รองรับถึงแค่ WPA2 แบบ WPA2/WPA3 ให้แต่ละเครื่องใช้แบบที่ดีที่สุดที่ตัวเองรองรับ', 'เมื่อตั้งรหัสที่ AP0 แล้ว ต้องใส่รหัสเดียวกันที่ Laptop ทั้งสองเครื่องด้วย'],
      lab: () => ({
        devices: [
          server('sv0', 'Server0', -200, -120, '192.168.1.10'), box('ap', 'ap0', 'AP0', 40, -120, { ssid: 'Shop', password: '' }),
          laptop('lt0', 'NewLaptop', -60, 90, '192.168.1.1', '', { wifi: { ssid: 'Shop', password: '' } }), laptop('lt1', 'OldLaptop', 140, 90, '192.168.1.2', '', { wifi: { ssid: 'Shop', password: '', wpa: 'wpa2' } }),
        ],
        links: [wire('sv0', 0, 'ap0', 0)],
      }),
      tasks: [
        ['Wi-Fi ของ AP0 ใช้ WPA2/WPA3 และมีรหัสผ่าน', (c) => Boolean(c.find('ap0') && NL.Wifi.securityOf(c.find('ap0')) === 'wpa2-wpa3' && c.find('ap0').password)],
        ['NewLaptop Ping ไป Server0 ได้', (c) => c.reach('lt0', 'sv0')],
        ['OldLaptop Ping ไป Server0 ได้ โดยยังเป็นรุ่นที่รองรับแค่ WPA2', async (c) => Boolean(c.find('lt1') && c.find('lt1').wifi.wpa === 'wpa2') && c.reach('lt1', 'sv0')],
      ],
    },
    {
      id: 'wifi-8021x',
      title: 'Wi-Fi: เข้าด้วยชื่อของแต่ละคน (802.1X)',
      goal: 'เลิกใช้รหัส Wi-Fi ร่วมกัน ให้ AP0 ถาม RadiusServer ว่าใครเข้าได้ somchai (รหัส lab123) ที่ Laptop0 ต้องเข้าได้ ส่วน Laptop1 ที่ไม่มีชื่อในระบบต้องเข้าไม่ได้',
      hints: ['RadiusServer เปิดบริการ AAA และมีผู้ใช้ somchai ไว้แล้ว กุญแจร่วมคือ lab-key', 'AP0 ต้องมี IP ของตัวเองจึงจะถาม RadiusServer ได้ ตั้งที่แท็บ IP และตัวควบคุม เช่น 192.168.1.21', 'ที่แท็บคลื่นและความปลอดภัยเลือก WPA2 Enterprise แล้วใส่ IP ของ RadiusServer กับกุญแจร่วม จากนั้นใส่ชื่อผู้ใช้และรหัสที่ Laptop0'],
      lab: () => ({
        devices: [
          server('sv0', 'RadiusServer', -220, -120, '192.168.1.10', '', { services: { aaa: { on: true, key: 'lab-key', users: [{ name: 'somchai', secret: 'lab123', level: 1 }] } } }),
          box('ap', 'ap0', 'AP0', 40, -120, { ssid: 'Company', password: 'netlab1234' }),
          laptop('lt0', 'Laptop0', -60, 90, '192.168.1.1', '', { wifi: { ssid: 'Company', password: 'netlab1234' } }), laptop('lt1', 'Laptop1', 140, 90, '192.168.1.2', '', { wifi: { ssid: 'Company', password: 'netlab1234' } }),
        ],
        links: [wire('sv0', 0, 'ap0', 0)],
      }),
      tasks: [
        ['Wi-Fi ของ AP0 ใช้ 802.1X', (c) => Boolean(c.find('ap0') && NL.Wifi.SECURITY[NL.Wifi.securityOf(c.find('ap0'))].login)],
        ['Laptop0 เข้าด้วยชื่อ somchai แล้ว Ping ไป RadiusServer ได้', async (c) => Boolean(c.find('lt0') && c.find('lt0').wifi.user === 'somchai') && c.reach('lt0', 'sv0')],
        ['Laptop1 ยังเลือก Wi-Fi นี้อยู่ แต่เข้าไม่ได้', async (c) => {
          const [a, b, ap] = [c.find('lt0'), c.find('lt1'), c.find('ap0')];
          return Boolean(a && b && ap && b.wifi.ssid === ap.ssid && c.net.wifiStatus(a).ok && !c.net.wifiStatus(b).ok);
        }],
      ],
    },
    {
      id: 'wifi-controller',
      title: 'Wi-Fi: ตั้งค่าที่เดียวด้วยตัวควบคุม AP',
      goal: 'ให้ AP ทั้งสองตัวรับค่าจาก WLC0 และปล่อย Wi-Fi ชื่อ Campus รหัส netlab1234 เหมือนกัน เพื่อให้ Laptop0 และ Laptop1 ใช้งานได้',
      hints: ['ดับเบิลคลิก WLC0 แท็บควบคุม AP เปิดบริการ แล้วตั้งชื่อ Wi-Fi ความปลอดภัย WPA2 และรหัสผ่าน', 'AP แต่ละตัวต้องมี IP วงเดียวกับ WLC0 (192.168.1.5) และห้ามซ้ำกัน เช่น 192.168.1.21 และ 192.168.1.22', 'ตั้งที่ AP แท็บ IP และตัวควบคุม โดยใส่ IP ของตัวควบคุมเป็น 192.168.1.5'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', 0, -180), server('wlc', 'WLC0', -230, -180, '192.168.1.5', '', { model: 'wlc' }), server('sv0', 'Server0', 230, -180, '192.168.1.10'),
          box('ap', 'ap0', 'AP0', -200, 0), box('ap', 'ap1', 'AP1', 200, 0),
          laptop('lt0', 'Laptop0', -200, 150, '192.168.1.1', '', { wifi: { ssid: 'Campus', password: 'netlab1234' } }), laptop('lt1', 'Laptop1', 200, 150, '192.168.1.2', '', { wifi: { ssid: 'Campus', password: 'netlab1234' } }),
        ],
        links: [wire('wlc', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('ap0', 0, 'sw0', 2), wire('ap1', 0, 'sw0', 3)],
      }),
      tasks: [
        ['AP0 และ AP1 รับค่าจาก WLC0 แล้ว', (c) => ['ap0', 'ap1'].every((id) => c.find(id) && (c.net.joinStatus(c.find(id)) || {}).ok)],
        ['AP ทั้งสองตัวปล่อย Wi-Fi ชื่อ Campus ที่มีรหัสผ่าน', (c) => ['ap0', 'ap1'].every((id) => c.find(id) && c.find(id).ssid === 'Campus' && c.find(id).password)],
        ['Laptop0 และ Laptop1 Ping ไป Server0 ได้', (c) => c.reachAll([['lt0', 'sv0'], ['lt1', 'sv0']])],
      ],
    },
    {
      id: 'wifi-home',
      title: 'Router ที่มี Wi-Fi ในตัว',
      goal: 'ตั้ง WiFiRouter0 ให้เหมือนเราเตอร์ที่บ้าน: Wi-Fi มีรหัสผ่าน แจก IP ให้ Laptop0 และให้ออกไปถึง WebServer ผ่าน NAT ได้ ส่วน ISP ห้ามเพิ่มเส้นทาง',
      hints: ['ดับเบิลคลิก WiFiRouter0 แท็บ Wi-Fi เลือกความปลอดภัยและตั้งรหัสผ่าน แล้วใส่ชื่อกับรหัสเดียวกันที่ Laptop0', 'Laptop0 ขอ IP เองเมื่อเข้า Wi-Fi ได้ โดย Router แจกจากวง 192.168.50.0/24', 'ISP ไม่รู้จักวงในบ้าน จึงต้องใช้ NAT: ให้ wlan1 เป็น Inside และ lan1 เป็น Outside'],
      lab: () => {
        const router = NL.modelData('wifirouter');
        return {
          devices: [
            laptop('lt0', 'Laptop0', -300, 80, '', '', { dhcp: true }),
            box('router', 'r0', 'WiFiRouter0', -150, -60, { ...router, routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }], ports: [lan('203.0.113.2'), {}, {}, {}, lan('192.168.50.1')] }),
            box('router', 'r1', 'ISP', 100, -60, { ports: [lan('203.0.113.1'), lan('198.51.100.1')] }), server('sv0', 'WebServer', 300, 80, '198.51.100.10', '198.51.100.1', { services: { web: { on: true, port: 80 } } }),
          ],
          links: [wire('r0', 0, 'r1', 0), wire('r1', 1, 'sv0', 0)],
        };
      },
      tasks: [
        ['Wi-Fi ของ WiFiRouter0 มีรหัสผ่าน', (c) => Boolean(c.find('r0') && NL.Wifi.hasRadio(c.find('r0')) && NL.Wifi.securityOf(c.find('r0')) !== 'open' && c.find('r0').password)],
        ['Laptop0 ได้ IP ทาง Wi-Fi จาก WiFiRouter0', (c) => c.leased('lt0') && c.net.wifiStatus(c.find('lt0')).ok],
        ['Laptop0 เปิดเว็บของ WebServer ได้', (c) => c.opens('lt0', 'sv0', 80)],
        ['ISP ไม่มีเส้นทางไปวงในบ้าน', (c) => Boolean(c.find('r1')) && c.find('r1').routes.length === 0],
      ],
    },
    {
      id: 'eigrp-start',
      title: 'EIGRP เลือกทางที่เร็วกว่า',
      goal: 'ให้ Router ทั้งสามตัวแลกเส้นทางด้วย EIGRP AS 100 แล้ว PC0 ไปหา PC1 ได้โดยอ้อมทาง Router2 เพราะสายตรงระหว่าง Router0 กับ Router1 เร็วแค่ 10 Mbps ห้ามเพิ่ม Static Route',
      hints: ['แท็บตาราง Routing เลือก EIGRP ที่ Router0 และ Router2 ส่วนเลข AS อยู่ในแท็บย่อยโปรโตคอลรายพอร์ต', 'Router1 เปิด EIGRP อยู่แล้ว แต่เลข AS ไม่ตรงกับที่ต้องการ', 'EIGRP คิด Metric จากความเร็วที่ช้าที่สุดตลอดทาง จึงยอมอ้อมถ้าสายเร็วกว่า ดูได้ด้วย show ip eigrp topology'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -360, 110, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 360, 110, '192.168.3.1', '192.168.3.254'),
          box('router', 'r0', 'Router0', -190, 20, { ports: [lan('192.168.1.254'), lan('10.0.1.1', { speed: 10 }), lan('10.0.2.1')] }),
          box('router', 'r1', 'Router1', 190, 20, { routing: 'eigrp', rt: { as: 200 }, ports: [lan('192.168.3.254'), lan('10.0.1.2', { speed: 10 }), lan('10.0.3.1')] }),
          box('router', 'r2', 'Router2', 0, -160, { ports: [lan('10.0.2.2'), lan('10.0.3.2')] }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 1), wire('r0', 2, 'r2', 0), wire('r2', 1, 'r1', 2), wire('r1', 0, 'pc1', 0)],
      }),
      tasks: [
        ['Router ทั้งสามตัวใช้ EIGRP AS 100', (c) => ['r0', 'r1', 'r2'].every((id) => c.find(id) && c.find(id).routing === 'eigrp' && c.find(id).rt.as === 100)],
        ['Router0 ไปวง 192.168.3.0/24 ทาง Router2', (c) => Boolean(c.find('r0')) && c.net.routingTable(c.find('r0')).some((x) => x.best && x.kind === 'eigrp' && x.dest === '192.168.3.0' && x.via === '10.0.2.2')],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
        ['ไม่มี Static Route', (c) => c.all('router').every((d) => !d.routes.length)],
      ],
    },
    {
      id: 'redistribute',
      title: 'เชื่อม OSPF กับ RIP',
      goal: 'สำนักงานใหญ่ใช้ OSPF ส่วนสาขาเก่าใช้ RIP และมี Border อยู่ตรงกลาง ตั้ง Border ให้แลกเส้นทางระหว่างสองฝั่ง ให้ PC0 กับ PC1 คุยกันได้ โดยไม่แก้ HQ และ Branch',
      hints: ['Border ใช้ OSPF ทั้งเครื่อง แต่ lan2 ต้องคุย RIP กับ Branch ตั้งที่แท็บย่อยโปรโตคอลรายพอร์ต', 'แท็บย่อยแลกและรวมเส้นทาง: ต้องนำ RIP เข้า OSPF และนำ OSPF เข้า RIP ครบทั้งสองทิศทาง'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -380, 100, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 380, 100, '192.168.2.1', '192.168.2.254'),
          box('router', 'hq', 'HQ', -210, -50, { routing: 'ospf', ports: [lan('192.168.1.254'), lan('10.0.1.1')] }),
          box('router', 'mid', 'Border', 0, -50, { routing: 'ospf', ports: [lan('10.0.1.2'), lan('10.0.2.1')] }),
          box('router', 'br', 'Branch', 210, -50, { routing: 'rip', ports: [lan('192.168.2.254'), lan('10.0.2.2')] }),
        ],
        links: [wire('pc0', 0, 'hq', 0), wire('hq', 1, 'mid', 0), wire('mid', 1, 'br', 1), wire('br', 0, 'pc1', 0)],
      }),
      tasks: [
        ['Border เป็นเพื่อนบ้านกับทั้ง HQ และ Branch', (c) => Boolean(c.find('mid')) && ['hq', 'br'].every((id) => c.find('mid').neighbors.some((x) => x.id === id))],
        ['HQ รู้จักวง 192.168.2.0/24 จากนอก OSPF', (c) => Boolean(c.find('hq')) && c.net.routingTable(c.find('hq')).some((x) => x.best && x.kind === 'ospf' && x.ext && x.dest === '192.168.2.0')],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
        ['HQ ยังใช้ OSPF, Branch ยังใช้ RIP และไม่มี Static Route', (c) => Boolean(c.find('hq') && c.find('br')) && c.find('hq').routing === 'ospf' && c.find('br').routing === 'rip' && c.all('router').every((d) => !d.routes.length)],
      ],
    },
    {
      id: 'ospf-dr',
      title: 'OSPF: เลือก DR และใส่รหัสยืนยัน',
      goal: 'Router สามตัวต่อผ่าน Switch ตัวเดียวกัน ให้ Core เป็น DR เสมอ ให้ BranchC ไม่มีวันเป็น DR และใช้รหัสยืนยัน lab-ospf ให้ครบทุกตัวบนวง 10.0.0.0/24',
      hints: ['แท็บตาราง Routing แล้วเลือกโปรโตคอลรายพอร์ต: Priority มากกว่าได้เป็น DR ส่วน 0 แปลว่าไม่ลงเลือก', 'รหัสยืนยันต้องตรงกันทุกตัวในวงเดียวกัน ระหว่างที่ยังใส่ไม่ครบ ตัวที่ไม่ตรงจะหลุดจากเพื่อนบ้านก่อน'],
      lab: () => ({
        devices: [
          box('switch', 'sw0', 'Switch0', 0, -40),
          pc('pc0', 'PC0', -360, -150, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 360, -150, '192.168.2.1', '192.168.2.254'),
          box('router', 'r0', 'Core', -190, -150, { routing: 'ospf', ports: [lan('10.0.0.1'), lan('192.168.1.254')] }),
          box('router', 'r1', 'BranchB', 190, -150, { routing: 'ospf', ports: [lan('10.0.0.2'), lan('192.168.2.254')] }),
          box('router', 'r2', 'BranchC', 0, 120, { routing: 'ospf', ports: [lan('10.0.0.3'), lan('192.168.3.254')] }),
        ],
        links: [wire('pc0', 0, 'r0', 1), wire('pc1', 0, 'r1', 1), wire('r0', 0, 'sw0', 0), wire('r1', 0, 'sw0', 1), wire('r2', 0, 'sw0', 2)],
      }),
      tasks: [
        ['Core เป็น DR ของวง 10.0.0.0/24', (c) => Boolean(c.find('r1')) && c.find('r1').seats.some((x) => x.dr === 'r0') && c.find('r1').neighbors.some((x) => x.id === 'r0')],
        ['BranchC ตั้ง Priority เป็น 0', (c) => Boolean(c.find('r2')) && c.find('r2').ports[0].ospfPriority === 0],
        ['ทุกตัวใช้รหัสยืนยัน lab-ospf และเป็นเพื่อนบ้านกันครบ', (c) => ['r0', 'r1', 'r2'].every((id) => c.find(id) && c.find(id).ports[0].ospfKey === 'lab-ospf' && c.find(id).neighbors.length === 2)],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'ospf-stub',
      title: 'OSPF: ลดตารางของสาขาด้วย Stub Area',
      goal: 'Branch อยู่ใน Area 1 และมีทางออกทางเดียวคือ ABR ตั้ง Area 1 เป็น Totally Stub ให้ Branch เหลือแค่ Default Route จาก OSPF แต่ยังไปหา PC1 และ WebServer ได้',
      hints: ['ตั้ง Area 1 เป็น Stub ที่ทั้ง ABR และ Branch ถ้าตั้งฝั่งเดียวจะเลิกเป็นเพื่อนบ้านกัน', 'แบบ Totally Stub ต้องเลือกที่ ABR เพราะ ABR เป็นคนตัดวงของ Area อื่นออก', 'คำสั่งคือ area 1 stub no-summary ในหมวด router ospf 1'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -400, 100, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 60, 120, '192.168.2.1', '192.168.2.254'),
          box('router', 'br', 'Branch', -240, -50, { routing: 'ospf', ports: [lan('192.168.1.254', { area: 1 }), lan('10.0.1.2', { area: 1 })] }),
          box('router', 'abr', 'ABR', -80, -50, { routing: 'ospf', ports: [lan('10.0.1.1', { area: 1 }), lan('10.0.2.1')] }),
          box('router', 'edge', 'Edge', 100, -50, { routing: 'ospf', ports: [lan('10.0.2.2'), lan('192.168.2.254'), lan('203.0.113.2')], routes: [{ dest: '198.51.100.0', mask: MASK, via: '203.0.113.1' }], rt: { redistribute: [{ from: 'static', to: 'ospf' }] } }),
          box('router', 'isp', 'ISP', 260, -50, { ports: [lan('203.0.113.1'), lan('198.51.100.1')], routes: [{ dest: '192.168.0.0', mask: '255.255.0.0', via: '203.0.113.2' }] }),
          server('sv0', 'WebServer', 400, 100, '198.51.100.10', '198.51.100.1'),
        ],
        links: [wire('pc0', 0, 'br', 0), wire('br', 1, 'abr', 0), wire('abr', 1, 'edge', 0), wire('edge', 1, 'pc1', 0), wire('edge', 2, 'isp', 0), wire('isp', 1, 'sv0', 0)],
      }),
      tasks: [
        ['Branch กับ ABR เป็นเพื่อนบ้านกันใน Area 1', (c) => Boolean(c.find('br') && c.find('abr')) && c.find('br').ports[1].area === 1 && c.find('br').neighbors.some((x) => x.id === 'abr')],
        ['Branch ได้จาก OSPF แค่ Default Route', (c) => {
          const rows = c.find('br') ? c.net.routingTable(c.find('br')).filter((x) => x.kind === 'ospf') : [];
          return rows.length === 1 && rows[0].dest === '0.0.0.0' && rows[0].best;
        }],
        ['PC0 Ping ไป PC1 และ WebServer ได้', (c) => c.reachAll([['pc0', 'pc1'], ['pc0', 'sv0']])],
        ['Branch ไม่มี Static Route', (c) => Boolean(c.find('br')) && !c.find('br').routes.length],
      ],
    },
    {
      id: 'route-summary',
      title: 'รวมหลายวงเป็นวงเดียว',
      goal: 'Branch มีวง 10.1.0.0/24 ถึง 10.1.3.0/24 ให้ประกาศไปหา HQ เป็นวงเดียวคือ 10.1.0.0/22 โดย PC0 ยัง Ping ไป PC1 ได้',
      hints: ['ตั้งที่ Branch แท็บตาราง Routing เลือกแลกและรวมเส้นทาง แล้วรวมวงที่ประกาศออกทาง lan1', 'สี่วงติดกันที่เริ่มที่ 10.1.0.0 รวมกันได้พอดีเป็น /22 หรือ 255.255.252.0', 'คำสั่งคือ ip summary-address 10.1.0.0 255.255.252.0 ที่ interface lan1'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -360, 90, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 340, 90, '10.1.2.10', '10.1.2.1'),
          box('router', 'hq', 'HQ', -190, -50, { routing: 'eigrp', ports: [lan('10.0.0.1'), lan('192.168.1.254')] }),
          box('router', 'br', 'Branch', 30, -50, { routing: 'eigrp', ports: [lan('10.0.0.2'), lan('10.1.0.1', { subs: [10, 20, 30].map((vlan, i) => ({ vlan, ip: `10.1.${i + 1}.1`, mask: MASK, helper: '', nat: '' })) })] }),
          box('switch', 'sw0', 'Switch0', 200, -50, { ports: [{ vlan: 20 }, {}, {}, {}, {}, {}, {}, { mode: 'trunk' }] }),
        ],
        links: [wire('pc0', 0, 'hq', 1), wire('hq', 0, 'br', 0), wire('br', 1, 'sw0', 7), wire('pc1', 0, 'sw0', 0)],
      }),
      tasks: [
        ['HQ ได้วง 10.1.0.0/22 จาก Branch', (c) => Boolean(c.find('hq')) && c.net.routingTable(c.find('hq')).some((x) => x.kind === 'eigrp' && x.best && x.dest === '10.1.0.0' && x.mask === '255.255.252.0')],
        ['HQ ไม่เห็นวงย่อยของ Branch แล้ว', (c) => Boolean(c.find('hq')) && c.find('hq').neighbors.length > 0 && !c.net.routingTable(c.find('hq')).some((x) => x.kind === 'eigrp' && x.dest.startsWith('10.1.') && x.mask === MASK)],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
      ],
    },
    {
      id: 'policy-route',
      title: 'แยกทางออกตามเครื่อง',
      goal: 'ทั้งบริษัทออกทาง FastISP อยู่แล้ว ให้เฉพาะ GuestPC (192.168.2.0/24) ไปหา WebServer ทาง SlowISP แทน ส่วน StaffPC ยังใช้ FastISP เหมือนเดิม',
      hints: ['ตาราง Routing ดูแค่ปลายทาง จึงแยกตามต้นทางไม่ได้ ใช้แท็บย่อยเส้นทางตามเงื่อนไขของ Office', 'ใส่ต้นทาง 192.168.2.0/24 และส่งต่อไปที่ IP ของ SlowISP คือ 10.0.2.2', 'ใช้ tracert 198.51.100.10 ที่ GuestPC เพื่อดูทางที่ผ่าน'],
      lab: () => ({
        devices: [
          pc('pc0', 'StaffPC', -400, -120, '192.168.1.1', '192.168.1.254'), pc('pc1', 'GuestPC', -400, 90, '192.168.2.1', '192.168.2.254'),
          box('router', 'r0', 'Office', -210, -20, { ports: [lan('192.168.1.254'), lan('192.168.2.254'), lan('10.0.1.1'), lan('10.0.2.1')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '10.0.1.2' }] }),
          box('router', 'fast', 'FastISP', 0, -140, { ports: [lan('10.0.1.2'), lan('10.0.3.1')], routes: [{ dest: '198.51.100.0', mask: MASK, via: '10.0.3.2' }, { dest: '192.168.0.0', mask: '255.255.0.0', via: '10.0.1.1' }] }),
          box('router', 'slow', 'SlowISP', 0, 100, { ports: [lan('10.0.2.2'), lan('10.0.4.1')], routes: [{ dest: '198.51.100.0', mask: MASK, via: '10.0.4.2' }, { dest: '192.168.0.0', mask: '255.255.0.0', via: '10.0.2.1' }] }),
          box('router', 'far', 'WebRouter', 210, -20, { ports: [lan('10.0.3.2'), lan('10.0.4.2'), lan('198.51.100.1')], routes: [{ dest: '192.168.0.0', mask: '255.255.0.0', via: '10.0.3.1' }] }),
          server('sv0', 'WebServer', 390, -20, '198.51.100.10', '198.51.100.1'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('pc1', 0, 'r0', 1), wire('r0', 2, 'fast', 0), wire('r0', 3, 'slow', 0), wire('fast', 1, 'far', 0), wire('slow', 1, 'far', 1), wire('far', 2, 'sv0', 0)],
      }),
      tasks: [
        ['GuestPC ไปหา WebServer ทาง SlowISP', (c) => passes(c, 'pc1', 'sv0', 'slow', 'fast')],
        ['StaffPC ยังไปหา WebServer ทาง FastISP', (c) => passes(c, 'pc0', 'sv0', 'fast', 'slow')],
        ['Default Route ของ Office ยังเป็น FastISP', (c) => Boolean(c.find('r0')) && c.net.routingTable(c.find('r0')).some((x) => x.best && x.dest === '0.0.0.0' && x.via === '10.0.1.2')],
      ],
    },
    {
      id: 'gre-site',
      title: 'เชื่อมสองสาขาด้วยอุโมงค์ GRE',
      goal: 'BranchA และ BranchB ต่ออินเทอร์เน็ตอยู่แล้ว สร้างอุโมงค์ GRE ระหว่างกัน แล้วให้ PC0 กับ PC1 คุยกันผ่านอุโมงค์ โดย ISP ต้องไม่รู้จักวงภายใน',
      hints: ['แท็บ VPN เลือก GRE Tunnel: ออกทาง lan2 ปลายอุโมงค์คือ IP lan2 ของอีกสาขา', 'IP ในอุโมงค์สองฝั่งต้องอยู่วงเดียวกัน เช่น 172.16.0.1/30 กับ 172.16.0.2/30', 'อุโมงค์ขึ้นแล้วยังต้องบอกทาง: เพิ่ม Static Route ไปวงของอีกสาขาโดยใช้ IP ในอุโมงค์ของอีกฝั่งเป็น Next Hop หรือเปิด OSPF ที่ทั้งสองสาขา'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -430, 100, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 430, 100, '192.168.2.1', '192.168.2.254'),
          box('router', 'r0', 'BranchA', -260, -50, { ports: [lan('192.168.1.254'), lan('203.0.113.2')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }] }),
          box('router', 'isp', 'ISP', 0, -50, { ports: [lan('203.0.113.1'), lan('198.51.100.1')] }),
          box('router', 'r1', 'BranchB', 260, -50, { ports: [lan('192.168.2.254'), lan('198.51.100.2')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '198.51.100.1' }] }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'isp', 0), wire('isp', 1, 'r1', 1), wire('r1', 0, 'pc1', 0)],
      }),
      tasks: [
        ['อุโมงค์ GRE ระหว่าง BranchA กับ BranchB เชื่อมต่อแล้ว', (c) => ['r0', 'r1'].every((id) => c.find(id) && c.find(id).rt.tunnels.some((x) => c.net.tunnelState(c.find(id), x.id).peer))],
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
        ['ISP ไม่มีเส้นทางไปวงภายใน', (c) => Boolean(c.find('isp')) && !c.net.routingTable(c.find('isp')).some((x) => x.kind !== 'connected')],
      ],
    },
    {
      id: 'sla-backup',
      title: 'สลับไปทางสำรองเองด้วย IP SLA',
      goal: 'Office ใช้ MainISP เป็นหลักและมี BackupISP สำรองไว้ (Distance 200) แต่ถ้าเน็ตเสียหลัง MainISP พอร์ตของ Office ยังติดอยู่ จึงไม่สลับ ตั้ง IP SLA ตรวจ 10.0.3.2 แล้วให้เส้นทางหลักหยุดใช้เองเมื่อตรวจไม่ผ่าน',
      hints: ['แท็บตาราง Routing เลือกเส้นทางตามเงื่อนไข แล้วเพิ่ม IP SLA เลข 1 ตรวจ 10.0.3.2', 'ลบ Default Route ไป 10.0.1.2 แล้วเพิ่มใหม่โดยเลือกใช้เมื่อ IP SLA 1 ผ่าน', 'ลองลบสายระหว่าง MainISP กับ WebRouter แล้ว Ping อีกครั้ง จากนั้นกด Undo เพื่อต่อกลับ'],
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -390, -20, '192.168.1.1', '192.168.1.254'),
          box('router', 'r0', 'Office', -210, -20, { ports: [lan('192.168.1.254'), lan('10.0.1.1'), lan('10.0.2.1')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '10.0.1.2' }, { dest: '0.0.0.0', mask: '0.0.0.0', via: '10.0.2.2', distance: 200 }] }),
          box('router', 'main', 'MainISP', 0, -140, { ports: [lan('10.0.1.2'), lan('10.0.3.1')], routes: [{ dest: '198.51.100.0', mask: MASK, via: '10.0.3.2' }, { dest: '192.168.1.0', mask: MASK, via: '10.0.1.1' }] }),
          box('router', 'back', 'BackupISP', 0, 100, { ports: [lan('10.0.2.2'), lan('10.0.4.1')], routes: [{ dest: '198.51.100.0', mask: MASK, via: '10.0.4.2' }, { dest: '192.168.1.0', mask: MASK, via: '10.0.2.1' }] }),
          box('router', 'far', 'WebRouter', 210, -20, { ports: [lan('10.0.3.2'), lan('10.0.4.2'), lan('198.51.100.1')], routes: [{ dest: '192.168.1.0', mask: MASK, via: '10.0.3.1' }, { dest: '192.168.1.0', mask: MASK, via: '10.0.4.1', distance: 200 }, { dest: '10.0.1.0', mask: MASK, via: '10.0.3.1' }] }),
          server('sv0', 'WebServer', 390, -20, '198.51.100.10', '198.51.100.1'),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'main', 0), wire('r0', 2, 'back', 0), wire('main', 1, 'far', 0), wire('back', 1, 'far', 1), wire('far', 2, 'sv0', 0)],
      }),
      tasks: [
        ['เส้นทางหลักของ Office ใช้ IP SLA ที่ตรวจ 10.0.3.2', (c) => {
          const dev = c.find('r0');
          const main = dev && dev.routes.find((x) => x.dest === '0.0.0.0' && x.via === '10.0.1.2');
          return Boolean(main && main.track) && dev.rt.slas.some((x) => x.id === main.track && x.target === '10.0.3.2');
        }],
        ['ตอนปกติ PC0 ไปหา WebServer ทาง MainISP', (c) => passes(c, 'pc0', 'sv0', 'main', 'back')],
        ['ถ้าสายหลัง MainISP ขาด PC0 ยังไปหา WebServer ได้', (c) => {
          const link = c.find('main') && c.find('main').ports[1].link;
          if (link) c.net.removeLink(link);
          return passes(c, 'pc0', 'sv0', 'back', 'main');
        }],
      ],
    },
    {
      id: 'rack-mount',
      title: 'จัดอุปกรณ์เข้าตู้',
      goal: 'ห้อง Server มีตู้ว่างหนึ่งใบ นำ Router0, Switch0 และ Server0 เข้าตู้ A แล้วใช้ความยาวสายตามแปลนกับสายทุกเส้น โดยทุกเครื่องยังคุยกันได้',
      hints: ['เปิดแท็บตรวจสอบ เลือก “อาคารและตู้” แล้วไปที่ “หน้าตู้” กดชื่ออุปกรณ์เพื่อใส่ตู้', 'ไปที่ “ความยาวสาย” แล้วกด “ใช้ความยาวจากแปลน” ถ้าย้ายของอีกครั้งต้องกดใหม่'],
      lab: () => ({
        devices: [
          room('room0', 'ห้อง Server', 1, 2, 2, 8, 6), room('room1', 'ห้องทำงาน', 1, 11, 2, 16, 8), rack('rack0', 'ตู้ A', 1, 4, 5, 12),
          box('router', 'r0', 'Router0', -200, -120, { ports: [lan('192.168.1.254')] }), box('switch', 'sw0', 'Switch0', 0, -120), server('sv0', 'Server0', 200, -120, '192.168.1.10', '192.168.1.254'),
          pc('pc0', 'PC0', -120, 80, '192.168.1.1', '192.168.1.254', { place: { floor: 1, x: 14, y: 6 } }), pc('pc1', 'PC1', 120, 80, '192.168.1.2', '192.168.1.254', { place: { floor: 1, x: 22, y: 6 } }),
        ],
        links: [wire('r0', 0, 'sw0', 7), wire('sv0', 0, 'sw0', 6), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1)],
      }),
      tasks: [
        ['Router0, Switch0 และ Server0 อยู่ในตู้ใบเดียวกัน', (c) => {
          const at = ['r0', 'sw0', 'sv0'].map((id) => NL.Site.placeOf(c.net, c.find(id)));
          return at.every((x) => x && x.rack && x.rack === at[0].rack);
        }],
        ['PC0 และ PC1 ยังอยู่ในห้องทำงาน', (c) => ['pc0', 'pc1'].every((id) => inRoom(c, id, 'ห้องทำงาน'))],
        ['สายทุกเส้นยาวตามแปลน', plannedCables],
        ['PC0 และ PC1 Ping ไป Server0 ได้', (c) => c.reachAll([['pc0', 'sv0'], ['pc1', 'sv0']])],
      ],
    },
    {
      id: 'cable-plan',
      title: 'สายยาวเกิน 100 เมตรในอาคาร',
      goal: 'ห้องฝ่ายผลิตอยู่ไกลจากห้อง Server เกิน 100 เมตร สายทองแดงจึงใช้ไม่ได้ นำ Switch1 ที่เตรียมไว้ไปใส่ตู้ B ในห้องฝ่ายผลิต ต่อ PC0 และ PC1 เข้ากับ Switch1 แล้วเดินไฟเบอร์กลับไปที่ Switch0',
      hints: ['เปิด “อาคารและตู้” แท็บความยาวสาย จะเห็นว่าสายของ PC ยาวเกิน 100 เมตร แล้วไปที่หน้าตู้ เลือกตู้ B เพื่อใส่ Switch1', 'กลับมาที่ผัง ลบสายของ PC0 และ PC1 แล้วเดินสายใหม่เข้า Switch1 และจาก Switch1 ไป Switch0', 'เปิดความยาวสายอีกครั้ง ติ๊กเปลี่ยนเป็นไฟเบอร์ แล้วกดใช้ความยาวจากแปลน'],
      lab: () => ({
        devices: [
          room('room0', 'ห้อง Server', 1, 2, 2, 8, 6), room('room1', 'ฝ่ายผลิต', 1, 104, 2, 14, 10), rack('rack0', 'ตู้ A', 1, 4, 5, 24), rack('rack1', 'ตู้ B', 1, 106, 5, 12),
          server('sv0', 'Server0', -300, -60, '192.168.1.10', '', { place: { rack: 'rack0', u: 20 } }), box('switch', 'sw0', 'Switch0', -120, -60, { place: { rack: 'rack0', u: 24 } }), box('switch', 'sw1', 'Switch1', 120, -60),
          pc('pc0', 'PC0', 40, 130, '192.168.1.1', '', { place: { floor: 1, x: 110, y: 5 } }), pc('pc1', 'PC1', 220, 130, '192.168.1.2', '', { place: { floor: 1, x: 114, y: 5 } }),
        ],
        links: [{ ...wire('sv0', 0, 'sw0', 7), length: 2 }, { ...wire('pc0', 0, 'sw0', 0), length: 112 }, { ...wire('pc1', 0, 'sw0', 1), length: 116 }],
      }),
      tasks: [
        ['Switch1 อยู่ในห้องฝ่ายผลิต', (c) => inRoom(c, 'sw1', 'ฝ่ายผลิต')],
        ['PC0, PC1 และ Server0 ยังอยู่ห้องเดิม', (c) => inRoom(c, 'pc0', 'ฝ่ายผลิต') && inRoom(c, 'pc1', 'ฝ่ายผลิต') && inRoom(c, 'sv0', 'ห้อง Server')],
        ['สายทุกเส้นยาวตามแปลน และไม่มีเส้นที่ทำให้ข้อมูลเสีย', (c) => plannedCables(c) && [...c.net.links.values()].every((l) => l.wireless || (!l.loss && !l.state.fault && !l.state.flaw))],
        ['PC0 และ PC1 Ping ไป Server0 ได้', (c) => c.reachAll([['pc0', 'sv0'], ['pc1', 'sv0']])],
      ],
    },
    {
      id: 'floor-move',
      title: 'ย้ายแผนกขึ้นชั้น 3',
      goal: 'ฝ่ายขายย้ายจากชั้น 1 ขึ้นชั้น 3 สร้างห้องและตู้ที่ชั้น 3 นำ Switch1 เข้าตู้นั้น วาง Sales1 กับ Sales2 ในชั้นเดียวกัน แล้วปรับความยาวสายให้ตรงของจริง',
      hints: ['ในแปลนชั้น กด “+ ชั้น” จนมีชั้น 3 แล้วเพิ่มห้องและเพิ่มตู้', 'เลือก Sales1 ที่ชั้น 1 แล้วกดเอาออก จะไปอยู่ในรายการที่ยังไม่ได้วาง จากนั้นเปิดชั้น 3 แล้วกดชื่อเพื่อวาง', 'ปิดท้ายที่ “ความยาวสาย” สายระหว่าง Switch จะบวกความสูงของสองชั้นให้เอง'],
      lab: () => ({
        devices: [
          room('room0', 'ห้อง Server', 1, 2, 2, 8, 6), room('room1', 'ฝ่ายขายเดิม', 1, 11, 2, 16, 8), rack('rack0', 'ตู้ A', 1, 4, 5, 24),
          server('sv0', 'Server0', -300, -60, '192.168.1.10', '', { place: { rack: 'rack0', u: 20 } }), box('switch', 'sw0', 'Switch0', -120, -60, { place: { rack: 'rack0', u: 24 } }), box('switch', 'sw1', 'Switch1', 120, -60, { place: { rack: 'rack0', u: 23 } }),
          pc('pc0', 'Sales1', 40, 130, '192.168.1.1', '', { place: { floor: 1, x: 15, y: 6 } }), pc('pc1', 'Sales2', 220, 130, '192.168.1.2', '', { place: { floor: 1, x: 22, y: 6 } }),
        ],
        links: [{ ...wire('sv0', 0, 'sw0', 7), length: 2 }, { ...wire('sw0', 0, 'sw1', 7), length: 2 }, { ...wire('pc0', 0, 'sw1', 0), length: 18 }, { ...wire('pc1', 0, 'sw1', 1), length: 25 }],
      }),
      tasks: [
        ['Switch1 อยู่ในตู้ที่ชั้น 3', (c) => {
          const at = NL.Site.placeOf(c.net, c.find('sw1'));
          return Boolean(at && at.rack && at.floor === 3);
        }],
        ['Sales1 และ Sales2 อยู่ชั้น 3', (c) => ['pc0', 'pc1'].every((id) => (NL.Site.placeOf(c.net, c.find(id)) || {}).floor === 3)],
        ['Server0 ยังอยู่ในตู้ที่ชั้น 1', (c) => {
          const at = NL.Site.placeOf(c.net, c.find('sv0'));
          return Boolean(at && at.rack && at.floor === 1);
        }],
        ['สายทุกเส้นยาวตามแปลน', plannedCables],
        ['Sales1 และ Sales2 Ping ไป Server0 ได้', (c) => c.reachAll([['pc0', 'sv0'], ['pc1', 'sv0']])],
      ],
    },
  ];

  /** ตรวจทุกข้อของบทเรียน คืน [{text, ok}] */
  async function checkLesson(lesson, net) {
    const results = [];
    for (const [text, test] of lesson.tasks) {
      let ok = false;
      try {
        const checker = new Checker(net);
        await checker.sim.wifiReady();
        ok = Boolean(await test(checker));
      } catch (err) {
        console.error('ตรวจบทเรียนไม่สำเร็จ', lesson.id, text, err);
      }
      results.push({ text, ok });
    }
    return results;
  }

  /* ---------- โจทย์ที่ผู้สอนสร้างเอง ---------- */
  // แต่ละเงื่อนไข: fields = ช่องที่ต้องเลือก, text = ข้อความที่ผู้เรียนเห็น, test = วิธีตรวจ
  // ชนิดและช่องต้องตรงกับ LESSON_CHECKS ใน server.py
  const typeLabel = (type) => (NL.DEVICE_TYPES[type] || { label: type }).label;
  const CHECKS = {
    ping: { label: 'Ping ต้องถึง', fields: ['a', 'b'], text: (x, name) => `${name(x.a)} Ping ไป ${name(x.b)} ได้`, test: (x) => (c) => c.reach(x.a, x.b) },
    noping: { label: 'Ping ต้องไม่ถึง', fields: ['a', 'b'], text: (x, name) => `${name(x.a)} Ping ไป ${name(x.b)} ไม่ได้`, test: (x) => (c) => c.blocked([[x.a, x.b]]) },
    ping6: { label: 'Ping ด้วย IPv6 ต้องถึง', fields: ['a', 'b'], text: (x, name) => `${name(x.a)} Ping ไป ${name(x.b)} ด้วย IPv6 ได้`, test: (x) => (c) => c.reach6(x.a, x.b) },
    web: { label: 'เปิดเว็บต้องได้', fields: ['a', 'b', 'port'], text: (x, name) => `${name(x.a)} เปิดเว็บของ ${name(x.b)} ที่พอร์ต ${x.port} ได้`, test: (x) => (c) => c.opens(x.a, x.b, x.port) },
    noweb: {
      label: 'เปิดเว็บต้องไม่ได้',
      fields: ['a', 'b', 'port'],
      text: (x, name) => `${name(x.a)} เปิดเว็บของ ${name(x.b)} ที่พอร์ต ${x.port} ไม่ได้`,
      test: (x) => async (c) => Boolean(c.find(x.a) && c.find(x.a).ip && c.find(x.b) && c.find(x.b).ip) && !(await c.opens(x.a, x.b, x.port)),
    },
    mail: { label: 'อีเมลต้องถึง', fields: ['a', 'b'], text: (x, name) => `${name(x.a)} ส่งอีเมลถึง ${name(x.b)} ได้`, test: (x) => (c) => c.mails(x.a, x.b) },
    keepip: { label: 'ห้ามเปลี่ยน IP', fields: ['a'], text: (x, name) => `ไม่ได้เปลี่ยน IP ของ ${name(x.a)}`, test: (x, start) => (c) => c.keepsIp({ [x.a]: (start(x.a) || {}).ip || '' }) },
    dhcp: { label: 'ต้องได้ IP จาก DHCP', fields: ['a'], text: (x, name) => `${name(x.a)} ได้ IP จาก DHCP`, test: (x) => (c) => c.leased(x.a) },
    nostatic: { label: 'ห้ามใช้ Static Route', fields: [], text: () => 'ไม่มี Static Route ใน Router', test: () => (c) => [...c.net.devices.values()].every((d) => !NL.isRouter(d) || d.routes.length === 0) },
    atleast: { label: 'มีอุปกรณ์อย่างน้อย', fields: ['kind', 'n'], text: (x) => `มี ${typeLabel(x.kind)} อย่างน้อย ${x.n} ตัว`, test: (x) => (c) => c.all(x.kind).length >= x.n },
    atmost: { label: 'มีอุปกรณ์ไม่เกิน', fields: ['kind', 'n'], text: (x) => `มี ${typeLabel(x.kind)} ไม่เกิน ${x.n} ตัว`, test: (x) => (c) => c.all(x.kind).length <= x.n },
  };

  /** แปลงโจทย์ที่เก็บบนเซิร์ฟเวอร์ให้ใช้เหมือนบทเรียนในตัว */
  function customLesson(json) {
    const start = (id) => json.lab.devices.find((d) => d.id === id);
    const name = (id) => (start(id) || { name: '(อุปกรณ์ที่ถูกลบ)' }).name;
    return {
      id: json.id,
      title: json.title,
      goal: json.goal,
      hints: json.hints,
      custom: true,
      lab: () => JSON.parse(JSON.stringify(json.lab)),
      tasks: json.checks.filter((x) => CHECKS[x.type]).map((x) => [CHECKS[x.type].text(x, name), CHECKS[x.type].test(x, start)]),
    };
  }

  /* ---------- คะแนนและกำหนดส่ง (หน้าผู้เรียนและหน้าผู้สอนใช้ร่วมกัน) ---------- */
  /** rule = {points, due, late} หรือไม่มี, passedAt = เวลาที่ผ่าน (ms) 0 = ไม่ทราบ ถือว่าทันเวลา */
  function scoreOf(rule, done, passedAt) {
    const late = Boolean(rule && rule.due && done && passedAt >= rule.due + 60000); // ส่งได้จนจบนาทีที่กำหนด
    const points = rule && done ? Math.round(rule.points * (late ? rule.late : 100)) / 100 : 0;
    return { points, late };
  }

  const dueText = (ms) => new Date(ms).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });

  NL.scoreOf = scoreOf;
  NL.dueText = dueText;
  NL.CHECKS = CHECKS;
  NL.customLesson = customLesson;
  NL.LESSONS = LESSONS;
  NL.checkLesson = checkLesson;
})();
