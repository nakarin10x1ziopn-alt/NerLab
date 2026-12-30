/*
 * NetLab Faults: โหมดหาจุดเสีย
 * แล็บที่ออกแบบถูกต้องแล้ว แต่ถูกซ่อนจุดเสียไว้ 1 ถึง 3 จุด ผู้เรียนต้องหาและแก้ให้กลับมาใช้ได้
 * รหัสโจทย์ เช่น office-2-48213 = แล็บ office, 2 จุด, ชุดที่ 48213  รหัสเดียวกันได้จุดเสียเดียวกันทุกเครื่อง
 * NL.faultLesson(id) คืนวัตถุรูปแบบเดียวกับบทเรียนใน lessons.js จึงใช้การ์ดโจทย์และตัวตรวจชุดเดียวกัน
 */
'use strict';

(function () {
  const NL = window.NL;
  const MASK = '255.255.255.0';
  const host = (type) => (id, name, x, y, ip, gateway, extra) => ({ id, type, name, x, y, ip: ip || '', mask: MASK, gateway: gateway || '', ...extra });
  const pc = host('pc');
  const server = host('server');
  const laptop = host('laptop');
  const box = (type, id, name, x, y, extra) => ({ id, type, name, x, y, ...extra });
  const wire = (a, portA, b, portB) => ({ id: `${a}.${portA}-${b}.${portB}`, a: { dev: a, port: portA }, b: { dev: b, port: portB } });
  const lan = (ip, extra) => ({ ip, mask: MASK, ...extra });

  /** ตัวช่วยใส่จุดเสีย: หาอุปกรณ์และสายในข้อมูลแล็บ */
  const at = (lab, id) => lab.devices.find((d) => d.id === id);
  const cut = (id) => (lab) => {
    lab.links.find((l) => l.id === id).loss = 100;
  };
  const patch = (id, values) => (lab) => Object.assign(at(lab, id), values);
  const patchPort = (id, port, values) => (lab) => Object.assign(at(lab, id).ports[port], values);
  const patchService = (id, name, values) => (lab) => Object.assign(at(lab, id).services[name], values);
  const patchStartup = (id, from, to) => (lab) => {
    at(lab, id).startup = at(lab, id).startup.replace(from, to);
  };
  const denyAll = (proto, extra) => ({ action: 'deny', proto, port: -1, vlan: 0, src: '0.0.0.0', srcMask: '0.0.0.0', dst: '0.0.0.0', dstMask: '0.0.0.0', ...extra });

  /*
   * จุดเสีย: on = สิ่งที่เสีย (หนึ่งโจทย์ไม่ใส่ซ้ำที่เดิม), look = คำใบ้ว่าควรตรวจอะไร, where = อยู่ที่ไหน, answer = เฉลย
   * ทุกจุดต้องทำให้เงื่อนไขอย่างน้อยหนึ่งข้อไม่ผ่านด้วยตัวมันเอง
   */
  const SCENES = [
    {
      key: 'office',
      title: 'สำนักงานเล็ก',
      about: 'DHCP, DNS และเว็บภายในบน Server ตัวเดียว',
      lab: () => ({
        devices: [
          server('sv0', 'Server0', 0, -200, '192.168.1.10', '', {
            dns: '192.168.1.10',
            services: {
              dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: MASK, gateway: '', dns: '192.168.1.10' }] },
              dns: { on: true, records: [{ name: 'intra.lab', ip: '192.168.1.10' }] },
              web: { on: true, port: 80, title: 'ข่าวในสำนักงาน' },
            },
          }),
          box('switch', 'sw0', 'Switch0', 0, -40, { ports: Array.from({ length: 8 }, () => ({ vlan: 1 })) }),
          pc('pc0', 'PC0', -220, 130, '192.168.1.1', '', { dns: '192.168.1.10' }),
          pc('pc1', 'PC1', 0, 130, '', '', { dhcp: true }),
          pc('pc2', 'PC2', 220, 130, '192.168.1.3', '', { dns: '192.168.1.10' }),
        ],
        links: [wire('sv0', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('pc2', 0, 'sw0', 2)],
      }),
      goal: 'พนักงานแจ้งว่าใช้งานระบบไม่ได้ ผังนี้ทุกเครื่องอยู่วง 192.168.1.0/24, Server0 คือ 192.168.1.10 และ PC1 รับ IP อัตโนมัติ',
      tasks: [
        ['PC0 เปิด http://intra.lab ได้', (c) => c.fetches('pc0', 'intra.lab', 80)],
        ['PC1 ได้ IP จาก DHCP และเปิด http://intra.lab ได้', async (c) => c.leased('pc1') && c.fetches('pc1', 'intra.lab', 80)],
        ['PC2 Ping ไป PC0 และ Server0 ได้', (c) => c.reachAll([['pc2', 'pc0'], ['pc2', 'sv0']])],
      ],
      faults: [
        { on: 'pc0', look: 'เทียบ IP ของเครื่องที่ใช้ไม่ได้กับเพื่อนในวง', where: 'PC0', answer: 'PC0 ใช้ IP 192.168.11.1 ซึ่งอยู่คนละวง ต้องเป็น 192.168.1.x', apply: patch('pc0', { ip: '192.168.11.1' }) },
        { on: 'pc0', look: 'ลอง Ping Server ด้วย IP เทียบกับเปิดด้วยชื่อ', where: 'PC0', answer: 'PC0 ตั้ง DNS Server เป็น 192.168.1.11 ซึ่งไม่มีอยู่ ต้องเป็น 192.168.1.10', apply: patch('pc0', { dns: '192.168.1.11' }) },
        { on: 'pc2', look: 'เทียบ IP ของเครื่องที่ใช้ไม่ได้กับเพื่อนในวง', where: 'PC2', answer: 'PC2 ใช้ IP 192.168.10.3 ซึ่งอยู่คนละวง ต้องเป็น 192.168.1.x', apply: patch('pc2', { ip: '192.168.10.3' }) },
        { on: 'dns', look: 'ใช้ nslookup intra.lab แล้วดูว่าคำตอบถูกต้องหรือไม่', where: 'Server0 แท็บ DNS', answer: 'รายการ DNS ของ intra.lab ชี้ไป 192.168.1.100 ต้องเป็น 192.168.1.10', apply: patchService('sv0', 'dns', { records: [{ name: 'intra.lab', ip: '192.168.1.100' }] }) },
        { on: 'dns', look: 'ใช้ nslookup intra.lab แล้วดูว่ามีใครตอบหรือไม่', where: 'Server0 แท็บ DNS', answer: 'บริการ DNS บน Server0 ปิดอยู่', apply: patchService('sv0', 'dns', { on: false }) },
        { on: 'web', look: 'Ping Server ได้ไหม ถ้าได้ปัญหาอยู่ที่ตัวบริการ', where: 'Server0 แท็บเว็บ', answer: 'บริการเว็บบน Server0 ปิดอยู่', apply: patchService('sv0', 'web', { on: false }) },
        { on: 'web', look: 'ข้อความ “ปฏิเสธการเชื่อมต่อ” แปลว่าไปถึงเครื่องแล้ว แต่ไม่มีใครฟังที่พอร์ตนั้น', where: 'Server0 แท็บเว็บ', answer: 'เว็บบน Server0 เปิดที่พอร์ต 8080 ต้องเป็นพอร์ต 80', apply: patchService('sv0', 'web', { port: 8080 }) },
        { on: 'dhcp', look: 'ดู ipconfig /all ของเครื่องที่รับ IP อัตโนมัติ IP ขึ้นต้น 169.254 แปลว่าไม่มีใครแจก', where: 'Server0 แท็บ DHCP', answer: 'บริการ DHCP บน Server0 ปิดอยู่ เปิดแล้วพิมพ์ ipconfig /renew ที่ PC1', apply: patchService('sv0', 'dhcp', { on: false }) },
        { on: 'dhcp', look: 'ดู ipconfig /all ของเครื่องที่รับ IP อัตโนมัติ ได้ค่าครบทุกช่องหรือไม่', where: 'Server0 แท็บ DHCP', answer: 'ช่วงแจก IP ไม่ได้ใส่ DNS ต้องเป็น 192.168.1.10 แล้วพิมพ์ ipconfig /renew ที่ PC1', apply: (lab) => { at(lab, 'sv0').services.dhcp.pools[0].dns = ''; } },
        { on: 'sw0', look: 'IP ถูกแล้วแต่ถาม ARP ไม่มีใครตอบ ให้ดูว่าเครื่องอยู่กลุ่มเดียวกันบน Switch หรือไม่', where: 'Switch0', answer: 'พอร์ต p2 ของ Switch0 (ต่อกับ PC1) อยู่ VLAN 20 ต้องเป็น VLAN 1 แล้วพิมพ์ ipconfig /renew ที่ PC1', apply: patchPort('sw0', 1, { vlan: 20 }) },
        { on: 'cable-pc2', look: 'ค่าตั้งถูกทุกอย่างแต่เฟรมหายระหว่างทาง ให้ดับเบิลคลิกตรวจสาย', where: 'สายระหว่าง PC2 กับ Switch0', answer: 'สายระหว่าง PC2 กับ Switch0 เสีย ดับเบิลคลิกที่สายแล้วเปลี่ยนสายใหม่', apply: cut('pc2.0-sw0.2') },
      ],
    },
    {
      key: 'branch',
      title: 'สองสาขา',
      about: 'Router 2 ตัวกับ Static Route, Gateway และ ACL',
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -480, 110, '192.168.1.1', '192.168.1.254'),
          box('switch', 'sw0', 'Switch0', -320, -30),
          box('router', 'r0', 'Router0', -130, -120, { ports: [lan('192.168.1.254'), lan('10.0.0.1')], routes: [{ dest: '192.168.3.0', mask: MASK, via: '10.0.0.2' }], acl: [] }),
          box('router', 'r1', 'Router1', 130, -120, { ports: [lan('10.0.0.2'), lan('192.168.3.254')], routes: [{ dest: '192.168.1.0', mask: MASK, via: '10.0.0.1' }] }),
          box('switch', 'sw1', 'Switch1', 320, -30),
          pc('pc1', 'PC1', 240, 130, '192.168.3.1', '192.168.3.254'),
          server('sv0', 'Server0', 480, 110, '192.168.3.10', '192.168.3.254', { services: { web: { on: true, port: 80, title: 'ระบบคลังสินค้า' } } }),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sw1', 7), wire('pc1', 0, 'sw1', 0), wire('sv0', 0, 'sw1', 1)],
      }),
      goal: 'สาขา 1 (192.168.1.0/24) ใช้ระบบของสาขา 2 (192.168.3.0/24) ไม่ได้ Router เชื่อมกันด้วยวง 10.0.0.0/24',
      tasks: [
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
        ['PC1 Ping ไป PC0 ได้', (c) => c.reach('pc1', 'pc0')],
        ['PC0 เปิดเว็บของ Server0 ได้', (c) => c.opens('pc0', 'sv0', 80)],
      ],
      faults: [
        { on: 'pc0', look: 'เครื่องที่จะออกนอกวงต้องฝากข้อมูลไว้กับใคร และเครื่องนั้นมีอยู่จริงหรือไม่', where: 'PC0', answer: 'PC0 ตั้ง Default Gateway เป็น 192.168.1.253 ต้องเป็น 192.168.1.254', apply: patch('pc0', { gateway: '192.168.1.253' }) },
        { on: 'pc1', look: 'ดู Subnet Mask เครื่องที่คิดว่าปลายทางอยู่วงเดียวกันจะไม่ส่งผ่าน Gateway', where: 'PC1', answer: 'PC1 ใช้ Subnet Mask 255.255.0.0 จึงคิดว่า 192.168.1.x อยู่วงเดียวกัน ต้องเป็น 255.255.255.0', apply: patch('pc1', { mask: '255.255.0.0' }) },
        { on: 'sv0', look: 'คำขอไปถึงปลายทางแล้ว แต่ปลายทางรู้ทางตอบกลับหรือไม่', where: 'Server0', answer: 'Server0 ไม่ได้ตั้ง Default Gateway ต้องเป็น 192.168.3.254', apply: patch('sv0', { gateway: '' }) },
        { on: 'web', look: 'Ping Server ได้แต่เปิดเว็บไม่ได้ ปัญหาอยู่ที่ตัวบริการหรือกฎที่ห้ามเฉพาะเว็บ', where: 'Server0 แท็บเว็บ', answer: 'บริการเว็บบน Server0 ปิดอยู่', apply: patchService('sv0', 'web', { on: false }) },
        { on: 'r0', look: 'ใช้ tracert ดูว่าไปหยุดที่ Router ตัวไหน แล้วดูตารางเส้นทางของตัวนั้น', where: 'Router0 แท็บตาราง Routing', answer: 'Router0 ไม่มีเส้นทางไป 192.168.3.0/24 ต้องส่งผ่าน 10.0.0.2', apply: patch('r0', { routes: [] }) },
        { on: 'r0', look: 'ใช้ tracert ดูว่าไปหยุดที่ Router ตัวไหน แล้วดูว่าตารางส่งต่อไปหาใคร', where: 'Router0 แท็บตาราง Routing', answer: 'Router0 ส่ง 192.168.3.0/24 ไปที่ 10.0.0.3 ซึ่งไม่มีอยู่ ต้องเป็น 10.0.0.2', apply: patch('r0', { routes: [{ dest: '192.168.3.0', mask: MASK, via: '10.0.0.3' }] }) },
        { on: 'r1', look: 'ขาไปถึงแล้วแต่ขากลับหาย Router ฝั่งปลายทางต้องรู้ทางกลับด้วย', where: 'Router1 แท็บตาราง Routing', answer: 'เส้นทางขากลับของ Router1 ไปวง 192.168.11.0/24 ต้องเป็น 192.168.1.0/24 ผ่าน 10.0.0.1', apply: patch('r1', { routes: [{ dest: '192.168.11.0', mask: MASK, via: '10.0.0.1' }] }) },
        { on: 'r1-port', look: 'Router สองตัวที่ต่อสายกันต้องใช้ IP วงเดียวกัน', where: 'Router1 พอร์ต lan1', answer: 'Router1 พอร์ต lan1 ใช้ IP 10.0.1.2 ต้องเป็น 10.0.0.2', apply: patchPort('r1', 0, { ip: '10.0.1.2' }) },
        { on: 'acl', look: 'ข้อความ Administratively Prohibited หรือ “ถูก ACL ปฏิเสธ” บอกว่าใครเป็นคนห้าม', where: 'Router0 แท็บ ACL', answer: 'ACL ข้อ 1 ของ Router0 ห้าม HTTP ทั้งหมด ให้ลบกฎนี้', apply: patch('r0', { acl: [denyAll('http')] }) },
        { on: 'acl', look: 'เว็บใช้ได้แต่ Ping ไม่ได้ มีกฎที่ห้ามเฉพาะบางชนิดหรือไม่', where: 'Router0 แท็บ ACL', answer: 'ACL ข้อ 1 ของ Router0 ห้าม ICMP ทั้งหมด ให้ลบกฎนี้', apply: patch('r0', { acl: [denyAll('icmp')] }) },
        { on: 'cable-wan', look: 'ค่าตั้งถูกทุกอย่างแต่เฟรมหายระหว่างทาง ให้ดับเบิลคลิกตรวจสาย', where: 'สายระหว่าง Router0 กับ Router1', answer: 'สายระหว่าง Router0 กับ Router1 เสีย ดับเบิลคลิกที่สายแล้วเปลี่ยนสายใหม่', apply: cut('r0.1-r1.0') },
      ],
    },
    {
      key: 'vlan',
      title: 'สองแผนก สองชั้น',
      about: 'VLAN, Trunk และ Router-on-a-stick',
      lab: () => {
        const ports = (trunks) => [{ vlan: 10 }, { vlan: 20 }, {}, {}, {}, {}, {}, {}].map((p, i) => (trunks.includes(i) ? { mode: 'trunk', vlan: 1 } : { mode: 'access', vlan: 1, ...p }));
        return {
          devices: [
            box('router', 'r0', 'Router0', -210, -210, { ports: [{ subs: [{ vlan: 10, ip: '192.168.10.254', mask: MASK }, { vlan: 20, ip: '192.168.20.254', mask: MASK }] }] }),
            box('switch', 'sw0', 'Switch0', -210, -30, { ports: ports([6, 7]) }),
            box('switch', 'sw1', 'Switch1', 210, -30, { ports: ports([6]) }),
            pc('sales1', 'Sales1', -320, 140, '192.168.10.1', '192.168.10.254'),
            pc('hr1', 'HR1', -110, 140, '192.168.20.1', '192.168.20.254'),
            pc('sales2', 'Sales2', 110, 140, '192.168.10.2', '192.168.10.254'),
            pc('hr2', 'HR2', 320, 140, '192.168.20.2', '192.168.20.254'),
          ],
          links: [wire('r0', 0, 'sw0', 7), wire('sw0', 6, 'sw1', 6), wire('sales1', 0, 'sw0', 0), wire('hr1', 0, 'sw0', 1), wire('sales2', 0, 'sw1', 0), wire('hr2', 0, 'sw1', 1)],
        };
      },
      goal: 'แผนก Sales อยู่ VLAN 10 (192.168.10.0/24) และ HR อยู่ VLAN 20 (192.168.20.0/24) ทั้งสองแผนกคุยข้ามกันผ่าน Router0',
      tasks: [
        ['Sales1 Ping ไป Sales2 ได้', (c) => c.reach('sales1', 'sales2')],
        ['HR1 Ping ไป HR2 ได้', (c) => c.reach('hr1', 'hr2')],
        ['Sales1 Ping ไป HR1 และ HR2 ได้', (c) => c.reachAll([['sales1', 'hr1'], ['sales1', 'hr2']])],
        ['ทุกเครื่องยังใช้ IP ตามแผนกเดิม', (c) => c.keepsIp({ sales1: '192.168.10.1', sales2: '192.168.10.2', hr1: '192.168.20.1', hr2: '192.168.20.2' })],
      ],
      faults: [
        { on: 'trunk', look: 'คนแผนกเดียวกันที่อยู่คนละ Switch คุยกันไม่ได้ ให้ดูพอร์ตที่เชื่อม Switch', where: 'Switch1 พอร์ต p7', answer: 'Switch1 พอร์ต p7 เป็น Access ต้องเป็น Trunk เพื่อส่งทุก VLAN', apply: patchPort('sw1', 6, { mode: 'access', vlan: 1 }) },
        { on: 'trunk', look: 'คนแผนกเดียวกันที่อยู่คนละ Switch คุยกันไม่ได้ ให้ดูพอร์ตที่เชื่อม Switch', where: 'Switch0 พอร์ต p7', answer: 'Switch0 พอร์ต p7 เป็น Access VLAN 10 ต้องเป็น Trunk เพื่อส่งทุก VLAN', apply: patchPort('sw0', 6, { mode: 'access', vlan: 10 }) },
        { on: 'uplink', look: 'คุยในแผนกได้แต่ข้ามแผนกไม่ได้ ให้ดูทางที่ไปหา Router', where: 'Switch0 พอร์ต p8', answer: 'Switch0 พอร์ต p8 ที่ต่อกับ Router0 เป็น Access VLAN 10 ต้องเป็น Trunk', apply: patchPort('sw0', 7, { mode: 'access', vlan: 10 }) },
        { on: 'sales1', look: 'ใช้ show vlan ที่ Switch แล้วเทียบกับแผนกของแต่ละเครื่อง', where: 'Switch0 พอร์ต p1', answer: 'Switch0 พอร์ต p1 (Sales1) อยู่ VLAN 30 ต้องเป็น VLAN 10', apply: patchPort('sw0', 0, { vlan: 30 }) },
        { on: 'hr2', look: 'ใช้ show vlan ที่ Switch แล้วเทียบกับแผนกของแต่ละเครื่อง', where: 'Switch1 พอร์ต p2', answer: 'Switch1 พอร์ต p2 (HR2) อยู่ VLAN 10 ต้องเป็น VLAN 20', apply: patchPort('sw1', 1, { vlan: 10 }) },
        { on: 'subs', look: 'คุยในแผนกได้แต่ข้ามแผนกไม่ได้ ให้ดูเลข VLAN ของแต่ละ Sub-interface', where: 'Router0 แท็บ Sub-interface', answer: 'Router0 ใช้ VLAN 21 กับวงของ HR ต้องเป็น VLAN 20', apply: (lab) => { at(lab, 'r0').ports[0].subs[1].vlan = 21; } },
        { on: 'subs', look: 'ลอง Ping Gateway ของแต่ละแผนกจากเครื่องในแผนกนั้น', where: 'Router0 แท็บ Sub-interface', answer: 'Sub-interface ของ VLAN 20 ใช้ IP 192.168.20.253 ต้องเป็น 192.168.20.254 ตามที่ทุกเครื่องตั้งเป็น Gateway', apply: (lab) => { at(lab, 'r0').ports[0].subs[1].ip = '192.168.20.253'; } },
        { on: 'gw-sales1', look: 'เครื่องที่คุยข้ามแผนกไม่ได้ฝากข้อมูลไว้กับใคร', where: 'Sales1', answer: 'Sales1 ไม่ได้ตั้ง Default Gateway ต้องเป็น 192.168.10.254', apply: patch('sales1', { gateway: '' }) },
        { on: 'cable-hr1', look: 'ค่าตั้งถูกทุกอย่างแต่เฟรมหายระหว่างทาง ให้ดับเบิลคลิกตรวจสาย', where: 'สายระหว่าง HR1 กับ Switch0', answer: 'สายระหว่าง HR1 กับ Switch0 เสีย ดับเบิลคลิกที่สายแล้วเปลี่ยนสายใหม่', apply: cut('hr1.0-sw0.1') },
      ],
    },
    {
      key: 'home',
      title: 'ร้านออนไลน์ที่บ้าน',
      about: 'NAT, Default Route และ Port Forwarding',
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -440, -110, '192.168.1.1', '192.168.1.254', { dns: '198.51.100.10' }),
          server('sv0', 'ShopServer', -440, 110, '192.168.1.10', '192.168.1.254', { services: { web: { on: true, port: 80, title: 'ร้านของเรา' } } }),
          box('switch', 'sw0', 'Switch0', -260, 0),
          box('router', 'r0', 'HomeRouter', -60, 0, { ports: [lan('192.168.1.254', { nat: 'inside' }), lan('203.0.113.2', { nat: 'outside' })], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }], forwards: [{ outPort: 8080, ip: '192.168.1.10', inPort: 80 }] }),
          box('router', 'r1', 'ISP', 190, 0, { ports: [lan('203.0.113.1'), lan('198.51.100.1')] }),
          server('sv1', 'WebServer', 430, -110, '198.51.100.10', '198.51.100.1', { services: { dns: { on: true, records: [{ name: 'news.lab', ip: '198.51.100.10' }] }, web: { on: true, port: 80, title: 'ข่าววันนี้' } } }),
          box('switch', 'sw1', 'Switch1', 320, 60),
          pc('pc1', 'Customer', 430, 180, '198.51.100.20', '198.51.100.1'),
        ],
        links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sw1', 7), wire('sv1', 0, 'sw1', 0), wire('pc1', 0, 'sw1', 1)],
      }),
      goal: 'ที่บ้านต้องออกอินเทอร์เน็ตผ่าน NAT ได้ และลูกค้าต้องเปิดร้านจาก http://203.0.113.2:8080 ได้ โดย ISP ไม่รู้จักวง 192.168.1.0/24',
      tasks: [
        ['PC0 เปิด http://news.lab ได้', (c) => c.fetches('pc0', 'news.lab', 80)],
        ['Customer เปิด http://203.0.113.2:8080 ได้', (c) => c.fetches('pc1', '203.0.113.2', 8080)],
        ['ISP ไม่มี Static Route เข้าบ้าน', (c) => Boolean(c.find('r1') && !c.find('r1').routes.length)],
      ],
      faults: [
        { on: 'pc0', look: 'เทียบการเปิดด้วยชื่อกับการ Ping ด้วย IP', where: 'PC0', answer: 'PC0 ตั้ง DNS Server เป็น 192.168.1.10 ซึ่งไม่ได้เปิดบริการ DNS ต้องเป็น 198.51.100.10', apply: patch('pc0', { dns: '192.168.1.10' }) },
        { on: 'sv0', look: 'คำขอของลูกค้าเข้ามาถึง Server แล้ว แต่ Server รู้ทางตอบกลับหรือไม่', where: 'ShopServer', answer: 'ShopServer ไม่ได้ตั้ง Default Gateway ต้องเป็น 192.168.1.254', apply: patch('sv0', { gateway: '' }) },
        { on: 'nat', look: 'ดูที่ ISP ว่า IP ต้นทางที่ออกมาจากบ้านถูกแปลงแล้วหรือยัง', where: 'HomeRouter พอร์ต lan1', answer: 'HomeRouter พอร์ต lan1 ไม่ได้ตั้งเป็น NAT Inside', apply: patchPort('r0', 0, { nat: '' }) },
        { on: 'nat', look: 'ดูที่ ISP ว่า IP ต้นทางที่ออกมาจากบ้านถูกแปลงแล้วหรือยัง', where: 'HomeRouter พอร์ต lan2', answer: 'HomeRouter พอร์ต lan2 ไม่ได้ตั้งเป็น NAT Outside', apply: patchPort('r0', 1, { nat: '' }) },
        { on: 'route', look: 'ใช้ tracert 198.51.100.10 ที่ PC0 ดูว่าหยุดที่ไหน', where: 'HomeRouter แท็บตาราง Routing', answer: 'HomeRouter ไม่มี Default Route ต้องเพิ่ม 0.0.0.0/0 ผ่าน 203.0.113.1', apply: patch('r0', { routes: [] }) },
        { on: 'forward', look: 'คนในบ้านออกได้ แต่ลูกค้าเข้าไม่ได้ ให้ดูว่าพอร์ตภายนอกถูกส่งต่อไปที่ไหน', where: 'HomeRouter แท็บ NAT', answer: 'Port Forwarding ส่งพอร์ต 8080 ไปที่ 192.168.1.11 ต้องเป็น 192.168.1.10', apply: patch('r0', { forwards: [{ outPort: 8080, ip: '192.168.1.11', inPort: 80 }] }) },
        { on: 'forward', look: 'คนในบ้านออกได้ แต่ลูกค้าเข้าไม่ได้ ให้ดูว่าพอร์ตภายนอกถูกส่งต่อไปพอร์ตไหน', where: 'HomeRouter แท็บ NAT', answer: 'Port Forwarding ส่งไปที่พอร์ต 8080 ของ ShopServer ต้องเป็นพอร์ต 80', apply: patch('r0', { forwards: [{ outPort: 8080, ip: '192.168.1.10', inPort: 8080 }] }) },
        { on: 'shop', look: 'เปิดเว็บของร้านจากเครื่องในบ้านได้หรือไม่', where: 'ShopServer แท็บเว็บ', answer: 'บริการเว็บบน ShopServer ปิดอยู่', apply: patchService('sv0', 'web', { on: false }) },
        { on: 'cable-shop', look: 'ค่าตั้งถูกทุกอย่างแต่เฟรมหายระหว่างทาง ให้ดับเบิลคลิกตรวจสาย', where: 'สายระหว่าง ShopServer กับ Switch0', answer: 'สายระหว่าง ShopServer กับ Switch0 เสีย ดับเบิลคลิกที่สายแล้วเปลี่ยนสายใหม่', apply: cut('sv0.0-sw0.1') },
      ],
    },
    {
      key: 'six',
      title: 'เครือข่าย IPv6',
      about: 'SLAAC, เส้นทาง IPv6, เว็บ และ ACL ของ IPv6',
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -430, 110, '', '', { v6: { mode: 'auto' } }),
          box('router', 'r0', 'Router0', -170, -60, { ports: [{ ip6: '2001:db8:1::1', prefix6: 64 }, { ip6: '2001:db8:12::1', prefix6: 64 }], routes6: [{ dest: '2001:db8:3::', prefix: 64, via: '2001:db8:12::2' }], acl6: [] }),
          box('router', 'r1', 'Router1', 170, -60, { ports: [{ ip6: '2001:db8:12::2', prefix6: 64 }, { ip6: '2001:db8:3::1', prefix6: 64 }], routes6: [{ dest: '2001:db8:1::', prefix: 64, via: '2001:db8:12::1' }] }),
          server('sv0', 'Server0', 430, 110, '', '', { v6: { mode: 'static', addr: '2001:db8:3::10', prefix: 64, gateway: '2001:db8:3::1' }, services: { web: { on: true, port: 80, title: 'เว็บบน IPv6' } } }),
        ],
        links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sv0', 0)],
      }),
      goal: 'PC0 รับที่อยู่อัตโนมัติจากวง 2001:db8:1::/64 และต้องใช้ Server0 ที่ 2001:db8:3::10 ได้ Router เชื่อมกันด้วยวง 2001:db8:12::/64',
      tasks: [
        ['PC0 ได้ที่อยู่ IPv6 อัตโนมัติ', (c) => Boolean(c.find('pc0') && c.find('pc0').v6.mode === 'auto' && c.find('pc0').v6now.addr)],
        ['PC0 Ping ไป 2001:db8:3::10 ได้', (c) => c.pings('pc0', '2001:db8:3::10')],
        ['PC0 เปิด http://[2001:db8:3::10] ได้', (c) => c.fetches('pc0', '2001:db8:3::10', 80)],
      ],
      faults: [
        { on: 'pc0', look: 'พิมพ์ ipconfig ที่ PC0 แล้วดูว่ามีที่อยู่ IPv6 หรือไม่', where: 'PC0 แท็บ IPv6', answer: 'PC0 ปิด IPv6 ไว้ ให้เลือกรับอัตโนมัติจาก Router', apply: patch('pc0', { v6: { mode: 'off' } }) },
        { on: 'r0-lan', look: 'พิมพ์ ipconfig ที่ PC0 ถ้ามีแค่ที่อยู่ fe80:: แปลว่า Router ไม่ได้แจก Prefix', where: 'Router0 พอร์ต lan1', answer: 'Router0 พอร์ต lan1 ใช้ Prefix /80 การรับอัตโนมัติต้องใช้ /64', apply: patchPort('r0', 0, { prefix6: 80 }) },
        { on: 'r0', look: 'ใช้ tracert ดูว่าไปหยุดที่ Router ตัวไหน แล้วดูเส้นทาง IPv6 ของตัวนั้น', where: 'Router0 แท็บ IPv6', answer: 'Router0 ไม่มีเส้นทางไป 2001:db8:3::/64 ต้องส่งผ่าน 2001:db8:12::2', apply: patch('r0', { routes6: [] }) },
        { on: 'r1', look: 'ขาไปถึงแล้วแต่ขากลับหาย Router ฝั่งปลายทางต้องรู้ทางกลับด้วย', where: 'Router1 แท็บ IPv6', answer: 'Router1 มีเส้นทางไป 2001:db8:2::/64 ต้องเป็น 2001:db8:1::/64 ผ่าน 2001:db8:12::1', apply: patch('r1', { routes6: [{ dest: '2001:db8:2::', prefix: 64, via: '2001:db8:12::1' }] }) },
        { on: 'sv0', look: 'ปลายทางรู้ทางตอบกลับออกนอกวงหรือไม่', where: 'Server0 แท็บ IPv6', answer: 'Server0 ตั้ง Default Gateway เป็น 2001:db8:3::2 ต้องเป็น 2001:db8:3::1', apply: patch('sv0', { v6: { mode: 'static', addr: '2001:db8:3::10', prefix: 64, gateway: '2001:db8:3::2' } }) },
        { on: 'acl', look: 'Ping ได้แต่เปิดเว็บไม่ได้ ข้อความตอบกลับบอกว่าใครเป็นคนห้าม', where: 'Router0 แท็บ ACL ส่วน IPv6', answer: 'ACL IPv6 ข้อ 1 ของ Router0 ห้าม HTTP ทั้งหมด ให้ลบกฎนี้', apply: patch('r0', { acl6: [{ action: 'deny', proto: 'http', port: -1, src: '::', srcPrefix: 0, dst: '::', dstPrefix: 0 }] }) },
        { on: 'web', look: 'Ping Server ได้แต่เปิดเว็บไม่ได้ และ Server ตอบปฏิเสธเอง', where: 'Server0 แท็บเว็บ', answer: 'เว็บบน Server0 เปิดที่พอร์ต 8000 ต้องเป็นพอร์ต 80', apply: patchService('sv0', 'web', { port: 8000 }) },
        { on: 'cable-wan', look: 'ค่าตั้งถูกทุกอย่างแต่เฟรมหายระหว่างทาง ให้ดับเบิลคลิกตรวจสาย', where: 'สายระหว่าง Router0 กับ Router1', answer: 'สายระหว่าง Router0 กับ Router1 เสีย ดับเบิลคลิกที่สายแล้วเปลี่ยนสายใหม่', apply: cut('r0.1-r1.0') },
      ],
    },
    {
      key: 'campus',
      title: 'สำนักงานที่ใช้ Switch Layer 3',
      about: 'EtherChannel, VLAN ที่ผ่าน Trunk, Port Security และ Switch Layer 3',
      lab: () => {
        const uplink = (lacp) => ({ mode: 'trunk', allowed: '10,20', group: 1, lacp });
        const svi = (vlan) => ({ vlan, ip: `192.168.${vlan}.254`, mask: MASK });
        return {
          devices: [
            box('switch', 'core', 'CoreSwitch', 0, -170, { priority: 4096, layer3: true, svis: [svi(10), svi(20), svi(30)], ports: [{ vlan: 30 }, {}, {}, {}, {}, {}, uplink('active'), uplink('active')] }),
            box('switch', 'sw0', 'Switch0', -170, 20, { ports: [{ vlan: 10 }, { vlan: 20 }, {}, {}, {}, {}, uplink('passive'), uplink('passive')] }),
            pc('sales1', 'Sales1', -290, 190, '192.168.10.1', '192.168.10.254'),
            pc('hr1', 'HR1', -60, 190, '192.168.20.1', '192.168.20.254'),
            server('sv0', 'WebServer', 230, 20, '192.168.30.10', '192.168.30.254', { services: { web: { on: true, port: 80, title: 'ข่าวในบริษัท' } } }),
          ],
          links: [wire('sw0', 6, 'core', 6), wire('sw0', 7, 'core', 7), wire('sales1', 0, 'sw0', 0), wire('hr1', 0, 'sw0', 1), wire('sv0', 0, 'core', 0)],
        };
      },
      goal: 'Sales อยู่ VLAN 10, HR อยู่ VLAN 20 และ WebServer อยู่ VLAN 30 ทุกวงใช้ CoreSwitch เป็น Gateway (.254) ส่วน Switch ต่อกัน 2 สายเป็น EtherChannel แบบ LACP',
      tasks: [
        ['Sales1 Ping ไป HR1 ได้', (c) => c.reach('sales1', 'hr1')],
        ['Sales1 เปิดเว็บของ WebServer ได้', (c) => c.opens('sales1', 'sv0', 80)],
        ['HR1 เปิดเว็บของ WebServer ได้', (c) => c.opens('hr1', 'sv0', 80)],
        ['สายระหว่าง Switch รวมเป็น EtherChannel ครบ 2 สาย', (c) => ['core', 'sw0'].every((id) => c.find(id) && c.find(id).ports.filter((p) => p.bundle && p.bundle.ports.length >= 2).length >= 2)],
        ['ทุกเครื่องยังใช้ IP เดิม', (c) => c.keepsIp({ sales1: '192.168.10.1', hr1: '192.168.20.1', sv0: '192.168.30.10' })],
      ],
      faults: [
        { on: 'sales1', look: 'ดูสีของไฟบนสายแต่ละเส้น', where: 'Switch0 พอร์ต p1', answer: 'Switch0 พอร์ต p1 (Sales1) ถูกปิดอยู่ ให้เปิดใช้', apply: patchPort('sw0', 0, { off: true }) },
        { on: 'hr1', look: 'สายปกติและ VLAN ถูก แต่เฟรมถูกทิ้งตั้งแต่ Switch ตัวแรก ให้อ่านเหตุผลในโหมดทีละขั้น', where: 'Switch0 แท็บความปลอดภัย เลือก Port Security', answer: 'Port Security ที่ Switch0 พอร์ต p2 อนุญาตเฉพาะ MAC ของเครื่องอื่น ให้ลบ MAC นั้นหรือใส่ MAC ของ HR1', apply: patchPort('sw0', 1, { secure: { on: true, max: 1, action: 'restrict', macs: ['02:4e:00:00:00:99'] } }) },
        { on: 'hr1', look: 'ใช้ show vlan ที่ Switch แล้วเทียบกับแผนกของแต่ละเครื่อง', where: 'Switch0 พอร์ต p2', answer: 'Switch0 พอร์ต p2 (HR1) อยู่ VLAN 10 ต้องเป็น VLAN 20', apply: patchPort('sw0', 1, { vlan: 10 }) },
        { on: 'gw-hr1', look: 'เครื่องที่คุยข้ามวงไม่ได้ฝากข้อมูลไว้กับใคร', where: 'HR1', answer: 'HR1 ตั้ง Default Gateway เป็น 192.168.20.253 ต้องเป็น 192.168.20.254', apply: patch('hr1', { gateway: '192.168.20.253' }) },
        { on: 'trunk', look: 'แผนกหนึ่งไปหา Gateway ได้ แต่อีกแผนกไปไม่ได้ ให้ดูว่า Trunk ยอมให้ VLAN ไหนผ่าน', where: 'CoreSwitch พอร์ต p7 และ p8', answer: 'CoreSwitch ให้ VLAN 10 ผ่าน Trunk แค่ VLAN เดียว ต้องเพิ่ม VLAN 20 ที่ p7 และ p8', apply: (lab) => { for (const i of [6, 7]) at(lab, 'core').ports[i].allowed = '10'; } },
        { on: 'trunk', look: 'ดูคำเตือนใต้ตารางพอร์ตของ Switch ทั้งสองตัว', where: 'Switch0 พอร์ต p7 และ p8', answer: 'Switch0 ใช้ Native VLAN 10 ที่ p7 และ p8 แต่ CoreSwitch ใช้ 1 ต้องตั้งให้ตรงกัน', apply: (lab) => { for (const i of [6, 7]) at(lab, 'sw0').ports[i].native = 10; } },
        { on: 'channel', look: 'ใช้ show channel ดูว่าสายไหนยังไม่รวมและเพราะอะไร', where: 'CoreSwitch แท็บเพิ่มเติม เลือก EtherChannel', answer: 'EtherChannel เป็น LACP Passive ทั้งสองฝั่ง ต้องมีอย่างน้อยหนึ่งฝั่งเป็น Active', apply: (lab) => { for (const i of [6, 7]) at(lab, 'core').ports[i].lacp = 'passive'; } },
        { on: 'channel', look: 'ใช้ show channel ดูว่าสายไหนยังไม่รวมและเพราะอะไร', where: 'Switch0 แท็บเพิ่มเติม เลือก EtherChannel', answer: 'Switch0 พอร์ต p8 ไม่ได้อยู่ใน EtherChannel กลุ่ม 1', apply: patchPort('sw0', 7, { group: 0 }) },
        { on: 'channel', look: 'ทุกเครื่องยังคุยกันได้ แต่เหลือสายระหว่าง Switch ที่ใช้งานเส้นเดียว ให้ดูไฟบนสาย', where: 'CoreSwitch พอร์ต p8', answer: 'CoreSwitch พอร์ต p8 ถูกปิดอยู่ ให้เปิดใช้', apply: patchPort('core', 7, { off: true }) },
        { on: 'layer3', look: 'คุยในแผนกได้แต่ข้ามวงไม่ได้เลย ให้ดูตัวที่ทำหน้าที่ Gateway', where: 'CoreSwitch แท็บเพิ่มเติม เลือก Layer 3', answer: 'CoreSwitch ไม่ได้เปิด Layer 3 จึงไม่ส่งต่อระหว่าง VLAN', apply: patch('core', { layer3: false }) },
        { on: 'layer3', look: 'ลอง Ping Gateway ของแต่ละวงจากเครื่องในวงนั้น', where: 'CoreSwitch แท็บเพิ่มเติม เลือก Layer 3', answer: 'vlan20 ของ CoreSwitch ใช้ IP 192.168.20.253 ต้องเป็น 192.168.20.254', apply: (lab) => { at(lab, 'core').svis[1].ip = '192.168.20.253'; } },
        { on: 'server', look: 'แผนกต่าง ๆ คุยกันได้ แต่ไม่มีใครไปถึง Server', where: 'CoreSwitch พอร์ต p1', answer: 'CoreSwitch พอร์ต p1 (WebServer) อยู่ VLAN 1 ต้องเป็น VLAN 30', apply: patchPort('core', 0, { vlan: 1 }) },
        { on: 'cable-server', look: 'ค่าตั้งถูกทุกอย่างแต่เฟรมหายระหว่างทาง ให้ดับเบิลคลิกตรวจสาย', where: 'สายระหว่าง WebServer กับ CoreSwitch', answer: 'สายระหว่าง WebServer กับ CoreSwitch เสีย ดับเบิลคลิกที่สายแล้วเปลี่ยนสายใหม่', apply: cut('sv0.0-core.0') },
      ],
    },
      {
      key: 'config',
      title: 'หลังไฟดับ',
      about: 'running-config กับ startup-config ที่ไม่ตรงกัน และค่าที่หายเมื่อรีบูต',
      lab: () => NL.Cli.saveLab({
        devices: [
          box('switch', 'sw0', 'Switch0', -190, 20, { ports: [{ vlan: 10 }, { vlan: 20 }, {}, {}, {}, {}, {}, { mode: 'trunk', allowed: '10,20' }] }),
          box('router', 'r0', 'Router0', -60, -150, { ports: [{ subs: [{ vlan: 10, ip: '192.168.10.254', mask: MASK }, { vlan: 20, ip: '192.168.20.254', mask: MASK }] }, lan('10.0.0.1')], routes: [{ dest: '192.168.30.0', mask: MASK, via: '10.0.0.2' }] }),
          box('router', 'r1', 'Router1', 190, -150, { ports: [lan('192.168.30.254'), lan('10.0.0.2')], routes: [{ dest: '192.168.10.0', mask: MASK, via: '10.0.0.1' }, { dest: '192.168.20.0', mask: MASK, via: '10.0.0.1' }] }),
          pc('sales1', 'Sales1', -300, 190, '192.168.10.1', '192.168.10.254'),
          pc('hr1', 'HR1', -80, 190, '192.168.20.1', '192.168.20.254'),
          server('sv0', 'Server0', 250, 60, '192.168.30.10', '192.168.30.254'),
        ],
        links: [wire('sales1', 0, 'sw0', 0), wire('hr1', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'r1', 1), wire('sv0', 0, 'r1', 0)],
      }),
      goal: 'Sales อยู่ VLAN 10, HR อยู่ VLAN 20 และ Server0 อยู่หลัง Router1 ระบบต้องใช้ได้ตอนนี้และหลังไฟดับ จึงต้องบันทึก startup-config ให้ถูกด้วย',
      tasks: [
        ['Sales1 Ping ไป HR1 ได้', (c) => c.reach('sales1', 'hr1')],
        ['Sales1 และ HR1 Ping ไป Server0 ได้', (c) => c.reachAll([['sales1', 'sv0'], ['hr1', 'sv0']])],
        ['รีบูต Router และ Switch ทุกตัวแล้วยังใช้ได้ทั้งหมด', async (c) => (await c.reboot()) && c.reachAll([['sales1', 'hr1'], ['sales1', 'sv0'], ['hr1', 'sv0']])],
        ['ทุกเครื่องยังใช้ IP เดิม', (c) => c.keepsIp({ sales1: '192.168.10.1', hr1: '192.168.20.1', sv0: '192.168.30.10' })],
      ],
      faults: [
        { on: 'r0-route', look: 'ใช้ show differences ที่ Router แต่ละตัว ดูว่ามีใครแก้ค่าแล้วไม่ได้บันทึก', where: 'Router0', answer: 'เส้นทางไป 192.168.30.0 หายจาก running-config ของ Router0 แต่ยังอยู่ใน startup-config ให้ reload โดยไม่บันทึก หรือใส่ ip route กลับ', apply: patch('r0', { routes: [] }) },
        { on: 'r1-startup', look: 'ตอนนี้ทุกอย่างใช้ได้ แต่ถ้าไฟดับจะไม่เหลือค่าอะไร ใช้ show startup-config ดูทีละเครื่อง', where: 'Router1', answer: 'Router1 ไม่เคยบันทึก startup-config ให้พิมพ์ copy running-config startup-config', apply: patch('r1', { startup: '' }) },
        { on: 'sw-p2-startup', look: 'เทียบ startup-config กับ running-config ของ Switch', where: 'Switch0', answer: 'startup-config ของ Switch0 เป็นชุดเก่าที่ p2 ยังไม่อยู่ VLAN 20 ให้บันทึกค่าปัจจุบันทับ', apply: patchStartup('sw0', ' switchport access vlan 20\n', '') },
        { on: 'sw-p2', look: 'ดูสีของไฟบนสายแต่ละเส้น', where: 'Switch0 พอร์ต p2', answer: 'Switch0 พอร์ต p2 (HR1) ถูก shutdown ไว้ใน running-config ให้สั่ง no shutdown', apply: patchPort('sw0', 1, { off: true }) },
        { on: 'r0-sub', look: 'ลอง Ping Gateway ของแต่ละวง แล้วใช้ show differences ที่ Router ตัวนั้น', where: 'Router0', answer: 'lan1.20 ของ Router0 ถูกแก้เป็น 192.168.20.253 ต้องเป็น 192.168.20.254 ตามที่อยู่ใน startup-config', apply: (lab) => { at(lab, 'r0').ports[0].subs[1].ip = '192.168.20.253'; } },
        { on: 'r0-startup', look: 'ตอนนี้ใช้ได้ แต่ชุดที่บันทึกไว้เป็นของเก่า เทียบทั้งสองชุดในแท็บ Config', where: 'Router0', answer: 'startup-config ของ Router0 ยังใช้ 10.0.9.1 ที่ lan2 ให้บันทึกค่าปัจจุบันทับ', apply: patchStartup('r0', 'ip address 10.0.0.1 ', 'ip address 10.0.9.1 ') },
        { on: 'r1-route', look: 'ขาไปถึง Server แล้ว แต่ขากลับหลงทาง และค่าผิดถูกบันทึกไว้แล้วด้วย', where: 'Router1', answer: 'Router1 ส่งวง 192.168.10.0 ไปที่ 10.0.0.9 ทั้งสองชุด ต้องเป็น 10.0.0.1 แก้แล้วบันทึกใหม่', apply: (lab) => { at(lab, 'r1').routes[0].via = '10.0.0.9'; patchStartup('r1', '192.168.10.0 255.255.255.0 10.0.0.1', '192.168.10.0 255.255.255.0 10.0.0.9')(lab); } },
        { on: 'sw-trunk', look: 'ใช้ show interfaces trunk แล้วดูว่า VLAN ของทุกแผนกผ่านหรือไม่', where: 'Switch0 พอร์ต p8', answer: 'Trunk ที่ p8 ของ Switch0 ให้ผ่านแค่ VLAN 10 ทั้งสองชุด ต้องเพิ่ม VLAN 20 แล้วบันทึก', apply: (lab) => { at(lab, 'sw0').ports[7].allowed = '10'; patchStartup('sw0', 'allowed vlan 10,20', 'allowed vlan 10')(lab); } },
        { on: 'r1-lan1', look: 'ใช้ show ip interface brief ดูว่าพอร์ตไหนไม่ทำงาน', where: 'Router1 พอร์ต lan1', answer: 'lan1 ของ Router1 ถูก shutdown ทั้งสองชุด ให้สั่ง no shutdown แล้วบันทึก', apply: (lab) => { at(lab, 'r1').ports[0].off = true; patchStartup('r1', ' ip address 192.168.30.254 255.255.255.0', ' ip address 192.168.30.254 255.255.255.0\n shutdown')(lab); } },
        { on: 'r0-acl', look: 'ใช้ show access-lists ที่ Router แล้วดูว่ากฎนั้นอยู่ใน startup-config ด้วยหรือไม่', where: 'Router0', answer: 'มีคนเพิ่มกฎ deny icmp ที่ Router0 โดยไม่บันทึก ให้ลบด้วย no ip access-list extended NETLAB หรือ reload', apply: patch('r0', { acl: [denyAll('icmp')] }) },
      ],
    },
    {
      key: 'gateway',
      title: 'Gateway สองตัวกับผู้ให้บริการ',
      about: 'Gateway สำรอง, OSPF, BGP, NAT และการจอง IP ในแล็บเดียว',
      lab: () => ({
        devices: [
          server('sv0', 'Server0', -400, 90, '192.168.1.10', '192.168.1.254', {
            services: {
              dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: MASK, gateway: '192.168.1.254', dns: '' }], excluded: [{ start: '192.168.1.100', end: '192.168.1.109' }], reserved: [{ mac: '02:4e:4c:00:07:01', ip: '192.168.1.50' }] },
              web: { on: true, port: 80, title: 'เว็บของบริษัท' },
            },
          }),
          pc('pc0', 'PC0', -400, -40, '192.168.1.1', '192.168.1.254'),
          pc('pc1', 'PC1', -400, 220, '', '', { dhcp: true, ports: [{ mac: '02:4e:4c:00:07:01' }] }),
          box('switch', 'sw0', 'Switch0', -230, 90),
          box('router', 'r0', 'GatewayA', -80, -40, { routing: 'ospf', ports: [lan('192.168.1.252', { passive: true, standby: { group: 1, ip: '192.168.1.254', priority: 110, preempt: true } }), lan('10.0.0.1')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '10.0.0.3' }] }),
          box('router', 'r1', 'GatewayB', -80, 220, { routing: 'ospf', ports: [lan('192.168.1.253', { passive: true, standby: { group: 1, ip: '192.168.1.254', priority: 100, preempt: false } }), lan('10.0.0.2')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '10.0.0.3' }] }),
          box('switch', 'sw1', 'Switch1', 70, 90),
          box('router', 'r2', 'Edge', 210, -40, { routing: 'ospf', ports: [lan('10.0.0.3', { nat: 'inside' }), lan('203.0.113.2', { nat: 'outside' })], natStatic: [{ inside: '192.168.1.10', outside: '203.0.113.10' }], natPool: { start: '203.0.113.20', end: '203.0.113.30', overload: true }, bgp: { as: 65001, peers: [{ ip: '203.0.113.1', as: 65002 }], networks: [{ dest: '203.0.113.0', mask: MASK }] } }),
          box('router', 'r3', 'ISP', 340, 90, { ports: [lan('203.0.113.1'), lan('198.51.100.1')], bgp: { as: 65002, peers: [{ ip: '203.0.113.2', as: 65001 }], networks: [{ dest: '198.51.100.0', mask: MASK }] } }),
          server('sv1', 'WebNet', 430, 220, '198.51.100.50', '198.51.100.1', { services: { web: { on: true, port: 80, title: 'เว็บบนอินเทอร์เน็ต' } } }),
        ],
        links: [
          wire('sv0', 0, 'sw0', 0), wire('pc0', 0, 'sw0', 1), wire('pc1', 0, 'sw0', 2), wire('r0', 0, 'sw0', 6), wire('r1', 0, 'sw0', 7),
          wire('r0', 1, 'sw1', 0), wire('r1', 1, 'sw1', 1), wire('r2', 0, 'sw1', 7), wire('r2', 1, 'r3', 0), wire('r3', 1, 'sv1', 0),
        ],
      }),
      goal: 'บริษัทมี GatewayA เป็นตัวหลักและ GatewayB เป็นตัวสำรอง ใช้ IP ร่วม 192.168.1.254 ภายในใช้ OSPF Area 0, Edge (AS 65001) ต่อกับ ISP (AS 65002) ด้วย BGP และทำ NAT โดย Server0 ใช้ 203.0.113.10',
      tasks: [
        ['PC0 และ PC1 เปิด http://198.51.100.50 ได้ โดย GatewayA เป็นตัวหลัก', async (c) => c.standbyRole('r0', '192.168.1.254') === 'active' && (await c.fetches('pc0', '198.51.100.50', 80)) && c.fetches('pc1', '198.51.100.50', 80)],
        ['PC1 ได้ IP 192.168.1.50 ที่จองไว้', (c) => c.leased('pc1') && c.find('pc1').ip === '192.168.1.50'],
        ['ถ้า GatewayA ล่ม PC0 และ PC1 ยังเปิด http://198.51.100.50 ได้', async (c) => {
          if (!c.find('r0')) return false;
          c.net.removeDevice(c.find('r0').id);
          return (await c.fetches('pc0', '198.51.100.50', 80)) && c.fetches('pc1', '198.51.100.50', 80);
        }],
        ['WebNet เปิดเว็บของ Server0 ที่ http://203.0.113.10 ได้', (c) => c.fetches('sv1', '203.0.113.10', 80)],
      ],
      faults: [
        { on: 'r1-standby', look: 'ใช้ show standby ที่ Gateway ทั้งสองตัว แล้วเทียบ IP ร่วม', where: 'GatewayB แท็บ Gateway สำรอง', answer: 'GatewayB ตั้ง IP ร่วมเป็น 192.168.1.251 ต้องเป็น 192.168.1.254 เหมือน GatewayA', apply: patchPort('r1', 0, { standby: { group: 1, ip: '192.168.1.251', priority: 100, preempt: false } }) },
        { on: 'r1-standby', look: 'ใช้ show standby ที่ Gateway ทั้งสองตัว ว่ามีตัวสำรองหรือไม่', where: 'GatewayB แท็บ Gateway สำรอง', answer: 'GatewayB ไม่ได้อยู่ในกลุ่ม Gateway สำรอง ให้ตั้งกลุ่ม 1 และ IP ร่วม 192.168.1.254 ที่ lan1', apply: patchPort('r1', 0, { standby: null }) },
        { on: 'r0-standby', look: 'ใช้ show standby ดูว่าใครเป็นตัวหลัก แล้วเทียบ Priority', where: 'GatewayA แท็บ Gateway สำรอง', answer: 'GatewayA มี Priority 90 ต่ำกว่า GatewayB จึงไม่ได้เป็นตัวหลัก ต้องมากกว่า 100 เช่น 110', apply: patchPort('r0', 0, { standby: { group: 1, ip: '192.168.1.254', priority: 90, preempt: true } }) },
        { on: 'r1-ospf', look: 'ใช้ show ip ospf neighbor ที่ทุก Router แล้วดูว่าใครไม่มีเพื่อนบ้าน', where: 'GatewayB พอร์ต lan2', answer: 'lan2 ของ GatewayB อยู่ OSPF Area 1 ต้องเป็น Area 0 เหมือน Router อื่นในวง', apply: patchPort('r1', 1, { area: 1 }) },
        { on: 'r1-ospf', look: 'ใช้ show ip ospf interface brief ที่ GatewayB', where: 'GatewayB พอร์ต lan2', answer: 'lan2 ของ GatewayB เป็น Passive จึงไม่คุยกับ Edge ต้องเป็น Passive เฉพาะ lan1', apply: patchPort('r1', 1, { passive: true }) },
        { on: 'r1-route', look: 'ถ้า GatewayA ล่ม GatewayB รู้ทางออกอินเทอร์เน็ตหรือไม่ ดูด้วย show ip route', where: 'GatewayB แท็บตาราง Routing', answer: 'GatewayB ไม่มี Default Route ให้เพิ่ม ip route 0.0.0.0 0.0.0.0 10.0.0.3', apply: patch('r1', { routes: [] }) },
        { on: 'r0-route', look: 'ใช้ tracert จาก PC0 แล้วดูว่าหยุดที่ Router ตัวไหน', where: 'GatewayA แท็บตาราง Routing', answer: 'Default Route ของ GatewayA ชี้ไป 10.0.0.9 ซึ่งไม่มีอยู่ ต้องเป็น 10.0.0.3', apply: patch('r0', { routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '10.0.0.9' }] }) },
        { on: 'bgp', look: 'ใช้ show ip bgp ที่ Edge แล้วดูสถานะของเพื่อนบ้าน', where: 'Edge แท็บ BGP', answer: 'Edge ใส่ AS ของ ISP เป็น 65003 ต้องเป็น 65002', apply: patch('r2', { bgp: { as: 65001, peers: [{ ip: '203.0.113.1', as: 65003 }], networks: [{ dest: '203.0.113.0', mask: MASK }] } }) },
        { on: 'bgp', look: 'BGP เชื่อมต่อแล้วแต่ได้เส้นทางครบหรือไม่ ใช้ show ip bgp ที่ Edge และ ISP', where: 'ISP แท็บ BGP', answer: 'ISP ไม่ได้ประกาศวง 198.51.100.0/24 ให้เพิ่มในหัวข้อวงที่ประกาศ', apply: patch('r3', { bgp: { as: 65002, peers: [{ ip: '203.0.113.2', as: 65001 }], networks: [] } }) },
        { on: 'nat-static', look: 'คนนอกเรียก IP ภายนอกแล้วไปถึงเครื่องไหน ดูแท็บ NAT', where: 'Edge แท็บ NAT', answer: 'NAT แบบ Static จับคู่ 203.0.113.10 กับ 192.168.1.11 ต้องเป็น 192.168.1.10 ซึ่งคือ Server0', apply: patch('r2', { natStatic: [{ inside: '192.168.1.11', outside: '203.0.113.10' }] }) },
        { on: 'nat-pool', look: 'ข้อมูลออกไปถึง WebNet แต่ไม่กลับมา ดู IP ต้นทางหลังทำ NAT ในรายการเหตุการณ์', where: 'Edge แท็บ NAT', answer: 'Pool ของ NAT เป็น 203.0.114.20 ถึง 203.0.114.30 ซึ่ง ISP ไม่รู้จัก ต้องเป็น 203.0.113.20 ถึง 203.0.113.30', apply: patch('r2', { natPool: { start: '203.0.114.20', end: '203.0.114.30', overload: true } }) },
        { on: 'dhcp-reserve', look: 'เทียบ MAC ของ PC1 กับรายการจองใน Server0', where: 'Server0 แท็บ DHCP', answer: 'รายการจอง 192.168.1.50 ใช้ MAC ของเครื่องอื่น ให้ลบแล้วจองใหม่ให้ PC1 จากนั้นพิมพ์ ipconfig /renew ที่ PC1', apply: patchService('sv0', 'dhcp', { reserved: [{ mac: '02:4e:4c:00:07:10', ip: '192.168.1.50' }] }) },
        { on: 'dhcp-gateway', look: 'ปกติใช้ได้ แต่พอ GatewayA ล่ม บางเครื่องออกไม่ได้ ดู ipconfig /all ของแต่ละเครื่อง', where: 'Server0 แท็บ DHCP', answer: 'ช่วงแจกให้ Gateway เป็น 192.168.1.252 ซึ่งเป็น IP ของ GatewayA ต้องเป็น IP ร่วม 192.168.1.254 แล้วพิมพ์ ipconfig /renew ที่ PC1', apply: (lab) => { at(lab, 'sv0').services.dhcp.pools[0].gateway = '192.168.1.252'; } },
        { on: 'pc0', look: 'ปกติใช้ได้ แต่พอ GatewayA ล่ม บางเครื่องออกไม่ได้ ดู Default Gateway ของแต่ละเครื่อง', where: 'PC0', answer: 'PC0 ใช้ Default Gateway 192.168.1.252 ซึ่งเป็น IP ของ GatewayA ต้องเป็น IP ร่วม 192.168.1.254', apply: patch('pc0', { gateway: '192.168.1.252' }) },
      ],
    },
    {
      key: 'secure',
      title: 'สำนักงานใหญ่ที่มี Firewall และ VPN',
      about: 'Firewall Zone, VPN, DHCP Snooping, ARP Inspection และ DHCPv6 ในแล็บเดียว',
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -430, -20, '192.168.1.1', '192.168.1.254', { ports: [{ mac: '02:4e:4c:00:08:01' }] }),
          pc('pc1', 'PC1', -430, 150, '', '', { dhcp: true, v6: { mode: 'dhcp' }, ports: [{ mac: '02:4e:4c:00:08:02' }] }),
          box('switch', 'sw0', 'Switch0', -270, 60, {
            snooping: { on: true, vlans: '' }, inspection: { on: true, vlans: '' }, arpAllow: [{ mac: '02:4e:4c:00:08:01', vlan: 1, ip: '192.168.1.1' }],
            ports: Array.from({ length: 8 }, (_, i) => (i === 7 ? { dhcpTrust: true, arpTrust: true } : {})),
          }),
          box('router', 'r0', 'HeadOffice', -90, 60, {
            zones: ['INSIDE', 'DMZ', 'OUTSIDE'],
            ports: [lan('192.168.1.254', { zone: 'INSIDE', helper: '192.0.2.10', ip6: '2001:db8:1::1', helper6: '2001:db8:2::10' }), lan('192.0.2.254', { zone: 'DMZ', ip6: '2001:db8:2::1' }), lan('203.0.113.2', { zone: 'OUTSIDE' })],
            zoneRules: [{ from: 'INSIDE', to: 'DMZ', proto: 'any' }, { from: 'INSIDE', to: 'OUTSIDE', proto: 'any' }, { from: 'OUTSIDE', to: 'DMZ', proto: 'http' }],
            routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }],
            vpns: [{ seq: 10, peer: '198.51.100.2', secret: 'hq-branch-2024', local: '192.168.1.0', localMask: MASK, remote: '192.168.2.0', remoteMask: MASK }],
          }),
          server('sv0', 'DMZServer', -90, 230, '192.0.2.10', '192.0.2.254', {
            v6: { mode: 'static', addr: '2001:db8:2::10', prefix: 64, gateway: '2001:db8:2::1' },
            services: {
              dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: MASK, gateway: '192.168.1.254', dns: '192.0.2.10' }] },
              dhcp6: { on: true, pools: [{ start: '2001:db8:1::100', end: '2001:db8:1::1ff', dns: '' }] },
              dns: { on: true, records: [{ name: 'www.lab', ip: '192.0.2.10' }] },
              web: { on: true, port: 80, title: 'เว็บของบริษัท' },
            },
          }),
          box('router', 'r1', 'Internet', 110, -60, { ports: [lan('203.0.113.1'), lan('198.51.100.1'), lan('198.18.0.1')], routes: [{ dest: '192.0.2.0', mask: MASK, via: '203.0.113.2' }] }),
          pc('pc3', 'Visitor', 110, -220, '198.18.0.50', '198.18.0.1'),
          box('router', 'r2', 'Branch', 290, 60, {
            ports: [lan('192.168.2.254'), lan('198.51.100.2')], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '198.51.100.1' }],
            vpns: [{ seq: 10, peer: '203.0.113.2', secret: 'hq-branch-2024', local: '192.168.2.0', localMask: MASK, remote: '192.168.1.0', remoteMask: MASK }],
          }),
          pc('pc2', 'BranchPC', 430, 180, '192.168.2.1', '192.168.2.254'),
        ],
        links: [
          wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'sv0', 0), wire('r0', 2, 'r1', 0),
          wire('r1', 2, 'pc3', 0), wire('r1', 1, 'r2', 1), wire('r2', 0, 'pc2', 0),
        ],
      }),
      goal: 'HeadOffice แบ่ง Zone เป็น INSIDE, DMZ และ OUTSIDE มี VPN ไป Branch (กุญแจ hq-branch-2024) ส่วน DMZServer แจก IPv4 และ IPv6 ให้วง 192.168.1.0/24 ผ่าน Relay และ Switch0 กัน DHCP กับ ARP ปลอมไว้',
      tasks: [
        ['PC1 ได้ IP จาก DHCP และเปิด http://www.lab ได้', async (c) => c.leased('pc1') && c.fetches('pc1', 'www.lab', 80)],
        ['PC0 Ping ไป BranchPC ผ่าน VPN ได้', (c) => c.reach('pc0', 'pc2')],
        ['Visitor เปิดเว็บของ DMZServer ได้ แต่ Ping ไม่ได้', async (c) => (await c.opens('pc3', 'sv0', 80)) && c.blocked([['pc3', 'sv0']])],
        ['PC1 ได้ที่อยู่จาก DHCPv6 และ Ping ไป DMZServer ด้วย IPv6 ได้', async (c) => c.leased6('pc1') && c.reach6('pc1', 'sv0')],
      ],
      faults: [
        { on: 'vpn', look: 'ใช้ show crypto session ที่ HeadOffice และ Branch แล้วอ่านเหตุผลที่อุโมงค์ไม่ขึ้น', where: 'Branch แท็บ VPN', answer: 'กุญแจ VPN ที่ Branch เป็น hq-branch-2023 ต้องเป็น hq-branch-2024 ให้ตรงกับ HeadOffice', apply: (lab) => { at(lab, 'r2').vpns[0].secret = 'hq-branch-2023'; } },
        { on: 'vpn', look: 'ใช้ show crypto map เทียบวงที่ป้องกันของทั้งสองฝั่ง ต้องสลับกันพอดี', where: 'HeadOffice แท็บ VPN', answer: 'วงอีกฝั่งใน VPN ของ HeadOffice เป็น 192.168.20.0/24 ต้องเป็น 192.168.2.0/24', apply: (lab) => { at(lab, 'r0').vpns[0].remote = '192.168.20.0'; } },
        { on: 'vpn', look: 'ใช้ show crypto session แล้วดูว่า IP ของอีกฝั่งมีอยู่จริงหรือไม่', where: 'HeadOffice แท็บ VPN', answer: 'VPN ของ HeadOffice ชี้ไป 198.51.100.20 ต้องเป็น 198.51.100.2 ซึ่งคือ Branch', apply: (lab) => { at(lab, 'r0').vpns[0].peer = '198.51.100.20'; } },
        { on: 'branch-route', look: 'อุโมงค์ต้องมีเส้นทางไปหา Router อีกฝั่งก่อน ดูด้วย show ip route ที่ Branch', where: 'Branch แท็บตาราง Routing', answer: 'Default Route ของ Branch ชี้ไป 198.51.100.9 ต้องเป็น 198.51.100.1', apply: patch('r2', { routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '198.51.100.9' }] }) },
        { on: 'zone-out', look: 'ใช้ show zone-pair security ดูว่า OUTSIDE ไป DMZ ให้อะไรผ่านบ้าง', where: 'HeadOffice แท็บ Firewall', answer: 'กฎ OUTSIDE ไป DMZ เปิดทั้งหมด คนนอกจึง Ping เข้า DMZ ได้ ต้องให้ผ่านแค่ HTTP', apply: (lab) => { at(lab, 'r0').zoneRules[2].proto = 'any'; } },
        { on: 'zone-out', look: 'ใช้ show zone-pair security ดูว่ามีกฎครบทุกคู่ที่ต้องใช้หรือไม่', where: 'HeadOffice แท็บ Firewall', answer: 'ไม่มีกฎ OUTSIDE ไป DMZ คนนอกจึงเปิดเว็บไม่ได้ ให้เพิ่มกฎ HTTP', apply: (lab) => { at(lab, 'r0').zoneRules.splice(2, 1); } },
        { on: 'zone-in', look: 'Ping จากภายในไป DMZ ได้ แต่เปิดเว็บไม่ได้ ให้ดูชนิดที่กฎให้ผ่าน', where: 'HeadOffice แท็บ Firewall', answer: 'กฎ INSIDE ไป DMZ ให้ผ่านแค่ ICMP ต้องให้ผ่านทั้งหมด', apply: (lab) => { at(lab, 'r0').zoneRules[0].proto = 'icmp'; } },
        { on: 'zone-port', look: 'ใช้ show zone security ดูว่าทุกพอร์ตอยู่ใน Zone ที่ถูกต้องหรือไม่', where: 'HeadOffice แท็บ Firewall', answer: 'พอร์ต lan2 ของ HeadOffice ไม่ได้อยู่ใน Zone ใด ต้องเป็น DMZ', apply: patchPort('r0', 1, { zone: '' }) },
        { on: 'snooping', look: 'ดูแท็บความปลอดภัย เลือก กัน DHCP/ARP ปลอม ของ Switch0 ว่าพอร์ตไหนทิ้ง DHCP ไป', where: 'Switch0 พอร์ต p8', answer: 'p8 ของ Switch0 ไม่ได้ตั้งเชื่อถือ DHCP คำตอบจาก DMZServer จึงถูกทิ้ง ให้ตั้ง ip dhcp snooping trust แล้วขอ IP ใหม่ที่ PC1', apply: patchPort('sw0', 7, { dhcpTrust: false }) },
        { on: 'inspection-port', look: 'ใช้ show ip arp inspection ที่ Switch0 แล้วดูว่า ARP ของใครถูกทิ้ง', where: 'Switch0 พอร์ต p8', answer: 'p8 ของ Switch0 ไม่ได้ตั้งเชื่อถือ ARP คำตอบของ Gateway จึงถูกทิ้ง ให้ตั้ง ip arp inspection trust', apply: patchPort('sw0', 7, { arpTrust: false }) },
        { on: 'inspection-pc0', look: 'PC0 ตั้ง IP เอง ดูว่ารายการ MAC กับ IP ใน Switch0 ตรงกับเครื่องจริงหรือไม่', where: 'Switch0 แท็บความปลอดภัย เลือก กัน DHCP/ARP ปลอม', answer: 'Switch0 จดว่า PC0 ใช้ 192.168.1.11 ต้องเป็น 192.168.1.1', apply: (lab) => { at(lab, 'sw0').arpAllow[0].ip = '192.168.1.11'; } },
        { on: 'relay', look: 'PC1 อยู่คนละวงกับ Server ใครเป็นคนส่งต่อคำขอ DHCP', where: 'HeadOffice พอร์ต lan1', answer: 'DHCP Relay ของ lan1 ชี้ไป 192.0.2.11 ต้องเป็น 192.0.2.10 แล้วขอ IP ใหม่ที่ PC1', apply: patchPort('r0', 0, { helper: '192.0.2.11' }) },
        { on: 'relay6', look: 'PC1 ได้ IPv4 แต่ไม่ได้ IPv6 ดูค่า DHCPv6 Relay ในแท็บ IPv6', where: 'HeadOffice แท็บ IPv6', answer: 'lan1 ของ HeadOffice ไม่ได้ตั้ง DHCPv6 Relay ต้องเป็น 2001:db8:2::10 แล้วพิมพ์ ipconfig /renew6 ที่ PC1', apply: patchPort('r0', 0, { helper6: '' }) },
        { on: 'dhcp6', look: 'คำขอ DHCPv6 ไปถึง Server แล้ว แต่ Server ตอบหรือไม่', where: 'DMZServer แท็บ DHCP', answer: 'ช่วงแจกของ DHCPv6 เป็น 2001:db8:11::100 ต้องเป็น 2001:db8:1::100 ให้ตรงกับวงของ PC1', apply: patchService('sv0', 'dhcp6', { pools: [{ start: '2001:db8:11::100', end: '2001:db8:11::1ff', dns: '' }] }) },
        { on: 'server-gateway6', look: 'Server ได้รับคำขอแล้วส่งคำตอบกลับไปได้หรือไม่ ดูแท็บ IPv6 ของ Server', where: 'DMZServer แท็บ IPv6', answer: 'Default Gateway ของ IPv6 ที่ DMZServer เป็น 2001:db8:2::9 ต้องเป็น 2001:db8:2::1', apply: (lab) => { at(lab, 'sv0').v6.gateway = '2001:db8:2::9'; } },
      ],
    },
    {
      key: 'access',
      title: 'ชั้นสายและ Switch',
      about: 'สาย ความเร็ว PoE, Voice VLAN และ Guard',
      lab: () => {
        const ports = (first) => [...first, {}, {}, {}, {}, {}, {}, {}, {}].slice(0, 7).concat({ mode: 'trunk' });
        return {
          devices: [
            box('switch', 'sw0', 'Switch0', -210, -120, { priority: 4096, ports: ports([{ vlan: 10, voice: 20, fast: true, bpduGuard: true }, { vlan: 10 }]) }),
            box('switch', 'sw1', 'Switch1', 230, -120, { ports: ports([{ vlan: 10 }, { vlan: 20 }]) }),
            pc('ph', 'IPPhone0', -310, 40, '192.168.20.1', '', { model: 'ipphone', power: 'poe' }), pc('pc0', 'PC0', -400, 180, '192.168.10.1'),
            box('ap', 'ap0', 'AP0', -90, 60, { power: 'poe' }), { ...host('laptop')('lp0', 'Laptop0', -60, 210, '192.168.10.2'), dhcp: false, wifi: { ssid: 'NetLab-WiFi', password: '' } },
            server('sv0', 'FileServer', 150, 90, '192.168.10.10'), server('sv1', 'VoiceServer', 340, 90, '192.168.20.10'),
          ],
          links: [{ ...wire('sw0', 7, 'sw1', 7), cable: 'fiber', length: 400 }, wire('ph', 0, 'sw0', 0), wire('pc0', 0, 'ph', 1), wire('ap0', 0, 'sw0', 1), wire('sv0', 0, 'sw1', 0), wire('sv1', 0, 'sw1', 1)],
        };
      },
      goal: 'โทรศัพท์และ Access Point รับไฟจาก Switch0 คอมพิวเตอร์ต่อหลังโทรศัพท์ ข้อมูลอยู่ VLAN 10 เสียงอยู่ VLAN 20 และสองตึกห่างกัน 400 เมตร',
      tasks: [
        ['PC0 Ping ไป FileServer ได้', (c) => c.reach('pc0', 'sv0')],
        ['โทรศัพท์ Ping ไป VoiceServer ได้', (c) => c.reach('ph', 'sv1')],
        ['Laptop0 ใช้ Wi-Fi และ Ping ไป FileServer ได้', (c) => c.reach('lp0', 'sv0')],
        ['ไม่มีสายที่ทำให้ข้อมูลเสีย', (c) => [...c.net.links.values()].every((l) => l.wireless || (!l.loss && !l.state.fault && !l.state.flaw))],
      ],
      faults: [
        { on: 'trunk-cable', look: 'ข้ามตึกไม่ได้เลย ให้ดับเบิลคลิกดูสถานะของสายระหว่าง Switch', where: 'สายระหว่าง Switch0 กับ Switch1', answer: 'สายระหว่างตึกยาว 400 เมตรแต่เป็นทองแดง ต้องเป็นไฟเบอร์', apply: (lab) => { delete lab.links[0].cable; } },
        { on: 'trunk-cable', look: 'พอร์ตระหว่าง Switch ไม่ขึ้น ใช้ show interfaces counters errors เทียบความเร็วของสองฝั่ง', where: 'พอร์ต p8 ของ Switch0 และ Switch1', answer: 'p8 ของ Switch0 ตั้งไว้ 100 Mbps แต่ Switch1 ตั้ง 1000 ให้เป็น auto ทั้งคู่', apply: (lab) => { at(lab, 'sw0').ports[7].speed = 100; at(lab, 'sw1').ports[7].speed = 1000; } },
        { on: 'server-port', look: 'ใช้งานได้แต่ข้อมูลเสียเป็นบางครั้ง ให้ดู Duplex ของพอร์ตที่ไป FileServer', where: 'Switch1 พอร์ต p1', answer: 'p1 ของ Switch1 ตั้ง 100 Full ตายตัว FileServer จึงเดาเป็น Half ให้ตั้งเป็น auto', apply: patchPort('sw1', 0, { speed: 100, duplex: 'full' }) },
        { on: 'poe', look: 'โทรศัพท์กับทุกเครื่องที่ต่อผ่านมันดับพร้อมกัน ใช้ show power inline ที่ Switch0', where: 'Switch0 พอร์ต p1', answer: 'p1 ของ Switch0 ปิดการจ่ายไฟ (power inline never) ให้เปิดเป็น auto', apply: patchPort('sw0', 0, { poe: false }) },
        { on: 'poe', look: 'อุปกรณ์บางตัวไม่มีไฟ ใช้ show power inline ดูกำลังไฟรวม', where: 'Switch0 แท็บพอร์ต เลือก PoE และเสียง', answer: 'กำลังไฟรวมของ Switch0 เหลือ 10 W ไม่พอให้ Access Point ต้องได้อย่างน้อย 20 W', apply: patch('sw0', { poeBudget: 10 }) },
        { on: 'voice', look: 'คอมพิวเตอร์ใช้ได้แต่โทรศัพท์ใช้ไม่ได้ ให้ดู Voice VLAN', where: 'Switch0 พอร์ต p1', answer: 'Voice VLAN ของ p1 เป็น 30 ต้องเป็น 20', apply: patchPort('sw0', 0, { voice: 30 }) },
        { on: 'voice', look: 'โทรศัพท์รู้เลข VLAN จากใคร ลองดู show cdp neighbors ที่ Switch0', where: 'Switch0 แท็บเพิ่มเติม เลือก เพื่อนบ้าน', answer: 'Switch0 ปิด CDP และ LLDP โทรศัพท์จึงไม่รู้ Voice VLAN ให้เปิดอย่างน้อยหนึ่งตัว', apply: patch('sw0', { cdp: false }) },
        { on: 'guard', look: 'พอร์ตระหว่าง Switch ถูกปิดเอง ให้อ่านเหตุผลในหน้าพอร์ต', where: 'Switch1 พอร์ต p8', answer: 'p8 ของ Switch1 เปิด BPDU Guard ทั้งที่ต่อกับ Switch0 ให้ปิด BPDU Guard แล้วเปิดพอร์ตใหม่', apply: patchPort('sw1', 7, { bpduGuard: true }) },
        { on: 'guard', look: 'สายปกติแต่ STP ไม่ให้ข้อมูลผ่าน ใช้ show spanning-tree ที่ Switch1', where: 'Switch1 พอร์ต p8', answer: 'p8 ของ Switch1 เปิด Root Guard ทั้งที่เป็นทางไปหา Root Bridge ให้เลิกใช้', apply: patchPort('sw1', 7, { stpGuard: 'root' }) },
      ],
    },
    {
      key: 'manage',
      title: 'ดูแลอุปกรณ์จากศูนย์กลาง',
      about: 'SSH, RADIUS, Syslog, NTP, SNMP และ IP ของ Switch',
      lab: () => {
        const mgmt = (extra) => ({
          transport: 'ssh', domain: 'lab.local', key: true, login: 'aaa', users: [{ name: 'rescue', secret: 'lab789', level: 15 }], aaa: { proto: 'radius', host: '192.168.9.10', key: 'lab-key', fallback: true },
          logHosts: ['192.168.9.10'], ntp: ['192.168.9.10'], snmpRo: 'lab-read', ...extra,
        });
        return {
          devices: [
            pc('pc0', 'PC0', -330, 90, '192.168.1.1', '192.168.1.254'), box('switch', 'sw0', 'Switch0', -160, -70, { svis: [{ vlan: 1, ip: '192.168.1.2', mask: MASK }], gateway: '192.168.1.254', mgmt: mgmt() }),
            box('router', 'r0', 'Router0', 60, -70, { ports: [lan('192.168.1.254'), lan('192.168.9.254')], mgmt: mgmt() }), box('switch', 'sw1', 'Switch1', 260, -70),
            pc('adm', 'AdminPC', 180, 100, '192.168.9.1', '192.168.9.254'),
            server('sv0', 'AdminServer', 370, 100, '192.168.9.10', '192.168.9.254', { services: { aaa: { on: true, key: 'lab-key', users: [{ name: 'admin', secret: 'lab123', level: 15 }] }, syslog: { on: true }, ntp: { on: true } } }),
          ],
          links: [wire('pc0', 0, 'sw0', 0), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'sw1', 7), wire('adm', 0, 'sw1', 0), wire('sv0', 0, 'sw1', 1)],
        };
      },
      goal: 'AdminPC ต้องเข้า Router0 (192.168.9.254) และ Switch0 (192.168.1.2) ด้วย SSH ผู้ใช้ admin รหัส lab123 ที่เก็บใน AdminServer ทั้งสองเครื่องส่งบันทึกและเทียบเวลากับ AdminServer และอ่าน SNMP ได้ด้วย lab-read (ผู้ใช้สำรองในเครื่องคือ rescue รหัส lab789)',
      tasks: [
        ['AdminPC เข้า Router0 ด้วย SSH ผู้ใช้ admin ได้', async (c) => (await c.login('adm', '192.168.9.254', 'ssh', 'admin', 'lab123')) === 15],
        ['AdminPC เข้า Switch0 ด้วย SSH ผู้ใช้ admin ได้', async (c) => (await c.login('adm', '192.168.1.2', 'ssh', 'admin', 'lab123')) === 15],
        ['บันทึกของทั้งสองเครื่องไปถึง AdminServer', async (c) => (await c.logsReach('r0', 'sv0')) && c.logsReach('sw0', 'sv0')],
        ['ทั้งสองเครื่องเทียบเวลาได้', async (c) => (await c.timed('r0')) && c.timed('sw0')],
        ['อ่าน SNMP ของทั้งสองเครื่องด้วย lab-read ได้', async (c) => Boolean((await c.snmp('adm', '192.168.9.254', 'get', 'lab-read', 'sysName')).values && (await c.snmp('adm', '192.168.1.2', 'get', 'lab-read', 'sysName')).values)],
      ],
      faults: [
        { on: 'sw-gateway', look: 'PC0 Ping ไป Switch0 ได้ แต่คนละวงไปไม่ถึง Switch รู้ทางออกหรือไม่', where: 'Switch0 แท็บดูแลเครื่อง เลือก เข้าจากเครื่องอื่น', answer: 'Default Gateway ของ Switch0 ผิด ต้องเป็น 192.168.1.254', apply: (lab) => { at(lab, 'sw0').gateway = '192.168.1.253'; } },
        { on: 'sw-ip', look: 'AdminPC ไปไม่ถึง Switch0 ใช้ show ip interface brief หรือดู IP ของ VLAN', where: 'Switch0 แท็บเพิ่มเติม เลือก Layer 3', answer: 'IP ของ Switch0 อยู่ผิด VLAN ต้องอยู่ที่ VLAN 1', apply: (lab) => { at(lab, 'sw0').svis[0].vlan = 99; } },
        { on: 'r-aaa', look: 'ใช้ show logging ที่ Router0 ดูว่า RADIUS Server ตอบหรือไม่ rescue เข้าได้แต่ admin เข้าไม่ได้', where: 'Router0 แท็บดูแลเครื่อง เลือก เข้าจากเครื่องอื่น', answer: 'กุญแจร่วมของ Router0 ไม่ตรงกับ AdminServer ต้องเป็น lab-key', apply: (lab) => { at(lab, 'r0').mgmt.aaa.key = 'labkey'; } },
        { on: 'r-ssh', look: 'ใช้ show ip ssh ที่ Router0', where: 'Router0 แท็บดูแลเครื่อง เลือก เข้าจากเครื่องอื่น', answer: 'Router0 ยังไม่ได้สร้างกุญแจของ SSH', apply: (lab) => { at(lab, 'r0').mgmt.key = false; } },
        { on: 'sw-ssh', look: 'ใช้ show ip ssh ที่ Switch0 ว่าเปิดให้เข้าด้วยอะไร', where: 'Switch0 แท็บดูแลเครื่อง เลือก เข้าจากเครื่องอื่น', answer: 'Switch0 เปิดเฉพาะ Telnet ต้องเป็น SSH', apply: (lab) => { at(lab, 'sw0').mgmt.transport = 'telnet'; } },
        { on: 'r-log', look: 'ใช้ show logging ที่ Router0 ดูระดับที่ส่ง', where: 'Router0 แท็บดูแลเครื่อง เลือก Syslog NTP SNMP', answer: 'Router0 ส่งเฉพาะระดับ 0 ถึง 1 เหตุการณ์ทั่วไปจึงไม่ถูกส่ง', apply: (lab) => { at(lab, 'r0').mgmt.logLevel = 1; } },
        { on: 'sw-ntp', look: 'ใช้ show ntp status ที่ Switch0', where: 'Switch0 แท็บดูแลเครื่อง เลือก Syslog NTP SNMP', answer: 'NTP Server ของ Switch0 ผิด ต้องเป็น 192.168.9.10', apply: (lab) => { at(lab, 'sw0').mgmt.ntp = ['192.168.9.11']; } },
        { on: 'sv-services', look: 'ไม่มีเครื่องไหนเทียบเวลาได้เลย ให้ดูที่ Server', where: 'AdminServer แท็บดูแลเครือข่าย เลือก บันทึกและเวลา', answer: 'AdminServer ปิดบริการ NTP อยู่', apply: (lab) => { at(lab, 'sv0').services.ntp.on = false; } },
        { on: 'snmp', look: 'ลอง snmpget จาก AdminPC แล้วใช้ show snmp ที่ Switch0', where: 'Switch0 แท็บดูแลเครื่อง เลือก Syslog NTP SNMP', answer: 'Community ของ Switch0 ไม่ใช่ lab-read', apply: (lab) => { at(lab, 'sw0').mgmt.snmpRo = 'lab-reed'; } },
        { on: 'acl', look: 'Ping ข้ามวงได้ แต่บางบริการไม่ผ่าน ใช้ show access-lists ที่ Router0', where: 'Router0 แท็บ ACL', answer: 'Router0 มีกฎห้าม SSH อยู่', apply: (lab) => { at(lab, 'r0').acl = [{ action: 'deny', proto: 'ssh', src: '0.0.0.0', srcMask: '0.0.0.0', dst: '0.0.0.0', dstMask: '0.0.0.0', port: -1, vlan: 0 }]; } },
      ],
    },
    {
      key: 'wireless',
      title: 'Wi-Fi ของบริษัท',
      about: 'ตัวควบคุม AP, 802.1X, RADIUS และช่องสัญญาณ',
      lab: () => {
        const user = (name, secret) => ({ ssid: 'Company', user: name, password: secret });
        return {
          devices: [
            box('switch', 'sw0', 'Switch0', 0, -180),
            server('wlc', 'WLC0', -250, -180, '192.168.1.5', '', { model: 'wlc', services: { wlc: { on: true, ssid: 'Company', security: 'wpa2-enterprise', radio: { band: '2.4', power: 'medium' }, radius: { ip: '192.168.1.10', key: 'lab-key' } } } }),
            server('sv0', 'RadiusServer', 250, -180, '192.168.1.10', '', { services: { aaa: { on: true, key: 'lab-key', users: [{ name: 'somchai', secret: 'lab123', level: 1 }, { name: 'somsri', secret: 'lab456', level: 1 }] }, web: { on: true, port: 80, title: 'ข่าวในบริษัท' } } }),
            box('ap', 'ap0', 'AP0', -200, 0, { ip: '192.168.1.21', mask: MASK, wlc: '192.168.1.5' }), box('ap', 'ap1', 'AP1', 200, 0, { ip: '192.168.1.22', mask: MASK, wlc: '192.168.1.5' }),
            laptop('lt0', 'Laptop0', -200, 150, '192.168.1.1', '', { dhcp: false, wifi: user('somchai', 'lab123') }), laptop('lt1', 'Laptop1', 200, 150, '192.168.1.2', '', { dhcp: false, wifi: user('somsri', 'lab456') }),
          ],
          links: [wire('wlc', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('ap0', 0, 'sw0', 2), wire('ap1', 0, 'sw0', 3)],
        };
      },
      goal: 'somchai (รหัส lab123) ที่ Laptop0 และ somsri (รหัส lab456) ที่ Laptop1 ต้องเข้า Wi-Fi ชื่อ Company ด้วย 802.1X ได้ AP ทั้งสองตัวรับค่าจาก WLC0 (192.168.1.5)',
      tasks: [
        ['Laptop0 Ping ไป RadiusServer ได้', (c) => c.reach('lt0', 'sv0')],
        ['Laptop1 Ping ไป RadiusServer ได้', (c) => c.reach('lt1', 'sv0')],
        ['AP0 และ AP1 รับค่าจาก WLC0 แล้ว', (c) => ['ap0', 'ap1'].every((id) => c.find(id) && c.find(id).wlc === '192.168.1.5' && (c.net.joinStatus(c.find(id)) || {}).ok)],
        ['Wi-Fi ยังใช้ 802.1X และไม่มีใครรบกวนกัน', (c) => ['ap0', 'ap1'].every((id) => c.find(id) && NL.Wifi.SECURITY[NL.Wifi.securityOf(c.find(id))].login) && c.all('laptop').every((d) => { const link = c.net.links.get(d.ports[0].link); return link && !link.loss; })],
      ],
      faults: [
        { on: 'radius-key', look: 'Laptop เข้า Wi-Fi ไม่ได้ทั้งสองเครื่อง ดูข้อความในหน้าตั้งค่าของ Laptop0', where: 'WLC0 แท็บควบคุม AP เทียบกับ RadiusServer แท็บ AAA', answer: 'กุญแจร่วมที่ WLC0 ไม่ตรงกับ RadiusServer ต้องเป็น lab-key', apply: (lab) => { at(lab, 'wlc').services.wlc.radius.key = 'lab-kye'; } },
        { on: 'radius-ip', look: 'Laptop เข้า Wi-Fi ไม่ได้ทั้งสองเครื่อง AP ถาม RADIUS ที่ IP ใด', where: 'WLC0 แท็บควบคุม AP', answer: 'IP ของ RADIUS Server ผิด ต้องเป็น 192.168.1.10', apply: (lab) => { at(lab, 'wlc').services.wlc.radius.ip = '192.168.1.100'; } },
        { on: 'aaa', look: 'RadiusServer Ping ได้ แต่ไม่มีใครผ่าน 802.1X', where: 'RadiusServer แท็บดูแลเครือข่าย AAA', answer: 'บริการ AAA ปิดอยู่', apply: (lab) => { at(lab, 'sv0').services.aaa.on = false; } },
        { on: 'user', look: 'Laptop0 เข้าได้ แต่ Laptop1 ถูกปฏิเสธ', where: 'RadiusServer แท็บดูแลเครือข่าย AAA', answer: 'ไม่มีผู้ใช้ somsri ใน RadiusServer', apply: (lab) => { at(lab, 'sv0').services.aaa.users.pop(); } },
        { on: 'client', look: 'มีเครื่องเดียวที่ถูกปฏิเสธ ดูชื่อผู้ใช้และรหัสของเครื่องนั้น', where: 'Laptop0 แท็บตั้งค่า', answer: 'รหัสของ somchai ที่ Laptop0 ผิด ต้องเป็น lab123', apply: (lab) => { at(lab, 'lt0').wifi.password = 'lab321'; } },
        { on: 'ap-ip', look: 'AP ตัวหนึ่งยังปล่อยชื่อ Wi-Fi เดิมของโรงงาน เพราะติดต่อตัวควบคุมไม่ได้', where: 'AP1 แท็บ IP และตัวควบคุม', answer: 'IP ของ AP1 อยู่คนละวง ต้องเป็น 192.168.1.22', apply: (lab) => { at(lab, 'ap1').ip = '192.168.11.22'; } },
        { on: 'ap-wlc', look: 'AP ตัวหนึ่งยังปล่อยชื่อ Wi-Fi เดิมของโรงงาน', where: 'AP0 แท็บ IP และตัวควบคุม', answer: 'AP0 ใส่ IP ของตัวควบคุมผิด ต้องเป็น 192.168.1.5', apply: (lab) => { at(lab, 'ap0').wlc = '192.168.1.50'; } },
        { on: 'service', look: 'AP ทั้งสองตัวไม่ได้ค่าจากตัวควบคุม', where: 'WLC0 แท็บควบคุม AP', answer: 'บริการควบคุม Access Point ปิดอยู่', apply: (lab) => { at(lab, 'wlc').services.wlc.on = false; } },
        { on: 'band', look: 'AP ได้ค่าครบ แต่ Laptop อยู่นอกระยะ คลิก AP ดูวงสัญญาณ', where: 'WLC0 แท็บควบคุม AP', answer: 'กำลังส่งต่ำเกินไป ต้องเป็นระดับกลาง', apply: (lab) => { at(lab, 'wlc').services.wlc.radio.power = 'low'; } },
      ],
    },
    {
      key: 'mail',
      title: 'อีเมลสองบริษัท',
      about: 'อีเมลข้ามโดเมน, MX, NS, CNAME และ FTP',
      lab: () => {
        const account = (address, server, dns) => ({ dns, email: { address, secret: 'lab123', server } });
        return {
          devices: [
            pc('pc0', 'PC0', -400, 100, '192.168.1.1', '192.168.1.254', account('somsri@a.lab', 'mail.a.lab', '192.168.1.10')), box('switch', 'sw0', 'Switch0', -300, -60),
            server('sv0', 'ServerA', -200, 100, '192.168.1.10', '192.168.1.254', {
              dns: '192.168.1.10',
              services: {
                dns: { on: true, records: [{ name: 'mail.a.lab', ip: '192.168.1.10' }, { name: 'ns.b.lab', ip: '192.168.2.10' }], extra: [{ type: 'MX', name: 'a.lab', value: 'mail.a.lab', pref: 10 }, { type: 'NS', name: 'b.lab', value: 'ns.b.lab' }] },
                mail: { on: true, domain: 'a.lab', users: [{ name: 'somsri', secret: 'lab123' }] },
              },
            }),
            box('router', 'r0', 'Router0', 0, -60, { ports: [lan('192.168.1.254'), lan('192.168.2.254')], acl: [] }),
            box('switch', 'sw1', 'Switch1', 300, -60), pc('pc1', 'PC1', 400, 100, '192.168.2.1', '192.168.2.254', account('somchai@b.lab', 'mail.b.lab', '192.168.2.10')),
            server('sv1', 'ServerB', 200, 100, '192.168.2.10', '192.168.2.254', {
              dns: '192.168.2.10',
              services: {
                dns: { on: true, records: [{ name: 'mail.b.lab', ip: '192.168.2.10' }, { name: 'ns.a.lab', ip: '192.168.1.10' }], extra: [{ type: 'MX', name: 'b.lab', value: 'mail.b.lab', pref: 10 }, { type: 'NS', name: 'a.lab', value: 'ns.a.lab' }, { type: 'CNAME', name: 'www.b.lab', value: 'mail.b.lab' }] },
                mail: { on: true, domain: 'b.lab', users: [{ name: 'somchai', secret: 'lab123' }] },
                web: { on: true, port: 80, title: 'บริษัท B' }, files: { ftp: true, user: 'team', secret: 'lab123', files: [{ name: 'price.txt', text: 'ราคาสินค้า' }] },
              },
            }),
          ],
          links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'sw1', 7), wire('pc1', 0, 'sw1', 0), wire('sv1', 0, 'sw1', 1)],
        };
      },
      goal: 'somsri@a.lab ที่ PC0 และ somchai@b.lab ที่ PC1 (รหัส lab123 ทั้งคู่) ต้องส่งอีเมลหากันได้ทั้งสองทาง PC0 เปิดเว็บ www.b.lab ได้ และเข้า FTP ของ ServerB ด้วยผู้ใช้ team รหัส lab123 ได้',
      tasks: [
        ['PC0 ส่งอีเมลถึง PC1 ได้', (c) => c.mails('pc0', 'pc1')],
        ['PC1 ส่งอีเมลถึง PC0 ได้', (c) => c.mails('pc1', 'pc0')],
        ['PC0 เปิดเว็บ www.b.lab ได้', async (c) => Boolean(c.find('pc0')) && (await c.sim.httpGet(c.find('pc0'), 'www.b.lab', 80)).ok],
        ['PC0 เข้า FTP ของ ServerB แล้วเห็น price.txt', async (c) => ((await c.ftpNames('pc0', '192.168.2.10', 'team', 'lab123')) || []).includes('price.txt')],
      ],
      faults: [
        { on: 'mx-b', look: 'ส่งข้ามไปหา b.lab แล้วมีจดหมายแจ้งกลับ ใช้ nslookup -type=mx b.lab', where: 'ServerB แท็บ DNS ระเบียนชนิดอื่น', answer: 'MX ของ b.lab ชี้ไปชื่อที่ไม่มี ต้องเป็น mail.b.lab', apply: (lab) => { at(lab, 'sv1').services.dns.extra[0].value = 'mx1.b.lab'; } },
        { on: 'mx-a', look: 'อีเมลจาก PC1 ไปไม่ถึง PC0 ใช้ nslookup -type=mx a.lab', where: 'ServerA แท็บ DNS ระเบียนชนิดอื่น', answer: 'MX ของ a.lab หายไป ต้องชี้ไปที่ mail.a.lab', apply: (lab) => { at(lab, 'sv0').services.dns.extra.shift(); } },
        { on: 'ns-b', look: 'PC0 หาชื่อที่ลงท้ายด้วย b.lab ไม่เจอเลย ServerA รู้หรือไม่ว่าต้องถามใครต่อ', where: 'ServerA แท็บ DNS รายการชื่อด้านบน', answer: 'IP ของ ns.b.lab ผิด ต้องเป็น 192.168.2.10', apply: (lab) => { at(lab, 'sv0').services.dns.records[1].ip = '192.168.2.11'; } },
        { on: 'cname', look: 'หา mail.b.lab เจอ แต่ www.b.lab ไม่เจอ ใช้ nslookup -type=cname www.b.lab', where: 'ServerB แท็บ DNS ระเบียนชนิดอื่น', answer: 'CNAME ของ www.b.lab ชี้ไปชื่อผิด ต้องเป็น mail.b.lab', apply: (lab) => { at(lab, 'sv1').services.dns.extra[2].value = 'mial.b.lab'; } },
        { on: 'domain', look: 'จดหมายถึง ServerB แล้วแต่ถูกปฏิเสธ อ่านจดหมายแจ้งกลับที่ PC0', where: 'ServerB แท็บอีเมล', answer: 'โดเมนของ ServerB ผิด ต้องเป็น b.lab', apply: (lab) => { at(lab, 'sv1').services.mail.domain = 'bb.lab'; } },
        { on: 'account', look: 'PC0 ส่งและรับอีเมลไม่ได้เลย อ่านข้อความผิดพลาดตอนส่ง', where: 'PC0 แท็บอีเมล', answer: 'รหัสของบัญชีที่ PC0 ผิด ต้องเป็น lab123', apply: (lab) => { at(lab, 'pc0').email.secret = 'lab321'; } },
        { on: 'server-name', look: 'PC1 ติดต่อ Mail Server ไม่ได้ ทั้งที่ ServerB ทำงานปกติ', where: 'PC1 แท็บอีเมล', answer: 'ชื่อ Mail Server ที่ PC1 ผิด ต้องเป็น mail.b.lab', apply: (lab) => { at(lab, 'pc1').email.server = 'mail.bb.lab'; } },
        { on: 'acl', look: 'Ping และเว็บข้ามวงได้ แต่บางบริการไม่ผ่าน ใช้ show access-lists ที่ Router0', where: 'Router0 แท็บ ACL', answer: 'Router0 ห้าม SMTP จึงส่งอีเมลข้ามบริษัทไม่ได้ ต้องลบกฎนั้น', apply: (lab) => { at(lab, 'r0').acl.push(denyAll('smtp')); } },
        { on: 'ftp', look: 'อีเมลและเว็บใช้ได้ แต่ FTP ถูกปฏิเสธทันที', where: 'ServerB แท็บดูแลเครือข่าย หน้าไฟล์', answer: 'ServerB ปิด FTP ไว้ ต้องเปิด', apply: (lab) => { at(lab, 'sv1').services.files.ftp = false; } },
        { on: 'gateway', look: 'PC1 ใช้ ServerB ได้ แต่ ServerB คุยข้ามวงไม่ได้', where: 'ServerB แท็บตั้งค่า', answer: 'Default Gateway ของ ServerB ผิด ต้องเป็น 192.168.2.254', apply: (lab) => { at(lab, 'sv1').gateway = '192.168.2.253'; } },
      ],
    },
    {
      key: 'multi',
      title: 'หลายโปรโตคอลและอุโมงค์ GRE',
      about: 'OSPF, EIGRP, Redistribution, รหัสยืนยัน และ GRE Tunnel',
      lab: () => ({
        devices: [
          pc('pc0', 'PC0', -60, 110, '192.168.1.1', '192.168.1.254'), pc('pc1', 'PC1', 400, 110, '192.168.2.1', '192.168.2.254'), pc('pc2', 'PC2', -400, 110, '192.168.3.1', '192.168.3.254'),
          box('router', 'hq', 'HQ', -60, -60, { routing: 'ospf', routes: [{ dest: '198.51.100.0', mask: MASK, via: '203.0.113.1' }], ports: [lan('192.168.1.254'), lan('10.0.1.1', { ospfKey: 'lab-ospf' }), lan('203.0.113.2', { igp: 'off' })], rt: { tunnels: [{ id: 1, ip: '172.16.0.1', mask: MASK, source: 'lan3', dest: '198.51.100.2' }] } }),
          box('router', 'mid', 'Border', 100, -60, { routing: 'ospf', ports: [lan('10.0.1.2', { ospfKey: 'lab-ospf' }), lan('10.0.2.1', { igp: 'eigrp' })], rt: { as: 100, redistribute: [{ from: 'eigrp', to: 'ospf' }, { from: 'ospf', to: 'eigrp' }] } }),
          box('router', 'br', 'Branch', 260, -60, { routing: 'eigrp', ports: [lan('192.168.2.254'), lan('10.0.2.2')], rt: { as: 100 } }),
          box('router', 'isp', 'ISP', -230, -60, { ports: [lan('203.0.113.1'), lan('198.51.100.1')] }),
          box('router', 'far', 'Remote', -400, -60, { routing: 'ospf', routes: [{ dest: '203.0.113.0', mask: MASK, via: '198.51.100.1' }], ports: [lan('192.168.3.254'), lan('198.51.100.2', { igp: 'off' })], rt: { tunnels: [{ id: 1, ip: '172.16.0.2', mask: MASK, source: 'lan2', dest: '203.0.113.2' }] } }),
        ],
        links: [wire('pc0', 0, 'hq', 0), wire('hq', 1, 'mid', 0), wire('mid', 1, 'br', 1), wire('br', 0, 'pc1', 0), wire('hq', 2, 'isp', 0), wire('isp', 1, 'far', 1), wire('far', 0, 'pc2', 0)],
      }),
      goal: 'HQ และ Border ใช้ OSPF Area 0 พร้อมรหัสยืนยัน lab-ospf, Border กับ Branch ใช้ EIGRP AS 100 โดย Border แลกเส้นทางให้ทั้งสองทิศทาง ส่วน Remote ต่อกับ HQ ด้วยอุโมงค์ GRE วง 172.16.0.0/24 ข้าม ISP แล้วใช้ OSPF บนอุโมงค์',
      tasks: [
        ['PC0 Ping ไป PC1 ได้', (c) => c.reach('pc0', 'pc1')],
        ['PC0 Ping ไป PC2 ผ่านอุโมงค์ได้', (c) => c.reach('pc0', 'pc2')],
        ['PC1 Ping ไป PC2 ได้', (c) => c.reach('pc1', 'pc2')],
        ['HQ กับ Border ใช้รหัสยืนยัน และไม่มีใครเพิ่ม Static Route ไปวงภายใน', (c) => ['hq', 'mid'].every((id) => c.find(id) && c.find(id).ports.some((p) => p.ospfKey)) && c.all('router').every((d) => !d.routes.some((x) => /^(192\.168|10)\./.test(x.dest) || x.dest === '0.0.0.0'))],
      ],
      faults: [
        { on: 'as', look: 'Border กับ Branch ไม่เห็นกัน อ่านเหตุผลในแท็บตาราง Routing', where: 'Branch แท็บตาราง Routing เลือก โปรโตคอลรายพอร์ต', answer: 'เลข AS ของ EIGRP ที่ Branch เป็น 200 ต้องเป็น 100', apply: (lab) => { at(lab, 'br').rt.as = 200; } },
        { on: 'as', look: 'ใช้ show ip protocols ที่ Border ดูว่าพอร์ตใดใช้โปรโตคอลใด', where: 'Border พอร์ต lan2', answer: 'lan2 ของ Border ใช้ OSPF ตามเครื่อง ต้องเลือกเป็น EIGRP', apply: patchPort('mid', 1, { igp: '' }) },
        { on: 'key', look: 'HQ กับ Border ต่อสายถึงกันแต่ไม่เป็นเพื่อนบ้าน', where: 'Border พอร์ต lan1', answer: 'รหัสยืนยันของ lan1 ที่ Border ผิด ต้องเป็น lab-ospf', apply: patchPort('mid', 0, { ospfKey: 'lab-0spf' }) },
        { on: 'key', look: 'ใช้ show ip ospf neighbor ที่ HQ แล้วดูเหตุผลที่ไม่เป็นเพื่อนบ้าน', where: 'Border แท็บตาราง Routing เลือก โปรโตคอลรายพอร์ต', answer: 'Border ตั้ง Area 0 ผิดเป็น Area 5 ที่ lan1 ต้องเป็น Area 0', apply: patchPort('mid', 0, { area: 5 }) },
        { on: 'key', look: 'OSPF ต้องมี DR ในวงเดียวกันอย่างน้อยหนึ่งตัว ใช้ show ip ospf interface', where: 'HQ และ Border พอร์ตที่ต่อหากัน', answer: 'ทั้งสองฝั่งตั้ง Priority เป็น 0 จึงไม่มี DR ต้องมีอย่างน้อยหนึ่งฝั่งที่มากกว่า 0', apply: (lab) => { at(lab, 'hq').ports[1].ospfPriority = 0; at(lab, 'mid').ports[0].ospfPriority = 0; } },
        { on: 'share', look: 'HQ ไม่รู้จักวงของ Branch ดูว่า Border นำอะไรเข้า OSPF', where: 'Border แท็บตาราง Routing เลือก แลกและรวมเส้นทาง', answer: 'Border ไม่ได้นำ EIGRP เข้า OSPF', apply: (lab) => { at(lab, 'mid').rt.redistribute = [{ from: 'ospf', to: 'eigrp' }]; } },
        { on: 'share', look: 'ขาไปถึงแต่ไม่มีคำตอบ ดูตาราง Routing ของ Branch', where: 'Border แท็บตาราง Routing เลือก แลกและรวมเส้นทาง', answer: 'Border ไม่ได้นำ OSPF เข้า EIGRP', apply: (lab) => { at(lab, 'mid').rt.redistribute = [{ from: 'eigrp', to: 'ospf' }]; } },
        { on: 'tunnel', look: 'อุโมงค์ไม่ขึ้น ใช้ show interfaces tunnel ที่ HQ', where: 'HQ แท็บ VPN เลือก GRE Tunnel', answer: 'ปลายอุโมงค์ของ HQ ผิด ต้องเป็น 198.51.100.2', apply: (lab) => { at(lab, 'hq').rt.tunnels[0].dest = '198.51.100.20'; } },
        { on: 'tunnel', look: 'อุโมงค์ขึ้นแต่ Remote ไม่เป็นเพื่อนบ้าน เทียบ IP ในอุโมงค์สองฝั่ง', where: 'Remote แท็บ VPN เลือก GRE Tunnel', answer: 'IP ในอุโมงค์ของ Remote อยู่คนละวง ต้องเป็น 172.16.0.2/24', apply: (lab) => { at(lab, 'far').rt.tunnels[0].ip = '172.16.1.2'; } },
        { on: 'remote-route', look: 'Remote หาปลายอุโมงค์ไม่เจอ ดู Static Route ของ Remote', where: 'Remote แท็บตาราง Routing', answer: 'Remote ไม่มีเส้นทางไป 203.0.113.0/24 ต้องเพิ่มโดยส่งต่อไปที่ 198.51.100.1', apply: (lab) => { at(lab, 'far').routes = []; } },
        { on: 'acl', look: 'อุโมงค์ตั้งถูกทั้งสองฝั่ง แต่ซอง GRE ถูกทิ้งที่ไหน ดูรายการเหตุการณ์', where: 'HQ แท็บ ACL', answer: 'ACL ของ HQ ห้าม GRE ต้องลบกฎนั้น', apply: patch('hq', { acl: [denyAll('gre')] }) },
        { on: 'policy', look: 'ตาราง Routing ของ HQ ถูกต้อง แต่ข้อมูลไปผิดทาง ใช้ show route-map', where: 'HQ แท็บตาราง Routing เลือก เส้นทางตามเงื่อนไข', answer: 'HQ มี Policy Routing ส่งทุกอย่างจาก PC0 ไปทาง ISP ต้องลบออก', apply: (lab) => { at(lab, 'hq').rt.policies = [{ seq: 10, port: 'lan1', src: '0.0.0.0', srcMask: '0.0.0.0', dst: '0.0.0.0', dstMask: '0.0.0.0', proto: 'any', via: '203.0.113.1' }]; } },
      ],
    },
  ];

  const MAX_FAULTS = 3;
  const ID_RE = /^(?:fault-)?([a-z]+)-([1-3])-(\d{5})$/;

  /** เลือกจุดเสียตามเลขชุด: เลขเดิมได้จุดเดิมเสมอ และไม่เลือกสองจุดในที่เดียวกัน */
  function pickFaults(scene, count, seed) {
    let value = seed;
    const pool = [...scene.faults];
    const picked = [];
    while (picked.length < count && pool.length) {
      value = (value * 48271 + 11) % 2147483647;
      const [fault] = pool.splice(value % pool.length, 1);
      if (!picked.some((x) => x.on === fault.on)) picked.push(fault);
    }
    return picked;
  }

  /** สร้างโจทย์จากรหัส คืน null ถ้ารหัสไม่ถูกต้อง */
  function faultLesson(id) {
    const match = ID_RE.exec(String(id || '').trim().toLowerCase());
    const scene = match && SCENES.find((x) => x.key === match[1]);
    if (!scene) return null;
    const count = Number(match[2]);
    const picked = pickFaults(scene, count, Number(match[3]));
    const code = `${scene.key}-${count}-${match[3]}`;
    const label = (i) => (count > 1 ? `จุดที่ ${i + 1}: ` : '');
    return {
      id: 'fault-' + code,
      title: scene.title,
      goal: `${scene.goal} มีจุดเสียซ่อนอยู่ ${count} จุด หาและแก้ให้ทุกข้อด้านล่างกลับมาใช้ได้`,
      hints: picked.flatMap((x, i) => [label(i) + x.look, `${label(i)}อยู่ที่ ${x.where}`]),
      tasks: scene.tasks,
      fault: { code, scene: scene.key, count, answers: picked.map((x) => x.answer) },
      lab() {
        const lab = scene.lab();
        for (const x of picked) x.apply(lab);
        return lab;
      },
    };
  }

  const newFaultCode = (scene, count) => `${scene}-${count}-${10000 + Math.floor(Math.random() * 90000)}`;

  NL.FAULT_SCENES = SCENES;
  NL.MAX_FAULTS = MAX_FAULTS;
  NL.faultLesson = faultLesson;
  NL.newFaultCode = newFaultCode;
})();
