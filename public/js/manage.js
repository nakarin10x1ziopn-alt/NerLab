/*
 * NetLab - การดูแลอุปกรณ์
 * ผู้ใช้และรหัส, SSH/Telnet, RADIUS/TACACS+, Syslog, NTP, SNMP และการย้ายไฟล์ Config ด้วย TFTP/SFTP
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก switching.js  หน้าตั้งค่าอยู่ใน manageui.js ส่วนคำสั่งแบบอุปกรณ์จริงอยู่ใน cli.js
 *
 * ค่าที่บันทึก: dev.mgmt (Router และ Switch), dev.services.aaa / syslog / ntp / files (Server)
 * ค่าขณะทำงาน (ไม่บันทึก): dev.logs, dev.inbox, dev.clock, net.outbox
 *
 * สิ่งที่ย่อจากของจริง: TACACS+ และ TFTP เหลือคำถามกับคำตอบอย่างละหนึ่งแพ็กเก็ต, การแลกกุญแจของ SSH เหลือหนึ่งรอบ
 * และใช้ได้เฉพาะ IPv4  รหัสทุกตัวเป็นข้อความธรรมดาในไฟล์แล็บ จึงห้ามใช้รหัสจริง
 */
'use strict';

(function () {
  const NL = window.NL;

  const PORT = { ssh: 22, telnet: 23, syslog: 514, ntp: 123, snmp: 161, trap: 162, radius: 1812, tacacs: 49, tftp: 69 };
  const TTL = 128;
  const ASK_TICKS = 400;        // เวลารอคำตอบ เท่ากับ Ping
  const AUTH_TICKS = 1000;      // รอผลตรวจรหัส ต้องนานกว่าที่อุปกรณ์รอ RADIUS หรือ TACACS+
  const LOG_MAX = 100;          // บันทึกในอุปกรณ์
  const INBOX_MAX = 300;        // บันทึกที่ Server เก็บ
  const USER_MAX = 20;
  const HOST_MAX = 4;           // ปลายทางของ Syslog, NTP และ Trap ต่อเครื่อง
  const FILE_MAX = 20;
  const FILE_SIZE = 20000;
  const LOGIN_TRIES = 3;
  const SEVERITY = ['emergencies', 'alerts', 'critical', 'errors', 'warnings', 'notifications', 'informational', 'debugging'];
  const TRANSPORTS = ['none', 'ssh', 'telnet', 'all'];
  const LOGINS = ['password', 'local', 'aaa'];

  /* ------------------------------------------------------------------ */
  /* ค่าตั้ง                                                              */
  /* ------------------------------------------------------------------ */
  const isManaged = (dev) => Boolean(dev) && (dev.type === 'router' || dev.type === 'switch');
  const list = (value) => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);
  /** คำเดียวไม่มีช่องว่าง ใช้กับชื่อผู้ใช้ รหัส กุญแจ และ Community */
  const isToken = (value) => typeof value === 'string' && /^[\x21-\x7e]{1,64}$/.test(value);
  const token = (value) => (isToken(value) ? value : '');
  const isFileName = (value) => typeof value === 'string' && /^[A-Za-z0-9][\w.-]{0,39}$/.test(value);
  const isDomain = (value) => typeof value === 'string' && value.length <= 100 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(value);
  const ipOf = (value) => (NL.parseIp(value) === null ? '' : NL.ipToStr(NL.parseIp(value)));
  const ipList = (value) => [...new Set((Array.isArray(value) ? value : []).map(ipOf).filter(Boolean))].slice(0, HOST_MAX);
  const oneOf = (value, options, fallback) => (options.includes(value) ? value : fallback);

  function userList(value) {
    const seen = new Set();
    return list(value)
      .filter((x) => isToken(x.name) && isToken(x.secret) && !seen.has(x.name) && seen.add(x.name))
      .slice(0, USER_MAX)
      .map((x) => ({ name: x.name, secret: x.secret, level: x.level === 15 ? 15 : 1 }));
  }

  function mgmtSettings(src) {
    const x = src && typeof src === 'object' ? src : {};
    const aaa = x.aaa && typeof x.aaa === 'object' ? x.aaa : {};
    return {
      secret: token(x.secret),                             // รหัสของคำสั่ง enable
      users: userList(x.users),
      domain: isDomain(x.domain) ? x.domain.toLowerCase() : '',
      key: x.key === true && isDomain(x.domain),                                 // สร้างกุญแจของ SSH แล้ว
      transport: oneOf(x.transport, TRANSPORTS, 'none'),   // เข้าจากเครื่องอื่นด้วยอะไรได้บ้าง
      login: oneOf(x.login, LOGINS, 'password'),
      password: token(x.password),                         // รหัสของสาย vty ใช้เมื่อ login = password
      aaa: { proto: oneOf(aaa.proto, ['radius', 'tacacs'], 'radius'), host: ipOf(aaa.host), key: token(aaa.key), fallback: aaa.fallback !== false },
      logHosts: ipList(x.logHosts),
      logLevel: Number.isInteger(x.logLevel) && x.logLevel >= 0 && x.logLevel <= 7 ? x.logLevel : 6,
      ntp: ipList(x.ntp),
      snmpRo: token(x.snmpRo),
      snmpRw: token(x.snmpRw),
      trapHosts: ipList(x.trapHosts),
      banner: typeof x.banner === 'string' ? x.banner.replace(/\s+/g, ' ').trim().slice(0, 200) : '',
    };
  }

  function serviceSettings(src) {
    const { aaa = {}, syslog = {}, ntp = {}, files = {} } = src && typeof src === 'object' ? src : {};
    const seen = new Set();
    return {
      aaa: { on: Boolean(aaa && aaa.on), key: token(aaa && aaa.key), users: userList(aaa && aaa.users) },
      syslog: { on: Boolean(syslog && syslog.on) },
      ntp: { on: Boolean(ntp && ntp.on) },
      files: {
        tftp: Boolean(files && files.tftp),
        ftp: Boolean(files && files.ftp),
        sftp: Boolean(files && files.sftp),
        user: token(files && files.user),
        secret: token(files && files.secret),
        files: list(files && files.files)
          .filter((x) => isFileName(x.name) && typeof x.text === 'string' && !seen.has(x.name) && seen.add(x.name))
          .slice(0, FILE_MAX)
          .map((x) => ({ name: x.name, text: x.text.slice(0, FILE_SIZE) })),
      },
    };
  }

  function applySettings(dev, src) {
    if (isManaged(dev)) {
      dev.gateway = dev.type === 'switch' ? ipOf(src.gateway) : '';
      dev.mgmt = mgmtSettings(src.mgmt);
      dev.logs = dev.logs || [];
      dev.clock = dev.clock || { boot: Date.now(), from: '', tried: '' };
    }
    if (dev.type === 'server') dev.inbox = dev.inbox || [];
  }

  /** Switch มี Default Gateway ของตัวเองเมื่อยังไม่ได้เปิด Layer 3 */
  const exportSettings = (dev) => (isManaged(dev) ? { mgmt: JSON.parse(JSON.stringify(dev.mgmt)), ...(dev.type === 'switch' ? { gateway: dev.gateway } : {}) } : {});

  /** เหตุที่ยังเข้าด้วย SSH ไม่ได้ หรือ '' ถ้าพร้อม */
  function sshProblem(dev) {
    const m = dev.mgmt;
    if (!['ssh', 'all'].includes(m.transport)) return 'ยังไม่ได้เปิดให้เข้าด้วย SSH (transport input ssh)';
    if (!m.domain) return 'ยังไม่ได้ตั้งชื่อโดเมน (ip domain-name)';
    if (!m.key) return 'ยังไม่ได้สร้างกุญแจ (crypto key generate rsa)';
    if (m.login === 'password') return 'SSH ต้องมีชื่อผู้ใช้ ให้ใช้ login local หรือ AAA';
    return '';
  }
  const takesTelnet = (dev) => ['telnet', 'all'].includes(dev.mgmt.transport);

  /* ------------------------------------------------------------------ */
  /* แก้ค่าตั้งทีละหัวข้อ (คำสั่งทั้งสองแบบใช้ร่วมกัน)                          */
  /* ------------------------------------------------------------------ */
  const wrong = (text) => {
    throw new Error(text);
  };
  const needToken = (value, label) => (isToken(value) ? value : wrong(`${label} ต้องเป็นตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง ไม่เกิน 64 ตัว`));
  const needIp = (value) => ipOf(value) || wrong(`IP ไม่ถูกต้อง (${value || 'ว่าง'})`);
  const needOne = (value, options) => (options.includes(value) ? value : wrong(`เลือกได้เฉพาะ ${options.join(', ')}`));
  const addTo = (now, value, label) => (now.includes(value) ? now : now.length >= HOST_MAX ? wrong(`${label} ใส่ได้ไม่เกิน ${HOST_MAX} ตัว`) : [...now, value]);
  const dropFrom = (now, value) => (!value ? [] : now.includes(value) ? now.filter((x) => x !== value) : wrong(`ไม่มี ${value}`));

  /** หัวข้อ: [ตั้งค่า(m, คำ) , ลบ(m, คำ)] คืนเฉพาะค่าที่เปลี่ยน */
  const EDIT = {
    secret: [(m, [x]) => ({ secret: needToken(x, 'รหัส') }), () => ({ secret: '' })],
    user: [
      (m, [name, level, secret]) => {
        const item = { name: needToken(name, 'ชื่อผู้ใช้'), secret: needToken(secret, 'รหัส'), level: Number(needOne(String(level), ['1', '15'])) };
        if (!m.users.some((x) => x.name === name) && m.users.length >= USER_MAX) wrong(`มีผู้ใช้ได้ไม่เกิน ${USER_MAX} คน`);
        return { users: m.users.some((x) => x.name === name) ? m.users.map((x) => (x.name === name ? item : x)) : [...m.users, item] };
      },
      (m, [name]) => ({ users: m.users.some((x) => x.name === name) ? m.users.filter((x) => x.name !== name) : wrong(`ไม่มีผู้ใช้ ${name || ''}`) }),
    ],
    domain: [(m, [x]) => ({ domain: isDomain(x) ? x.toLowerCase() : wrong('ชื่อโดเมนไม่ถูกต้อง เช่น lab.local') }), () => ({ domain: '', key: false })],
    key: [(m) => (m.domain ? { key: true } : wrong('ต้องตั้งชื่อโดเมนก่อนสร้างกุญแจ')), () => ({ key: false })],
    transport: [(m, [x]) => ({ transport: needOne(x, TRANSPORTS) }), () => ({ transport: 'none' })],
    login: [(m, [x]) => ({ login: needOne(x, LOGINS) }), () => ({ login: 'password' })],
    password: [(m, [x]) => ({ password: needToken(x, 'รหัส') }), () => ({ password: '' })],
    aaa: [
      (m, [proto, fallback]) => ({ aaa: { ...m.aaa, proto: needOne(proto, ['radius', 'tacacs']), fallback: fallback === undefined ? m.aaa.fallback : needOne(fallback, ['local', 'only']) === 'local' } }),
      (m) => ({ aaa: { ...m.aaa, proto: 'radius', fallback: true } }),
    ],
    aaahost: [(m, [x]) => ({ aaa: { ...m.aaa, host: needIp(x) } }), (m) => ({ aaa: { ...m.aaa, host: '' } })],
    aaakey: [(m, [x]) => ({ aaa: { ...m.aaa, key: needToken(x, 'กุญแจ') } }), (m) => ({ aaa: { ...m.aaa, key: '' } })],
    log: [(m, [x]) => ({ logHosts: addTo(m.logHosts, needIp(x), 'Syslog Server') }), (m, [x]) => ({ logHosts: dropFrom(m.logHosts, x) })],
    loglevel: [
      (m, [x]) => {
        const level = SEVERITY.includes(x) ? SEVERITY.indexOf(x) : /^[0-7]$/.test(x || '') ? Number(x) : wrong(`ระดับต้องเป็น 0 ถึง 7 หรือ ${SEVERITY.join(', ')}`);
        return { logLevel: level };
      },
      () => ({ logLevel: 6 }),
    ],
    ntp: [(m, [x]) => ({ ntp: addTo(m.ntp, needIp(x), 'NTP Server') }), (m, [x]) => ({ ntp: dropFrom(m.ntp, x) })],
    snmpro: [(m, [x]) => ({ snmpRo: needToken(x, 'Community') }), () => ({ snmpRo: '' })],
    snmprw: [(m, [x]) => ({ snmpRw: needToken(x, 'Community') }), () => ({ snmpRw: '' })],
    trap: [(m, [x]) => ({ trapHosts: addTo(m.trapHosts, needIp(x), 'ผู้รับ Trap') }), (m, [x]) => ({ trapHosts: dropFrom(m.trapHosts, x) })],
    banner: [(m, words) => ({ banner: words.join(' ').trim().slice(0, 200) || wrong('ใส่ข้อความด้วย') }), () => ({ banner: '' })],
  };

  /** แก้หนึ่งหัวข้อของเครื่องนี้ โยน Error พร้อมข้อความเมื่อค่าไม่ถูก  key 'gateway' เป็นของ Switch */
  function edit(net, dev, key, words, remove) {
    if (key === 'gateway' && dev.type === 'switch') {
      net.updateDevice(dev.id, { gateway: remove ? '' : needIp(words[0]) });
      return;
    }
    if (!Object.hasOwn(EDIT, key)) wrong(`หัวข้อต้องเป็น ${[...Object.keys(EDIT), ...(dev.type === 'switch' ? ['gateway'] : [])].join(', ')}`);
    const limit = { user: remove ? 1 : 3, aaa: 2, key: 0, banner: Infinity }[key];
    if (words.length > (limit === undefined ? 1 : limit)) wrong('ใส่ค่าเกินมา ค่าที่ตั้งต้องไม่มีช่องว่าง');
    net.updateDevice(dev.id, { mgmt: { ...dev.mgmt, ...EDIT[key][remove ? 1 : 0](dev.mgmt, words) } });
  }

  /** ค่าที่ต่างจากปกติ ในรูปคำสั่งแบบ NetLab */
  function setLines(dev) {
    const m = dev.mgmt;
    const one = (key, value) => (value ? [`set manage ${key} ${value}`] : []);
    return [
      ...one('gateway', dev.type === 'switch' && dev.gateway), ...one('secret', m.secret), ...m.users.map((x) => `set manage user ${x.name} ${x.level} ${x.secret}`),
      ...one('domain', m.domain), ...(m.key && m.domain ? ['set manage key'] : []), ...one('transport', m.transport !== 'none' && m.transport), ...one('login', m.login !== 'password' && m.login), ...one('password', m.password),
      ...one('aaa', (m.aaa.proto !== 'radius' || !m.aaa.fallback) && `${m.aaa.proto} ${m.aaa.fallback ? 'local' : 'only'}`), ...one('aaahost', m.aaa.host), ...one('aaakey', m.aaa.key),
      ...m.logHosts.map((x) => `set manage log ${x}`), ...(m.logLevel !== 6 ? [`set manage loglevel ${m.logLevel}`] : []), ...m.ntp.map((x) => `set manage ntp ${x}`),
      ...one('snmpro', m.snmpRo), ...one('snmprw', m.snmpRw), ...m.trapHosts.map((x) => `set manage trap ${x}`), ...one('banner', m.banner),
    ];
  }

  /** ค่าที่ต่างจากปกติ ในรูป running-config  คืนรายการของกลุ่มบรรทัด */
  function cliParts(dev) {
    const m = dev.mgmt;
    const name = m.aaa.proto === 'tacacs' ? 'tacacs-server' : 'radius-server';
    const vty = [
      ...(m.password ? [` password ${m.password}`] : []),
      ...(m.login !== 'password' ? [m.login === 'local' ? ' login local' : ' login authentication default'] : []),
      ...(m.transport !== 'none' ? [` transport input ${m.transport}`] : []),
    ];
    return [
      dev.type === 'switch' && dev.gateway ? [`ip default-gateway ${dev.gateway}`] : [],
      m.secret ? [`enable secret ${m.secret}`] : [],
      m.users.map((x) => `username ${x.name} privilege ${x.level} secret ${x.secret}`),
      [...(m.domain ? [`ip domain-name ${m.domain}`] : []), ...(m.key && m.domain ? ['crypto key generate rsa'] : [])],
      [
        ...(m.aaa.proto !== 'radius' || !m.aaa.fallback ? [`aaa authentication login default group ${m.aaa.proto === 'tacacs' ? 'tacacs+' : 'radius'}${m.aaa.fallback ? ' local' : ''}`] : []),
        ...(m.aaa.host ? [`${name} host ${m.aaa.host}`] : []),
        ...(m.aaa.key ? [`${name} key ${m.aaa.key}`] : []),
      ],
      [...m.logHosts.map((x) => `logging host ${x}`), ...(m.logLevel !== 6 ? [`logging trap ${SEVERITY[m.logLevel]}`] : [])],
      m.ntp.map((x) => `ntp server ${x}`),
      [...(m.snmpRo ? [`snmp-server community ${m.snmpRo} ro`] : []), ...(m.snmpRw ? [`snmp-server community ${m.snmpRw} rw`] : []), ...m.trapHosts.map((x) => `snmp-server host ${x}`)],
      m.banner ? [`banner motd ${m.banner}`] : [],
      vty.length ? ['line vty 0 4', ...vty] : [],
    ].filter((x) => x.length);
  }

  /* ---------- ข้อความของคำสั่ง show ---------- */
  const SHOW = {
    logging(net, dev) {
      const m = dev.mgmt;
      return [`Syslog: ส่งระดับ 0-${m.logLevel} (${SEVERITY[m.logLevel]}) ไป ${m.logHosts.join(', ') || '(ยังไม่ได้ตั้ง Server)'}`, `บันทึกในเครื่อง ${dev.logs.length} รายการ`, ...dev.logs.map((x) => `${x.at}: ${x.text}`)];
    },
    clock: (net, dev) => [clockText(dev), dev.clock.from ? `เวลามาจาก NTP Server ${dev.clock.from}` : '* = ยังไม่ได้เทียบเวลากับ NTP Server เวลานี้เชื่อไม่ได้'],
    ntp: (net, dev) => [
      dev.clock.from ? `Clock is synchronized, reference is ${dev.clock.from}` : 'Clock is unsynchronized',
      ...dev.mgmt.ntp.map((x) => `  ${x === dev.clock.from ? '*' : ' '} ${x}`), ...(dev.mgmt.ntp.length ? [] : ['ยังไม่ได้ตั้ง NTP Server']),
    ],
    snmp: (net, dev) => {
      const m = dev.mgmt;
      return [`Community อ่าน: ${m.snmpRo || '-'}`, `Community เขียน: ${m.snmpRw || '-'}`, `ส่ง Trap ไป: ${m.trapHosts.join(', ') || '-'}`, ...(m.snmpRo || m.snmpRw ? [] : ['SNMP ยังไม่เปิด ต้องตั้ง Community ก่อน'])];
    },
    ssh: (net, dev) => {
      const why = sshProblem(dev);
      return [why ? `SSH ยังใช้ไม่ได้: ${why}` : 'SSH Enabled - version 2.0', `Telnet: ${takesTelnet(dev) ? 'เปิดอยู่ (ไม่เข้ารหัส)' : 'ปิด'}`];
    },
    users(net, dev, sim) {
      const live = sim ? [...sim.conns].filter(([key, x]) => key.startsWith(`${dev.id}|`) && x.ok && x.who && x.state === 'open').map(([, x]) => x.who) : [];
      return [
        'ผู้ใช้ในเครื่อง', ...(dev.mgmt.users.length ? dev.mgmt.users.map((x) => `  ${x.name.padEnd(16)}privilege ${x.level}`) : ['  (ไม่มี)']),
        'กำลังเข้าใช้จากเครื่องอื่น', ...(live.length ? live.map((x) => `  ${x.user.padEnd(16)}${x.ip}  ${x.service}`) : ['  (ไม่มี)']),
      ];
    },
  };

  /* ------------------------------------------------------------------ */
  /* นาฬิกาและบันทึก                                                      */
  /* ------------------------------------------------------------------ */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n) => String(n).padStart(2, '0');
  const timeText = (ms) => {
    const d = new Date(ms);
    return `${MONTHS[d.getMonth()]} ${two(d.getDate())} ${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  };
  /** อุปกรณ์ที่ยังไม่ตั้งเวลาเริ่มนับจากปี 2000 ทุกครั้งที่เปิดเครื่อง  เครื่องหมาย * = เวลาเชื่อไม่ได้ */
  function clockText(dev) {
    if (!isManaged(dev) || dev.clock.from) return timeText(Date.now());
    return '*' + timeText(new Date(2000, 0, 1).getTime() + Date.now() - dev.clock.boot);
  }

  /** จดเหตุการณ์ลงอุปกรณ์ และฝากให้ตัวจำลองส่งไป Syslog Server  trap = แจ้งด้วย SNMP Trap ด้วย */
  function log(net, dev, sev, text, trap) {
    if (!isManaged(dev)) return;
    const entry = { at: clockText(dev), sev, text };
    dev.logs.push(entry);
    if (dev.logs.length > LOG_MAX) dev.logs.shift();
    if (!dev.mgmt.logHosts.length && !(trap && dev.mgmt.trapHosts.length)) return;
    net.outbox = net.outbox || [];
    net.outbox.push({ id: dev.id, trap: Boolean(trap), ...entry });
    if (net.outbox.length > 100) net.outbox.shift();
  }

  const TRIPS = { security: 'psecure-violation', bpdu: 'bpduguard', storm: 'storm-control' };

  Object.assign(NL.Network.prototype, {
    /** จดเมื่อพอร์ตขึ้น ลง หรือถูกปิดเพราะผิดกฎ  เรียกท้าย refresh() */
    watchPorts() {
      for (const dev of this.devices.values()) {
        if (!isManaged(dev)) continue;
        for (const port of dev.ports) {
          const tripped = Boolean(port.guard && port.guard.tripped);
          const now = tripped ? 'err' : port.off ? 'off' : this.isUp(port) ? 'up' : 'down';
          const before = port.seen;
          if (before === now) continue;
          port.seen = now;
          if (before === undefined || this.loading) continue;
          if (now === 'err') log(this, dev, 4, `%PM-4-ERR_DISABLE: ${TRIPS[port.guard.why] || 'error'} detected on ${port.name}, putting ${port.name} in err-disable state`);
          if (now === 'off') log(this, dev, 5, `%LINK-5-CHANGED: Interface ${port.name}, changed state to administratively down`, before === 'up');
          else if ((now === 'up') !== (before === 'up')) log(this, dev, 3, `%LINK-3-UPDOWN: Interface ${port.name}, changed state to ${now === 'up' ? 'up' : 'down'}`, true);
        }
      }
    },
  });

  /* ------------------------------------------------------------------ */
  /* SNMP                                                                */
  /* ------------------------------------------------------------------ */
  /** ค่าที่ถามได้ [ชื่อ, ค่า] */
  function snmpValues(net, dev) {
    const rows = [
      ['sysDescr.0', `NetLab ${NL.kindLabel(dev)}`],
      ['sysUpTime.0', `${Math.floor((Date.now() - dev.clock.boot) / 1000)} s`],
      ['sysName.0', dev.name],
      ['ifNumber.0', String(dev.ports.length)],
    ];
    const column = (name, read) => dev.ports.forEach((port, i) => rows.push([`${name}.${i + 1}`, read(port)]));
    column('ifDescr', (p) => p.name);
    column('ifAdminStatus', (p) => (p.off ? 'down' : 'up'));
    column('ifOperStatus', (p) => (net.isUp(p) ? 'up' : 'down'));
    column('ifInErrors', (p) => String((p.errors && p.errors.crc) || 0));
    return rows;
  }

  /** ตอบคำขอ SNMP คืน {values} หรือ {error}  community ต้องตรงก่อนเรียก */
  function snmpAnswer(net, dev, q) {
    const rows = snmpValues(net, dev);
    const name = String(q.name || '').toLowerCase();
    if (q.verb === 'walk') {
      const found = rows.filter(([x]) => !name || x.toLowerCase().startsWith(name));
      return found.length ? { values: found } : { error: 'No Such Object ไม่มีค่าชื่อนี้' };
    }
    const hit = rows.find(([x]) => x.toLowerCase() === name || x.toLowerCase() === `${name}.0`);
    if (!hit) return { error: 'No Such Object ไม่มีค่าชื่อนี้ ลอง snmpwalk เพื่อดูทั้งหมด' };
    if (q.verb !== 'set') return { values: [hit] };
    if (q.community !== dev.mgmt.snmpRw) return { error: 'noAccess Community นี้อ่านได้อย่างเดียว' };
    if (hit[0] === 'sysName.0') {
      const next = String(q.value || '').trim().slice(0, 40);
      if (!next) return { error: 'wrongValue ชื่อว่างไม่ได้' };
      return { values: [['sysName.0', next]], patch: () => net.updateDevice(dev.id, { name: next }) };
    }
    const port = hit[0].startsWith('ifAdminStatus.') ? dev.ports[Number(hit[0].split('.')[1]) - 1] : null;
    if (!port) return { error: 'notWritable ค่านี้แก้ไม่ได้ แก้ได้เฉพาะ sysName.0 และ ifAdminStatus' };
    const value = { up: 'up', 1: 'up', down: 'down', 2: 'down' }[String(q.value).toLowerCase()];
    if (!value) return { error: 'wrongValue ใช้ได้เฉพาะ up หรือ down' };
    return {
      values: [[hit[0], value]],
      patch: () => {
        port.off = value === 'down';
        net.updateDevice(dev.id, {});
      },
    };
  }

  /* ------------------------------------------------------------------ */
  /* ข้อความบนแผงเหตุการณ์                                                */
  /* ------------------------------------------------------------------ */
  function describe(f) {
    const q = f.mg || {};
    const reply = q.op === 'reply';
    if (f.kind === 'SSH') return `SSH ข้อมูลเข้ารหัส ${f.tcp.len} ไบต์ ${f.ip.src} → ${f.ip.dst}`;
    if (f.kind === 'TELNET') return `Telnet ${f.ip.src} → ${f.ip.dst} (ไม่เข้ารหัส)`;
    if (f.kind === 'SYSLOG') return `Syslog ระดับ ${q.sev} จาก ${f.ip.src}`;
    if (f.kind === 'NTP') return reply ? `NTP ตอบเวลา ${q.time}` : `NTP ถามเวลาจาก ${f.ip.dst}`;
    if (f.kind === 'SNMP') return q.verb === 'trap' ? `SNMP Trap จาก ${f.ip.src}` : reply ? `SNMP Response ${q.error ? 'ผิดพลาด' : `${q.values.length} ค่า`}` : `SNMP ${q.verb} ${q.name || 'ทั้งหมด'}`;
    if (f.kind === 'TFTP') return reply ? `TFTP ตอบ ${q.error ? 'ผิดพลาด' : `ไฟล์ ${q.name}`}` : `TFTP ${q.verb === 'put' ? 'ส่ง' : 'ขอ'}ไฟล์ ${q.name}`;
    if (f.kind === 'CAPWAP') return reply ? `CAPWAP ส่งค่า Wi-Fi “${q.profile.ssid}” ให้ AP` : `CAPWAP ${q.name} ขอค่าจากตัวควบคุม ${f.ip.dst}`;
    const name = f.kind === 'TACACS' ? 'TACACS+' : 'RADIUS';
    return reply ? `${name} ${q.ok ? 'Accept ให้ผ่าน' : 'Reject ไม่ให้ผ่าน'}` : `${name} ขอตรวจผู้ใช้ ${f.kind === 'TACACS' ? '(เข้ารหัสทั้งหมด)' : q.user}`;
  }

  /** แถวรายละเอียดของแพ็กเก็ต แสดงเฉพาะสิ่งที่คนดักฟังเห็นจริง */
  function details(f) {
    const q = f.mg || {};
    if (f.ssh) return [['SSH', f.ssh.op === 'hello' ? 'แลกกุญแจ (Key Exchange)' : 'เข้ารหัสไว้ คนดักฟังอ่านไม่ได้']];
    if (f.telnet) {
      const t = f.telnet;
      return [['Telnet', 'ส่งเป็นข้อความธรรมดา คนดักฟังอ่านได้ทุกตัว'], ...(t.user ? [['ชื่อผู้ใช้', t.user]] : []), ...(t.pass ? [['รหัสผ่าน', t.pass]] : []), ...(t.text ? [['ข้อความ', t.text]] : [])];
    }
    const rows = [['พอร์ตปลายทาง', q.op === 'reply' ? 'ตอบกลับ' : `${q.port}/${f.kind === 'TACACS' ? 'tcp' : 'udp'}`]];
    if (f.kind === 'SYSLOG') rows.push(['ระดับ', `${q.sev} ${SEVERITY[q.sev]}`], ['เวลาที่อุปกรณ์บอก', q.at], ['ข้อความ', q.text]);
    if (f.kind === 'NTP' && q.time) rows.push(['เวลา', q.time]);
    if (f.kind === 'SNMP') {
      rows.push(['Community', `${q.community} (ไม่เข้ารหัส)`]);
      if (q.text) rows.push(['ข้อความ', q.text]);
      if (q.name) rows.push(['ค่าที่ถาม', q.name]);
      if (q.error) rows.push(['ผล', q.error]);
      for (const [name, value] of (q.values || []).slice(0, 12)) rows.push([name, value]);
    }
    if (f.kind === 'RADIUS') rows.push(...(q.user ? [['ชื่อผู้ใช้', q.user], ['รหัสผ่าน', 'เข้ารหัสด้วยกุญแจร่วม']] : []), ...(q.op === 'reply' ? [['ผล', q.ok ? 'Access-Accept' : 'Access-Reject']] : []));
    if (f.kind === 'TACACS') rows.push(['ข้างใน', 'เข้ารหัสทั้งแพ็กเก็ตด้วยกุญแจร่วม']);
    if (f.kind === 'CAPWAP') rows.push(...(q.profile ? [['ชื่อ Wi-Fi', q.profile.ssid], ['ความปลอดภัย', NL.Wifi.SECURITY[q.profile.security].label], ['รหัสและกุญแจ', 'เข้ารหัสด้วย DTLS']] : [['AP', `${q.name} (${q.model})`]]));
    if (f.kind === 'TFTP') {
      rows.push(['ไฟล์', q.name]);
      if (q.error) rows.push(['ผล', q.error]);
      if (q.text) rows.push(['ขนาด', `${q.text.length} ไบต์ (ของจริงแบ่งส่งทีละ 512 ไบต์)`], ['เนื้อหา อ่านได้', q.text.split('\n').slice(0, 6).join(' / ')]);
    }
    return rows;
  }

  /* ------------------------------------------------------------------ */
  /* ตัวจำลอง                                                            */
  /* ------------------------------------------------------------------ */
  const CANCELLED = 'ยกเลิก (รีเซ็ตการจำลอง)';

  Object.assign(NL.Simulator.prototype, {
    /** ส่งคำขอแบบ UDP แล้วรอคำตอบ คืน {reply, from} หรือ {error}  once = ไม่ต้องรอ */
    async askUdp(dev, ip, kind, mg, once) {
      const gen = this.generation;
      if (NL.hasOneIp(dev) && !dev.ip) return { error: 'เครื่องนี้ยังไม่มี IP' };
      const id = 'mg' + Math.random().toString(36).slice(2, 10);
      if (this.net.ownIps(dev).includes(ip)) return { error: `${ip} เป็นของเครื่องนี้เอง` };
      const route = dev.ports.some((p) => this.net.isUp(p)) ? this.net.routeTo(dev, ip) : null;
      if (!route) return { error: `ไม่มีเส้นทางไปหา ${ip}` };
      const packet = { kind, ip: { src: route.iface ? route.iface.ip : dev.ip, dst: ip, ttl: TTL }, mg: { op: once ? 'notice' : 'request', id, ...mg } };
      if (route.iface) this.remember(dev.flows, id, route.iface.key); // ACL ต้องรู้ว่าเครื่องนี้เป็นผู้เริ่มถามเอง
      const mac = await this.resolveArp(dev, route.nextHop, route.port, route.iface);
      if (gen !== this.generation) return { error: CANCELLED, cancelled: true };
      if (!mac) return { error: `หา ${route.nextHop} ในวงนี้ไม่พบ` };
      if (once) {
        this.sendPacket(dev, route, packet);
        return { sent: true };
      }
      const waiting = this.waitFor(dev, (f) => (f.mg && f.mg.op === 'reply' && f.mg.id === id) || (f.icmp && f.icmp.pingId === id), ASK_TICKS);
      this.sendPacket(dev, route, packet);
      const reply = await waiting;
      if (gen !== this.generation) return { error: CANCELLED, cancelled: true };
      if (!reply) return { error: `${ip} ไม่ตอบ` };
      if (reply.icmp) return { error: `${reply.ip.src} แจ้งว่า ${NL.ICMP_NAMES[reply.icmp.type]}` };
      return { reply: reply.mg, from: reply.ip.src };
    },

    /** ถึงเครื่องปลายทางแล้ว: Server, Router หรือ Switch ที่มี IP */
    manageReceive(dev, frame) {
      const q = frame.mg;
      if (q.op === 'reply') {
        this.resolveWaits(dev, frame);
        return { action: 'accept', note: `ได้คำตอบแล้ว: ${describe(frame)}` };
      }
      const closed = (name) => ({ action: 'drop', note: `เครื่องนี้ไม่ได้เปิดบริการ ${name} จึงไม่ตอบ` });
      const services = dev.type === 'server' ? dev.services : null;
      if (q.op === 'notice') {
        if (!services || !services.syslog.on) return closed('รับบันทึก (Syslog และ Trap)');
        dev.inbox.push({ got: timeText(Date.now()), from: q.host, ip: frame.ip.src, at: q.at, sev: q.sev, text: q.text, kind: frame.kind === 'SNMP' ? 'Trap' : 'Syslog' });
        if (dev.inbox.length > INBOX_MAX) dev.inbox.shift();
        this.emit('tables', { devId: dev.id });
        return { action: 'accept', note: `เก็บบันทึกจาก ${q.host}: ${q.text}` };
      }
      const route = this.net.routeTo(dev, frame.ip.src);
      if (!route) return { action: 'drop', note: `ไม่รู้เส้นทางกลับไปหา ${frame.ip.src} ให้ตั้ง Default Gateway` };
      const answer = (data, note) => {
        this.sendPacket(dev, route, { kind: frame.kind, ip: { src: frame.ip.dst, dst: frame.ip.src, ttl: TTL }, mg: { op: 'reply', id: q.id, ...data } });
        return { action: 'accept', note };
      };
      if (frame.kind === 'NTP') {
        const right = (services && services.ntp.on) || (isManaged(dev) && dev.clock.from);
        return right ? answer({ time: timeText(Date.now()) }, 'บอกเวลาปัจจุบันกลับไป') : closed('NTP หรือยังไม่รู้เวลาที่ถูกต้อง');
      }
      if (frame.kind === 'RADIUS' || frame.kind === 'TACACS') {
        if (!services || !services.aaa.on) return closed('AAA');
        if (!services.aaa.key || services.aaa.key !== q.key) return { action: 'drop', note: 'กุญแจร่วมไม่ตรงกับที่ตั้งไว้ อ่านคำขอไม่ออก จึงทิ้งโดยไม่ตอบ' };
        const user = services.aaa.users.find((x) => x.name === q.user && x.secret === q.pass);
        return user ? answer({ ok: true, level: user.level }, `ชื่อและรหัสของ ${q.user} ถูกต้อง สิทธิ์ระดับ ${user.level}`) : answer({ ok: false }, `ไม่มีผู้ใช้ ${q.user} หรือรหัสผิด`);
      }
      if (frame.kind === 'CAPWAP') {
        if (!services || !services.wlc.on) return closed('ควบคุม AP');
        return answer({ profile: NL.Wifi.profileOf(services.wlc) }, `รู้จัก ${q.name} แล้ว ส่งชื่อ Wi-Fi “${services.wlc.ssid}” และค่าความปลอดภัยไปให้`);
      }
      if (frame.kind === 'TFTP') {
        if (!services || !services.files.tftp) return closed('TFTP');
        const done = this.fileWork(dev, q);
        return answer({ name: q.name, ...done }, done.error || `${q.verb === 'put' ? 'เก็บ' : 'ส่ง'}ไฟล์ ${q.name} แล้ว`);
      }
      if (frame.kind === 'SNMP') {
        const m = isManaged(dev) ? dev.mgmt : null;
        if (!m || (!m.snmpRo && !m.snmpRw)) return closed('SNMP');
        if (![m.snmpRo, m.snmpRw].filter(Boolean).includes(q.community)) return { action: 'drop', note: `Community “${q.community}” ไม่ตรง จึงทิ้งโดยไม่ตอบ` };
        const { patch, ...data } = snmpAnswer(this.net, dev, q);
        const result = answer({ community: q.community, ...data }, data.error || `ตอบ ${data.values.length} ค่า`);
        if (patch) {
          log(this.net, dev, 5, `%SYS-5-CONFIG_I: Configured from ${frame.ip.src} by snmp`);
          setTimeout(() => { // ให้คำตอบออกไปก่อน เพราะอาจสั่งปิดพอร์ตที่ใช้ตอบเอง
            if (this.net.devices.has(dev.id)) patch();
          }, 0);
        }
        return result;
      }
      return { action: 'drop', note: 'ไม่รู้จักบริการนี้' };
    },

    /** เก็บหรืออ่านไฟล์บน Server คืน {text} หรือ {error} */
    fileWork(dev, { verb, name, text }) {
      const store = dev.services.files;
      const at = store.files.findIndex((x) => x.name === name);
      if (verb === 'get') return at < 0 ? { error: `ไม่มีไฟล์ ${name}` } : { text: store.files[at].text };
      if (!isFileName(name)) return { error: 'ชื่อไฟล์ใช้ได้เฉพาะ a-z ตัวเลข จุด และขีด ไม่เกิน 40 ตัว' };
      if (String(text).length > FILE_SIZE) return { error: 'ไฟล์ใหญ่เกินไป' };
      if (at < 0 && store.files.length >= FILE_MAX) return { error: `เก็บได้ไม่เกิน ${FILE_MAX} ไฟล์` };
      const item = { name, text: String(text) };
      store.files = at < 0 ? [...store.files, item] : store.files.map((x, i) => (i === at ? item : x));
      this.net.updateDevice(dev.id, {});
      return {};
    },

    /* ---------- บันทึกและเวลา ---------- */
    /** ส่งบันทึกที่ค้างอยู่ไปหา Syslog Server และผู้รับ Trap */
    flushLogs() {
      for (const x of (this.net.outbox || []).splice(0)) {
        const dev = this.net.devices.get(x.id);
        if (!dev) continue;
        const data = { host: dev.name, at: x.at, sev: x.sev, text: x.text };
        if (x.sev <= dev.mgmt.logLevel) for (const ip of dev.mgmt.logHosts) this.askUdp(dev, ip, 'SYSLOG', { port: PORT.syslog, ...data }, true);
        if (x.trap) for (const ip of dev.mgmt.trapHosts) this.askUdp(dev, ip, 'SNMP', { port: PORT.trap, verb: 'trap', community: dev.mgmt.snmpRo || 'public', ...data }, true);
      }
    },

    /** ถามเวลาจาก NTP Server ทีละตัวจนกว่าจะได้ คืน IP ที่ตอบ หรือ '' */
    async syncClock(dev) {
      for (const ip of [...dev.mgmt.ntp]) {
        const { reply } = await this.askUdp(dev, ip, 'NTP', { port: PORT.ntp });
        if (!reply || !this.net.devices.has(dev.id)) continue;
        if (!dev.mgmt.ntp.includes(ip)) return '';
        dev.clock.from = ip;
        this.emit('tables', { devId: dev.id });
        return ip;
      }
      return '';
    },

    /** ถามเวลาเองเมื่อเพิ่งตั้ง NTP หรือพอร์ตที่ขึ้นอยู่เปลี่ยนไป */
    autoNtp() {
      for (const dev of [...this.net.devices.values()]) {
        if (!isManaged(dev)) continue;
        if (dev.clock.from && !dev.mgmt.ntp.includes(dev.clock.from)) dev.clock.from = '';
        const up = this.net.ifaces(dev).filter((x) => x.ip && x.link).map((x) => x.key + x.ip).join();
        const key = dev.mgmt.ntp.length && up ? `${dev.mgmt.ntp.join()}|${up}` : '';
        if (dev.clock.tried === key) continue;
        dev.clock.tried = key;
        if (key && !dev.clock.from) this.syncClock(dev);
      }
    },

    /* ---------- เข้าสู่ระบบ ---------- */
    /** ตรวจชื่อและรหัสตามที่อุปกรณ์ตั้งไว้ คืน {ok, level, via, why} */
    async authenticate(dev, user, pass) {
      const m = dev.mgmt;
      if (m.login === 'password') return m.password && pass === m.password ? { ok: true, level: 1, via: 'password' } : { ok: false, why: 'รหัสผิด' };
      const local = (via) => {
        const hit = m.users.find((x) => x.name === user && x.secret === pass);
        return hit ? { ok: true, level: hit.level, via } : { ok: false, why: `ไม่มีผู้ใช้ ${user} ในเครื่องหรือรหัสผิด` };
      };
      if (m.login === 'local') return local('local');
      const kind = m.aaa.proto === 'tacacs' ? 'TACACS' : 'RADIUS';
      const asked = m.aaa.host ? await this.askUdp(dev, m.aaa.host, kind, { port: PORT[m.aaa.proto], user, pass, key: m.aaa.key }) : { error: 'ยังไม่ได้ตั้ง AAA Server' };
      if (asked.reply) return asked.reply.ok ? { ok: true, level: asked.reply.level, via: m.aaa.proto } : { ok: false, why: 'AAA Server ไม่ให้ผ่าน' };
      if (asked.cancelled) return { ok: false, why: asked.error };
      log(this.net, dev, 4, `%AAA-4-SERVDEAD: ${kind} server ${m.aaa.host || '(none)'} is not responding`);
      return m.aaa.fallback ? local('local') : { ok: false, why: `AAA Server ไม่ตอบ และไม่ได้ตั้งให้ใช้ผู้ใช้ในเครื่องแทน (${asked.error})` };
    },

    /** บริการ TCP สำหรับดูแลเครื่องที่เปิดอยู่: 'ssh' | 'telnet' | 'sftp' | '' */
    manageService(dev, port) {
      if (isManaged(dev)) {
        if (port === PORT.ssh && !sshProblem(dev)) return 'ssh';
        return port === PORT.telnet && takesTelnet(dev) ? 'telnet' : '';
      }
      return dev.type === 'server' && dev.services.files.sftp && port === PORT.ssh ? 'sftp' : '';
    },

    /** ข้อมูลที่มาถึงบริการ SSH, Telnet หรือ SFTP  conn คือสถานะของการเชื่อมต่อนี้  answer ส่งคำตอบกลับ */
    manageData(dev, frame, conn, again, answer) {
      if (conn.pending) return { action: 'accept', note: 'ได้รับแล้ว กำลังตรวจชื่อและรหัสอยู่' };
      const secure = !frame.telnet;
      const reply = (data, note) => {
        conn.last = secure ? { ssh: { op: data.op === 'hello' ? 'hello' : 'data', sealed: data } } : { telnet: data };
        return answer('PSH-ACK', note, conn.last, 40 + JSON.stringify(data).length);
      };
      if (again && conn.last) return answer('PSH-ACK', '', conn.last, 40);
      const q = secure ? frame.ssh && frame.ssh.sealed : frame.telnet;
      const service = this.manageService(dev, frame.tcp.server);
      if (!q || (service === 'telnet') === secure) return answer('RST-ACK', 'รูปแบบข้อมูลไม่ตรงกับบริการของพอร์ตนี้ จึงปฏิเสธ');
      if (q.op === 'hello') {
        const m = isManaged(dev) ? dev.mgmt : null;
        if (service === 'telnet' && m.login === 'password' && !m.password) return reply({ op: 'hello', refuse: 'Password required, but none set (ยังไม่ได้ตั้งรหัสของสาย vty)' }, 'ยังไม่ได้ตั้งรหัส จึงไม่ให้เข้า');
        return reply({ op: 'hello', service, host: dev.name, banner: m ? m.banner : '', needUser: !m || m.login !== 'password' }, secure ? 'ตกลงกุญแจเข้ารหัสกันแล้ว ขั้นต่อไปรอชื่อและรหัส' : 'ถามชื่อและรหัสกลับไป');
      }
      if (q.op === 'auth') {
        if (service === 'sftp') {
          const { user, secret } = dev.services.files;
          conn.ok = Boolean(secret) && q.user === user && q.pass === secret;
          return reply({ op: 'auth', ok: conn.ok }, conn.ok ? `ให้ ${user} เข้าใช้ไฟล์ได้` : 'ชื่อหรือรหัสผิด');
        }
        const how = { password: 'เทียบกับรหัสของสาย vty', local: 'เทียบกับผู้ใช้ในเครื่อง', aaa: `ถาม AAA Server ${dev.mgmt.aaa.host || '(ยังไม่ได้ตั้ง)'}` }[dev.mgmt.login];
        conn.pending = true;
        const gen = this.generation;
        this.authenticate(dev, q.user, q.pass).then((result) => {
          if (gen !== this.generation || !this.net.devices.has(dev.id)) return;
          conn = this.conns.get(`${dev.id}|${frame.tcp.id}`) || conn; // คำขอที่ส่งซ้ำระหว่างรอทำให้สถานะเป็นชุดใหม่แล้ว
          const who = q.user || 'vty';
          Object.assign(conn, { pending: false, ok: result.ok, who: { user: who, ip: frame.ip.src, service } });
          if (result.ok) log(this.net, dev, 5, `%SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ${who}] [Source: ${frame.ip.src}] [${service}]`);
          else log(this.net, dev, 4, `%SEC_LOGIN-4-LOGIN_FAILED: Login failed [user: ${who}] [Source: ${frame.ip.src}] [${service}]`);
          reply({ op: 'auth', ok: result.ok, level: result.level, via: result.via, dev: result.ok ? dev.id : '' }, '');
          this.flushLogs();
          this.emit('tables', { devId: dev.id });
        });
        return { action: 'accept', note: `ได้ชื่อและรหัสแล้ว ${how}` };
      }
      if (!conn.ok) return answer('RST-ACK', 'ยังไม่ได้เข้าสู่ระบบ จึงปฏิเสธ');
      if (q.op === 'file' && service === 'sftp') {
        const done = this.fileWork(dev, q);
        return reply({ op: 'file', ...done }, done.error || `${q.verb === 'put' ? 'เก็บ' : 'ส่ง'}ไฟล์ ${q.name} แล้ว`);
      }
      return reply({ op: 'done' }, secure ? 'ถอดรหัสคำสั่งได้ จึงทำตามและส่งผลกลับ' : 'ได้รับคำสั่ง จึงทำตามและส่งผลกลับ');
    },

    /** ต่อไปหา SSH, Telnet หรือ SFTP คืน {hello, send(data, ticks), close} หรือ {error} */
    async openManage(dev, target, port) {
      const found = await this.resolveName(dev, target);
      if (!found.ip) return { error: found.error };
      if (found.ip.includes(':')) return { error: 'SSH, Telnet และ SFTP ของ NetLab ใช้ได้เฉพาะ IPv4' };
      const link = await this.tcpConnect(dev, found.ip, port);
      if (link.error) return link;
      const secure = port === PORT.ssh;
      const send = async (data, ticks) => {
        const wrapped = secure ? { ssh: { op: data.op === 'hello' ? 'hello' : 'data', sealed: data } } : { telnet: data };
        const { error, reply } = await link.exchange(wrapped, 20 + JSON.stringify(data).length, ticks);
        if (error) return { error };
        return (secure ? reply.ssh && reply.ssh.sealed : reply.telnet) || { error: 'ปลายทางตอบไม่ตรงรูปแบบ' };
      };
      const hello = await send({ op: 'hello' });
      if (hello.error || hello.refuse) {
        if (hello.refuse) link.close();
        return { error: hello.error || hello.refuse };
      }
      return { ip: found.ip, hello, send, close: link.close };
    },

    /** ส่งหรือรับไฟล์กับ Server  way = {proto: 'tftp' | 'sftp', host, user, pass}  คืน {text} หรือ {error} */
    async transfer(dev, way, verb, name, text) {
      if (way.proto === 'tftp') {
        const found = await this.resolveName(dev, way.host);
        if (!found.ip) return { error: found.error };
        const { error, reply } = await this.askUdp(dev, found.ip, 'TFTP', { port: PORT.tftp, verb, name, ...(verb === 'put' ? { text } : {}) });
        return error ? { error } : reply.error ? { error: reply.error } : { text: reply.text };
      }
      if (way.proto === 'ftp') {
        const done = await this.ftp(dev, way, verb, name, text);
        return done.error ? { error: done.error } : { text: done.text };
      }
      const link = await this.openManage(dev, way.host, PORT.ssh);
      if (link.error) return link;
      if (link.hello.service !== 'sftp') {
        link.close();
        return { error: 'ปลายทางเปิด SSH แต่ไม่มีบริการ SFTP' };
      }
      const auth = await link.send({ op: 'auth', user: way.user, pass: way.pass });
      const done = auth.error ? auth : auth.ok ? await link.send({ op: 'file', verb, name, ...(verb === 'put' ? { text } : {}) }) : { error: 'ชื่อหรือรหัสผิด' };
      if (!auth.error) link.close();
      return done.error ? { error: done.error } : { text: done.text };
    },

    /** ถาม SNMP คืน {values} หรือ {error}  Community ผิดจะไม่มีคำตอบเลย */
    async snmp(dev, target, verb, community, name, value) {
      const found = await this.resolveName(dev, target);
      if (!found.ip) return { error: found.error };
      if (found.ip.includes(':')) return { error: 'SNMP ของ NetLab ใช้ได้เฉพาะ IPv4' };
      const { error, reply } = await this.askUdp(dev, found.ip, 'SNMP', { port: PORT.snmp, verb, community, name: name || '', ...(verb === 'set' ? { value } : {}) });
      if (error) return { error: /ไม่ตอบ$/.test(error) ? `Timeout: No Response from ${found.ip} (Community ผิด หรือยังไม่ได้เปิด SNMP)` : error };
      return reply.error ? { error: reply.error } : { values: reply.values };
    },
  });

  /* ------------------------------------------------------------------ */
  /* หน้าคำสั่งของเครื่องอื่น                                               */
  /* ------------------------------------------------------------------ */
  /**
   * เข้าเครื่องอื่นด้วย SSH หรือ Telnet แล้วเพิ่มลง stack
   * cx = {net, sim, dev, print, ask(text, secret) -> Promise<ข้อความ>}  คืน true เมื่อเข้าได้
   */
  async function connect(cx, stack, { proto, target, user }) {
    const { sim, dev, print } = cx;
    if (stack.length >= 5) {
      print('เข้าซ้อนกันได้ไม่เกิน 5 ชั้น พิมพ์ exit เพื่อออกก่อน');
      return false;
    }
    if (proto === 'telnet') print(`Trying ${target} ...`);
    const link = await sim.openManage(dev, target, PORT[proto]);
    if (link.error) {
      print(`% ${link.error}`);
      return false;
    }
    if (link.hello.service === 'sftp') {
      link.close();
      print('% เครื่องนี้เปิดไว้สำหรับ SFTP เท่านั้น ไม่มีหน้าคำสั่ง');
      return false;
    }
    if (link.hello.banner) print(link.hello.banner);
    for (let i = 0; i < LOGIN_TRIES; i++) {
      const name = !link.hello.needUser ? '' : user || (await cx.ask('Username: ', false));
      const pass = await cx.ask('Password: ', true);
      const auth = await link.send({ op: 'auth', user: name, pass }, AUTH_TICKS);
      if (auth.error) {
        print(`% ${auth.error}`);
        return false;
      }
      if (!auth.ok) {
        print('% Login invalid');
        continue;
      }
      const session = { ...NL.Cli.session(), mode: auth.level === 15 ? 'priv' : 'exec', via: { user: name || 'vty', ip: link.ip } };
      stack.push({ devId: auth.dev, session, proto, ip: link.ip, link });
      return true;
    }
    link.close();
    print('% Bad passwords ผิดครบ 3 ครั้ง จึงตัดการเชื่อมต่อ');
    return false;
  }

  /** ทำคำสั่งบนเครื่องที่เข้าอยู่ (ตัวบนสุดของ stack)  cx.dev ถูกเปลี่ยนเป็นเครื่องนั้น */
  async function remoteLine(cx, stack, raw) {
    const top = stack[stack.length - 1];
    const line = raw.trim();
    const drop = (text) => {
      stack.pop();
      cx.print(text);
    };
    const dev = cx.net.devices.get(top.devId);
    const leaving = !top.session.ask && ['exec', 'priv'].includes(top.session.mode) && /^(ex|exi|exit|logout|quit)$/i.test(line);
    if (dev && line) {
      const sent = await cx.busy(() => top.link.send(leaving ? { op: 'command', text: 'exit' } : { op: 'command', text: line }));
      if (sent.error) return drop(`% การเชื่อมต่อกับ ${dev.name} หลุด: ${sent.error}`);
    }
    if (!dev) return drop('% เครื่องที่เข้าอยู่ถูกลบไปแล้ว');
    if (leaving) {
      top.link.close();
      return drop(`[Connection to ${top.ip} closed]`);
    }
    return NL.Cli.run({ ...cx, dev, session: top.session }, raw, cx.print);
  }

  /** อ่าน tftp://<ip>/<ไฟล์> หรือ sftp://[ผู้ใช้@]<ip>/<ไฟล์> คืน null ถ้ารูปแบบผิด */
  function parseUrl(value) {
    const hit = /^(tftp|sftp|ftp):\/\/(?:([^@/\s]+)@)?([^/@\s]+)\/([^/\s]+)$/i.exec(value || '');
    if (!hit || !isFileName(hit[4]) || (hit[1].toLowerCase() === 'tftp' && hit[2])) return null;
    return { proto: hit[1].toLowerCase(), user: hit[2] || '', host: hit[3], name: hit[4] };
  }

  NL.Mgmt = {
    PORT, SEVERITY, TRANSPORTS, LOGINS, USER_MAX, HOST_MAX, FILE_MAX, FILE_SIZE,
    KINDS: { SSH: 1, TELNET: 1, SYSLOG: 1, NTP: 1, SNMP: 1, RADIUS: 1, TACACS: 1, TFTP: 1, CAPWAP: 1 },
    isManaged, isToken, isFileName, isDomain, mgmtSettings, serviceSettings, applySettings, exportSettings, sshProblem, takesTelnet,
    timeText, EDIT, SHOW, edit, setLines, cliParts, clockText, log, snmpValues, describe, details, connect, remoteLine, parseUrl,
  };
})();
