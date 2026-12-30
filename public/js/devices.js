/*
 * NetLab - รายชื่ออุปกรณ์สำเร็จรูป (NL.MODELS) และกลุ่มในเมนูอุปกรณ์ (NL.MODEL_GROUPS)
 *
 * แต่ละรุ่นทำงานด้วยเครื่องจำลองชนิดหลัก (type) ที่มีอยู่แล้วใน engine.js ต่างกันที่จำนวนพอร์ต ระยะสัญญาณ ค่าเริ่มต้น และไอคอน
 * ในแล็บเก็บเป็น dev.model  อุปกรณ์ที่ไม่มี model คือชนิดหลักเดิม แล็บเก่าจึงเปิดได้เหมือนเดิม
 *
 * label = ชื่อในเมนู, prefix = ชื่อบนผัง (ตามด้วยเลข), tone = สีของไอคอน (คลาส tone-* ใน style.css), icon = เส้นของไอคอน
 * watts = กำลังไฟเมื่อรับไฟจากสาย LAN (PoE) ไม่มี = รับไฟแบบนี้ไม่ได้
 * radio = ลำดับพอร์ตที่เป็นคลื่น Wi-Fi ของ Router (นับจาก 0)
 * ports = จำนวนพอร์ต (ไม่เกิน 16 ตามที่เซิร์ฟเวอร์รับ), range = ระยะ Wi-Fi, data = ค่าเริ่มต้นตอนวาง, words = คำค้นเพิ่ม
 * ไฟล์นี้ไม่ยุ่งกับ DOM และหน้าผู้สอนโหลดด้วย
 */
(() => {
  'use strict';

  const NL = window.NL;
  const HOME = 'NetLab-WiFi'; // ตรงกับ SSID เริ่มต้นของ Access Point จึงต่อได้เองเมื่ออยู่ในระยะ
  const IOT = 'NetLab-IoT';
  const wifi = (ssid, old) => ({ dhcp: true, wifi: { ssid, password: '', ...(old ? { wpa: 'wpa2' } : {}) } }); // old = ยังไม่รองรับ WPA3
  const web = (title, extra) => ({ services: { web: { on: true, port: 80, title, ...extra } } });

  const MODELS = {
    /* ---------- เครือข่าย ---------- */
    switch16: {
      type: 'switch', group: 'network', tone: 'switch', label: 'Switch 16 พอร์ต', prefix: 'BigSwitch', ports: 16,
      about: 'Switch ที่ต่อได้ 16 เครื่อง ตั้ง VLAN และ EtherChannel ได้เหมือน Switch ปกติ', words: 'switch 16 port ใหญ่',
      icon: 'M-13-9h26v18h-26zM-8-3h.1M-2.700-3h.1M2.700-3h.1M8-3h.1M-8 3h.1M-2.700 3h.1M2.700 3h.1M8 3h.1',
    },
    l3switch: {
      type: 'switch', group: 'network', tone: 'switch', label: 'Switch Layer 3', prefix: 'L3Switch', data: { layer3: true },
      about: 'Switch ที่ส่งข้อมูลข้าม VLAN ได้เอง เปิด Layer 3 มาให้แล้ว', words: 'multilayer core routing vlan',
      icon: 'M-12-7h23M6-12l5 5-5 5M12 7h-23M-6 2l-5 5 5 5M0-2.500v5',
    },
    bridge: {
      type: 'switch', group: 'network', tone: 'switch', label: 'Bridge', prefix: 'Bridge', ports: 2,
      about: 'เชื่อมเครือข่ายสองฝั่งและจำ MAC ของแต่ละฝั่ง มี 2 พอร์ต', words: 'สะพาน',
      icon: 'M-13 9V-1c5 0 7-6 13-6s8 6 13 6V9M-13 4h26M-5-5v9M5-5v9',
    },
    converter: {
      type: 'hub', group: 'network', tone: 'hub', label: 'Media Converter', prefix: 'Converter', ports: 2,
      about: 'ต่อสายสองเส้นเข้าหากันเพื่อให้ไปได้ไกลขึ้น ส่งทุกอย่างผ่านโดยไม่ดู MAC มี 2 พอร์ต', words: 'repeater ทวนสัญญาณ fiber แปลงสาย',
      icon: 'M-14-6h9v12h-9zM5-6h9v12h-9zM-5 0h10',
    },
    firewall: {
      type: 'router', group: 'network', tone: 'hub', label: 'Firewall', prefix: 'Firewall',
      about: 'Router ที่แบ่ง Zone มาให้แล้ว: lan1 = INSIDE, lan2 = OUTSIDE, lan3 = DMZ ภายในออกไปได้ทุกที่ ข้างนอกเข้ามาไม่ได้', words: 'ไฟร์วอลล์ ความปลอดภัย zone security',
      data: {
        zones: ['INSIDE', 'OUTSIDE', 'DMZ'],
        zoneRules: [{ from: 'INSIDE', to: 'OUTSIDE', proto: 'any' }, { from: 'INSIDE', to: 'DMZ', proto: 'any' }],
        ports: [{ zone: 'INSIDE' }, { zone: 'OUTSIDE' }, { zone: 'DMZ' }],
      },
      icon: 'M-13-10h26v20h-26zM-13-3.300h26M-13 3.300h26M0-10v6.700M-6-3.300v6.600M6-3.300v6.600M0 3.300v6.700',
    },
    isp: {
      type: 'router', group: 'network', tone: 'pc', label: 'อินเทอร์เน็ต (ISP)', prefix: 'Internet', ports: 8,
      about: 'Router ของผู้ให้บริการ มี 8 พอร์ต ใช้แทนอินเทอร์เน็ตที่หลายสาขามาต่อ', words: 'cloud คลาวด์ internet wan',
      icon: 'M-8 9a6 6 0 0 1-1-12 9 9 0 0 1 17-1 6.500 6.500 0 0 1 1 13z',
    },
    branch: {
      type: 'router', group: 'network', tone: 'router', label: 'Router สาขา', prefix: 'BranchRouter', ports: 2,
      about: 'Router ขนาดเล็ก 2 พอร์ต ต่อวงภายในกับวงภายนอก', words: 'branch small router เล็ก',
      icon: 'M-13-10v20M13-10v20M-9 0h18M-5-4l-4 4 4 4M5-4l4 4-4 4',
    },
    wifirouter: {
      type: 'router', group: 'network', tone: 'router', label: 'Router Wi-Fi', prefix: 'WiFiRouter', ports: 5, radio: 4,
      about: 'Router ในบ้านที่มี Wi-Fi ในตัว แจก IP ทาง Wi-Fi มาให้แล้ว มีพอร์ตสาย 4 พอร์ต และ wlan1 รับได้ 8 เครื่อง', words: 'wireless home router wifi ไวไฟ บ้าน',
      data: { ports: [{}, {}, {}, {}, { ip: '192.168.50.1', mask: '255.255.255.0' }], ssid: HOME, airDhcp: { on: true, start: '192.168.50.100', end: '192.168.50.150', dns: '' } },
      icon: 'M-13 3h26v9h-26zM-8 7.500h.1M-3 7.500h.1M3 7.500h5M-9 3v-8M9 3v-8M-5-6a7.500 7.500 0 0 1 10 0M-2.500-2.500a4 4 0 0 1 5 0',
    },
    outdoor: {
      type: 'ap', watts: 25, group: 'network', tone: 'ap', label: 'เสา Wi-Fi ภายนอก', prefix: 'OutdoorAP', range: 520,
      about: 'Access Point ที่ส่งสัญญาณไกลเป็นสองเท่าของรุ่นปกติ', words: 'outdoor access point antenna เสาอากาศ',
      icon: 'M-6 13l6-16 6 16M-3.500 7h7M-10-12a12 12 0 0 0 0 15M10-12a12 12 0 0 1 0 15M0-5h.1',
    },
    /* ---------- เครื่องผู้ใช้ ---------- */
    phone: {
      type: 'laptop', group: 'user', tone: 'laptop', label: 'สมาร์ทโฟน', prefix: 'Phone', data: wifi(HOME),
      about: 'ต่อ Wi-Fi และรับ IP อัตโนมัติ', words: 'smartphone mobile มือถือ โทรศัพท์',
      icon: 'M-7-13h14v26h-14zM-2 8.500h4',
    },
    tablet: {
      type: 'laptop', group: 'user', tone: 'laptop', label: 'แท็บเล็ต', prefix: 'Tablet', data: wifi(HOME),
      about: 'ต่อ Wi-Fi และรับ IP อัตโนมัติ', words: 'tablet pad',
      icon: 'M-14-10h28v20h-28zM9.500-2v4',
    },
    console: {
      type: 'laptop', group: 'user', tone: 'laptop', label: 'เครื่องเล่นเกม', prefix: 'GameConsole', data: wifi(HOME),
      about: 'ต่อ Wi-Fi และรับ IP อัตโนมัติ', words: 'game console เกม',
      icon: 'M-8-7h16a6 6 0 0 1 6 6v4a5 5 0 0 1-9 3H-5a5 5 0 0 1-9-3v-4a6 6 0 0 1 6-6zM-7-3v5M-9.500-.5h5M7-.5h.1',
    },
    projector: {
      type: 'laptop', group: 'user', tone: 'laptop', label: 'โปรเจกเตอร์', prefix: 'Projector', data: wifi(HOME),
      about: 'ต่อ Wi-Fi ของห้องประชุมและรับ IP อัตโนมัติ', words: 'projector ห้องประชุม',
      icon: 'M-13-7h26v13h-26zM-9 6v4M9 6v4M9-.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0zM-9-2.500h4',
    },
    tv: {
      type: 'pc', group: 'user', tone: 'pc', label: 'สมาร์ททีวี', prefix: 'TV', data: { dhcp: true },
      about: 'ต่อสาย LAN และรับ IP อัตโนมัติ', words: 'smart tv television โทรทัศน์',
      icon: 'M-14-10h28v17h-28zM-7 12h14',
    },
    ipphone: {
      type: 'pc', watts: 7, ports: 2, group: 'user', tone: 'pc', label: 'โทรศัพท์ IP', prefix: 'IPPhone', data: { dhcp: true },
      about: 'โทรศัพท์ตั้งโต๊ะที่ต่อสาย LAN และรับ IP อัตโนมัติ มีช่อง pc ให้คอมพิวเตอร์ต่อผ่าน ใช้ฝึก Voice VLAN และ PoE', words: 'ip phone voip voice',
      icon: 'M-13-11h26v7h-6v-2.500H-7V-4h-6zM-7 0H7l5 12h-24zM0 6h.1',
    },
    thin: {
      type: 'pc', group: 'user', tone: 'pc', label: 'Thin Client', prefix: 'ThinClient', data: { dhcp: true },
      about: 'เครื่องเล็กที่ทำงานผ่าน Server ต่อสาย LAN และรับ IP อัตโนมัติ', words: 'คอมพิวเตอร์ office สำนักงาน',
      icon: 'M-14-10H4V3h-18zM-9 8h8M9-10h5V8H9zM11.500-5h.1',
    },
    pos: {
      type: 'pc', group: 'user', tone: 'pc', label: 'เครื่องคิดเงิน', prefix: 'POS', data: { dhcp: true },
      about: 'จุดขายของร้าน ต่อสาย LAN และรับ IP อัตโนมัติ ใช้ฝึกแยกวงของการชำระเงิน', words: 'pos cashier ร้าน',
      icon: 'M-8-13H8v8H-8zM0-5v4M-12-1h24v13h-24zM-6 5.500h.1M0 5.500h.1M6 5.500h.1',
    },
    printer: {
      type: 'server', group: 'user', tone: 'pc', label: 'เครื่องพิมพ์', prefix: 'Printer', data: web('หน้าตั้งค่าเครื่องพิมพ์: พร้อมพิมพ์'),
      about: 'ตั้ง IP เอง และเปิดหน้าตั้งค่าผ่านเว็บได้', words: 'printer ปริ้นเตอร์',
      icon: 'M-7-5v-7H7v7M-7 7h-6V-5h26V7H7M-7 2H7v10H-7z',
    },
    /* ---------- Server ---------- */
    websrv: {
      type: 'server', group: 'server', tone: 'server', label: 'Web Server', prefix: 'WebServer', data: web('ยินดีต้อนรับ'),
      about: 'เปิดบริการเว็บ HTTP มาให้แล้ว เหลือแค่ตั้ง IP', words: 'http เว็บ',
      icon: 'M12 0a12 12 0 1 1-24 0 12 12 0 1 1 24 0zM-12 0h24M0-12c-7 7-7 17 0 24M0-12c7 7 7 17 0 24',
    },
    securesrv: {
      type: 'server', group: 'server', tone: 'server', label: 'Web Server (HTTPS)', prefix: 'SecureWeb', data: web('เว็บที่เข้ารหัส', { https: true, cert: 'www.lab' }),
      about: 'เปิด HTTPS มาให้แล้ว ใบรับรองเป็นชื่อ www.lab เหลือแค่ตั้ง IP และเพิ่มชื่อใน DNS', words: 'https tls ssl เว็บ ปลอดภัย',
      icon: 'M0-13l11 4v7c0 7-5 11-11 15-6-4-11-8-11-15v-7zM-5-.5l4 4 6-7',
    },
    dnssrv: {
      type: 'server', group: 'server', tone: 'server', label: 'DNS Server', prefix: 'DNSServer', data: { services: { dns: { on: true, records: [] } } },
      about: 'เปิดบริการ DNS มาให้แล้ว เหลือแค่ตั้ง IP และเพิ่มชื่อ', words: 'ชื่อ domain โดเมน',
      icon: 'M0-14v28M-11-11H7l4 4-4 4h-18zM11 1H-7l-4 4 4 4h18z',
    },
    dhcpsrv: {
      type: 'server', group: 'server', tone: 'server', label: 'DHCP Server', prefix: 'DHCPServer', data: { services: { dhcp: { on: true, pools: [] } } },
      about: 'เปิดบริการ DHCP มาให้แล้ว เหลือแค่ตั้ง IP และช่วงที่จะแจก', words: 'แจก ip อัตโนมัติ',
      icon: 'M-13-12H1v24h-14zM-9-6h6M-9 0h6M9-7V7M5 3l4 4 4-4',
    },
    wlc: {
      type: 'server', group: 'server', tone: 'ap', label: 'ตัวควบคุม AP', prefix: 'WLC', data: { services: { wlc: { on: true } } },
      about: 'ตั้งชื่อ Wi-Fi และความปลอดภัยที่เดียว แล้วส่งให้ Access Point ทุกตัว เหลือแค่ตั้ง IP', words: 'wireless lan controller wifi capwap',
      icon: 'M-14 2h28v10h-28zM-9 7h.1M-4 7h12M0 2v-5M-9-7a13 13 0 0 1 18 0M-4.500-3a6.500 6.500 0 0 1 9 0',
    },
    nas: {
      type: 'server', group: 'server', tone: 'server', label: 'NAS', prefix: 'NAS', data: web('ไฟล์ที่แชร์ในสำนักงาน'),
      about: 'ที่เก็บไฟล์ร่วมกัน เปิดดูผ่านเว็บได้ เหลือแค่ตั้ง IP', words: 'storage file เก็บไฟล์ ฮาร์ดดิสก์',
      icon: 'M-12-12h24v24h-24zM-12 0h24M-7-6h.1M-7 6h.1M-1-6h8M-1 6h8',
    },
    nvr: {
      type: 'server', group: 'server', tone: 'server', label: 'เครื่องบันทึกกล้อง', prefix: 'NVR', data: web('ภาพย้อนหลังจากกล้องทุกตัว'),
      about: 'ศูนย์รวมภาพจากกล้อง เปิดดูผ่านเว็บได้ เหลือแค่ตั้ง IP', words: 'nvr dvr cctv กล้องวงจรปิด',
      icon: 'M-14-1h28v12h-28zM-8 5h.1M-2 5h10M4-9a4 4 0 1 1-8 0 4 4 0 1 1 8 0z',
    },
    /* ---------- อุปกรณ์อัจฉริยะ ---------- */
    iotgw: {
      type: 'ap', watts: 10, group: 'smart', tone: 'smart', label: 'IoT Gateway', prefix: 'IoTGateway', data: { ssid: IOT },
      about: 'ปล่อย Wi-Fi ชื่อ NetLab-IoT ให้อุปกรณ์อัจฉริยะแยกจาก Wi-Fi ปกติ', words: 'hub access point wifi',
      icon: 'M-12 3h24v9h-24zM-7 7.500h.1M0 7.500h7M-9-6a13 13 0 0 1 18 0M-4-1.500a6 6 0 0 1 8 0',
    },
    camera: {
      type: 'server', watts: 13, group: 'smart', tone: 'smart', label: 'กล้องวงจรปิด', prefix: 'Camera', data: web('ภาพสดจากกล้อง'),
      about: 'กล้อง IP ต่อสาย LAN ตั้ง IP เองแล้วเปิดดูภาพผ่านเว็บได้', words: 'ip camera cctv',
      icon: 'M-13-9L8-5 6 4l-21-4zM-3 3v9h-9M8-1h5',
    },
    sensor: {
      type: 'laptop', group: 'smart', tone: 'smart', label: 'เซนเซอร์อุณหภูมิ', prefix: 'Sensor', data: wifi(IOT, true),
      about: 'ต่อ Wi-Fi ของ IoT Gateway และรับ IP อัตโนมัติ', words: 'sensor temperature เซ็นเซอร์',
      icon: 'M-6 2v-12a3 3 0 0 1 6 0V2a6 6 0 1 1-6 0zM-3-5V7M5-9h5M5-3h5',
    },
    bulb: {
      type: 'laptop', group: 'smart', tone: 'smart', label: 'หลอดไฟอัจฉริยะ', prefix: 'Light', data: wifi(IOT, true),
      about: 'ต่อ Wi-Fi ของ IoT Gateway และรับ IP อัตโนมัติ', words: 'smart light bulb ไฟ',
      icon: 'M-4 6c0-4-5-5-5-10a9 9 0 0 1 18 0C9 1 4 2 4 6zM-3 11h6',
    },
    lock: {
      type: 'laptop', group: 'smart', tone: 'smart', label: 'ล็อกประตูอัจฉริยะ', prefix: 'DoorLock', data: wifi(IOT, true),
      about: 'ต่อ Wi-Fi ของ IoT Gateway และรับ IP อัตโนมัติ', words: 'smart door lock กุญแจ',
      icon: 'M-9-2H9v14H-9zM-5-2v-5a5 5 0 0 1 10 0v5M0 4v3',
    },
    aircon: {
      type: 'laptop', group: 'smart', tone: 'smart', label: 'แอร์อัจฉริยะ', prefix: 'AirCon', data: wifi(IOT, true),
      about: 'ต่อ Wi-Fi ของ IoT Gateway และรับ IP อัตโนมัติ', words: 'air conditioner เครื่องปรับอากาศ',
      icon: 'M-14-10h28V1h-28zM-9-4H9M-7 6v5M0 6v6M7 6v5',
    },
    scanner: {
      type: 'pc', watts: 6, group: 'smart', tone: 'smart', label: 'เครื่องสแกนเข้างาน', prefix: 'Scanner', data: { dhcp: true },
      about: 'เครื่องลงเวลาหน้าประตู ต่อสาย LAN และรับ IP อัตโนมัติ', words: 'access control finger ลายนิ้วมือ บัตร',
      icon: 'M-9-13H9v26H-9zM-4-8h8v8h-8zM-4 6h8',
    },
  };

  /** กลุ่มในเมนู: [รหัส, ชื่อ, ชนิดหลักที่แสดงก่อน] */
  const MODEL_GROUPS = [
    ['network', 'เครือข่าย', ['hub', 'switch', 'router', 'ap']],
    ['user', 'เครื่องผู้ใช้', ['pc', 'laptop']],
    ['server', 'Server', ['server']],
    ['smart', 'อุปกรณ์อัจฉริยะ', []],
    ['other', 'อื่น ๆ', ['note']],
  ];

  /** คำค้นของชนิดหลัก */
  const TYPE_WORDS = { pc: 'คอมพิวเตอร์ computer desktop', laptop: 'โน้ตบุ๊ก notebook wifi', server: 'เซิร์ฟเวอร์ dhcp dns web', hub: 'ฮับ', switch: 'สวิตช์ vlan', router: 'เราเตอร์ gateway', ap: 'access point wifi ไวไฟ', note: 'ข้อความ note' };

  /** รุ่นที่ใช้ได้กับชนิดนี้ ไม่รู้จัก = undefined (ทำงานเป็นชนิดหลัก) */
  function modelOf(dev) {
    const known = dev && typeof dev.model === 'string' && Object.hasOwn(MODELS, dev.model) ? MODELS[dev.model] : undefined;
    return known && known.type === dev.type ? known : undefined;
  }

  /** ค่าเริ่มต้นของรุ่น พร้อมส่งให้ net.addDevice */
  const modelData = (key) => ({ ...JSON.parse(JSON.stringify(MODELS[key].data || {})), model: key });

  /** ชื่อชนิดที่แสดงให้ผู้ใช้เห็น */
  const kindLabel = (dev) => (modelOf(dev) || NL.DEVICE_TYPES[dev.type]).label;

  Object.assign(NL, { MODELS, MODEL_GROUPS, TYPE_WORDS, modelOf, modelData, kindLabel });
})();
