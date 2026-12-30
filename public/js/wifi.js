/*
 * NetLab - Wi-Fi
 * คลื่นและช่องสัญญาณ สัญญาณรบกวน WPA2/WPA3 802.1X (ถาม RADIUS) ตัวควบคุม AP และ Router ที่มี Wi-Fi ในตัว
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก apps.js  หน้าตั้งค่าอยู่ใน wifiui.js ส่วนคำสั่งอยู่ใน console.js และ cli.js
 *
 * ค่าที่บันทึก
 *   เครื่องที่ปล่อยคลื่น (Access Point และ Router รุ่นที่มี Wi-Fi): dev.ssid, password, security, radio {band, channel, power}, radius {ip, key}
 *   Access Point: dev.wlc = IP ของตัวควบคุม ('' = ตั้งเอง) และ dev.ip, mask, gateway สำหรับดูแลเครื่อง
 *   Router ที่มี Wi-Fi: dev.airDhcp {on, start, end, dns}, dev.airLeases {mac: ip}
 *   เครื่องลูก: dev.wifi {ssid, password, user?, wpa?}   Server: dev.services.wlc
 * ค่าขณะทำงาน (ไม่บันทึก): dev.air {channel}, dev.join, link.auth, link.hold, link.loss ของ Wi-Fi
 *
 * สิ่งที่ย่อจากของจริง: AP หนึ่งตัวปล่อยคลื่นเดียวและชื่อเดียว, สัญญาณอ่อนไม่ทำให้ช้าลง,
 * EAP กับ CAPWAP เหลือคำถามและคำตอบอย่างละหนึ่งครั้ง และ AP ส่งข้อมูลเข้า LAN เองแม้มีตัวควบคุม
 */
'use strict';

(function () {
  const NL = window.NL;

  const RANGE = 260;            // ระยะของ AP รุ่นปกติที่ 2.4 GHz กำลังส่งเต็ม (หน่วยบนแคนวาส)
  const ROUTER_CLIENTS = 8;     // จำนวนเครื่องที่ต่อ Wi-Fi ของ Router ได้พร้อมกัน
  const EAP_TICKS = 1500;       // รอผล 802.1X ต้องนานกว่าที่ AP รอ RADIUS
  const CAPWAP_PORT = 5246;
  const LOSS = { same: 10, near: 25 }; // ข้อมูลที่หายเมื่อมี AP อื่นใช้ช่องเดียวกัน หรือช่องที่ทับกันบางส่วน
  const LOSS_MAX = 50;

  /** auto = ช่องที่เลือกให้เองได้ (2.4 GHz มีแค่ 3 ช่องที่ไม่ทับกัน)  scale = ระยะเทียบกับ 2.4 GHz */
  const BANDS = {
    '2.4': { label: '2.4 GHz', about: 'ไปไกล แต่มีช่องที่ไม่ทับกันแค่ 1, 6, 11', scale: 1, channels: Array.from({ length: 13 }, (_, i) => i + 1), auto: [1, 6, 11] },
    5: { label: '5 GHz', about: 'ช่องมากกว่าและไม่ทับกัน แต่ไปได้ใกล้กว่า', scale: 0.75, channels: [36, 40, 44, 48, 149, 153, 157, 161] },
    6: { label: '6 GHz', about: 'ช่องว่างที่สุด ไปได้ใกล้ที่สุด และบังคับใช้ WPA3', scale: 0.55, channels: [1, 5, 9, 13, 17, 21, 25, 29] },
  };
  const POWERS = { high: ['สูง', 1], medium: ['กลาง', 0.75], low: ['ต่ำ', 0.5] };

  /** need = รุ่น WPA ต่ำสุดที่เครื่องลูกต้องรองรับ  login = ตรวจผู้ใช้รายคนด้วย 802.1X */
  const SECURITY = {
    open: { label: 'เปิด ไม่มีรหัส' },
    wpa2: { label: 'WPA2', secret: true },
    'wpa2-wpa3': { label: 'WPA2/WPA3', secret: true },
    wpa3: { label: 'WPA3', secret: true, need: 'wpa3' },
    'wpa2-enterprise': { label: 'WPA2 Enterprise (802.1X)', login: true },
    'wpa3-enterprise': { label: 'WPA3 Enterprise (802.1X)', login: true, need: 'wpa3' },
  };

  const words = (value, fallback) => (typeof value === 'string' ? value : fallback || '');
  const ipOf = (value) => (NL.parseIp(value) === null ? '' : NL.ipToStr(NL.parseIp(value)));
  const token = (value) => (NL.Mgmt.isToken(value) ? value : '');
  const owns = (table, key) => Object.hasOwn(table, key);

  /** Router รุ่นที่มี Wi-Fi: พอร์ตวิทยุของเครื่อง หรือ -1 */
  const radioPort = (dev) => dev.ports.findIndex((p) => p.radio);
  const isAirRouter = (dev) => dev.type === 'router' && radioPort(dev) >= 0;
  /** เครื่องที่ปล่อย Wi-Fi ได้ */
  const hasRadio = (dev) => dev.type === 'ap' || isAirRouter(dev);

  /** ความปลอดภัยที่ใช้จริง ค่าที่ขัดกัน (เช่น WPA2 แต่ไม่มีรหัส) ตัดสินจากรหัส */
  function securityOf(ap) {
    const chosen = owns(SECURITY, ap.security) ? ap.security : ap.password ? 'wpa2' : 'open';
    if (chosen === 'open' && ap.password) return 'wpa2';
    return SECURITY[chosen].secret && !ap.password ? 'open' : chosen;
  }

  /** ค่าคลื่นที่สะอาดแล้ว  6 GHz ใช้ได้เฉพาะ WPA3 */
  function radioSettings(src, security) {
    const x = src && typeof src === 'object' ? src : {};
    let band = owns(BANDS, x.band) ? String(x.band) : '2.4';
    if (band === '6' && SECURITY[security].need !== 'wpa3') band = '5';
    return {
      band,
      channel: BANDS[band].channels.includes(x.channel) ? x.channel : 0, // 0 = เลือกให้เอง
      power: owns(POWERS, x.power) ? x.power : 'high',
    };
  }
  /** กุญแจไม่มีความหมายถ้าไม่มี Server */
  const radiusSettings = (src) => (ipOf(src && src.ip) ? { ip: ipOf(src.ip), key: token(src.key) } : { ip: '', key: '' });

  /** ค่า Wi-Fi หนึ่งชุด ใช้ทั้งกับ AP, Router และตัวควบคุม */
  function airSettings(src, ssid) {
    const out = { ssid: words(src.ssid, ssid), password: words(src.password) };
    out.security = owns(SECURITY, src.security) ? src.security : out.password ? 'wpa2' : 'open';
    if (out.security === 'open' && out.password) out.security = 'wpa2';
    return { ...out, radio: radioSettings(src.radio, out.security), radius: radiusSettings(src.radius) };
  }

  function applySettings(dev, src) {
    if (dev.type === 'laptop') {
      const w = src.wifi || {};
      dev.wifi = { ssid: words(w.ssid), password: words(w.password), ...(words(w.user).trim() ? { user: w.user.trim().slice(0, 64) } : {}), ...(w.wpa === 'wpa2' ? { wpa: 'wpa2' } : {}) };
    }
    if (!hasRadio(dev)) return;
    const tidy = dev.type === 'router' ? { ...src, ssid: src.ssid === undefined ? undefined : words(src.ssid).replace(/\s+/g, ' ').trim(), password: words(src.password).replace(/\s/g, '') } : src;
    Object.assign(dev, airSettings(tidy, 'NetLab-WiFi'));
    if (!dev.air) dev.air = { channel: 0 };
    if (dev.type === 'ap') dev.wlc = ipOf(src.wlc);
    else {
      const pool = src.airDhcp || {};
      const right = NL.isRange(pool);
      dev.airDhcp = { on: Boolean(pool.on) && right, start: right ? pool.start : '', end: right ? pool.end : '', dns: right ? ipOf(pool.dns) : '' };
      dev.airLeases = {};
      for (const [mac, ip] of Object.entries(src.airLeases || {})) if (NL.parseIp(ip) !== null) dev.airLeases[mac] = ip;
      dev.offers = dev.offers || new Map();
    }
  }

  function exportSettings(dev) {
    if (dev.type === 'laptop') return { wifi: { ...dev.wifi } };
    if (!hasRadio(dev)) return {};
    return {
      ssid: dev.ssid, password: dev.password, security: dev.security, radio: { ...dev.radio }, radius: { ...dev.radius },
      ...(dev.type === 'ap' ? { wlc: dev.wlc } : { airDhcp: { ...dev.airDhcp }, airLeases: { ...dev.airLeases } }),
    };
  }

  /** ตัวควบคุม AP บน Server */
  const wlcSettings = (src) => ({ on: Boolean(src && src.on), ...airSettings(src || {}, 'Company-WiFi') });

  /** ค่าที่ตัวควบคุมส่งให้ AP ช่องสัญญาณให้ AP เลือกเองเพื่อไม่ให้ทับกัน */
  const profileOf = (wlc) => ({ ssid: wlc.ssid, password: wlc.password, security: wlc.security, radio: { ...wlc.radio, channel: 0 }, radius: { ...wlc.radius } });

  /* ------------------------------------------------------------------ */
  /* แก้ค่าทีละหัวข้อ (หน้าต่างและคำสั่งใช้ร่วมกัน)                              */
  /* ------------------------------------------------------------------ */
  const wrong = (text) => {
    throw new Error(text);
  };

  /** ปัญหาของค่าชุดนี้ก่อนบันทึก หรือ '' */
  function problem(x) {
    if (!x.ssid) return 'กรุณาใส่ชื่อ Wi-Fi (SSID)';
    if (x.ssid.length > 32) return 'ชื่อ Wi-Fi ยาวได้ไม่เกิน 32 ตัว';
    if (x.password && x.password.length < 8) return 'รหัสผ่าน Wi-Fi ต้องยาวอย่างน้อย 8 ตัว';
    if (SECURITY[x.security].secret && !x.password) return `${SECURITY[x.security].label} ต้องมีรหัสผ่าน หรือเลือกแบบเปิด`;
    if (x.radio && x.radio.band === '6' && SECURITY[x.security].need !== 'wpa3') return 'คลื่น 6 GHz บังคับใช้ WPA3 เปลี่ยนความปลอดภัยเป็น WPA3 ก่อน หรือใช้คลื่นอื่น';
    return '';
  }

  // หัวข้อของคำสั่ง set wifi  รับ (dev, ข้อความ) คืนค่าที่เปลี่ยน
  const EDIT = {
    ssid: (dev, value) => ({ ssid: value.length > 32 ? wrong('ชื่อ Wi-Fi ยาวได้ไม่เกิน 32 ตัว') : value || wrong('วิธีใช้: set wifi ssid <ชื่อ>') }),
    password: (dev, value) => {
      if (value === 'off') return { password: '', ...(SECURITY[dev.security].secret ? { security: 'open', ...(dev.radio.band === '6' ? { radio: { ...dev.radio, band: '5', channel: 0 } } : {}) } : {}) };
      if (/\s/.test(value) || value.length < 8 || value.length > 63) wrong('รหัสผ่าน Wi-Fi ต้องยาว 8 ถึง 63 ตัว และไม่มีช่องว่าง');
      return { password: value, ...(dev.security === 'open' ? { security: 'wpa2' } : {}) };
    },
    security: (dev, value) => {
      if (!owns(SECURITY, value)) wrong(`ความปลอดภัยต้องเป็น ${Object.keys(SECURITY).join(', ')}`);
      if (dev.radio.band === '6' && SECURITY[value].need !== 'wpa3') wrong('คลื่น 6 GHz บังคับใช้ WPA3 เปลี่ยนคลื่นก่อน');
      return { security: value, ...(value === 'open' ? { password: '' } : {}) };
    },
    band: (dev, value) => {
      if (!owns(BANDS, value)) wrong('คลื่นต้องเป็น 2.4, 5 หรือ 6');
      if (value === '6' && SECURITY[dev.security].need !== 'wpa3') wrong('คลื่น 6 GHz บังคับใช้ WPA3 เปลี่ยนความปลอดภัยเป็น wpa3 ก่อน');
      return { radio: { ...dev.radio, band: value, channel: value === dev.radio.band ? dev.radio.channel : 0 } };
    },
    channel: (dev, value) => {
      const { channels, label } = BANDS[dev.radio.band];
      if (value !== 'auto' && !channels.includes(Number(value))) wrong(`ช่องของ ${label} ต้องเป็น auto, ${channels.join(', ')}`);
      return { radio: { ...dev.radio, channel: value === 'auto' ? 0 : Number(value) } };
    },
    power: (dev, value) => (owns(POWERS, value) ? { radio: { ...dev.radio, power: value } } : wrong(`กำลังส่งต้องเป็น ${Object.keys(POWERS).join(', ')}`)),
    radius: (dev, value) => {
      if (value === 'off') return { radius: { ip: '', key: '' } };
      const [ip, key, extra] = value.split(/\s+/);
      if (!ipOf(ip) || (key && !token(key)) || extra !== undefined) wrong('วิธีใช้: set wifi radius <ip ของ RADIUS Server> <กุญแจ>');
      return { radius: { ip: ipOf(ip), key: key || dev.radius.key } };
    },
    dhcp: (dev, value) => {
      if (value === 'off') return { airDhcp: { on: false, start: '', end: '', dns: '' } };
      const [span, dns, extra] = value.split(/\s+/);
      const [start, end] = String(span).split('-');
      const pool = { on: true, start: ipOf(start), end: ipOf(end), dns: dns ? ipOf(dns) || wrong('DNS ต้องเป็น IP') : '' };
      if (!NL.isRange(pool) || extra !== undefined) wrong('วิธีใช้: set wifi dhcp <ip แรก>-<ip สุดท้าย> [ip ของ DNS]');
      return { airDhcp: pool };
    },
  };

  /** แก้หนึ่งหัวข้อ ผิดรูปแบบจะ throw Error ที่มีข้อความบอกผู้ใช้ */
  function edit(net, dev, key, value) {
    if (!hasRadio(dev)) wrong('เครื่องนี้ไม่มี Wi-Fi');
    if (!owns(EDIT, key)) wrong(`วิธีใช้: set wifi <${Object.keys(EDIT).join('|')}> <ค่า>`);
    net.updateDevice(dev.id, EDIT[key](dev, value.trim()));
  }

  /** ค่าที่ต่างจากปกติ [[หัวข้อ, ค่า]] เรียงให้ใช้ทีละข้อแล้วได้ค่าเดิม */
  function changed(dev) {
    if (!isAirRouter(dev)) return [];
    const { radio, radius, airDhcp } = dev;
    return [
      ['ssid', dev.ssid],
      ...(dev.password ? [['password', dev.password]] : []),
      ...(dev.security !== (dev.password ? 'wpa2' : 'open') ? [['security', dev.security]] : []),
      ...(radio.band !== '2.4' ? [['band', radio.band]] : []),
      ...(radio.channel ? [['channel', String(radio.channel)]] : []),
      ...(radio.power !== 'high' ? [['power', radio.power]] : []),
      ...(radius.ip ? [['radius', [radius.ip, radius.key].filter(Boolean).join(' ')]] : []),
      ...(airDhcp.on ? [['dhcp', [`${airDhcp.start}-${airDhcp.end}`, airDhcp.dns].filter(Boolean).join(' ')]] : []),
    ];
  }
  const setLines = (dev) => changed(dev).map(([key, value]) => `set wifi ${key} ${value}`);

  // รูปแบบใน running-config ใต้ interface wlan1
  const CLI = {
    ssid: (v) => `ssid ${v}`, password: (v) => `wpa-psk ${v}`, security: (v) => `encryption ${v}`, band: (v) => `band ${v}`, channel: (v) => `channel ${v}`, power: (v) => `power local ${v}`,
    radius: (v) => `radius-server host ${v.replace(' ', ' key ')}`, dhcp: (v) => `ip dhcp pool ${v.replace('-', ' ')}`,
  };
  const cliLines = (dev, port) => (port.radio ? changed(dev).map(([key, value]) => ' ' + CLI[key](value)) : []);

  /* ------------------------------------------------------------------ */
  /* คลื่น                                                                */
  /* ------------------------------------------------------------------ */
  /** ระยะสัญญาณของเครื่องนี้ ตามรุ่น คลื่น และกำลังส่ง */
  function wifiRange(ap) {
    const { band, power } = ap.radio || { band: '2.4', power: 'high' };
    return Math.round(((NL.modelOf(ap) || {}).range || RANGE) * BANDS[band].scale * POWERS[power][1]);
  }

  /** สองช่องนี้กวนกันอย่างไร: 'same' | 'near' | '' */
  function overlap(band, a, b) {
    if (a === b) return 'same';
    return band === '2.4' && Math.abs(a - b) < 5 ? 'near' : '';
  }

  const isOn = (ap) => hasRadio(ap) && !ap.dark && Boolean(ap.ssid) && !(ap.type === 'router' && ap.ports[radioPort(ap)].off);
  const channelText = (ap) => `${BANDS[ap.radio.band].label} ช่อง ${ap.air.channel || '-'}${ap.radio.channel ? '' : ' (อัตโนมัติ)'}`;

  Object.assign(NL.Network.prototype, {
    apsInRange(dev) {
      return [...this.devices.values()]
        .filter((d) => hasRadio(d) && !d.dark && !(d.type === 'router' && d.ports[radioPort(d)].off))
        .map((ap) => ({ ap, distance: Math.hypot(ap.x - dev.x, ap.y - dev.y) }))
        .filter((x) => x.distance <= wifiRange(x.ap))
        .sort((a, b) => a.distance - b.distance);
    },

    /** เครื่องอื่นที่ใช้คลื่นเดียวกันและวงสัญญาณทับกัน [{ap, kind}] */
    airNear(ap) {
      return [...this.devices.values()]
        .filter((x) => x !== ap && isOn(x) && x.radio.band === ap.radio.band && Math.hypot(x.x - ap.x, x.y - ap.y) < wifiRange(ap) + wifiRange(x))
        .map((x) => ({ ap: x, kind: overlap(ap.radio.band, ap.air.channel, x.air.channel) }));
    },

    /** ตัวที่เลือกช่องเองได้ เลือกช่องที่ทับกับเพื่อนน้อยที่สุด ตัวที่ผู้ใช้กำหนดช่องไว้มาก่อน */
    planChannels() {
      const all = [...this.devices.values()].filter(hasRadio);
      for (const ap of all) ap.air.channel = ap.radio.channel;
      for (const ap of all) {
        if (ap.radio.channel) continue;
        const { band } = ap.radio;
        const near = this.airNear(ap).filter((x) => x.ap.air.channel);
        const cost = (channel) => near.reduce((sum, x) => sum + ({ same: 1, near: 2 }[overlap(band, channel, x.ap.air.channel)] || 0), 0);
        const options = BANDS[band].auto || BANDS[band].channels;
        ap.air.channel = options.reduce((best, x) => (cost(x) < cost(best) ? x : best));
      }
    },

    /**
     * สัญญาณรบกวนที่เครื่องลูกได้รับเมื่อเกาะ ap  คืน {loss, from: [{ap, kind}]}
     * นับเฉพาะคู่ที่มีอย่างน้อยหนึ่งฝั่งกำหนดช่องเอง  AP ที่เลือกช่องเองทั้งคู่ถือว่าแบ่งเวลากันได้
     */
    airNoise(dev, ap) {
      const from = this.apsInRange(dev)
        .filter((x) => x.ap !== ap && isOn(x.ap) && x.ap.radio.band === ap.radio.band && (x.ap.radio.channel || ap.radio.channel))
        .map((x) => ({ ap: x.ap, kind: overlap(ap.radio.band, ap.air.channel, x.ap.air.channel) }))
        .filter((x) => x.kind);
      return { loss: Math.min(LOSS_MAX, from.reduce((sum, x) => sum + LOSS[x.kind], 0)), from };
    },

    /** ความแรงของสัญญาณเป็นเปอร์เซ็นต์ */
    airSignal(dev, ap) {
      return Math.max(1, Math.round(100 - (70 * Math.hypot(ap.x - dev.x, ap.y - dev.y)) / wifiRange(ap)));
    },

    /** สาย Wi-Fi ที่เกาะเครื่องนี้อยู่ รวมเครื่องที่ยังยืนยันตัวตนไม่ผ่าน */
    airLinks(ap) {
      return [...this.links.values()].filter((l) => l.wireless && l.b.dev === ap.id);
    },

    /** ปลายทางทั้งหมดของพอร์ต  พอร์ต Wi-Fi ของ Router มีได้หลายเครื่อง */
    peersAt(devId, portIdx) {
      const dev = this.devices.get(devId);
      if (dev && dev.ports[portIdx] && dev.ports[portIdx].radio) {
        return this.airLinks(dev).filter((l) => !l.hold).map((link) => ({ dev: this.devices.get(link.a.dev), port: 0, link })).filter((x) => x.dev);
      }
      const peer = this.peer(devId, portIdx);
      return peer ? [peer] : [];
    },

    /** เหตุผลที่เครื่องนี้เข้า Wi-Fi ของ ap ไม่ได้ทั้งที่ชื่อตรงกัน หรือ '' */
    airIssue(dev, ap) {
      const mode = SECURITY[securityOf(ap)];
      if (mode.need === 'wpa3' && dev.wifi.wpa === 'wpa2') return `${ap.name} ใช้ ${mode.label} แต่เครื่องนี้รองรับถึงแค่ WPA2`;
      if (mode.login) return dev.wifi.user && dev.wifi.password ? '' : `“${ap.ssid}” ใช้ 802.1X ต้องใส่ชื่อผู้ใช้และรหัสของแต่ละคน`;
      return (mode.secret ? ap.password : '') === dev.wifi.password ? '' : 'รหัสผ่าน Wi-Fi ไม่ถูกต้อง';
    },

    /** จับคู่เครื่องลูกกับเครื่องปล่อยสัญญาณที่ใกล้ที่สุดซึ่งชื่อและรหัสตรงกัน */
    updateWireless() {
      let changedAny = false;
      for (const link of [...this.links.values()]) {
        if (link.wireless && !(this.devices.has(link.a.dev) && this.devices.has(link.b.dev))) this.removeLink(link.id, true);
      }
      this.planChannels();
      const room = (ap) => (ap.type === 'router' ? this.airLinks(ap).length < ROUTER_CLIENTS : ap.ports.some((p) => p.wireless && !p.link));
      for (const dev of this.devices.values()) {
        if (dev.type !== 'laptop') continue;
        const id = 'wifi_' + dev.id;
        const current = this.links.get(id);
        const match = this.apsInRange(dev)
          .map((x) => x.ap)
          .filter((ap) => ap.ssid && ap.ssid === dev.wifi.ssid && !this.airIssue(dev, ap));
        const target = match.find((ap) => (current && current.b.dev === ap.id) || room(ap));
        // ค่าที่ใช้ยืนยันตัวตนเปลี่ยน = ต้องเข้าใหม่
        const login = target && SECURITY[securityOf(target)].login;
        const key = login ? JSON.stringify([target.id, target.ssid, target.security, dev.wifi.user, dev.wifi.password]) : '';
        if (current && target && current.b.dev === target.id && current.key === key) {
          current.loss = this.airNoise(dev, target).loss;
          continue;
        }
        if (current) {
          this.removeLink(id, true);
          changedAny = true;
        }
        if (!target) continue;
        changedAny = true;
        const port = target.type === 'router' ? radioPort(target) : target.ports.findIndex((p) => p.wireless && !p.link);
        dev.ports[0].link = id;
        if (target.type === 'ap') target.ports[port].link = id;
        this.links.set(id, {
          id, wireless: true, key, a: { dev: dev.id, port: 0 }, b: { dev: target.id, port }, loss: this.airNoise(dev, target).loss,
          ...(login ? { hold: true, auth: { state: 'wait', why: '', seq: -1 } } : {}),
        });
      }
      // เครื่องย้ายจุดเชื่อมต่อแล้ว ให้ Switch และ Access Point เรียนรู้ MAC ใหม่
      if (changedAny) for (const dev of this.devices.values()) dev.macTable.clear();
    },

    /** คำอธิบายสถานะ Wi-Fi ของเครื่องลูก */
    wifiStatus(dev) {
      const link = this.links.get(dev.ports[0].link);
      const ap = link && this.devices.get(link.b.dev);
      if (link && link.hold) {
        if (link.auth.state === 'fail') return { ok: false, text: `${ap.name} ไม่ให้เข้า: ${link.auth.why}` };
        return { ok: false, wait: true, text: `กำลังยืนยันตัวตนกับ ${ap.name} (802.1X)` };
      }
      if (link) return { ok: true, text: `เชื่อมต่อกับ ${ap.name} แล้ว` };
      if (!dev.wifi.ssid) return { ok: false, text: 'ยังไม่ได้เลือกเครือข่าย Wi-Fi' };
      const near = this.apsInRange(dev).filter((x) => x.ap.ssid === dev.wifi.ssid);
      if (!near.length) return { ok: false, text: `ไม่พบสัญญาณ “${dev.wifi.ssid}” ในระยะ` };
      const issues = near.map((x) => this.airIssue(dev, x.ap));
      if (issues.every(Boolean)) return { ok: false, text: issues[0] };
      return { ok: false, text: 'Access Point มีเครื่องเชื่อมต่อเต็มแล้ว' };
    },

    /** เครื่องที่เกาะ ap อยู่ พร้อมสถานะ [{dev, link, signal, ok, text, noise}] */
    airClients(ap) {
      return this.airLinks(ap).map((link) => {
        const dev = this.devices.get(link.a.dev);
        return { dev, link, signal: this.airSignal(dev, ap), ok: !link.hold, text: this.wifiStatus(dev).text, noise: this.airNoise(dev, ap) };
      });
    },

    /** สถานะกับตัวควบคุมของ AP {ok, text} หรือ null ถ้าตั้งเอง */
    joinStatus(ap) {
      if (ap.type !== 'ap' || !ap.wlc) return null;
      const join = ap.join || {};
      if (join.state === 'ok') return { ok: true, text: `รับค่าจากตัวควบคุม ${ap.wlc} แล้ว` };
      if (join.state === 'fail') return { ok: false, text: `ติดต่อตัวควบคุม ${ap.wlc} ไม่ได้: ${join.why}` };
      return { ok: false, wait: true, text: `กำลังติดต่อตัวควบคุม ${ap.wlc}` };
    },
  });

  /* ------------------------------------------------------------------ */
  /* ตัวจำลอง                                                            */
  /* ------------------------------------------------------------------ */
  // การเปลี่ยนแปลงที่ไม่ทำให้ผลของ RADIUS หรือตัวควบคุมต่างไปจากเดิม จึงไม่ต้องลองข้อที่ล้มเหลวซ้ำ
  const MINOR = ['device-move', 'lease', 'port-state'];

  Object.assign(NL.Simulator.prototype, {
    /** ส่งออกทาง Wi-Fi ของ Router: ถึงเครื่องเดียว หรือทุกเครื่องเมื่อเป็น Broadcast */
    radioOut(dev, portIdx, frame, delay) {
      if (!this.net.isUp(dev.ports[portIdx])) return false;
      const all = frame.dst === NL.BROADCAST || NL.isMulticast(frame.dst);
      let count = 0;
      for (const link of this.net.airLinks(dev)) {
        const client = this.net.devices.get(link.a.dev);
        const { mac } = client.ports[0];
        if ((link.hold && frame.kind !== 'EAPOL') || mac === frame.src || (!all && mac !== frame.dst)) continue;
        if (this.launch(dev, portIdx, { dev: client, port: 0, link }, frame, delay)) count++;
      }
      return count > 0;
    },

    /** Router รับเฟรมทาง Wi-Fi: เครื่องใน Wi-Fi เดียวกันคุยกันเองได้ ที่เหลือทำงานเหมือนพอร์ตอื่น */
    radioReceive(dev, inPort, frame) {
      const forOthers = this.net.airLinks(dev).some((l) => !l.hold && this.net.devices.get(l.a.dev).ports[0].mac === frame.dst);
      if (forOthers) {
        this.radioOut(dev, inPort, frame);
        return { action: 'forward', note: 'ปลายทางอยู่ใน Wi-Fi เดียวกัน จึงส่งต่อให้โดยไม่ผ่านตาราง Routing' };
      }
      if (frame.dst === NL.BROADCAST || NL.isMulticast(frame.dst)) this.radioOut(dev, inPort, frame);
      return this.routerReceive(dev, inPort, frame);
    },

    /** เฟรมที่ Access Point ส่งเอง (ไม่ใช่ส่งต่อ) ออกทางที่รู้จัก หรือทุกทาง */
    apSend(dev, frame, delay) {
      const known = frame.dst === NL.BROADCAST ? null : dev.macTable.get(frame.dst);
      if (known && this.transmit(dev, known.port, frame, delay, true)) return true;
      let count = 0;
      dev.ports.forEach((p, index) => {
        if (p.link && this.transmit(dev, index, frame, delay, true)) count++;
      });
      return count > 0;
    },

    /** Access Point ที่ตั้ง IP ไว้ตอบ ARP และ Ping ได้ คืนผล หรือ null ถ้าเฟรมนี้ไม่ใช่ของเครื่องเอง */
    apOwn(dev, inPort, frame) {
      const { mac } = dev.ports[0];
      if (frame.dst === mac) return frame.kind === 'ARP' || frame.kind === 'ICMP' || frame.mg ? this.hostReceive(dev, 0, frame) : { action: 'drop', note: 'Access Point ไม่ได้เปิดบริการนี้' };
      if (dev.ip && frame.kind === 'ARP' && frame.dst === NL.BROADCAST && frame.arp.targetIp === dev.ip) return this.hostReceive(dev, 0, frame);
      return null;
    },

    /** Router ที่มี Wi-Fi แจก IP ให้เครื่องที่ต่อ Wi-Fi เอง */
    airDhcpServe(dev, iface, frame) {
      const { start, end, dns } = dev.airDhcp;
      const server = {
        id: dev.id, ip: iface.ip, ports: [{ mac: iface.mac }], offers: dev.offers,
        services: { dhcp: { pools: NL.sameSubnet(start, iface.ip, iface.mask) ? [{ start, end, mask: iface.mask, gateway: iface.ip, dns }] : [], leases: dev.airLeases, excluded: [], reserved: [] } },
        answer: (packet) => this.transmit(dev, iface.port, packet),
      };
      return this.dhcpServe(server, frame);
    },

    /* ---------- 802.1X ---------- */
    /** ผู้ส่งคือเครื่องลูกหรือเครื่องปล่อยสัญญาณ  พอร์ตยังไม่เปิดให้ข้อมูลอื่นผ่านจนกว่าจะยืนยันตัวตนสำเร็จ */
    eapSend(from, link, eap) {
      const [client, ap] = [this.net.devices.get(link.a.dev), this.net.devices.get(link.b.dev)];
      const [mine, other] = from === client ? [client.ports[0].mac, ap.ports[link.b.port].mac] : [ap.ports[link.b.port].mac, client.ports[0].mac];
      return this.transmit(from, from === client ? 0 : link.b.port, { kind: 'EAPOL', src: mine, dst: other, hops: 0, eap });
    },

    eapReceive(dev, inPort, frame) {
      const { op, id, user, sealed, why } = frame.eap;
      if (dev.type === 'laptop') {
        if (frame.dst !== dev.ports[0].mac) return { action: 'drop', note: 'ผลของเครื่องอื่น' };
        this.resolveWaits(dev, frame);
        return { action: op === 'success' ? 'accept' : 'drop', note: op === 'success' ? 'ยืนยันตัวตนผ่าน เริ่มส่งข้อมูลได้' : `ยืนยันตัวตนไม่ผ่าน: ${why}` };
      }
      const link = this.net.airLinks(dev).find((l) => this.net.devices.get(l.a.dev).ports[0].mac === frame.src);
      if (op !== 'identity' || !link) return { action: 'drop', note: 'เครื่องนี้ไม่ได้ตรวจ 802.1X' };
      const reply = (ok, text) => this.net.links.get(link.id) === link && this.eapSend(dev, link, { id, op: ok ? 'success' : 'failure', why: text || '' });
      const { ip, key } = dev.radius;
      if (!ip) {
        reply(false, `${dev.name} ยังไม่ได้ตั้ง RADIUS Server`);
        return { action: 'accept', note: 'ยังไม่ได้ตั้ง RADIUS Server จึงไม่ให้ผ่าน' };
      }
      this.askUdp(dev, ip, 'RADIUS', { port: NL.Mgmt.PORT.radius, user, pass: sealed.pass, key }).then((asked) => {
        if (asked.cancelled || !this.net.devices.has(dev.id)) return;
        if (asked.reply) reply(asked.reply.ok, 'ไม่มีผู้ใช้นี้ใน RADIUS Server หรือรหัสผิด');
        else reply(false, `${dev.name} ถาม RADIUS Server ไม่ได้ (${asked.error})`);
      });
      return { action: 'accept', note: `ได้ชื่อผู้ใช้ ${user} แล้วส่งไปถาม RADIUS Server ${ip} ว่าให้เข้าได้หรือไม่` };
    },

    async authenticateAir(link, seq) {
      const dev = this.net.devices.get(link.a.dev);
      const gen = this.generation;
      const alive = () => this.net.links.get(link.id) === link;
      Object.assign(link.auth, { state: 'busy', seq });
      const id = 'eap' + Math.random().toString(36).slice(2, 10);
      const waiting = this.waitFor(dev, (f) => f.kind === 'EAPOL' && f.eap.id === id && f.eap.op !== 'identity', EAP_TICKS);
      this.eapSend(dev, link, { id, op: 'identity', user: dev.wifi.user, sealed: { pass: dev.wifi.password } });
      const got = await waiting;
      if (!alive()) return;
      if (gen !== this.generation) { // กดรีเซ็ตระหว่างรอ ให้เริ่มใหม่
        link.auth.state = 'wait';
        this.autoWifi({ what: 'lease' });
        return;
      }
      const ok = Boolean(got && got.eap.op === 'success');
      Object.assign(link.auth, { state: ok ? 'ok' : 'fail', why: ok ? '' : got ? got.eap.why : 'ไม่ได้คำตอบ' });
      link.hold = !ok;
      this.net.emit('change', { what: 'lease', id: dev.id });
    },

    /* ---------- ตัวควบคุม AP ---------- */
    async joinController(ap, key, seq) {
      const gen = this.generation;
      ap.join = { key, seq, state: 'busy', why: '' };
      const mine = ap.join;
      const asked = await this.askUdp(ap, ap.wlc, 'CAPWAP', { port: CAPWAP_PORT, name: ap.name, model: NL.kindLabel(ap) });
      if (ap.join !== mine) return;
      if (this.net.devices.get(ap.id) !== ap) return;
      if (gen !== this.generation || asked.cancelled) { // กดรีเซ็ตระหว่างรอ ให้เริ่มใหม่
        ap.join = null;
        this.autoWifi({ what: 'lease' });
        return;
      }
      Object.assign(mine, asked.reply ? { state: 'ok' } : { state: 'fail', why: asked.error });
      if (asked.reply) Object.assign(ap, airSettings(asked.reply.profile, ''));
      this.net.emit('change', { what: 'lease', id: ap.id }); // ตัวควบคุมเป็นผู้แก้ จึงไม่เข้าประวัติย้อนกลับ
    },

    /**
     * เริ่มงานที่ต้องส่งข้อมูลจริง: AP ขอค่าจากตัวควบคุม และเครื่องลูกยืนยันตัวตนด้วย 802.1X
     * data = สิ่งที่เพิ่งเปลี่ยน  only = 'login' เมื่อไม่ต้องให้ AP ขอค่า (คนอื่นในห้องเป็นผู้แก้)
     */
    autoWifi(data, only) {
      this.airSeq = this.airSeq || 0;
      if (!(data && MINOR.includes(data.what))) this.airSeq++;
      const seq = this.airSeq;
      this.airJobs = this.airJobs || new Set();
      const start = (job) => {
        this.airJobs.add(job);
        job.finally(() => this.airJobs.delete(job));
      };
      for (const ap of only === 'login' ? [] : [...this.net.devices.values()]) {
        if (ap.type !== 'ap') continue;
        if (!ap.wlc || ap.dark) {
          ap.join = null;
          continue;
        }
        const wlc = [...this.net.devices.values()].find((d) => d.services && d.ip === ap.wlc);
        const key = JSON.stringify([ap.wlc, ap.ip, ap.mask, ap.gateway, wlc ? wlc.services.wlc : null]);
        const join = ap.join;
        if (join && join.state === 'busy' && join.key === key) continue;
        if (!join || join.key !== key || (join.state === 'fail' && join.seq !== seq)) start(this.joinController(ap, key, seq));
      }
      for (const link of [...this.net.links.values()]) {
        if (!link.hold || link.auth.state === 'busy') continue;
        if (link.auth.state === 'wait' || link.auth.seq !== seq) start(this.authenticateAir(link, seq));
      }
    },

    /** รอจน Wi-Fi ทุกเครื่องได้ข้อสรุป (ใช้กับสำเนาที่ใช้ตรวจคำตอบและชุดทดสอบ) */
    async wifiReady() {
      this.autoWifi();
      for (let i = 0; i < 10 && this.airJobs.size; i++) {
        await Promise.all([...this.airJobs]);
        await this.flush();
        this.autoWifi({ what: 'lease' });
      }
    },
  });

  /** ข้อความสั้นและรายละเอียดของเฟรม 802.1X */
  const describe = (f) => ({ identity: `802.1X ขอเข้า Wi-Fi ในชื่อ ${f.eap.user}`, success: '802.1X ผ่าน', failure: '802.1X ไม่ผ่าน' }[f.eap.op]);
  const details = (f) => [
    ['802.1X', { identity: 'EAP Identity (ขอเข้า)', success: 'EAP Success (ผ่าน)', failure: 'EAP Failure (ไม่ผ่าน)' }[f.eap.op]],
    ...(f.eap.user ? [['ชื่อผู้ใช้', f.eap.user], ['รหัสผ่าน', 'อยู่ในอุโมงค์เข้ารหัส คนดักฟังอ่านไม่ได้']] : []),
    ...(f.eap.why ? [['เหตุผล', f.eap.why]] : []),
  ];

  /** ค่าของ Wi-Fi สำหรับคำสั่ง show wifi */
  function showLines(net, dev) {
    const mode = securityOf(dev);
    const lines = [
      `SSID ${dev.ssid || '-'}  ${isOn(dev) ? 'on' : 'off'}`, `Security ${mode}`,
      `Radio ${dev.radio.band} GHz channel ${dev.air.channel}${dev.radio.channel ? '' : ' (auto)'} power ${dev.radio.power}`,
      ...(SECURITY[mode].login ? [`RADIUS ${dev.radius.ip || '-'}`] : []),
      ...(dev.airDhcp ? [`DHCP ${dev.airDhcp.on ? `${dev.airDhcp.start}-${dev.airDhcp.end}` : 'off'}`] : []),
    ];
    const clients = net.airClients(dev);
    lines.push(`Clients ${clients.length}`);
    for (const x of clients) lines.push(`  ${x.dev.ports[0].mac}  ${(x.dev.ip || '-').padEnd(16)}${String(x.signal + '%').padEnd(6)}${x.ok ? 'ok' : 'blocked'}  ${x.dev.name}`);
    for (const x of net.airNear(dev)) if (x.kind) lines.push(`Overlap ${x.ap.name} channel ${x.ap.air.channel} (${x.kind === 'same' ? 'same channel' : 'adjacent channel'})`);
    return lines;
  }

  Object.assign(NL, { wifiRange, WIFI_RANGE: RANGE });
  NL.Wifi = {
    BANDS, POWERS, SECURITY, EDIT, LOSS, CAPWAP_PORT, hasRadio, isAirRouter, isOn, radioPort, securityOf, channelText, overlap, applySettings, exportSettings, wlcSettings, problem, edit, changed, setLines, cliLines, showLines, describe, details, profileOf,
  };
})();
