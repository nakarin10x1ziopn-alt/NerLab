/*
 * NetLab - บริการบน Server
 * ระเบียน DNS (CNAME, MX, NS, PTR), อีเมล (SMTP และ POP3) และ FTP
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก manage.js  หน้าตั้งค่าอยู่ใน appsui.js
 *
 * ค่าที่บันทึก: dev.services.dns.extra, dev.services.mail, dev.services.files.ftp (Server) และ dev.email (เครื่องลูก)
 * ค่าขณะทำงาน (ไม่บันทึก): dev.mailboxes (จดหมายใน Server) และ dev.letters (จดหมายที่เครื่องลูกรับมาแล้ว)
 *
 * สิ่งที่ย่อจากของจริง: SMTP เหลือ 3 รอบ (ทักทาย, ผู้ส่งกับผู้รับ, เนื้อหา), POP3 เหลือ 3 รอบ และไม่ลบจดหมายออกจาก Server
 * FTP ใช้แบบ Passive อย่างเดียว  ไม่มี TLS จึงเห็นรหัสในแพ็กเก็ต  รหัสเก็บเป็นข้อความธรรมดา จึงห้ามใช้รหัสจริง
 */
'use strict';

(function () {
  const NL = window.NL;
  const { Mgmt } = NL;

  const PORT = { ftp: 21, smtp: 25, pop3: 110 };
  const PASSIVE = 50000;        // พอร์ตของสายข้อมูล FTP แบบ Passive: 50000 ถึง 50099
  const PASSIVE_COUNT = 100;
  const TYPES = ['CNAME', 'MX', 'NS', 'PTR'];
  const EXTRA_MAX = 60;
  const CHAIN_MAX = 8;          // ชื่อเล่นต่อกันได้ไม่เกินนี้
  const HOPS_MAX = 4;           // DNS Server ถามต่อกันได้ไม่เกินนี้
  const MAIL_MAX = 50;          // จดหมายต่อหนึ่งผู้ใช้
  const SUBJECT_MAX = 100;
  const TEXT_MAX = 500;
  const TTL = 128;
  const SPEAKS = { smtp: 'SMTP', pop3: 'POP3', ftp: 'FTP', 'ftp-data': 'FTP' };

  /* ------------------------------------------------------------------ */
  /* ค่าตั้ง                                                              */
  /* ------------------------------------------------------------------ */
  const list = (value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);
  const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
  const isIp = (value) => typeof value === 'string' && (NL.parseIp(value) !== null || Boolean(NL.V6.normal(value)));
  const ipText = (value) => (NL.parseIp(value) !== null ? NL.ipToStr(NL.parseIp(value)) : NL.V6.normal(value));
  const isName = (value) => Mgmt.isDomain(value) && NL.parseIp(value) === null;
  const isUser = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,29}$/.test(value);

  /** แยก user@domain คืน {user, domain, text} หรือ null */
  function address(value) {
    const [user, domain, extra] = String(value || '').trim().toLowerCase().split('@');
    return extra === undefined && isUser(user) && domain && isName(domain) ? { user, domain, text: `${user}@${domain}` } : null;
  }

  /** ระเบียนหนึ่งแถว คืน {type, name, value, pref} หรือ {error} */
  function record(type, name, value, pref) {
    if (!TYPES.includes(type)) return { error: 'ไม่รู้จักชนิดของระเบียน' };
    const target = NL.normalName(value || '');
    if (type === 'PTR') {
      if (!isIp(name)) return { error: 'PTR ต้องใส่ IP ในช่องแรก และชื่อในช่องที่สอง' };
    } else if (!isName(NL.normalName(name || ''))) return { error: 'ชื่อใช้ได้เฉพาะ a-z ตัวเลข ขีดกลาง และจุด (ตัวอย่าง web.lab)' };
    if (!isName(target)) return { error: 'ปลายทางต้องเป็นชื่อ ไม่ใช่ IP (ตัวอย่าง web01.lab)' };
    const from = type === 'PTR' ? ipText(name) : NL.normalName(name);
    if (type === 'CNAME' && from === target) return { error: 'ชื่อเล่นชี้หาตัวเองไม่ได้' };
    const order = pref === undefined || pref === '' ? 10 : Number(pref);
    if (type === 'MX' && !(Number.isInteger(order) && order >= 0 && order <= 65535)) return { error: 'ลำดับของ MX ต้องเป็นเลข 0 ถึง 65535' };
    return { type, name: from, value: target, ...(type === 'MX' ? { pref: order } : {}) };
  }

  const sameRecord = (a, b) => a.type === b.type && a.name === b.name && a.value === b.value;

  /** ระเบียนที่เพิ่มจากของเดิมได้หรือไม่ คืนเหตุผล หรือ '' */
  function clash(dns, item) {
    if (dns.extra.length >= EXTRA_MAX) return `เพิ่มได้ไม่เกิน ${EXTRA_MAX} รายการ`;
    if (dns.extra.some((x) => sameRecord(x, item))) return 'มีรายการนี้อยู่แล้ว';
    if (item.type === 'CNAME' && (dns.records.some((x) => x.name === item.name) || dns.extra.some((x) => x.type !== 'PTR' && x.name === item.name))) return `${item.name} มีรายการอื่นอยู่แล้ว ชื่อที่เป็น CNAME ต้องไม่มีรายการอื่น`;
    if (item.type !== 'CNAME' && item.type !== 'PTR' && dns.extra.some((x) => x.type === 'CNAME' && x.name === item.name)) return `${item.name} เป็น CNAME อยู่แล้ว จึงมีรายการอื่นไม่ได้`;
    return '';
  }

  function extraRecords(value) {
    const out = [];
    for (const x of list(value)) {
      const item = record(x.type, x.name, x.value, x.pref);
      if (!item.error && out.length < EXTRA_MAX && !out.some((y) => sameRecord(y, item))) out.push(item);
    }
    return out;
  }

  function mailSettings(src) {
    const x = src && typeof src === 'object' ? src : {};
    const seen = new Set();
    return {
      on: Boolean(x.on),
      domain: typeof x.domain === 'string' && isName(NL.normalName(x.domain)) ? NL.normalName(x.domain) : '',
      users: list(x.users).filter((u) => isUser(u.name) && Mgmt.isToken(u.secret) && !seen.has(u.name) && seen.add(u.name)).slice(0, Mgmt.USER_MAX).map((u) => ({ name: u.name, secret: u.secret })),
    };
  }

  /** ชื่อหรือ IP ของ Mail Server */
  const serverName = (value) => (isIp(value) ? ipText(value) : typeof value === 'string' && isName(NL.normalName(value)) ? NL.normalName(value) : '');

  function emailSettings(src) {
    const x = src && typeof src === 'object' ? src : {};
    const from = address(x.address);
    return { address: from ? from.text : '', secret: Mgmt.isToken(x.secret) ? x.secret : '', server: serverName(x.server) };
  }

  const hasEmail = (dev) => NL.isHost(dev) && dev.type !== 'server';

  function applySettings(dev, src) {
    if (hasEmail(dev)) {
      dev.email = emailSettings(src.email);
      dev.letters = dev.letters || [];
    }
    if (dev.type === 'server') dev.mailboxes = dev.mailboxes || new Map();
  }
  const exportSettings = (dev) => (hasEmail(dev) ? { email: { ...dev.email } } : {});

  /* ------------------------------------------------------------------ */
  /* ข้อความบนแผงเหตุการณ์                                                */
  /* ------------------------------------------------------------------ */
  /** IP ในรูปที่ถามจริง เช่น 10.1.168.192.in-addr.arpa */
  function reverseName(ip) {
    if (!ip.includes(':')) return ip.split('.').reverse().join('.') + '.in-addr.arpa';
    const groups = ip.split('::').map((side) => side.split(':').filter(Boolean));
    const zeros = groups.length > 1 ? Array(8 - groups[0].length - groups[1].length).fill('0') : [];
    const full = [...groups[0], ...zeros, ...(groups[1] || [])].map((x) => x.padStart(4, '0')).join('');
    return [...full].reverse().join('.') + '.ip6.arpa';
  }
  const answerText = (type, x) => (type === 'MX' ? `${x.pref} ${x.value}` : x.value);

  function describeDns(q) {
    const name = q.type === 'PTR' ? reverseName(q.name) : q.name;
    if (q.op === 'query') return `DNS ถาม ${q.type}: ${name}`;
    return `DNS ตอบ ${q.type}: ${(q.answers || []).map((x) => answerText(q.type, x)).join(', ') || 'ไม่พบ'}`;
  }

  /** แถวเพิ่มเติมของ DNS ต่อจากชื่อที่ถามและคำตอบ */
  function dnsRows(q) {
    const rows = [];
    if (q.type) {
      rows.push(['ชนิดที่ถาม', q.type]);
      if (q.type === 'PTR') rows.push(['ชื่อที่ส่งจริง', reverseName(q.name)]);
      for (const x of q.answers || []) rows.push([q.type, answerText(q.type, x)]);
    }
    if (q.chain && q.chain.length) rows.push(['ชื่อเล่น (CNAME)', [q.name, ...q.chain].join(' > ')]);
    if (q.failed) rows.push(['ผล', 'SERVFAIL ถามต่อแล้วไม่ได้คำตอบ']);
    return rows;
  }

  const SAYS = {
    'SMTP.hello': ['ทักทาย (EHLO)', 'พร้อมรับจดหมาย (220)'],
    'SMTP.mail': ['บอกผู้ส่งและผู้รับ', 'ตอบเรื่องผู้รับ'],
    'SMTP.data': ['ส่งเนื้อหาจดหมาย', 'รับจดหมายแล้ว (250)'],
    'POP3.hello': ['ทักทาย', 'พร้อมให้รับจดหมาย (+OK)'],
    'POP3.auth': ['ส่งชื่อและรหัส', 'ตอบผลตรวจรหัส'],
    'POP3.list': ['ขอจดหมายทั้งหมด', 'ส่งจดหมายให้'],
    'FTP.hello': ['ทักทาย', 'พร้อมให้บริการ (220)'],
    'FTP.auth': ['ส่งชื่อและรหัส', 'ตอบผลตรวจรหัส'],
    'FTP.pasv': ['ขอเปิดสายข้อมูล (PASV)', 'บอกพอร์ตของสายข้อมูล (227)'],
    'FTP.data': ['ใช้สายข้อมูล', 'ส่งข้อมูลกลับ'],
  };
  const isBack = (f) => f.tcp.dir === 'in';

  function describe(f) {
    const q = f.app;
    return `${f.kind} ${(SAYS[`${f.kind}.${q.op}`] || [q.op, q.op])[isBack(f) ? 1 : 0]}${q.error ? `: ${q.error}` : ''}`;
  }

  /** ทุกอย่างอ่านได้ เพราะไม่เข้ารหัส */
  function details(f) {
    const q = f.app;
    if (!q) return [];
    const rows = [[f.kind, (SAYS[`${f.kind}.${q.op}`] || [q.op, q.op])[isBack(f) ? 1 : 0]]];
    const add = (label, value) => value !== undefined && value !== '' && rows.push([label, String(value)]);
    add('ชื่อผู้ใช้', q.user);
    add('รหัสผ่าน', q.pass);
    add('ผู้ส่ง', q.from);
    add('ผู้รับ', q.to);
    add('เรื่อง', q.subject);
    add('ข้อความ', q.text && q.text.slice(0, 200));
    add('ไฟล์', q.name);
    add('พอร์ตของสายข้อมูล', q.port);
    if (q.names) add('รายชื่อไฟล์', q.names.join(', ') || '(ว่าง)');
    if (q.letters) add('จำนวนจดหมาย', q.letters.length);
    add('ผล', q.error);
    rows.push(['การเข้ารหัส', 'ไม่มี คนดักฟังอ่านได้ทุกตัว']);
    return rows;
  }

  /** ชนิดของ ACL ตามพอร์ตปลายทาง หรือ '' */
  function aclKind(port) {
    if (port >= PASSIVE && port < PASSIVE + PASSIVE_COUNT) return 'ftp';
    return { [PORT.ftp]: 'ftp', [PORT.smtp]: 'smtp', [PORT.pop3]: 'pop3' }[port] || '';
  }

  /* ------------------------------------------------------------------ */
  /* ตัวจำลอง: DNS                                                        */
  /* ------------------------------------------------------------------ */
  const CANCELLED = 'ยกเลิก (รีเซ็ตการจำลอง)';

  Object.assign(NL.Simulator.prototype, {
    /**
     * หาคำตอบจากรายการในเครื่องนี้  q = {name, type, want}
     * คืน {ip} หรือ {answers} พร้อม chain (ชื่อเล่นที่ไล่ผ่าน)  ask = IP ของ DNS Server ที่ดูแลโซนนี้แทน
     */
    dnsLocal(dev, q) {
      const { extra } = dev.services.dns;
      if (q.type) {
        const answers = extra.filter((x) => x.type === q.type && x.name === q.name).map(({ value, pref }) => (pref === undefined ? { value } : { value, pref }));
        if (answers.length || q.type === 'PTR') return { ip: null, chain: [], answers: answers.sort((a, b) => a.pref - b.pref) };
        return { ip: null, chain: [], answers, ...this.dnsZone(dev, q.name) };
      }
      const chain = [];
      let name = q.name;
      for (;;) {
        const ip = this.dnsLookup(dev, name, q.want);
        if (ip) return { ip, chain };
        const alias = extra.find((x) => x.type === 'CNAME' && x.name === name);
        if (!alias) return { ip: null, chain, ...this.dnsZone(dev, name) };
        name = alias.value;
        if (chain.length >= CHAIN_MAX || name === q.name || chain.includes(name)) return { ip: null, chain };
        chain.push(name);
      }
    },

    /** โซนที่ยกให้ DNS Server อื่นดูแล คืน {name, zone, ask} หรือ {} */
    dnsZone(dev, name) {
      const zones = dev.services.dns.extra.filter((x) => x.type === 'NS' && (name === x.name || name.endsWith('.' + x.name))).sort((a, b) => b.name.length - a.name.length);
      const own = [...this.net.ownIps(dev), ...this.net.addrs6(dev, 0)];
      for (const x of zones) {
        const ip = this.dnsLookup(dev, x.value, dev.ip ? '4' : '6');
        if (ip && !own.includes(ip)) return { name, zone: x.name, ask: ip };
      }
      return {};
    },

    /** หาคำตอบให้ครบ ถ้าโซนอยู่ที่ Server อื่นจะไปถามต่อให้ */
    async dnsSolve(dev, q, hops) {
      const local = this.dnsLocal(dev, q);
      if (!local.ask) return local;
      if (hops >= HOPS_MAX) return { ip: null, chain: local.chain, failed: true };
      const { dns, cancelled } = await this.askDns(dev, { ...q, name: local.name }, local.ask, hops + 1);
      if (cancelled) return { ip: null, chain: [], cancelled };
      if (!dns) return { ip: null, chain: local.chain, failed: true };
      return { ip: dns.ip, chain: [...local.chain, ...(dns.chain || [])], answers: dns.answers || [], ...(dns.failed ? { failed: true } : {}) };
    },

    /**
     * ถาม DNS Server  q = {name, type, want}  to = ถามเครื่องนี้แทน DNS ที่ตั้งไว้
     * คืน {dns, server} ซึ่ง dns มี ip, chain, answers หรือ {error}
     */
    async askDns(dev, q, to, hops = 0) {
      const now = dev.v6now && dev.v6now.addr ? dev.v6now : null;
      const six = to ? to.includes(':') : Boolean(now && now.dns && !(dev.dns && dev.ip)); // ถามผ่าน IPv6 เมื่อไม่มี DNS ของ IPv4 ให้ใช้
      const server = to || (six ? now.dns : dev.dns);
      if (!server) return { error: 'เครื่องนี้ยังไม่ได้ตั้ง DNS Server' };
      if (!six && !dev.ip) return { error: 'เครื่องนี้ยังไม่มี IP' };
      if (six && !now) return { error: 'เครื่องนี้ยังไม่ได้เปิด IPv6' };
      const ask = { ...q, want: q.want === undefined ? (dev.ip && now ? '' : now ? '6' : '4') : q.want };
      if (server === (six ? now.addr : dev.ip)) {
        if (dev.type !== 'server' || !dev.services.dns.on) return { dns: { ip: null }, server };
        const dns = await this.dnsSolve(dev, ask, hops);
        return dns.cancelled ? { error: CANCELLED, cancelled: true } : { dns, server };
      }
      const gen = this.generation;
      const failed = { error: `DNS Server ${server} ไม่ตอบ` };
      const route = !this.net.isUp(dev.ports[0]) ? null : six ? this.net.route6(dev, server) : this.net.routeTo(dev, server);
      if (!route) return failed;
      const id = 'dns' + Math.random().toString(36).slice(2, 10);
      const mac = await (six ? this.resolveNdp(dev, route, route.nextHop, route.src) : this.resolveArp(dev, route.nextHop, route.port));
      if (gen !== this.generation) return { error: CANCELLED, cancelled: true };
      if (!mac) return failed;
      const waiting = this.waitFor(
        dev,
        (f) => (f.kind === 'DNS' && f.dns.op === 'response' && f.dns.id === id) || (f.icmp && f.icmp.pingId === id),
        Math.floor(NL.PING_TICKS / 2 ** hops) // Server ที่ถามต่อต้องรู้ผลก่อนผู้ถามหมดเวลา
      );
      const query = { kind: 'DNS', ip: { src: six ? route.src : dev.ip, dst: server, ttl: TTL }, dns: { op: 'query', id, ...ask, ...(hops ? { hops } : {}) } };
      if (six) this.send6(dev, route, query);
      else this.sendPacket(dev, route, query);
      const reply = await waiting;
      if (gen !== this.generation) return { error: CANCELLED, cancelled: true };
      return reply && reply.kind === 'DNS' ? { dns: reply.dns, server } : failed;
    },

    /** ถามระเบียนชนิดอื่น คืน {answers, server} หรือ {error} */
    async dnsQuery(dev, name, type) {
      if (!NL.isHost(dev)) return { error: 'Router ไม่ได้ถาม DNS' };
      const wanted = type === 'PTR' ? (isIp(name) ? ipText(name) : '') : NL.normalName(name || '');
      if (!wanted || (type !== 'PTR' && !isName(wanted))) return { error: type === 'PTR' ? 'PTR ต้องถามด้วย IP' : 'ชื่อไม่ถูกต้อง' };
      const { dns, server, error, cancelled } = await this.askDns(dev, { name: wanted, type });
      if (error) return { error, cancelled };
      if (dns.failed) return { error: `DNS Server ${server} ถามต่อแล้วไม่ได้คำตอบ`, server };
      return dns.answers && dns.answers.length ? { answers: dns.answers, server } : { error: `ไม่พบระเบียน ${type} ของ ${wanted}`, server };
    },

    /* ---------------------------------------------------------------- */
    /* อีเมลและ FTP: ฝั่ง Server                                          */
    /* ---------------------------------------------------------------- */
    /** บริการที่เปิดอยู่ที่พอร์ตนี้: 'smtp' | 'pop3' | 'ftp' | 'ftp-data' | '' */
    appService(dev, port) {
      if (dev.type !== 'server') return '';
      const { mail, files } = dev.services;
      if (mail.on && port === PORT.smtp) return 'smtp';
      if (mail.on && port === PORT.pop3) return 'pop3';
      if (files.ftp && port === PORT.ftp) return 'ftp';
      return files.ftp && this.passive.has(`${dev.id}|${port}`) ? 'ftp-data' : '';
    },

    /** ข้อมูลที่มาถึงบริการ  conn คือสถานะของการเชื่อมต่อนี้  answer ส่งคำตอบกลับ */
    appData(dev, frame, service, conn, again, answer) {
      const kind = SPEAKS[service];
      const reply = (data, note) => {
        conn.last = { app: { p: kind, ...data } };
        return answer('PSH-ACK', note, conn.last, 20 + JSON.stringify(data).length);
      };
      if (again && conn.last) return answer('PSH-ACK', '', conn.last, 20 + JSON.stringify(conn.last.app).length);
      const q = frame.app;
      if (!q || q.p !== kind) return answer('RST-ACK', `พอร์ตนี้คุยแบบ ${kind} แต่ได้รับข้อมูลแบบอื่น จึงปฏิเสธ`);
      if (service === 'smtp') return this.smtpServe(dev, conn, q, reply);
      if (service === 'pop3') return this.popServe(dev, conn, q, reply);
      return service === 'ftp' ? this.ftpServe(dev, conn, q, reply) : this.ftpData(dev, frame, q, reply);
    },

    smtpServe(dev, conn, q, reply) {
      const { mail } = dev.services;
      const no = (error) => reply({ op: q.op, error }, error);
      if (q.op === 'hello') return reply({ op: 'hello', host: mail.domain || dev.name }, 'พร้อมรับจดหมาย รอชื่อผู้ส่งและผู้รับ');
      if (q.op === 'mail') {
        const [from, to] = [address(q.from), address(q.to)];
        if (!from || !to) return no('501 ที่อยู่อีเมลไม่ถูกต้อง');
        const own = Boolean(mail.domain) && from.domain === mail.domain;
        const signed = Boolean(q.user) && mail.users.some((x) => x.name === q.user && x.secret === q.pass);
        if (q.user && !signed) return no('535 ชื่อผู้ใช้หรือรหัสอีเมลผิด');
        if (own && !signed) return no('530 ต้องเข้าสู่ระบบก่อนจึงส่งในชื่อโดเมนนี้ได้');
        if (signed && (!own || from.user !== q.user)) return no('553 ที่อยู่ผู้ส่งไม่ตรงกับผู้ใช้ที่เข้าสู่ระบบ');
        const here = Boolean(mail.domain) && to.domain === mail.domain;
        if (here && !mail.users.some((x) => x.name === to.user)) return no(`550 ไม่มีผู้ใช้ ${to.text} ใน Server นี้`);
        if (!here && !signed) return no(`554 ไม่รับฝากส่งต่อไปโดเมน ${to.domain}`);
        Object.assign(conn, { from: from.text, to: to.text, here });
        return reply({ op: 'mail', ok: true }, here ? `ผู้รับ ${to.text} อยู่ใน Server นี้` : `ผู้รับอยู่โดเมน ${to.domain} จะหา Mail Server ปลายทางจากระเบียน MX แล้วส่งต่อให้`);
      }
      if (q.op !== 'data' || !conn.to) return no('503 ต้องบอกผู้ส่งและผู้รับก่อน');
      const letter = { from: conn.from, to: conn.to, subject: clean(q.subject, SUBJECT_MAX), text: clean(q.text, TEXT_MAX), at: Mgmt.timeText(Date.now()) };
      if (conn.here) this.keepLetter(dev, letter);
      else this.passOn(dev, letter);
      return reply({ op: 'data', ok: true, relay: !conn.here }, conn.here ? `เก็บจดหมายลงกล่องของ ${letter.to} แล้ว` : 'รับจดหมายไว้แล้ว กำลังส่งต่อไปอีก Server');
    },

    keepLetter(dev, letter) {
      const { user } = address(letter.to);
      const box = [...(dev.mailboxes.get(user) || []), letter];
      dev.mailboxes.set(user, box.slice(-MAIL_MAX));
      this.emit('tables', { devId: dev.id });
    },

    /** ส่งต่อเบื้องหลัง ถ้าไม่สำเร็จจะมีจดหมายแจ้งกลับไปหาผู้ส่ง  this.posting ใช้รอให้ส่งครบ */
    passOn(dev, letter) {
      const job = this.relayMail(dev, letter).then((result) => {
        if (!result.error || result.cancelled || result.error.includes(CANCELLED) || !this.net.devices.has(dev.id)) return;
        this.keepLetter(dev, {
          from: `mailer-daemon@${dev.services.mail.domain}`, to: letter.from, subject: `ส่งไม่สำเร็จ: ${letter.subject || '(ไม่มีเรื่อง)'}`.slice(0, SUBJECT_MAX),
          text: `ส่งถึง ${letter.to} ไม่ได้: ${result.error}`.slice(0, TEXT_MAX), at: Mgmt.timeText(Date.now()), bounce: true,
        });
      }).finally(() => this.posting.delete(job));
      this.posting.add(job);
    },

    async relayMail(dev, letter) {
      const { domain } = address(letter.to);
      const asked = await this.askDns(dev, { name: domain, type: 'MX' });
      if (asked.error) return { error: `หา Mail Server ของ ${domain} ไม่ได้ เพราะ ${asked.error}`, cancelled: asked.cancelled };
      if (asked.dns.failed) return { error: `หา Mail Server ของ ${domain} ไม่ได้ เพราะ DNS ถามต่อแล้วไม่ได้คำตอบ` };
      const found = (asked.dns.answers || []).map((x) => x.value);
      let last = { error: '' };
      for (const target of found.length ? found : [domain]) { // ไม่มี MX ให้ลองส่งไปที่ชื่อโดเมนเอง ตามมาตรฐาน
        last = await this.smtpTalk(dev, target, letter);
        if (!last.error || last.refused || last.cancelled) return last;
      }
      return { error: found.length ? last.error : `ไม่มีระเบียน MX ของ ${domain} และส่งไปที่ชื่อ ${domain} ตรง ๆ ก็ไม่ได้ (${last.error})` };
    },

    popServe(dev, conn, q, reply) {
      const { mail } = dev.services;
      if (q.op === 'hello') return reply({ op: 'hello', host: mail.domain || dev.name }, 'พร้อมแล้ว รอชื่อและรหัส');
      if (q.op === 'auth') {
        const user = mail.users.find((x) => x.name === q.user && x.secret === q.pass);
        conn.box = user ? user.name : '';
        return user ? reply({ op: 'auth', ok: true }, `รหัสของ ${user.name} ถูกต้อง`) : reply({ op: 'auth', error: '-ERR ชื่อผู้ใช้หรือรหัสอีเมลผิด' }, 'ชื่อหรือรหัสผิด');
      }
      if (q.op !== 'list' || !conn.box) return reply({ op: q.op, error: '-ERR ต้องเข้าสู่ระบบก่อน' }, 'ยังไม่ได้เข้าสู่ระบบ');
      const letters = dev.mailboxes.get(conn.box) || [];
      return reply({ op: 'list', letters }, `ส่งจดหมาย ${letters.length} ฉบับของ ${conn.box} ให้`);
    },

    ftpServe(dev, conn, q, reply) {
      const store = dev.services.files;
      if (q.op === 'hello') return reply({ op: 'hello', host: dev.name }, 'สายคำสั่งพร้อมแล้ว รอชื่อและรหัส');
      if (q.op === 'auth') {
        conn.ok = Boolean(store.secret) && q.user === store.user && q.pass === store.secret;
        return conn.ok ? reply({ op: 'auth', ok: true }, `ให้ ${q.user} เข้าใช้ไฟล์ได้`) : reply({ op: 'auth', error: '530 ชื่อหรือรหัสผิด' }, 'ชื่อหรือรหัสผิด');
      }
      if (q.op !== 'pasv' || !conn.ok) return reply({ op: q.op, error: '530 ต้องเข้าสู่ระบบก่อน' }, 'ยังไม่ได้เข้าสู่ระบบ');
      if (q.verb === 'get' && !store.files.some((x) => x.name === q.name)) return reply({ op: 'pasv', error: `550 ไม่มีไฟล์ ${q.name}` }, `ไม่มีไฟล์ ${q.name}`);
      const port = PASSIVE + (this.passiveSeq++ % PASSIVE_COUNT);
      this.passive.set(`${dev.id}|${port}`, { verb: q.verb, name: q.name });
      return reply({ op: 'pasv', port }, `เปิดพอร์ต ${port} รอให้ผู้ขอต่อสายข้อมูลเข้ามาอีกเส้น`);
    },

    ftpData(dev, frame, q, reply) {
      const job = this.passive.get(`${dev.id}|${frame.tcp.server}`);
      if (job.verb === 'list') return reply({ op: 'data', names: dev.services.files.files.map((x) => x.name) }, 'ส่งรายชื่อไฟล์ทางสายข้อมูล');
      const done = this.fileWork(dev, { verb: job.verb, name: job.name, text: q.text || '' });
      return reply({ op: 'data', name: job.name, ...done }, done.error || (job.verb === 'put' ? `เก็บไฟล์ ${job.name} แล้ว` : `ส่งไฟล์ ${job.name} ทางสายข้อมูล`));
    },

    /* ---------------------------------------------------------------- */
    /* อีเมลและ FTP: ฝั่งผู้ใช้                                            */
    /* ---------------------------------------------------------------- */
    /** ต่อไปหาบริการแล้วทักทาย คืน {ip, send(data), close} หรือ {error} */
    async openApp(dev, target, port, kind) {
      const found = await this.resolveName(dev, target);
      if (!found.ip) return { error: found.error, cancelled: found.cancelled };
      const link = await this.tcpConnect(dev, found.ip, port);
      if (link.error) return { error: link.error };
      const send = async (data) => {
        const { error, reply } = await link.exchange({ app: { p: kind, ...data } }, 20 + JSON.stringify(data).length);
        if (error) return { error };
        return reply.app && reply.app.p === kind ? reply.app : { error: `ปลายทางที่พอร์ต ${port} ไม่ใช่ ${kind}` };
      };
      const hello = await send({ op: 'hello' });
      if (hello.error) return { error: hello.error };
      return { ip: found.ip, send, close: link.close };
    },

    /** ส่งจดหมายหนึ่งฉบับให้ Mail Server  refused = ปลายทางตอบปฏิเสธชัดเจน ไม่ต้องลองตัวอื่น */
    async smtpTalk(dev, target, letter, user, pass) {
      const link = await this.openApp(dev, target, PORT.smtp, 'SMTP');
      if (link.error) return { error: `ติดต่อ Mail Server ${target} ไม่ได้: ${link.error}`, cancelled: link.cancelled };
      const { from, to, subject, text } = letter;
      const envelope = await link.send({ op: 'mail', from, to, ...(user ? { user, pass } : {}) });
      const done = envelope.error ? envelope : await link.send({ op: 'data', subject, text });
      link.close();
      return done.error ? { error: done.error, refused: /^\d/.test(done.error) } : { ok: true, relay: Boolean(done.relay) };
    },

    /** เหตุที่ยังใช้อีเมลไม่ได้ หรือ '' */
    emailProblem(dev) {
      if (!hasEmail(dev)) return 'เครื่องนี้ไม่มีโปรแกรมอีเมล ให้ใช้ PC หรือ Laptop';
      return !dev.email.address || !dev.email.secret || !dev.email.server ? 'ยังไม่ได้ตั้งบัญชีอีเมลของเครื่องนี้ (แท็บอีเมล)' : '';
    },

    /** ส่งอีเมลจากเครื่องลูก คืน {ok, relay} หรือ {error} */
    async sendMail(dev, to, subject, text) {
      const problem = this.emailProblem(dev);
      if (problem) return { error: problem };
      const target = address(to);
      if (!target) return { error: 'ที่อยู่ผู้รับไม่ถูกต้อง (ตัวอย่าง somsri@b.lab)' };
      const { address: from, secret, server } = dev.email;
      return this.smtpTalk(dev, server, { from, to: target.text, subject: clean(subject, SUBJECT_MAX), text: clean(text, TEXT_MAX) }, address(from).user, secret);
    },

    /** รับอีเมลด้วย POP3 คืน {letters} หรือ {error} */
    async fetchMail(dev) {
      const problem = this.emailProblem(dev);
      if (problem) return { error: problem };
      const link = await this.openApp(dev, dev.email.server, PORT.pop3, 'POP3');
      if (link.error) return { error: `ติดต่อ Mail Server ${dev.email.server} ไม่ได้: ${link.error}` };
      const auth = await link.send({ op: 'auth', user: address(dev.email.address).user, pass: dev.email.secret });
      const box = auth.error ? auth : await link.send({ op: 'list' });
      link.close();
      if (box.error) return { error: box.error };
      dev.letters = box.letters;
      return { letters: box.letters };
    },

    /** รอจนจดหมายที่กำลังส่งต่อระหว่าง Server ส่งเสร็จ */
    async mailSettled() {
      while (this.posting.size) await Promise.all([...this.posting]);
    },

    /** รับ ส่ง หรือดูรายชื่อไฟล์ด้วย FTP  verb = list | get | put  คืน {names} {text} หรือ {error} */
    async ftp(dev, way, verb, name, text) {
      const link = await this.openApp(dev, way.host, PORT.ftp, 'FTP');
      if (link.error) return { error: link.error };
      const stop = (error) => {
        link.close();
        return { error };
      };
      const auth = await link.send({ op: 'auth', user: way.user, pass: way.pass });
      if (auth.error) return stop(auth.error);
      const opened = await link.send({ op: 'pasv', verb, ...(name ? { name } : {}) });
      if (opened.error) return stop(opened.error);
      const data = await this.tcpConnect(dev, link.ip, opened.port);
      if (data.error) return stop(`เข้าสู่ระบบได้ แต่ต่อสายข้อมูลพอร์ต ${opened.port} ไม่ได้: ${data.error}`);
      const body = { p: 'FTP', op: 'data', ...(name ? { name } : {}), ...(verb === 'put' ? { text } : {}) };
      const { error, reply } = await data.exchange({ app: body }, 20 + JSON.stringify(body).length);
      if (error) return stop(error);
      data.close();
      link.close();
      const done = reply.app || { error: 'ปลายทางตอบไม่ตรงรูปแบบ' };
      return done.error ? { error: done.error } : { names: done.names, text: done.text };
    },
  });

  NL.Apps = {
    PORT, TYPES, SUBJECT_MAX, TEXT_MAX, KINDS: { SMTP: 1, POP3: 1, FTP: 1 },
    isName, isUser, isIp, address, record, clash, extraRecords, mailSettings, serverName, emailSettings, hasEmail, applySettings, exportSettings,
    reverseName, answerText, describeDns, dnsRows, describe, details, aclKind,
  };
})();
