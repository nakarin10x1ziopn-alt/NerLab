/*
 * NetLab UI
 * วาดแคนวาส จัดการเมาส์/คีย์บอร์ด หน้าต่างตั้งค่า Command Prompt แผงเหตุการณ์ และการบันทึกข้อมูล
 * ใช้ Network และ Simulator จาก engine.js
 */
'use strict';

(function () {
  const NL = window.NL;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const AUTOSAVE_KEY = 'netlab.autosave.v1';
  const LESSON_KEY = 'netlab.lessons.v1';
  const ROOM_KEY = 'netlab.room.v1';
  const CLIP_KEY = 'netlab.clipboard.v1';
  const FAULT_KEY = 'netlab.faults.v1';
  const PASTE_LIMIT = 200;
  const MIN_ZOOM = 0.3;
  const MAX_ZOOM = 2.5;

  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const viewport = $('viewport');
  const layerRange = $('layer-range');
  const layerLinks = $('layer-links');
  const layerDevices = $('layer-devices');
  const layerPackets = $('layer-packets');
  const layerNotes = $('layer-notes');
  const layerPath = $('layer-path');
  const layerMarks = $('layer-marks');
  const ghost = $('ghost-link');
  const selectBox = $('select-box');

  const net = new NL.Network();
  const sim = new NL.Simulator(net);
  /** สิ่งที่แสดงบนผัง ห้องและตู้ของแปลนอาคาร (dev.site) ไม่อยู่บนผัง */
  const onMap = () => [...net.devices.values()].filter((d) => !d.site);

  const HINTS = {
    select: 'ลากเพื่อย้าย ดับเบิลคลิกเพื่อตั้งค่า ลากพื้นที่ว่างเพื่อเลื่อนจอ',
    multi: 'ลากกรอบคลุม หรือคลิกทีละชิ้นเพื่อเลือกหลายชิ้น แล้วลากไปพร้อมกัน',
    cable: 'คลิกอุปกรณ์ต้นทาง แล้วคลิกอุปกรณ์ปลายทาง (Esc เพื่อยกเลิก)',
    ping: 'คลิก PC ต้นทาง แล้วคลิกเครื่องหรือ Router ปลายทาง (Esc เพื่อยกเลิก)',
    delete: 'คลิกอุปกรณ์หรือสายที่ต้องการลบ',
    area: 'ลากบนผังเพื่อวาดกรอบ หรือคลิกเพื่อวางกรอบขนาดมาตรฐาน (Esc เพื่อยกเลิก)',
    trace: 'คลิกต้นทาง แล้วคลิกปลายทาง เพื่อดูว่าข้อมูลผ่านอุปกรณ์ใดและหยุดที่ไหน (Esc เพื่อยกเลิก)',
    service: 'คลิก PC, Laptop หรือ Server ที่จะใช้ทดสอบเว็บ, DNS หรือ DHCP',
    table: 'คลิกอุปกรณ์เพื่อดูตาราง ARP, MAC, Routing และ NAT',
  };
  const ACTION_TEXT = { accept: 'รับ', drop: 'ทิ้ง', flood: 'กระจาย', forward: 'ส่งต่อ', lost: 'หาย' };
  const LOSS_TEXT = { 0: 'ปกติ', 5: 'ทิ้งข้อมูล 5%', 10: 'ทิ้งข้อมูล 10%', 25: 'ทิ้งข้อมูล 25%', 100: 'สายเสีย ไม่มีข้อมูลผ่านได้' };

  const state = {
    tool: 'select',
    selected: null,   // {kind: 'device' | 'link', id}
    picked: new Set(), // id อุปกรณ์ทั้งหมดที่เลือก (selected คือชิ้นล่าสุด)
    armed: null,      // id อุปกรณ์ต้นทางของเครื่องมือเดินสาย/Ping
    view: { x: 0, y: 0, scale: 1 },
    drag: null,
    lastTap: { id: null, time: 0 },
    online: false,
    activeEvent: null,
    labName: '',
    trace: null,      // ผลตรวจเส้นทางที่แสดงบนผัง
  };
  const terminals = new Map(); // devId -> {lines, history, busy, session, draft}
  let openDevice = null;       // {id, tab}
  let saveTimer = null;
  const menuPhone = window.matchMedia('(max-width: 860px), (max-height: 560px)');
  let watchOnly = false;       // แท็บที่ผู้สอนเปิดดูห้อง ไม่เขียนทับแล็บและความคืบหน้าที่เก็บในเครื่องนี้
  let room = null;             // ห้องที่กำลังทำแล็บร่วมกัน

  /* ------------------------------------------------------------------ */
  /* ตัวช่วยทั่วไป                                                        */
  /* ------------------------------------------------------------------ */
  function svg(tag, attrs, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const key of Object.keys(attrs || {})) node.setAttribute(key, attrs[key]);
    if (parent) parent.appendChild(node);
    return node;
  }

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.assign(node, props || {});
    for (const child of children || []) node.append(child);
    return node;
  }

  function toast(text, type) {
    const box = $('toasts');
    // หน้าต่าง dialog อยู่ชั้นบนสุดเสมอ จึงต้องย้ายข้อความเข้าไปข้างในเพื่อไม่ให้ถูกบัง
    const host = document.querySelector('dialog[open]') || document.body;
    if (box.parentNode !== host) host.append(box);
    const node = el('div', { className: 'toast ' + (type || ''), textContent: text });
    box.append(node);
    while (box.children.length > 2) box.firstChild.remove();
    setTimeout(() => node.remove(), type === 'ok' ? 2200 : 4000);
  }

  /* ------------------------------------------------------------------ */
  /* มุมมอง: เลื่อน / ซูม                                                 */
  /* ------------------------------------------------------------------ */
  let lastFit = null; // มุมมองล่าสุดที่จัดพอดีจอ ใช้ดูว่าผู้ใช้เลื่อนหรือซูมเองแล้วหรือยัง

  function applyView() {
    const v = state.view;
    viewport.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.scale})`);
    $('status-zoom').textContent = Math.round(v.scale * 100) + '%';
  }

  function toWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const v = state.view;
    return { x: (clientX - rect.left - v.x) / v.scale, y: (clientY - rect.top - v.y) / v.scale };
  }

  function zoomAt(clientX, clientY, factor) {
    const before = toWorld(clientX, clientY);
    const v = state.view;
    v.scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.scale * factor));
    const rect = canvas.getBoundingClientRect();
    v.x = clientX - rect.left - before.x * v.scale;
    v.y = clientY - rect.top - before.y * v.scale;
    applyView();
  }

  function zoomCenter(factor) {
    const rect = canvas.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  function fitView() {
    const rect = canvas.getBoundingClientRect();
    // เครื่องมือแก้ผังอยู่ด้านบนและปุ่มซูมอยู่ด้านล่างของผัง จึงกันที่ไว้ไม่ให้บังอุปกรณ์ เท่ากันทุกแท็บ ผังจะได้ไม่ขยับ
    const zoom = document.querySelector('.zoom').getBoundingClientRect();
    const top = Math.max(menuPhone.matches ? 58 : 62, $('edit-strip').getBoundingClientRect().bottom - rect.top + 6); // จอแคบมากเครื่องมือขึ้นสองแถว
    const bottom = zoom.top - rect.top > top ? zoom.top : rect.bottom; // จอเตี้ยปุ่มซูมย้ายไปอยู่แถวบน
    rect.height = Math.max(100, bottom - rect.top - top);
    const devices = onMap();
    if (!devices.length) {
      state.view = { x: rect.width / 2, y: top + rect.height / 2, scale: 1 };
      lastFit = { ...state.view };
      applyView();
      return;
    }
    const side = (d) => (d.area ? d.area.w / 2 + 12 : d.type === 'note' ? lookOf(d).width / 2 + 10 : 80);
    const minX = Math.min(...devices.map((d) => d.x - side(d)));
    const maxX = Math.max(...devices.map((d) => d.x + side(d)));
    const tall = (d, normal) => (d.area ? d.area.h / 2 + 12 : d.type === 'note' ? Math.max(normal, (noteHeights.get(noteKey(d)) || 0) / 2 + 12) : normal);
    const minY = Math.min(...devices.map((d) => d.y - tall(d, 60)));
    const maxY = Math.max(...devices.map((d) => d.y + tall(d, 90)));
    const fit = Math.min(rect.width / (maxX - minX), rect.height / (maxY - minY));
    const scale = Math.min(1.25, Math.max(MIN_ZOOM, fit));
    state.view = {
      scale,
      x: rect.width / 2 - ((minX + maxX) / 2) * scale,
      y: top + rect.height / 2 - ((minY + maxY) / 2) * scale,
    };
    lastFit = { ...state.view };
    applyView();
  }

  /** เปลี่ยนขนาดพื้นที่ผังโดยไม่ทำให้อุปกรณ์หลุดจอ ถ้าผู้ใช้เลื่อนหรือซูมเองไว้และยังเห็นครบ จะไม่ขยับให้ */
  function keepView(change) {
    const inView = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const { x, y, scale } = state.view;
      return onMap().every((d) => {
        const [sx, sy] = [d.x * scale + x, d.y * scale + y];
        return sx >= 20 && sy >= 20 && sx <= width - 20 && sy <= height - 20;
      });
    };
    const fitted = lastFit && ['x', 'y', 'scale'].every((key) => lastFit[key] === state.view[key]);
    const before = inView();
    change();
    if (fitted || (before && !inView())) fitView();
  }

  /* ------------------------------------------------------------------ */
  /* วาดอุปกรณ์และสาย                                                     */
  /* ------------------------------------------------------------------ */
  function isSelected(kind, id) {
    if (kind === 'device') return state.picked.has(id);
    return Boolean(state.selected && state.selected.kind === kind && state.selected.id === id);
  }

  function renderRange() {
    layerRange.replaceChildren();
    for (const dev of net.devices.values()) {
      if (NL.Wifi.hasRadio(dev) && isSelected('device', dev.id)) {
        svg('circle', { cx: dev.x, cy: dev.y, r: NL.wifiRange(dev), class: 'wifi-range' }, layerRange);
      }
    }
  }

  /** ระยะเลื่อนของสายที่ต่อคู่เดียวกันหลายเส้น ให้เห็นครบทุกเส้น: id ของสาย -> พิกเซล */
  function linkShifts() {
    const pairs = new Map();
    for (const link of net.links.values()) {
      const key = [link.a.dev, link.b.dev].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key).push(link);
    }
    const shifts = new Map();
    for (const links of pairs.values()) {
      if (links.length < 2) continue;
      const gap = links.length > 2 ? 27 : 18; // 3 เส้นขึ้นไปต้องเหลือที่ให้ป้ายของเส้นกลาง
      links.forEach((link, i) => shifts.set(link.id, (i - (links.length - 1) / 2) * gap * (link.a.dev < link.b.dev ? 1 : -1)));
    }
    return shifts;
  }

  function renderLinks() {
    layerLinks.replaceChildren();
    const shifts = linkShifts();
    for (const link of net.links.values()) {
      const a = net.devices.get(link.a.dev);
      const b = net.devices.get(link.b.dev);
      if (!a || !b) continue;
      if (link.wireless) {
        const wifi = svg('g', { class: `link wifi${link.hold ? ' hold' : ''}` }, layerLinks);
        svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'wire' }, wifi);
        continue;
      }
      // โหมดหาจุดเสียไม่บอกบนผังว่าสายไหนเสีย ต้องดับเบิลคลิกตรวจเอง
      const lossy = link.loss > 0 && !findingFaults();
      const g = svg('g', { class: 'link' + (isSelected('link', link.id) ? ' selected' : '') + (lossy ? ' lossy' : '') + (link.cable === 'fiber' ? ' fiber' : ''), 'data-link': link.id }, layerLinks);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy) || 1;
      const ux = dx / length;
      const uy = dy / length;
      const shift = shifts.get(link.id) || 0;
      const sx = -uy * shift;
      const sy = ux * shift;
      const line = { x1: a.x + sx, y1: a.y + sy, x2: b.x + sx, y2: b.y + sy };
      svg('line', { ...line, class: 'wire' }, g);
      svg('line', { ...line, class: 'hit' }, g);
      if (lossy) {
        const label = svg('text', { x: (a.x + b.x) / 2 + sx, y: (a.y + b.y) / 2 + sy + 4, class: 'loss' }, g);
        label.textContent = link.loss === 100 ? 'สายเสีย' : `หาย ${link.loss}%`;
      }
      const lampAt = Math.min(44, length * 0.35);
      const labelAt = Math.min(66, length * 0.45);
      const ends = [
        { dev: a, port: link.a.port, dir: 1 },
        { dev: b, port: link.b.port, dir: -1 },
      ];
      const closed = !net.isUp(a.ports[link.a.port]);
      for (const end of ends) {
        svg('circle', {
          cx: end.dev.x + sx + ux * lampAt * end.dir,
          cy: end.dev.y + sy + uy * lampAt * end.dir,
          r: 5,
          class: closed ? 'lamp down' : end.dev.ports[end.port].stp === 'blocked' ? 'lamp blocked' : 'lamp',
        }, g);
        if (!NL.isHost(end.dev) && end.dev.type !== 'ap' && length > 150) {
          const out = shift ? 12 * Math.sign(shift) : 12; // สายคู่ขนานวางป้ายไว้ด้านนอก ไม่ทับกัน
          const text = svg('text', {
            x: end.dev.x + sx + ux * labelAt * end.dir - uy * out,
            y: end.dev.y + sy + uy * labelAt * end.dir + ux * out + 4,
          }, g);
          const port = end.dev.ports[end.port];
          text.textContent = port.name;
          if (port.mode === 'trunk') text.textContent += ' trunk';
          else if (port.vlan > 1) text.textContent += ' v' + port.vlan;
          if (port.mode === 'access' && port.voice) text.textContent += ' เสียง ' + port.voice;
          if (port.bundle) text.textContent += ' EC' + port.group;
          const isRouter = end.dev.type === 'router';
          if (isRouter || port.mode === 'trunk' || port.vlan > 1) {
            // ป้ายยาว จึงวางไว้ด้านบนของสายและชิดออกด้านนอก ไม่ให้ทับสายกับชื่ออุปกรณ์
            const side = ux > 0 || (ux === 0 && uy > 0) ? 1 : -1;
            const flip = shift * side > 0 ? -1 : 1;
            const nx = uy * side * flip;
            const ny = -ux * side * flip;
            const at = Math.min(84, length * 0.45);
            text.setAttribute('x', end.dev.x + sx + ux * at * end.dir + nx * 12);
            text.setAttribute('y', end.dev.y + sy + uy * at * end.dir + ny * 12 - (isRouter ? 10 : 0) + (flip < 0 ? 6 : 0));
            text.style.textAnchor = nx > 0.3 ? 'start' : nx < -0.3 ? 'end' : 'middle';
          }
          if (isRouter) {
            const ip = svg('tspan', { x: text.getAttribute('x'), dy: 14 }, text);
            ip.textContent = [port.ip || port.ip6, port.subs.length ? 'VLAN ' + port.subs.map((x) => x.vlan).join(', ') : ''].filter(Boolean).join(' + ') || 'ยังไม่มี IP';
          }
        }
      }
    }
  }

  /** ที่อยู่ IPv6 ยาวเกินที่ว่างใต้อุปกรณ์ จึงเหลือแค่ต้นกับท้าย (แท็บ IPv6 แสดงเต็ม) */
  const shortV6 = (addr) => (addr.length > 22 ? `${addr.slice(0, 13)}…${addr.slice(-4)}` : addr);

  const noteHeights = new Map(); // ข้อความและรูปแบบ -> ความสูง วัดครั้งเดียวต่อแบบ
  // ชื่อสี: [ชื่อที่แสดง, สีกระดาษโน้ต, สีกรอบพื้นที่]
  const NOTE_PAPERS = {
    yellow: ['เหลือง', '#ffe9ad', '#ffd98a'],
    orange: ['ส้ม', '#ffc999', '#ffb877'],
    red: ['แดง', '#ffb3b3', '#ff8f8f'],
    pink: ['ชมพู', '#ffd0df', '#ff9fc0'],
    purple: ['ม่วง', '#e2d0ff', '#c9a8ff'],
    blue: ['ฟ้า', '#cfe3ff', '#9cc8ff'],
    teal: ['เขียวน้ำทะเล', '#bdeeea', '#7fe0d8'],
    green: ['เขียว', '#cdf3d3', '#8fe8a4'],
    white: ['ขาว', '#ffffff', '#ffffff'],
    dark: ['เข้ม', '#1b1436', '#8f86c9'],
    clear: ['ไม่มีกระดาษ', 'transparent', '#ffffff'],
  };
  const NOTE_FONTS = {
    sarabun: ['สารบรรณ', 'อ่านง่าย', 'var(--font)'],
    fahkwang: ['ฟ้ากว้าง', 'หัวเรื่อง', '"NL Fahkwang", var(--font)'],
    mali: ['มะลิ', 'ลายมือ', '"NL Mali", var(--font)'],
    chakra: ['จักรเพชร', 'เหลี่ยม', '"NL Chakra", var(--font)'],
    k2d: ['เคทูดี', 'โค้งมน', '"NL K2D", var(--font)'],
    koho: ['โคโฮ', 'ทันสมัย', '"NL KoHo", var(--font)'],
    kodchasal: ['คชสาร', 'กว้าง', '"NL Kodchasal", var(--font)'],
    niramit: ['นิรมิต', 'ทางการ', '"NL Niramit", var(--font)'],
    mono: ['ตัวพิมพ์ดีด', 'IP และคำสั่ง', 'var(--mono), var(--font)'],
  };
  const paperOf = (color, forArea) => (NOTE_PAPERS[color] ? NOTE_PAPERS[color][forArea ? 2 : 1] : color);
  const lookOf = (dev) => ({ ...NL.NOTE_DEFAULT, ...dev.look });

  /** ความสว่างของสีแบบที่ตาเห็น 0 ถึง 1 */
  function luminance(hex) {
    const part = (at) => {
      const value = parseInt(hex.slice(at, at + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
  }

  /** สีตัวอักษรอัตโนมัติ เลือกเข้มหรือขาวตามสีพื้น */
  const isLight = () => document.documentElement.classList.contains('light');
  const groundColor = () => (isLight() ? '#f1effb' : '#3b3169'); // สีพื้นผังโดยประมาณ ใช้เมื่อโน้ตไม่มีกระดาษ
  const inkOn = (paper) => (luminance(paper === 'transparent' ? groundColor() : paper) < 0.24 ? '#ffffff' : '#2a1b4a');

  function styleNote(node, look, paper) {
    Object.assign(node.style, {
      fontFamily: NOTE_FONTS[look.font][2],
      fontSize: `${look.size}px`,
      fontWeight: look.bold ? '700' : '400',
      fontStyle: look.italic ? 'italic' : 'normal',
      textDecoration: look.underline ? 'underline' : 'none',
      textAlign: look.align,
      color: look.ink || inkOn(paper),
    });
  }

  const noteKey = (dev) => JSON.stringify([dev.text, dev.look]);

  /** โน้ตอยู่ใต้สายและอุปกรณ์ ใช้ HTML เพื่อให้ตัดบรรทัดภาษาไทยได้ถูก */
  function renderNotes() {
    layerNotes.replaceChildren();
    // กรอบใหญ่อยู่ล่างสุด กรอบเล็กที่ซ้อนข้างในจึงยังกดได้
    const areas = [...net.devices.values()].filter((d) => d.area).sort((a, b) => b.area.w * b.area.h - a.area.w * a.area.h);
    for (const dev of areas) renderArea(dev);
    for (const dev of net.devices.values()) {
      if (dev.type !== 'note' || dev.area || dev.site) continue;
      const look = lookOf(dev);
      const fill = paperOf(dev.color);
      const g = svg('g', { class: `note ${NOTE_PAPERS[dev.color] ? dev.color : 'own'}${isSelected('device', dev.id) ? ' selected' : ''}`, 'data-device': dev.id, transform: `translate(${dev.x} ${dev.y})` }, layerNotes);
      const paper = svg('rect', { x: -look.width / 2, width: look.width, rx: 10, class: 'paper', style: `fill: ${fill}` }, g);
      const holder = svg('foreignObject', { x: -look.width / 2, width: look.width, height: 1000 }, g);
      const content = el('div', { className: dev.text ? 'note-text' : 'note-text blank', textContent: dev.text || 'โน้ตว่าง ดับเบิลคลิกเพื่อพิมพ์' });
      styleNote(content, look, fill);
      holder.append(content);
      let height = noteHeights.get(noteKey(dev));
      if (!height) {
        height = content.offsetHeight;
        if (height) noteHeights.set(noteKey(dev), height);
      }
      for (const node of [paper, holder]) {
        node.setAttribute('y', -height / 2);
        node.setAttribute('height', height);
      }
    }
  }

  /** กรอบพื้นที่: จับได้ที่ขอบและป้ายชื่อเท่านั้น ข้างในจึงเลื่อนจอและลากคลุมได้ตามปกติ */
  function renderArea(dev) {
    const { w, h } = dev.area;
    const chosen = isSelected('device', dev.id);
    const g = svg('g', { class: `area${chosen ? ' selected' : ''}`, style: `--area: ${paperOf(dev.color, true)}; --area-ink: ${inkOn(paperOf(dev.color, true))}`, 'data-device': dev.id, transform: `translate(${dev.x} ${dev.y})` }, layerNotes);
    const box = { x: -w / 2, y: -h / 2, width: w, height: h, rx: 16 };
    svg('rect', { ...box, class: 'zone' }, g);
    svg('rect', { ...box, class: 'grip' }, g);
    if (dev.text || chosen) {
      const holder = svg('foreignObject', { x: -w / 2 + 12, y: -h / 2 - 13, width: w - 24, height: 28 }, g);
      holder.append(el('div', { className: 'area-name', textContent: dev.text || 'กรอบพื้นที่' }));
    }
    if (!chosen || state.picked.size !== 1) return;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      svg('rect', { x: (sx * w) / 2 - 7, y: (sy * h) / 2 - 7, width: 14, height: 14, rx: 4, class: 'corner', 'data-corner': `${sx},${sy}` }, g);
    }
  }

  /** ของที่อยู่ในกรอบซึ่งต้องย้ายตามเมื่อย้ายกรอบ รวมสิ่งที่เลือกไว้เอง */
  function withContents(ids) {
    const all = new Set(ids);
    for (const id of ids) {
      const { area, x, y } = net.devices.get(id);
      if (!area) continue;
      for (const d of onMap()) {
        const [w, h] = d.area ? [d.area.w / 2, d.area.h / 2] : [0, 0];
        if (Math.abs(d.x - x) + w <= area.w / 2 && Math.abs(d.y - y) + h <= area.h / 2) all.add(d.id);
      }
    }
    return [...all];
  }

  function addArea(x, y, w, h) {
    const area = NL.areaSize({ w, h });
    const dev = net.addDevice('note', x, y, { area, color: 'blue' });
    setTool('select');
    select('device', dev.id);
    openDeviceDialog(dev.id); // ตั้งชื่อต่อได้เลย
    return dev;
  }

  /** กรอบรอบสิ่งที่เลือกไว้  คืน false ถ้าเลือกไม่ถึง 2 ชิ้น */
  function areaAroundPicked() {
    const devices = [...state.picked].map((id) => net.devices.get(id)).filter((d) => !d.area);
    if (devices.length < 2) return false;
    const xs = devices.map((d) => d.x);
    const ys = devices.map((d) => d.y);
    const [left, right, top, bottom] = [Math.min(...xs) - 85, Math.max(...xs) + 85, Math.min(...ys) - 70, Math.max(...ys) + 90];
    addArea((left + right) / 2, (top + bottom) / 2, right - left, bottom - top);
    return true;
  }

  function startAreaTool() {
    if (!areaAroundPicked()) setTool('area');
  }

  function renderDevices() {
    layerDevices.replaceChildren();
    for (const dev of net.devices.values()) {
      if (dev.type === 'note') continue;
      let cls = 'device';
      if (isSelected('device', dev.id)) cls += ' selected';
      if (state.armed === dev.id) cls += ' armed';
      const g = svg('g', { class: cls, 'data-device': dev.id, transform: `translate(${dev.x} ${dev.y})` }, layerDevices);
      svg('rect', { x: -40, y: -32, width: 80, height: 64, rx: 12, class: 'halo' }, g);
      svg('use', { href: '#ico-' + (dev.model || dev.type) }, g);
      const name = svg('text', { y: 48, class: 'd-name' }, g);
      name.textContent = dev.name;
      if (NL.isHost(dev) || NL.Wifi.hasRadio(dev)) {
        const ip = svg('text', { y: 65, class: 'd-ip' }, g);
        const link = dev.type === 'laptop' && net.links.get(dev.ports[0].link);
        if (link && link.hold) ip.textContent = link.auth.state === 'fail' ? 'เข้า Wi-Fi ไม่ได้' : 'รอยืนยันตัวตน';
        else ip.textContent = NL.Wifi.hasRadio(dev) ? dev.ssid : dev.ip || (dev.v6now && shortV6(dev.v6now.addr)) || (dev.dhcp ? 'รอ DHCP' : 'ยังไม่มี IP');
      } else if (dev.layer3 || (dev.type === 'switch' && dev.svis.length)) {
        const label = svg('text', { y: 65, class: 'd-ip' }, g);
        label.textContent = dev.layer3 ? 'Layer 3' : dev.svis[0].ip;
      }
    }
  }

  function render() {
    // สิ่งที่เลือกอาจถูกลบไปแล้วโดยการย้อนกลับหรือคนอื่นในห้อง
    for (const id of state.picked) if (!net.devices.has(id)) state.picked.delete(id);
    if (state.selected && !(state.selected.kind === 'device' ? net.devices : net.links).has(state.selected.id)) {
      const last = [...state.picked].pop();
      state.selected = last ? { kind: 'device', id: last } : null;
    }
    renderRange();
    renderNotes();
    renderLinks();
    renderDevices();
    renderTrace();
    renderSelection();
    const notes = [...net.devices.values()].filter((d) => d.type === 'note').length;
    $('empty-hint').hidden = onMap().length > 0;
    $('status-count').textContent = `อุปกรณ์ ${net.devices.size - notes} สาย ${net.links.size}`;
  }

  /* ------------------------------------------------------------------ */
  /* เครื่องมือ                                                           */
  /* ------------------------------------------------------------------ */
  function setTool(tool) {
    state.tool = tool;
    state.armed = null;
    ghost.setAttribute('hidden', '');
    canvas.dataset.tool = tool;
    for (const button of document.querySelectorAll('.tool')) {
      if (!button.dataset.tool) continue;
      button.classList.toggle('active', button.dataset.tool === tool);
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    }
    $('status-hint').textContent = HINTS[tool];
    if (TOOL_WORK[tool] && TOOL_WORK[tool] !== document.body.dataset.work) showWork(TOOL_WORK[tool]);
    render();
  }

  /* ---------- 4 แท็บ: ต่อผัง ทดสอบ ตรวจสอบ เรียน ---------- */
  // เครื่องมือที่อยู่ในแท็บใดแท็บหนึ่ง (เลือก/ย้ายใช้ได้ทุกแท็บ) คีย์ลัดจึงพาไปแท็บที่ถูกได้เอง
  const TOOL_WORK = { multi: 'build', cable: 'build', delete: 'build', area: 'build', ping: 'test', trace: 'test', service: 'test', table: 'check' };
  const WORKS = ['build', 'test', 'check', 'learn'];

  function showWork(work) {
    if (document.body.dataset.work !== work) {
      keepView(() => {
        document.body.dataset.work = work;
        for (const name of WORKS) {
          $('work-' + name).setAttribute('aria-selected', String(name === work));
          $('work-' + name).tabIndex = name === work ? 0 : -1;
          $('page-' + name).hidden = name !== work;
        }
        updatePanel();
      });
    }
    if (TOOL_WORK[state.tool] && TOOL_WORK[state.tool] !== work) setTool('select');
  }

  /** แผงขวามีเฉพาะตอนที่มีเรื่องให้ดู: แท็บทดสอบ โจทย์ ผลเส้นทาง หรือกำลังเดินทีละขั้น */
  function updatePanel() {
    const testing = document.body.dataset.work === 'test';
    const title = (testing && 'การเดินทางของข้อมูล') || (!$('lesson-card').hidden && 'โจทย์') || (!$('trace-card').hidden && 'ผลตรวจเส้นทาง') || (!$('sim-controls').hidden && 'เดินทีละขั้น');
    if (title) $('events-title').textContent = title;
    if ($('events-panel').hidden === !title) return;
    keepView(() => {
      $('events-panel').hidden = !title;
      $('events-fold').hidden = !title;
      document.body.classList.toggle('panel-off', !title);
    });
  }

  function select(kind, id) {
    state.selected = kind ? { kind, id } : null;
    state.picked = new Set(kind === 'device' ? [id] : []);
    render();
  }

  /** เลือกอุปกรณ์หลายชิ้น  main = ชิ้นที่ลูกศรและ Enter ทำงานด้วย */
  function pick(ids, main) {
    state.picked = new Set(ids);
    const last = main || [...state.picked].pop();
    state.selected = last ? { kind: 'device', id: last } : null;
    render();
  }

  /** key = ชนิดหลัก (NL.DEVICE_TYPES) หรือรุ่นสำเร็จรูป (NL.MODELS) */
  function addDeviceAt(key, x, y) {
    const model = NL.MODELS[key];
    const type = model ? model.type : key;
    const data = model ? NL.modelData(key) : undefined;
    if (model && model.data && (type === 'switch' || type === 'router')) {
      // ค่าที่ให้มากับเครื่องเก็บเป็น startup-config ด้วย รีบูตแล้วจึงไม่หาย
      const [ready] = NL.Cli.saveLab({ devices: [{ ...data, id: 'new', type, name: net.nextName(type, model) }], links: [] }).devices;
      data.startup = ready.startup;
    }
    const dev = net.addDevice(type, x, y, data);
    select('device', dev.id);
    if (type === 'note') openDeviceDialog(dev.id); // พิมพ์ข้อความต่อได้เลย
    return dev;
  }

  function addDeviceAtCenter(key) {
    const rect = canvas.getBoundingClientRect();
    const center = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
    let { x, y } = center;
    const taken = () => onMap().some((d) => Math.abs(d.x - x) < 90 && Math.abs(d.y - y) < 90);
    for (let i = 1; taken() && i < 60; i++) {
      const angle = i * 1.1;
      const radius = 60 + i * 16;
      x = center.x + Math.cos(angle) * radius;
      y = center.y + Math.sin(angle) * radius;
    }
    return addDeviceAt(key, x, y);
  }

  function deleteTarget(kind, id) {
    if (state.selected && state.selected.id === id) state.selected = null;
    state.picked.delete(id);
    if (kind === 'device') {
      sim.forgetDevice(id);
      terminals.delete(id);
      net.removeDevice(id);
    } else {
      sim.forgetLink(id);
      net.removeLink(id);
    }
    // ตำแหน่งพอร์ตเปลี่ยนไปแล้ว ให้ Switch เรียนรู้ MAC ใหม่
    for (const dev of net.devices.values()) dev.macTable.clear();
  }

  function clickWithCable(id) {
    if (!state.armed) {
      const dev = net.devices.get(id);
      if (dev.type === 'note') {
        toast(`${dev.area ? 'กรอบพื้นที่' : 'โน้ต'}ต่อสายไม่ได้ เลือกอุปกรณ์แทน`, 'error');
        return;
      }
      if (net.freePort(dev) < 0) {
        toast(`${dev.name} ไม่มีพอร์ตว่างแล้ว`, 'error');
        return;
      }
      state.armed = id;
      for (const key of ['x1', 'x2']) ghost.setAttribute(key, dev.x);
      for (const key of ['y1', 'y2']) ghost.setAttribute(key, dev.y);
      ghost.removeAttribute('hidden');
      render();
      return;
    }
    const from = state.armed;
    state.armed = null;
    ghost.setAttribute('hidden', '');
    if (from !== id) {
      try {
        net.addLink(from, id);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
    render();
  }

  async function clickWithPing(id) {
    const dev = net.devices.get(id);
    if (!state.armed && !NL.isHost(dev)) {
      toast('ต้นทางของ Ping ต้องเป็น PC, Laptop หรือ Server', 'error');
      return;
    }
    if (!NL.isHost(dev) && !NL.hasStack(dev)) {
      toast(`${plainName(dev)} ไม่มี IP จึง Ping ไม่ได้`, 'error');
      return;
    }
    const ips = net.ipsOf(dev);
    if (!ips.length) {
      toast(`${dev.name} ยังไม่ได้ตั้งค่า IP`, 'error');
      return;
    }
    if (!state.armed) {
      state.armed = id;
      render();
      return;
    }
    const from = net.devices.get(state.armed);
    state.armed = null;
    render();
    if (!from || from === dev) return;
    if (sim.mode === 'simulation') toast('กด “ขั้นถัดไป” เพื่อดูข้อมูลเดินทางทีละขั้น');
    // Router มีหลาย IP ให้เลือกพอร์ตที่อยู่วงเดียวกับต้นทางก่อน
    const target = ips.find((ip) => NL.sameSubnet(from.ip, ip, from.mask)) || ips[0];
    const result = await sim.pingOnce(from, target, 1, 'q' + Math.random().toString(36).slice(2, 8));
    if (result.cancelled) return;
    toast(
      result.ok ? `${from.name} → ${dev.name} สำเร็จ` : `${from.name} → ${dev.name} ไม่สำเร็จ: ${result.text}`,
      result.ok ? 'ok' : 'error'
    );
  }

  /* ------------------------------------------------------------------ */
  /* เมาส์และคีย์บอร์ด                                                    */
  /* ------------------------------------------------------------------ */
  const pointers = new Map(); // นิ้วที่แตะผังอยู่: pointerId -> {x, y}

  /** สิ่งที่เครื่องมือปัจจุบันทำเมื่อกดโดนอุปกรณ์หรือสาย  คืน false ถ้าไม่มีอะไรให้ทำ */
  function useTool(deviceId, linkId) {
    if (deviceId) {
      if (state.tool === 'cable') clickWithCable(deviceId);
      else if (state.tool === 'ping') clickWithPing(deviceId);
      else if (state.tool === 'trace') clickWithTrace(deviceId);
      else if (state.tool === 'service') openServiceTest(deviceId);
      else if (state.tool === 'table') openTables(deviceId);
      else if (state.tool === 'delete') deleteTarget('device', deviceId);
      else return false;
      return true;
    }
    if (linkId && state.tool === 'delete') {
      deleteTarget('link', linkId);
      return true;
    }
    return false;
  }

  function startPan(e) {
    state.drag = { kind: 'pan', startX: e.clientX, startY: e.clientY, viewX: state.view.x, viewY: state.view.y };
    canvas.classList.add('panning');
  }

  function startPinch() {
    endDrag(); // นิ้วแรกอาจลากอุปกรณ์อยู่ ให้จบตรงนั้นก่อน
    const [a, b] = [...pointers.values()];
    const rect = canvas.getBoundingClientRect();
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    state.lastTap = { id: null, time: 0 };
    state.drag = { kind: 'pinch', rect, anchor: toWorld(mid.x, mid.y), size: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: state.view.scale };
  }

  function movePinch(drag) {
    const [a, b] = [...pointers.values()];
    const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, drag.scale * (Math.hypot(a.x - b.x, a.y - b.y) / drag.size)));
    state.view = {
      scale,
      x: (a.x + b.x) / 2 - drag.rect.left - drag.anchor.x * scale,
      y: (a.y + b.y) / 2 - drag.rect.top - drag.anchor.y * scale,
    };
    applyView();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    finishNudge();
    const touch = e.pointerType === 'touch';
    if (touch) {
      if (e.isPrimary) pointers.clear();
      if (pointers.size >= 2) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    canvas.setPointerCapture(e.pointerId);
    if (pointers.size === 2) {
      startPinch();
      return;
    }
    const corner = e.target.closest('[data-corner]');
    if (corner && e.button === 0 && state.tool === 'select') {
      startResize(e, corner);
      return;
    }
    if (state.tool === 'area' && e.button === 0) {
      state.drag = { kind: 'area', from: toWorld(e.clientX, e.clientY), startX: e.clientX, startY: e.clientY, slack: touch ? 12 : 5, moved: false };
      return;
    }
    const deviceNode = e.target.closest('[data-device]');
    const linkNode = e.target.closest('[data-link]');
    const deviceId = e.button === 0 && deviceNode ? deviceNode.dataset.device : null;
    const linkId = e.button === 0 && linkNode ? linkNode.dataset.link : null;
    const picking = state.tool === 'select' || state.tool === 'multi';

    if (!picking && (deviceId || linkId)) {
      // นิ้วอาจกำลังจะซูมหรือเลื่อนจอ จึงรอให้ยกนิ้วก่อนค่อยลบหรือเดินสาย
      if (touch) state.drag = { kind: 'tap', deviceId, linkId, startX: e.clientX, startY: e.clientY };
      else if (!useTool(deviceId, linkId)) startPan(e);
      return;
    }

    const adding = state.tool === 'multi' || e.shiftKey || e.ctrlKey || e.metaKey;
    if (deviceId) {
      const had = state.picked.has(deviceId);
      if (!adding) {
        const now = Date.now();
        if (state.lastTap.id === deviceId && now - state.lastTap.time < 400) {
          state.lastTap = { id: null, time: 0 };
          state.drag = null;
          select('device', deviceId);
          openDeviceDialog(deviceId);
          return;
        }
        state.lastTap = { id: deviceId, time: now };
      } else state.lastTap = { id: null, time: 0 }; // เลือกเพิ่มอยู่ ไม่ใช่ครึ่งแรกของดับเบิลคลิก
      if (adding || had) pick([...state.picked, deviceId], deviceId);
      else select('device', deviceId);
      startDeviceDrag(e, touch);
      if (had) state.drag.onTap = adding ? 'remove' : 'single';
      state.drag.id = deviceId;
      return;
    }
    if (linkId) {
      const now = Date.now();
      const again = state.lastTap.id === linkId && now - state.lastTap.time < 400;
      state.lastTap = again ? { id: null, time: 0 } : { id: linkId, time: now };
      select('link', linkId);
      if (again) openLinkDialog(linkId);
      return;
    }
    if (e.button === 0 && adding) {
      state.drag = { kind: 'box', from: toWorld(e.clientX, e.clientY), base: [...state.picked], startX: e.clientX, startY: e.clientY, moved: false };
      return;
    }
    startPan(e);
    if (picking) select(null);
  });

  /** ลากมุมกรอบ มุมตรงข้ามอยู่กับที่ ระหว่างลากแสดงเป็นเส้นประ แล้วบันทึกครั้งเดียวตอนปล่อย */
  function startResize(e, corner) {
    const dev = net.devices.get(corner.closest('[data-device]').dataset.device);
    const [sx, sy] = corner.dataset.corner.split(',').map(Number);
    state.lastTap = { id: null, time: 0 };
    state.drag = { kind: 'resize', id: dev.id, from: { x: dev.x - (sx * dev.area.w) / 2, y: dev.y - (sy * dev.area.h) / 2 }, startX: e.clientX, startY: e.clientY, moved: false };
  }

  /** สี่เหลี่ยมระหว่างจุดที่เริ่มลากกับตำแหน่งปัจจุบัน */
  const boxFrom = (from, p) => ({ x: Math.min(p.x, from.x), y: Math.min(p.y, from.y), width: Math.abs(p.x - from.x), height: Math.abs(p.y - from.y) });

  function showSelectBox(box) {
    for (const [key, value] of Object.entries(box)) selectBox.setAttribute(key, value);
    selectBox.removeAttribute('hidden');
  }

  /** ปล่อยเมาส์หลังวาดหรือปรับขนาดกรอบ */
  function finishArea(drag) {
    const { box } = drag;
    if (drag.kind === 'resize') {
      if (!drag.moved || !net.devices.has(drag.id)) return;
      const area = NL.areaSize({ w: box.width, h: box.height });
      net.updateDevice(drag.id, { area, x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) });
    } else if (drag.moved) addArea(box.x + box.width / 2, box.y + box.height / 2, box.width, box.height);
    else addArea(drag.from.x, drag.from.y, 320, 220);
  }

  /** เริ่มลากทุกชิ้นที่เลือกไว้ */
  function startDeviceDrag(e, touch) {
    state.drag = {
      kind: 'device',
      items: withContents(state.picked).map((id) => ({ id, x: net.devices.get(id).x, y: net.devices.get(id).y })),
      from: toWorld(e.clientX, e.clientY),
      startX: e.clientX,
      startY: e.clientY,
      slack: touch ? 8 : 3, // นิ้วสั่นเล็กน้อยตอนแตะไม่นับเป็นการลาก
      moved: false,
    };
  }

  canvas.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.tool === 'cable' && state.armed) {
      const p = toWorld(e.clientX, e.clientY);
      ghost.setAttribute('x2', p.x);
      ghost.setAttribute('y2', p.y);
    }
    const drag = state.drag;
    if (!drag) return;
    if (drag.kind === 'pinch') {
      if (pointers.size === 2) movePinch(drag);
      return;
    }
    if (drag.kind === 'pan') {
      state.view.x = drag.viewX + e.clientX - drag.startX;
      state.view.y = drag.viewY + e.clientY - drag.startY;
      applyView();
      return;
    }
    const distance = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    if (drag.kind === 'tap') {
      if (distance > 10) startPan(e);
      return;
    }
    if (drag.keys || (!drag.moved && distance <= (drag.slack || 3))) return;
    drag.moved = true;
    const p = toWorld(e.clientX, e.clientY);
    if (drag.kind === 'box') {
      const box = boxFrom(drag.from, p);
      showSelectBox(box);
      // กรอบพื้นที่ต้องอยู่ในกรอบที่ลากทั้งอัน ไม่งั้นลากคลุมของข้างในแล้วจะติดกรอบมาด้วย
      const hit = onMap().filter((d) => {
        const [w, h] = d.area ? [d.area.w / 2, d.area.h / 2] : [0, 0];
        return d.x - w >= box.x && d.x + w <= box.x + box.width && d.y - h >= box.y && d.y + h <= box.y + box.height;
      });
      pick([...drag.base, ...hit.map((d) => d.id)]);
      return;
    }
    if (drag.kind === 'area' || drag.kind === 'resize') {
      drag.box = boxFrom(drag.from, p);
      showSelectBox(drag.box);
      return;
    }
    net.moveDevices(drag.items.map((item) => ({ id: item.id, x: item.x + p.x - drag.from.x, y: item.y + p.y - drag.from.y })), true);
    render();
  });

  function endDrag() {
    const drag = state.drag;
    state.drag = null;
    canvas.classList.remove('panning');
    selectBox.setAttribute('hidden', '');
    if (!drag || !drag.moved || drag.kind !== 'device') return;
    state.lastTap = { id: null, time: 0 };
    // แจ้งว่าย้ายเสร็จแล้ว ให้บันทึก ส่งเข้าห้อง และขอ IP ถ้าเพิ่งต่อ Wi-Fi ได้
    net.moveDevices(drag.items.filter((item) => net.devices.has(item.id)).map(({ id }) => ({ id, x: net.devices.get(id).x, y: net.devices.get(id).y })));
  }

  canvas.addEventListener('pointerup', (e) => {
    pointers.delete(e.pointerId);
    const drag = state.drag;
    if (drag && drag.keys) return;
    endDrag();
    if (drag && (drag.kind === 'area' || drag.kind === 'resize')) {
      finishArea(drag);
      return;
    }
    if (!drag || drag.moved) return;
    if (drag.kind === 'tap') useTool(drag.deviceId, drag.linkId);
    else if (drag.kind === 'box') select(null);
    else if (drag.onTap === 'remove') pick([...state.picked].filter((id) => id !== drag.id));
    else if (drag.onTap === 'single') select('device', drag.id);
  });
  canvas.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    endDrag();
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0012));
  }, { passive: false });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyY')) {
      // ช่องติ๊กและแถบเลื่อนไม่มีการย้อนของตัวเอง จึงปล่อยเฉพาะช่องพิมพ์ให้เบราว์เซอร์จัดการ
      if (e.target.closest('dialog, textarea, input:not([type="checkbox"]):not([type="range"])')) return;
      e.preventDefault();
      finishNudge();
      if (e.code === 'KeyY' || e.shiftKey) stepHistory('redo');
      else stepHistory('undo');
      return;
    }
    if (document.querySelector('dialog[open]') || e.target.closest('input, textarea, select, dialog')) {
      if (e.code === 'F1') e.preventDefault();
      return;
    }
    const onCanvas = e.target === canvas || e.target === document.body;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const command = e.ctrlKey || e.metaKey;
    if (!(arrow && command) && !['Control', 'Meta', 'Shift'].includes(e.key)) finishNudge();
    if (e.altKey) return;

    if (arrow) {
      if (!onCanvas) return;
      e.preventDefault();
      if (command) nudge(arrow[0] * 10, arrow[1] * 10);
      else walk(arrow, e.shiftKey);
      return;
    }
    if (command) {
      const run = {
        KeyA: () => pick(onMap().map((d) => d.id)),
        KeyC: () => copyPicked(),
        KeyX: () => copyPicked() && deletePicked(),
        KeyV: () => pasteClip(),
        KeyD: () => duplicatePicked(),
      }[e.code];
      // มีข้อความที่ลากคลุมไว้ในแผงเหตุการณ์ ให้เบราว์เซอร์คัดลอกข้อความตามปกติ
      if (!run || e.shiftKey || (e.code === 'KeyC' && String(window.getSelection()))) return;
      e.preventDefault();
      run();
      return;
    }
    if (e.key === 'F1' || e.key === '?' || (e.shiftKey && e.code === 'Slash')) {
      e.preventDefault();
      keysDialog.showModal();
      return;
    }
    if (e.key === 'Escape') {
      setTool('select');
      clearTrace();
      select(null);
      return;
    }
    if (e.key === 'Delete') {
      deletePicked();
      return;
    }
    if (e.key === 'Enter' && onCanvas && state.tool === 'area') {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const center = toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
      addArea(center.x, center.y, 320, 220);
      return;
    }
    if (e.key === 'Enter' && onCanvas) {
      const id = state.selected && state.selected.kind === 'device' ? state.selected.id : null;
      if (!id) {
        if (state.tool === 'delete') deletePicked();
        else if (state.selected) {
          e.preventDefault();
          openLinkDialog(state.selected.id);
        }
        return;
      }
      e.preventDefault();
      if (state.tool === 'delete') deletePicked();
      else if (!useTool(id)) openDeviceDialog(id);
      return;
    }
    // ใช้ e.code เพื่อให้ปุ่มลัดทำงานแม้แป้นพิมพ์เป็นภาษาไทย
    const tool = { KeyV: 'select', KeyM: 'multi', KeyC: 'cable', KeyP: 'ping', KeyD: 'delete', KeyT: 'trace', KeyS: 'service', KeyB: 'table' }[e.code];
    const action = { KeyA: startAreaTool, KeyK: openAudit, KeyU: openSubnet, KeyI: openPlan, KeyR: appsView.openSuite, KeyG: () => siteView.open() }[e.code];
    if (tool) setTool(tool);
    else if (action) action();
    else if (e.code === 'KeyN') addDeviceAtCenter('note');
    else if (e.code === 'KeyE') toggleSide();
    else if (/^(Digit|Numpad)[1-4]$/.test(e.code)) showWork(WORKS[Number(e.code.slice(-1)) - 1]);
    else if (e.code === 'KeyL') walkLinks();
    else if (e.code === 'KeyF') fitView();
    else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') zoomCenter(1.2);
    else if (e.key === '-' || e.code === 'NumpadSubtract') zoomCenter(1 / 1.2);
  });

  /* ---------- เดินและย้ายด้วยคีย์บอร์ด ---------- */
  /** เลื่อนจอเท่าที่จำเป็นให้จุดนี้อยู่ในจอ */
  function reveal(x, y) {
    const rect = canvas.getBoundingClientRect();
    const v = state.view;
    const margin = Math.min(70, rect.width / 4, rect.height / 4);
    const sx = x * v.scale + v.x;
    const sy = y * v.scale + v.y;
    v.x += Math.min(Math.max(sx, margin), rect.width - margin) - sx;
    v.y += Math.min(Math.max(sy, margin), rect.height - margin) - sy;
    applyView();
  }

  /** ไปยังอุปกรณ์ที่ใกล้ที่สุดในทิศของลูกศร */
  function walk([dx, dy], extend) {
    const current = state.selected && state.selected.kind === 'device' ? net.devices.get(state.selected.id) : null;
    const rect = canvas.getBoundingClientRect();
    const from = current || toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
    let best = null;
    for (const dev of onMap()) {
      if (dev === current) continue;
      const ahead = (dev.x - from.x) * dx + (dev.y - from.y) * dy;
      const aside = Math.abs((dev.x - from.x) * dy) + Math.abs((dev.y - from.y) * dx);
      if (current && ahead <= 0) continue;
      const cost = current ? ahead + aside * 2 : Math.hypot(dev.x - from.x, dev.y - from.y);
      if (!best || cost < best.cost) best = { dev, cost };
    }
    if (!best) return;
    if (extend) pick([...state.picked, best.dev.id], best.dev.id);
    else select('device', best.dev.id);
    if (state.armed) {
      ghost.setAttribute('x2', best.dev.x);
      ghost.setAttribute('y2', best.dev.y);
    }
    reveal(best.dev.x, best.dev.y);
    announce(describeDevice(best.dev));
  }

  /** วนเลือกสายของอุปกรณ์ที่เลือกอยู่ (ไม่มีอุปกรณ์ที่เลือก = วนทุกสาย) */
  let linkOwner = null;
  function walkLinks() {
    if (state.selected && state.selected.kind === 'device') linkOwner = state.selected.id;
    else if (!state.selected) linkOwner = null;
    const links = [...net.links.values()].filter((l) => !l.wireless && (!net.devices.has(linkOwner) || l.a.dev === linkOwner || l.b.dev === linkOwner));
    if (!links.length) {
      announce('ไม่มีสาย');
      return;
    }
    const at = links.findIndex((l) => isSelected('link', l.id));
    const link = links[(at + 1) % links.length];
    const [a, b] = [net.devices.get(link.a.dev), net.devices.get(link.b.dev)];
    select('link', link.id);
    reveal((a.x + b.x) / 2, (a.y + b.y) / 2);
    announce(`สายระหว่าง ${a.name} กับ ${b.name}`);
  }

  /** กดลูกศรรัว ๆ นับเป็นการย้ายครั้งเดียว จบเมื่อหยุดกดครู่หนึ่งหรือทำอย่างอื่น */
  let nudgeTimer = null;
  function nudge(dx, dy) {
    if (!state.picked.size || (state.drag && !state.drag.keys)) return;
    if (!state.drag) state.drag = { kind: 'device', keys: true, moved: true, items: withContents(state.picked).map((id) => ({ id, x: net.devices.get(id).x, y: net.devices.get(id).y })) };
    net.moveDevices(state.drag.items.filter((item) => net.devices.has(item.id)).map(({ id }) => ({ id, x: net.devices.get(id).x + dx, y: net.devices.get(id).y + dy })), true);
    render();
    const dev = net.devices.get(state.selected ? state.selected.id : '');
    if (dev) reveal(dev.x, dev.y);
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(finishNudge, 400);
  }

  function finishNudge() {
    clearTimeout(nudgeTimer);
    if (state.drag && state.drag.keys) endDrag();
  }

  function describeDevice(dev) {
    if (dev.type === 'note') return `${dev.area ? 'กรอบพื้นที่' : 'โน้ต'}: ${dev.text || 'ยังไม่มีข้อความ'}`;
    const peers = dev.ports.flatMap((port, index) => net.peersAt(dev.id, index)).map((x) => x.dev.name);
    return [`${dev.name} ${NL.kindLabel(dev)}`, net.ipsOf(dev).join(' '), peers.length ? `ต่อกับ ${peers.join(', ')}` : 'ยังไม่ได้ต่อสาย'].filter(Boolean).join(' ');
  }

  const plainName = (dev) => (dev.site ? dev.name : dev.area ? 'กรอบพื้นที่' : dev.type === 'note' ? 'โน้ต' : dev.name);

  function announce(text) {
    $('live').textContent = text;
  }

  /* ---------- คัดลอก / วาง / ทำสำเนา ---------- */
  // เก็บใน localStorage ด้วย จึงคัดลอกข้ามแล็บและข้ามแท็บได้
  let clip = null;

  // อ่านเมื่อเปิดหน้าและเมื่อแท็บอื่นคัดลอก ไม่อ่านทุกครั้งที่วาด เพราะผังใหญ่จะกระตุก

  function readClip() {
    try {
      const saved = watchOnly ? null : JSON.parse(localStorage.getItem(CLIP_KEY));
      if (saved && Array.isArray(saved.devices) && saved.devices.length) clip = saved;
    } catch (err) {
      console.warn('อ่านสิ่งที่คัดลอกไว้ไม่ได้', err);
    }
  }

  function pickedClip() {
    const json = net.toJSON();
    return {
      devices: json.devices.filter((d) => state.picked.has(d.id)),
      links: json.links.filter((l) => state.picked.has(l.a.dev) && state.picked.has(l.b.dev)),
    };
  }

  function copyPicked() {
    if (!state.picked.size) {
      toast('เลือกอุปกรณ์หรือโน้ตที่ต้องการคัดลอกก่อน');
      return false;
    }
    clip = pickedClip();
    try {
      if (!watchOnly) localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
    } catch (err) {
      console.warn('จำสิ่งที่คัดลอกไว้ในเครื่องไม่ได้', err);
    }
    toast(`คัดลอก ${clip.devices.length} ชิ้นแล้ว`, 'ok');
    renderSelection();
    return true;
  }

  function pasteClip() {
    if (!clip) {
      toast('ยังไม่ได้คัดลอกอะไรไว้');
      return;
    }
    placeCopy(clip);
  }

  function duplicatePicked() {
    if (state.picked.size) placeCopy(pickedClip());
    else toast('เลือกอุปกรณ์หรือโน้ตที่ต้องการทำสำเนาก่อน');
  }

  function placeCopy(data) {
    if (data.devices.length > PASTE_LIMIT) {
      toast(`วางได้ครั้งละไม่เกิน ${PASTE_LIMIT} ชิ้น`, 'error');
      return;
    }
    // หาที่ว่างใกล้ต้นฉบับ ไม่ให้ทับของเดิม
    const others = onMap();
    const free = (dx, dy) => data.devices.every((d) => others.every((o) => Math.abs(o.x - d.x - dx) >= 70 || Math.abs(o.y - d.y - dy) >= 70));
    let [dx, dy] = [0, 0];
    // หลายชิ้นให้เลื่อนไปทั้งกรอบ สำเนาจะได้ไม่แทรกอยู่กลางของเดิม
    const span = (key) => Math.max(...data.devices.map((d) => d[key])) - Math.min(...data.devices.map((d) => d[key]));
    const [stepX, stepY] = [span('x') + 130, span('y') + 130];
    for (let ring = 0; ring < 40; ring++) {
      const spot = [[0, 0], [stepX * ring, 0], [0, stepY * ring], [stepX * ring, stepY * ring], [-stepX * ring, 0]].find(([x, y]) => free(x, y));
      if (spot) {
        [dx, dy] = spot;
        break;
      }
      [dx, dy] = [40 * ring, 40 * ring];
    }
    const { ids, changed } = net.paste(data, dx, dy);
    if (!ids.length) return;
    pick(ids);
    const first = net.devices.get(ids[0]);
    reveal(first.x, first.y);
    toast(`วาง ${ids.length} ชิ้นแล้ว${changed ? ` เปลี่ยน IP ที่ซ้ำให้ ${changed} เครื่อง` : ''}`, 'ok');
  }

  /** ลบทุกอย่างที่เลือกไว้ */
  function deletePicked() {
    if (state.picked.size > 1) {
      const ids = [...state.picked];
      for (const id of ids) {
        sim.forgetDevice(id);
        terminals.delete(id);
      }
      state.picked.clear();
      state.selected = null;
      net.removeDevices(ids);
      for (const dev of net.devices.values()) dev.macTable.clear();
    } else if (state.selected) deleteTarget(state.selected.kind, state.selected.id);
  }

  function renderSelection() {
    const { selected, picked } = state;
    const device = picked.size > 0;
    $('selection-bar').hidden = !selected && !clip;
    $('selection-text').textContent = picked.size > 1 ? `เลือก ${picked.size} ชิ้น` : '';
    $('sel-open').hidden = picked.size !== 1 && !(selected && selected.kind === 'link');
    for (const id of ['sel-duplicate', 'sel-copy']) $(id).hidden = !device;
    $('sel-paste').hidden = !clip;
    $('sel-delete').hidden = !selected;
  }

  $('sel-open').addEventListener('click', () => {
    if (state.selected) (state.selected.kind === 'link' ? openLinkDialog : openDeviceDialog)(state.selected.id);
  });
  $('sel-duplicate').addEventListener('click', duplicatePicked);
  $('sel-copy').addEventListener('click', copyPicked);
  $('sel-paste').addEventListener('click', pasteClip);
  $('sel-delete').addEventListener('click', deletePicked);
  window.addEventListener('storage', (e) => {
    if (e.key !== CLIP_KEY) return;
    readClip();
    renderSelection();
  });

  for (const button of document.querySelectorAll('.tool[data-tool]')) {
    button.addEventListener('click', () => {
      const { tool } = button.dataset;
      if (tool === 'area' && state.tool !== 'area') startAreaTool();
      else setTool(state.tool === tool ? 'select' : tool); // กดซ้ำเพื่อเลิกใช้
    });
  }
  $('btn-note').addEventListener('click', () => addDeviceAtCenter('note'));
  $('btn-audit').addEventListener('click', () => openAudit());
  $('btn-suite').addEventListener('click', () => appsView.openSuite());
  $('btn-subnet').addEventListener('click', () => openSubnet());
  $('btn-plan').addEventListener('click', () => openPlan());
  $('btn-site').addEventListener('click', () => siteView.open());
  /* ---------- รายการอุปกรณ์ในแท็บต่อผัง ---------- */
  const MENU_KEY = 'netlab.device-menu';

  function buildDeviceMenu() {
    const defs = canvas.querySelector('defs');
    for (const [key, model] of Object.entries(NL.MODELS)) {
      const symbol = svg('symbol', { id: 'ico-' + key, class: `flat tone-${model.tone}`, overflow: 'visible' }, defs);
      svg('circle', { r: 25, class: 'disc' }, symbol);
      svg('path', { d: model.icon, fill: 'none', stroke: '#fff', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, symbol);
    }
    for (const [group, title, types] of NL.MODEL_GROUPS) {
      const models = Object.keys(NL.MODELS).filter((key) => NL.MODELS[key].group === group);
      const grid = el('div', { className: 'device-grid' }, [...types, ...models].map(deviceItem));
      const head = el('button', { type: 'button' }, [title, el('span', { textContent: grid.children.length })]);
      const section = el('section', { className: 'device-group' }, [el('h3', {}, [head]), grid]);
      head.addEventListener('click', () => openGroup(section.classList.contains('open') ? null : section));
      $('device-list').append(section);
    }
    openGroup($('device-list').firstElementChild);
  }

  /** เปิดหมวดเดียว หมวดอื่นพับไว้ */
  function openGroup(section) {
    for (const group of $('device-list').children) {
      group.classList.toggle('open', group === section);
      group.querySelector('h3 button').setAttribute('aria-expanded', String(group === section));
    }
  }

  function deviceItem(key) {
    const model = NL.MODELS[key];
    const label = model ? model.label : key === 'ap' ? 'Wi-Fi AP' : NL.DEVICE_TYPES[key].label;
    const item = el('button', { type: 'button', className: 'device-item', draggable: true, title: model ? `${label}: ${model.about}` : label });
    item.dataset.type = key;
    item.dataset.words = `${label} ${model ? `${model.words} ${model.prefix} ${model.about}` : NL.TYPE_WORDS[key]}`.toLowerCase();
    // ในเมนูใช้เฉพาะเส้นของไอคอน ไม่เอาวงกลมและแสงรอบไอคอนที่ใช้บนผัง
    const icon = svg('svg', { viewBox: '-20 -18 40 36', 'aria-hidden': 'true', class: `tone-${model ? model.tone : key}` }, item);
    for (const part of $('ico-' + key).children) {
      if (part.tagName !== 'circle' || Number(part.getAttribute('r')) < 25) icon.append(part.cloneNode(true));
    }
    item.append(el('span', { textContent: label }));
    item.addEventListener('click', () => {
      const dev = addDeviceAtCenter(key);
      if (model) toast(`เพิ่ม ${dev.name} แล้ว: ${model.about}`, 'ok');
    });
    item.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', 'netlab:' + key);
      e.dataTransfer.effectAllowed = 'copy';
    });
    return item;
  }

  function filterDevices() {
    const words = $('device-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let found = 0;
    $('device-list').classList.toggle('searching', words.length > 0); // ตอนค้นหาแสดงทุกหมวดที่มีของตรงคำ
    for (const group of $('device-list').children) {
      let shown = 0;
      for (const item of group.querySelectorAll('.device-item')) {
        item.hidden = !words.every((word) => item.dataset.words.includes(word));
        if (!item.hidden) shown++;
      }
      group.hidden = !shown;
      found += shown;
    }
    $('device-note').textContent = found ? 'ลากไปวาง หรือคลิกเพื่อเพิ่ม' : 'ไม่พบอุปกรณ์นี้ ลองใช้คำอื่น';
  }

  /* ---------- ย่อและขยายแผงซ้าย ---------- */
  const phoneTall = window.matchMedia('(max-width: 860px) and (min-height: 561px)'); // แผงอยู่ใต้ผัง
  const narrow = window.matchMedia('(max-width: 860px)'); // แคบเกินกว่าจะเปิดแผงซ้ายและขวาพร้อมกัน
  const sideOpen = () => !document.body.classList.contains('side-folded');

  function showSide(open) {
    if (open && narrow.matches) showEvents(false);
    keepView(() => document.body.classList.toggle('side-folded', !open));
    const label = open ? 'ย่อแผงซ้าย' : 'ขยายแผงซ้าย';
    $('btn-devices').setAttribute('aria-expanded', String(open));
    $('btn-devices').setAttribute('aria-label', label);
    $('btn-devices').title = `${label} (E)`;
  }

  /** ผู้ใช้กดเอง: จำไว้เฉพาะจอกว้าง */
  function toggleSide() {
    const open = !sideOpen();
    if (!open && $('side-panel').contains(document.activeElement)) canvas.focus();
    showSide(open);
    if (menuPhone.matches) return;
    try {
      localStorage.setItem(MENU_KEY, open ? 'open' : 'closed');
    } catch (err) {
      console.warn('จำสถานะแผงซ้ายไม่ได้', err);
    }
  }

  buildDeviceMenu();
  try {
    if (!menuPhone.matches && localStorage.getItem(MENU_KEY) === 'closed') showSide(false);
  } catch (err) {
    console.warn('อ่านสถานะแผงซ้ายไม่ได้', err);
  }
  $('btn-devices').addEventListener('click', toggleSide);
  for (const work of WORKS) {
    $('work-' + work).addEventListener('click', () => {
      // แตะแท็บที่เปิดอยู่ซ้ำบนมือถือแนวตั้ง = ย่อหรือขยายแผง ซึ่งไม่มีปุ่มที่ขอบ
      if (document.body.dataset.work === work && phoneTall.matches) toggleSide();
      else if (!sideOpen()) showSide(true);
      showWork(work);
    });
  }
  $('work-tabs').addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const work = WORKS[(WORKS.indexOf(document.body.dataset.work) + step + WORKS.length) % WORKS.length];
    showWork(work);
    $('work-' + work).focus();
  });

  /* ---------- เมนูแล็บ ---------- */
  function showLabMenu(open) {
    $('lab-list').hidden = !open;
    $('btn-lab').setAttribute('aria-expanded', String(open));
  }
  $('btn-lab').addEventListener('click', () => showLabMenu($('lab-list').hidden));
  $('lab-list').addEventListener('click', (e) => e.target.closest('button') && showLabMenu(false));
  $('lab-menu').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('lab-list').hidden) return;
    e.stopPropagation();
    showLabMenu(false);
    $('btn-lab').focus();
  });
  $('lab-menu').addEventListener('focusout', (e) => {
    if (e.relatedTarget && !$('lab-menu').contains(e.relatedTarget)) showLabMenu(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!$('lab-menu').contains(e.target)) showLabMenu(false);
  }, true);
  document.addEventListener('netlab-theme', () => render()); // สีตัวอักษรของโน้ตไม่มีกระดาษขึ้นกับสีพื้น

  $('device-search').addEventListener('input', filterDevices);
  $('page-build').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    if ($('device-search').value) {
      $('device-search').value = '';
      filterDevices();
    } else canvas.focus();
  });
  $('stage').addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  $('stage').addEventListener('drop', (e) => {
    e.preventDefault();
    const type = e.dataTransfer.getData('text/plain').replace('netlab:', '');
    if (!Object.hasOwn(NL.DEVICE_TYPES, type) && !Object.hasOwn(NL.MODELS, type)) return;
    const p = toWorld(e.clientX, e.clientY);
    addDeviceAt(type, p.x, p.y);
  });

  $('zoom-in').addEventListener('click', () => zoomCenter(1.2));
  $('zoom-out').addEventListener('click', () => zoomCenter(1 / 1.2));
  $('zoom-fit').addEventListener('click', fitView);

  /* ------------------------------------------------------------------ */
  /* แอนิเมชันข้อมูลวิ่งตามสาย                                             */
  /* ------------------------------------------------------------------ */
  function kindVisible(kind) {
    const name = { RIP: 'routing', OSPF: 'routing', EIGRP: 'routing', BGP: 'routing', NDP: 'ipv6', ICMPV6: 'ipv6', DHCPV6: 'dhcp', ESP: 'vpn', GRE: 'vpn', CDP: 'routing', LLDP: 'routing', SSH: 'manage', TELNET: 'manage', SYSLOG: 'manage', NTP: 'manage', SNMP: 'manage', RADIUS: 'manage', TACACS: 'manage', TFTP: 'manage', CAPWAP: 'manage', EAPOL: 'manage', SMTP: 'apps', POP3: 'apps', FTP: 'apps' }[kind] || kind.toLowerCase();
    return $('filter-' + name).checked;
  }

  function hopDuration(mode) {
    if (mode === 'realtime') return 280;
    return [1800, 1300, 900, 550, 300][Number($('sim-speed').value) - 1];
  }

  sim.animate = (batch, mode) => new Promise((resolve) => {
    // แท็บที่ถูกซ่อนจะไม่เรียก requestAnimationFrame จึงข้ามแอนิเมชันไป
    if (document.hidden) {
      resolve();
      return;
    }
    const packets = [];
    for (const item of batch) {
      if (!kindVisible(item.frame.kind)) continue;
      const g = svg('g', { class: `packet ${item.frame.kind.toLowerCase()}${item.lost ? ' lost' : ''}` }, layerPackets);
      svg('rect', { x: -13, y: -9, width: 26, height: 18, rx: 3 }, g);
      svg('path', { d: 'M-12-7L0 2 12-7' }, g);
      packets.push({ g, item });
    }
    const duration = hopDuration(mode);
    const start = performance.now();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      for (const p of packets) p.g.remove();
      resolve();
    };
    const frame = (now) => {
      if (finished) return;
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      for (const p of packets) {
        const a = net.devices.get(p.item.from);
        const b = net.devices.get(p.item.to);
        if (!a || !b) {
          p.g.setAttribute('visibility', 'hidden');
          continue;
        }
        // เฟรมที่หายจะจางไปกลางสาย
        const at = p.item.lost ? Math.min(eased, 0.55) : eased;
        if (p.item.lost) p.g.setAttribute('opacity', String(Math.min(1, 2 - 2 * t)));
        p.g.setAttribute('transform', `translate(${a.x + (b.x - a.x) * at} ${a.y + (b.y - a.y) * at})`);
      }
      if (t < 1) requestAnimationFrame(frame);
      else finish();
    };
    requestAnimationFrame(frame);
    setTimeout(finish, duration + 400); // กันค้างเมื่อสลับแท็บระหว่างเล่น
  });

  function showBadge(result) {
    if (result.action !== 'accept' && result.action !== 'drop') return;
    if (!kindVisible(result.kind)) return;
    const dev = net.devices.get(result.devId);
    if (!dev) return;
    const g = svg('g', { class: 'badge ' + result.action, transform: `translate(${dev.x + 28} ${dev.y - 24})` }, layerPackets);
    svg('circle', { r: 11 }, g);
    svg('path', { d: result.action === 'accept' ? 'M-5 0l4 4 6-8' : 'M-4-4l8 8M4-4l-8 8' }, g);
    setTimeout(() => g.remove(), sim.mode === 'realtime' ? 700 : 1300);
  }

  /* ------------------------------------------------------------------ */
  /* แผงเหตุการณ์                                                         */
  /* ------------------------------------------------------------------ */
  function addEventRow(ev) {
    if (!kindVisible(ev.kind)) return;
    $('event-empty').hidden = true;
    const row = el('tr', {}, [
      el('td', { textContent: ev.tick }),
      el('td', { textContent: ev.from, title: ev.from }),
      el('td', { textContent: ev.to, title: ev.to }),
      el('td', { textContent: ev.kind + (ev.frame.tcp && ev.frame.tcp.retry ? ' ซ้ำ' : ''), className: 'k-' + ev.kind.toLowerCase() }),
      el('td', { textContent: ACTION_TEXT[ev.action], className: 'r-' + ev.action }),
    ]);
    row.dataset.n = ev.n;
    row.tabIndex = 0;
    row.addEventListener('click', () => showEvent(ev));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') showEvent(ev);
    });
    const body = $('event-body');
    body.append(row);
    while (body.children.length > 500) body.firstChild.remove();
    const scroll = $('event-scroll');
    scroll.scrollTop = scroll.scrollHeight;
  }

  function rebuildEvents() {
    $('event-body').replaceChildren();
    $('event-empty').hidden = false;
    for (const ev of sim.events.slice(-500)) addEventRow(ev);
  }

  function showEvent(ev) {
    state.activeEvent = ev.n;
    for (const row of $('event-body').children) row.classList.toggle('active', row.dataset.n === String(ev.n));
    const rows = NL.Layers.summary(ev);
    const list = el('dl');
    for (const [key, value] of rows) list.append(el('dt', { textContent: key }), el('dd', { textContent: value }));
    const box = $('event-detail');
    box.replaceChildren(
      el('h4', { textContent: `${ev.from} → ${ev.to}: ${ACTION_TEXT[ev.action]}` }),
      el('p', { className: 'note', textContent: ev.note }),
      smallButton('ดูตามชั้น OSI', () => appsView.openPacket(ev)),
      list
    );
    box.hidden = false;
    box.scrollTop = 0;
  }

  function updateSimState() {
    const simulation = sim.mode === 'simulation';
    $('sim-controls').hidden = !simulation;
    updatePanel();
    if (!simulation) return;
    const work = sim.hasWork();
    $('sim-step').disabled = !work || sim.busy || sim.playing;
    $('sim-drop').disabled = !sim.queue.length || sim.busy || sim.playing;
    $('sim-play').disabled = !work && !sim.playing;
    $('sim-play').textContent = sim.playing ? 'หยุด' : 'เล่นต่อเนื่อง';
    let text = 'ยังไม่มีข้อมูลรอส่ง เริ่มด้วยการ Ping';
    if (sim.queue.length) text = `มี ${sim.queue.length} เฟรมรอเดินทางในขั้นถัดไป`;
    else if (sim.waits.length) text = 'ไม่มีเฟรมวิ่งอยู่ ขั้นถัดไปจะข้ามเวลาไปจนหมดเวลารอคำตอบ';
    $('sim-state').textContent = text;
  }

  /** จอเล็กพับแผงเหตุการณ์ไว้ เพื่อให้ผังมีที่มากที่สุด (จอกว้างแสดงตลอด) */
  function showEvents(open) {
    if (open) foldEvents(false);
    if (open && narrow.matches && sideOpen()) showSide(false);
    if (document.body.classList.contains('events-open') !== open) keepView(() => document.body.classList.toggle('events-open', open));
    $('events-toggle').textContent = open ? 'ซ่อน' : 'แสดง';
    $('events-toggle').setAttribute('aria-expanded', String(open));
  }
  /* จอกว้าง: ปุ่มที่ขอบแผงย่อแผงไปด้านข้าง จอเล็กใช้ปุ่มแสดง/ซ่อนด้านบนแทน */
  const FOLD_KEY = 'netlab.events-panel';

  function foldEvents(folded) {
    if (document.body.classList.contains('events-folded') === folded) return;
    keepView(() => document.body.classList.toggle('events-folded', folded));
    const label = folded ? 'ขยาย' : 'ย่อ';
    $('events-fold').setAttribute('aria-expanded', String(!folded));
    $('events-fold').setAttribute('aria-label', `${label}แผงขวา`);
    $('events-fold').title = `${label}แผงขวา`;
  }

  $('events-fold').addEventListener('click', () => {
    if (menuPhone.matches) { // จอเตี้ย: แผงขวาปิดไว้ก่อน เปิดเมื่อเรียกใช้
      showEvents(!document.body.classList.contains('events-open'));
      return;
    }
    const folded = !document.body.classList.contains('events-folded');
    foldEvents(folded);
    try {
      localStorage.setItem(FOLD_KEY, folded ? 'folded' : 'open');
    } catch (err) {
      console.warn('จำสถานะแผงไม่ได้', err);
    }
  });
  try {
    foldEvents(localStorage.getItem(FOLD_KEY) === 'folded');
  } catch (err) {
    console.warn('อ่านสถานะแผงไม่ได้', err);
  }
  $('filter-toggle').addEventListener('click', () => {
    $('filters').hidden = !$('filters').hidden;
    $('filter-toggle').setAttribute('aria-expanded', String(!$('filters').hidden));
  });
  $('filters').addEventListener('change', () => {
    const boxes = [...$('filters').querySelectorAll('input')];
    const on = boxes.filter((box) => box.checked).length;
    $('filter-toggle').textContent = on === boxes.length ? 'กรอง' : `กรอง ${on}/${boxes.length}`;
  });
  $('events-toggle').addEventListener('click', () => showEvents(!document.body.classList.contains('events-open')));

  function setMode(mode) {
    if (mode === 'simulation') showEvents(true); // ปุ่ม “ขั้นถัดไป” อยู่ในแผงนี้
    sim.setMode(mode);
    for (const name of ['realtime', 'simulation']) {
      $('mode-' + name).classList.toggle('active', name === mode);
      $('mode-' + name).setAttribute('aria-pressed', String(name === mode));
    }
  }

  $('mode-realtime').addEventListener('click', () => setMode('realtime'));
  $('mode-simulation').addEventListener('click', () => setMode('simulation'));
  $('sim-step').addEventListener('click', () => sim.manualStep());
  $('sim-drop').addEventListener('click', () => sim.manualStep(true));
  $('sim-play').addEventListener('click', () => (sim.playing ? sim.pause() : sim.play()));
  $('sim-reset').addEventListener('click', () => {
    sim.reset(true);
    toast('ล้างรายการและตาราง ARP/MAC แล้ว');
  });
  for (const kind of ['arp', 'icmp', 'dhcp', 'dns', 'tcp', 'tls', 'http', 'ipv6', 'vpn', 'routing', 'manage', 'apps']) $('filter-' + kind).addEventListener('change', rebuildEvents);

  sim.on((type, data) => {
    if (type === 'event') addEventRow(data);
    else if (type === 'result') showBadge(data);
    else if (type === 'state') updateSimState();
    else if (type === 'warning') toast(data.text, 'error');
    else if (type === 'tables') refreshTables(data.devId);
    else if (type === 'reset') {
      state.activeEvent = null;
      $('event-detail').hidden = true;
      layerPackets.replaceChildren();
      rebuildEvents();
    }
  });

  /* ------------------------------------------------------------------ */
  /* หน้าต่างตั้งค่าอุปกรณ์                                                */
  /* ------------------------------------------------------------------ */
  const deviceDialog = $('device-dialog');
  const labsDialog = $('labs-dialog');
  const demoDialog = $('demo-dialog');
  const lessonsDialog = $('lessons-dialog');
  const roomsDialog = $('rooms-dialog');
  const classDialog = $('class-dialog');
  const keysDialog = $('keys-dialog');
  const linkDialog = $('link-dialog');
  const faultsDialog = $('faults-dialog');
  const toolsDialog = $('tools-dialog');

  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => button.closest('dialog').close());
  }
  for (const dialog of [deviceDialog, labsDialog, demoDialog, lessonsDialog, roomsDialog, keysDialog, linkDialog, faultsDialog, toolsDialog]) {
    dialog.addEventListener('close', () => document.body.append($('toasts')));
    dialog.addEventListener('pointerdown', (e) => {
      if (e.target === dialog) dialog.close();
    });
  }
  $('btn-keys').addEventListener('click', () => keysDialog.showModal());
  deviceDialog.addEventListener('close', () => {
    const left = openDevice && !deviceDialog.open && switchEdits.get(openDevice.id);
    const dev = left && net.devices.get(openDevice.id);
    if (dev && (Object.keys(left.sw).length || Object.keys(left.ports).length)) toast(`${dev.name} มีค่าที่แก้ไว้แต่ยังไม่ได้บันทึก เปิดอีกครั้งเพื่อบันทึก`);
    if (!deviceDialog.open) openDevice = null; // เหตุการณ์ปิดมาช้ากว่าการเปิดเครื่องถัดไปได้
  });

  /* ---------- สาย: ตรวจและเปลี่ยนคุณภาพ ---------- */
  let openLink = null; // id ของสายที่เปิดหน้าต่างอยู่
  linkDialog.addEventListener('close', () => {
    openLink = null;
  });

  const layer2 = NL.layer2Ui({ net, sim, el, toast, dropdown, checkbox, textInput, smallButton, alertLine, wideTable, portCell, portIssues, savePorts, refresh: renderDeviceDialog, closeDialog: () => deviceDialog.close() });

  const routingView = NL.routingUi({ net, el, toast, dropdown, smallButton, wideTable, gridForm, textInput, refresh: renderDeviceDialog });
  const wifiView = NL.wifiUi({ net, sim, el, toast, dropdown, smallButton, wideTable, gridForm, serviceToggle, hostProblem, cleanIp: (...a) => cleanIp(...a), refresh: renderDeviceDialog });
  const manageView = NL.manageUi({ net, sim, el, toast, dropdown, smallButton, wideTable, gridForm, serviceToggle, refresh: renderDeviceDialog });
  const appsView = NL.appsUi({
    net, sim, el, toast, dropdown, smallButton, wideTable, gridForm, serviceToggle, refresh: renderDeviceDialog, showTool, saveSoon: scheduleSave,
    actionText: ACTION_TEXT, targets: serviceTargets, isReadOnly: () => Boolean(watchOnly || (room && room.watch)),
  });

  const siteView = NL.siteUi({
    net, el, svg, toast, dropdown, smallButton, wideTable, gridForm, showTool, saveTextFile, openLink: openLinkDialog, undo: () => stepHistory('undo'),
    isReadOnly: () => Boolean(watchOnly || (room && room.watch)),
    openDevice: (id) => openDeviceDialog(id),
  });

  function openLinkDialog(id) {
    openLink = id;
    renderLinkDialog();
    if (openLink && !linkDialog.open) linkDialog.showModal();
  }

  function renderLinkDialog() {
    const link = net.links.get(openLink);
    if (!link || link.wireless) {
      openLink = null;
      if (linkDialog.open) linkDialog.close();
      return;
    }
    const ends = [link.a, link.b].map((x) => ({ dev: net.devices.get(x.dev), port: net.devices.get(x.dev).ports[x.port] }));
    $('ld-title').textContent = `สาย ${ends[0].dev.name} กับ ${ends[1].dev.name}`;
    const change = (loss) => {
      net.updateLink(link.id, loss);
      renderLinkDialog();
    };
    const quality = dropdown(NL.LOSS_LEVELS.map((x) => [String(x), LOSS_TEXT[x]]), link.loss, 'คุณภาพสาย');
    quality.id = 'link-loss';
    quality.addEventListener('change', () => change(Number(quality.value)));
    const renew = smallButton('เปลี่ยนสายใหม่', () => {
      change(0);
      toast('เปลี่ยนสายใหม่แล้ว', 'ok');
    });
    renew.id = 'link-renew';
    renew.disabled = !link.loss;
    const cable = layer2.cableState(link);
    const need = NL.Site.measure(net, link);
    const planned = need ? [el('p', { className: 'section-title', id: 'link-plan' }, [
      el('span', { textContent: `ตามแปลนอาคาร: ${need.length} เมตร (${need.how}) ` }),
      ...(need.length === (link.length || NL.L2.LENGTH) ? [] : [smallButton('ใช้ค่านี้', () => {
        NL.Site.applyLengths(net, [link.id]);
        renderLinkDialog();
      })]),
    ])] : [];
    $('ld-body').replaceChildren(
      dataTable(['ปลายสาย', 'พอร์ต'], ends.map((x) => [x.dev.name, x.port.name])),
      ...layer2.cablePart(link, renderLinkDialog),
      ...planned,
      el('p', { className: 'section-title' }, [el('span', { textContent: 'สถานะ: ' }), el('span', { id: 'cable-state', className: cable.bad ? 'tag warn' : 'tag', textContent: cable.text })]),
      el('p', { className: 'section-title' }, [el('span', { textContent: 'ผลตรวจสาย: ' }), el('span', { id: 'link-state', className: link.loss ? 'tag warn' : 'tag', textContent: LOSS_TEXT[link.loss] })]),
      el('div', { className: 'routing-row' }, [el('label', { htmlFor: 'link-loss', textContent: 'คุณภาพสาย' }), quality, renew]),
      el('p', { className: 'muted', textContent: 'สายที่ทิ้งข้อมูลบางส่วนใช้ดูว่า TCP ส่งซ้ำอย่างไร ส่วน Ping และ DNS ไม่มีการส่งซ้ำ จึงได้ Request timed out สายทองแดงใช้ได้ถึง 100 เมตร ไกลกว่านั้นใช้ไฟเบอร์ ซึ่งต่อได้กับ Switch, Router และ Media Converter' })
    );
  }

  // หน้าของ Routing รวมไว้ใต้แท็บเดียว
  const ROUTING_TABS = [['routes', 'ตาราง Routing'], ['rports', 'โปรโตคอลรายพอร์ต'], ['rshare', 'แลกและรวมเส้นทาง'], ['rpolicy', 'เส้นทางตามเงื่อนไข']];

  function tabsFor(dev) {
    const tabs = [['config', dev.area ? 'กรอบ' : dev.type === 'note' ? 'ข้อความ' : dev.type === 'switch' ? 'พอร์ต' : 'ตั้งค่า']];
    if (dev.type === 'server') tabs.push(['dhcp', 'DHCP'], ['dns', 'DNS'], ['web', 'เว็บ'], ['mail', 'อีเมล'], ['aaa', 'AAA'], ['inbox', 'บันทึกและเวลา'], ['files', 'ไฟล์'], ['wlc', 'ควบคุม AP']);
    if (dev.type === 'ap') tabs.push(['air', 'คลื่นและความปลอดภัย'], ['aplan', 'IP และตัวควบคุม']);
    if (NL.Wifi.isAirRouter(dev)) tabs.push(['air', 'Wi-Fi']);
    if (NL.Apps.hasEmail(dev)) tabs.push(['email', 'อีเมล']);
    if (NL.isHost(dev)) tabs.push(['ipv6', 'IPv6'], ['terminal', 'Command Prompt'], ['arp', 'ตาราง ARP']);
    if (dev.type === 'switch') tabs.push(['vlan', 'VLAN'], ['link', 'สายและความเร็ว'], ['power', 'PoE และเสียง'], ['stp', 'STP'], ['security', 'Port Security'], ['guard', 'กัน DHCP/ARP ปลอม'], ['storm', 'กันข้อมูลท่วม/RA'], ['near', 'เพื่อนบ้าน'], ['channel', 'EtherChannel'], ['layer3', 'Layer 3']);
    if (dev.type === 'switch' || dev.type === 'ap') tabs.push(['mac', 'ตาราง MAC']);
    if (dev.type === 'switch' && dev.layer3) tabs.push(...ROUTING_TABS, ['standby', 'Gateway สำรอง'], ['arp', 'ตาราง ARP']);
    if (dev.type === 'switch' || dev.type === 'router') tabs.splice(1, 0, ['terminal', 'คำสั่ง'], ['text', NL.Cli.savedState(dev) === 'changed' ? 'Config *' : 'Config']);
    if (dev.type === 'router') tabs.push(['link', 'สายและความเร็ว'], ['near', 'เพื่อนบ้าน'], ['subs', 'Sub-interface'], ...ROUTING_TABS, ['bgp', 'BGP'], ['standby', 'Gateway สำรอง'], ['acl', 'ACL'], ['zones', 'Firewall'], ['nat', 'NAT'], ['vpn', 'VPN'], ['gre', 'GRE Tunnel'], ['ipv6', 'IPv6'], ['arp', 'ตาราง ARP']);
    if (NL.Mgmt.isManaged(dev)) tabs.push(['users', 'ผู้ใช้และรหัส'], ['remote', 'เข้าจากเครื่องอื่น'], ['monitor', 'Syslog NTP SNMP'], ['logs', 'บันทึก']);
    return tabs;
  }

  const MANAGE_TABS = ['users', 'remote', 'monitor', 'logs'];
  const SERVER_MANAGE = ['aaa', 'inbox', 'files', 'wlc'];

  // แท็บของ Switch ที่ใช้คู่กันรวมไว้ในแท็บเดียว แล้วเลือกต่อด้วยแท็บย่อย (แท็บที่ไม่อยู่ในนี้แสดงเดี่ยว)
  const SWITCH_TABS = [
    ['พอร์ต', ['config', 'link', 'power']],
    ['VLAN', ['vlan']],
    ['STP', ['stp']],
    ['ความปลอดภัย', ['security', 'guard', 'storm']],
    ['คำสั่ง', ['terminal', 'text']],
    ['ดูแลเครื่อง', MANAGE_TABS],
    ['ตาราง MAC', ['mac']],
    ['ตาราง Routing', ROUTING_TABS.map(([key]) => key)],
    ['เพิ่มเติม', ['near', 'channel', 'layer3', 'standby', 'arp']],
  ];

  // แท็บของ Router ที่อยู่ใต้แท็บ ตั้งค่า
  const ROUTER_SETUP = ['config', 'link', 'near'];
  // แท็บแรกของกลุ่ม -> แท็บย่อยที่อยู่ด้วยกัน
  const ROUTER_JOINED = { routes: ROUTING_TABS.map(([key]) => key), vpn: ['vpn', 'gre'] };

  /** [ชื่อแท็บ, [[key, ชื่อแท็บย่อย], ...]] ของอุปกรณ์ */
  function tabGroups(dev) {
    const tabs = tabsFor(dev);
    if (dev.type === 'router') {
      const setup = tabs.filter(([key]) => ROUTER_SETUP.includes(key));
      const care = tabs.filter(([key]) => MANAGE_TABS.includes(key));
      const joined = Object.entries(ROUTER_JOINED).flatMap(([first, keys]) => keys.filter((key) => key !== first));
      const single = tabs.filter((tab) => !setup.includes(tab) && !care.includes(tab) && !joined.includes(tab[0]));
      return [[setup[0][1], setup], ...single.map((tab) => [tab[1], ROUTER_JOINED[tab[0]] ? tabs.filter(([key]) => ROUTER_JOINED[tab[0]].includes(key)) : [tab]]), ['ดูแลเครื่อง', care]];
    }
    if (dev.type === 'server') {
      const own = dev.model === 'wlc'; // เครื่องที่เป็นตัวควบคุมโดยเฉพาะ มีแท็บของตัวเอง
      const care = tabs.filter(([key]) => SERVER_MANAGE.includes(key) && !(own && key === 'wlc'));
      const list = tabs.filter((tab) => !care.includes(tab)).map((tab) => [tab[1], [tab]]);
      list.splice(5, 0, ['ดูแลเครือข่าย', care]); // ต่อจากแท็บอีเมล
      if (own) list.splice(1, 0, ...list.splice(list.findIndex(([, inside]) => inside[0][0] === 'wlc'), 1));
      return list;
    }
    if (dev.type !== 'switch') return tabs.map((tab) => [tab[1], [tab]]);
    return SWITCH_TABS.map(([label, keys]) => {
      const inside = tabs.filter(([key]) => keys.includes(key));
      return [label + (inside.some(([, text]) => text.endsWith('*')) ? ' *' : ''), inside];
    }).filter(([, inside]) => inside.length); // Routing มีเมื่อเปิด Layer 3
  }

  function openDeviceDialog(id) {
    openDevice = { id, tab: 'config' };
    renderDeviceDialog();
    if (!deviceDialog.open) deviceDialog.showModal();
    $('dd-body').scrollTop = 0; // หน้าต่างเดิมถูกใช้ซ้ำ จึงค้างตำแหน่งเลื่อนของเครื่องก่อนหน้า
  }

  function renderDeviceDialog() {
    if (!openDevice) return;
    const dev = net.devices.get(openDevice.id);
    if (!dev) {
      deviceDialog.close();
      return;
    }
    $('dd-title').textContent = dev.area ? 'กรอบพื้นที่' : dev.type === 'note' ? 'โน้ตบนผัง' : `${dev.name} (${NL.kindLabel(dev)})`;
    const body = $('dd-body');
    const tabs = $('dd-tabs');
    tabs.replaceChildren();
    if (!tabsFor(dev).some(([key]) => key === openDevice.tab)) openDevice.tab = 'config'; // แท็บหายไปเพราะปิดความสามารถนั้น
    const tabButton = (label, active, key) => {
      const button = el('button', { type: 'button', textContent: label, className: active ? 'active' : '' });
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(active));
      button.addEventListener('click', () => {
        openDevice.tab = key;
        renderDeviceDialog();
        body.scrollTop = 0;
      });
      return button;
    };
    const sub = $('dd-sub');
    sub.hidden = true;
    sub.replaceChildren();
    for (const [label, inside] of tabGroups(dev)) {
      const active = inside.some(([key]) => key === openDevice.tab);
      tabs.append(tabButton(label, active, inside[0][0]));
      if (!active || inside.length < 2) continue;
      sub.hidden = false;
      sub.setAttribute('aria-label', label);
      sub.append(...inside.map(([key, text]) => tabButton(text, key === openDevice.tab, key)));
    }
    body.replaceChildren();
    deviceDialog.classList.toggle('wide', dev.type === 'server' || dev.type === 'ap' || (dev.type === 'note' && !dev.area));
    deviceDialog.classList.toggle('widest', dev.type === 'switch' || dev.type === 'router');
    const views = {
      config: dev.type === 'note' ? renderNoteConfig : dev.type === 'router' ? renderRouterConfig : dev.type === 'switch' ? renderSwitchConfig : renderConfig,
      subs: renderSubs,
      vlan: renderVlans,
      security: renderSecurity,
      guard: renderGuard,
      link: layer2.renderLink,
      power: layer2.renderPower,
      stp: layer2.renderStp,
      storm: layer2.renderStorm,
      near: layer2.renderNear,
      zones: renderZones,
      vpn: renderVpn,
      channel: renderChannel,
      layer3: renderLayer3,
      routes: renderRoutes,
      rports: routingView.renderPorts,
      rshare: routingView.renderShare,
      rpolicy: routingView.renderPolicy,
      gre: routingView.renderGre,
      standby: renderStandby,
      bgp: renderBgp,
      ipv6: NL.isHost(dev) ? renderHostV6 : renderRouterV6,
      acl: renderAcl,
      nat: renderNat,
      dhcp: renderDhcp,
      dns: renderDns,
      web: renderWeb,
      users: manageView.renderUsers,
      remote: manageView.renderRemote,
      monitor: manageView.renderMonitor,
      logs: manageView.renderLogs,
      aaa: manageView.renderAaa,
      inbox: manageView.renderInbox,
      files: manageView.renderFiles,
      mail: appsView.renderMailServer,
      email: appsView.renderEmail,
      air: wifiView.renderAir,
      aplan: wifiView.renderApManage,
      wlc: wifiView.renderController,
      terminal: renderTerminal,
      text: renderConfigText,
    };
    (views[openDevice.tab] || renderTable)(dev, body);
  }

  function field(form, label, name, value, mono) {
    const input = el('input', { name, id: 'f-' + name, value, autocomplete: 'off', spellcheck: false, className: mono ? 'mono' : '' });
    form.append(el('label', { htmlFor: 'f-' + name, textContent: label }), input);
    return input;
  }

  function choice(name, options, value) {
    const row = el('div', { className: 'choice' });
    for (const [key, label] of options) {
      row.append(el('label', {}, [el('input', { type: 'radio', name, value: key, checked: key === value }), label]));
    }
    return row;
  }

  function dropdown(options, value, label) {
    const select = el('select', {}, options.map(([key, text]) => el('option', { value: key, textContent: text })));
    select.value = String(value);
    select.setAttribute('aria-label', label);
    return select;
  }

  function alertLine() {
    const error = el('div', { className: 'form-error' });
    error.setAttribute('role', 'alert');
    return error;
  }

  const cleanIp = (value) => (value ? NL.ipToStr(NL.parseIp(value)) : '');

  /** ตรวจชุดค่า IP ของเครื่อง คืนข้อความผิดพลาด หรือ null */
  function hostProblem(v) {
    if (!NL.isValidMask(v.mask)) return 'Subnet Mask ไม่ถูกต้อง (ตัวอย่าง 255.255.255.0)';
    const problem = v.ip ? NL.validateHostIp(v.ip, v.mask) : null;
    if (problem) return problem;
    if (v.gateway && NL.parseIp(v.gateway) === null) return 'Default Gateway ไม่ถูกต้อง';
    if (v.gateway && v.ip && !NL.sameSubnet(v.ip, v.gateway, v.mask)) return 'Default Gateway ต้องอยู่วงเดียวกับ IP ของเครื่องนี้';
    if (v.dns && NL.parseIp(v.dns) === null) return 'DNS Server ต้องเป็น IP (ตัวอย่าง 192.168.1.10)';
    return null;
  }

  const AREA_NAME = 60;

  /** แถวจุดสีให้เลือก พร้อมช่องเลือกสีเอง  options: [[ค่า, ชื่อ, สี, คลาสเสริม]] */
  function swatches(name, legend, options, value, onPick) {
    const own = !options.some(([key]) => key === value);
    const dot = (key, label, color, extra) => {
      const input = el('input', { type: 'radio', name, value: key, checked: key === value });
      input.setAttribute('aria-label', label);
      const item = el('label', { className: `swatch ${extra || ''}`, title: label }, [input]);
      if (color) item.style.setProperty('--swatch', color);
      return item;
    };
    const start = own ? value : '#7c5cff';
    const radio = el('input', { type: 'radio', name, value: start, checked: own });
    radio.setAttribute('aria-label', 'สีที่เลือกเอง');
    const picker = el('input', { type: 'color', value: start });
    picker.setAttribute('aria-label', `${legend} เลือกเอง`);
    picker.addEventListener('input', () => {
      radio.value = picker.value;
      radio.checked = true;
      onPick();
    });
    const group = el('fieldset', { className: 'group' }, [
      el('legend', { textContent: legend }),
      el('div', { className: 'swatches' }, [
        ...options.map((x) => dot(...x)),
        el('label', { className: 'swatch own', title: 'เลือกสีเอง' }, [radio, picker, el('span', { textContent: 'เลือกเอง' })]),
      ]),
    ]);
    group.addEventListener('change', onPick);
    return {
      group,
      get: () => group.querySelector('input[type="radio"]:checked').value,
      set: (key) => {
        if (!options.some(([value]) => value === key)) {
          radio.value = key;
          picker.value = key;
        }
        [...group.querySelectorAll('input[type="radio"]')].find((input) => input.value === key).checked = true;
      },
    };
  }

  const NOTE_SIZES = [[12, 'เล็ก 12'], [14, 'ปกติ 14'], [18, 'ใหญ่ขึ้น 18'], [24, 'ใหญ่ 24'], [32, 'หัวข้อ 32'], [44, 'ใหญ่มาก 44'], [60, 'ป้าย 60']];
  const NOTE_WIDTHS = [[140, 'แคบ'], [180, 'ปกติ'], [260, 'กว้าง'], [380, 'กว้างมาก'], [560, 'เต็มแถว']];
  const NOTE_INKS = [['#2a1b4a', 'ม่วงเข้ม'], ['#000000', 'ดำ'], ['#ffffff', 'ขาว'], ['#c21f3a', 'แดง'], ['#b4500a', 'ส้มเข้ม'], ['#17723a', 'เขียว'], ['#1652b8', 'น้ำเงิน'], ['#8a2bb8', 'ม่วง'], ['#ffd58a', 'ทอง']];
  const NOTE_PRESETS = [
    ['หัวข้อ', 'clear', { font: 'fahkwang', size: 32, width: 380, align: 'center', bold: true }],
    ['คำเตือน', 'red', { size: 18, bold: true, ink: '#8a1027' }],
    ['ลายมือ', 'yellow', { font: 'mali', size: 18, bold: true }],
    ['คำสั่ง', 'dark', { font: 'mono', width: 260, ink: '#b8f5c4' }],
    ['ปกติ', 'yellow', {}],
  ];

  /** ฟอร์มกรอบพื้นที่: ชื่อและสี */
  function renderAreaConfig(dev, body) {
    const input = el('input', { type: 'text', id: 'f-note', value: dev.text, maxLength: AREA_NAME, autofocus: true, autocomplete: 'off', placeholder: 'เช่น แผนกบัญชี VLAN 10' });
    const colors = swatches('note-color', 'สีกรอบ', Object.entries(NOTE_PAPERS).filter(([key]) => key !== 'clear').map(([key, [label, , color]]) => [key, label, color]), dev.color, () => {});
    const form = el('form', { className: 'note-form' }, [
      el('label', { htmlFor: 'f-note', textContent: `ชื่อกรอบ (ไม่เกิน ${AREA_NAME} ตัวอักษร)` }), input, colors.group,
      el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }),
      el('p', { className: 'muted', textContent: 'ลากขอบหรือชื่อเพื่อย้ายกรอบพร้อมของข้างใน ลากมุมเพื่อปรับขนาด' }),
    ]);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      net.updateDevice(dev.id, { text: input.value.trim(), color: colors.get() });
      deviceDialog.close();
    });
    body.append(form);
  }

  function renderNoteConfig(dev, body) {
    if (dev.area) {
      renderAreaConfig(dev, body);
      return;
    }
    const look = lookOf(dev);
    const input = el('textarea', { id: 'f-note', value: dev.text, maxLength: NL.NOTE_LIMIT, rows: 4, autofocus: true });
    const paperNode = el('div', { className: 'note-text' });
    const preview = el('div', { className: 'note-preview' }, [paperNode]);
    preview.setAttribute('role', 'img');
    preview.setAttribute('aria-label', 'ตัวอย่างโน้ต');
    const warning = el('p', { id: 'note-contrast' });
    warning.setAttribute('role', 'status');

    const papers = swatches('note-color', 'สีกระดาษ', Object.entries(NOTE_PAPERS).map(([key, [label, color]]) => [key, label, key === 'clear' ? '' : color, key === 'clear' ? 'none' : '']), dev.color, () => show());
    const inks = swatches('note-ink', 'สีตัวอักษร', [['', 'อัตโนมัติ ตามสีกระดาษ', '', 'auto'], ...NOTE_INKS.map(([key, label]) => [key, label, key])], look.ink, () => show());

    const selects = {};
    const pick = (key, label, options) => {
      // ค่าที่มาจากไฟล์อาจไม่อยู่ในรายการ จึงเพิ่มให้เลือกคงเดิมได้
      const all = options.some(([value]) => value === look[key]) ? options : [...options, [look[key], String(look[key])]];
      const select = dropdown(all, look[key], label);
      select.id = `f-note-${key}`;
      select.addEventListener('change', () => {
        look[key] = key === 'font' ? select.value : Number(select.value);
        show();
      });
      selects[key] = select;
      return el('label', {}, [label, select]);
    };
    const fonts = pick('font', 'ฟอนต์', Object.entries(NOTE_FONTS).map(([key, [name, use]]) => [key, `${name} (${use})`]));
    for (const option of selects.font.options) option.style.fontFamily = NOTE_FONTS[option.value][2];

    const buttons = [];
    const press = (content, label, isOn, action) => {
      const button = el('button', { type: 'button', title: label }, [content]);
      button.setAttribute('aria-label', label);
      button.addEventListener('click', () => {
        action();
        show();
      });
      buttons.push([button, isOn]);
      return button;
    };
    const toggle = (key, tag, letter, label) => press(el(tag, { textContent: letter }), label, () => look[key], () => {
      look[key] = !look[key];
    });
    const align = (key, path, label) => {
      const icon = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
      svg('path', { d: path }, icon);
      return press(icon, label, () => look.align === key, () => {
        look.align = key;
      });
    };

    const presets = NOTE_PRESETS.map(([label, color, values]) => smallButton(label, () => {
      Object.assign(look, NL.NOTE_DEFAULT, values);
      for (const [key, select] of Object.entries(selects)) select.value = String(look[key]);
      papers.set(color);
      inks.set(look.ink);
      show();
    }));

    function show() {
      look.ink = inks.get();
      const paper = paperOf(papers.get());
      paperNode.textContent = input.value.trim() || 'ตัวอย่างข้อความ 192.168.1.1';
      styleNote(paperNode, look, paper);
      paperNode.style.width = `${look.width}px`;
      paperNode.style.background = paper;
      for (const [button, isOn] of buttons) button.setAttribute('aria-pressed', String(isOn()));
      const [a, b] = [luminance(look.ink || inkOn(paper)), luminance(paper === 'transparent' ? groundColor() : paper)];
      warning.textContent = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 3 ? 'สีตัวอักษรใกล้กับสีพื้น อาจอ่านยาก' : '';
    }

    const form = el('form', { className: 'note-form full' }, [
      el('div', { className: 'note-write' }, [
        el('label', { htmlFor: 'f-note', textContent: `ข้อความ (ไม่เกิน ${NL.NOTE_LIMIT} ตัวอักษร)` }), input, preview,
      ]),
      el('div', { className: 'note-options' }, [
        el('fieldset', { className: 'group' }, [el('legend', { textContent: 'แบบสำเร็จรูป' }), el('div', { className: 'line', id: 'note-presets' }, presets)]),
        el('div', { className: 'selects' }, [fonts, pick('size', 'ขนาดตัวอักษร', NOTE_SIZES), pick('width', 'ความกว้างโน้ต', NOTE_WIDTHS)]),
        el('div', { className: 'line' }, [
          toggle('bold', 'b', 'B', 'ตัวหนา'), toggle('italic', 'i', 'I', 'ตัวเอียง'), toggle('underline', 'u', 'U', 'ขีดเส้นใต้'),
          align('left', 'M4 6h16M4 12h10M4 18h13', 'ชิดซ้าย'), align('center', 'M4 6h16M7 12h10M5.500 18h13', 'กึ่งกลาง'), align('right', 'M4 6h16M10 12h10M7 18h13', 'ชิดขวา'),
        ]),
        papers.group, inks.group,
      ]),
      el('div', { className: 'note-save' }, [el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }), warning]),
    ]);
    input.addEventListener('input', show);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      look.ink = inks.get();
      net.updateDevice(dev.id, { text: input.value.trim(), color: papers.get(), look: NL.noteLook(look) });
      deviceDialog.close();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    show();
    body.append(form);
  }

  /** ตั้งค่า PC, Laptop, Server, Hub และ Access Point */
  function renderConfig(dev, body) {
    const isHost = NL.isHost(dev);
    const form = el('form', { className: 'form', noValidate: true });
    const name = field(form, 'ชื่ออุปกรณ์', 'name', dev.name);
    name.maxLength = 24;
    const inputs = {};
    let more = null; // ช่องเพิ่มของเครื่องที่ใช้ Wi-Fi

    if (dev.type === 'ap' || dev.type === 'laptop') {
      const wifi = dev.type === 'ap' ? dev : dev.wifi;
      inputs.ssid = field(form, 'ชื่อ Wi-Fi (SSID)', 'ssid', wifi.ssid);
      inputs.ssid.maxLength = 32;
      inputs.password = field(form, 'รหัสผ่าน Wi-Fi', 'password', wifi.password);
      inputs.password.maxLength = 63;
      if (dev.type === 'ap') {
        inputs.password.placeholder = 'เว้นว่างไว้ถ้าไม่ใช้รหัสผ่าน';
        const { login } = NL.Wifi.SECURITY[NL.Wifi.securityOf(dev)];
        inputs.ssid.disabled = Boolean(dev.wlc);
        inputs.password.disabled = Boolean(dev.wlc || login);
        if (login) inputs.password.placeholder = 'ใช้ชื่อผู้ใช้รายคนด้วย 802.1X';
        if (dev.wlc) form.append(el('p', { className: 'muted span-all', textContent: `ชื่อและรหัสมาจากตัวควบคุม ${dev.wlc}` }));
      } else {
        const names = [...new Set(net.apsInRange(dev).map((x) => x.ap.ssid).filter(Boolean))];
        inputs.ssid.setAttribute('list', 'ssid-list');
        form.append(el('datalist', { id: 'ssid-list' }, names.map((value) => el('option', { value }))));
        more = wifiView.clientFields(dev, form, field, inputs.ssid);
      }
    }

    let mode = null;
    if (isHost) {
      if (dev.type !== 'server') {
        mode = choice('ipmode', [['static', 'ตั้ง IP เอง'], ['dhcp', 'รับ IP อัตโนมัติ (DHCP)']], dev.dhcp ? 'dhcp' : 'static');
        form.append(mode);
      }
      inputs.ip = field(form, 'IP Address', 'ip', dev.ip, true);
      inputs.ip.placeholder = '192.168.1.10';
      inputs.mask = field(form, 'Subnet Mask', 'mask', dev.mask, true);
      inputs.gateway = field(form, 'Default Gateway', 'gateway', dev.gateway, true);
      inputs.gateway.placeholder = 'ไม่จำเป็นถ้าอยู่วงเดียวกัน';
      inputs.dns = field(form, 'DNS Server', 'dns', dev.dns, true);
      inputs.dns.placeholder = 'ใส่ IP ของ DNS Server ถ้ามี';
      form.append(el('span', { textContent: 'MAC Address' }), el('output', { textContent: dev.ports[0].mac }));
    }
    const wantsDhcp = () => Boolean(mode && mode.querySelector('input:checked').value === 'dhcp');
    const lock = () => {
      for (const key of ['ip', 'mask', 'gateway', 'dns']) inputs[key].disabled = wantsDhcp();
    };
    if (mode) {
      mode.addEventListener('change', lock);
      lock();
    }

    if (NL.isPhone(dev)) form.append(el('span', { textContent: 'Voice VLAN' }), el('output', { textContent: dev.voiceVlan ? String(dev.voiceVlan) : 'ไม่ได้ใช้ (Switch เป็นคนบอกผ่าน CDP หรือ LLDP)' }));
    const power = NL.L2.wattsOf(dev) ? layer2.powerPick(dev) : null;
    if (power) form.append(el('label', { htmlFor: 'f-power', textContent: 'แหล่งจ่ายไฟ' }), power);
    if (dev.dark) form.append(el('span', { textContent: 'สถานะไฟ' }), el('div', {}, [el('span', { className: 'tag warn', textContent: `ไม่มีไฟ: ${dev.dark}` })]));
    const error = alertLine();
    form.append(error, el('div', { className: 'form-actions' }, [el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' })]));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const patch = { name: name.value.trim() };
      if (power) patch.power = power.value;
      if (!patch.name) {
        error.textContent = 'กรุณาใส่ชื่ออุปกรณ์';
        return;
      }
      if (inputs.ssid) {
        const wifi = { ssid: inputs.ssid.value.trim(), password: inputs.password.value };
        if (dev.type === 'ap') {
          // รหัสกับแบบความปลอดภัยต้องไปด้วยกัน: ใส่รหัส = อย่างน้อย WPA2 ลบรหัส = เปิด
          const { secret } = NL.Wifi.SECURITY[dev.security];
          const security = secret && !wifi.password ? 'open' : dev.security === 'open' && wifi.password ? 'wpa2' : dev.security;
          const problem = NL.Wifi.problem({ ...wifi, security, radio: dev.radio });
          if (problem) {
            error.textContent = problem;
            return;
          }
          if (!dev.wlc) Object.assign(patch, wifi, { security });
        } else patch.wifi = { ...wifi, ...more.read() };
      }
      let renew = false;
      if (isHost) {
        const dhcp = wantsDhcp();
        if (dhcp) {
          // เครื่องที่ยังไม่มี IP จาก DHCP ให้เริ่มขอใหม่
          renew = !dev.dhcp || !dev.dhcpServer;
          if (renew) Object.assign(patch, { ip: '', mask: '255.255.255.0', gateway: '', dns: '', dhcpServer: '' });
        } else {
          const values = {};
          for (const key of ['ip', 'mask', 'gateway', 'dns']) values[key] = inputs[key].value.trim();
          const problem = hostProblem(values);
          if (problem) {
            error.textContent = problem;
            return;
          }
          // เขียน IP ให้เป็นรูปแบบมาตรฐาน เช่น 192.168.001.001 เป็น 192.168.1.1
          for (const key of Object.keys(values)) patch[key] = cleanIp(values[key]);
          patch.dhcpServer = '';
          const twin = patch.ip && net.ownerOfIp(patch.ip, dev.id);
          if (twin) toast(`IP ${patch.ip} ซ้ำกับ ${twin.name}`, 'error');
        }
        patch.dhcp = dhcp;
        if (patch.ip !== undefined && (patch.ip !== dev.ip || patch.mask !== dev.mask)) {
          // IP เปลี่ยน ตาราง ARP ที่จำไว้ใช้ไม่ได้แล้ว
          for (const d of net.devices.values()) d.arp.clear();
        }
      }
      if (renew) dev.dhcpTried = null; // autoDhcp จะเริ่มขอ IP ให้เมื่อบันทึกค่า
      net.updateDevice(dev.id, patch);
      deviceDialog.close();
      const status = dev.type === 'laptop' ? net.wifiStatus(dev) : null;
      if (status && !status.ok) toast(`${dev.name}: ${status.text}`, status.wait ? undefined : 'error');
      else toast(`บันทึกค่า ${patch.name} แล้ว`, 'ok');
    });
    body.append(form);

    if (dev.type !== 'laptop') {
      body.append(el('h4', { className: 'section-title', textContent: 'พอร์ต' }));
      body.append(dataTable(['พอร์ต', 'ต่อกับ'], dev.ports.map((port, index) => [port.name, peerName(dev, index)])));
    }
    setTimeout(() => (inputs.ip && !inputs.ip.disabled ? inputs.ip : inputs.ssid || name).focus(), 0);
  }

  /** จำนวนเครื่องที่เกาะพอร์ต Wi-Fi ของ Router */
  function airCount(dev) {
    const count = net.airLinks(dev).length;
    return count ? `${count} เครื่อง` : 'ว่าง';
  }

  function peerName(dev, index) {
    if (dev.ports[index].radio) return airCount(dev);
    const peer = net.peer(dev.id, index);
    return peer ? `${peer.dev.name} (${peer.dev.ports[peer.port].name})` : 'ว่าง';
  }

  /** ตารางที่มีช่องกรอกหรือปุ่มอยู่ในเซลล์ */
  function nodeTable(headers, rows) {
    const cell = (value) => (value instanceof Node ? el('td', {}, [value]) : el('td', { className: 'mono', textContent: value }));
    return el('table', { className: 'data-table' }, [
      el('thead', {}, [el('tr', {}, headers.map((h) => el('th', { textContent: h })))]),
      el('tbody', {}, rows.map((cells) => el('tr', {}, cells.map(cell)))),
    ]);
  }

  /** ตารางกว้างเลื่อนแนวนอนได้บนจอแคบ */
  function wideTable(headers, rows) {
    return el('div', { className: 'table-scroll' }, [nodeTable(headers, rows)]);
  }

  function checkbox(checked, label, id) {
    const input = el('input', { type: 'checkbox', checked, id: id || '' });
    input.setAttribute('aria-label', label);
    return input;
  }

  function textInput(value, label, extra) {
    const input = el('input', { value, autocomplete: 'off', spellcheck: false, ...extra });
    input.setAttribute('aria-label', label);
    return input;
  }

  /** ชื่อพอร์ตและปลายทางในช่องเดียว */
  function portCell(dev, index) {
    const peer = net.peer(dev.id, index);
    return el('span', { className: 'port-cell', title: 'MAC ' + dev.ports[index].mac }, [
      el('strong', { textContent: dev.ports[index].name }),
      el('small', { textContent: dev.ports[index].radio ? airCount(dev) : peer ? `${peer.dev.name}` : 'ว่าง', title: peer ? `${peer.dev.name} (${peer.dev.ports[peer.port].name})` : '' }),
    ]);
  }

  /** รายการพอร์ตที่มีปัญหา พร้อมปุ่มเปิดพอร์ตที่ Port Security ปิดไว้ */
  function portIssues(dev) {
    const rows = dev.ports.map((port, index) => [port, net.portIssue(dev, index)]).filter(([port, text]) => text && !port.off);
    if (!rows.length) return [];
    return [el('ul', { className: 'port-issues' }, rows.map(([port, text]) => el('li', {}, [
      el('span', { textContent: `${port.name}: ${text}` }),
      ...(port.guard && port.guard.tripped ? [smallButton('เปิดพอร์ตใหม่', () => {
        net.resetGuard(port);
        net.updateDevice(dev.id, {});
        renderDeviceDialog();
      })] : []),
    ])))];
  }

  /** ค่าของพอร์ตเปลี่ยนแล้ว MAC ที่เคยเรียนรู้อาจอยู่ผิดที่ */
  function savePorts(dev, patch) {
    for (const d of net.devices.values()) d.macTable.clear();
    net.updateDevice(dev.id, patch || {});
  }

  function smallButton(text, onClick, danger) {
    const button = el('button', { type: 'button', textContent: text, className: danger ? 'danger' : '' });
    button.addEventListener('click', onClick);
    return button;
  }

  function serviceToggle(label, service, dev) {
    const input = el('input', { type: 'checkbox', checked: service.on });
    input.addEventListener('change', () => {
      service.on = input.checked;
      net.updateDevice(dev.id, {});
      renderDeviceDialog();
    });
    return el('label', { className: 'check-row' }, [input, label]);
  }

  function gridForm(fields, submitText, onSubmit) {
    const form = el('form', { className: 'grid-form', noValidate: true });
    const inputs = {};
    for (const [key, label, placeholder, node] of fields) {
      inputs[key] = node || el('input', { placeholder: placeholder || '', autocomplete: 'off', spellcheck: false });
      inputs[key].name = key;
      form.append(el('label', {}, [label, inputs[key]]));
    }
    form.append(el('button', { type: 'submit', className: 'primary', textContent: submitText }));
    const error = alertLine();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = Object.fromEntries(Object.entries(inputs).map(([key, node]) => [key, node.value.trim()]));
      error.textContent = onSubmit(values) || '';
    });
    return [form, error];
  }

  /* ---------- Switch: หน้าตู้ ตั้งค่าพอร์ต VLAN และ STP ---------- */
  // ค่าที่แก้แต่ยังไม่ได้บันทึก เก็บเฉพาะช่องที่ต่างจากค่าจริง: id -> { sw: {}, ports: { ลำดับพอร์ต: {} } }
  // ปิดหน้าต่างหรือสลับแท็บแล้วยังอยู่ และไม่ทับค่าที่คนอื่นในห้องแก้ในช่องอื่น
  const switchEdits = new Map();
  const VLAN_TONES = ['pc', 'server', 'switch', 'router', 'ap', 'smart', 'laptop', 'hub'];
  const JACK = {
    hole: '<path class="hole" d="M3 33V10h9V3h18v7h9v23z"/>',
    off: '<path class="cross" d="M14 15l14 13M28 15L14 28"/>',
    trunk: '<path class="fill" d="M9 16h24v3H9zM9 21h24v3H9zM9 26h24v3H9z"/>',
    access: '<path class="fill" d="M9 16h24v13H9z"/>',
  };

  function renderSwitchConfig(dev, body) {
    const edits = switchEdits.get(dev.id) || { sw: {}, ports: {} };
    switchEdits.set(dev.id, edits);
    if (!openDevice.ports) openDevice.ports = new Set([0]);
    const selected = openDevice.ports;
    const roles = { root: 'Root', designated: 'Designated', blocked: 'ปิดกันวน' };
    const valid = (v) => Number.isInteger(v) && v >= 1 && v <= 4094;

    const portNow = (i) => {
      const { off, mode, vlan, native, allowed, desc } = dev.ports[i];
      return { off, mode, vlan, native, allowed, desc, ...edits.ports[i] };
    };
    const picked = () => [...selected].sort((a, b) => a - b);
    /** ค่าที่พอร์ตที่เลือกมีเหมือนกัน หรือ undefined ถ้าต่างกัน */
    const same = (key) => {
      const values = picked().map((i) => portNow(i)[key]);
      return values.length && values.every((v) => v === values[0]) ? values[0] : undefined;
    };
    const editPorts = (key, value) => {
      for (const i of picked()) {
        const patch = { ...edits.ports[i], [key]: value };
        if (value === dev.ports[i][key]) delete patch[key];
        if (Object.keys(patch).length) edits.ports[i] = patch;
        else delete edits.ports[i];
      }
      error.textContent = '';
      paint();
    };
    const editSwitch = (key, value) => {
      if (value === dev[key]) delete edits.sw[key];
      else edits.sw[key] = value;
      error.textContent = '';
      paint();
    };
    const nameOf = (vlan) => (dev.vlans.find((x) => x.vlan === vlan) || { name: vlan === 1 ? 'ค่าเริ่มต้น' : '' }).name;
    const vlanList = () => [...new Set([1, ...dev.vlans.map((x) => x.vlan), ...dev.ports.map((p) => p.vlan), ...dev.ports.map((p, i) => portNow(i).vlan)])].filter(valid).sort((a, b) => a - b);
    const vlanTone = (vlan) => `var(--t-${VLAN_TONES[Math.max(0, vlanList().indexOf(vlan)) % VLAN_TONES.length]})`;
    const peerName = (i) => {
      const peer = net.peer(dev.id, i);
      return peer ? peer.dev.name : '';
    };

    /* ชื่อและ STP ของทั้งเครื่อง */
    const form = el('form', { className: 'switch-form', noValidate: true });
    const name = textInput(edits.sw.name ?? dev.name, 'ชื่ออุปกรณ์', { id: 'f-name', maxLength: 24 });
    name.addEventListener('input', () => editSwitch('name', name.value.trim()));
    const stp = checkbox(edits.sw.stp ?? dev.stp, 'กันสายวน (STP)', 'f-stp');
    stp.addEventListener('change', () => editSwitch('stp', stp.checked));
    const priorities = Array.from({ length: 16 }, (_, i) => [String(i * 4096), String(i * 4096)]);
    if (!priorities.some(([value]) => value === String(dev.priority))) priorities.push([String(dev.priority), String(dev.priority)]);
    const priority = dropdown(priorities, edits.sw.priority ?? dev.priority, 'STP Priority');
    priority.id = 'f-priority';
    priority.addEventListener('change', () => editSwitch('priority', Number(priority.value)));
    form.append(el('div', { className: 'switch-row' }, [
      name,
      el('label', { className: 'choice-inline' }, [stp, ' กันสายวน (STP)']),
      el('label', { className: 'choice-inline' }, [el('span', { className: 'muted', textContent: 'Priority ' }), priority]),
      ...(dev.isRoot ? [el('span', { className: 'tag', textContent: 'เป็น Root Bridge' })] : []),
    ]));

    /* หน้าตู้: สร้างปุ่มครั้งเดียวแล้ววาดทับใน paint() โฟกัสจึงไม่หลุด */
    const jacks = dev.ports.map((port, i) => {
      const jack = el('button', { type: 'button', className: 'jack', id: 'jack-' + i });
      jack.addEventListener('click', (e) => {
        if (openDevice.many || e.ctrlKey || e.metaKey || e.shiftKey) {
          if (!selected.delete(i)) selected.add(i);
        } else {
          selected.clear();
          selected.add(i);
        }
        error.textContent = '';
        drawEditor();
        paint();
        if (menuPhone.matches && !openDevice.many) editor.scrollIntoView({ block: 'nearest' });
      });
      return jack;
    });
    const face = el('div', { className: 'switch-face' + (jacks.length > 8 ? ' many' : '') }, jacks);
    face.setAttribute('role', 'group');
    face.setAttribute('aria-label', 'พอร์ตของ Switch');
    const heading = el('div', { className: 'switch-row port-heading' });
    const editor = el('div', { className: 'port-editor' });
    const error = alertLine();
    const count = el('span');
    count.setAttribute('role', 'status');
    const undo = el('button', { type: 'button', textContent: 'คืนค่าเดิม' });
    const save = el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' });
    let chips = null;

    const pressed = (button, on) => button.setAttribute('aria-pressed', String(on));
    const jobOf = (now) => (now.off ? 'ปิด' : now.mode === 'trunk' ? 'Trunk' : `VLAN ${now.vlan}`);

    function paint() {
      jacks.forEach((jack, i) => {
        const port = dev.ports[i];
        const now = portNow(i);
        const peer = peerName(i);
        const tripped = Boolean(port.guard && port.guard.tripped);
        const closed = now.off || tripped;
        const lamp = !peer ? '' : closed || port.stp === 'blocked' || net.portIssue(dev, i) ? 'warn' : 'ok';
        const art = el('span', { className: 'jack-art' });
        art.innerHTML = `<svg viewBox="0 0 46 36" aria-hidden="true">${JACK.hole}${closed ? JACK.off : now.mode === 'trunk' ? JACK.trunk : peer ? JACK.access : ''}${lamp ? `<circle class="led ${lamp}" cx="40" cy="6" r="4.5"/>` : ''}</svg>`;
        jack.style.setProperty('--port', now.off ? 'var(--ink-soft)' : now.mode === 'trunk' ? 'var(--ink)' : vlanTone(now.vlan));
        jack.classList.toggle('edited', Boolean(edits.ports[i]));
        jack.replaceChildren(el('strong', { textContent: port.name }), art, el('small', { textContent: tripped && !now.off ? 'ผิดกฎ' : jobOf(now) }), el('small', { textContent: peer || 'ว่าง' }));
        jack.title = `${port.name} ${jobOf(now)}${peer ? ' ต่อกับ ' + peer : ' ยังไม่ได้ต่อสาย'}${edits.ports[i] ? ' (แก้แล้ว ยังไม่บันทึก)' : ''}`;
        pressed(jack, selected.has(i));
      });
      if (chips) chips();
      const ports = Object.keys(edits.ports).length;
      const whole = Object.keys(edits.sw).length;
      count.textContent = ports ? `แก้ไว้ ${ports} พอร์ต${whole ? ' และค่าของ Switch' : ''} ยังไม่ได้บันทึก` : whole ? 'แก้ค่าของ Switch ไว้ ยังไม่ได้บันทึก' : 'ไม่มีค่าที่รอบันทึก';
      count.classList.toggle('muted', !ports && !whole);
      undo.disabled = !ports && !whole;
      save.disabled = undo.disabled;
    }

    /** หัวข้อและช่องแก้ของพอร์ตที่เลือก แสดงเฉพาะช่องที่ใช้กับโหมดนั้น */
    function drawEditor() {
      const list = picked();
      const many = el('button', { type: 'button', id: 'f-many', textContent: 'เลือกหลายพอร์ต' });
      pressed(many, Boolean(openDevice.many));
      many.addEventListener('click', () => {
        openDevice.many = !openDevice.many;
        if (!openDevice.many) {
          selected.clear();
          selected.add(list[0] ?? 0);
        }
        drawEditor();
        paint();
        $('f-many').focus();
      });
      const all = el('button', { type: 'button', id: 'f-all', textContent: 'เลือกทั้งหมด' });
      all.addEventListener('click', () => {
        dev.ports.forEach((p, i) => selected.add(i));
        drawEditor();
        paint();
        $('f-many').focus(); // ปุ่มเลือกทั้งหมดหายไปเมื่อเลือกครบแล้ว
      });
      const names = list.map((i) => dev.ports[i].name);
      heading.replaceChildren(el('h4', { textContent: !list.length ? 'กดพอร์ตที่ต้องการแก้' : names.length > 6 ? `${names.length} พอร์ต` : names.join(', ') }));
      if (list.length === 1) {
        const port = dev.ports[list[0]];
        const peer = net.peer(dev.id, list[0]);
        heading.append(el('span', { className: 'muted', textContent: peer ? `ต่อกับ ${peer.dev.name} (${peer.dev.ports[peer.port].name})` : 'ยังไม่ได้ต่อสาย', title: 'MAC ' + port.mac }));
        if (net.isClosed(port)) heading.append(el('span', { className: 'tag warn', textContent: port.off ? 'ปิด' : 'ผิดกฎ' }));
        else if (port.stp) heading.append(el('span', { className: port.stp === 'blocked' ? 'tag warn' : 'tag', textContent: new Set(Object.values(port.roles)).size > 1 ? 'ต่างกันตาม VLAN' : roles[port.stp] }));
      }
      heading.append(el('span', { className: 'heading-actions' }, [...(openDevice.many && list.length < dev.ports.length ? [all] : []), many]));

      chips = null;
      editor.replaceChildren();
      editor.hidden = !list.length;
      if (!list.length) return;
      const mode = same('mode');
      const modeButton = (value, title, about) => {
        const button = el('button', { type: 'button', id: 'f-mode-' + value }, [el('strong', { textContent: title }), el('small', { textContent: about })]);
        pressed(button, mode === value);
        button.addEventListener('click', () => {
          const secured = value === 'trunk' ? picked().filter((i) => dev.ports[i].secure.on).map((i) => dev.ports[i].name) : [];
          if (secured.length) {
            error.textContent = `${secured.join(', ')}: ปิด Port Security ก่อน จึงจะเปลี่ยนเป็น Trunk ได้`;
            return;
          }
          editPorts('mode', value);
          drawEditor();
          paint();
          $('f-mode-' + value).focus();
        });
        return button;
      };
      const modes = el('div', { className: 'mode-pick' }, [modeButton('access', 'Access', 'ต่อเครื่องทั่วไป อยู่ VLAN เดียว'), modeButton('trunk', 'Trunk', 'ต่อ Switch หรือ Router ส่งหลาย VLAN')]);
      modes.setAttribute('role', 'group');
      modes.setAttribute('aria-label', 'โหมดของพอร์ต');
      const labelled = (label, node) => el('label', { className: 'port-field' }, [el('span', { textContent: label }), node]);
      const mixed = (key, hint) => (same(key) === undefined ? 'แต่ละพอร์ตไม่เหมือนกัน' : hint);
      const typed = (key, id, label, hint, extra, read) => {
        const input = textInput(same(key) ?? '', label, { id, placeholder: mixed(key, hint), ...extra });
        input.addEventListener('input', () => editPorts(key, read(input.value.trim())));
        return labelled(label, input);
      };
      editor.append(modes);
      if (mode === 'access') {
        const other = textInput('', 'VLAN เลขอื่น', { id: 'f-vlan', type: 'number', min: 1, max: 4094, placeholder: 'เลขอื่น' });
        other.addEventListener('input', () => {
          if (!other.value) return;
          if (valid(Number(other.value))) editPorts('vlan', Number(other.value));
          else error.textContent = 'VLAN ต้องเป็นเลข 1 ถึง 4094';
        });
        const row = el('div', { className: 'vlan-pick' }, [other]);
        chips = () => {
          const old = new Map([...row.querySelectorAll('button')].map((b) => [Number(b.dataset.vlan), b]));
          for (const vlan of vlanList()) {
            let button = old.get(vlan);
            if (!button) {
              button = el('button', { type: 'button' }, [el('i'), `VLAN ${vlan}${nameOf(vlan) ? ' ' + nameOf(vlan) : ''}`]);
              button.dataset.vlan = vlan;
              button.addEventListener('click', () => {
                other.value = '';
                editPorts('vlan', vlan);
              });
            }
            old.delete(vlan);
            button.style.setProperty('--port', vlanTone(vlan));
            pressed(button, same('vlan') === vlan);
            const next = [...row.querySelectorAll('button')].find((b) => Number(b.dataset.vlan) > vlan) || other;
            if (button.nextSibling !== next) row.insertBefore(button, next);
          }
          for (const button of old.values()) button.remove();
        };
        const box = el('div', { className: 'port-field' }, [el('span', { textContent: 'อยู่ VLAN ไหน' }), row]);
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', 'VLAN ของพอร์ต');
        editor.append(box);
      } else if (mode === 'trunk') {
        editor.append(el('div', { className: 'trunk-fields' }, [
          typed('allowed', 'f-allowed', 'VLAN ที่ผ่านได้', 'ว่าง = ทุก VLAN เช่น 10,20,30-32', {}, (v) => v),
          typed('native', 'f-native', 'Native VLAN (ไม่ติด Tag ต้องตรงกันสองฝั่ง)', '1', { type: 'number', min: 1, max: 4094 }, Number),
        ]));
      } else editor.append(el('p', { className: 'muted', textContent: 'พอร์ตที่เลือกมีทั้ง Access และ Trunk เลือกโหมดก่อนจึงจะตั้ง VLAN พร้อมกันได้' }));
      editor.append(typed('desc', 'f-desc', 'คำอธิบาย', 'เช่น โต๊ะหน้า', { maxLength: NL.PORT_TEXT }, (v) => v));
      const off = same('off');
      const open = checkbox(off === false, 'เปิดใช้พอร์ต', 'f-open');
      open.indeterminate = off === undefined;
      open.addEventListener('change', () => editPorts('off', !open.checked));
      editor.append(el('div', { className: 'port-field' }, [el('span', { textContent: 'การใช้งาน' }), el('label', { className: 'choice-inline' }, [open, ' เปิดใช้พอร์ต'])]));
    }

    undo.addEventListener('click', () => {
      switchEdits.delete(dev.id);
      renderDeviceDialog();
      $('f-name').focus();
    });
    form.append(face, ...portIssues(dev), heading, editor, error, el('div', { className: 'save-bar' }, [count, undo, save]));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (save.disabled) return;
      if (edits.sw.name === '') {
        error.textContent = 'กรุณาใส่ชื่ออุปกรณ์';
        name.focus();
        return;
      }
      const patches = [];
      for (const key of Object.keys(edits.ports)) {
        const i = Number(key);
        const port = dev.ports[i];
        const now = portNow(i);
        const list = now.allowed.trim();
        const vlans = !list || list.toLowerCase() === 'all' ? [] : NL.parseVlans(list);
        let problem = '';
        if (!valid(now.vlan)) problem = 'VLAN ต้องเป็นเลข 1 ถึง 4094';
        else if (!valid(now.native)) problem = 'Native VLAN ต้องเป็นเลข 1 ถึง 4094';
        else if (!vlans) problem = 'VLAN ที่ผ่านต้องเขียนแบบ 10,20,30-32 หรือเว้นว่างเพื่อให้ผ่านทุก VLAN';
        else if (now.mode === 'trunk' && port.secure.on) problem = 'ปิด Port Security ก่อน จึงจะเปลี่ยนเป็น Trunk ได้';
        if (problem) {
          if (!selected.has(i)) {
            openDevice.many = false;
            selected.clear();
            selected.add(i);
            drawEditor();
            paint();
          }
          error.textContent = `${port.name}: ${problem}`;
          return;
        }
        const patch = { ...edits.ports[i] };
        if ('allowed' in patch) patch.allowed = NL.formatVlans(vlans);
        patches.push([port, patch]);
      }
      for (const [port, patch] of patches) Object.assign(port, patch);
      const patch = { ...edits.sw };
      switchEdits.delete(dev.id);
      if (patches.length) savePorts(dev, patch);
      else net.updateDevice(dev.id, patch);
      renderDeviceDialog(); // ยังเปิดไว้ จะได้ตั้งพอร์ตอื่นต่อ
      toast(`บันทึกค่า ${dev.name} แล้ว`, 'ok');
    });
    drawEditor();
    paint();
    body.append(form);
  }

  /* ---------- Switch: ชื่อ VLAN ---------- */
  function renderVlans(dev, body) {
    const used = dev.ports.filter((p) => p.mode === 'access').map((p) => p.vlan);
    const vlans = [...new Set([1, ...dev.vlans.map((x) => x.vlan), ...used])].sort((a, b) => a - b);
    const nameOf = (vlan) => (dev.vlans.find((x) => x.vlan === vlan) || { name: '' }).name;
    body.append(wideTable(['VLAN', 'ชื่อ', 'พอร์ต Access', 'Trunk ที่ผ่าน', ''], vlans.map((vlan) => [
      String(vlan),
      nameOf(vlan) || (vlan === 1 ? 'ค่าเริ่มต้น' : '-'),
      dev.ports.filter((p) => p.mode === 'access' && p.vlan === vlan).map((p) => p.name).join(' ') || '-',
      dev.ports.filter((p) => p.mode === 'trunk' && (!p.allowed || NL.parseVlans(p.allowed).includes(vlan))).map((p) => p.name).join(' ') || '-',
      nameOf(vlan) ? smallButton('ลบชื่อ', () => {
        net.updateDevice(dev.id, { vlans: dev.vlans.filter((x) => x.vlan !== vlan) });
        renderDeviceDialog();
      }, true) : '',
    ])));
    body.append(el('h4', { className: 'section-title', textContent: 'ตั้งชื่อ VLAN' }));
    const [form, error] = gridForm([['vlan', 'เลข VLAN', '10'], ['name', 'ชื่อ', 'ฝ่ายขาย', el('input', { maxLength: 24, placeholder: 'ฝ่ายขาย', autocomplete: 'off', spellcheck: false })]], 'บันทึก', (v) => {
      const vlan = Number(v.vlan);
      if (!Number.isInteger(vlan) || vlan < 1 || vlan > 4094) return 'VLAN ต้องเป็นเลข 1 ถึง 4094';
      if (!v.name) return 'กรุณาใส่ชื่อ';
      net.updateDevice(dev.id, { vlans: [...dev.vlans.filter((x) => x.vlan !== vlan), { vlan, name: v.name }].sort((a, b) => a.vlan - b.vlan) });
      renderDeviceDialog();
      return '';
    });
    body.append(form, error, el('p', { className: 'muted dialog-foot', textContent: 'ชื่อช่วยให้จำได้ว่า VLAN ไหนเป็นของใคร ส่วนการแยกวงใช้เลข VLAN ของแต่ละพอร์ตในแท็บพอร์ต' }));
  }

  /* ---------- Switch: Port Security ---------- */
  const SECURE_TEXT = { shutdown: 'ปิดพอร์ต', restrict: 'ทิ้งและนับ', protect: 'ทิ้งเงียบ ๆ' };

  function renderSecurity(dev, body) {
    const ports = dev.ports.filter((p) => p.mode === 'access' && !p.group);
    if (!ports.length) {
      body.append(el('p', { className: 'muted', textContent: 'ทุกพอร์ตเป็น Trunk หรืออยู่ใน EtherChannel จึงใช้ Port Security ไม่ได้' }));
      return;
    }
    const form = el('form', { className: 'router-form', noValidate: true });
    const inputs = ports.map((port) => ({
      port,
      on: checkbox(port.secure.on, `เปิด Port Security ที่ ${port.name}`, 'f-secure-' + port.name),
      max: textInput(port.secure.max, `จำนวนเครื่องสูงสุดของ ${port.name}`, { type: 'number', min: 1, max: NL.SECURE_MAX }),
      action: dropdown(NL.SECURE_ACTIONS.map((key) => [key, SECURE_TEXT[key]]), port.secure.action, `เมื่อผิดกฎที่ ${port.name}`),
      sticky: checkbox(port.secure.sticky, `จำ MAC ถาวรที่ ${port.name}`),
      macs: textInput(port.secure.macs.join(', '), `MAC ที่อนุญาตของ ${port.name}`, { placeholder: 'เรียนรู้เอง' }),
    }));
    form.append(el('div', { className: 'port-table' }, [wideTable(['พอร์ต', 'เปิด', 'สูงสุด', 'เมื่อผิดกฎ', 'จำถาวร', 'MAC ที่อนุญาต', 'สถานะ'], inputs.map((x) => {
      const { guard, secure } = x.port;
      const state = !secure.on ? '-' : guard.tripped ? 'ถูกปิด' : `${secure.macs.length + guard.macs.size}/${secure.max} เครื่อง`;
      return [
        portCell(dev, dev.ports.indexOf(x.port)), x.on, x.max, x.action, x.sticky, x.macs,
        el('span', { className: guard.tripped ? 'tag warn' : '', textContent: state + (guard.count ? ` ผิดกฎ ${guard.count} ครั้ง` : ''), title: guard.last ? `ล่าสุด ${guard.last}` : '' }),
      ];
    }))]));
    form.append(...portIssues(dev));
    const error = alertLine();
    form.append(error, el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = [];
      for (const x of inputs) {
        const max = Number(x.max.value);
        const macs = x.macs.value.split(/[\s,]+/).filter(Boolean).map((value) => [value, NL.normalMac(value)]);
        const wrong = macs.find(([, mac]) => !mac);
        const list = [...new Set(macs.map(([, mac]) => mac))];
        let problem = '';
        if (!Number.isInteger(max) || max < 1 || max > NL.SECURE_MAX) problem = `จำนวนสูงสุดต้องเป็นเลข 1 ถึง ${NL.SECURE_MAX}`;
        else if (wrong) problem = `MAC “${wrong[0]}” ไม่ถูกต้อง (ตัวอย่าง 02:11:22:33:44:55)`;
        else if (list.length > max) problem = `ใส่ MAC ไว้ ${list.length} ตัว มากกว่าจำนวนสูงสุด`;
        if (problem) {
          error.textContent = `${x.port.name}: ${problem}`;
          return;
        }
        values.push({ on: x.on.checked, max, action: x.action.value, sticky: x.sticky.checked, macs: list });
      }
      inputs.forEach((x, i) => {
        if (JSON.stringify(x.port.secure) === JSON.stringify(values[i])) return;
        x.port.secure = values[i];
        net.resetGuard(x.port);
      });
      savePorts(dev);
      renderDeviceDialog();
      toast(`บันทึก Port Security ของ ${dev.name} แล้ว`, 'ok');
    });
    form.append(el('p', { className: 'muted dialog-foot', textContent: 'พอร์ตจะรับเฉพาะเครื่องที่อนุญาต เครื่องแรกที่ส่งข้อมูลจะถูกเรียนรู้จนครบจำนวน “จำถาวร” คือบันทึก MAC ที่เรียนรู้ลงค่าตั้ง (Sticky) ดู MAC ของ PC ได้ด้วย ipconfig /all' }));
    body.append(form);
  }

  /* ---------- Switch: DHCP Snooping และ ARP Inspection ---------- */
  function renderGuard(dev, body) {
    const form = el('form', { className: 'router-form', noValidate: true });
    const toggles = [['snooping', 'DHCP Snooping', 'รับคำตอบ DHCP เฉพาะจากพอร์ตที่เชื่อถือ และจดว่าเครื่องไหนได้ IP อะไร'], ['inspection', 'ARP Inspection', 'ทิ้ง ARP ที่ MAC กับ IP ไม่ตรงกับรายการที่จดไว้']].map(([key, label, about]) => {
      const on = checkbox(dev[key].on, `เปิด ${label}`, `g-${key}`);
      const vlans = textInput(dev[key].vlans, `VLAN ที่ใช้ ${label}`, { id: `g-${key}-vlans`, placeholder: 'ทุก VLAN' });
      form.append(el('div', { className: 'check-row guard-row' }, [el('label', { className: 'choice-inline' }, [on, ` เปิด ${label}`]), vlans, el('span', { className: 'muted', textContent: about })]));
      return { key, label, on, vlans };
    });
    const inputs = dev.ports.map((port) => ({
      dhcp: checkbox(port.dhcpTrust, `เชื่อถือ DHCP ที่ ${port.name}`, `g-dhcp-${port.name}`),
      arp: checkbox(port.arpTrust, `เชื่อถือ ARP ที่ ${port.name}`, `g-arp-${port.name}`),
    }));
    form.append(el('div', { className: 'port-table' }, [wideTable(['พอร์ต', 'เชื่อถือ DHCP', 'เชื่อถือ ARP', 'ทิ้งไปแล้ว'], dev.ports.map((port, i) => {
      const { dhcp, arp, last } = port.fakes;
      return [portCell(dev, i), inputs[i].dhcp, inputs[i].arp, el('span', { className: dhcp || arp ? 'tag warn' : '', textContent: dhcp || arp ? [dhcp ? `DHCP ${dhcp}` : '', arp ? `ARP ${arp}` : ''].filter(Boolean).join(', ') : '-', title: last })];
    }))]));
    const error = alertLine();
    form.append(error, el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const patch = {};
      for (const { key, label, on, vlans } of toggles) {
        const value = vlans.value.trim();
        const list = !value || value.toLowerCase() === 'all' ? [] : NL.parseVlans(value);
        if (!list) {
          error.textContent = `${label}: VLAN ต้องเขียนแบบ 10,20,30-32 หรือเว้นว่างเพื่อใช้ทุก VLAN`;
          return;
        }
        patch[key] = { on: on.checked, vlans: key === 'inspection' && !on.checked ? '' : NL.formatVlans(list) };
      }
      dev.ports.forEach((port, i) => Object.assign(port, { dhcpTrust: inputs[i].dhcp.checked, arpTrust: inputs[i].arp.checked }));
      net.updateDevice(dev.id, patch);
      renderDeviceDialog();
      toast(`บันทึกการกันของปลอมของ ${dev.name} แล้ว`, 'ok');
    });
    body.append(form);

    const owner = (mac) => ([...net.devices.values()].find((d) => d.ports.some((p) => p.mac === mac)) || { name: 'ไม่อยู่ในแล็บแล้ว' }).name;
    body.append(el('h4', { className: 'section-title', textContent: 'เครื่องที่ได้ IP จาก DHCP' }));
    if (dev.bindings.length) {
      body.append(wideTable(['เครื่อง', 'MAC', 'IP', 'VLAN', 'พอร์ต'], dev.bindings.map((x) => [owner(x.mac), x.mac, x.ip, String(x.vlan), dev.ports[x.port] ? dev.ports[x.port].name : '-'])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มี Switch จะจดเองเมื่อเปิด DHCP Snooping แล้วมีเครื่องขอ IP เครื่องที่ได้ IP ไปก่อนหน้านี้ต้องพิมพ์ ipconfig /renew' }));

    body.append(el('h4', { className: 'section-title', textContent: 'เครื่องที่ตั้ง IP เอง' }));
    if (dev.arpAllow.length) {
      body.append(wideTable(['เครื่อง', 'MAC', 'IP', 'VLAN', ''], dev.arpAllow.map((x) => [owner(x.mac), x.mac, x.ip, String(x.vlan), smallButton('ลบ', () => {
        net.updateDevice(dev.id, { arpAllow: dev.arpAllow.filter((y) => y !== x) });
        renderDeviceDialog();
      }, true)])));
    }
    const [add, addError] = gridForm([['mac', 'MAC', '02:11:22:33:44:55'], ['ip', 'IP', '192.168.1.10'], ['vlan', 'VLAN', '1']], 'เพิ่ม', (v) => {
      const mac = NL.normalMac(v.mac);
      if (!mac) return 'MAC ไม่ถูกต้อง ดูได้จาก ipconfig /all ของเครื่องนั้น (ตัวอย่าง 02:11:22:33:44:55)';
      if (NL.parseIp(v.ip) === null) return 'IP ไม่ถูกต้อง (ตัวอย่าง 192.168.1.10)';
      const vlan = v.vlan || '1';
      if (!NL.wholeIn(vlan, 1, 4094)) return 'VLAN ต้องเป็นเลข 1 ถึง 4094';
      const others = dev.arpAllow.filter((x) => x.mac !== mac || x.vlan !== Number(vlan));
      if (others.length >= NL.LIST_MAX) return `เพิ่มได้ไม่เกิน ${NL.LIST_MAX} เครื่อง`;
      net.updateDevice(dev.id, { arpAllow: [...others, { mac, vlan: Number(vlan), ip: cleanIp(v.ip) }] });
      renderDeviceDialog();
      return '';
    });
    add.id = 'guard-allow';
    body.append(add, addError, el('p', { className: 'muted dialog-foot', textContent: 'ตั้งเชื่อถือเฉพาะพอร์ตที่ไปหา DHCP Server จริง Router หรือ Switch ตัวอื่น ส่วนเครื่องที่ตั้ง IP เองบนพอร์ตทั่วไปต้องเพิ่มในรายการนี้ก่อนเปิด ARP Inspection' }));
  }

  /* ---------- Switch: EtherChannel ---------- */
  function renderChannel(dev, body) {
    const form = el('form', { className: 'router-form', noValidate: true });
    const groups = [['0', 'ไม่รวม'], ...Array.from({ length: NL.CHANNEL_GROUPS }, (_, i) => [String(i + 1), `กลุ่ม ${i + 1}`])];
    const modes = { active: 'LACP Active', passive: 'LACP Passive', on: 'On (ไม่ใช้ LACP)' };
    const inputs = [];
    form.append(el('div', { className: 'port-table' }, [wideTable(['พอร์ต', 'กลุ่ม', 'โหมด', 'สถานะ'], dev.ports.map((port, index) => {
      const group = dropdown(groups, port.group, `กลุ่ม EtherChannel ของ ${port.name}`);
      group.id = 'f-group-' + index;
      const mode = dropdown(NL.CHANNEL_MODES.map((key) => [key, modes[key]]), port.lacp, `โหมด EtherChannel ของ ${port.name}`);
      mode.id = 'f-lacp-' + index;
      const sync = () => {
        mode.disabled = group.value === '0';
      };
      group.addEventListener('change', sync);
      sync();
      inputs.push({ group, mode });
      const state = port.bundle ? el('span', { className: 'tag', textContent: `รวมแล้ว ${port.bundle.ports.length} สาย` }) : port.group ? el('span', { className: 'tag warn', textContent: 'ยังไม่รวม' }) : '-';
      return [portCell(dev, index), group, mode, state];
    }))]));
    form.append(...portIssues(dev));
    const error = alertLine();
    form.append(error, el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const locked = dev.ports.find((port, i) => port.secure.on && inputs[i].group.value !== '0');
      if (locked) {
        error.textContent = `${locked.name}: ปิด Port Security ก่อน จึงจะรวมเป็น EtherChannel ได้`;
        return;
      }
      dev.ports.forEach((port, i) => Object.assign(port, { group: Number(inputs[i].group.value), lacp: inputs[i].mode.value }));
      savePorts(dev);
      renderDeviceDialog();
      toast(`บันทึก EtherChannel ของ ${dev.name} แล้ว`, 'ok');
    });
    form.append(el('p', { className: 'muted dialog-foot', textContent: 'ใส่พอร์ตที่ต่อไป Switch ตัวเดียวกันไว้กลุ่มเดียวกัน ตั้งทั้งสองฝั่ง LACP ต้องมีอย่างน้อยหนึ่งฝั่งเป็น Active ส่วน On ต้องเป็น On ทั้งคู่ และทุกพอร์ตในกลุ่มต้องใช้โหมดกับ VLAN เหมือนกัน' }));
    body.append(form);
  }

  /* ---------- Switch: Layer 3 ---------- */
  function renderLayer3(dev, body) {
    const change = (patch) => {
      for (const d of net.devices.values()) d.arp.clear();
      net.updateDevice(dev.id, patch);
      renderDeviceDialog();
    };
    const toggle = el('input', { type: 'checkbox', id: 'f-layer3', checked: dev.layer3 });
    toggle.addEventListener('change', () => change({ layer3: toggle.checked }));
    body.append(el('label', { className: 'check-row' }, [toggle, 'เปิด Layer 3 ให้ Switch นี้ส่งต่อระหว่าง VLAN ได้เอง']));
    if (!dev.layer3) body.append(el('p', { className: 'muted', textContent: 'ถ้าต้องการแค่ IP ไว้ดูแลเครื่องด้วย SSH หรือ SNMP ให้ตั้ง IP ของ VLAN ด้านล่างโดยไม่ต้องเปิด Layer 3' }));
    if (dev.svis.length) {
      const live = new Map(net.ifaces(dev).map((x) => [x.vlan, Boolean(x.link)]));
      body.append(wideTable(['VLAN', 'IP Address', 'DHCP Relay', 'สถานะ', ''], dev.svis.map((x) => [
        `vlan${x.vlan}`, `${x.ip}/${NL.prefixLength(x.mask)}`, x.helper || '-',
        el('span', { className: live.get(x.vlan) ? 'tag' : 'tag warn', textContent: !dev.layer3 && live.get(x.vlan) ? 'ใช้ดูแลเครื่องได้' : live.get(x.vlan) ? 'ใช้งานได้' : 'ไม่มีพอร์ตที่ทำงานใน VLAN นี้' }),
        smallButton('ลบ', () => change({ svis: dev.svis.filter((s) => s.vlan !== x.vlan) }), true),
      ])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มี VLAN ที่ตั้ง IP ไว้' }));
    body.append(el('h4', { className: 'section-title', textContent: 'ตั้ง IP ให้ VLAN' }));
    const [form, error] = gridForm([['vlan', 'VLAN', '10'], ['ip', 'IP Address', '192.168.10.254'], ['mask', 'Subnet Mask', '255.255.255.0'], ['helper', 'DHCP Relay', 'ไม่บังคับ']], 'บันทึก', (v) => {
      const vlan = Number(v.vlan);
      if (!Number.isInteger(vlan) || vlan < 1 || vlan > 4094) return 'VLAN ต้องเป็นเลข 1 ถึง 4094';
      const mask = v.mask || '255.255.255.0';
      const problem = NL.validateHostIp(v.ip, mask);
      if (problem) return problem;
      if (v.helper && NL.parseIp(v.helper) === null) return 'DHCP Relay ต้องเป็น IP ของ DHCP Server';
      const others = dev.svis.filter((x) => x.vlan !== vlan);
      const clash = others.find((x) => NL.subnetsOverlap(x.ip, x.mask, v.ip, mask));
      if (clash) return `อยู่วงเดียวกับ vlan${clash.vlan} แต่ละ VLAN ต้องอยู่คนละวง`;
      const twin = net.ownerOfIp(cleanIp(v.ip), dev.id);
      if (twin) toast(`IP ${cleanIp(v.ip)} ซ้ำกับ ${twin.name}`, 'error');
      const old = dev.svis.find((x) => x.vlan === vlan); // Area, Passive และ Gateway สำรองที่ตั้งไว้ต้องไม่หาย
      change({ svis: [...others, { ...old, vlan, ip: cleanIp(v.ip), mask: cleanIp(mask), helper: cleanIp(v.helper) }] });
      return '';
    });
    body.append(form, error, el('p', { className: 'muted dialog-foot', textContent: 'IP ของแต่ละ VLAN คือ Default Gateway ของเครื่องใน VLAN นั้น ใส่เลข VLAN เดิมเพื่อแก้ค่าเดิม ส่วน ACL, NAT และ IPv6 ยังต้องใช้ Router' }));
  }

  /* ---------- Server: DHCP ---------- */
  function renderDhcp(dev, body) {
    const service = dev.services.dhcp;
    const change = () => {
      net.updateDevice(dev.id, {});
      renderDeviceDialog();
    };
    body.append(serviceToggle('เปิดบริการ DHCP', service, dev));
    if (!dev.ip) body.append(el('p', { className: 'form-error', textContent: 'ต้องตั้ง IP ให้ Server ก่อน จึงจะแจก IP ได้' }));
    if (service.pools.length) {
      body.append(wideTable(['ช่วงที่แจก', 'Mask', 'Gateway', 'DNS', ''], service.pools.map((pool, index) => [
        `${pool.start} - ${pool.end}`, '/' + NL.prefixLength(pool.mask), pool.gateway || '-', pool.dns || '-',
        smallButton('ลบ', () => {
          service.pools.splice(index, 1);
          change();
        }, true),
      ])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มีช่วงแจก IP' }));

    body.append(el('h4', { className: 'section-title', textContent: 'เพิ่มช่วงแจก IP' }));
    const [form, error] = gridForm([
      ['start', 'IP แรก', '192.168.1.100'], ['end', 'IP สุดท้าย', '192.168.1.150'], ['mask', 'Subnet Mask', '255.255.255.0'],
      ['gateway', 'Gateway', 'ไม่บังคับ'], ['dns', 'DNS Server', 'ไม่บังคับ'],
    ], 'เพิ่ม', (v) => {
      v.mask = v.mask || '255.255.255.0';
      for (const [key, label] of [['start', 'IP แรก'], ['end', 'IP สุดท้าย']]) {
        const problem = NL.validateHostIp(v[key], v.mask);
        if (problem) return `${label}: ${problem}`;
      }
      if (!NL.sameSubnet(v.start, v.end, v.mask)) return 'IP แรกและ IP สุดท้ายต้องอยู่วงเดียวกัน';
      if (NL.parseIp(v.start) > NL.parseIp(v.end)) return 'IP แรกต้องไม่มากกว่า IP สุดท้าย';
      const problem = hostProblem({ ip: v.start, mask: v.mask, gateway: v.gateway, dns: v.dns });
      if (problem) return problem.replace('เครื่องนี้', 'ช่วงแจก');
      if (service.pools.some((p) => NL.subnetsOverlap(p.start, p.mask, v.start, v.mask))) return 'มีช่วงแจกของวงนี้อยู่แล้ว ลบของเดิมก่อน';
      service.pools.push(Object.fromEntries(Object.entries(v).map(([key, value]) => [key, cleanIp(value)])));
      change();
      return '';
    });
    body.append(form, error);

    const owner = (mac) => ([...net.devices.values()].find((d) => d.ports[0] && d.ports[0].mac === mac) || { name: 'ไม่อยู่ในแล็บแล้ว' }).name;
    const poolOf = (ip) => service.pools.find((p) => NL.sameSubnet(p.start, ip, p.mask));
    const full = (list) => (list.length >= NL.LIST_MAX ? `เพิ่มได้ไม่เกิน ${NL.LIST_MAX} รายการ` : '');
    /** จอง IP ให้ MAC คืนข้อความผิดพลาด หรือ '' */
    const reserve = (mac, ip) => {
      const pool = poolOf(ip);
      if (!pool) return 'IP ที่จองต้องอยู่วงเดียวกับช่วงแจก ให้เพิ่มช่วงแจกของวงนั้นก่อน';
      const problem = NL.validateHostIp(ip, pool.mask);
      if (problem) return problem;
      if (ip === dev.ip || ip === pool.gateway) return `${ip} เป็นของ Server หรือ Gateway อยู่แล้ว`;
      const twin = service.reserved.find((x) => x.mac === mac || x.ip === ip);
      if (twin) return `${twin.mac === mac ? owner(mac) : ip} มีการจองอยู่แล้ว ลบของเดิมก่อน`;
      const user = Object.entries(service.leases).find(([other, value]) => value === ip && other !== mac);
      if (user) return `${owner(user[0])} ใช้ ${ip} อยู่ กดยกเลิกการเช่าของเครื่องนั้นก่อน`;
      if (full(service.reserved)) return full(service.reserved);
      service.reserved.push({ mac, ip });
      change();
      return '';
    };

    body.append(el('h4', { className: 'section-title', textContent: 'IP ที่ไม่แจก' }));
    if (service.excluded.length) {
      body.append(nodeTable(['ช่วงที่กันไว้', ''], service.excluded.map((x, index) => [x.start === x.end ? x.start : `${x.start} - ${x.end}`, smallButton('ลบ', () => {
        service.excluded.splice(index, 1);
        change();
      }, true)])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มี กันไว้ให้เครื่องที่ตั้ง IP เอง เช่น เครื่องพิมพ์ หรือ Router' }));
    const [outForm, outError] = gridForm([['start', 'IP แรก', '192.168.1.100'], ['end', 'IP สุดท้าย', 'เว้นว่าง = IP เดียว']], 'กันไว้', (v) => {
      const end = v.end || v.start;
      if (NL.parseIp(v.start) === null || NL.parseIp(end) === null) return 'IP ไม่ถูกต้อง (ตัวอย่าง 192.168.1.100)';
      const range = { start: cleanIp(v.start), end: cleanIp(end) };
      if (!NL.isRange(range)) return 'IP แรกต้องไม่มากกว่า IP สุดท้าย';
      if (service.excluded.some((x) => x.start === range.start && x.end === range.end)) return 'กันช่วงนี้ไว้แล้ว';
      if (full(service.excluded)) return full(service.excluded);
      service.excluded.push(range);
      change();
      return '';
    });
    outForm.id = 'dhcp-excluded';
    body.append(outForm, outError);

    body.append(el('h4', { className: 'section-title', textContent: 'จอง IP ตาม MAC' }));
    if (service.reserved.length) {
      body.append(wideTable(['เครื่อง', 'MAC', 'IP ที่จอง', ''], service.reserved.map((x, index) => [owner(x.mac), x.mac, x.ip, smallButton('ลบ', () => {
        service.reserved.splice(index, 1);
        change();
      }, true)])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มี เครื่องที่จองไว้จะได้ IP เดิมเสมอ' }));
    const machines = [...net.devices.values()].filter((d) => NL.isHost(d) && d.type !== 'server');
    if (machines.length) {
      const pick = dropdown(machines.map((d) => [d.ports[0].mac, d.name]), machines[0].ports[0].mac, 'เครื่อง');
      const [bookForm, bookError] = gridForm([['mac', 'เครื่อง', '', pick], ['ip', 'IP ที่จอง', '192.168.1.50']], 'จอง', (v) => (NL.parseIp(v.ip) === null ? 'IP ที่จองไม่ถูกต้อง' : reserve(v.mac, cleanIp(v.ip))));
      bookForm.id = 'dhcp-reserved';
      body.append(bookForm, bookError, el('p', { className: 'muted dialog-foot', textContent: 'เครื่องที่ได้ IP ไปก่อนแล้วจะเปลี่ยนเมื่อขอใหม่ ให้พิมพ์ ipconfig /renew ที่เครื่องนั้น' }));
    }

    body.append(el('h4', { className: 'section-title', textContent: 'เครื่องที่รับ IP ไปแล้ว' }));
    const leases = Object.entries(service.leases);
    if (!leases.length) body.append(el('p', { className: 'muted', textContent: 'ยังไม่มี' }));
    else {
      body.append(wideTable(['เครื่อง', 'IP', 'MAC', ''], leases.map(([mac, ip]) => [owner(mac), ip, mac, el('span', { className: 'button-pair' }, [
        ...(service.reserved.some((x) => x.mac === mac) ? [] : [smallButton('จอง', () => {
          const problem = reserve(mac, ip);
          if (problem) toast(problem, 'error');
        })]),
        smallButton('ยกเลิก', () => {
          delete service.leases[mac];
          change();
        }, true),
      ])])));
    }
    renderDhcp6(dev, body);
  }

  /** DHCPv6: อยู่ในแท็บ DHCP ต่อจากของ IPv4 */
  function renderDhcp6(dev, body) {
    const service = dev.services.dhcp6;
    const change = () => {
      net.updateDevice(dev.id, {});
      renderDeviceDialog();
    };
    body.append(el('h4', { className: 'section-title', textContent: 'DHCPv6 (แจก IPv6)' }), serviceToggle('เปิดบริการ DHCPv6', service, dev));
    if (service.on && !(dev.v6now && dev.v6now.addr)) body.append(el('p', { className: 'form-error', textContent: 'ต้องตั้งที่อยู่ IPv6 ให้ Server ในแท็บ IPv6 ก่อน' }));
    if (service.pools.length) {
      body.append(wideTable(['ที่อยู่แรก', 'ที่อยู่สุดท้าย', 'DNS', ''], service.pools.map((pool, index) => [pool.start, pool.end, pool.dns || '-', smallButton('ลบ', () => {
        service.pools.splice(index, 1);
        change();
      }, true)])));
    }
    const [form, error] = gridForm([['start', 'ที่อยู่แรก', '2001:db8:1::100'], ['end', 'ที่อยู่สุดท้าย', '2001:db8:1::1ff'], ['dns', 'DNS Server', 'ไม่บังคับ']], 'เพิ่ม', (v) => {
      for (const [key, label] of [['start', 'ที่อยู่แรก'], ['end', 'ที่อยู่สุดท้าย']]) if (NL.V6.problem(v[key])) return `${label}: ${NL.V6.problem(v[key])}`;
      if (v.dns && !NL.V6.usable(v.dns)) return 'DNS Server ต้องเป็น IPv6 (ตัวอย่าง 2001:db8:3::10)';
      const pool = { start: NL.V6.normal(v.start), end: NL.V6.normal(v.end), dns: v.dns ? NL.V6.normal(v.dns) : '' };
      if (!NL.V6.isPool6(pool)) return 'ที่อยู่แรกและสุดท้ายต้องต่างกันแค่ชุดท้าย และเรียงจากน้อยไปมาก';
      if (service.pools.some((x) => NL.V6.inside(x.start, pool.start, 64))) return 'มีช่วงแจกของวงนี้อยู่แล้ว ลบของเดิมก่อน';
      service.pools.push(pool);
      change();
      return '';
    });
    form.id = 'dhcp6-form';
    body.append(form, error);
    const leases = Object.entries(service.leases);
    if (leases.length) {
      const owner = (mac) => ([...net.devices.values()].find((d) => d.ports[0] && d.ports[0].mac === mac) || { name: 'ไม่อยู่ในแล็บแล้ว' }).name;
      body.append(wideTable(['เครื่อง', 'ที่อยู่', ''], leases.map(([mac, ip]) => [owner(mac), ip, smallButton('ยกเลิก', () => {
        delete service.leases[mac];
        change();
      }, true)])));
    }
    body.append(el('p', { className: 'muted dialog-foot', textContent: 'ใช้ /64 เสมอ และไม่แจก Default Gateway เพราะเครื่องลูกได้จากประกาศของ Router เอง เครื่องที่อยู่คนละวงต้องตั้ง DHCPv6 Relay ที่ Router' }));
  }

  /* ---------- Server: DNS ---------- */
  function renderDns(dev, body) {
    const service = dev.services.dns;
    const change = () => {
      net.updateDevice(dev.id, {});
      renderDeviceDialog();
    };
    body.append(serviceToggle('เปิดบริการ DNS', service, dev));
    if (!dev.ip && !(dev.v6now && dev.v6now.addr)) body.append(el('p', { className: 'form-error', textContent: 'ต้องตั้ง IP ให้ Server ก่อน จึงจะตอบ DNS ได้' }));
    if (service.records.length) {
      body.append(nodeTable(['ชื่อ', 'IP', ''], service.records.map((record, index) => [record.name, record.ip, smallButton('ลบ', () => {
        service.records.splice(index, 1);
        change();
      }, true)])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มีชื่อในรายการ' }));
    body.append(el('h4', { className: 'section-title', textContent: 'เพิ่มชื่อ' }));
    const [form, error] = gridForm([['name', 'ชื่อ', 'web.lab'], ['ip', 'IPv4 หรือ IPv6', '192.168.1.20']], 'เพิ่ม', (v) => {
      const name = NL.normalName(v.name);
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(name) || name.length > 100 || NL.parseIp(name) !== null) {
        return 'ชื่อใช้ได้เฉพาะ a-z ตัวเลข ขีดกลาง และจุด (ตัวอย่าง web.lab)';
      }
      if (NL.parseIp(v.ip) === null && !NL.V6.normal(v.ip)) return 'IP Address ไม่ถูกต้อง';
      const six = Boolean(NL.V6.normal(v.ip));
      if (service.extra.some((x) => x.type === 'CNAME' && x.name === name)) return `${name} เป็น CNAME อยู่แล้ว ลบ CNAME ก่อน`;
      if (service.records.some((x) => x.name === name && x.ip.includes(':') === six)) return `มีชื่อ ${name} ของ ${six ? 'IPv6' : 'IPv4'} อยู่แล้ว ลบของเดิมก่อน`;
      service.records.push({ name, ip: NL.V6.normal(v.ip) || cleanIp(v.ip) });
      change();
      return '';
    });
    body.append(form, error);
    appsView.renderRecords(dev, body);
  }

  /* ---------- Server: เว็บ ---------- */
  function renderWeb(dev, body) {
    const service = dev.services.web;
    body.append(serviceToggle('เปิดบริการเว็บ', service, dev));
    const six = (dev.v6now && dev.v6now.addr) || '';
    if (!dev.ip && !six) body.append(el('p', { className: 'form-error', textContent: 'ต้องตั้ง IP ให้ Server ก่อน จึงจะเปิดเว็บได้' }));
    const https = el('input', { type: 'checkbox', id: 'web-https', checked: service.https });
    https.addEventListener('change', () => {
      service.https = https.checked;
      net.updateDevice(dev.id, {});
      renderDeviceDialog();
    });
    body.append(el('label', { className: 'check-row' }, [https, 'เปิด HTTPS ที่พอร์ต 443 ด้วย']));
    const [form, error] = gridForm([['port', 'พอร์ต HTTP', '80'], ['title', 'ข้อความบนหน้าเว็บ', 'ยินดีต้อนรับ'], ['cert', 'ชื่อในใบรับรอง HTTPS', 'web.lab']], 'บันทึก', (v) => {
      if (!NL.validPort(v.port)) return 'พอร์ตต้องเป็นเลข 1 ถึง 65535';
      if (Number(v.port) === NL.HTTPS_PORT) return 'พอร์ต 443 สงวนไว้ให้ HTTPS';
      service.cert = NL.normalName(v.cert).slice(0, 100);
      service.port = Number(v.port);
      service.title = v.title.slice(0, 200) || 'ยินดีต้อนรับ';
      net.updateDevice(dev.id, {});
      toast('บันทึกหน้าเว็บแล้ว', 'ok');
      return '';
    });
    form.elements.port.value = service.port;
    form.elements.title.value = service.title;
    form.elements.cert.value = service.cert;
    if (service.https && !service.cert) body.append(el('p', { className: 'form-error', textContent: 'ยังไม่ได้ตั้งชื่อในใบรับรอง เครื่องอื่นจะไม่เชื่อถือเว็บนี้' }));
    body.append(form, error);
    const suffix = service.port === 80 ? '' : ':' + service.port;
    body.append(el('p', { className: 'muted', textContent: `ทดสอบจากเครื่องอื่นด้วยคำสั่ง ${[dev.ip || (six ? '' : '<ip>'), six && `[${six}]`].filter(Boolean).map((x) => `curl http://${x}${suffix}`).join(' หรือ ')}` }));
  }

  /* ---------- Router: Sub-interface ---------- */
  function renderSubs(dev, body) {
    body.append(el('p', { className: 'muted', textContent: 'ใช้พอร์ตเดียวเป็น Gateway ให้หลาย VLAN โดยพอร์ตฝั่ง Switch ต้องตั้งเป็น Trunk' }));
    const roles = { inside: 'Inside', outside: 'Outside' };
    const rows = dev.ports.flatMap((port) => port.subs.map((sub) => [
      `${port.name}.${sub.vlan}`, String(sub.vlan), `${sub.ip}/${NL.prefixLength(sub.mask)}`, roles[sub.nat] || '-', sub.helper || '-',
      smallButton('ลบ', () => {
        port.subs = port.subs.filter((x) => x !== sub);
        applyRouterChange(dev);
      }, true),
    ]));
    if (rows.length) body.append(wideTable(['ชื่อ', 'VLAN', 'IP', 'NAT', 'DHCP Relay', ''], rows));
    else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มี Sub-interface' }));

    body.append(el('h4', { className: 'section-title', textContent: 'เพิ่ม Sub-interface' }));
    const linked = Math.max(0, dev.ports.findIndex((p) => p.link));
    const wired = dev.ports.map((p, i) => [String(i), p.name]).filter(([i]) => !dev.ports[i].radio);
    const [form, error] = gridForm([
      ['port', 'พอร์ต', '', dropdown(wired, linked, 'พอร์ต')],
      ['vlan', 'VLAN', '10'], ['ip', 'IP Address', '192.168.10.254'], ['mask', 'Subnet Mask', '255.255.255.0'],
      ['nat', 'NAT', '', dropdown([['', 'ไม่ใช้'], ['inside', 'Inside'], ['outside', 'Outside']], '', 'NAT')], ['helper', 'DHCP Relay', 'ไม่บังคับ'],
    ], 'เพิ่ม', (v) => {
      const port = dev.ports[Number(v.port)];
      const vlan = Number(v.vlan);
      const mask = v.mask || '255.255.255.0';
      if (!Number.isInteger(vlan) || vlan < 2 || vlan > 4094) return 'VLAN ต้องเป็นเลข 2 ถึง 4094 (VLAN 1 ไม่ติด Tag ให้ตั้ง IP ที่ตัวพอร์ตแทน)';
      if (port.subs.some((x) => x.vlan === vlan)) return `${port.name} มี VLAN ${vlan} อยู่แล้ว ลบของเดิมก่อน`;
      const problem = NL.validateHostIp(v.ip, mask);
      if (problem) return problem;
      if (v.helper && NL.parseIp(v.helper) === null) return 'DHCP Relay ต้องเป็น IP ของ DHCP Server';
      const clash = net.ifaces(dev).find((x) => x.ip && NL.subnetsOverlap(x.ip, x.mask, v.ip, mask));
      if (clash) return `อยู่วงเดียวกับ ${clash.name} แต่ละทางเข้าออกต้องอยู่คนละวง`;
      const twin = net.ownerOfIp(cleanIp(v.ip), dev.id);
      if (twin) toast(`IP ${v.ip} ซ้ำกับ ${twin.name}`, 'error');
      port.subs = [...port.subs, { vlan, ip: cleanIp(v.ip), mask: cleanIp(mask), nat: v.nat, helper: cleanIp(v.helper) }].sort((x, y) => x.vlan - y.vlan);
      applyRouterChange(dev);
      return '';
    });
    body.append(form, error);
  }

  /** ค่า IP ของ Router เปลี่ยน ตารางที่จำไว้จึงใช้ไม่ได้แล้ว */
  function applyRouterChange(dev) {
    for (const d of net.devices.values()) d.arp.clear();
    dev.nat.clear();
    dev.flows.clear();
    net.updateDevice(dev.id, {});
    renderDeviceDialog();
  }

  /* ---------- Router: Firewall แบบ Zone ---------- */
  function renderZones(dev, body) {
    const save = (patch) => {
      dev.flows.clear();
      net.updateDevice(dev.id, patch);
      renderDeviceDialog();
    };
    body.append(el('p', { className: 'muted learner-note', textContent: 'แบ่งพอร์ตเป็น Zone พอร์ตใน Zone เดียวกันคุยกันได้ ต่าง Zone คุยไม่ได้จนกว่าจะมีกฎ และคำตอบของการสนทนาที่อนุญาตแล้วกลับมาได้เอง' }));
    const [form, error] = gridForm([['name', 'ชื่อ Zone', 'INSIDE']], 'สร้าง Zone', (v) => {
      const zone = NL.zoneName(v.name);
      if (!zone) return 'ชื่อ Zone ใช้ได้แค่ A-Z, 0-9, _ และ - ไม่เกิน 16 ตัว และห้ามใช้ชื่อ SELF';
      if (dev.zones.includes(zone)) return `มี Zone ${zone} อยู่แล้ว`;
      if (dev.zones.length >= NL.ZONE_MAX) return `สร้างได้ไม่เกิน ${NL.ZONE_MAX} Zone`;
      save({ zones: [...dev.zones, zone] });
      return '';
    });
    form.id = 'zone-add';
    body.append(form, error);
    if (!dev.zones.length) return;
    body.append(el('div', { className: 'button-pair zone-list' }, dev.zones.map((zone) => smallButton(`ลบ ${zone}`, () => {
      for (const slot of [...dev.ports.flatMap((p) => [p, ...p.subs]), ...dev.rt.tunnels]) if (slot.zone === zone) NL.setExtras(slot, { ...slot, zone: '' });
      save({ zones: dev.zones.filter((x) => x !== zone), zoneRules: dev.zoneRules.filter((x) => x.from !== zone && x.to !== zone) });
    }, true))));

    body.append(el('h4', { className: 'section-title', textContent: 'Zone ของแต่ละพอร์ต' }));
    const ports = net.ifaces(dev);
    const used = ports.some((x) => x.zone);
    body.append(wideTable(['พอร์ต', 'IP', 'Zone', ''], ports.map((x) => {
      const pick = dropdown([['', 'ไม่มี'], ...dev.zones.map((z) => [z, z])], x.zone, `Zone ของ ${x.name}`);
      pick.id = `z-${x.name}`;
      pick.addEventListener('change', () => {
        const slot = slotFor(dev, x);
        NL.setExtras(slot, { ...slot, zone: pick.value });
        save({});
      });
      const lost = used && !x.zone && (x.ip || x.ip6);
      return [x.name, x.ip ? `${x.ip}/${NL.prefixLength(x.mask)}` : x.ip6 || '-', pick, lost ? el('span', { className: 'tag warn', textContent: 'คุยกับพอร์ตที่มี Zone ไม่ได้' }) : ''];
    })));

    body.append(el('h4', { className: 'section-title', textContent: 'กฎระหว่าง Zone' }));
    if (dev.zoneRules.length) {
      body.append(nodeTable(['จาก', 'ไป', 'ให้ผ่าน', ''], dev.zoneRules.map((x) => [x.from, x.to, x.proto === 'any' ? 'ทั้งหมด' : x.proto.toUpperCase(), smallButton('ลบ', () => save({ zoneRules: dev.zoneRules.filter((y) => y !== x) }), true)])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มีกฎ ต่าง Zone จึงคุยกันไม่ได้' }));
    if (dev.zones.length < 2) return;
    const zones = dev.zones.map((z) => [z, z]);
    const [rule, ruleError] = gridForm([
      ['from', 'จาก', '', dropdown(zones, dev.zones[0], 'จาก Zone')], ['to', 'ไป', '', dropdown(zones, dev.zones[1], 'ไป Zone')],
      ['proto', 'ให้ผ่าน', '', dropdown([['any', 'ทั้งหมด'], ...NL.ACL_KINDS.map((x) => [x, x.toUpperCase()])], 'any', 'ชนิดที่ให้ผ่าน')],
    ], 'เพิ่มกฎ', (v) => {
      if (v.from === v.to) return 'Zone เดียวกันคุยกันได้อยู่แล้ว ไม่ต้องมีกฎ';
      if (dev.zoneRules.some((x) => x.from === v.from && x.to === v.to && x.proto === v.proto)) return 'มีกฎนี้อยู่แล้ว';
      if (dev.zoneRules.length >= NL.LIST_MAX) return `เพิ่มได้ไม่เกิน ${NL.LIST_MAX} กฎ`;
      save({ zoneRules: [...dev.zoneRules, { from: v.from, to: v.to, proto: v.proto }] });
      return '';
    });
    rule.id = 'zone-rule';
    body.append(rule, ruleError, el('p', { className: 'muted dialog-foot', textContent: 'กฎใช้ได้ทั้ง IPv4 และ IPv6 การ Ping มาที่ตัว Router เองและข้อมูลที่มาทาง VPN ไม่ผ่านการตรวจนี้' }));
  }

  /* ---------- Router: VPN ระหว่างสาขา ---------- */
  function renderVpn(dev, body) {
    body.append(el('p', { className: 'muted learner-note', textContent: 'สร้างอุโมงค์เข้ารหัสระหว่าง Router สองตัว ให้วงภายในของสองสาขาคุยกันผ่านอินเทอร์เน็ตได้ ค่าทั้งสองฝั่งต้องสลับกันพอดี' }));
    const save = (vpns) => {
      net.updateDevice(dev.id, { vpns: vpns.sort((a, b) => a.seq - b.seq) });
      renderDeviceDialog();
    };
    const span = (ip, mask) => (ip ? `${ip}/${NL.prefixLength(mask)}` : '-');
    const next = dev.vpns.length ? Math.min(65535, dev.vpns[dev.vpns.length - 1].seq + 10) : 10;
    const readNet = (value) => {
      const [ip, bits = '24', extra] = value.split('/');
      if (extra !== undefined || NL.parseIp(ip) === null || !NL.wholeIn(bits, 1, 32)) return null;
      const mask = NL.ipToStr((0xffffffff << (32 - Number(bits))) >>> 0);
      return { ip: NL.networkOf(ip, mask), mask };
    };
    const [form, error] = gridForm([
      ['seq', 'ข้อ', '10'], ['peer', 'IP ของ Router อีกฝั่ง', '198.51.100.2'], ['secret', 'กุญแจ', 'ตรงกันทั้งสองฝั่ง'],
      ['local', 'วงฝั่งนี้', '192.168.1.0/24'], ['remote', 'วงอีกฝั่ง', '192.168.2.0/24'],
    ], 'บันทึก', (v) => {
      if (!NL.wholeIn(v.seq, 1, 65535)) return 'เลขข้อต้องเป็น 1 ถึง 65535';
      if (NL.parseIp(v.peer) === null) return 'IP ของ Router อีกฝั่งไม่ถูกต้อง';
      if (!v.secret || /\s/.test(v.secret) || v.secret.length > 64) return 'ใส่กุญแจไม่เกิน 64 ตัวอักษร โดยไม่มีช่องว่าง';
      const local = readNet(v.local);
      const remote = readNet(v.remote);
      if (!local) return 'วงฝั่งนี้ไม่ถูกต้อง (ตัวอย่าง 192.168.1.0/24)';
      if (!remote) return 'วงอีกฝั่งไม่ถูกต้อง (ตัวอย่าง 192.168.2.0/24)';
      if (NL.subnetsOverlap(local.ip, local.mask, remote.ip, remote.mask)) return 'วงฝั่งนี้และวงอีกฝั่งต้องไม่ซ้อนกัน';
      const others = dev.vpns.filter((x) => x.seq !== Number(v.seq));
      if (others.length >= NL.VPN_MAX) return `สร้างได้ไม่เกิน ${NL.VPN_MAX} อุโมงค์`;
      save([...others, { seq: Number(v.seq), peer: cleanIp(v.peer), secret: v.secret, local: local.ip, localMask: local.mask, remote: remote.ip, remoteMask: remote.mask }]);
      return '';
    });
    form.id = 'vpn-form';
    form.elements.seq.value = next;
    if (dev.vpns.length) {
      body.append(wideTable(['ข้อ', 'Router อีกฝั่ง', 'วงฝั่งนี้', 'วงอีกฝั่ง', 'สถานะ', ''], dev.vpns.map((x) => {
        const state = net.vpnState(dev, x);
        return [String(x.seq), x.peer || '-', span(x.local, x.localMask), span(x.remote, x.remoteMask),
          el('span', { className: state.up ? 'tag' : 'tag warn', textContent: state.up ? `ขึ้นแล้วกับ ${net.devices.get(state.id).name}` : state.why }),
          el('span', { className: 'button-pair' }, [smallButton('แก้', () => {
            for (const [key, value] of [['seq', x.seq], ['peer', x.peer], ['secret', x.secret], ['local', x.local ? span(x.local, x.localMask) : ''], ['remote', x.remote ? span(x.remote, x.remoteMask) : '']]) form.elements[key].value = value;
            form.elements.peer.focus();
          }), smallButton('ลบ', () => save(dev.vpns.filter((y) => y !== x)), true)])];
      })));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มีอุโมงค์' }));
    body.append(el('h4', { className: 'section-title', textContent: 'เพิ่มหรือแก้อุโมงค์' }), form, error);
    body.append(el('p', { className: 'muted dialog-foot', textContent: 'ข้อมูลจากวงฝั่งนี้ไปวงอีกฝั่งจะเข้าอุโมงค์เอง โดยไม่ผ่าน NAT และไม่ต้องมี Static Route ของวงอีกฝั่ง ดูแพ็กเก็ต ESP ที่ Router ระหว่างทางเห็นได้ในรายการเหตุการณ์' }));
  }

  /* ---------- Router: ACL ---------- */
  function renderAcl(dev, body) {
    const cidr = (ip, mask) => (NL.prefixLength(mask) === 0 ? 'ทั้งหมด' : `${ip}/${NL.prefixLength(mask)}`);
    const nameOf = (rule) => (rule.port < 0 ? 'ทุกพอร์ต' : dev.ports[rule.port].name + (rule.vlan ? '.' + rule.vlan : ''));
    const change = (acl) => {
      dev.flows.clear();
      net.updateDevice(dev.id, { acl });
      renderDeviceDialog();
    };
    body.append(el('p', { className: 'muted', textContent: 'Router ตรวจจากบนลงล่าง กฎแรกที่ตรงเป็นผู้ตัดสิน' }));
    const stateful = el('input', { type: 'checkbox', id: 'acl-stateful', checked: dev.aclStateful });
    stateful.addEventListener('change', () => {
      dev.flows.clear();
      net.updateDevice(dev.id, { aclStateful: stateful.checked });
      renderDeviceDialog();
    });
    body.append(el('label', { className: 'check-row dialog-foot' }, [stateful, 'จำการสนทนา (Stateful)']));
    body.append(el('p', {
      className: 'muted',
      textContent: dev.aclStateful
        ? 'คำตอบของการสนทนาที่อนุญาตขาไปแล้วจะผ่านขากลับเอง'
        : 'ตอนนี้ตรวจขากลับแยกต่างหาก ถ้ากฎสุดท้ายเป็น “ห้าม” ต้องมีกฎอนุญาตขากลับด้วย',
    }));
    const silent = el('input', { type: 'checkbox', id: 'acl-silent', checked: dev.aclSilent });
    silent.addEventListener('change', () => net.updateDevice(dev.id, { aclSilent: silent.checked }));
    body.append(el('label', { className: 'check-row' }, [silent, 'ทิ้งแบบไม่แจ้งต้นทาง (ผู้ส่งจะรอจนหมดเวลา)']));
    const rows = dev.acl.map((rule, index) => {
      const up = smallButton('เลื่อนขึ้น', () => {
        const acl = [...dev.acl];
        [acl[index - 1], acl[index]] = [acl[index], acl[index - 1]];
        change(acl);
      });
      up.disabled = index === 0;
      return [
        String(index + 1),
        el('span', { className: rule.action === 'permit' ? 'tag' : 'tag warn', textContent: rule.action === 'permit' ? 'อนุญาต' : 'ห้าม' }),
        rule.proto === 'any' ? 'ทั้งหมด' : rule.proto.toUpperCase(),
        nameOf(rule),
        cidr(rule.src, rule.srcMask), cidr(rule.dst, rule.dstMask),
        el('span', {}, [up, ' ', smallButton('ลบ', () => change(dev.acl.filter((_, i) => i !== index)), true)]),
      ];
    });
    const rest = dropdown([['permit', 'อนุญาต'], ['deny', 'ห้าม']], dev.aclDefault, 'กฎสุดท้าย');
    rest.id = 'acl-default';
    rest.addEventListener('change', () => {
      dev.flows.clear();
      net.updateDevice(dev.id, { aclDefault: rest.value });
      renderDeviceDialog();
    });
    rows.push(['สุดท้าย', rest, 'ทั้งหมด', 'ทุกพอร์ต', 'ทั้งหมด', 'ทั้งหมด', '']);
    body.append(wideTable(['ข้อ', 'ผล', 'ชนิด', 'เข้าทาง', 'ต้นทาง', 'ปลายทาง', ''], rows));

    body.append(el('h4', { className: 'section-title', textContent: 'เพิ่มกฎ' }));
    const parse = (value) => {
      if (!value) return { ip: '0.0.0.0', mask: '0.0.0.0' };
      const [ip, bits = '32', extra] = value.split('/');
      if (extra !== undefined || NL.parseIp(ip) === null || !/^\d{1,2}$/.test(bits) || Number(bits) > 32) return null;
      const mask = NL.ipToStr(Number(bits) ? (0xffffffff << (32 - Number(bits))) >>> 0 : 0);
      return { ip: NL.networkOf(ip, mask), mask };
    };
    const [form, error] = gridForm([
      ['action', 'ผล', '', dropdown([['deny', 'ห้าม'], ['permit', 'อนุญาต']], 'deny', 'ผล')],
      ['proto', 'ชนิด', '', dropdown([['any', 'ทั้งหมด'], ['icmp', 'ICMP (Ping)'], ['http', 'HTTP (เว็บ รวม TCP)'], ['https', 'HTTPS (พอร์ต 443)'], ['dns', 'DNS'], ['dhcp', 'DHCP'], ['esp', 'ESP (VPN)'], ['gre', 'GRE (อุโมงค์)'], ['ssh', 'SSH และ SFTP'], ['telnet', 'Telnet'], ['snmp', 'SNMP'], ['syslog', 'Syslog'], ['ntp', 'NTP'], ['tftp', 'TFTP'], ['radius', 'RADIUS'], ['tacacs', 'TACACS+']], 'any', 'ชนิด')],
      ['port', 'เข้าทาง', '', dropdown([['-1', 'ทุกพอร์ต'], ...net.ifaces(dev).filter((x) => !x.tunnel).map((x) => [x.key, x.name])], '-1', 'เข้าทาง')],
      ['src', 'ต้นทาง', '192.168.2.0/24'], ['dst', 'ปลายทาง', '192.168.3.0/24'],
    ], 'เพิ่ม', (v) => {
      const src = parse(v.src);
      const dst = parse(v.dst);
      if (!src) return 'ต้นทางไม่ถูกต้อง (ตัวอย่าง 192.168.2.0/24 หรือเว้นว่างไว้แทนทั้งหมด)';
      if (!dst) return 'ปลายทางไม่ถูกต้อง (ตัวอย่าง 192.168.3.10 หรือเว้นว่างไว้แทนทั้งหมด)';
      const [port, vlan = '0'] = v.port.split('.');
      change([...dev.acl, { action: v.action, proto: v.proto, port: Number(port), vlan: Number(vlan), src: src.ip, srcMask: src.mask, dst: dst.ip, dstMask: dst.mask }]);
      return '';
    });
    body.append(form, error, el('p', { className: 'muted', textContent: 'เว้นต้นทางหรือปลายทางว่างไว้ หมายถึงทั้งหมด' }));
    renderAcl6(dev, body);
  }

  /** กฎของ IPv6 แยกรายการจาก IPv4 เหมือนอุปกรณ์จริง แต่ใช้ “จำการสนทนา” และ “ทิ้งแบบไม่แจ้ง” ร่วมกัน */
  function renderAcl6(dev, body) {
    const cidr = (ip, prefix) => (prefix === 0 ? 'ทั้งหมด' : `${ip}/${prefix}`);
    const change = (patch) => {
      dev.flows.clear();
      net.updateDevice(dev.id, patch);
      renderDeviceDialog();
    };
    body.append(el('h4', { className: 'section-title', textContent: 'กฎของ IPv6' }));
    const rows = dev.acl6.map((rule, index) => {
      const up = smallButton('เลื่อนขึ้น', () => {
        const acl6 = [...dev.acl6];
        [acl6[index - 1], acl6[index]] = [acl6[index], acl6[index - 1]];
        change({ acl6 });
      });
      up.disabled = index === 0;
      return [
        String(index + 1),
        el('span', { className: rule.action === 'permit' ? 'tag' : 'tag warn', textContent: rule.action === 'permit' ? 'อนุญาต' : 'ห้าม' }),
        rule.proto === 'any' ? 'ทั้งหมด' : rule.proto.toUpperCase(),
        rule.port < 0 ? 'ทุกพอร์ต' : dev.ports[rule.port].name + (rule.vlan ? '.' + rule.vlan : ''),
        cidr(rule.src, rule.srcPrefix), cidr(rule.dst, rule.dstPrefix),
        el('span', {}, [up, ' ', smallButton('ลบ', () => change({ acl6: dev.acl6.filter((_, i) => i !== index) }), true)]),
      ];
    });
    const rest = dropdown([['permit', 'อนุญาต'], ['deny', 'ห้าม']], dev.acl6Default, 'กฎสุดท้ายของ IPv6');
    rest.id = 'acl6-default';
    rest.addEventListener('change', () => change({ acl6Default: rest.value }));
    rows.push(['สุดท้าย', rest, 'ทั้งหมด', 'ทุกพอร์ต', 'ทั้งหมด', 'ทั้งหมด', '']);
    body.append(wideTable(['ข้อ', 'ผล', 'ชนิด', 'เข้าทาง', 'ต้นทาง', 'ปลายทาง', ''], rows));
    const [form, error] = gridForm([
      ['action', 'ผล', '', dropdown([['deny', 'ห้าม'], ['permit', 'อนุญาต']], 'deny', 'ผลของกฎ IPv6')],
      ['proto', 'ชนิด', '', dropdown([['any', 'ทั้งหมด'], ['icmp', 'ICMPv6 (Ping)'], ['http', 'HTTP (เว็บ รวม TCP)'], ['https', 'HTTPS (พอร์ต 443)'], ['dns', 'DNS'], ['dhcp', 'DHCPv6']], 'any', 'ชนิดของกฎ IPv6')],
      ['port', 'เข้าทาง', '', dropdown([['-1', 'ทุกพอร์ต'], ...net.ifaces(dev).filter((x) => !x.tunnel).map((x) => [x.key, x.name])], '-1', 'เข้าทางของกฎ IPv6')],
      ['src', 'ต้นทาง', '2001:db8:1::/64'], ['dst', 'ปลายทาง', '2001:db8:3::10'],
    ], 'เพิ่ม', (v) => {
      const parse = (value) => {
        if (!value) return { ip: '::', prefix: 0 };
        return parseV6(value.includes('/') ? value : value + '/128', true);
      };
      const src = parse(v.src);
      const dst = parse(v.dst);
      if (typeof src === 'string') return 'ต้นทางไม่ถูกต้อง (ตัวอย่าง 2001:db8:1::/64 หรือเว้นว่างไว้แทนทั้งหมด)';
      if (typeof dst === 'string') return 'ปลายทางไม่ถูกต้อง (ตัวอย่าง 2001:db8:3::10 หรือเว้นว่างไว้แทนทั้งหมด)';
      const [port, vlan = '0'] = v.port.split('.');
      change({ acl6: [...dev.acl6, {
        action: v.action, proto: v.proto, port: Number(port), ...(Number(vlan) ? { vlan: Number(vlan) } : {}),
        src: NL.V6.networkOf(src.ip, src.prefix), srcPrefix: src.prefix, dst: NL.V6.networkOf(dst.ip, dst.prefix), dstPrefix: dst.prefix,
      }] });
      return '';
    });
    form.id = 'acl6-form';
    form.classList.add('section-title');
    body.append(form, error, el('p', { className: 'muted', textContent: 'การถามหา MAC และ Prefix (NDP) ผ่านได้เสมอ ไม่ขึ้นกับกฎเหล่านี้' }));
  }

  /* ---------- Router: NAT ---------- */
  function renderNat(dev, body) {
    const ifaces = net.ifaces(dev);
    const inside = ifaces.some((x) => x.nat === 'inside');
    const outside = ifaces.find((x) => x.nat === 'outside');
    if (!inside || !outside) {
      body.append(el('p', { className: 'muted', textContent: 'NAT ยังไม่ทำงาน ให้ไปที่แท็บตั้งค่า เลือกพอร์ตฝั่งบ้านเป็น Inside และพอร์ตฝั่งอินเทอร์เน็ตเป็น Outside' }));
    }

    body.append(el('h4', { className: 'section-title', textContent: 'Port Forwarding: ให้คนนอกเข้าถึงเว็บข้างใน' }));
    const change = (forwards) => {
      net.updateDevice(dev.id, { forwards });
      renderDeviceDialog();
    };
    const publicIp = (outside && outside.ip) || 'IP ภายนอก';
    if (dev.forwards.length) {
      body.append(nodeTable(['คนนอกเรียก', 'ส่งต่อไปที่', ''], dev.forwards.map((x, index) => [
        `${publicIp}:${x.outPort}`, `${x.ip}:${x.inPort}`, smallButton('ลบ', () => change(dev.forwards.filter((_, i) => i !== index)), true),
      ])));
    }
    const [form, error] = gridForm([['outPort', 'พอร์ตภายนอก', '8080'], ['ip', 'IP ของ Server ข้างใน', '192.168.1.10'], ['inPort', 'พอร์ตของ Server', '80']], 'เพิ่ม', (v) => {
      if (!NL.validPort(v.outPort)) return 'พอร์ตภายนอกต้องเป็นเลข 1 ถึง 65535';
      if (NL.parseIp(v.ip) === null) return 'IP ของ Server ข้างในไม่ถูกต้อง';
      if (!NL.validPort(v.inPort)) return 'พอร์ตของ Server ต้องเป็นเลข 1 ถึง 65535';
      if (dev.forwards.some((x) => x.outPort === Number(v.outPort))) return `พอร์ตภายนอก ${v.outPort} ถูกใช้แล้ว ลบของเดิมก่อน`;
      change([...dev.forwards, { outPort: Number(v.outPort), ip: cleanIp(v.ip), inPort: Number(v.inPort) }]);
      return '';
    });
    body.append(form, error);

    /** บันทึกค่า NAT แล้วล้างรายการที่จำไว้ เพราะ IP ที่ใช้แปลงเปลี่ยนไป */
    const save = (patch) => {
      dev.nat.clear();
      net.updateDevice(dev.id, patch);
      renderDeviceDialog();
    };
    const ownIp = (ip) => ifaces.some((x) => x.ip === ip);
    const wanNote = (ip) => {
      if (outside && outside.ip && !NL.sameSubnet(outside.ip, ip, outside.mask)) toast(`${ip} ไม่ได้อยู่วงเดียวกับ ${outside.name} Router ฝั่งนอกต้องมีเส้นทางมาหา IP นี้`);
    };
    body.append(el('h4', { className: 'section-title', textContent: 'NAT แบบ Static: 1 เครื่องข้างในได้ IP ภายนอกของตัวเอง' }));
    if (dev.natStatic.length) {
      body.append(nodeTable(['IP ภายใน', 'IP ภายนอก', ''], dev.natStatic.map((x, index) => [x.inside, x.outside, smallButton('ลบ', () => save({ natStatic: dev.natStatic.filter((_, i) => i !== index) }), true)])));
    }
    const [pairForm, pairError] = gridForm([['inside', 'IP ภายใน', '192.168.1.10'], ['outside', 'IP ภายนอก', '203.0.113.10']], 'จับคู่', (v) => {
      if (NL.parseIp(v.inside) === null) return 'IP ภายในไม่ถูกต้อง';
      if (NL.parseIp(v.outside) === null) return 'IP ภายนอกไม่ถูกต้อง';
      const pair = { inside: cleanIp(v.inside), outside: cleanIp(v.outside) };
      if (ownIp(pair.outside)) return 'IP ภายนอกต้องไม่ใช่ IP ของพอร์ต ให้ใช้ IP อื่นที่ผู้ให้บริการให้มา';
      if (dev.natStatic.some((x) => x.inside === pair.inside || x.outside === pair.outside)) return 'IP นี้ถูกจับคู่ไว้แล้ว ลบของเดิมก่อน';
      if (dev.natStatic.length >= NL.LIST_MAX) return `เพิ่มได้ไม่เกิน ${NL.LIST_MAX} คู่`;
      wanNote(pair.outside);
      save({ natStatic: [...dev.natStatic, pair] });
      return '';
    });
    pairForm.id = 'nat-static';
    body.append(pairForm, pairError);

    body.append(el('h4', { className: 'section-title', textContent: 'Pool: IP ภายนอกหลายตัวให้เครื่องข้างในใช้' }));
    const pool = dev.natPool;
    const share = dropdown([['', 'เครื่องละ 1 IP'], ['1', 'ใช้ IP เดียวร่วมกัน (Overload)']], pool.overload ? '1' : '', 'วิธีใช้ Pool');
    const [poolForm, poolError] = gridForm([['start', 'IP แรก', '203.0.113.20'], ['end', 'IP สุดท้าย', '203.0.113.30'], ['overload', 'วิธีใช้', '', share]], 'บันทึก Pool', (v) => {
      if (!v.start && !v.end) return 'ใส่ IP แรกและ IP สุดท้าย';
      const range = { start: v.start, end: v.end || v.start };
      if (!NL.isRange(range)) return 'IP แรกและ IP สุดท้ายไม่ถูกต้อง หรือ IP แรกมากกว่า IP สุดท้าย';
      wanNote(cleanIp(range.start));
      save({ natPool: { start: cleanIp(range.start), end: cleanIp(range.end), overload: Boolean(v.overload) } });
      return '';
    });
    poolForm.id = 'nat-pool';
    poolForm.elements.start.value = pool.start;
    poolForm.elements.end.value = pool.end;
    if (pool.start) poolForm.append(smallButton('เลิกใช้ Pool', () => save({ natPool: { start: '', end: '', overload: false } }), true));
    body.append(poolForm, poolError, el('p', { className: 'muted', textContent: pool.start ? 'เครื่องที่ไม่ได้จับคู่แบบ Static จะใช้ IP จาก Pool นี้' : 'ยังไม่ได้ใช้ Pool ทุกเครื่องจึงใช้ IP ของพอร์ต Outside ร่วมกัน (PAT)' }));

    body.append(el('h4', { className: 'section-title', textContent: 'การแปลงที่กำลังจำอยู่' }));
    if (!dev.nat.size) {
      body.append(el('p', { className: 'muted', textContent: 'ยังไม่มี ตารางจะขึ้นเมื่อมีข้อมูลข้ามระหว่าง Inside กับ Outside' }));
      return;
    }
    const rows = [...dev.nat].map(([id, x]) => [
      x.proto,
      x.outPort ? `${x.inside}:${x.inPort}` : `${x.inside} #${id}`,
      x.outPort ? `${x.outside}:${x.outPort}` : `${x.outside} #${id}`,
      x.dst,
    ]);
    body.append(dataTable(['ชนิด', 'ฝั่งภายใน', 'ฝั่งภายนอก', 'คุยกับ'], rows.reverse()));
    body.append(el('p', { className: 'muted dialog-foot', textContent: 'รหัสหลัง # ใช้แยกว่าคำตอบที่กลับมาเป็นของเครื่องไหน อุปกรณ์จริงใช้หมายเลขพอร์ตหรือ ICMP ID' }));
  }

  /* ---------- Router: IP รายพอร์ต ---------- */
  function renderRouterConfig(dev, body) {
    const form = el('form', { className: 'router-form', noValidate: true });
    const name = el('input', { id: 'f-name', value: dev.name, maxLength: 24, autocomplete: 'off', spellcheck: false });
    form.append(el('div', { className: 'name-row' }, [el('label', { htmlFor: 'f-name', textContent: 'ชื่ออุปกรณ์' }), name]));
    const inputs = [];
    const ospf = NL.Routing.protocolsOf(net, dev).includes('ospf');
    const rows = dev.ports.map((port, index) => {
      const ip = el('input', { id: 'f-ip-' + index, value: port.ip, placeholder: `192.168.${index + 1}.254`, autocomplete: 'off', spellcheck: false });
      const mask = el('input', { id: 'f-mask-' + index, value: port.mask, autocomplete: 'off', spellcheck: false });
      ip.setAttribute('aria-label', `IP Address ของ ${port.name}`);
      mask.setAttribute('aria-label', `Subnet Mask ของ ${port.name}`);
      const nat = dropdown([['', 'ไม่ใช้'], ['inside', 'Inside'], ['outside', 'Outside']], port.nat, `NAT ของ ${port.name}`);
      nat.id = 'f-nat-' + index;
      const helper = el('input', { id: 'f-helper-' + index, value: port.helper, placeholder: 'ไม่ใช้', autocomplete: 'off', spellcheck: false });
      helper.setAttribute('aria-label', `DHCP Relay ของ ${port.name}`);
      const cost = el('input', { id: 'f-cost-' + index, value: port.cost, inputMode: 'numeric', autocomplete: 'off' });
      cost.setAttribute('aria-label', `OSPF Cost ของ ${port.name}`);
      const open = checkbox(!port.off, `เปิดใช้ ${port.name}`, 'f-open-' + index);
      const desc = textInput(port.desc, `คำอธิบายของ ${port.name}`, { id: 'f-desc-' + index, maxLength: NL.PORT_TEXT });
      inputs.push({ ip, mask, nat, helper, cost, open, desc });
      return el('tr', {}, [
        el('td', {}, [portCell(dev, index)]),
        el('td', {}, [open]),
        el('td', {}, [ip]),
        el('td', {}, [mask]),
        el('td', {}, [nat]),
        el('td', {}, [helper]),
        ...(ospf ? [el('td', {}, [cost])] : []),
        el('td', {}, [desc]),
      ]);
    });
    const head = el('tr', {}, ['พอร์ต', 'เปิด', 'IP Address', 'Subnet Mask', 'NAT', 'DHCP Relay', ...(ospf ? ['Cost'] : []), 'คำอธิบาย'].map((h) => el('th', { textContent: h })));
    form.append(el('div', { className: 'port-table table-scroll' }, [el('table', { className: 'data-table' }, [el('thead', {}, [head]), el('tbody', {}, rows)])]));
    const error = el('div', { className: 'form-error' });
    error.setAttribute('role', 'alert');
    form.append(error, el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }));
    form.append(el('p', { className: 'muted section-title', textContent: 'IP ของแต่ละพอร์ตคือ Default Gateway ของเครื่องในวงนั้น และทุกพอร์ตต้องอยู่คนละวงกัน ส่วน DHCP Relay คือ IP ของ DHCP Server ที่อยู่ต่างวง' }));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const newName = name.value.trim();
      if (!newName) {
        error.textContent = 'กรุณาใส่ชื่ออุปกรณ์';
        return;
      }
      const values = [];
      for (let i = 0; i < inputs.length; i++) {
        const portName = dev.ports[i].name;
        let ip = inputs[i].ip.value.trim();
        let mask = inputs[i].mask.value.trim();
        const nat = inputs[i].nat.value;
        const helper = inputs[i].helper.value.trim();
        const cost = Number(inputs[i].cost.value);
        if (!Number.isInteger(cost) || cost < 1 || cost > 65535) {
          error.textContent = `${portName}: Cost ต้องเป็นเลข 1 ถึง 65535`;
          return;
        }
        if (helper && NL.parseIp(helper) === null) {
          error.textContent = `${portName}: DHCP Relay ต้องเป็น IP ของ DHCP Server`;
          return;
        }
        if (!ip) {
          values.push({ ip: '', mask: NL.isValidMask(mask) ? mask : '255.255.255.0', nat, cost, helper: cleanIp(helper) });
          continue;
        }
        const problem = NL.validateHostIp(ip, mask);
        if (problem) {
          error.textContent = `${portName}: ${problem}`;
          return;
        }
        ip = NL.ipToStr(NL.parseIp(ip));
        mask = NL.ipToStr(NL.parseIp(mask));
        const clash = values.findIndex((v) => v.ip && NL.subnetsOverlap(v.ip, v.mask, ip, mask));
        if (clash >= 0) {
          error.textContent = `${portName} อยู่วงเดียวกับ ${dev.ports[clash].name} แต่ละพอร์ตต้องอยู่คนละวง`;
          return;
        }
        const sub = net.ifaces(dev).find((x) => x.ip && (x.vlan || x.tunnel) && NL.subnetsOverlap(x.ip, x.mask, ip, mask));
        if (sub) {
          error.textContent = `${portName} อยู่วงเดียวกับ ${sub.name} แต่ละทางเข้าออกต้องอยู่คนละวง`;
          return;
        }
        values.push({ ip, mask, nat, cost, helper: cleanIp(helper) });
      }
      for (const value of values) {
        const twin = value.ip && net.ownerOfIp(value.ip, dev.id);
        if (twin) toast(`IP ${value.ip} ซ้ำกับ ${twin.name}`, 'error');
      }
      values.forEach((value, i) => Object.assign(dev.ports[i], value, { off: !inputs[i].open.checked, desc: inputs[i].desc.value.trim() }));
      for (const d of net.devices.values()) d.arp.clear();
      dev.nat.clear();
      dev.flows.clear();
      net.updateDevice(dev.id, { name: newName });
      deviceDialog.close();
      toast(`บันทึกค่า ${newName} แล้ว`, 'ok');
    });
    body.append(form);
    setTimeout(() => inputs[0].ip.focus(), 0);
  }

  /* ---------- Router: ตาราง Routing ---------- */
  function renderRoutes(dev, body) {
    const protocol = dropdown([['', 'ไม่ใช้'], ['rip', 'RIP (นับ Router ที่ผ่าน)'], ['ospf', 'OSPF (รวม Cost)'], ['eigrp', 'EIGRP (ความเร็วและความหน่วง)']], dev.routing, 'แลกเส้นทางอัตโนมัติ');
    protocol.id = 'r-protocol';
    protocol.addEventListener('change', () => {
      net.updateDevice(dev.id, { routing: protocol.value });
      renderDeviceDialog();
    });
    body.append(el('div', { className: 'routing-row' }, [el('label', { htmlFor: 'r-protocol', textContent: 'แลกเส้นทางอัตโนมัติ' }), protocol]));
    const used = NL.Routing.protocolsOf(net, dev);
    if (used.length) {
      const names = [...new Set(dev.neighbors.map((x) => net.devices.get(x.id).name))];
      body.append(el('p', {
        className: 'muted learner-note',
        textContent: names.length
          ? `เพื่อนบ้าน: ${names.join(', ')}  ${dev.border ? 'เครื่องนี้เป็น ABR ต่อ Area อื่นเข้ากับ Area 0  ' : ''}ประกาศเฉพาะวงที่ต่อตรงและที่เรียนรู้มา ถ้าจะให้รวม Static Route หรือโปรโตคอลอื่น ตั้งที่ “แลกและรวมเส้นทาง”`
          : `ยังไม่มีเพื่อนบ้าน Router อีกฝั่งต้องเปิด ${used.map((x) => x.toUpperCase()).join(' หรือ ')} และอยู่วงเดียวกัน (Subnet Mask ตรงกัน)`,
      }));
      if (dev.strangers.length) {
        body.append(el('ul', { className: 'port-issues' }, dev.strangers.map((x) => el('li', {}, [el('span', { textContent: `${net.devices.get(x.id).name} (${x.ip}) ยังไม่เป็นเพื่อนบ้าน: ${x.why}` })]))));
      }
      const spots = net.ifaces(dev).filter((x) => x.ip);
      if (spots.length) {
        const ospf = used.includes('ospf');
        const setExtra = (iface, values) => {
          const slot = slotFor(dev, iface);
          NL.setExtras(slot, { ...slot, ...values });
          net.updateDevice(dev.id, {});
          renderDeviceDialog();
        };
        body.append(wideTable(['พอร์ต', 'IP', ...(ospf ? ['Area'] : []), 'Passive'], spots.map((x) => {
          const quiet = checkbox(x.passive, `Passive ของ ${x.name}`, 'r-passive-' + x.name);
          quiet.addEventListener('change', () => setExtra(x, { passive: quiet.checked }));
          const area = textInput(x.area, `Area ของ ${x.name}`, { id: 'r-area-' + x.name, inputMode: 'numeric', className: 'short-input' });
          area.addEventListener('change', () => {
            if (NL.wholeIn(area.value.trim(), 0, NL.MAX_AREA)) setExtra(x, { area: Number(area.value) });
            else {
              area.value = x.area;
              toast(`Area ต้องเป็นเลข 0 ถึง ${NL.MAX_AREA}`, 'error');
            }
          });
          return [x.name, `${x.ip}/${NL.prefixLength(x.mask)}`, ...(ospf ? [NL.Routing.protocolOf(dev, x) === 'ospf' ? area : '-'] : []), quiet];
        })));
        body.append(el('p', { className: 'muted learner-note', textContent: `Passive = ยังประกาศวงนี้ให้คนอื่น แต่ไม่คุยกับใครทางพอร์ตนี้ เหมาะกับพอร์ตที่มีแต่เครื่องผู้ใช้${ospf ? ' ส่วน Area ของสองฝั่งต้องตรงกัน และ Area อื่นต้องต่อกับ Area 0' : ''}` }));
      }
    }
    const table = net.routingTable(dev);
    if (table.length) {
      const head = el('tr', {}, ['ปลายทาง', 'ส่งต่อไปที่', 'พอร์ต', 'ที่มา', 'Distance', ''].map((h) => el('th', { textContent: h })));
      const rows = table.map((route) => {
        const action = el('td');
        if (route.kind === 'static') {
          const remove = el('button', { type: 'button', className: 'danger', textContent: 'ลบ' });
          remove.addEventListener('click', () => {
            net.updateDevice(dev.id, { routes: dev.routes.filter((_, i) => i !== route.routeIndex) });
            renderDeviceDialog();
          });
          action.append(remove);
        }
        const origin = {
          connected: 'ต่อตรง', static: `Static${route.track ? ` (IP SLA ${route.track})` : ''}`, rip: `RIP (${route.metric} hop)`, ospf: `OSPF${route.inter ? ' ข้าม Area' : ''}${route.ext ? ' จากนอก' : ''} (Cost ${route.metric})`,
          eigrp: `EIGRP${route.ext ? ' จากนอก' : ''} (Metric ${route.metric})`, bgp: `BGP (AS ${(route.path || []).join(' ')})`,
        }[route.kind];
        const failed = route.kind === 'static' && route.track && !net.trackOf(dev, route).up;
        const state = route.drop ? ' (วงรวม ทิ้งข้อมูลที่ไม่มีวงย่อยรับ)' : failed ? ' (IP SLA ไม่ผ่าน)' : route.best ? '' : route.active ? ' (สำรอง)' : ' (ใช้ไม่ได้)';
        return el('tr', {}, [
          el('td', { className: 'mono', textContent: `${route.dest}/${NL.prefixLength(route.mask)}` }),
          el('td', { className: 'mono', textContent: route.via || '-' }),
          el('td', { className: 'mono', textContent: route.iface ? route.iface.name : '-' }),
          el('td', {
            className: route.best ? '' : route.active ? 'muted' : 'off',
            textContent: origin + state,
            title: route.best ? '' : route.active ? 'ใช้เมื่อทางที่ Distance น้อยกว่าใช้ไม่ได้' : failed ? net.trackOf(dev, route).why : 'พอร์ตยังไม่ได้ต่อสายหรือปิดอยู่ หรือไปไม่ถึง Next Hop',
          }),
          el('td', { className: 'mono', textContent: String(route.distance) }),
          action,
        ]);
      });
      body.append(el('div', { className: 'table-scroll' }, [el('table', { className: 'data-table', id: 'r-table' }, [el('thead', {}, [head]), el('tbody', {}, rows)])]));
    } else {
      body.append(el('p', { className: 'muted', textContent: 'ตารางยังว่าง ตั้ง IP ให้พอร์ตก่อน แล้ววงที่ต่อตรงจะขึ้นที่นี่เอง' }));
    }

    body.append(el('h4', { className: 'section-title', textContent: 'เพิ่ม Static Route' }));
    const form = el('form', { className: 'route-form', noValidate: true });
    const add = (label, id, placeholder) => {
      const input = el('input', { id, placeholder, autocomplete: 'off', spellcheck: false });
      form.append(el('label', {}, [label, input]));
      return input;
    };
    const dest = add('วงปลายทาง', 'r-dest', '192.168.3.0');
    const mask = add('Subnet Mask', 'r-mask', '255.255.255.0');
    const via = add('Next Hop', 'r-via', '10.0.0.2');
    const far = add('Distance', 'r-distance', '1');
    const track = dropdown([['', 'ใช้เสมอ'], ...dev.rt.slas.map((x) => [String(x.id), `IP SLA ${x.id} (${x.target || 'ยังไม่ตั้ง'})`])], '', 'ใช้เมื่อ IP SLA ผ่าน');
    track.id = 'r-track';
    if (dev.rt.slas.length) {
      form.classList.add('tracked');
      form.append(el('label', {}, ['ใช้เมื่อ IP SLA ผ่าน', track]));
    }
    const error = el('div', { className: 'form-error' });
    error.setAttribute('role', 'alert');
    form.append(el('button', { type: 'submit', className: 'primary', textContent: 'เพิ่ม' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const route = { dest: dest.value.trim(), mask: mask.value.trim(), via: via.value.trim() };
      if (NL.parseIp(route.dest) === null) error.textContent = 'วงปลายทางไม่ถูกต้อง (ตัวอย่าง 192.168.3.0)';
      else if (!NL.isValidRouteMask(route.mask)) error.textContent = 'Subnet Mask ไม่ถูกต้อง (ตัวอย่าง 255.255.255.0)';
      else if (NL.parseIp(route.via) === null) error.textContent = 'Next Hop ไม่ถูกต้อง (ใส่ IP ของ Router ตัวถัดไป)';
      else if (far.value.trim() && !NL.wholeIn(far.value.trim(), 1, 254)) error.textContent = 'Distance ต้องเป็นเลข 1 ถึง 254';
      else {
        route.mask = NL.ipToStr(NL.parseIp(route.mask));
        route.via = NL.ipToStr(NL.parseIp(route.via));
        route.dest = NL.networkOf(route.dest, route.mask);
        if (net.ipsOf(dev).includes(route.via)) error.textContent = 'Next Hop ต้องเป็น IP ของ Router ตัวถัดไป ไม่ใช่ของตัวเอง';
        else if (!net.ifaces(dev).some((x) => x.ip && NL.sameSubnet(x.ip, route.via, x.mask))) error.textContent = 'Next Hop ต้องอยู่วงเดียวกับพอร์ตใดพอร์ตหนึ่งของ Router นี้';
        else if (dev.routes.some((x) => x.dest === route.dest && x.mask === route.mask && x.via === route.via)) error.textContent = 'มีเส้นทางไปวงนี้อยู่แล้ว ลบของเดิมก่อน';
        else if (dev.routes.some((x) => x.dest === route.dest && x.mask === route.mask && (x.distance || 1) === (Number(far.value) || 1))) error.textContent = 'มีเส้นทางไปวงนี้อยู่แล้ว ลบของเดิมก่อน หรือใส่ Distance ให้ต่างกันเพื่อทำเป็นทางสำรอง';
        else {
          if (Number(far.value) > 1) route.distance = Number(far.value);
          if (track.value) route.track = Number(track.value);
          net.updateDevice(dev.id, { routes: [...dev.routes, route] });
          renderDeviceDialog();
        }
      }
    });
    body.append(form, error, el('p', {
      className: 'muted',
      textContent: 'ใส่ 0.0.0.0 ทั้งวงปลายทางและ Subnet Mask เพื่อสร้าง Default Route สำหรับทุกวงที่ไม่อยู่ในตาราง ถ้ามีสองทางไปวงเดียวกัน ทางที่ Distance น้อยกว่าถูกใช้ก่อน (Static = 1, BGP = 20, EIGRP = 90, OSPF = 110, RIP = 120)',
    }));
  }

  /** ช่องที่เก็บค่าจริงของทางเข้าออก: พอร์ต, Sub-interface, อุโมงค์ หรือ VLAN ของ Switch */
  function slotFor(dev, iface) {
    if (iface.tunnel) return NL.Routing.tunnelSlot(dev, iface.name);
    if (iface.svi) return dev.svis.find((x) => x.vlan === iface.vlan);
    const port = dev.ports[iface.port];
    return iface.vlan ? port.subs.find((x) => x.vlan === iface.vlan) : port;
  }

  /* ---------- Gateway สำรอง ---------- */
  function renderStandby(dev, body) {
    body.append(el('p', { className: 'muted learner-note', textContent: 'Router หลายตัวใช้ IP ร่วมกันเป็น Default Gateway ตัวหลักเป็นคนตอบ ถ้าตัวหลักล่ม ตัวสำรองจะรับช่วงต่อเอง (หลักการเดียวกับ HSRP และ VRRP)' }));
    const spots = net.ifaces(dev).filter((x) => x.ip && !x.tunnel);
    if (!spots.length) {
      body.append(el('p', { className: 'muted', textContent: 'ตั้ง IP ให้พอร์ตก่อน' }));
      return;
    }
    const form = el('form', { className: 'router-form', noValidate: true });
    const inputs = [];
    const rows = spots.map((x) => {
      const s = x.standby || { group: '', ip: '', priority: 100, preempt: false };
      const id = (key) => `s-${key}-${x.name}`;
      const row = {
        iface: x,
        group: textInput(s.group, `กลุ่มของ ${x.name}`, { id: id('group'), placeholder: 'ไม่ใช้', inputMode: 'numeric', className: 'short-input' }),
        ip: textInput(s.ip, `IP ร่วมของ ${x.name}`, { id: id('ip'), placeholder: 'เช่น ' + x.ip.replace(/\d+$/, '254') }),
        priority: textInput(s.priority, `Priority ของ ${x.name}`, { id: id('priority'), inputMode: 'numeric', className: 'short-input' }),
        preempt: checkbox(s.preempt, `แย่งกลับของ ${x.name}`, id('preempt')),
      };
      inputs.push(row);
      const live = net.standby.get(dev.id + '|' + x.key);
      const problem = NL.Console.standbyProblem(x);
      const state = !x.standby ? '-' : problem || { active: 'ตัวหลัก', standby: `ตัวสำรอง (ตัวหลักคือ ${live.active})`, listen: `รอ (ตัวหลักคือ ${live.active})`, down: 'พอร์ตยังใช้งานไม่ได้' }[live.role];
      return [x.name, `${x.ip}/${NL.prefixLength(x.mask)}`, row.group, row.ip, row.priority, row.preempt, el('span', { className: !x.standby ? '' : live.role === 'active' || live.role === 'standby' ? 'tag' : 'tag warn', textContent: state })];
    });
    const error = alertLine();
    form.append(el('div', { className: 'port-table table-scroll' }, [nodeTable(['พอร์ต', 'IP ของพอร์ต', 'กลุ่ม', 'IP ร่วม', 'Priority', 'แย่งกลับ', 'สถานะ'], rows)]), error, el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = [];
      for (const { iface, group, ip, priority, preempt } of inputs) {
        if (!group.value.trim() && !ip.value.trim()) {
          values.push(null);
          continue;
        }
        const standby = { group: Number(group.value), ip: ip.value.trim(), priority: Number(priority.value), preempt: preempt.checked };
        let problem = '';
        if (!NL.wholeIn(group.value.trim(), 1, 255)) problem = 'กลุ่มต้องเป็นเลข 1 ถึง 255';
        else if (NL.parseIp(standby.ip) === null) problem = 'IP ร่วมไม่ถูกต้อง';
        else if (!NL.wholeIn(priority.value.trim(), 0, 255)) problem = 'Priority ต้องเป็นเลข 0 ถึง 255';
        else {
          standby.ip = cleanIp(standby.ip);
          problem = NL.validateHostIp(standby.ip, iface.mask) || NL.Console.standbyProblem({ ip: iface.ip, mask: iface.mask, standby });
        }
        if (problem) {
          error.textContent = `${iface.name}: ${problem}`;
          return;
        }
        values.push(standby);
      }
      inputs.forEach(({ iface }, i) => {
        const slot = slotFor(dev, iface);
        NL.setExtras(slot, { ...slot, standby: values[i] });
      });
      for (const d of net.devices.values()) d.arp.clear();
      net.updateDevice(dev.id, {});
      renderDeviceDialog();
      toast(`บันทึก Gateway สำรองของ ${dev.name} แล้ว`, 'ok');
    });
    body.append(form, el('p', { className: 'muted dialog-foot', textContent: 'ทุกตัวในกลุ่มต้องใช้เลขกลุ่มและ IP ร่วมเดียวกัน Priority มากกว่าได้เป็นตัวหลัก เปิด “แย่งกลับ” (Preempt) ถ้าต้องการให้ตัวที่ Priority สูงกว่ากลับมาเป็นตัวหลักทันทีเมื่อฟื้น แล้วตั้ง Default Gateway ของเครื่องลูกเป็น IP ร่วม' }));
  }

  /* ---------- BGP ---------- */
  function renderBgp(dev, body) {
    const { bgp } = dev;
    const save = (patch) => {
      net.updateDevice(dev.id, { bgp: { ...bgp, ...patch } });
      renderDeviceDialog();
    };
    body.append(el('p', { className: 'muted learner-note', textContent: 'BGP แลกเส้นทางระหว่างองค์กร แต่ละองค์กรมีเลข AS ของตัวเอง และเลือกทางที่ผ่าน AS น้อยที่สุด' }));
    const [asForm, asError] = gridForm([['as', 'เลข AS ของ Router นี้', '65001']], bgp.as ? 'เปลี่ยน' : 'เปิด BGP', (v) => {
      if (!NL.wholeIn(v.as, 1, NL.MAX_AS)) return `เลข AS ต้องเป็น 1 ถึง ${NL.MAX_AS}`;
      save({ as: Number(v.as) });
      return '';
    });
    asForm.id = 'bgp-as';
    asForm.elements.as.value = bgp.as || '';
    if (bgp.as) asForm.append(smallButton('ปิด BGP', () => {
      NL.Routing.stop(net, dev, 'bgp');
      renderDeviceDialog();
    }, true));
    body.append(asForm, asError);
    if (!bgp.as) return;

    body.append(el('h4', { className: 'section-title', textContent: 'เพื่อนบ้าน' }));
    if (dev.bgpPeers.length) {
      body.append(wideTable(['IP', 'AS', 'สถานะ', ''], dev.bgpPeers.map((x) => [x.ip, String(x.as), el('span', { className: x.up ? 'tag' : 'tag warn', textContent: x.up ? `เชื่อมต่อกับ ${net.devices.get(x.id).name} แล้ว` : x.why }), smallButton('ลบ', () => save({ peers: bgp.peers.filter((p) => p.ip !== x.ip) }), true)])));
    }
    const [peerForm, peerError] = gridForm([['ip', 'IP ของ Router อีกฝั่ง', '203.0.113.1'], ['as', 'AS ของอีกฝั่ง', '65002']], 'เพิ่ม', (v) => {
      if (NL.parseIp(v.ip) === null) return 'IP ของ Router อีกฝั่งไม่ถูกต้อง';
      if (!NL.wholeIn(v.as, 1, NL.MAX_AS)) return `เลข AS ต้องเป็น 1 ถึง ${NL.MAX_AS}`;
      if (bgp.peers.some((x) => x.ip === cleanIp(v.ip))) return 'มีเพื่อนบ้านนี้อยู่แล้ว ลบของเดิมก่อน';
      if (bgp.peers.length >= NL.LIST_MAX) return `เพิ่มได้ไม่เกิน ${NL.LIST_MAX} ราย`;
      save({ peers: [...bgp.peers, { ip: cleanIp(v.ip), as: Number(v.as) }] });
      return '';
    });
    peerForm.id = 'bgp-peer';
    body.append(peerForm, peerError);

    body.append(el('h4', { className: 'section-title', textContent: 'วงที่ประกาศ' }));
    const known = new Set(dev.bgpTable.filter((x) => !x.path.length).map((x) => x.dest + '/' + x.mask));
    if (bgp.networks.length) {
      body.append(nodeTable(['วง', 'สถานะ', ''], bgp.networks.map((x, index) => {
        const up = known.has(x.dest + '/' + x.mask);
        return [`${x.dest}/${NL.prefixLength(x.mask)}`, el('span', { className: up ? 'tag' : 'tag warn', textContent: up ? 'ประกาศอยู่' : 'ไม่มีวงนี้ในตาราง Routing' }), smallButton('ลบ', () => save({ networks: bgp.networks.filter((_, i) => i !== index) }), true)];
      })));
    }
    const [netForm, netError] = gridForm([['dest', 'วง', '192.168.1.0'], ['mask', 'Subnet Mask', '255.255.255.0']], 'ประกาศ', (v) => {
      const mask = v.mask || LAN_MASK;
      if (NL.parseIp(v.dest) === null) return 'วงไม่ถูกต้อง (ตัวอย่าง 192.168.1.0)';
      if (!NL.isValidRouteMask(mask)) return 'Subnet Mask ไม่ถูกต้อง';
      const x = { dest: NL.networkOf(v.dest, cleanIp(mask)), mask: cleanIp(mask) };
      if (bgp.networks.some((n) => n.dest === x.dest && n.mask === x.mask)) return 'ประกาศวงนี้อยู่แล้ว';
      if (bgp.networks.length >= NL.LIST_MAX) return `ประกาศได้ไม่เกิน ${NL.LIST_MAX} วง`;
      save({ networks: [...bgp.networks, x] });
      return '';
    });
    netForm.id = 'bgp-network';
    body.append(netForm, netError);

    body.append(el('h4', { className: 'section-title', textContent: 'ตาราง BGP' }));
    if (dev.bgpTable.length) body.append(wideTable(['วง', 'ส่งต่อไปที่', 'AS ที่ผ่าน'], dev.bgpTable.map((x) => [`${x.dest}/${NL.prefixLength(x.mask)}`, x.via || 'ของเครื่องนี้', x.path.join(' → ') || '-'])));
    else body.append(el('p', { className: 'muted', textContent: 'ยังว่าง เพิ่มวงที่จะประกาศ และรอเพื่อนบ้านเชื่อมต่อ' }));
    body.append(el('p', { className: 'muted dialog-foot', textContent: 'ใช้ได้ระหว่าง Router ที่ต่อวงเดียวกันและอยู่คนละ AS เส้นทางที่ได้จาก BGP จะไม่ถูกส่งต่อเข้า OSPF หรือ RIP ให้ใช้ Default Route ใน Router ตัวอื่นแทน' }));
  }

  /* ---------- IPv6 ---------- */
  /** แยก "ที่อยู่/ความยาว" คืน {ip, prefix} หรือข้อความผิดพลาด */
  function parseV6(value, network) {
    const [ip, bits = '64', extra] = value.trim().split('/');
    if (extra !== undefined || !/^\d{1,3}$/.test(bits) || Number(bits) > 128 || (!network && Number(bits) < 1)) return 'ความยาว Prefix ต้องเป็นเลข 1 ถึง 128 (ตัวอย่าง 2001:db8:1::10/64)';
    const problem = network ? (NL.V6.normal(ip) ? null : 'วงปลายทางไม่ถูกต้อง (ตัวอย่าง 2001:db8:3::/64)') : NL.V6.problem(ip);
    return problem || { ip: NL.V6.normal(ip), prefix: Number(bits) };
  }

  function clearNeighbors() {
    for (const d of net.devices.values()) d.arp.clear();
  }

  function renderHostV6(dev, body) {
    const now = dev.v6now;
    if (now) {
      body.append(dataTable(['ที่อยู่', 'ใช้ทำอะไร'], [
        [now.link, 'Link-local คุยได้เฉพาะในวงเดียวกัน'],
        [now.addr ? `${now.addr}/${now.prefix}` : '-', now.addr ? 'ใช้คุยข้ามวงได้' : dev.v6.mode === 'dhcp' ? 'ยังไม่ได้ที่อยู่จาก DHCPv6' : 'ยังไม่ได้ Prefix จาก Router'],
        [now.gateway || '-', 'Default Gateway'],
        ...(now.dns ? [[now.dns, 'DNS Server']] : []),
      ]));
    }
    const v6 = dev.v6;
    const mode = dropdown([['off', 'ไม่ใช้ IPv6'], ['auto', 'รับอัตโนมัติจาก Router (SLAAC)'], ['dhcp', 'รับจาก DHCPv6 Server'], ['static', 'ตั้งเอง']], v6.mode, 'วิธีรับที่อยู่ IPv6');
    const [form, error] = gridForm([['mode', 'วิธีรับที่อยู่', '', mode], ['addr', 'ที่อยู่/Prefix', '2001:db8:1::10/64'], ['gateway', 'Default Gateway', '2001:db8:1::1'], ['dns', 'DNS Server', 'ไม่บังคับ']], 'บันทึก', (v) => {
      const { addr: oldAddr, prefix: oldPrefix, gateway: oldGateway } = dev.v6;
      const next = { mode: v.mode, addr: oldAddr, prefix: oldPrefix, gateway: oldGateway };
      if (v.dns && !NL.V6.usable(v.dns)) return 'DNS Server ต้องเป็น IPv6 (ตัวอย่าง 2001:db8:3::10)';
      if (v.dns) next.dns = NL.V6.normal(v.dns);
      if (v.mode === 'dhcp') dev.dhcp6Tried = null; // autoDhcp จะเริ่มขอที่อยู่ให้เมื่อบันทึกค่า
      if (v.mode === 'static') {
        const parsed = parseV6(v.addr);
        if (typeof parsed === 'string') return parsed;
        if (v.gateway && !NL.V6.normal(v.gateway)) return 'Default Gateway ไม่ถูกต้อง';
        Object.assign(next, { addr: parsed.ip, prefix: parsed.prefix, gateway: NL.V6.normal(v.gateway) });
      }
      clearNeighbors();
      net.updateDevice(dev.id, { v6: next });
      renderDeviceDialog();
      toast('บันทึก IPv6 แล้ว', 'ok');
      return '';
    });
    form.classList.add('section-title', 'stack');
    const { addr, gateway, dns } = form.elements;
    dns.value = v6.dns || '';
    addr.value = v6.addr ? `${v6.addr}/${v6.prefix}` : '';
    gateway.value = v6.gateway;
    const lock = () => {
      addr.disabled = gateway.disabled = mode.value !== 'static';
      dns.disabled = mode.value === 'off' || mode.value === 'dhcp';
    };
    mode.addEventListener('change', lock);
    lock();
    body.append(form, error, el('p', { className: 'muted', textContent: 'ขอที่อยู่จาก DHCPv6 ใหม่ด้วย ipconfig /renew6 ทดสอบใน Command Prompt ด้วย ping 2001:db8:1::10 หรือ curl http://[2001:db8:1::10]' }));
  }

  function renderRouterV6(dev, body) {
    const ospf = dropdown([['', 'ไม่ใช้'], ['ospf', 'OSPFv3 (รวม Cost)']], dev.routing6, 'แลกเส้นทาง IPv6 อัตโนมัติ');
    ospf.id = 'r6-protocol';
    ospf.addEventListener('change', () => {
      net.updateDevice(dev.id, { routing6: ospf.value });
      renderDeviceDialog();
    });
    body.append(el('div', { className: 'routing-row' }, [el('label', { htmlFor: 'r6-protocol', textContent: 'แลกเส้นทาง IPv6 อัตโนมัติ' }), ospf]));
    if (dev.routing6) {
      const names = [...new Set(dev.neighbors6.map((x) => net.devices.get(x.id).name))];
      body.append(el('p', { className: 'muted learner-note', textContent: names.length ? `เพื่อนบ้าน: ${names.join(', ')}  ใช้ Area, Cost และ Passive ค่าเดียวกับ OSPF ของ IPv4` : 'ยังไม่มีเพื่อนบ้าน Router อีกฝั่งต้องเปิด OSPFv3 และมีที่อยู่ IPv6 ที่พอร์ตนั้น' }));
      if (dev.strangers6.length) body.append(el('ul', { className: 'port-issues' }, dev.strangers6.map((x) => el('li', {}, [el('span', { textContent: `${net.devices.get(x.id).name} ยังไม่เป็นเพื่อนบ้าน: ${x.why}` })]))));
    }
    const spots = net.ifaces(dev).filter((x) => !x.tunnel);
    const box = (value, placeholder, label) => textInput(value, label, { placeholder, className: 'mono' });
    const inputs = spots.map((x) => ({
      addr: box(x.ip6 ? `${x.ip6}/${x.prefix6}` : '', '2001:db8:1::1/64', `IPv6 ของ ${x.name}`),
      relay: box(x.helper6, 'ไม่ใช้', `DHCPv6 Relay ของ ${x.name}`),
    }));
    const form = el('form', { className: 'router-form', noValidate: true }, [
      el('div', { className: 'port-table' }, [wideTable(['พอร์ต', 'ที่อยู่ IPv6/Prefix', 'DHCPv6 Relay', 'ต่อกับ'], spots.map((x, i) => [x.name, inputs[i].addr, inputs[i].relay, x.vlan ? `VLAN ${x.vlan}` : peerName(dev, x.port)]))]),
    ]);
    const error = alertLine();
    form.append(error, el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = [];
      for (const [i, { addr, relay }] of inputs.entries()) {
        const parsed = addr.value.trim() ? parseV6(addr.value) : { ip: '', prefix: 64 };
        const twin = typeof parsed === 'string' || !parsed.ip ? -1 : values.findIndex((x) => x.ip && NL.V6.inside(parsed.ip, x.ip, Math.min(x.prefix, parsed.prefix)));
        const helper = relay.value.trim();
        let problem = typeof parsed === 'string' ? parsed : '';
        if (twin >= 0) problem = `อยู่วงเดียวกับ ${spots[twin].name} แต่ละพอร์ตต้องอยู่คนละวง`;
        else if (helper && !NL.V6.usable(helper)) problem = 'DHCPv6 Relay ต้องเป็น IPv6 ของ DHCPv6 Server';
        if (problem) {
          error.textContent = `${spots[i].name}: ${problem}`;
          return;
        }
        values.push({ ...parsed, helper6: helper ? NL.V6.normal(helper) : '' });
      }
      values.forEach((x, i) => {
        const slot = slotFor(dev, spots[i]);
        if (spots[i].vlan) {
          for (const key of ['ip6', 'prefix6', 'helper6']) delete slot[key];
          Object.assign(slot, NL.V6.portSettings({ ip6: x.ip, prefix6: x.prefix, helper6: x.helper6 }));
        } else Object.assign(slot, { ip6: x.ip, prefix6: x.prefix, helper6: x.helper6 });
      });
      clearNeighbors();
      net.updateDevice(dev.id, {});
      renderDeviceDialog();
      toast('บันทึก IPv6 แล้ว', 'ok');
    });
    body.append(form, el('p', { className: 'muted', textContent: 'พอร์ตที่ใช้ /64 จะแจก Prefix ให้เครื่องในวงเองเมื่อเครื่องตั้งเป็นอัตโนมัติ ส่วนกฎ ACL ของ IPv6 อยู่ในแท็บ ACL' }));

    body.append(el('h4', { className: 'section-title', textContent: 'เส้นทาง IPv6' }));
    const table = net.routingTable6(dev);
    if (table.length) {
      body.append(wideTable(['ปลายทาง', 'ส่งต่อไปที่', 'พอร์ต', 'ที่มา', ''], table.map((route) => [
        `${route.dest}/${route.prefix}`,
        route.via || '-',
        route.iface ? route.iface.name : '-',
        { static: 'Static', connected: 'ต่อตรง', ospf: `OSPFv3 Cost ${route.metric}${route.inter ? ' ข้าม Area' : ''}` }[route.kind] + (route.best ? '' : route.active ? ' (สำรอง)' : ' (ใช้ไม่ได้)'),
        route.kind === 'static' ? smallButton('ลบ', () => {
          net.updateDevice(dev.id, { routes6: dev.routes6.filter((_, i) => i !== route.routeIndex) });
          renderDeviceDialog();
        }, true) : '',
      ])));
    } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มีเส้นทาง ตั้งที่อยู่ให้พอร์ตก่อน' }));
    const [add, addError] = gridForm([['dest', 'วงปลายทาง', '2001:db8:3::/64'], ['via', 'Next Hop', '2001:db8:12::2']], 'เพิ่ม', (v) => {
      const dest = parseV6(v.dest, true);
      if (typeof dest === 'string') return dest;
      const via = NL.V6.normal(v.via);
      if (!via) return 'Next Hop ไม่ถูกต้อง (ใส่ที่อยู่ IPv6 ของ Router ตัวถัดไป)';
      if (net.ifaces6(dev).some((x) => x.ip6 === via)) return 'Next Hop ต้องเป็นของ Router ตัวถัดไป ไม่ใช่ของตัวเอง';
      if (!net.ifaces6(dev).some((x) => NL.V6.inside(via, x.ip6, x.prefix6))) return 'Next Hop ต้องอยู่วงเดียวกับพอร์ตใดพอร์ตหนึ่งของ Router นี้';
      const route = { dest: NL.V6.networkOf(dest.ip, dest.prefix), prefix: dest.prefix, via };
      if (dev.routes6.some((x) => x.dest === route.dest && x.prefix === route.prefix)) return 'มีเส้นทางไปวงนี้อยู่แล้ว ลบของเดิมก่อน';
      net.updateDevice(dev.id, { routes6: [...dev.routes6, route] });
      renderDeviceDialog();
      return '';
    });
    body.append(add, addError, el('p', { className: 'muted', textContent: 'ใส่ ::/0 เพื่อสร้าง Default Route' }));
  }

  function dataTable(headers, rows) {
    const head = el('tr', {}, headers.map((h) => el('th', { textContent: h })));
    const body = rows.map((cells) => el('tr', {}, cells.map((c) => el('td', { className: 'mono', textContent: c }))));
    return el('table', { className: 'data-table' }, [el('thead', {}, [head]), el('tbody', {}, body)]);
  }

  function renderTable(dev, body) {
    const isSwitch = openDevice.tab === 'mac';
    const rows = isSwitch
      ? [...dev.macTable.values()].map((x) => [x.mac, String(x.vlan), dev.ports[x.port].name])
      : [...dev.arp].map(([ip, mac]) => [ip, mac]);
    if (!rows.length) {
      body.append(el('p', {
        className: 'muted',
        textContent: isSwitch
          ? 'ตารางยังว่าง อุปกรณ์นี้จะเรียนรู้ MAC เมื่อมีเฟรมวิ่งผ่าน'
          : 'ตารางยังว่าง อุปกรณ์นี้จะถาม ARP เมื่อต้องส่งข้อมูล',
      }));
      return;
    }
    body.append(dataTable(isSwitch ? ['MAC Address', 'VLAN', 'พอร์ต'] : ['IP Address', 'MAC Address'], rows));
    const clear = el('button', { type: 'button', textContent: 'ล้างตาราง' });
    clear.addEventListener('click', () => {
      (isSwitch ? dev.macTable : dev.arp).clear();
      renderDeviceDialog();
    });
    body.append(el('div', { className: 'table-actions' }, [clear]));
  }

  function refreshTables(devId) {
    if (openTool && openTool.kind === 'tables') openTool.render();
    if (!openDevice || !['mac', 'arp', 'nat', 'logs', 'inbox'].includes(openDevice.tab)) return;
    if (devId && devId !== openDevice.id) return;
    renderDeviceDialog();
  }

  /* ------------------------------------------------------------------ */
  /* running-config / startup-config                                     */
  /* ------------------------------------------------------------------ */
  const SAVED_TEXT = {
    none: 'ยังไม่เคยบันทึก ถ้ารีบูตเครื่องจะกลับเป็นค่าโรงงาน',
    changed: 'มีค่าที่ยังไม่ได้บันทึก ถ้ารีบูตค่าเหล่านี้จะหาย',
    saved: 'บันทึกแล้ว ค่าที่ใช้อยู่ตรงกับ startup-config',
  };

  /** lines = ผลจาก NL.Cli.changes */
  function diffBox(lines, label) {
    const sign = { same: ' ', add: '+', del: '-' };
    const box = el('pre', { className: 'config-text', tabIndex: 0 }, lines.map((x) => el('span', { className: x.type, textContent: `${sign[x.type]} ${x.text}\n` })));
    box.setAttribute('aria-label', label);
    return box;
  }

  function saveTextFile(name, text) {
    const link = el('a', { href: URL.createObjectURL(new Blob([text.replace(/\n/g, '\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' })), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function renderConfigText(dev, body) {
    if (openDevice.paste) {
      renderConfigPaste(dev, body);
      return;
    }
    const state = NL.Cli.savedState(dev);
    const running = NL.Cli.config(dev);
    if (state === 'none' && openDevice.view !== 'running') openDevice.view = 'running';
    const save = smallButton('บันทึกเป็น startup-config', () => {
      NL.Cli.save(net, dev);
      renderDeviceDialog();
      toast('บันทึกเป็น startup-config แล้ว', 'ok');
    });
    save.classList.add('primary');
    save.disabled = state === 'saved';
    const reboot = smallButton('รีบูต', async () => {
      if (state !== 'saved' && !window.confirm(`${dev.name}: ${SAVED_TEXT[state]} ต้องการรีบูตไหม?`)) return;
      const errors = await NL.Cli.reload(net, dev);
      terminals.delete(dev.id);
      renderDeviceDialog();
      toast(errors.length ? `รีบูตแล้ว แต่มี ${errors.length} บรรทัดใน startup-config ที่ใช้ไม่ได้` : 'รีบูตแล้ว', errors.length ? 'error' : 'ok');
    });
    body.append(
      el('p', { className: 'config-state ' + state, textContent: SAVED_TEXT[state] }),
      el('div', { className: 'config-actions' }, [
        save, reboot,
        smallButton('วาง Config', () => {
          openDevice.paste = { text: '', replace: false, result: null };
          renderDeviceDialog();
        }),
        smallButton('ส่งออกเป็นไฟล์', () => saveTextFile(`${dev.name.replace(/[\\/:*?"<>|]/g, '_')}-${openDevice.view === 'startup' ? 'startup' : 'running'}.txt`, openDevice.view === 'startup' ? dev.startup : running)),
      ]),
    );
    const views = choice('config-view', [['running', 'ค่าที่ใช้อยู่ (running)'], ...(state === 'none' ? [] : [['startup', 'ค่าที่บันทึก (startup)'], ['diff', 'เทียบสองชุด']])], openDevice.view || 'running');
    views.setAttribute('role', 'radiogroup');
    views.setAttribute('aria-label', 'เลือกชุดที่จะดู');
    views.addEventListener('change', (e) => {
      openDevice.view = e.target.value;
      renderDeviceDialog();
      const again = $('dd-body').querySelector('input[name="config-view"]:checked');
      if (again) again.focus();
    });
    body.append(views);
    if (openDevice.view === 'diff') {
      const lines = NL.Cli.changes(dev.startup, running);
      if (lines.length) body.append(el('p', { className: 'muted', textContent: '+ คือค่าที่เพิ่มหลังบันทึก และ - คือค่าที่หายไปหลังบันทึก' }), diffBox(lines, 'ความต่างระหว่าง startup-config กับ running-config'));
      else body.append(el('p', { className: 'muted', textContent: 'ทั้งสองชุดเหมือนกัน' }));
      return;
    }
    const startup = openDevice.view === 'startup';
    const text = el('pre', { className: 'config-text', tabIndex: 0, textContent: startup ? dev.startup : running });
    text.setAttribute('aria-label', startup ? 'startup-config' : 'running-config');
    body.append(text);
  }

  function renderConfigPaste(dev, body) {
    const { paste } = openDevice;
    const back = smallButton(paste.result ? 'กลับไปแก้' : 'ยกเลิก', () => {
      if (paste.result) paste.result = null;
      else openDevice.paste = null;
      renderDeviceDialog();
    });
    if (paste.result) {
      const { result } = paste;
      const lines = NL.Cli.changes(result.before, result.after);
      if (result.errors.length) {
        body.append(
          el('p', { className: 'form-error', textContent: `ใช้ไม่ได้ ${result.errors.length} บรรทัด บรรทัดเหล่านี้จะถูกข้าม` }),
          el('ul', { className: 'config-errors' }, result.errors.slice(0, 50).map((x) => el('li', {}, [el('strong', { textContent: `บรรทัด ${x.line}: ` }), el('code', { textContent: x.text }), el('span', { textContent: x.why.replace(/^% /, '') })]))),
        );
        if (result.errors.length > 50) body.append(el('p', { className: 'muted', textContent: `และอีก ${result.errors.length - 50} บรรทัด` }));
      }
      if (lines.length) body.append(el('p', { textContent: 'ค่าที่จะเปลี่ยน (+ เพิ่ม, - หาย)' }), diffBox(lines, 'ค่าที่จะเปลี่ยน'));
      else body.append(el('p', { className: 'muted', textContent: 'Config นี้ไม่ทำให้ค่าใดเปลี่ยน' }));
      const apply = smallButton('ใช้ Config นี้', async () => {
        // ตรวจใหม่กับค่าล่าสุด เพราะคนอื่นในห้องอาจแก้เครื่องนี้ระหว่างที่ดูอยู่
        const fresh = await NL.Cli.preview(dev, paste.text, paste.replace);
        if (fresh.before !== result.before) {
          paste.result = fresh;
          renderDeviceDialog();
          toast('ค่าของเครื่องนี้เพิ่งเปลี่ยน ตรวจความต่างอีกครั้งก่อนใช้');
          return;
        }
        NL.Cli.commit(net, dev, fresh);
        Object.assign(openDevice, { paste: null, view: 'running' });
        renderDeviceDialog();
        toast('ใช้ Config แล้ว อย่าลืมบันทึกเป็น startup-config', 'ok');
      });
      apply.classList.add('primary');
      apply.disabled = !lines.length;
      body.append(el('div', { className: 'config-actions' }, [apply, back]));
      return;
    }
    const templates = NL.Cli.TEMPLATES[dev.type];
    const pick = dropdown([['', 'เลือกแม่แบบ'], ...templates.map((x) => [x.key, x.title])], paste.template || '', 'แม่แบบ Config');
    pick.id = 'f-template';
    const about = el('span', { className: 'muted', textContent: (templates.find((x) => x.key === paste.template) || { about: '' }).about });
    const error = alertLine();
    const area = el('textarea', { id: 'f-config', value: paste.text, rows: 12, spellcheck: false, className: 'mono', placeholder: 'interface lan1\n ip address 192.168.1.254 255.255.255.0'.replace('lan1', dev.type === 'switch' ? 'vlan 10' : 'lan1') });
    area.addEventListener('input', () => {
      error.textContent = '';
      paste.text = area.value;
    });
    pick.addEventListener('change', () => {
      const template = templates.find((x) => x.key === pick.value);
      if (!template) return;
      if (paste.text.trim() && !templates.some((x) => x.text === paste.text) && !window.confirm('ข้อความที่พิมพ์ไว้จะถูกแทนที่ด้วยแม่แบบ ต้องการทำต่อไหม?')) {
        pick.value = paste.template || '';
        return;
      }
      Object.assign(paste, { template: template.key, text: template.text });
      area.value = template.text;
      error.textContent = '';
      about.textContent = template.about;
    });
    const file = el('input', { type: 'file', accept: '.txt,.cfg,.conf,text/plain', hidden: true });
    file.addEventListener('change', async () => {
      const [picked] = file.files;
      if (!picked) return;
      if (picked.size > 200000) {
        toast('ไฟล์ใหญ่เกินไป รับได้ไม่เกิน 200 KB', 'error');
        return;
      }
      paste.text = (await picked.text()).replace(/^\uFEFF/, '');
      area.value = paste.text;
      error.textContent = '';
    });
    const mode = choice('config-mode', [['add', 'แก้เพิ่มจากค่าเดิม'], ['replace', 'แทนที่ค่าเดิมทั้งหมด']], paste.replace ? 'replace' : 'add');
    mode.setAttribute('role', 'radiogroup');
    mode.setAttribute('aria-label', 'วิธีใช้ Config');
    mode.addEventListener('change', (e) => {
      paste.replace = e.target.value === 'replace';
    });
    const check = smallButton('ตรวจก่อนใช้', async () => {
      if (!paste.text.trim()) {
        error.textContent = 'วางข้อความหรือเลือกแม่แบบก่อน';
        area.focus();
        return;
      }
      paste.result = await NL.Cli.preview(dev, paste.text, paste.replace);
      renderDeviceDialog();
    });
    check.classList.add('primary');
    body.append(
      el('div', { className: 'config-actions' }, [el('label', { htmlFor: 'f-template', textContent: 'แม่แบบ' }), pick, smallButton('เปิดจากไฟล์', () => file.click()), file, about]),
      el('label', { htmlFor: 'f-config', textContent: 'ข้อความ Config' }), area, mode, error,
      el('div', { className: 'config-actions' }, [check, back]),
    );
  }

  /* ------------------------------------------------------------------ */
  /* Command Prompt                                                      */
  /* ------------------------------------------------------------------ */
  function terminalOf(dev) {
    if (!terminals.has(dev.id)) {
      terminals.set(dev.id, { lines: [NL.isHost(dev) ? 'NetLab Command Prompt' : 'NetLab Console', 'พิมพ์ help เพื่อดูคำสั่งทั้งหมด', ''], history: [], busy: false, stack: [], ask: null, draft: '', session: NL.Cli.session() });
    }
    return terminals.get(dev.id);
  }

  /** เครื่องที่หน้าคำสั่งนี้คุมอยู่: ตัวเอง หรือเครื่องที่เข้าไปด้วย SSH/Telnet  คืน null เมื่อเป็น Command Prompt ของ PC */
  function consoleOf(dev) {
    const term = terminalOf(dev);
    const top = term.stack[term.stack.length - 1];
    if (top) return net.devices.has(top.devId) ? { dev: net.devices.get(top.devId), session: top.session } : null;
    return NL.isHost(dev) ? null : { dev, session: term.session };
  }

  function promptOf(dev) {
    const term = terminalOf(dev);
    if (term.ask) return term.ask.text;
    const at = consoleOf(dev);
    if (at) return NL.Cli.prompt(at.dev, at.session);
    return term.stack.length ? '>' : 'C:\\>';
  }

  /** กำลังพิมพ์รหัสอยู่ ห้ามแสดงและห้ามจำ */
  function hiding(dev) {
    const term = terminalOf(dev);
    const at = consoleOf(dev);
    return Boolean(term.ask ? term.ask.secret : at && at.session.ask && at.session.ask.secret);
  }
  const asking = (dev) => Boolean(terminalOf(dev).ask || (consoleOf(dev) && consoleOf(dev).session.ask));

  /** ถามข้อความในหน้าคำสั่งแล้วรอผู้ใช้ตอบ */
  function askLine(dev, text, secret) {
    const term = terminalOf(dev);
    return new Promise((resolve) => {
      term.ask = { text, secret, resolve };
      term.busy = false;
      refreshTerminal(dev);
    });
  }

  /** สิ่งที่คำสั่งต้องใช้ในหน้านี้  home = เครื่องเจ้าของหน้าคำสั่ง */
  function terminalContext(home, print) {
    const term = terminalOf(home);
    const cx = { net, sim, print, busy: (work) => whileBusy(home, work), refresh: () => refreshTerminal(home), ask: (text, secret) => askLine(home, text, secret) };
    cx.connect = (from, way) => whileBusy(home, () => NL.Mgmt.connect({ ...cx, dev: from }, term.stack, way));
    return cx;
  }

  function renderTerminal(dev, body) {
    const term = terminalOf(dev);
    const output = el('pre', { textContent: term.lines.join('\n') });
    const input = el('input', { type: hiding(dev) ? 'password' : 'text', autocomplete: hiding(dev) ? 'new-password' : 'off', spellcheck: false, value: term.draft });
    input.setAttribute('aria-label', hiding(dev) ? 'พิมพ์รหัส' : 'พิมพ์คำสั่ง');
    input.setAttribute('autocapitalize', 'off');
    term.draft = '';
    const form = el('form', { hidden: term.busy }, [el('span', { textContent: promptOf(dev) }), input]);
    const box = el('div', { className: 'terminal' }, [output, form]);
    let cursor = term.history.length;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const command = input.value;
      if (command.trim() && !asking(dev)) term.history.push(command.trim());
      runCommand(dev, command);
    });
    if (consoleOf(dev)) {
      input.addEventListener('keydown', (e) => assistTyping(dev, input, e));
      input.addEventListener('paste', (e) => pasteCommands(dev, input, e));
    }
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      cursor = Math.min(term.history.length, Math.max(0, cursor + (e.key === 'ArrowUp' ? -1 : 1)));
      input.value = term.history[cursor] || '';
    });
    box.addEventListener('click', () => {
      if (!String(window.getSelection())) input.focus();
    });
    body.append(box);
    if (term.busy && sim.mode === 'simulation') {
      body.append(el('p', { className: 'muted', textContent: 'กำลังอยู่ในโหมดจำลองทีละขั้น ปิดหน้าต่างนี้แล้วกด “ขั้นถัดไป” ที่แผงขวา' }));
    }
    setTimeout(() => {
      box.scrollTop = box.scrollHeight;
      input.focus();
    }, 0);
  }

  /** Tab เติมคำ และ ? แสดงคำที่พิมพ์ต่อได้ โดยไม่ล้างสิ่งที่พิมพ์ค้างไว้ */
  function assistTyping(dev, input, e) {
    const term = terminalOf(dev);
    const raw = input.value;
    const at = consoleOf(dev);
    if (!at || asking(dev) || e.isComposing || input.selectionStart !== raw.length) return;
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && raw.trim()) { // ช่องว่างเปล่าให้ Tab ไปปุ่มถัดไปตามปกติ
      e.preventDefault();
      const next = NL.Cli.complete(at.dev, at.session, raw);
      if (next !== null) input.value = next;
    } else if (e.key === '?' && !NL.Cli.inText(at.dev, at.session, raw)) {
      e.preventDefault();
      printLine(term, `${promptOf(dev)} ${raw}?`);
      for (const line of NL.Cli.help(at.dev, at.session, raw)) printLine(term, line);
      printLine(term, '');
      term.draft = raw;
      refreshTerminal(dev);
    }
  }

  /** วางหลายบรรทัด: ทำทีละบรรทัดตามลำดับ บรรทัดสุดท้ายที่ไม่มีขึ้นบรรทัดใหม่จะค้างไว้ในช่องพิมพ์ */
  async function pasteCommands(dev, input, e) {
    const text = e.clipboardData ? e.clipboardData.getData('text') : '';
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    const lines = (input.value + text).split(/\r?\n/);
    const rest = lines.pop();
    if (lines.length > 500) {
      toast('วางได้ครั้งละไม่เกิน 500 บรรทัด ถ้ายาวกว่านี้ใช้ “วาง Config” ในแท็บ Config', 'error');
      return;
    }
    for (const line of lines) {
      if (!net.devices.has(dev.id)) return;
      await runCommand(dev, line, true);
    }
    terminalOf(dev).draft = rest;
    refreshTerminal(dev);
  }

  function printLine(term, line) {
    term.lines.push(line);
    if (term.lines.length > 500) term.lines.splice(0, term.lines.length - 500);
  }

  function refreshTerminal(dev) {
    if (openDevice && openDevice.id === dev.id && openDevice.tab === 'terminal') renderDeviceDialog();
  }

  /** ซ่อนช่องพิมพ์ระหว่างรอคำสั่งที่ต้องส่งข้อมูลในเครือข่าย */
  async function whileBusy(dev, work) {
    const term = terminalOf(dev);
    term.busy = true;
    refreshTerminal(dev);
    try {
      return await work();
    } finally {
      term.busy = false;
    }
  }

  /** quiet = ยังไม่วาดหน้าจอใหม่ ใช้ตอนวางหลายบรรทัด */
  async function runCommand(dev, raw, quiet) {
    const term = terminalOf(dev);
    const print = (line) => printLine(term, line);
    const secret = hiding(dev);
    print(promptOf(dev) + (!consoleOf(dev) || !raw || asking(dev) ? '' : ' ') + (secret ? '' : raw));
    if (term.ask) { // กำลังตอบคำถามของคำสั่งที่ยังทำอยู่
      const { resolve } = term.ask;
      term.ask = null;
      term.busy = true;
      refreshTerminal(dev);
      resolve(secret ? raw : raw.trim());
      return;
    }
    const args = raw.trim().split(/\s+/);
    const command = args.shift().toLowerCase();
    const at = consoleOf(dev);
    if (at || term.stack.length) {
      if (command === 'cls') term.lines = [];
      else if (term.stack.length) await NL.Mgmt.remoteLine(terminalContext(dev, print), term.stack, raw);
      else await NL.Cli.run({ ...terminalContext(dev, print), dev, session: term.session }, raw, print);
      if (!quiet && net.devices.has(dev.id)) refreshTerminal(dev);
      return;
    }

    if (command === 'cls') {
      term.lines = [];
    } else if (command === 'help') {
      print('ipconfig [/all]      แสดงค่า IP ของเครื่องนี้');
      print('ipconfig /renew      ขอ IP ใหม่จาก DHCP');
      print('ipconfig /release    คืน IP ให้ DHCP');
      print('ipconfig /renew6     ขอ IPv6 ใหม่จาก DHCPv6 (คืนด้วย /release6)');
      print('ping <ip หรือชื่อ> [-n จำนวน]  ทดสอบการเชื่อมต่อ');
      print('curl [http:// หรือ https://]<ip หรือชื่อ>[:พอร์ต]  เปิดหน้าเว็บ (IPv6 ใส่ใน [ ])');
      print('nslookup <ชื่อ หรือ IP>  ถาม IP จากชื่อ หรือถามชื่อจาก IP');
      print('nslookup -type=<cname|mx|ns|ptr> <ชื่อ>  ถามระเบียนชนิดอื่น');
      print('sendmail <ผู้รับ> <เรื่อง> [| ข้อความ]  ส่งอีเมลด้วยบัญชีของเครื่องนี้');
      print('mail                 รับและอ่านอีเมล');
      print('tracert <ip หรือชื่อ>  แสดง Router ทุกตัวที่ผ่านระหว่างทาง');
      print('ssh <ผู้ใช้>@<ip>     เข้าไปตั้งค่า Router หรือ Switch แบบเข้ารหัส');
      print('telnet <ip>          เข้าไปตั้งค่าแบบไม่เข้ารหัส');
      print('snmpget | snmpwalk <ip> <community> [ชื่อค่า]  ถามค่าจากอุปกรณ์');
      print('snmpset <ip> <community> <ชื่อค่า> <ค่าใหม่>');
      print('tftp <ip> get|put <ไฟล์> [ข้อความ]  รับหรือส่งไฟล์');
      print('sftp <ผู้ใช้>@<ip> get|put <ไฟล์> [ข้อความ]  รับหรือส่งไฟล์แบบเข้ารหัส');
      print('ftp <ผู้ใช้>@<ip> ls | get <ไฟล์> | put <ไฟล์> <ข้อความ>  ใช้ไฟล์บน FTP Server');
      print('arp -a               แสดงตาราง ARP');
      print('arp -d               ล้างตาราง ARP');
      print('arpspoof <เครื่องที่จะหลอก> <IP ที่แอบอ้าง>  ส่ง ARP ปลอมในแล็บ เพื่อทดสอบ ARP Inspection');
      print('hostname             แสดงชื่อเครื่อง');
      print('cls                  ล้างหน้าจอ');
      print('');
    } else if (command === 'hostname') {
      print(dev.name);
      print('');
    } else if (command === 'ipconfig' && ['/renew', '/release'].includes((args[0] || '').toLowerCase())) {
      const renew = args[0].toLowerCase() === '/renew';
      if (!dev.dhcp) print('เครื่องนี้ตั้ง IP เองอยู่ ให้เลือก “รับ IP อัตโนมัติ (DHCP)” ในแท็บตั้งค่าก่อน');
      else {
        await whileBusy(dev, async () => {
          if (!renew) {
            await sim.dhcpRelease(dev);
            print('คืน IP แล้ว');
            return;
          }
          const result = await sim.dhcpRequest(dev);
          print({
            ok: `ได้รับ IP ${dev.ip} จาก DHCP Server ${dev.dhcpServer}`,
            failed: `ไม่มี DHCP Server ตอบ จึงใช้ ${dev.ip} ชั่วคราว (APIPA)`,
            cancelled: 'ยกเลิก (รีเซ็ตการจำลอง)',
            nolink: 'Media disconnected ยังไม่ได้เชื่อมต่อเครือข่าย',
            busy: 'กำลังขอ IP อยู่แล้ว รอสักครู่',
          }[result]);
        });
      }
      print('');
    } else if (command === 'ipconfig' && ['/renew6', '/release6'].includes((args[0] || '').toLowerCase())) {
      if (dev.v6.mode !== 'dhcp') print('ให้เลือก “รับจาก DHCPv6 Server” ในแท็บ IPv6 ก่อน');
      else {
        await whileBusy(dev, async () => {
          if (args[0].toLowerCase() === '/release6') {
            await sim.dhcp6Release(dev);
            print('คืน IPv6 แล้ว');
            return;
          }
          const result = await sim.dhcp6Request(dev);
          print({
            ok: `ได้รับ ${dev.v6.lease} จาก DHCPv6 Server`,
            failed: 'ไม่มี DHCPv6 Server ตอบ',
            cancelled: 'ยกเลิก (รีเซ็ตการจำลอง)',
            nolink: 'Media disconnected ยังไม่ได้เชื่อมต่อเครือข่าย',
            busy: 'กำลังขอที่อยู่อยู่แล้ว รอสักครู่',
          }[result]);
        });
      }
      print('');
    } else if (command === 'ssh' || command === 'telnet') {
      if (args[0] === '-l' && args.length === 3) args.splice(0, 3, `${args[1]}@${args[2]}`);
      const [user, target] = (args[0] || '').includes('@') ? args[0].split('@') : ['', args[0] || ''];
      if (!target || args.length > 1) print(command === 'ssh' ? 'วิธีใช้: ssh <ผู้ใช้>@<ip> เช่น ssh admin@192.168.1.254' : 'วิธีใช้: telnet <ip>');
      else await terminalContext(dev, print).connect(dev, { proto: command, target, user });
      print('');
    } else if (['snmpget', 'snmpwalk', 'snmpset'].includes(command)) {
      const verb = command.slice(4);
      const [target, community, name, ...value] = args;
      if (!community || (verb !== 'walk' && !name) || (verb === 'set' && !value.length)) print(`วิธีใช้: ${command} <ip> <community> ${{ get: '<ชื่อค่า> เช่น sysName', walk: '[ขึ้นต้นด้วย] เช่น ifOperStatus', set: '<ชื่อค่า> <ค่าใหม่> เช่น ifAdminStatus.2 down' }[verb]}`);
      else {
        await whileBusy(dev, async () => {
          const result = await sim.snmp(dev, target, verb, community, name, value.join(' '));
          if (result.error) print(result.error);
          else for (const [key, now] of result.values) print(`${key} = ${now}`);
        });
      }
      print('');
    } else if (command === 'tftp' || command === 'sftp') {
      const [user, host] = (args[0] || '').includes('@') ? args[0].split('@') : ['', args[0] || ''];
      const verb = (args[1] || '').toLowerCase();
      const text = raw.trim().split(/\s+/).slice(4).join(' ');
      if (!host || !['get', 'put'].includes(verb) || !NL.Mgmt.isFileName(args[2]) || (verb === 'put' && !text) || (command === 'sftp') !== Boolean(user)) {
        print(`วิธีใช้: ${command} ${command === 'sftp' ? '<ผู้ใช้>@' : ''}<ip> get|put <ไฟล์> [ข้อความ] เช่น ${command} ${command === 'sftp' ? 'backup@' : ''}192.168.1.10 get r1.cfg`);
      } else {
        await whileBusy(dev, async () => {
          const pass = command === 'sftp' ? await askLine(dev, 'Password: ', true) : '';
          const result = await sim.transfer(dev, { proto: command, host, user, pass }, verb, args[2], text);
          if (result.error) print(`${command}: ${result.error}`);
          else if (verb === 'put') print(`ส่ง ${args[2]} แล้ว`);
          else for (const line of result.text.split('\n')) print(line);
        });
      }
      print('');
    } else if (command === 'arpspoof') {
      if (args.length !== 2 || args.some((x) => NL.parseIp(x) === null)) print('วิธีใช้: arpspoof <IP ของเครื่องที่จะหลอก> <IP ที่แอบอ้าง>');
      else await whileBusy(dev, async () => print((await sim.spoofArp(dev, cleanIp(args[0]), cleanIp(args[1]))).text));
      print('');
    } else if (command === 'curl') {
      const match = /^(?:https?:\/\/)?(?:\[([0-9a-f:]+)\]|([^\s/:[\]]+))(?::(\d+))?(?:\/.*)?$/i.exec(args[0] || '');
      const secure = /^https:/i.test(args[0] || '');
      const port = match ? NL.validPort(match[3] || (secure ? NL.HTTPS_PORT : 80)) : 0;
      if (!port) print((args[0] || '').split(':').length > 3 && !args[0].includes('[') ? 'ที่อยู่ IPv6 ต้องอยู่ในวงเล็บเหลี่ยม เช่น curl http://[2001:db8:1::10]' : 'วิธีใช้: curl http://<ip หรือชื่อ>[:พอร์ต]');
      else {
        await whileBusy(dev, async () => {
          const page = await sim.httpGet(dev, match[1] || match[2], port, secure);
          if (!page.ok) print(`curl: ${page.error}`);
          else {
            print('HTTP/1.1 200 OK');
            print(page.title);
          }
          if (page.ok && page.resent) print(`(ข้อมูลหายระหว่างทาง TCP จึงส่งซ้ำ ${page.resent} ครั้ง)`);
        });
      }
      print('');
    } else if (command === 'nslookup') {
      const flag = args.findIndex((x) => /^-(type|q|querytype)=/i.test(x));
      const type = flag < 0 ? '' : args.splice(flag, 1)[0].split('=')[1].toUpperCase();
      const name = args[0];
      if (!name || (type && !['A', 'AAAA', ...NL.Apps.TYPES].includes(type))) print('วิธีใช้: nslookup [-type=cname|mx|ns|ptr] <ชื่อ หรือ IP> เช่น nslookup -type=mx a.lab');
      else {
        await whileBusy(dev, async () => {
          const wanted = NL.Apps.TYPES.includes(type) ? type : NL.Apps.isIp(name) ? 'PTR' : '';
          const found = wanted ? await sim.dnsQuery(dev, name, wanted) : await sim.resolveName(dev, name);
          print('Server:  ' + ((dev.dns && dev.ip ? dev.dns : (dev.v6now && dev.v6now.dns) || dev.dns) || '(ยังไม่ได้ตั้งค่า)'));
          if (found.error) print(`*** ${found.error}`);
          else if (wanted) {
            const word = { CNAME: 'canonical name', MX: 'mail exchanger', NS: 'nameserver', PTR: 'name' }[wanted];
            for (const x of found.answers) print(`${name}  ${word} = ${NL.Apps.answerText(wanted, x)}`);
          } else {
            print(`Name:    ${found.chain && found.chain.length ? found.chain[found.chain.length - 1] : name}`);
            print(`Address: ${found.ip}`);
            if (found.chain && found.chain.length) print(`Aliases: ${[name, ...found.chain.slice(0, -1)].join(', ')}`);
          }
        });
      }
      print('');
    } else if (command === 'sendmail') {
      const [subject, ...text] = raw.trim().split(/\s+/).slice(2).join(' ').split('|');
      if (!args[0] || !subject.trim()) print('วิธีใช้: sendmail <ผู้รับ> <เรื่อง> [| ข้อความ] เช่น sendmail somchai@b.lab สวัสดี | พบกันบ่ายสอง');
      else {
        await whileBusy(dev, async () => {
          const done = await sim.sendMail(dev, args[0], subject, text.join('|'));
          print(done.error ? `sendmail: ${done.error}` : done.relay ? 'Server รับแล้ว กำลังส่งต่อไปอีกโดเมน ถ้าไม่สำเร็จจะมีจดหมายแจ้งกลับ (พิมพ์ mail)' : 'ส่งแล้ว');
        });
      }
      print('');
    } else if (command === 'mail') {
      await whileBusy(dev, async () => {
        const box = await sim.fetchMail(dev);
        if (box.error) print(`mail: ${box.error}`);
        else if (!box.letters.length) print('ไม่มีจดหมาย');
        else for (const [i, x] of box.letters.entries()) print(`${i + 1}. ${x.at}  จาก ${x.from}  เรื่อง ${x.subject || '(ไม่มีเรื่อง)'}${x.text ? `\n   ${x.text}` : ''}`);
      });
      print('');
    } else if (command === 'ftp') {
      const [user, host] = (args[0] || '').includes('@') ? args[0].split('@') : ['', ''];
      const verb = { ls: 'list', dir: 'list', get: 'get', put: 'put' }[(args[1] || '').toLowerCase()];
      const text = raw.trim().split(/\s+/).slice(4).join(' ');
      if (!user || !host || !verb || (verb !== 'list' && !NL.Mgmt.isFileName(args[2])) || (verb === 'put' && !text)) print('วิธีใช้: ftp <ผู้ใช้>@<ip> ls | get <ไฟล์> | put <ไฟล์> <ข้อความ> เช่น ftp web@192.168.1.10 ls');
      else {
        await whileBusy(dev, async () => {
          const pass = await askLine(dev, 'Password: ', true);
          const done = await sim.ftp(dev, { host, user, pass }, verb, verb === 'list' ? '' : args[2], text);
          if (done.error) print(`ftp: ${done.error}`);
          else if (verb === 'put') print(`ส่ง ${args[2]} แล้ว`);
          else for (const line of verb === 'list' ? (done.names.length ? done.names : ['(ยังไม่มีไฟล์)']) : done.text.split('\n')) print(line);
        });
      }
      print('');
    } else if (command === 'ipconfig') {
      print('');
      print(dev.type === 'laptop' ? 'Wireless LAN adapter wlan0:' : 'Ethernet adapter eth0:');
      print('');
      const all = (args[0] || '').toLowerCase() === '/all';
      if (!dev.ports[0].link) print('   Media State . . . . . . . : Media disconnected');
      if (all) print('   DHCP Enabled. . . . . . . : ' + (dev.dhcp ? 'Yes' : 'No'));
      if (all) print('   Physical Address. . . . . : ' + dev.ports[0].mac);
      print('   IPv4 Address. . . . . . . : ' + (dev.ip || '(ยังไม่ได้ตั้งค่า)'));
      print('   Subnet Mask . . . . . . . : ' + dev.mask);
      print('   Default Gateway . . . . . : ' + dev.gateway);
      if (dev.v6now) {
        print('   Link-local IPv6 Address . : ' + dev.v6now.link);
        print('   IPv6 Address. . . . . . . : ' + (dev.v6now.addr || (dev.v6.mode === 'dhcp' ? '(ยังไม่ได้ที่อยู่จาก DHCPv6)' : '(ยังไม่ได้ Prefix จาก Router)')));
        print('   IPv6 Default Gateway. . . : ' + dev.v6now.gateway);
      }
      if (all) print('   DNS Servers . . . . . . . : ' + [dev.dns, dev.v6now && dev.v6now.dns].filter(Boolean).join(', '));
      if (all && dev.dhcpServer) print('   DHCP Server . . . . . . . : ' + dev.dhcpServer);
      print('');
    } else if (command === 'arp') {
      if (args[0] === '-a') {
        if (!dev.arp.size) print('No ARP Entries Found.');
        else {
          print('  Internet Address      Physical Address');
          for (const [ip, mac] of dev.arp) print('  ' + ip.padEnd(22) + mac);
        }
      } else if (args[0] === '-d') {
        dev.arp.clear();
        print('ล้างตาราง ARP แล้ว');
      } else print('วิธีใช้: arp -a หรือ arp -d');
      print('');
    } else if (command === 'ping') {
      let count = 4;
      const flag = args.indexOf('-n');
      if (flag >= 0) {
        count = Number(args[flag + 1]);
        args.splice(flag, 2);
      }
      if (!args[0] || !Number.isInteger(count) || count < 1 || count > 50) {
        print('วิธีใช้: ping <ip หรือชื่อ> [-n จำนวน 1-50]');
      } else {
        await whileBusy(dev, () => sim.ping(dev, args[0], count, (line) => {
          print(line);
          refreshTerminal(dev);
        }));
      }
      print('');
    } else if (command === 'tracert') {
      if (!args[0]) {
        print('วิธีใช้: tracert <ip หรือชื่อ>');
      } else {
        await whileBusy(dev, () => sim.tracert(dev, args[0], (line) => {
          print(line);
          refreshTerminal(dev);
        }));
      }
      print('');
    } else if (command) {
      print(`'${command}' is not recognized as an internal or external command. พิมพ์ help เพื่อดูคำสั่ง`);
      print('');
    }
    refreshTerminal(dev);
  }

  /* ------------------------------------------------------------------ */
  /* เครื่องมือตรวจเครือข่าย (ส่วนคำนวณอยู่ใน tools.js)                      */
  /* ------------------------------------------------------------------ */
  /* ---------- ตรวจเส้นทาง ---------- */
  async function clickWithTrace(id) {
    const dev = net.devices.get(id);
    if (!NL.isHost(dev) && !NL.hasStack(dev)) {
      toast(`${plainName(dev)} ไม่มี IP ให้เลือก PC, Laptop, Server หรือ Router`, 'error');
      return;
    }
    if (!state.armed) {
      state.armed = id;
      render();
      return;
    }
    const from = net.devices.get(state.armed);
    state.armed = null;
    render();
    if (from && from !== dev) runTrace(from.id, id);
  }

  async function runTrace(fromId, toId) {
    const [from, to] = [net.devices.get(fromId), net.devices.get(toId)];
    if (!from || !to) {
      toast('ต้นทางหรือปลายทางถูกลบไปแล้ว', 'error');
      return;
    }
    const mine = { fromId, toId, running: true };
    state.trace = mine;
    showEvents(true); // ผลอยู่ในแผงด้านขวา
    renderTrace();
    renderTraceCard();
    if (sim.mode === 'simulation') toast('กด “ขั้นถัดไป” เพื่อดูข้อมูลเดินทางทีละขั้น');
    const result = await NL.Tools.trace(sim, from, to);
    if (state.trace !== mine) return; // ปิดผลหรือเริ่มตรวจคู่ใหม่ไปแล้ว
    if (result.cancelled || result.error) {
      clearTrace();
      if (result.error) toast(result.error, 'error');
      return;
    }
    Object.assign(mine, result, { running: false });
    renderTrace();
    renderTraceCard();
    announce(mine.ok ? `ข้อมูลจาก ${from.name} ถึง ${to.name}` : `ข้อมูลหยุดที่ ${nameOf(mine.stopId)}: ${mine.why}`);
  }

  const nameOf = (id) => (net.devices.has(id) ? net.devices.get(id).name : 'อุปกรณ์ที่ถูกลบ');

  function clearTrace() {
    if (!state.trace) return;
    state.trace = null;
    renderTrace();
    renderTraceCard();
  }

  /** วาดเส้นทางบนผัง หมายเลขคือลำดับที่ข้อมูลผ่าน */
  function renderTrace() {
    layerPath.replaceChildren();
    layerMarks.replaceChildren();
    const { trace } = state;
    if (!trace || trace.running) return;
    const points = trace.path.map((id) => net.devices.get(id));
    if (points.some((d) => !d)) {
      clearTrace(); // อุปกรณ์ในเส้นทางถูกลบแล้ว
      return;
    }
    const look = trace.ok ? 'ok' : 'bad';
    svg('polyline', { points: points.map((d) => `${d.x},${d.y}`).join(' '), class: `trace-line ${look}` }, layerPath);
    const visits = new Map();
    points.forEach((d, i) => visits.set(d, [...(visits.get(d) || []), i + 1]));
    for (const [d, numbers] of visits) {
      const text = numbers.join(',');
      const width = Math.max(20, text.length * 8 + 10);
      const g = svg('g', { class: `trace-mark ${look}`, transform: `translate(${d.x - 30} ${d.y - 27})` }, layerMarks);
      svg('rect', { x: -width / 2, y: -10, width, height: 20, rx: 10 }, g);
      svg('text', { y: 4.5 }, g).textContent = text;
    }
    if (trace.ok) return;
    const stop = net.devices.get(trace.stopId);
    const g = svg('g', { class: 'trace-stop', transform: `translate(${stop.x + 29} ${stop.y - 26})` }, layerMarks);
    svg('circle', { r: 12 }, g);
    svg('path', { d: 'M-4.500-4.500l9 9M4.500-4.500l-9 9' }, g);
  }

  function renderTraceCard() {
    const card = $('trace-card');
    const { trace } = state;
    card.hidden = !trace;
    updatePanel();
    if (!trace) return;
    const [from, to] = [nameOf(trace.fromId), nameOf(trace.toId)];
    const close = el('button', { type: 'button', textContent: 'ปิด' });
    close.addEventListener('click', clearTrace);
    const head = el('header', {}, [el('h3', { textContent: `เส้นทาง ${from} → ${to}` }), close]);
    if (trace.running) {
      card.replaceChildren(head, el('p', { textContent: sim.mode === 'simulation' ? 'กำลังรอผล กด “ขั้นถัดไป” ให้ข้อมูลเดินทาง' : 'กำลังส่งข้อมูลทดสอบ' }));
      return;
    }
    const steps = trace.path.map((id, i) => {
      const stopped = !trace.ok && i === trace.path.length - 1;
      return el('li', { className: stopped ? 'no' : 'ok' }, [el('span', {}, [el('strong', { textContent: `${i + 1}. ${nameOf(id)}` }), stopped ? '' : el('small', { textContent: i ? ACTION_TEXT[trace.hops[i - 1].action] : 'ผู้ส่ง' })])]);
    });
    const again = el('button', { type: 'button', className: 'primary', textContent: 'ตรวจอีกครั้ง' });
    again.addEventListener('click', () => runTrace(trace.fromId, trace.toId));
    const swap = el('button', { type: 'button', textContent: 'สลับทิศ' });
    swap.addEventListener('click', () => runTrace(trace.toId, trace.fromId));
    const summary = trace.ok
      ? el('p', { className: 'passed', textContent: `ส่งถึง ${to} (${trace.target}) และได้คำตอบกลับมา` })
      : el('p', { className: 'hint', textContent: `${trace.back ? 'ขาไปถึงแล้ว แต่คำตอบ' : ''}หยุดที่ ${nameOf(trace.stopId)}: ${trace.why}` });
    card.replaceChildren(head, summary, el('ul', { className: 'trace-steps' }, steps), el('div', { className: 'actions' }, [again, swap]));
    card.scrollTop = 0;
  }

  /* ---------- หน้าต่างเครื่องมือ ---------- */
  let openTool = null; // {kind, render, ...} ของหน้าต่างที่เปิดอยู่
  toolsDialog.addEventListener('close', () => {
    openTool = null;
  });

  function showTool(kind, title, render, size) {
    openTool = { kind, render };
    $('td-title').textContent = title;
    toolsDialog.className = `dialog ${size || ''}`;
    render();
    if (!toolsDialog.open) toolsDialog.showModal();
  }

  /** ปิดหน้าต่างแล้วพาไปที่อุปกรณ์บนผัง */
  function goToDevice(id) {
    toolsDialog.close();
    const dev = net.devices.get(id);
    if (!dev) return;
    setTool('select');
    select('device', id);
    reveal(dev.x, dev.y);
    canvas.focus();
  }

  function openSettings(id) {
    toolsDialog.close();
    if (net.devices.has(id)) openDeviceDialog(id);
  }

  /* ---------- ดูตาราง ---------- */
  function openTables(id) {
    const dev = net.devices.get(id);
    if (dev.type === 'note' || dev.type === 'hub') {
      toast(dev.type === 'hub' ? 'Hub ไม่จำอะไรเลย จึงไม่มีตาราง ส่งทุกเฟรมออกทุกพอร์ต' : `${plainName(dev)}ไม่มีตาราง`, 'error');
      return;
    }
    showTool('tables', `ตารางของ ${dev.name}`, () => {
      const now = net.devices.get(id);
      if (!now) {
        toolsDialog.close();
        return;
      }
      const parts = NL.Tools.tablesOf(net, now).flatMap((t) => [
        el('h4', { className: 'section-title', textContent: t.title }),
        t.rows.length ? el('div', { className: 'table-scroll' }, [dataTable(t.headers, t.rows)]) : el('p', { className: 'muted', textContent: t.empty }),
      ]);
      $('td-body').replaceChildren(...parts, el('div', { className: 'table-actions' }, [smallButton('เปิดการตั้งค่า', () => openSettings(id))]));
    }, 'wide');
  }

  /* ---------- ทดสอบบริการ ---------- */
  /** ชื่อและ IP ของ Server ที่น่าจะทดสอบได้ เรียงชื่อก่อน */
  function serviceTargets(kind) {
    const servers = [...net.devices.values()].filter((d) => d.services);
    const names = servers.filter((d) => d.services.dns.on).flatMap((d) => [...d.services.dns.records, ...d.services.dns.extra.filter((x) => x.type === 'CNAME')].map((x) => x.name));
    const ips = servers.filter((d) => d.services.web.on && d.ip).map((d) => d.ip);
    return [...new Set(kind === 'dns' ? names : [...names, ...ips])].filter(Boolean);
  }

  function openServiceTest(id) {
    const dev = net.devices.get(id);
    if (!NL.isHost(dev)) {
      toast('เลือก PC, Laptop หรือ Server เป็นเครื่องที่ใช้ทดสอบ', 'error');
      return;
    }
    const view = { service: 'web', busy: false, results: [] };
    showTool('service', `ทดสอบบริการจาก ${dev.name}`, () => renderServiceTest(dev, view));
    openTool.view = view;
  }

  function renderServiceTest(dev, view) {
    const kinds = choice('svc-kind', [['web', 'เว็บ'], ['dns', 'DNS'], ['dhcp', 'DHCP']], view.service);
    kinds.setAttribute('role', 'radiogroup');
    kinds.setAttribute('aria-label', 'บริการที่จะทดสอบ');
    kinds.addEventListener('change', (e) => {
      view.service = e.target.value;
      view.target = undefined;
      renderServiceTest(dev, view);
      $('td-body').querySelector('input[name="svc-kind"]:checked').focus();
    });
    const form = el('form', { className: 'form', noValidate: true }, [kinds]);
    const inputs = {};
    if (view.service === 'dhcp') form.append(el('p', { className: 'muted span-all', textContent: dev.dhcp ? `ขอ IP ใหม่จาก DHCP Server ตอนนี้${dev.ip ? `ใช้ ${dev.ip}` : 'ยังไม่มี IP'}` : 'เครื่องนี้ตั้ง IP เอง ให้เปลี่ยนเป็น “รับ IP อัตโนมัติ (DHCP)” ในหน้าตั้งค่าก่อน' }));
    else {
      const targets = serviceTargets(view.service);
      const usable = dev.dns ? targets : targets.filter((x) => NL.parseIp(x) !== null); // ไม่มี DNS ก็เริ่มที่ IP
      inputs.target = field(form, view.service === 'dns' ? 'ชื่อที่จะถาม' : 'เว็บที่จะเปิด', 'svc-target', view.target === undefined ? usable[0] || targets[0] || '' : view.target, true);
      inputs.target.placeholder = view.service === 'dns' ? 'web.lab' : '192.168.1.10 หรือ web.lab';
      inputs.target.setAttribute('list', 'svc-list');
      form.append(el('datalist', { id: 'svc-list' }, targets.map((value) => el('option', { value }))));
      if (view.service === 'web') {
        inputs.secure = dropdown([['http', 'HTTP'], ['https', 'HTTPS (เข้ารหัส)']], view.secure ? 'https' : 'http', 'แบบการเชื่อมต่อ');
        inputs.secure.id = 'f-svc-secure';
        form.append(el('label', { htmlFor: 'f-svc-secure', textContent: 'แบบการเชื่อมต่อ' }), inputs.secure);
        inputs.port = field(form, 'พอร์ต', 'svc-port', view.port || (view.secure ? NL.HTTPS_PORT : 80), true);
        inputs.port.inputMode = 'numeric';
        inputs.secure.addEventListener('change', () => {
          inputs.port.value = inputs.secure.value === 'https' ? NL.HTTPS_PORT : 80;
        });
      }
    }
    const error = alertLine();
    const go = el('button', { type: 'submit', className: 'primary', textContent: view.busy ? 'กำลังทดสอบ' : 'ทดสอบ', disabled: view.busy || (view.service === 'dhcp' && !dev.dhcp) });
    form.append(error, el('div', { className: 'form-actions' }, [go]));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (go.disabled) return;
      if (inputs.target) view.target = inputs.target.value.trim();
      if (inputs.port) {
        view.port = NL.validPort(inputs.port.value);
        view.secure = inputs.secure.value === 'https';
      }
      if (inputs.target && !view.target) error.textContent = 'ใส่ชื่อหรือ IP ที่จะทดสอบก่อน';
      else if (inputs.target && /[\s/]/.test(view.target)) error.textContent = 'ใส่เฉพาะชื่อหรือ IP ไม่ต้องมี http:// หรือ /';
      else if (view.service === 'dns' && NL.parseIp(view.target) !== null) error.textContent = 'DNS ใช้ถามจากชื่อเป็น IP จึงต้องใส่ชื่อ';
      else if (inputs.port && !view.port) error.textContent = 'พอร์ตต้องเป็นเลข 1 ถึง 65535';
      else runServiceTest(dev, view);
    });
    const list = el('ul', { className: 'check-list', id: 'svc-results' }, view.results.map((x) => el('li', { className: x.ok ? 'ok' : 'no', textContent: x.text })));
    list.setAttribute('aria-live', 'polite');
    $('td-body').replaceChildren(form, list);
  }

  async function runServiceTest(dev, view) {
    const { service, target, port, secure } = view;
    view.busy = true;
    if (sim.mode === 'simulation') {
      toolsDialog.close();
      toast('กด “ขั้นถัดไป” เพื่อดูข้อมูลเดินทางทีละขั้น');
    } else renderServiceTest(dev, view);
    let result;
    try {
      result = await testService(dev, service, target, port, secure);
    } finally {
      view.busy = false;
    }
    if (!net.devices.has(dev.id)) return;
    view.results = [result, ...view.results].slice(0, 6);
    if (openTool && openTool.view === view) renderServiceTest(dev, view);
    else toast(result.text, result.ok ? 'ok' : 'error');
  }

  /** ใช้คำสั่งเดียวกับ curl, nslookup และ ipconfig /renew  คืน {ok, text} */
  async function testService(dev, service, target, port, secure) {
    if (service === 'dhcp') {
      const result = await sim.dhcpRequest(dev);
      return {
        ok: result === 'ok',
        text: {
          ok: `DHCP: ได้รับ IP ${dev.ip} จาก Server ${dev.dhcpServer}`,
          failed: `DHCP: ไม่มี Server ตอบ จึงใช้ ${dev.ip} ชั่วคราว`,
          cancelled: 'DHCP: ยกเลิก (รีเซ็ตการจำลอง)',
          nolink: 'DHCP: ยังไม่ได้เชื่อมต่อเครือข่าย',
          busy: 'DHCP: กำลังขอ IP อยู่แล้ว รอสักครู่',
        }[result],
      };
    }
    if (service === 'dns') {
      const found = await sim.resolveName(dev, target);
      return found.ip ? { ok: true, text: `DNS: ${target} คือ ${found.ip}` } : { ok: false, text: `DNS: ${found.error}` };
    }
    const url = `${secure ? 'https' : 'http'}://${target}:${port}`;
    const page = await sim.httpGet(dev, target, port, secure);
    return page.ok
      ? { ok: true, text: `${url} เปิดได้ (${page.ip}): “${page.title}”${page.resent ? ` ส่งซ้ำ ${page.resent} ครั้งเพราะข้อมูลหาย` : ''}` }
      : { ok: false, text: `${url} เปิดไม่ได้: ${page.error}` };
  }

  /* ---------- ตรวจทั้งระบบ ---------- */
  /** ระหว่างทำโจทย์ใช้ไม่ได้ เพราะจะบอกคำตอบ (ผู้สอนที่เข้ามาดูใช้ได้) */
  const auditLocked = () => Boolean(lessonState.current && !watchOnly && !(lessonState.results && lessonState.results.every((x) => x.ok)));

  function renderAuditLock() {
    const button = $('btn-audit');
    button.classList.toggle('locked', auditLocked());
    button.title = auditLocked() ? 'ใช้ได้เมื่อทำโจทย์นี้ผ่านแล้ว' : 'ตรวจทั้งระบบ (K)';
  }

  function openAudit() {
    if (auditLocked()) {
      toast('กำลังทำโจทย์อยู่ ใช้ตรวจระบบได้เมื่อผ่านแล้ว ตอนนี้ลองใช้ “เส้นทาง” หรือ “ดูตาราง” ก่อน');
      return;
    }
    showTool('audit', 'ตรวจทั้งระบบ', () => {
      const issues = NL.Tools.audit(net);
      const bad = issues.filter((x) => x.level === 'bad').length;
      const busy = [...net.devices.values()].some((d) => d.dhcpBusy);
      const parts = [];
      if (![...net.devices.values()].some((d) => d.type !== 'note')) parts.push(el('p', { textContent: 'ยังไม่มีอุปกรณ์ให้ตรวจ ลากอุปกรณ์มาวางบนผังก่อน' }));
      else if (!issues.length) parts.push(el('p', { className: 'good-line', textContent: 'ไม่พบค่าที่ตั้งผิด' }));
      else parts.push(el('p', { textContent: [bad ? `ต้องแก้ ${bad} จุด` : '', issues.length - bad ? `ควรดู ${issues.length - bad} จุด` : ''].filter(Boolean).join(' และ') }));
      if (busy) parts.push(el('p', { className: 'muted', textContent: 'บางเครื่องกำลังขอ IP อยู่ รอสักครู่แล้วตรวจอีกครั้ง' }));
      parts.push(el('ul', { className: 'audit-list' }, issues.slice(0, 100).map((x) => el('li', { className: x.level }, [
        el('div', {}, [el('span', { className: x.level === 'bad' ? 'tag bad' : 'tag warn', textContent: x.level === 'bad' ? 'ต้องแก้' : 'ควรดู' }), el('strong', { textContent: x.name })]),
        el('p', { textContent: x.text }),
        el('p', { className: 'muted', textContent: `วิธีแก้: ${x.fix}` }),
        el('div', { className: 'audit-actions' }, [
          smallButton('ดูบนผัง', () => goToDevice(x.id)),
          x.link ? smallButton('เปิดสายนี้', () => {
            toolsDialog.close();
            if (net.links.has(x.link)) openLinkDialog(x.link);
          }) : smallButton('ตั้งค่า', () => openSettings(x.id)),
        ]),
      ]))));
      if (issues.length > 100) parts.push(el('p', { className: 'muted', textContent: `และอีก ${issues.length - 100} จุด แก้ชุดนี้ก่อนแล้วตรวจอีกครั้ง` }));
      parts.push(
        el('p', { className: 'muted', textContent: 'ตรวจจากค่าที่ตั้งไว้ของ IPv4, สาย, VLAN และบริการ ส่วน ACL กับกฎ Firewall อาจตั้งใจห้ามไว้ ถ้ายังส่งไม่ถึงให้ใช้ “เส้นทาง” ดูจุดที่หยุด' }),
        el('div', { className: 'table-actions' }, [smallButton('ตรวจอีกครั้ง', () => openTool.render())]),
      );
      $('td-body').replaceChildren(...parts);
    }, 'wide');
  }

  /* ---------- คำนวณ Subnet ---------- */
  function openSubnet() {
    // เริ่มจากวงของเครื่องที่เลือกอยู่ ถ้ามี
    const dev = state.selected && state.selected.kind === 'device' ? net.devices.get(state.selected.id) : null;
    const spot = dev && (NL.isHost(dev) ? dev : NL.hasStack(dev) ? net.ifaces(dev).find((x) => x.ip) : null);
    const start = spot && spot.ip ? `${spot.ip}/${NL.prefixLength(spot.mask)}` : '192.168.1.0/24';
    showTool('subnet', 'คำนวณ Subnet', () => renderSubnet(start), 'wide');
    $('f-sn-net').select();
  }

  function renderSubnet(start) {
    const form = el('form', { className: 'form', noValidate: true });
    const address = field(form, 'IP และขนาดวง', 'sn-net', start, true);
    address.placeholder = '192.168.1.10/26 หรือ 192.168.1.10 255.255.255.192';
    const error = alertLine();
    const result = el('div', { id: 'sn-result' });
    form.append(error);
    const split = el('form', { className: 'form', noValidate: true });
    const needs = field(split, 'จำนวนเครื่องแต่ละวง', 'sn-needs', '', true);
    needs.placeholder = 'เช่น 50, 20, 10';
    const splitError = alertLine();
    const splitResult = el('div', { id: 'sn-split' });
    split.append(splitError);
    let base = null;

    const showSplit = () => {
      splitError.textContent = '';
      splitResult.replaceChildren();
      if (!base || !needs.value.trim()) return;
      const wanted = NL.Tools.parseNeeds(needs.value);
      if (!wanted) {
        splitError.textContent = 'ใส่จำนวนเครื่องเป็นตัวเลข คั่นด้วยจุลภาค ไม่เกิน 64 วง';
        return;
      }
      const plan = NL.Tools.divide(base.ip, base.bits, wanted);
      if (plan.error) {
        splitError.textContent = plan.error;
        return;
      }
      splitResult.append(
        wideTable(['ต้องการ', 'วง', 'Subnet Mask', 'IP ที่ใช้ได้', 'ใช้ได้'], plan.rows.map((x) => [`${x.need} เครื่อง`, `${x.network}/${x.bits}`, x.mask, `${x.first} - ${x.last}`, x.hosts.toLocaleString('th-TH')])),
        el('p', { className: 'muted', textContent: `เหลือที่อยู่ที่ยังไม่ได้แบ่ง ${plan.left.toLocaleString('th-TH')} ที่อยู่` }),
      );
    };
    const show = () => {
      const parsed = NL.Tools.parseCidr(address.value, 24);
      error.textContent = parsed.error || '';
      base = parsed.error ? null : parsed;
      result.replaceChildren();
      if (base) {
        const x = NL.Tools.subnet(base.ip, base.bits);
        result.append(dataTable(['รายการ', 'ค่า'], [
          ['Network', `${x.network}/${x.bits}`],
          ['Subnet Mask', x.mask],
          ['Wildcard Mask', x.wildcard],
          ['IP ที่ใช้ได้', x.hosts === 1 ? x.first : `${x.first} - ${x.last}`],
          ['Broadcast', x.broadcast || 'ไม่มี (วงแบบ /31 และ /32)'],
          ['ใช้ได้', `${x.hosts.toLocaleString('th-TH')} เครื่อง`],
          ['ชนิด', x.kind],
        ]));
      }
      showSplit();
    };
    address.addEventListener('input', show);
    needs.addEventListener('input', showSplit);
    for (const x of [form, split]) x.addEventListener('submit', (e) => e.preventDefault());
    $('td-body').replaceChildren(form, result, el('h4', { className: 'section-title', textContent: 'แบ่งวงนี้ตามจำนวนเครื่อง (VLSM)' }), split, splitResult);
    show();
  }

  /* ---------- ตาราง IP ทั้งแล็บ ---------- */
  function openPlan() {
    showTool('plan', 'ตาราง IP ทั้งแล็บ', () => {
      const headers = NL.Tools.PLAN_HEADERS;
      const rows = NL.Tools.ipPlan(net);
      if (!rows.length) {
        $('td-body').replaceChildren(el('p', { textContent: 'ยังไม่มีเครื่องที่ใช้ IP ลากอุปกรณ์มาวางบนผังก่อน' }));
        return;
      }
      const at = $('td-body').querySelector('.table-scroll');
      const [left, top] = at ? [at.scrollLeft, $('td-body').scrollTop] : [0, 0];
      const table = wideTable(headers, rows.map((x) => x.cells.map((value, i) => (i ? value || '-' : smallButton(value, () => goToDevice(x.id))))));
      table.classList.add('plan-table');
      $('td-body').replaceChildren(
        el('div', { className: 'plan-head' }, [
          el('p', { className: 'muted', textContent: `${rows.length} รายการ เรียงตาม IP คลิกชื่อเพื่อไปที่อุปกรณ์บนผัง` }),
          smallButton('ส่งออก CSV', () => saveTextFile('netlab-ip.csv', NL.Tools.toCsv(headers, rows.map((x) => x.cells)))),
        ]),
        table,
      );
      table.scrollLeft = left;
      $('td-body').scrollTop = top;
    }, 'widest');
  }

  /* ------------------------------------------------------------------ */
  /* บันทึกในเครื่อง (localStorage)                                        */
  /* ------------------------------------------------------------------ */
  function saveLocal() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (watchOnly) return;
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(net.toJSON()));
      const time = new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
      $('status-save').textContent = `บันทึกในเครื่องแล้ว ${time}`;
    } catch (err) {
      $('status-save').textContent = 'บันทึกในเครื่องไม่ได้';
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLocal, 400);
  }

  window.addEventListener('pagehide', () => {
    if (saveTimer) saveLocal();
  });

  /* ------------------------------------------------------------------ */
  /* ย้อนกลับ / ทำซ้ำ                                                     */
  /* เก็บเฉพาะส่วนที่ผู้ใช้เครื่องนี้แก้ (ops) ไม่ใช่ภาพทั้งแล็บ จึงไม่ย้อนงานของคนอื่นในห้อง     */
  /* ------------------------------------------------------------------ */
  const HISTORY_LIMIT = 100;
  const HISTORY_TEXT = {
    'device-add': (name) => `เพิ่ม ${name}`,
    'device-update': (name) => `ตั้งค่า ${name}`,
    'device-move': (name) => `ย้าย ${name}`,
    'device-remove': (name) => `ลบ ${name}`,
    paste: (name) => `วาง ${name}`,
    site: (name) => `จัดที่ตั้ง ${name}`,
    'link-add': () => 'เดินสาย',
    'link-remove': () => 'ลบสาย',
    'link-update': () => 'ตั้งค่าสาย',
    clear: () => 'ล้างแล็บ',
    load: () => 'เปิดแล็บ',
  };
  const history = { undo: [], redo: [], base: NL.Collab.stateOf(net), open: null, before: null };

  function renderHistory() {
    for (const [kind, id, label] of [['undo', 'btn-undo', 'ย้อนกลับ'], ['redo', 'btn-redo', 'ทำซ้ำ']]) {
      const last = history[kind][history[kind].length - 1];
      const button = $(id);
      button.disabled = !last || Boolean(room && room.watch);
      button.title = `${label}${last ? ': ' + last.text : ''} (${kind === 'undo' ? 'Ctrl+Z' : 'Ctrl+Y'})`;
    }
  }

  function clearHistory() {
    Object.assign(history, { undo: [], redo: [], base: NL.Collab.stateOf(net), open: null, before: null });
    renderHistory();
  }

  /** เรียกทุกครั้งที่แล็บเปลี่ยน ก่อนที่ DHCP จะเริ่มแก้ค่าต่อ */
  function recordHistory(data) {
    const { Collab } = NL;
    const now = Collab.stateOf(net);
    const describe = data && HISTORY_TEXT[data.what];
    if (!describe || (room && room.watch)) {
      // ระหว่างลาก ตำแหน่งเดิมต้องไม่หาย เพราะยังไม่ได้บันทึกว่าย้าย
      const drag = state.drag;
      for (const { id } of drag && drag.kind === 'device' ? drag.items : []) {
        const old = history.base.devices.get(id);
        if (old && now.devices.has(id)) Object.assign(now.devices.get(id), { x: old.x, y: old.y });
      }
      history.base = now;
      return;
    }
    // การกดครั้งเดียวอาจแจ้งเปลี่ยนหลายครั้งติดกัน ให้รวมเป็นขั้นเดียว
    const merge = history.open;
    const start = merge ? merge.start : history.base;
    const back = Collab.diff(now, start);
    history.base = now;
    if (Collab.isEmpty(back)) return;
    const device = now.devices.get(data.id) || start.devices.get(data.id);
    const label = data.count > 1 ? `${data.count} ชิ้น` : !device ? 'อุปกรณ์' : plainName(device);
    const entry = merge ? merge.entry : { text: describe(label) };
    Object.assign(entry, { back, forward: Collab.diff(start, now) });
    if (data.what === 'load') {
      entry.before = history.before;
      entry.after = { lesson: lessonState.current, labName: '' };
    }
    if (!merge) {
      history.undo.push(entry);
      if (history.undo.length > HISTORY_LIMIT) history.undo.shift();
      const open = { start, entry };
      history.open = open;
      setTimeout(() => {
        if (history.open === open) history.open = null;
      }, 0);
    }
    history.redo = [];
    renderHistory();
  }

  function stepHistory(kind) {
    finishNudge();
    if (state.drag) return;
    if (room && room.watch) {
      toast('กำลังดูอย่างเดียว จึงย้อนกลับไม่ได้');
      return;
    }
    const { Collab } = NL;
    const [from, to, ops] = kind === 'undo' ? [history.undo, history.redo, 'back'] : [history.redo, history.undo, 'forward'];
    const entry = from.pop();
    if (entry) {
      const now = Collab.stateOf(net);
      const wanted = Collab.apply(Collab.clone(now), JSON.parse(JSON.stringify(entry[ops])));
      for (const [id, dev] of wanted.devices) {
        // IP ที่แจกไปแล้วต้องจำไว้เสมอ ไม่งั้น Server จะแจกซ้ำให้เครื่องอื่น
        const current = now.devices.get(id);
        if (dev.services && dev.services.dhcp && current && current.services) dev.services.dhcp.leases = current.services.dhcp.leases;
      }
      if (Collab.isEmpty(Collab.diff(now, wanted))) {
        // กดหนึ่งครั้งต้องย้อนไม่เกินหนึ่งขั้น ห้ามไหลไปย้อนขั้นเก่ากว่าที่ผู้ใช้ไม่ได้ตั้งใจ
        toast(`ข้าม “${entry.text}” เพราะมีการแก้ทับไปแล้ว`);
      } else {
        history.open = null;
        const scene = kind === 'undo' ? entry.before : entry.after;
        if (scene) sim.reset(false);
        applyRoomState(wanted, 'history');
        for (const dev of net.devices.values()) if (NL.isHost(dev) && dev.dhcp && !dev.ip && !dev.dhcpBusy) dev.dhcpTried = null;
        sim.autoDhcp();
        if (scene) {
          setLesson(scene.lesson);
          state.labName = scene.labName;
          net.tests = scene.tests || [];
          shareLesson(scene.lesson ? scene.lesson.id : '');
          fitView();
        }
        to.push(entry);
        toast(`${kind === 'undo' ? 'ย้อนกลับ' : 'ทำซ้ำ'}: ${entry.text}`);
      }
    }
    renderHistory();
  }

  $('btn-undo').addEventListener('click', () => stepHistory('undo'));
  $('btn-redo').addEventListener('click', () => stepHistory('redo'));

  net.on((type, data) => {
    if (type === 'tables') {
      refreshTables();
      return;
    }
    for (const text of (net.notices || []).splice(0)) toast(text, 'error');
    recordHistory(data);
    render();
    if (openLink) renderLinkDialog();
    wifiView.tick();
    if (openTool && ['tables', 'plan'].includes(openTool.kind)) openTool.render();
    if (openTool && openTool.kind === 'site') siteView.tick();
    scheduleSave();
    if (data && data.what === 'remote') {
      // เครื่องของคนที่แก้เป็นผู้ขอ IP แล้ว ไม่ต้องขอซ้ำจากทุกเครื่องในห้อง
      for (const dev of net.devices.values()) if (NL.isHost(dev)) dev.dhcpTried = dev.ports[0].link;
      sim.autoWifi(data, 'login');
    } else {
      if (room && room.watch) sim.autoWifi(data, 'login'); // ผู้ชมต้องเห็นเครื่องที่ใช้ 802.1X ต่อได้เหมือนกัน
      else {
        sim.autoWifi(data);
        sim.autoDhcp();
        sim.autoNtp();
        sim.flushLogs();
      }
      pushRoomSoon();
    }
    sim.announceStandby();
    sim.announceRoutes();
    sim.announceV6();
  });

  /** lesson = บทเรียนที่ใช้แล็บนี้ (ไม่ใส่ = แล็บอิสระ) */
  function loadLab(json, lesson) {
    // ตรวจในเครือข่ายชั่วคราวก่อน ถ้าไฟล์เสียแล็บปัจจุบันจะไม่หาย
    const probe = new NL.Network();
    probe.load(json);
    sim.reset(false);
    clearTrace();
    terminals.clear();
    switchEdits.clear();
    state.selected = null;
    state.picked.clear();
    history.before = { lesson: lessonState.current, labName: state.labName, tests: net.tests };
    setLesson(lesson || null);
    net.load(probe.toJSON());
    shareLesson(lesson ? lesson.id : '');
    setTool('select');
    fitView();
  }

  function confirmReplace() {
    if (net.devices.size === 0) return true;
    return window.confirm(room ? `แล็บของทุกคนในห้อง “${room.name}” จะถูกแทนที่ ต้องการทำต่อไหม?` : 'แล็บที่เปิดอยู่จะถูกแทนที่ ต้องการทำต่อไหม?');
  }

  /* ------------------------------------------------------------------ */
  /* แล็บตัวอย่าง / ใหม่ / ส่งออก / นำเข้า                                 */
  /* ------------------------------------------------------------------ */
  function demoLab() {
    const devices = [
      { id: 'hub', type: 'hub', name: 'Hub0', x: -230, y: -110 },
      { id: 'sw', type: 'switch', name: 'Switch0', x: 230, y: -110 },
    ];
    const links = [{ id: 'trunk', a: { dev: 'hub', port: 7 }, b: { dev: 'sw', port: 7 } }];
    for (let i = 0; i < 6; i++) {
      const onHub = i < 3;
      devices.push({
        id: 'pc' + i,
        type: 'pc',
        name: 'PC' + i,
        x: (onHub ? -230 : 230) + ((i % 3) - 1) * 150,
        y: 110,
        ip: '192.168.1.' + (i + 1),
        mask: '255.255.255.0',
      });
      links.push({ id: 'link' + i, a: { dev: 'pc' + i, port: 0 }, b: { dev: onHub ? 'hub' : 'sw', port: i % 3 } });
    }
    return { devices, links };
  }

  function demoPc(n, name, x, y, ip, gateway) {
    return { id: 'pc' + n, type: 'pc', name, x, y, ip, mask: '255.255.255.0', gateway };
  }

  function wire(a, portA, b, portB) {
    return { id: `${a}-${b}`, a: { dev: a, port: portA }, b: { dev: b, port: portB } };
  }

  function demoRouter() {
    const mask = '255.255.255.0';
    return {
      devices: [
        { id: 'r0', type: 'router', name: 'Router0', x: 0, y: -170, ports: [{ ip: '192.168.1.254', mask }, { ip: '192.168.2.254', mask }] },
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -260, y: -10 },
        { id: 'sw1', type: 'switch', name: 'Switch1', x: 260, y: -10 },
        demoPc(0, 'PC0', -350, 160, '192.168.1.1', '192.168.1.254'),
        demoPc(1, 'PC1', -170, 160, '192.168.1.2', '192.168.1.254'),
        demoPc(2, 'PC2', 170, 160, '192.168.2.1', '192.168.2.254'),
        demoPc(3, 'PC3', 350, 160, '192.168.2.2', '192.168.2.254'),
      ],
      links: [
        wire('sw0', 7, 'r0', 0), wire('sw1', 7, 'r0', 1),
        wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1),
        wire('pc2', 0, 'sw1', 0), wire('pc3', 0, 'sw1', 1),
      ],
    };
  }

  function demoStatic() {
    const mask = '255.255.255.0';
    return {
      devices: [
        demoPc(0, 'PC0', -420, 60, '192.168.1.1', '192.168.1.254'),
        { id: 'r0', type: 'router', name: 'Router0', x: -170, y: -60, ports: [{ ip: '192.168.1.254', mask }, { ip: '10.0.0.1', mask }], routes: [{ dest: '192.168.3.0', mask, via: '10.0.0.2' }] },
        { id: 'r1', type: 'router', name: 'Router1', x: 170, y: -60, ports: [{ ip: '10.0.0.2', mask }, { ip: '192.168.3.254', mask }], routes: [{ dest: '192.168.1.0', mask, via: '10.0.0.1' }] },
        demoPc(1, 'PC1', 420, 60, '192.168.3.1', '192.168.3.254'),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'pc1', 0)],
    };
  }

  const LAN_MASK = '255.255.255.0';

  function demoHost(type, id, name, x, y, extra) {
    return { id, type, name, x, y, ip: '', mask: LAN_MASK, gateway: '', ...extra };
  }

  function demoOffice() {
    return {
      devices: [
        demoHost('server', 'sv0', 'Server0', 0, -210, {
          ip: '192.168.1.10',
          dns: '192.168.1.10',
          services: {
            dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: LAN_MASK, gateway: '', dns: '192.168.1.10' }] },
            dns: { on: true, records: [{ name: 'server.lab', ip: '192.168.1.10' }] },
          },
        }),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 0, y: -50 },
        ...[0, 1, 2].map((i) => demoHost('pc', 'pc' + i, 'PC' + i, (i - 1) * 190, 120, { dhcp: true })),
      ],
      links: [wire('sv0', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('pc2', 0, 'sw0', 2)],
    };
  }

  function demoRelay() {
    const pool = (n) => ({ start: `192.168.${n}.100`, end: `192.168.${n}.150`, mask: LAN_MASK, gateway: `192.168.${n}.254`, dns: '192.168.1.10' });
    return {
      devices: [
        demoHost('server', 'sv0', 'Server0', -380, 90, {
          ip: '192.168.1.10',
          gateway: '192.168.1.254',
          services: { dhcp: { on: true, pools: [pool(1), pool(2)] }, dns: { on: true, records: [{ name: 'server.lab', ip: '192.168.1.10' }] } },
        }),
        { id: 'r0', type: 'router', name: 'Router0', x: -110, y: -60, ports: [{ ip: '192.168.1.254', mask: LAN_MASK }, { ip: '192.168.2.254', mask: LAN_MASK, helper: '192.168.1.10' }] },
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 180, y: -60 },
        demoHost('pc', 'pc0', 'PC0', 90, 120, { dhcp: true }),
        demoHost('pc', 'pc1', 'PC1', 280, 120, { dhcp: true }),
      ],
      links: [wire('sv0', 0, 'r0', 0), wire('r0', 1, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1)],
    };
  }

  function demoVlan() {
    const vlanPorts = [{ vlan: 10 }, { vlan: 20 }, {}, {}, {}, {}, { mode: 'trunk' }, { mode: 'trunk' }];
    return {
      devices: [
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 0, y: -190, priority: 4096, ports: vlanPorts },
        { id: 'sw1', type: 'switch', name: 'Switch1', x: -230, y: 0, ports: vlanPorts },
        { id: 'sw2', type: 'switch', name: 'Switch2', x: 230, y: 0, ports: vlanPorts },
        demoHost('pc', 'pc0', 'Sales1', -340, 170, { ip: '192.168.10.1' }),
        demoHost('pc', 'pc1', 'HR1', -130, 170, { ip: '192.168.20.1' }),
        demoHost('pc', 'pc2', 'Sales2', 130, 170, { ip: '192.168.10.2' }),
        demoHost('pc', 'pc3', 'HR2', 340, 170, { ip: '192.168.20.2' }),
      ],
      links: [
        wire('sw0', 6, 'sw1', 6), wire('sw0', 7, 'sw2', 6), wire('sw1', 7, 'sw2', 7),
        wire('pc0', 0, 'sw1', 0), wire('pc1', 0, 'sw1', 1), wire('pc2', 0, 'sw2', 0), wire('pc3', 0, 'sw2', 1),
      ],
    };
  }

  /** Switch 2 ตัวต่อกัน 3 สาย รวมเป็น EtherChannel */
  function demoChannel() {
    const ports = [{}, {}, {}, {}, {}, ...Array.from({ length: 3 }, () => ({ mode: 'trunk', group: 1, lacp: 'active' }))];
    return {
      devices: [
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -190, y: -80, priority: 4096, ports },
        { id: 'sw1', type: 'switch', name: 'Switch1', x: 190, y: -80, ports },
        demoHost('pc', 'pc0', 'PC0', -290, 120, { ip: '192.168.1.1' }),
        demoHost('pc', 'pc1', 'PC1', -90, 120, { ip: '192.168.1.2' }),
        demoHost('pc', 'pc2', 'PC2', 90, 120, { ip: '192.168.1.3' }),
        demoHost('pc', 'pc3', 'PC3', 290, 120, { ip: '192.168.1.4' }),
      ],
      links: [
        ...[5, 6, 7].map((port) => ({ ...wire('sw0', port, 'sw1', port), id: 'channel-' + port })),
        wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('pc2', 0, 'sw1', 0), wire('pc3', 0, 'sw1', 1),
      ],
    };
  }

  /** Switch Layer 3 เชื่อม 3 VLAN โดยไม่มี Router */
  function demoLayer3() {
    const svi = (vlan) => ({ vlan, ip: `192.168.${vlan}.254`, mask: LAN_MASK });
    return {
      devices: [
        {
          id: 'core', type: 'switch', name: 'CoreSwitch', x: 0, y: -170, priority: 4096, layer3: true, svis: [svi(10), svi(20), svi(30)],
          vlans: [{ vlan: 10, name: 'Sales' }, { vlan: 20, name: 'HR' }, { vlan: 30, name: 'Server' }],
          ports: [{ vlan: 30, desc: 'WebServer' }, {}, {}, {}, {}, {}, {}, { mode: 'trunk', allowed: '10,20', desc: 'ไป Switch0' }],
        },
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -160, y: 10, ports: [{ vlan: 10 }, { vlan: 20 }, {}, {}, {}, {}, {}, { mode: 'trunk', allowed: '10,20' }] },
        demoHost('pc', 'pc0', 'Sales1', -270, 180, { ip: '192.168.10.1', gateway: '192.168.10.254' }),
        demoHost('pc', 'pc1', 'HR1', -50, 180, { ip: '192.168.20.1', gateway: '192.168.20.254' }),
        demoHost('server', 'sv0', 'WebServer', 220, 10, { ip: '192.168.30.10', gateway: '192.168.30.254', services: { web: { on: true, port: 80, title: 'ข่าวในบริษัท' } } }),
      ],
      links: [wire('sw0', 7, 'core', 7), wire('sv0', 0, 'core', 0), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1)],
    };
  }

  function demoHome() {
    return {
      devices: [
        demoHost('laptop', 'lt0', 'Laptop0', -430, 130, { dhcp: true, wifi: { ssid: 'MyHome', password: 'netlab1234' } }),
        { id: 'ap0', type: 'ap', name: 'AP0', x: -400, y: -80, ssid: 'MyHome', password: 'netlab1234' },
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -220, y: -80 },
        demoHost('server', 'sv0', 'HomeServer', -220, 110, {
          ip: '192.168.1.10',
          gateway: '192.168.1.254',
          services: { dhcp: { on: true, pools: [{ start: '192.168.1.100', end: '192.168.1.150', mask: LAN_MASK, gateway: '192.168.1.254', dns: '198.51.100.10' }] } },
        }),
        { id: 'r0', type: 'router', name: 'HomeRouter', x: 0, y: -80, ports: [{ ip: '192.168.1.254', mask: LAN_MASK, nat: 'inside' }, { ip: '203.0.113.2', mask: LAN_MASK, nat: 'outside' }], routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }] },
        { id: 'r1', type: 'router', name: 'ISP', x: 290, y: -80, ports: [{ ip: '203.0.113.1', mask: LAN_MASK }, { ip: '198.51.100.1', mask: LAN_MASK }] },
        demoHost('server', 'sv1', 'WebServer', 470, 80, {
          ip: '198.51.100.10',
          gateway: '198.51.100.1',
          services: { dns: { on: true, records: [{ name: 'web.lab', ip: '198.51.100.10' }] } },
        }),
      ],
      links: [wire('ap0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sv1', 0)],
    };
  }

  function demoStick() {
    const gateway = (n) => `192.168.${n}.254`;
    return {
      devices: [
        { id: 'r0', type: 'router', name: 'Router0', x: 0, y: -200, ports: [{ subs: [10, 20].map((vlan) => ({ vlan, ip: gateway(vlan), mask: LAN_MASK })) }] },
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 0, y: -20, ports: [{ vlan: 10 }, { vlan: 10 }, { vlan: 20 }, { vlan: 20 }, {}, {}, {}, { mode: 'trunk' }] },
        ...['Sales1', 'Sales2', 'HR1', 'HR2'].map((name, i) => {
          const vlan = i < 2 ? 10 : 20;
          return demoHost('pc', 'pc' + i, name, -300 + i * 200, 160, { ip: `192.168.${vlan}.${(i % 2) + 1}`, gateway: gateway(vlan) });
        }),
      ],
      links: [wire('r0', 0, 'sw0', 7), ...[0, 1, 2, 3].map((i) => wire('pc' + i, 0, 'sw0', i))],
    };
  }

  function demoForward() {
    return {
      devices: [
        demoHost('pc', 'pc0', 'HomePC', -330, -110, { ip: '192.168.1.1', gateway: '192.168.1.254' }),
        demoHost('server', 'sv0', 'HomeWeb', -330, 110, { ip: '192.168.1.10', gateway: '192.168.1.254', services: { web: { on: true, port: 80, title: 'เว็บของบ้านเรา' } } }),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -160, y: 0 },
        {
          id: 'r0', type: 'router', name: 'HomeRouter', x: 80, y: 0,
          ports: [{ ip: '192.168.1.254', mask: LAN_MASK, nat: 'inside' }, { ip: '203.0.113.2', mask: LAN_MASK, nat: 'outside' }],
          forwards: [{ outPort: 8080, ip: '192.168.1.10', inPort: 80 }],
        },
        demoHost('pc', 'pc1', 'Visitor', 350, 0, { ip: '203.0.113.50' }),
      ],
      links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'pc1', 0)],
    };
  }

  function demoTcp() {
    return {
      devices: [
        demoHost('pc', 'pc0', 'PC0', -260, 60, { ip: '192.168.1.1' }),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 0, y: -60 },
        demoHost('server', 'sv0', 'WebServer', 260, 60, { ip: '192.168.1.10', services: { web: { on: true, port: 80, title: 'สวัสดีจาก WebServer' } } }),
      ],
      links: [wire('pc0', 0, 'sw0', 0), wire('sv0', 0, 'sw0', 1)],
    };
  }

  function demoResend() {
    const lab = demoTcp();
    lab.links.find((x) => x.id === 'sv0-sw0').loss = 25;
    return lab;
  }

  function demoWeb6() {
    const lab = demoV6();
    const web = { on: true, port: 80, title: 'เว็บนี้มาทาง IPv6' };
    lab.devices.find((d) => d.id === 'sv0').services = { web };
    lab.devices.find((d) => d.id === 'r1').acl6 = [{ action: 'deny', proto: 'icmp', port: -1, src: '::', srcPrefix: 0, dst: '2001:db8:3::10', dstPrefix: 128 }];
    return lab;
  }

  function demoHttps() {
    return {
      devices: [
        demoHost('pc', 'pc0', 'PC0', -280, 70, { ip: '192.168.1.1', gateway: '192.168.1.254', dns: '192.168.2.10' }),
        { id: 'r0', type: 'router', name: 'Router0', x: 0, y: -60, ports: [{ ip: '192.168.1.254', mask: LAN_MASK }, { ip: '192.168.2.254', mask: LAN_MASK }] },
        demoHost('server', 'sv0', 'WebServer', 280, 70, {
          ip: '192.168.2.10',
          gateway: '192.168.2.254',
          services: { dns: { on: true, records: [{ name: 'web.lab', ip: '192.168.2.10' }] }, web: { on: true, port: 80, https: true, cert: 'web.lab', title: 'หน้าเว็บที่ปลอดภัย' } },
        }),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'sv0', 0)],
    };
  }

  function demoManage() {
    const users = [{ name: 'admin', secret: 'lab123', level: 15 }];
    return {
      devices: [
        demoHost('pc', 'pc0', 'AdminPC', -330, 90, { ip: '192.168.1.1', gateway: '192.168.1.254' }),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -140, y: -60, svis: [{ vlan: 1, ip: '192.168.1.2', mask: LAN_MASK }], gateway: '192.168.1.254', mgmt: { users, login: 'local', transport: 'telnet', logHosts: ['192.168.2.10'], ntp: ['192.168.2.10'], snmpRo: 'lab-read' } },
        {
          id: 'r0', type: 'router', name: 'Router0', x: 110, y: -60, ports: [{ ip: '192.168.1.254', mask: LAN_MASK }, { ip: '192.168.2.254', mask: LAN_MASK }],
          mgmt: { users, login: 'local', transport: 'ssh', domain: 'lab.local', key: true, logHosts: ['192.168.2.10'], ntp: ['192.168.2.10'], snmpRo: 'lab-read' },
        },
        demoHost('server', 'sv0', 'AdminServer', 330, 90, { ip: '192.168.2.10', gateway: '192.168.2.254', services: { syslog: { on: true }, ntp: { on: true }, files: { tftp: true } } }),
      ],
      links: [wire('pc0', 0, 'sw0', 0), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'sv0', 0)],
    };
  }

  function demoMail() {
    const lab = NL.FAULT_SCENES.find((x) => x.key === 'mail').lab();
    lab.tests = [{
      name: 'บริการของสองบริษัท',
      items: [
        { kind: 'ping', from: 'pc0', to: 'sv1' }, { kind: 'dns', from: 'pc0', to: 'www.b.lab' }, { kind: 'web', from: 'pc0', to: 'www.b.lab', port: 80 }, { kind: 'https', from: 'pc0', to: 'www.b.lab', expect: 'fail' },
        { kind: 'mail', from: 'pc0', to: 'pc1' }, { kind: 'mail', from: 'pc1', to: 'pc0' }, { kind: 'ftp', from: 'pc0', to: 'sv1' },
      ],
    }];
    return lab;
  }

  function demoV6() {
    const auto = { v6: { mode: 'auto' } };
    return {
      devices: [
        demoHost('pc', 'pc0', 'PC0', -430, 110, auto),
        { id: 'r0', type: 'router', name: 'Router0', x: -170, y: -60, ports: [{ ip6: '2001:db8:1::1' }, { ip6: '2001:db8:12::1' }], routes6: [{ dest: '2001:db8:3::', prefix: 64, via: '2001:db8:12::2' }] },
        { id: 'r1', type: 'router', name: 'Router1', x: 170, y: -60, ports: [{ ip6: '2001:db8:12::2' }, { ip6: '2001:db8:3::1' }], routes6: [{ dest: '2001:db8:1::', prefix: 64, via: '2001:db8:12::1' }] },
        demoHost('server', 'sv0', 'Server0', 430, 110, { v6: { mode: 'static', addr: '2001:db8:3::10', prefix: 64, gateway: '2001:db8:3::1' } }),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sv0', 0)],
    };
  }

  function demoOspf() {
    const port = (ip) => ({ ip, mask: LAN_MASK });
    return {
      devices: [
        demoPc(0, 'PC0', -420, 110, '192.168.1.1', '192.168.1.254'),
        { id: 'r0', type: 'router', name: 'Router0', x: -210, y: 40, routing: 'ospf', ports: [port('192.168.1.254'), port('10.0.1.1'), port('10.0.2.1')] },
        { id: 'r1', type: 'router', name: 'Router1', x: 210, y: 40, routing: 'ospf', ports: [port('192.168.3.254'), port('10.0.1.2'), port('10.0.3.1')] },
        { id: 'r2', type: 'router', name: 'Router2', x: 0, y: -170, routing: 'ospf', ports: [port('10.0.2.2'), port('10.0.3.2')] },
        demoPc(1, 'PC1', 420, 110, '192.168.3.1', '192.168.3.254'),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 1), wire('r0', 2, 'r2', 0), wire('r2', 1, 'r1', 2), wire('r1', 0, 'pc1', 0)],
    };
  }

  function demoConfig() {
    const branch = (id, name, x, lanIp, wanIp, dest, via) => ({ id, type: 'router', name, x, y: -60, ports: [{ ip: lanIp, mask: LAN_MASK, desc: 'LAN' }, { ip: wanIp, mask: LAN_MASK, desc: 'WAN' }], routes: [{ dest, mask: LAN_MASK, via }] });
    const lab = NL.Cli.saveLab({
      devices: [
        demoPc(0, 'PC0', -420, 110, '192.168.1.1', '192.168.1.254'),
        branch('r0', 'BranchA', -170, '192.168.1.254', '10.0.0.1', '192.168.2.0', '10.0.0.2'),
        branch('r1', 'BranchB', 170, '192.168.2.254', '10.0.0.2', '192.168.1.0', '10.0.0.1'),
        demoPc(1, 'PC1', 420, 110, '192.168.2.1', '192.168.2.254'),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 1), wire('r1', 0, 'pc1', 0)],
    });
    lab.devices.find((d) => d.id === 'r1').routes = []; // มีคนลบเส้นทางโดยไม่ได้บันทึก
    return lab;
  }

  function demoAreas() {
    const port = (ip, extra) => ({ ip, mask: LAN_MASK, ...extra });
    const box = (id, name, x, y, ports) => ({ id, type: 'router', name, x, y, routing: 'ospf', ports });
    return {
      devices: [
        demoPc(0, 'PC0', -460, 130, '192.168.1.1', '192.168.1.254'),
        box('r0', 'BranchA', -340, -60, [port('192.168.1.254', { area: 1, passive: true }), port('10.1.0.1', { area: 1 })]),
        box('r1', 'CoreA', -115, -60, [port('10.1.0.2', { area: 1 }), port('10.0.0.1')]),
        box('r2', 'CoreB', 115, -60, [port('10.0.0.2'), port('10.2.0.1', { area: 2 })]),
        box('r3', 'BranchB', 340, -60, [port('10.2.0.2', { area: 2 }), port('192.168.2.254', { area: 2, passive: true })]),
        demoPc(1, 'PC1', 460, 130, '192.168.2.1', '192.168.2.254'),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'r2', 0), wire('r2', 1, 'r3', 0), wire('r3', 1, 'pc1', 0)],
    };
  }

  function demoStandby() {
    const gate = (id, name, x, host, extra) => ({ id, type: 'router', name, x, y: -40, ports: [{ ip: `192.168.1.${host}`, mask: LAN_MASK, standby: { group: 1, ip: '192.168.1.254', priority: 100, preempt: false, ...extra } }, { ip: `10.0.0.${host}`, mask: LAN_MASK, standby: { group: 2, ip: '10.0.0.254', priority: 100, preempt: false, ...extra } }] });
    return {
      devices: [
        demoPc(0, 'PC0', -170, 250, '192.168.1.1', '192.168.1.254'),
        demoPc(1, 'PC1', 170, 250, '192.168.1.2', '192.168.1.254'),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 0, y: 110 },
        gate('r0', 'GatewayA', -190, 252, { priority: 110, preempt: true }),
        gate('r1', 'GatewayB', 190, 253, {}),
        { id: 'sw1', type: 'switch', name: 'Switch1', x: 0, y: -160 },
        demoHost('server', 'sv0', 'Server0', 0, -280, { ip: '10.0.0.10', gateway: '10.0.0.254' }),
      ],
      links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('r0', 0, 'sw0', 6), wire('r1', 0, 'sw0', 7), wire('r0', 1, 'sw1', 6), wire('r1', 1, 'sw1', 7), wire('sv0', 0, 'sw1', 0)],
    };
  }

  function demoBgp() {
    const port = (ip) => ({ ip, mask: LAN_MASK });
    const org = (id, name, x, y, as, ports, peers) => ({ id, type: 'router', name, x, y, ports: ports.map(port), bgp: { as, peers: peers.map(([ip, other]) => ({ ip, as: other })), networks: [{ dest: ports[0].replace(/\d+$/, '0'), mask: LAN_MASK }] } });
    return {
      devices: [
        demoPc(0, 'PC0', -420, 110, '192.168.1.1', '192.168.1.254'),
        org('r0', 'AS65001', -210, 40, 65001, ['192.168.1.254', '10.0.1.1', '10.0.2.1'], [['10.0.1.2', 65002], ['10.0.2.2', 65003]]),
        org('r1', 'AS65002', 210, 40, 65002, ['192.168.2.254', '10.0.1.2', '10.0.3.1'], [['10.0.1.1', 65001], ['10.0.3.2', 65003]]),
        org('r2', 'AS65003', 0, -170, 65003, ['192.168.3.254', '10.0.2.2', '10.0.3.2'], [['10.0.2.1', 65001], ['10.0.3.1', 65002]]),
        demoPc(1, 'PC1', 420, 110, '192.168.2.1', '192.168.2.254'),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 1), wire('r0', 2, 'r2', 1), wire('r2', 2, 'r1', 2), wire('r1', 0, 'pc1', 0)],
    };
  }

  function demoReserve() {
    const lab = demoOffice();
    const server = lab.devices.find((d) => d.id === 'sv0');
    Object.assign(server.services.dhcp, { excluded: [{ start: '192.168.1.100', end: '192.168.1.109' }], reserved: [{ mac: '02:4e:4c:00:00:01', ip: '192.168.1.50' }] });
    Object.assign(lab.devices.find((d) => d.id === 'pc0'), { name: 'Printer', ports: [{ mac: '02:4e:4c:00:00:01' }] });
    return lab;
  }

  function demoNatPool() {
    return {
      devices: [
        demoPc(0, 'PC0', -330, -150, '192.168.1.1', '192.168.1.254'),
        demoPc(1, 'PC1', -330, 0, '192.168.1.2', '192.168.1.254'),
        demoHost('server', 'sv0', 'CompanyWeb', -330, 150, { ip: '192.168.1.10', gateway: '192.168.1.254', services: { web: { on: true, port: 80, title: 'เว็บของบริษัท' } } }),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -140, y: 0 },
        {
          id: 'r0', type: 'router', name: 'EdgeRouter', x: 80, y: 0,
          ports: [{ ip: '192.168.1.254', mask: LAN_MASK, nat: 'inside' }, { ip: '203.0.113.2', mask: LAN_MASK, nat: 'outside' }],
          natStatic: [{ inside: '192.168.1.10', outside: '203.0.113.10' }],
          natPool: { start: '203.0.113.20', end: '203.0.113.21', overload: false },
        },
        demoHost('pc', 'pc2', 'Visitor', 340, 0, { ip: '203.0.113.50' }),
      ],
      links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sv0', 0, 'sw0', 2), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'pc2', 0)],
    };
  }

  function demoZones() {
    return {
      devices: [
        demoPc(0, 'PC0', -330, 90, '192.168.1.1', '192.168.1.254'),
        {
          id: 'r0', type: 'router', name: 'Firewall', x: 0, y: 0,
          ports: [{ ip: '192.168.1.254', mask: LAN_MASK, zone: 'INSIDE' }, { ip: '203.0.113.1', mask: LAN_MASK, zone: 'OUTSIDE' }, { ip: '172.16.1.254', mask: LAN_MASK, zone: 'DMZ' }],
          zones: ['INSIDE', 'OUTSIDE', 'DMZ'],
          zoneRules: [{ from: 'INSIDE', to: 'OUTSIDE', proto: 'any' }, { from: 'INSIDE', to: 'DMZ', proto: 'any' }, { from: 'OUTSIDE', to: 'DMZ', proto: 'http' }],
        },
        demoHost('server', 'sv0', 'WebServer', 0, 190, { ip: '172.16.1.10', gateway: '172.16.1.254', services: { web: { on: true, port: 80, title: 'เว็บใน DMZ' } } }),
        demoPc(1, 'Visitor', 330, 90, '203.0.113.50', '203.0.113.1'),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'pc1', 0), wire('r0', 2, 'sv0', 0)],
    };
  }

  function demoVpn() {
    const port = (ip, extra) => ({ ip, mask: LAN_MASK, ...extra });
    const site = (id, name, x, lan, wan, next, other, peer) => ({
      id, type: 'router', name, x, y: -40, ports: [port(`192.168.${lan}.254`, { nat: 'inside' }), port(wan, { nat: 'outside' })],
      routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: next }],
      vpns: [{ seq: 10, peer, secret: 'netlab-demo', local: `192.168.${lan}.0`, localMask: LAN_MASK, remote: `192.168.${other}.0`, remoteMask: LAN_MASK }],
    });
    return {
      devices: [
        demoPc(0, 'PC0', -440, 110, '192.168.1.1', '192.168.1.254'),
        site('r0', 'HeadOffice', -250, 1, '203.0.113.2', '203.0.113.1', 2, '198.51.100.2'),
        { id: 'r1', type: 'router', name: 'Internet', x: 0, y: -140, ports: [port('203.0.113.1'), port('198.51.100.1')] },
        site('r2', 'Branch', 250, 2, '198.51.100.2', '198.51.100.1', 1, '203.0.113.2'),
        demoHost('server', 'sv0', 'BranchServer', 440, 110, { ip: '192.168.2.10', gateway: '192.168.2.254', services: { web: { on: true, port: 80, title: 'ข้อมูลภายในสาขา' } } }),
      ],
      links: [wire('pc0', 0, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'r2', 1), wire('r2', 0, 'sv0', 0)],
    };
  }

  function demoGuard() {
    const dhcp = (from, gateway) => ({ dhcp: { on: true, pools: [{ start: `192.168.1.${from}`, end: `192.168.1.${from + 20}`, mask: LAN_MASK, gateway, dns: '' }] } });
    return {
      devices: [
        demoHost('server', 'sv0', 'RealDHCP', 0, -200, { ip: '192.168.1.10', services: dhcp(100, '192.168.1.254') }),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 0, y: -40, snooping: { on: true, vlans: '' }, inspection: { on: true, vlans: '' }, ports: [{}, {}, {}, {}, {}, {}, {}, { dhcpTrust: true, arpTrust: true }] },
        demoHost('pc', 'pc0', 'PC0', -240, 130, { dhcp: true }),
        demoHost('pc', 'pc1', 'PC1', 0, 130, { dhcp: true }),
        demoHost('server', 'sv1', 'FakeDHCP', 240, 130, { ip: '192.168.1.66', services: dhcp(200, '192.168.1.66') }),
      ],
      links: [wire('sv0', 0, 'sw0', 7), wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sv1', 0, 'sw0', 2)],
    };
  }

  function demoCampus6() {
    const helper6 = '2001:db8:30::10';
    const sub = (vlan) => ({ vlan, ip: `192.168.${vlan}.254`, mask: LAN_MASK, ip6: `2001:db8:${vlan}::1`, prefix6: 64, helper6 });
    const pool = (vlan) => ({ start: `2001:db8:${vlan}::100`, end: `2001:db8:${vlan}::1ff`, dns: helper6 });
    return {
      devices: [
        demoHost('pc', 'pc0', 'Sales', -330, 160, { v6: { mode: 'dhcp' } }),
        demoHost('pc', 'pc1', 'HR', -110, 160, { v6: { mode: 'dhcp' } }),
        { id: 'sw0', type: 'switch', name: 'Switch0', x: -220, y: 20, ports: [{ vlan: 10 }, { vlan: 20 }, {}, {}, {}, {}, {}, { mode: 'trunk' }] },
        { id: 'r0', type: 'router', name: 'Router0', x: -120, y: -130, routing6: 'ospf', ports: [{ subs: [sub(10), sub(20)] }, { ip6: '2001:db8:12::1' }] },
        { id: 'r1', type: 'router', name: 'Router1', x: 230, y: -130, routing6: 'ospf', ports: [{ ip6: '2001:db8:12::2' }, { ip6: '2001:db8:30::1' }] },
        demoHost('server', 'sv0', 'Server0', 390, 60, {
          v6: { mode: 'static', addr: helper6, prefix: 64, gateway: '2001:db8:30::1' },
          services: { dhcp6: { on: true, pools: [pool(10), pool(20)] }, dns: { on: true, records: [{ name: 'web.lab', ip: helper6 }] }, web: { on: true, port: 80, title: 'เว็บที่ใช้ IPv6 ล้วน' } },
        }),
      ],
      links: [wire('pc0', 0, 'sw0', 0), wire('pc1', 0, 'sw0', 1), wire('sw0', 7, 'r0', 0), wire('r0', 1, 'r1', 0), wire('r1', 1, 'sv0', 0)],
    };
  }

  /** AP สามตัวในตึกเดียวกันที่กำหนดช่องเองจนชนกัน */
  function demoAir() {
    const ap = (id, name, x, y, channel) => ({ id, type: 'ap', name, x, y, ssid: 'Office', password: 'netlab1234', radio: { band: '2.4', channel, power: 'high' } });
    const wifi = { ssid: 'Office', password: 'netlab1234' };
    return {
      devices: [
        { id: 'sw0', type: 'switch', name: 'Switch0', x: 0, y: -200 },
        demoHost('server', 'sv0', 'FileServer', 220, -200, { ip: '192.168.1.10' }),
        ap('ap0', 'AP0', -230, -40, 1), ap('ap1', 'AP1', 0, -40, 3), ap('ap2', 'AP2', 230, -40, 6),
        demoHost('laptop', 'lt0', 'Laptop0', -110, 130, { ip: '192.168.1.1', dhcp: false, wifi }),
        demoHost('laptop', 'lt1', 'Laptop1', 110, 130, { ip: '192.168.1.2', dhcp: false, wifi }),
      ],
      links: [wire('sv0', 0, 'sw0', 7), wire('ap0', 0, 'sw0', 0), wire('ap1', 0, 'sw0', 1), wire('ap2', 0, 'sw0', 2)],
    };
  }

  /** ตัวควบคุมส่งค่า Wi-Fi ให้ AP ทุกตัว และผู้ใช้เข้าด้วยชื่อของตัวเอง */
  function demoWlc() {
    const lab = NL.FAULT_SCENES.find((x) => x.key === 'wireless').lab();
    lab.tests = [{
      name: 'Wi-Fi ของบริษัท',
      items: [{ kind: 'ping', from: 'lt0', to: 'sv0' }, { kind: 'ping', from: 'lt1', to: 'sv0' }, { kind: 'web', from: 'lt0', to: '192.168.1.10', port: 80 }],
    }];
    return lab;
  }

  /** Router ที่มี Wi-Fi ในตัว ต่อออกอินเทอร์เน็ตด้วย NAT */
  function demoWifiRouter() {
    const wifi = { ssid: 'MyHome', password: 'netlab1234' };
    const router = NL.modelData('wifirouter');
    return {
      devices: [
        demoHost('laptop', 'lt0', 'Laptop0', -330, 60, { dhcp: true, wifi }),
        demoHost('laptop', 'ph0', 'Phone0', -200, 140, { model: 'phone', dhcp: true, wifi }),
        {
          ...router, id: 'r0', type: 'router', name: 'WiFiRouter0', x: -150, y: -60, ssid: 'MyHome', password: 'netlab1234', security: 'wpa2-wpa3',
          airDhcp: { ...router.airDhcp, dns: '198.51.100.10' }, routes: [{ dest: '0.0.0.0', mask: '0.0.0.0', via: '203.0.113.1' }],
          ports: [{ ip: '203.0.113.2', mask: LAN_MASK, nat: 'outside' }, { ip: '192.168.1.254', mask: LAN_MASK, nat: 'inside' }, {}, {}, { ip: '192.168.50.1', mask: LAN_MASK, nat: 'inside' }],
        },
        demoHost('server', 'nas', 'HomeNAS', 20, 130, { ip: '192.168.1.10', gateway: '192.168.1.254', services: { web: { on: true, port: 80, title: 'รูปครอบครัว' } } }),
        { id: 'r1', type: 'router', name: 'ISP', x: 140, y: -60, ports: [{ ip: '203.0.113.1', mask: LAN_MASK }, { ip: '198.51.100.1', mask: LAN_MASK }] },
        demoHost('server', 'sv1', 'WebServer', 360, 60, {
          ip: '198.51.100.10', gateway: '198.51.100.1', services: { dns: { on: true, records: [{ name: 'web.lab', ip: '198.51.100.10' }] }, web: { on: true, port: 80, title: 'ข่าววันนี้' } },
        }),
      ],
      links: [wire('r0', 0, 'r1', 0), wire('nas', 0, 'r0', 1), wire('r1', 1, 'sv1', 0)],
    };
  }

  /** แล็บของบทเรียนที่ตั้งค่าให้ครบแล้ว  edit(หาอุปกรณ์จาก id) */
  function solvedLab(id, edit) {
    const lab = NL.LESSONS.find((x) => x.id === id).lab();
    edit((key) => lab.devices.find((d) => d.id === key));
    return lab;
  }

  const demoEigrp = () => solvedLab('eigrp-start', (at) => ['r0', 'r1', 'r2'].forEach((id) => Object.assign(at(id), { routing: 'eigrp', rt: { as: 100 } })));
  const demoShare = () => solvedLab('redistribute', (at) => {
    at('mid').ports[1].igp = 'rip';
    at('mid').rt = { redistribute: [{ from: 'rip', to: 'ospf' }, { from: 'ospf', to: 'rip', metric: 2 }] };
  });
  const demoDr = () => solvedLab('ospf-dr', (at) => {
    for (const [id, ospfPriority] of [['r0', 100], ['r1', 1], ['r2', 0]]) Object.assign(at(id).ports[0], { ospfPriority, ospfKey: 'lab-ospf' });
  });
  const demoStub = () => solvedLab('ospf-stub', (at) => {
    at('br').rt = { stubs: [{ area: 1 }] };
    at('abr').rt = { stubs: [{ area: 1, total: true }] };
  });
  const demoPolicy = () => solvedLab('policy-route', (at) => {
    at('r0').rt = { policies: [{ seq: 10, port: '', src: '192.168.2.0', srcMask: LAN_MASK, dst: '0.0.0.0', dstMask: '0.0.0.0', proto: 'any', via: '10.0.2.2' }] };
  });
  const demoGre = () => solvedLab('gre-site', (at) => {
    for (const [id, ip, dest] of [['r0', '172.16.0.1', '198.51.100.2'], ['r1', '172.16.0.2', '203.0.113.2']]) {
      at(id).routing = 'ospf';
      at(id).ports[1].igp = 'off';
      at(id).rt = { tunnels: [{ id: 1, ip, mask: '255.255.255.252', source: 'lan2', dest }] };
    }
  });
  const demoSla = () => solvedLab('sla-backup', (at) => {
    at('r0').rt = { slas: [{ id: 1, target: '10.0.3.2' }] };
    at('r0').routes[0].track = 1;
  });

  const demoFloors = () => {
    const lab = solvedLab('floor-move', (at) => {
      Object.assign(at('sw1'), { place: { rack: 'rack1', u: 12 } });
      at('pc0').place = { floor: 3, x: 14, y: 5 };
      at('pc1').place = { floor: 3, x: 20, y: 5 };
      at('room1').name = 'ห้องประชุม';
    });
    lab.devices.push({ id: 'room2', type: 'note', name: 'ฝ่ายขาย', x: 0, y: 0, site: { kind: 'room', floor: 3, x: 8, y: 2, w: 16, h: 8 } }, { id: 'rack1', type: 'note', name: 'ตู้ B', x: 0, y: 0, site: { kind: 'rack', floor: 3, x: 10, y: 5, size: 12 } });
    return plannedLab(lab);
  };
  const demoLong = () => {
    const lab = solvedLab('cable-plan', (at) => {
      at('sw1').place = { rack: 'rack1', u: 12 };
    });
    lab.links = [lab.links[0], wire('pc0', 0, 'sw1', 0), wire('pc1', 0, 'sw1', 1), wire('sw0', 6, 'sw1', 7)];
    return plannedLab(lab);
  };

  /** ใช้ความยาวสายจากแปลนกับทั้งแล็บ */
  function plannedLab(lab) {
    const ready = new NL.Network();
    ready.load(lab);
    NL.Site.applyLengths(ready, null, true);
    return ready.toJSON();
  }

  /** โทรศัพท์ IP รับไฟจากสาย และ STP ที่แบ่งงานให้สายสองเส้น */
  function demoVoice() {
    const trunk = { mode: 'trunk' };
    return {
      devices: [
        { id: 'a', type: 'switch', name: 'CoreA', x: -190, y: -170, stpVlans: [{ vlan: 10, priority: 4096 }], ports: [trunk, trunk, { vlan: 10 }] },
        { id: 'b', type: 'switch', name: 'CoreB', x: 190, y: -170, stpVlans: [{ vlan: 20, priority: 4096 }], ports: [trunk, trunk, { vlan: 20 }] },
        { id: 'c', type: 'switch', name: 'Access0', x: 0, y: 0, lldp: true, ports: [trunk, trunk, { vlan: 10, voice: 20, fast: true, bpduGuard: true }, { vlan: 10 }] },
        demoHost('server', 'sv0', 'FileServer', -390, -60, { ip: '192.168.10.10' }),
        demoHost('server', 'sv1', 'VoiceServer', 390, -60, { ip: '192.168.20.10' }),
        demoHost('pc', 'ph', 'IPPhone0', -150, 130, { model: 'ipphone', power: 'poe', ip: '192.168.20.1' }),
        demoHost('pc', 'pc0', 'PC0', -340, 190, { ip: '192.168.10.1' }),
        { id: 'ap0', type: 'ap', name: 'AP0', x: 170, y: 130, power: 'poe' },
      ],
      links: [{ ...wire('a', 0, 'b', 0), cable: 'fiber', length: 300 }, wire('a', 1, 'c', 0), wire('b', 1, 'c', 1), wire('sv0', 0, 'a', 2), wire('sv1', 0, 'b', 2), wire('ph', 0, 'c', 2), wire('pc0', 0, 'ph', 1), wire('ap0', 0, 'c', 3)],
    };
  }

  const DEMOS = [
    { title: 'Hub กับ Switch', about: 'เทียบว่า Hub กระจายข้อมูล แต่ Switch ส่งตรงไปเครื่องปลายทาง', make: demoLab, tip: 'ลอง Ping จาก PC0 ไป PC5' },
    { title: 'เชื่อม 2 วง LAN ด้วย Router', about: 'ดูหน้าที่ของ Default Gateway เมื่อปลายทางอยู่คนละวง', make: demoRouter, tip: 'ลอง Ping จาก PC0 ไป PC3' },
    { title: 'Static Route ผ่าน 2 Router', about: 'Router แต่ละตัวต้องรู้เส้นทางทั้งขาไปและขากลับ', make: demoStatic, tip: 'ลองพิมพ์ tracert 192.168.3.1 ใน Command Prompt ของ PC0' },
    { title: 'แจก IP ด้วย DHCP และ DNS', about: 'PC ขอ IP เองเมื่อเปิดแล็บ และเรียก Server ด้วยชื่อได้', make: demoOffice, tip: 'รอ PC ได้ IP แล้วลองพิมพ์ ping server.lab ที่ PC0' },
    { title: 'DHCP Relay ข้ามวง', about: 'Server ตัวเดียวแจก IP ให้เครื่องที่อยู่หลัง Router', make: demoRelay, tip: 'ดูคำขอ DHCP วิ่งผ่าน Router0 ไปหา Server0' },
    { title: 'VLAN และ STP', about: 'แยกแผนกข้าม Switch ด้วย Trunk และมีสายสำรองที่ STP ปิดไว้', make: demoVlan, tip: 'Sales1 Ping ไป Sales2 ได้ แต่ไป HR ไม่ได้ ไฟสีส้มคือพอร์ตที่ STP ปิดไว้' },
    { title: 'เน็ตบ้าน: Wi-Fi และ NAT', about: 'Laptop ต่อ Wi-Fi แล้วออกอินเทอร์เน็ตด้วย IP เดียวของ Router', make: demoHome, tip: 'รอ Laptop0 ได้ IP แล้วลองพิมพ์ tracert web.lab' },
    { title: 'Wi-Fi: ช่องสัญญาณชนกัน', about: 'AP สามตัวใช้ช่อง 1, 3 และ 6 ซึ่งทับกัน ข้อมูลจึงหาย', make: demoAir, tip: 'Ping จาก Laptop0 ไป 192.168.1.10 สัก 10 ครั้ง แล้วเปลี่ยนช่องของ AP1 เป็น 11 และลองใหม่' },
    { title: 'Wi-Fi: ตัวควบคุมและ 802.1X', about: 'ตั้งค่าที่เดียวแล้ว AP ทุกตัวได้เหมือนกัน แต่ละคนเข้าด้วยชื่อของตัวเอง', make: demoWlc, tip: 'เปิด WLC0 แล้วเปลี่ยนชื่อ Wi-Fi ดูว่า AP ทั้งสองตัวเปลี่ยนตาม' },
    { title: 'Router ที่มี Wi-Fi ในตัว', about: 'เครื่องเดียวทำทั้ง Wi-Fi แจก IP และ NAT เหมือนเราเตอร์ที่บ้าน', make: demoWifiRouter, tip: 'รอ Laptop0 ได้ IP แล้วลองพิมพ์ curl http://web.lab' },
    { title: 'Router-on-a-stick', about: 'Router เชื่อม 2 VLAN ด้วยสายเส้นเดียว', make: demoStick, tip: 'ลอง Ping จาก Sales1 ไป HR1 แล้วดู VLAN Tag ที่เปลี่ยนเมื่อผ่าน Router' },
    { title: 'Port Forwarding', about: 'คนนอกเปิดเว็บที่อยู่หลัง NAT ในบ้าน', make: demoForward, tip: 'ลองพิมพ์ curl http://203.0.113.2:8080 ที่ Visitor' },
    { title: 'TCP Handshake', about: 'ดู SYN, SYN-ACK, ACK ก่อนหน้าเว็บจะมาถึง และเทียบกับพอร์ตที่ปิด', make: demoTcp, tip: 'ลองพิมพ์ curl http://192.168.1.10 ที่ PC0 แล้วเทียบกับ curl http://192.168.1.10:81' },
    { title: 'OSPF หาทางสำรองเอง', about: 'Router 3 ตัวแลกเส้นทางกัน เมื่อสายขาดจะเปลี่ยนไปอีกทาง', make: demoOspf, tip: 'พิมพ์ tracert 192.168.3.1 ที่ PC0 แล้วลบสายระหว่าง Router0 กับ Router1 และลองอีกครั้ง' },
    { title: 'HTTPS และใบรับรอง', about: 'เทียบ HTTP ที่ใครก็อ่านได้ กับ HTTPS ที่เข้ารหัส', make: demoHttps, tip: 'ลองพิมพ์ curl http://web.lab แล้วเทียบกับ curl https://web.lab ที่ PC0' },
    { title: 'ดูแลอุปกรณ์: SSH กับ Telnet', about: 'เข้า Router และ Switch จากเครื่องอื่น ส่งบันทึก เทียบเวลา และเก็บ Config', make: demoManage, tip: 'ที่ AdminPC ลองพิมพ์ telnet 192.168.1.2 แล้วกดดูแพ็กเก็ต Telnet จะเห็นรหัส จากนั้นลอง ssh admin@192.168.1.254 (รหัส lab123)' },
    { title: 'อีเมล, MX และ FTP', about: 'สองบริษัทส่งอีเมลหากันผ่าน DNS ของแต่ละฝั่ง มีชุดทดสอบเตรียมไว้ให้', make: demoMail, tip: 'กด “ชุดทดสอบ” แล้วทดสอบทั้งชุด หรือที่ PC0 พิมพ์ sendmail somchai@b.lab สวัสดี' },
    { title: 'IPv6 ข้าม Router', about: 'PC ได้ที่อยู่เองจาก Router และคุยข้ามวงโดยไม่ต้องทำ NAT', make: demoV6, tip: 'ลองพิมพ์ ipconfig แล้ว ping 2001:db8:3::10 ที่ PC0' },
    { title: 'TCP ส่งซ้ำเมื่อข้อมูลหาย', about: 'สายฝั่ง Server ทิ้งข้อมูล 25% เทียบ TCP ที่ส่งซ้ำเอง กับ Ping ที่ไม่ส่งซ้ำ', make: demoResend, tip: 'พิมพ์ curl http://192.168.1.10 ที่ PC0 หลายครั้ง แล้วเทียบกับ ping 192.168.1.10 -n 10' },
    { title: 'เว็บและ ACL ผ่าน IPv6', about: 'Router1 ห้าม Ping ไปหา Server แต่ยังเปิดเว็บได้', make: demoWeb6, tip: 'ลองพิมพ์ curl http://[2001:db8:3::10] แล้วเทียบกับ ping 2001:db8:3::10 ที่ PC0' },
    { title: 'โทรศัพท์ IP, PoE และ STP แยก VLAN', about: 'คอมพิวเตอร์ต่อหลังโทรศัพท์ เสียงกับข้อมูลใช้สาย Trunk คนละเส้น', make: demoVoice, tip: 'เปิดแท็บ STP ของ Access0 จะเห็นว่าแต่ละ VLAN ปิดสายคนละเส้น' },
    { title: 'อาคาร 3 ชั้นและตู้เครือข่าย', about: 'ห้อง Server ชั้น 1 ส่งสายขึ้นตู้ของฝ่ายขายที่ชั้น 3', make: demoFloors, tip: 'กด G เปิดอาคารและตู้ ดูแปลนชั้น 1 กับชั้น 3 แล้วดูความยาวสายที่ข้ามชั้น' },
    { title: 'ไฟเบอร์ไปห้องที่ไกลเกิน 100 เมตร', about: 'ตั้ง Switch ใกล้ผู้ใช้แล้วเดินไฟเบอร์กลับมา แทนสายทองแดงเส้นยาว', make: demoLong, tip: 'กด G เลือกความยาวสาย ไฟเบอร์ยาวกว่า 100 เมตรแต่ยังใช้ได้ ลองเปลี่ยนเป็นทองแดงแล้ว Ping' },
    { title: 'EtherChannel', about: 'รวม 3 สายระหว่าง Switch เป็นเส้นเดียว ใช้ได้ทุกสายโดย STP ไม่ปิด', make: demoChannel, tip: 'ลบสายระหว่าง Switch ทีละเส้น แล้ว Ping จาก PC0 ไป PC2 จะยังถึงจนเหลือสายสุดท้าย' },
    { title: 'Switch Layer 3', about: 'VLAN คุยข้ามกันผ่าน Switch ตัวเดียวโดยไม่ใช้ Router', make: demoLayer3, tip: 'ลองพิมพ์ tracert 192.168.20.1 ที่ Sales1 แล้วดูแท็บเพิ่มเติม เลือก Layer 3 ของ CoreSwitch' },
    { title: 'running-config และ startup-config', about: 'BranchB ถูกแก้ค่าโดยไม่ได้บันทึก รีบูตแล้วกลับมาใช้ได้', make: demoConfig, tip: 'PC0 Ping ไป PC1 ไม่ได้ เปิดแท็บ Config ของ BranchB เลือก “เทียบสองชุด” แล้วลองรีบูต' },
    { title: 'OSPF หลาย Area', about: 'แบ่งเครือข่ายเป็น 3 Area โดยต่อผ่าน Area 0', make: demoAreas, tip: 'เปิดแท็บตาราง Routing ของ BranchA ดูเส้นทาง “ข้าม Area” แล้วลองเปลี่ยน Area ของ lan2' },
    { title: 'EIGRP เลือกทางที่เร็วกว่า', about: 'สายตรงช้าแค่ 10 Mbps EIGRP จึงพาอ้อมไปทางที่เร็วกว่า', make: demoEigrp, tip: 'พิมพ์ tracert 192.168.3.1 ที่ PC0 แล้วลบสายไป Router2 ดูการเปลี่ยนทาง' },
    { title: 'แลกเส้นทางข้ามโปรโตคอล', about: 'Border นำวงของ RIP เข้า OSPF และนำวงของ OSPF เข้า RIP', make: demoShare, tip: 'เปิดแท็บตาราง Routing ของ HQ ดูวงที่ขึ้นว่าจากนอก' },
    { title: 'OSPF: DR และรหัสยืนยัน', about: 'Router สามตัวบน Switch เดียวกันเลือกตัวกลางของวง', make: demoDr, tip: 'เปิดโปรโตคอลรายพอร์ตของ BranchB แล้วลองเปลี่ยน Priority ของ Core เป็น 0' },
    { title: 'OSPF: Stub Area', about: 'Branch เก็บแค่ Default Route แทนวงทั้งหมดของ Area อื่น', make: demoStub, tip: 'เทียบตาราง Routing ของ Branch กับ ABR' },
    { title: 'Policy Routing แยกทางตามแผนก', about: 'พนักงานออกทางเร็ว แขกออกทางช้า ทั้งที่ปลายทางเดียวกัน', make: demoPolicy, tip: 'พิมพ์ tracert 198.51.100.10 ที่ StaffPC และ GuestPC แล้วเทียบกัน' },
    { title: 'GRE Tunnel ข้ามอินเทอร์เน็ต', about: 'สองสาขาคุยกันในซอง GRE และใช้ OSPF ข้ามอุโมงค์', make: demoGre, tip: 'Ping จาก PC0 ไป PC1 แล้วเปิดดูชั้นข้อมูลของแพ็กเก็ตช่วงที่ผ่าน ISP' },
    { title: 'IP SLA สลับไปทางสำรองเอง', about: 'ตรวจเลยไปหลังผู้ให้บริการ ถ้าไปไม่ถึงให้ใช้อีกทาง', make: demoSla, tip: 'ลบสายระหว่าง MainISP กับ WebRouter แล้ว Ping จาก PC0 อีกครั้ง' },
    { title: 'Gateway สำรอง', about: 'Router สองตัวใช้ IP ร่วมกัน ตัวหนึ่งล่มอีกตัวทำงานแทน', make: demoStandby, tip: 'Ping จาก PC0 ไป Server0 แล้วลบ GatewayA ทิ้งและ Ping อีกครั้ง กด Ctrl+Z เพื่อเอากลับมา' },
    { title: 'BGP ระหว่างองค์กร', about: '3 องค์กรแลกเส้นทางกันและเลือกทางที่ผ่าน AS น้อยที่สุด', make: demoBgp, tip: 'พิมพ์ tracert 192.168.2.1 ที่ PC0 แล้วลบสายระหว่าง AS65001 กับ AS65002 และลองอีกครั้ง' },
    { title: 'จอง IP และกันช่วงใน DHCP', about: 'เครื่องพิมพ์ได้ IP เดิมเสมอ และมี IP ที่กันไว้ไม่แจก', make: demoReserve, tip: 'รอทุกเครื่องได้ IP แล้วเปิดแท็บ DHCP ของ Server0 เทียบกับ IP ที่แต่ละเครื่องได้' },
    { title: 'NAT แบบ Static และ Pool', about: 'เว็บของบริษัทมี IP ภายนอกเป็นของตัวเอง ส่วน PC ใช้ IP จาก Pool', make: demoNatPool, tip: 'พิมพ์ curl http://203.0.113.10 ที่ Visitor แล้ว Ping จาก PC0 ไป Visitor และดูแท็บ NAT' },
    { title: 'Firewall แบบ Zone', about: 'แยกภายใน ภายนอก และ DMZ คนนอกเปิดเว็บได้ แต่เข้าเครื่องภายในไม่ได้', make: demoZones, tip: 'พิมพ์ curl http://172.16.1.10 ที่ Visitor แล้วเทียบกับ ping 172.16.1.10 และ ping 192.168.1.1' },
    { title: 'VPN ระหว่างสาขา', about: 'สองสาขาคุยกันผ่านอินเทอร์เน็ตในอุโมงค์เข้ารหัส', make: demoVpn, tip: 'Ping จาก PC0 ไป BranchServer แล้วดูว่า Internet เห็นแต่แพ็กเก็ต ESP' },
    { title: 'กัน DHCP และ ARP ปลอม', about: 'Switch ทิ้งคำตอบจาก DHCP ปลอม และ ARP ที่แอบอ้าง IP คนอื่น', make: demoGuard, tip: 'รอ PC ได้ IP แล้วพิมพ์ arpspoof 192.168.1.100 192.168.1.10 ที่ PC1 จากนั้นดูแท็บความปลอดภัย เลือก กัน DHCP/ARP ปลอม ของ Switch0' },
    { title: 'IPv6 หลาย VLAN', about: 'DHCPv6 ผ่าน Relay, DNS ผ่าน IPv6, Sub-interface และ OSPFv3 ในแล็บเดียว', make: demoCampus6, tip: 'รอเครื่องได้ที่อยู่ แล้วพิมพ์ curl http://web.lab ที่ Sales' },
  ];

  for (const demo of DEMOS) {
    const button = el('button', { type: 'button' }, [el('strong', { textContent: demo.title }), el('span', { textContent: demo.about })]);
    button.addEventListener('click', () => {
      if (!confirmReplace()) return;
      demoDialog.close();
      state.labName = '';
      loadLab(demo.make());
      showWork('test'); // แล็บตัวอย่างต่อเสร็จแล้ว สิ่งที่ทำต่อคือทดสอบ
      toast(demo.tip);
    });
    $('demo-list').append(button);
  }

  $('btn-demo').addEventListener('click', () => demoDialog.showModal());
  $('btn-demo-2').addEventListener('click', () => demoDialog.showModal());
  $('btn-new').addEventListener('click', () => {
    if (!confirmReplace()) return;
    state.labName = '';
    loadLab({ devices: [], links: [] });
  });

  $('btn-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(net.toJSON(), null, 2)], { type: 'application/json' });
    const link = el('a', { href: URL.createObjectURL(blob), download: (state.labName || 'netlab') + '.json' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });

  $('btn-import').addEventListener('click', () => $('file-import').click());
  $('file-import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      if (!json || !Array.isArray(json.devices)) throw new Error('ไม่ใช่ไฟล์แล็บของ NetLab');
      if (!confirmReplace()) return;
      loadLab(json);
      state.labName = file.name.replace(/\.json$/i, '');
      toast('นำเข้าแล็บแล้ว', 'ok');
    } catch (err) {
      toast('นำเข้าไม่สำเร็จ: ' + err.message, 'error');
    }
  });

  /* ------------------------------------------------------------------ */
  /* บทเรียน                                                             */
  /* ------------------------------------------------------------------ */
  const lessonState = { current: null, hints: 0, results: null, checking: false };
  let customLessons = [];  // โจทย์ที่ผู้สอนสร้าง
  let waitingLesson = '';  // บทที่ต้องเปิดเมื่อโหลดโจทย์จากเซิร์ฟเวอร์เสร็จ
  const allLessons = () => [...customLessons, ...NL.LESSONS];
  const findLesson = (id) => allLessons().find((x) => x.id === id) || NL.faultLesson(id);
  const findingFaults = () => Boolean(lessonState.current && lessonState.current.fault);
  const lessonGroup = (lesson) => (lesson.fault ? [] : lesson.custom ? customLessons : NL.LESSONS);

  let rules = {};  // คะแนนเต็มและกำหนดส่งที่ผู้สอนตั้ง {รหัสบท: {points, due, late}}

  async function refreshCustomLessons() {
    try {
      const [lessons, assigned] = await Promise.all([api('lessons'), api('assignments')]);
      customLessons = lessons.lessons.map(NL.customLesson);
      rules = assigned.lessons;
    } catch (err) {
      return; // ออฟไลน์: ใช้รายการที่มีอยู่
    }
    renderDue();
    if (waitingLesson && !lessonState.current) {
      const found = findLesson(waitingLesson);
      waitingLesson = '';
      if (found) setLesson(found);
    }
    if (lessonsDialog.open) renderLessonList();
  }

  // ความคืบหน้าแยกตามผู้เรียน คีย์ '' คือยังไม่ใส่ชื่อ (เก็บเฉพาะในเครื่อง)
  // dirty = มีบทที่ผ่านแล้วแต่ยังส่งขึ้นเซิร์ฟเวอร์ไม่สำเร็จ
  // passed = เวลาที่ผ่านตามเซิร์ฟเวอร์, events = การเปิดบทและกดตรวจที่ยังไม่ได้ส่ง (ผู้สอนใช้ดูว่าติดข้อไหน)
  const newBook = (name) => ({ name, done: {}, dirty: false, epoch: '', passed: {}, events: [] });
  const books = new Map([['', newBook('')]]);
  let learnerKey = '';
  const book = () => books.get(learnerKey);
  const learnerKeyOf = (name) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

  function saveLessons() {
    if (watchOnly) return;
    try {
      localStorage.setItem(LESSON_KEY, JSON.stringify({
        current: lessonState.current ? lessonState.current.id : waitingLesson || null,
        done: books.get('').done,
        events: books.get('').events,
        learner: learnerKey,
        learners: Object.fromEntries([...books].filter(([key]) => key)),
      }));
    } catch (err) {
      console.warn('บันทึกความคืบหน้าบทเรียนไม่ได้', err);
    }
  }

  function loadLessons() {
    const saved = JSON.parse(localStorage.getItem(LESSON_KEY)) || {};
    books.get('').done = { ...saved.done };
    books.get('').events = saved.events || [];
    for (const [key, value] of Object.entries(saved.learners || {})) {
      books.set(key, { name: value.name, done: { ...value.done }, dirty: Boolean(value.dirty), epoch: value.epoch || '', passed: value.passed || {}, events: value.events || [] });
    }
    if (books.has(saved.learner)) learnerKey = saved.learner;
    lessonState.current = findLesson(saved.current);
    if (!lessonState.current) waitingLesson = saved.current || '';
    if (findingFaults()) lessonState.hints = openFaultSession(lessonState.current).hints;
  }

  /** จดว่าเปิดบท (miss = null) หรือกดตรวจแล้วขาดข้อไหน (miss = [] คือผ่าน) */
  function noteEvent(target, lesson, miss, hints) {
    if (watchOnly || lesson.fault) return; // โหมดหาจุดเสียไม่นับเป็นบทเรียน
    target.events.push({
      key: [...crypto.getRandomValues(new Uint32Array(3))].map((x) => x.toString(36)).join('-'),
      lesson: lesson.id, at: Date.now(), hints, miss: miss && miss.map((text) => text.slice(0, 200)),
    });
    target.events = target.events.slice(-60);
    target.dirty = Boolean(target.name);
  }

  // ส่งบทที่ผ่านขึ้นไปรวมกับของบนเซิร์ฟเวอร์ แล้วรับผลรวมกลับมา
  async function syncLearner(target) {
    if (!target.name) return;
    const sent = Object.keys(target.done);
    const events = [...target.events];
    try {
      const data = await api('learners/' + encodeURIComponent(target.name), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          done: sent,
          epoch: target.epoch,
          // ส่งเป็น “ผ่านมานานเท่าไร” นาฬิกาเครื่องผู้เรียนตั้งผิดจึงไม่กระทบกำหนดส่ง
          events: events.map(({ at, ...event }) => ({ ...event, ago: Math.max(0, Date.now() - at) })),
        }),
      });
      target.epoch = data.epoch;
      if (data.reset) target.done = {}; // ผู้สอนรีเซ็ต ความคืบหน้าเดิมในเครื่องนี้ใช้ไม่ได้แล้ว
      target.events = target.events.filter((x) => !events.includes(x));
      target.passed = data.passed;
      if (data.deleted) {
        forgetLearner(target);
        return;
      }
      for (const id of data.done) target.done[id] = true;
      // ถ้าผ่านบทเพิ่มระหว่างรอคำตอบ ยังถือว่าค้างส่ง
      target.dirty = target.events.length > 0 || Object.keys(target.done).some((id) => !data.done.includes(id));
    } catch (err) {
      target.dirty = true;
    }
    saveLessons();
    renderDue();
    if (lessonsDialog.open) renderLessonList();
  }

  /** ผู้สอนลบชื่อนี้แล้ว */
  function forgetLearner(target) {
    const key = learnerKeyOf(target.name);
    if (books.get(key) === target) books.delete(key);
    if (learnerKey === key) {
      learnerKey = '';
      renderLessonCard();
      toast(`ผู้สอนลบชื่อ “${target.name}” แล้ว`, 'error');
    }
    saveLessons();
    if (lessonsDialog.open) renderLessonList();
  }

  function syncPending() {
    for (const target of books.values()) if (target.dirty) syncLearner(target);
  }

  async function useLearner(name) {
    const submit = $('learner-submit');
    submit.disabled = true;
    try {
      const data = await api('learners/' + encodeURIComponent(name));
      const key = learnerKeyOf(data.name);
      const target = books.get(key) || newBook(data.name);
      target.name = data.name;
      if (data.epoch !== null && data.epoch !== target.epoch) Object.assign(target, { done: {}, events: [], epoch: data.epoch });
      target.passed = data.passed;
      for (const id of data.done) target.done[id] = true;
      const guest = books.get('');
      const extra = Object.keys(guest.done).filter((id) => !target.done[id]);
      if (extra.length && window.confirm(`เบราว์เซอร์นี้มีบทที่ผ่านไว้ก่อนใส่ชื่ออีก ${extra.length} บท เป็นของ “${data.name}” ใช่ไหม?\n\nตกลง = ย้ายมารวมกับชื่อนี้\nยกเลิก = ไม่รวม`)) {
        for (const id of extra) target.done[id] = true;
        target.events = [...guest.events, ...target.events];
        Object.assign(guest, { done: {}, events: [] });
      }
      target.dirty = true;
      books.set(key, target);
      learnerKey = key;
      saveLessons();
      renderLessonCard();
      renderLessonList();
      toast(data.exists ? `เรียนต่อในชื่อ “${data.name}”` : `เริ่มชื่อใหม่ “${data.name}”`, 'ok');
      await syncLearner(target);
    } catch (err) {
      toast('ใช้ชื่อนี้ไม่ได้: ' + (err instanceof TypeError ? 'ติดต่อเซิร์ฟเวอร์ไม่ได้' : err.message), 'error');
    } finally {
      submit.disabled = false;
    }
  }

  $('learner-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('learner-name').value.trim();
    if (name && !$('learner-submit').disabled) useLearner(name);
  });

  $('learner-logout').addEventListener('click', () => {
    learnerKey = '';
    $('learner-name').value = '';
    setLesson(null); // คนถัดไปไม่ควรได้ผลตรวจของคนก่อน
    renderLessonList();
    $('learner-name').focus();
  });

  function renderLearner() {
    const current = book();
    $('learner-form').hidden = Boolean(learnerKey);
    $('learner-note').hidden = Boolean(learnerKey);
    $('learner-info').hidden = !learnerKey;
    $('learner-current').textContent = `ผู้เรียน: ${current.name}`;
    $('learner-sync').textContent = current.dirty
      ? 'บันทึกในเครื่องแล้ว รอส่งขึ้นเซิร์ฟเวอร์'
      : 'บันทึกบนเซิร์ฟเวอร์แล้ว';
  }

  function setLesson(lesson) {
    waitingLesson = '';
    Object.assign(lessonState, { current: lesson, hints: 0, results: null, checking: false });
    const owner = book();
    if (lesson && lesson.fault) lessonState.hints = openFaultSession(lesson).hints;
    if (lesson && !lesson.fault && !watchOnly && !owner.done[lesson.id] && !owner.events.some((x) => x.lesson === lesson.id)) {
      noteEvent(owner, lesson, null, 0);
      syncLearner(owner);
    }
    saveLessons();
    if (lesson) showEvents(true); // โจทย์และปุ่มตรวจอยู่ในแผงนี้
    renderLessonCard();
    renderLinks(); // โหมดหาจุดเสียซ่อนป้ายสายเสีย
  }

  function startLesson(lesson) {
    state.labName = '';
    loadLab(lesson.lab(), lesson);
    showWork(lesson.fault ? 'test' : 'build'); // โจทย์อยู่แผงขวา เครื่องมือที่ต้องใช้อยู่แผงซ้าย
    fitView();
  }

  /** คะแนนและกำหนดส่งของบทหนึ่ง สำหรับผู้เรียนที่เลือกอยู่ คืน '' ถ้าผู้สอนไม่ได้ตั้ง */
  function ruleText(lesson) {
    const rule = rules[lesson.id];
    if (!rule) return '';
    const owner = book();
    const done = Boolean(owner.done[lesson.id]);
    const { points, late } = NL.scoreOf(rule, done, owner.passed[lesson.id] || 0);
    const parts = [];
    if (done && owner.name) parts.push(`ได้ ${points} จาก ${rule.points} คะแนน${late ? ' (ส่งช้า)' : ''}`);
    else {
      if (rule.points) parts.push(`${rule.points} คะแนน`);
      if (rule.due) parts.push(Date.now() < rule.due + 60000 ? `ส่งภายใน ${NL.dueText(rule.due)}` : `เลยกำหนดส่งแล้ว (${NL.dueText(rule.due)}) ส่งตอนนี้ได้ ${rule.late}%`);
      if (!owner.name) parts.push('ใส่ชื่อในหน้าต่าง “บทเรียน” เพื่อให้นับคะแนน');
    }
    return parts.join(', ');
  }

  /** อัปเดตเฉพาะบรรทัดคะแนน ปุ่มในการ์ดจึงไม่หลุดโฟกัส */
  function renderDue() {
    const line = $('lesson-due');
    if (!line || !lessonState.current) return;
    line.textContent = ruleText(lessonState.current);
    line.hidden = !line.textContent;
  }

  function renderLessonCard() {
    const card = $('lesson-card');
    const lesson = lessonState.current;
    renderAuditLock();
    card.hidden = !lesson;
    updatePanel();
    if (!lesson) return;
    if (lesson.fault) {
      renderFaultCard(card, lesson);
      return;
    }
    const { results, hints } = lessonState;
    const group = lessonGroup(lesson);
    const number = group.indexOf(lesson) + 1;
    const next = number ? group[number] : null;
    const passed = Boolean(results && results.every((x) => x.ok));
    const button = (text, onClick, primary) => {
      const node = el('button', { type: 'button', textContent: text, className: primary ? 'primary' : '' });
      node.addEventListener('click', onClick);
      return node;
    };
    const check = button(lessonState.checking ? 'กำลังตรวจ' : 'ตรวจคำตอบ', checkCurrentLesson, !passed);
    check.id = 'lesson-check';
    check.disabled = lessonState.checking;
    const actions = el('div', { className: 'actions' }, [check]);
    if (!passed && hints < lesson.hints.length) {
      actions.append(button(`คำใบ้ (${lesson.hints.length - hints})`, () => {
        lessonState.hints++;
        renderLessonCard();
      }));
    }
    if (passed && next) actions.append(button('บทถัดไป', () => startLesson(next), true));
    actions.append(button('เริ่มใหม่', () => {
      if (window.confirm('เริ่มบทนี้ใหม่ สิ่งที่ทำไว้ในบทนี้จะหายไป ทำต่อไหม?')) startLesson(lesson);
    }), button('ออก', () => setLesson(null)));

    card.replaceChildren(
      el('header', {}, [el('h3', { textContent: `${lesson.custom ? 'โจทย์ผู้สอน' : `บทที่ ${number}`}: ${lesson.title}` }), ...(learnerKey ? [el('small', { textContent: book().name })] : [])]),
      el('p', { id: 'lesson-due', className: 'due', textContent: ruleText(lesson), hidden: !ruleText(lesson) }),
      el('p', { textContent: lesson.goal }),
      el('ul', {}, lesson.tasks.map(([text], i) => el('li', { textContent: text, className: results ? (results[i].ok ? 'ok' : 'no') : '' }))),
      ...lesson.hints.slice(0, hints).map((text) => el('p', { className: 'hint', textContent: text })),
      ...(passed ? [el('p', { className: 'passed', textContent: next ? 'ผ่านแล้ว ไปบทถัดไปได้เลย' : lesson.custom ? 'ผ่านแล้ว' : 'ผ่านครบทุกข้อแล้ว นี่คือบทสุดท้าย' })] : []),
      actions
    );
    card.querySelectorAll('li').forEach((li, i) => {
      if (results) li.setAttribute('aria-label', `${lesson.tasks[i][0]}: ${results[i].ok ? 'ผ่าน' : 'ยังไม่ผ่าน'}`);
    });
  }

  async function checkCurrentLesson() {
    const lesson = lessonState.current;
    if (!lesson || lessonState.checking) return;
    const owner = book();
    const hintsUsed = lessonState.hints;
    lessonState.checking = true;
    renderLessonCard();
    const results = await NL.checkLesson(lesson, net);
    if (lessonState.current !== lesson || !lessonState.checking) return; // ผู้ใช้เปลี่ยนบทระหว่างตรวจ
    lessonState.checking = false;
    lessonState.results = results;
    if (lesson.fault) finishFaultCheck(lesson, results.every((x) => x.ok));
    else if (!watchOnly) { // ผู้สอนที่เปิดดูห้องไม่นับเป็นความคืบหน้าของใคร
      const missing = results.filter((x) => !x.ok).map((x) => x.text);
      if (!owner.done[lesson.id]) noteEvent(owner, lesson, missing, hintsUsed);
      if (!missing.length) {
        if (!owner.done[lesson.id]) owner.passed[lesson.id] = Date.now(); // ใช้ชั่วคราวจนกว่าเซิร์ฟเวอร์จะตอบเวลาจริง
        owner.done[lesson.id] = true;
        owner.dirty = Boolean(owner.name);
      }
      saveLessons();
      if (owner.dirty) syncLearner(owner);
    }
    renderLessonCard();
  }

  /* ---------- โหมดหาจุดเสีย ---------- */
  // จำโจทย์ที่ทำอยู่ไว้ในเครื่อง รีเฟรชหน้าแล้วเวลาและคำใบ้ไม่หาย  best = เวลาที่ดีที่สุดต่อแล็บและจำนวนจุด (เฉพาะที่ไม่ดูเฉลย)
  const faultLog = { id: '', started: 0, hints: 0, checks: 0, took: 0, gaveUp: false, solved: 0, best: {} };
  let faultCount = 1; // จำนวนจุดเสียที่เลือกในหน้าต่าง

  function loadFaults() {
    try {
      const saved = JSON.parse(localStorage.getItem(FAULT_KEY)) || {};
      for (const key of Object.keys(faultLog)) if (typeof saved[key] === typeof faultLog[key] && saved[key] !== null) faultLog[key] = saved[key];
    } catch (err) {
      console.warn('อ่านสถิติหาจุดเสียไม่ได้', err);
    }
  }

  function saveFaults() {
    if (watchOnly) return;
    try {
      localStorage.setItem(FAULT_KEY, JSON.stringify(faultLog));
    } catch (err) {
      console.warn('บันทึกสถิติหาจุดเสียไม่ได้', err);
    }
  }

  /** เริ่มจับเวลาเมื่อเป็นโจทย์ใหม่ โจทย์เดิมทำต่อจากที่ค้างไว้ */
  function openFaultSession(lesson) {
    if (faultLog.id !== lesson.id) Object.assign(faultLog, { id: lesson.id, started: Date.now(), hints: 0, checks: 0, took: 0, gaveUp: false });
    saveFaults();
    return faultLog;
  }

  function clockText(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  const faultStats = () => `เวลา ${clockText(faultLog.took || Date.now() - faultLog.started)} นาที, ตรวจ ${faultLog.checks} ครั้ง, ใช้คำใบ้ ${faultLog.hints} ข้อ`;

  setInterval(() => {
    if ($('fault-stats') && !faultLog.took) $('fault-stats').textContent = faultStats();
  }, 1000);

  function finishFaultCheck(lesson, passed) {
    if (faultLog.took) return; // แก้สำเร็จไปแล้ว กดตรวจซ้ำไม่นับเพิ่ม
    faultLog.checks++;
    if (passed) {
      faultLog.took = Math.max(1000, Date.now() - faultLog.started);
      if (!faultLog.gaveUp) {
        const key = `${lesson.fault.scene}-${lesson.fault.count}`;
        faultLog.solved++;
        faultLog.best = { ...faultLog.best, [key]: Math.min(faultLog.best[key] || Infinity, faultLog.took) };
      }
    }
    saveFaults();
  }

  function startFault(code) {
    const lesson = NL.faultLesson(code);
    if (!lesson) return false;
    if (!confirmReplace()) return true;
    if (faultsDialog.open) faultsDialog.close();
    faultLog.id = ''; // เปิดรหัสเดิมจากหน้าต่างนี้ถือว่าเริ่มจับเวลาใหม่
    startLesson(lesson);
    return true;
  }

  function renderFaultCard(card, lesson) {
    const { results } = lessonState;
    const { code, scene, count, answers } = lesson.fault;
    const passed = Boolean(results && results.every((x) => x.ok));
    const showAnswers = passed || faultLog.gaveUp;
    const button = (text, onClick, primary) => {
      const node = el('button', { type: 'button', textContent: text, className: primary ? 'primary' : '' });
      node.addEventListener('click', onClick);
      return node;
    };
    const check = button(lessonState.checking ? 'กำลังตรวจ' : 'ตรวจคำตอบ', checkCurrentLesson, !passed);
    check.id = 'lesson-check';
    check.disabled = lessonState.checking;
    const actions = el('div', { className: 'actions' }, [check]);
    if (!showAnswers && faultLog.hints < lesson.hints.length) {
      actions.append(button(`คำใบ้ (${lesson.hints.length - faultLog.hints})`, () => {
        faultLog.hints++;
        lessonState.hints = faultLog.hints;
        saveFaults();
        renderLessonCard();
        card.scrollTop = card.scrollHeight;
      }));
    }
    if (!showAnswers) {
      actions.append(button('ดูเฉลย', () => {
        if (!window.confirm('ดูเฉลยแล้วโจทย์นี้จะไม่นับในสถิติ ดูเลยไหม?')) return;
        faultLog.gaveUp = true;
        saveFaults();
        renderLessonCard();
      }));
    }
    if (showAnswers) actions.append(button('โจทย์ใหม่', () => startFault(NL.newFaultCode(scene, count)), passed));
    actions.append(button('เริ่มใหม่', () => {
      if (window.confirm('คืนแล็บเป็นตอนเริ่มโจทย์นี้ สิ่งที่แก้ไว้จะหายไป ทำต่อไหม?')) startLesson(lesson);
    }), button('ออก', () => setLesson(null)));
    card.replaceChildren(
      el('header', {}, [el('h3', { textContent: `หาจุดเสีย: ${lesson.title}` }), el('small', { textContent: `รหัส ${code}` })]),
      el('p', { id: 'fault-stats', className: 'due', textContent: faultStats() }),
      el('p', { textContent: lesson.goal }),
      el('ul', {}, lesson.tasks.map(([text], i) => {
        const li = el('li', { textContent: text, className: results ? (results[i].ok ? 'ok' : 'no') : '' });
        if (results) li.setAttribute('aria-label', `${text}: ${results[i].ok ? 'ผ่าน' : 'ยังไม่ผ่าน'}`);
        return li;
      })),
      ...(showAnswers ? [] : lesson.hints.slice(0, faultLog.hints)).map((text) => el('p', { className: 'hint', textContent: text })),
      ...(passed ? [el('p', { className: 'passed', textContent: faultLog.gaveUp ? 'กลับมาใช้ได้ครบแล้ว (ดูเฉลยแล้ว)' : `แก้สำเร็จ ใช้เวลา ${clockText(faultLog.took)} นาที` })] : []),
      ...(showAnswers ? answers.map((text, i) => el('p', { className: 'hint', textContent: `เฉลย${count > 1 ? `จุดที่ ${i + 1}` : ''}: ${text}` })) : []),
      actions
    );
    // ผลและเฉลยอยู่ท้ายการ์ด เลื่อนลงให้เห็นทันทีแม้โจทย์จะยาว
    if (showAnswers) card.scrollTop = card.scrollHeight;
  }

  function renderFaultsDialog() {
    $('faults-solved').textContent = faultLog.solved ? `แก้สำเร็จแล้ว ${faultLog.solved} โจทย์` : 'เลือกจำนวนจุดเสีย แล้วเลือกแล็บที่อยากลองซ่อม';
    $('fault-count').replaceChildren(...Array.from({ length: NL.MAX_FAULTS }, (_, i) => {
      const input = el('input', { type: 'radio', name: 'fault-count', value: i + 1, checked: i + 1 === faultCount });
      input.addEventListener('change', () => {
        faultCount = i + 1;
        renderFaultsDialog();
        $('fault-count').querySelector('input:checked').focus();
      });
      return el('label', {}, [input, `${i + 1} จุด`]);
    }));
    $('fault-list').replaceChildren(...NL.FAULT_SCENES.map((scene) => {
      const best = faultLog.best[`${scene.key}-${faultCount}`];
      const button = el('button', { type: 'button' }, [
        el('strong', { textContent: scene.title }),
        el('span', { textContent: scene.about + (best ? ` (เร็วที่สุด ${clockText(best)} นาที)` : '') }),
      ]);
      button.addEventListener('click', () => startFault(NL.newFaultCode(scene.key, faultCount)));
      return button;
    }));
  }

  $('btn-faults').addEventListener('click', () => {
    $('fault-code').value = '';
    $('fault-code-error').textContent = '';
    renderFaultsDialog();
    faultsDialog.showModal();
  });
  $('fault-code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('fault-code-error').textContent = startFault($('fault-code').value) ? '' : 'ไม่พบโจทย์ของรหัสนี้ ตัวอย่างรหัสที่ถูกต้อง office-2-48213';
  });

  function renderLessonList() {
    renderLearner();
    const passed = book().done;
    // งานที่มีกำหนดส่งและยังไม่ผ่านขึ้นก่อน เรียงตามกำหนด ที่เหลือคงลำดับเดิม
    const urgent = (x) => (rules[x.id] && !passed[x.id] ? rules[x.id].due || Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER);
    const lessons = allLessons().sort((a, b) => urgent(a) - urgent(b));
    const scored = lessons.filter((x) => rules[x.id]);
    const total = scored.reduce((sum, x) => sum + NL.scoreOf(rules[x.id], passed[x.id], book().passed[x.id] || 0).points, 0);
    const maximum = scored.reduce((sum, x) => sum + rules[x.id].points, 0);
    const count = lessons.filter((x) => passed[x.id]).length;
    $('lessons-progress').textContent = `ผ่านแล้ว ${count} จาก ${lessons.length} บท${maximum && learnerKey ? ` คะแนน ${Math.round(total * 100) / 100} จาก ${maximum}` : ''}`;
    $('lesson-list').replaceChildren(...lessons.map((lesson) => {
      const done = Boolean(passed[lesson.id]);
      const button = el('button', { type: 'button' }, [
        el('span', { className: 'num', textContent: done ? '✓' : lesson.custom ? 'ครู' : NL.LESSONS.indexOf(lesson) + 1 }),
        el('span', {}, [el('strong', { textContent: lesson.title + (done ? ' (ผ่านแล้ว)' : '') }), el('small', { textContent: lesson.goal }), ...(rules[lesson.id] ? [el('small', { className: 'due', textContent: ruleText(lesson) })] : [])]),
      ]);
      button.addEventListener('click', () => {
        if (!confirmReplace()) return;
        lessonsDialog.close();
        startLesson(lesson);
      });
      return el('li', { className: done ? 'done' : '' }, [button]);
    }));
  }

  $('btn-lessons').addEventListener('click', () => {
    renderLessonList();
    lessonsDialog.showModal();
    refreshCustomLessons();
    syncLearner(book()); // ดึงบทที่ผ่านจากเครื่องอื่นมาด้วย
  });

  /* ------------------------------------------------------------------ */
  /* เซิร์ฟเวอร์ (ใช้ Relative Path จึงทำงานได้ทุก IP ทุก port)             */
  /* ------------------------------------------------------------------ */
  let classAsked = false; // ถามเองครั้งเดียวต่อการเปิดหน้า หลังจากนั้นถามเมื่อใช้ของที่อยู่บนเซิร์ฟเวอร์

  async function api(path, options) {
    const res = await fetch('/api/' + path, options);
    let data = null;
    try {
      data = await res.json();
    } catch (err) {
      data = null;
    }
    if (!res.ok || !data || !data.ok) {
      const needClass = Boolean(data && data.needClass);
      if (needClass) askClass();
      throw Object.assign(new Error((data && data.error) || 'เซิร์ฟเวอร์ตอบกลับผิดพลาด'), { needClass });
    }
    return data;
  }

  /* รหัสชั้นเรียน: ถ้าไม่ใส่ยังต่อผังและเรียนในเบราว์เซอร์นี้ได้ แต่ใช้ข้อมูลบนเซิร์ฟเวอร์ไม่ได้ */
  function askClass() {
    if (classDialog.open) return;
    classAsked = true;
    $('class-error').textContent = '';
    classDialog.showModal();
  }

  function renderClassGate(info) {
    const ready = !info || info.ready;
    $('class-form').hidden = !ready;
    $('class-text').textContent = ready
      ? 'ขอรหัสจากผู้สอน ใส่ครั้งเดียวแล้วเบราว์เซอร์นี้จะจำไว้ 30 วัน'
      : 'ผู้สอนยังไม่ได้ตั้งรหัสชั้นเรียน ลองใหม่หลังผู้สอนตั้งรหัสแล้ว';
  }

  $('class-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = $('class-submit');
    submit.disabled = true;
    $('class-error').textContent = '';
    try {
      await api('class', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: $('class-code').value }) });
      $('class-code').value = '';
      classDialog.close();
      await checkServer();
      refreshCustomLessons();
      if (room && !room.connected) connectRoom(room);
      if (labsDialog.open) refreshLabs();
      if (roomsDialog.open) refreshRooms();
    } catch (err) {
      $('class-error').textContent = err instanceof TypeError ? 'ติดต่อเซิร์ฟเวอร์ไม่ได้' : err.message;
      $('class-code').select();
    } finally {
      submit.disabled = false;
    }
  });
  $('server-status').addEventListener('click', () => {
    if (state.needClass) askClass();
  });

  async function checkServer() {
    state.needClass = false;
    try {
      await api('health');
      const info = await api('class');
      state.online = info.allowed;
      state.needClass = !info.allowed;
      renderClassGate(info);
      if (info.allowed) syncPending();
      else if (!classAsked) askClass();
    } catch (err) {
      state.online = false;
    }
    const box = $('server-status');
    box.className = 'server-status ' + (state.online ? 'online' : 'offline');
    box.querySelector('span').textContent = state.online ? 'เชื่อมต่อเซิร์ฟเวอร์แล้ว' : state.needClass ? 'ใส่รหัสชั้นเรียน' : 'ออฟไลน์';
    box.title = state.online ? 'บันทึกแล็บขึ้นเซิร์ฟเวอร์ได้' : state.needClass ? 'กดเพื่อใส่รหัสชั้นเรียน' : 'ยังบันทึกอัตโนมัติในเบราว์เซอร์นี้ตามปกติ';
    box.style.cursor = state.needClass ? 'pointer' : '';
  }

  /* ------------------------------------------------------------------ */
  /* ทำแล็บร่วมกัน                                                        */
  /* room.shadow = สถานะล่าสุดที่เซิร์ฟเวอร์ยืนยัน  สิ่งที่ต่างจากแล็บบนจอคือสิ่งที่ยังไม่ได้ส่ง  */
  /* room.flight = ชุดที่ส่งไปแล้วแต่ยังไม่เห็นผลย้อนกลับมา ถ้าย้อนกลับในช่วงนี้ต้องนับเป็นการแก้ใหม่ ไม่งั้นของที่ย้อนจะโผล่คืน */
  /* ------------------------------------------------------------------ */
  function pushRoomSoon() {
    if (room && !room.timer) {
      room.timer = setTimeout(() => {
        if (!room) return;
        room.timer = null;
        if (!room.watch) pushRoom(room);
        else if (room.shadow && !NL.Collab.isEmpty(NL.Collab.diff(room.shadow, NL.Collab.stateOf(net)))) {
          applyRoomState(NL.Collab.clone(room.shadow));
          toast('กำลังดูอย่างเดียว ถ้าจะแก้ให้กดปุ่มห้องด้านบน แล้วเลือก “เข้าไปช่วยแก้”');
        }
      }, 120);
    }
  }

  async function pushRoom(target) {
    if (target !== room || target.watch || !target.shadow || target.sending) return;
    const ops = NL.Collab.diff(target.shadow, NL.Collab.stateOf(net));
    if (NL.Collab.isEmpty(ops)) return;
    target.sending = true;
    target.flight = ops;
    try {
      const data = await api(`rooms/${encodeURIComponent(target.name)}/ops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client: target.client, ops, era: target.era }),
      });
      // รอให้ผลของตัวเองย้อนกลับมาตามลำดับก่อน จึงส่งชุดถัดไป
      target.waitRev = data.rev;
      releaseRoom(target);
    } catch (err) {
      target.sending = false;
      if (target !== room) return;
      if (err.needClass) return; // ใส่รหัสแล้วจะต่อห้องใหม่และส่งส่วนที่ค้างเอง
      if (err instanceof TypeError) setTimeout(() => pushRoom(target), 2000);
      else {
        toast('ส่งการเปลี่ยนแปลงเข้าห้องไม่ได้: ' + err.message, 'error');
        target.flight = null;
        applyRoomState(NL.Collab.clone(target.shadow));
      }
    }
  }

  function releaseRoom(target) {
    if (target.sending && target.waitRev && target.rev >= target.waitRev) {
      target.sending = false;
      target.waitRev = 0;
      pushRoom(target);
    }
  }

  function applyRoomState(wanted, what) {
    const removed = net.syncTo(wanted, what);
    for (const id of removed.devices) {
      sim.forgetDevice(id);
      terminals.delete(id);
      switchEdits.delete(id);
    }
    for (const id of removed.links) sim.forgetLink(id);
    if (state.drag && state.drag.kind === 'device') {
      state.drag.items = state.drag.items.filter((item) => net.devices.has(item.id));
      if (!state.drag.items.length) state.drag = null;
    }
    if (state.armed && !net.devices.has(state.armed)) setTool(state.tool);
    if (openDevice && !net.devices.has(openDevice.id)) {
      deviceDialog.close();
      toast('อุปกรณ์นี้ถูกคนอื่นในห้องลบแล้ว', 'error');
    }
    render();
  }

  function receiveRoom(target, message) {
    if (target !== room) return;
    if (message.type === 'members') {
      target.members = message.members;
      renderRoom();
      if (message.members.length === 1 && !target.watch) {
        // เหลือคนเดียว คำขอ IP ที่คนอื่นทำค้างไว้จึงต้องเริ่มใหม่จากเครื่องนี้
        for (const dev of net.devices.values()) if (NL.isHost(dev) && dev.dhcp && !dev.ip && !dev.dhcpBusy) dev.dhcpTried = null;
        sim.autoDhcp();
      }
      return;
    }
    if (message.type === 'lesson') {
      if (message.by !== target.client) followLesson(target, message.lesson);
      return;
    }
    const { Collab } = NL;
    // era เปลี่ยน = ผู้สอนแทนที่แล็บทั้งห้อง สิ่งที่แก้ค้างไว้เป็นของแล็บเดิม ห้ามนำมารวม
    const replaced = message.type === 'state' && target.era !== undefined && target.era !== message.era;
    const flight = replaced ? null : target.flight;
    const withFlight = () => (flight ? Collab.apply(Collab.clone(target.shadow), flight) : Collab.clone(target.shadow));
    const local = target.shadow && !target.watch && !replaced ? Collab.diff(withFlight(), Collab.stateOf(net)) : null;
    if (message.type === 'state') {
      const first = !target.shadow || replaced;
      target.era = message.era;
      target.shadow = Collab.fromMessage(message);
      target.sending = false;
      target.waitRev = 0;
      if (first) {
        sim.reset(false);
        terminals.clear();
        setLesson(null);
        state.labName = '';
      }
      target.rev = message.rev;
      const wanted = withFlight();
      target.flight = null; // สถานะใหม่ทั้งก้อน ส่วนที่ยังขาดจะถูกส่งใหม่จาก pushRoom ด้านล่าง
      applyRoomState(local ? Collab.apply(wanted, local) : wanted);
      if (first) {
        clearHistory(); // ขั้นที่ทำก่อนเข้าห้องเป็นของแล็บเดิม
        fitView();
      }
      if (first || message.lesson !== target.lesson) followLesson(target, message.lesson, replaced);
      if (replaced) toast(message.why === 'restore' ? 'ผู้สอนกู้คืนแล็บของห้องนี้จากไฟล์สำรอง' : 'ผู้สอนแจกโจทย์ให้ห้องนี้ แล็บเดิมอยู่ในถังขยะ', 'ok');
      pushRoom(target);
      return;
    }
    if (message.rev !== target.rev + 1) {
      if (message.rev > target.rev) connectRoom(target); // ข้อความขาดหาย ขอสถานะใหม่ทั้งก้อน
      return;
    }
    Collab.apply(target.shadow, message.ops);
    target.rev = message.rev;
    const own = message.by === target.client;
    if (own) target.flight = null;
    const wanted = own ? Collab.clone(target.shadow) : withFlight();
    if (local) Collab.apply(wanted, local);
    const plugged = local ? [...local.setL, ...(flight ? flight.setL.filter(([id]) => !local.delL.includes(id)) : [])] : [];
    if (plugged.some(([id, link]) => !wanted.links.has(id) && wanted.devices.has(link.a.dev) && wanted.devices.has(link.b.dev))) {
      toast('พอร์ตนั้นมีคนในห้องต่อสายไปก่อนแล้ว', 'error');
    }
    applyRoomState(wanted);
    releaseRoom(target);
  }

  /** เปิดบทเรียนตามที่คนอื่นในห้องเลือก (แล็บมาทาง ops อยู่แล้ว) */
  async function followLesson(target, id, fresh) {
    target.lesson = id;
    if (id && (fresh || !findLesson(id))) await refreshCustomLessons();
    if (target !== room || target.lesson !== id) return;
    const lesson = findLesson(id);
    if (lessonState.current !== lesson) setLesson(lesson);
  }

  async function shareLesson(id) {
    if (!room || room.watch || room.lesson === id) return;
    room.lesson = id;
    try {
      await api(`rooms/${encodeURIComponent(room.name)}/lesson`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client: room.client, lesson: id }),
      });
    } catch (err) {
      toast('แจ้งบทเรียนให้คนในห้องไม่สำเร็จ', 'error');
    }
  }

  function connectRoom(target) {
    if (target.source) target.source.close();
    const query = new URLSearchParams({ client: target.client, user: target.user });
    const source = new EventSource(`/api/rooms/${encodeURIComponent(target.name)}/events?${query}`);
    target.source = source;
    source.addEventListener('open', () => {
      target.connected = true;
      renderRoom();
    });
    source.addEventListener('message', (e) => receiveRoom(target, JSON.parse(e.data)));
    source.addEventListener('error', async () => {
      if (target !== room || target.source !== source) return;
      target.connected = false;
      renderRoom();
      if (source.readyState !== EventSource.CLOSED) return; // เบราว์เซอร์กำลังต่อใหม่เอง
      try {
        const { rooms } = await api('rooms');
        if (target !== room || target.source !== source) return;
        if (!rooms.some((x) => x.name.toLowerCase() === target.name.toLowerCase())) {
          leaveRoom();
          toast(`ห้อง “${target.name}” ถูกลบแล้ว แล็บยังอยู่ในเครื่องนี้`, 'error');
          return;
        }
      } catch (err) {
        if (err.needClass) return; // ใส่รหัสชั้นเรียนแล้วจะต่อให้เอง
        // เซิร์ฟเวอร์ยังไม่กลับมา
      }
      setTimeout(() => {
        if (target === room && target.source === source) connectRoom(target);
      }, 3000);
    });
  }

  /** shadow = สถานะที่เพิ่งใช้สร้างห้อง (ไม่ใส่ = เข้าห้องที่มีอยู่แล้ว ให้ใช้แล็บของห้อง) */
  function enterRoom(name, user, shadow, watch) {
    room = {
      watch: Boolean(watch), lesson: lessonState.current ? lessonState.current.id : '',
      name, user, client: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      shadow: shadow || null, rev: 0, members: [], connected: false, sending: false, flight: null, waitRev: 0, timer: null, source: null,
    };
    try {
      if (!watch) {
        sessionStorage.setItem(ROOM_KEY, JSON.stringify({ name, user }));
        localStorage.setItem(ROOM_KEY, user);
      }
    } catch (err) {
      console.warn('จำชื่อห้องไม่ได้', err);
    }
    clearHistory(); // ขั้นที่ทำก่อนเข้าห้องต้องย้อนไม่ได้ ไม่งั้นจะล้างแล็บของทุกคน
    connectRoom(room);
    renderRoom();
  }

  function leaveRoom() {
    if (!room) return;
    clearTimeout(room.timer);
    room.source.close();
    sayGoodbye();
    room = null;
    try {
      sessionStorage.removeItem(ROOM_KEY);
    } catch (err) {
      console.warn('ลบชื่อห้องที่จำไว้ไม่ได้', err);
    }
    renderRoom();
    if (roomsDialog.open) refreshRooms();
  }

  /** บอกเซิร์ฟเวอร์ว่าออกแล้ว รายชื่อในห้องจะได้อัปเดตทันที */
  function sayGoodbye() {
    if (!room) return;
    const body = new Blob([JSON.stringify({ client: room.client })], { type: 'application/json' });
    navigator.sendBeacon(`/api/rooms/${encodeURIComponent(room.name)}/leave`, body);
  }

  window.addEventListener('pagehide', sayGoodbye);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && room) connectRoom(room); // กลับมาด้วยปุ่มย้อนกลับ
  });

  /** เข้าห้อง ถ้ายังไม่มีห้องนี้ให้สร้างจากแล็บที่เปิดอยู่ */
  async function openRoom(name, user) {
    const submit = $('room-submit');
    submit.disabled = true;
    try {
      const { rooms } = await api('rooms');
      const found = rooms.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (found) {
        if (net.devices.size && !window.confirm(`แล็บที่เปิดอยู่จะถูกแทนที่ด้วยแล็บของห้อง “${found.name}” ต้องการทำต่อไหม?`)) return;
        enterRoom(found.name, user);
      } else {
        const empty = { devices: new Map(), links: new Map() };
        const start = JSON.parse(JSON.stringify(NL.Collab.diff(empty, NL.Collab.stateOf(net))));
        const data = await api('rooms/' + encodeURIComponent(name), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ops: start, lesson: lessonState.current ? lessonState.current.id : '' }),
        });
        enterRoom(data.name, user, NL.Collab.apply(empty, start));
      }
    } catch (err) {
      toast('เข้าห้องไม่ได้: ' + (err instanceof TypeError ? 'ติดต่อเซิร์ฟเวอร์ไม่ได้' : err.message), 'error');
    } finally {
      submit.disabled = false;
    }
  }

  function renderRoom() {
    const button = $('btn-rooms');
    button.textContent = room ? `${room.watch ? 'กำลังดู' : 'ห้อง'} ${room.name} (${room.members.length})` : 'ทำร่วมกัน';
    button.classList.toggle('in-room', Boolean(room));
    // อยู่ในห้องแล้วต้องเห็นชื่อห้องตลอด จึงย้ายปุ่มออกจากเมนูมาไว้บนแถบ
    if (room) $('lab-menu').before(button);
    else $('lab-list').append(button);
    $('room-out').hidden = Boolean(room);
    $('room-in').hidden = !room;
    if (!room) return;
    $('room-help').hidden = !room.watch;
    $('room-current').textContent = 'ห้อง: ' + room.name;
    $('room-state').textContent = room.connected ? 'เชื่อมต่ออยู่' : 'การเชื่อมต่อหลุด กำลังต่อใหม่ สิ่งที่แก้ระหว่างนี้จะถูกส่งเมื่อต่อได้';
    $('room-members').replaceChildren(...room.members.map((name) => el('li', { textContent: name })));
  }

  async function refreshRooms() {
    const box = $('room-list');
    try {
      const { rooms } = await api('rooms');
      box.replaceChildren(...rooms.map((item) => {
        const join = el('button', { type: 'button', textContent: 'เข้าห้อง' });
        const remove = el('button', { type: 'button', textContent: 'ลบ', className: 'danger', disabled: item.members > 0 });
        join.addEventListener('click', () => {
          const user = $('room-user').value.trim();
          if (user) openRoom(item.name, user);
          else {
            toast('ใส่ชื่อของคุณก่อน', 'error');
            $('room-user').focus();
          }
        });
        remove.addEventListener('click', async () => {
          if (!window.confirm(`ลบห้อง “${item.name}” และแล็บในห้องถาวรใช่ไหม?`)) return;
          try {
            await api('rooms/' + encodeURIComponent(item.name), { method: 'DELETE' });
          } catch (err) {
            toast('ลบไม่สำเร็จ: ' + err.message, 'error');
          }
          refreshRooms();
        });
        const detail = `${item.members ? `มี ${item.members} คน` : 'ไม่มีคนอยู่'} อุปกรณ์ ${item.devices} ชิ้น`;
        return el('div', { className: 'lab-row' }, [el('div', {}, [item.name, el('small', { textContent: detail })]), join, remove]);
      }));
      if (!rooms.length) box.append(el('p', { className: 'muted', textContent: 'ยังไม่มีห้อง' }));
    } catch (err) {
      box.replaceChildren(el('p', { className: 'muted', textContent: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ จึงทำแล็บร่วมกันไม่ได้ตอนนี้' }));
    }
  }

  $('btn-rooms').addEventListener('click', () => {
    if (!$('room-user').value) {
      let last = '';
      try {
        last = localStorage.getItem(ROOM_KEY) || '';
      } catch (err) {
        console.warn('อ่านชื่อที่จำไว้ไม่ได้', err);
      }
      $('room-user').value = book().name || last;
    }
    renderRoom();
    roomsDialog.showModal();
    if (!room) refreshRooms();
  });
  $('room-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const user = $('room-user').value.trim();
    const name = $('room-name').value.trim().replace(/\s+/g, ' ');
    if (user && name && !$('room-submit').disabled) openRoom(name, user);
  });
  $('room-leave').addEventListener('click', () => {
    leaveRoom();
    if (watchOnly) window.location.replace('index.html'); // กลับไปใช้แล็บของเครื่องนี้ตามปกติ
  });
  $('room-help').addEventListener('click', () => {
    room.watch = false;
    renderRoom();
    renderHistory();
    roomsDialog.close();
    toast('ตอนนี้แก้แล็บของห้องนี้ได้แล้ว ทุกคนในห้องจะเห็น');
  });

  async function refreshLabs() {
    const list = $('labs-list');
    refreshTrash();
    try {
      const { labs } = await api('labs');
      list.replaceChildren();
      if (!labs.length) list.append(el('p', { className: 'muted', textContent: 'ยังไม่มีแล็บที่บันทึกไว้' }));
      for (const lab of labs) list.append(labRow(lab));
    } catch (err) {
      list.replaceChildren(el('p', {
        className: 'muted',
        textContent: 'ติดต่อเซิร์ฟเวอร์ไม่ได้ แล็บยังถูกบันทึกในเบราว์เซอร์นี้ และใช้ “ส่งออกไฟล์” เก็บสำเนาได้',
      }));
    }
  }

  function labRow(lab) {
    const open = el('button', { type: 'button', textContent: 'เปิด' });
    const remove = el('button', { type: 'button', textContent: 'ลบ', className: 'danger' });
    open.addEventListener('click', async () => {
      if (!confirmReplace()) return;
      try {
        const data = await api('labs/' + encodeURIComponent(lab.name));
        loadLab(data.lab);
        state.labName = lab.name;
        labsDialog.close();
        toast(`เปิด “${lab.name}” แล้ว`, 'ok');
      } catch (err) {
        toast('เปิดไม่สำเร็จ: ' + err.message, 'error');
      }
    });
    remove.addEventListener('click', async () => {
      if (!window.confirm(`ย้าย “${lab.name}” ไปถังขยะใช่ไหม? กู้คืนได้จากปุ่มถังขยะด้านล่าง`)) return;
      try {
        await api('labs/' + encodeURIComponent(lab.name), { method: 'DELETE' });
        toast(`ย้าย “${lab.name}” ไปถังขยะแล้ว`, 'ok');
        refreshLabs();
      } catch (err) {
        toast('ลบไม่สำเร็จ: ' + err.message, 'error');
      }
    });
    const when = new Date(lab.updated).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
    return el('div', { className: 'lab-row' }, [el('div', {}, [lab.name, el('small', { textContent: when })]), open, remove]);
  }

  /* ---------- ถังขยะ ---------- */
  async function refreshTrash() {
    const list = $('trash-list');
    if ($('trash').hidden) return;
    try {
      const { items } = await api('trash');
      list.replaceChildren(...items.map(trashRow));
      if (!items.length) list.append(el('p', { className: 'muted', textContent: 'ถังขยะว่าง' }));
    } catch (err) {
      list.replaceChildren(el('p', { className: 'muted', textContent: 'เปิดถังขยะไม่ได้: ' + err.message }));
    }
  }

  function trashRow(item) {
    const restore = el('button', { type: 'button', textContent: 'กู้คืน' });
    restore.addEventListener('click', async () => {
      restore.disabled = true;
      try {
        const { name } = await api(`trash/${encodeURIComponent(item.id)}/restore`, { method: 'POST' });
        toast(`กู้คืนเป็น “${name}” แล้ว`, 'ok');
        refreshLabs();
      } catch (err) {
        restore.disabled = false;
        toast('กู้คืนไม่สำเร็จ: ' + err.message, 'error');
      }
    });
    const when = new Date(item.at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
    const why = item.reason === 'deleted' ? 'ลบเมื่อ' : 'ฉบับก่อนถูกบันทึกทับเมื่อ';
    return el('div', { className: 'lab-row' }, [el('div', {}, [item.name, el('small', { textContent: `${why} ${when}` })]), restore]);
  }

  function showTrash(open) {
    $('trash').hidden = !open;
    $('btn-trash').textContent = open ? 'ซ่อนถังขยะ' : 'ถังขยะ';
    $('btn-trash').setAttribute('aria-expanded', String(open));
    refreshTrash();
  }

  $('btn-trash').addEventListener('click', () => showTrash($('trash').hidden));

  $('btn-labs').addEventListener('click', () => {
    showTrash(false);
    $('lab-name').value = state.labName;
    labsDialog.showModal();
    refreshLabs();
  });

  $('lab-save-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('lab-name').value.trim();
    if (!name) return;
    try {
      const { labs } = await api('labs');
      const exists = labs.some((lab) => lab.name.toLowerCase() === name.toLowerCase());
      if (exists && name !== state.labName && !window.confirm(`มีแล็บชื่อ “${name}” อยู่แล้ว ต้องการบันทึกทับไหม?`)) return;
      await api('labs/' + encodeURIComponent(name), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(net.toJSON()),
      });
      state.labName = name;
      toast(`บันทึก “${name}” แล้ว`, 'ok');
      refreshLabs();
    } catch (err) {
      toast('บันทึกไม่สำเร็จ: ' + err.message, 'error');
    }
  });

  /* ------------------------------------------------------------------ */
  /* เริ่มทำงาน                                                          */
  /* ------------------------------------------------------------------ */
  // หน้าผู้สอนเปิดแท็บนี้ด้วย #watch=<ชื่อห้อง>
  const watching = new URLSearchParams(window.location.hash.slice(1)).get('watch');
  watchOnly = Boolean(watching);
  try {
    const saved = watchOnly ? null : localStorage.getItem(AUTOSAVE_KEY);
    if (saved) net.load(JSON.parse(saved));
  } catch (err) {
    toast('โหลดแล็บล่าสุดไม่ได้ เริ่มจากแล็บว่าง', 'error');
  }
  loadFaults();
  try {
    loadLessons();
  } catch (err) {
    console.warn('อ่านความคืบหน้าบทเรียนไม่ได้', err);
  }
  readClip();
  renderLessonCard();
  setTool('select');
  fitView();
  clearHistory(); // แล็บที่โหลดค้างไว้ตอนเปิดหน้าไม่นับเป็นขั้น
  updateSimState();
  checkServer();
  refreshCustomLessons();
  setInterval(checkServer, 30000);
  try {
    // รีเฟรชหน้าแล้วกลับเข้าห้องเดิม
    const last = JSON.parse(sessionStorage.getItem(ROOM_KEY));
    if (watching) enterRoom(watching, 'ผู้สอน - กำลังดู', null, true);
    else if (last && last.name && last.user) enterRoom(last.name, last.user);
  } catch (err) {
    console.warn('กลับเข้าห้องเดิมไม่ได้', err);
  }

  // ฟอนต์มาช้ากว่าการวาดครั้งแรก ความสูงของโน้ตจึงต้องวัดใหม่
  // ฟอนต์ของโน้ตโหลดเมื่อถูกใช้ครั้งแรก จึงต้องฟังทุกครั้งที่โหลดเสร็จ ไม่ใช่แค่ตอนเปิดหน้า
  const measureNotes = () => {
    noteHeights.clear();
    render();
  };
  document.fonts.ready.then(measureNotes);
  document.fonts.addEventListener('loadingdone', measureNotes);

  // เปิดให้ชุดทดสอบและ Console เข้าถึงได้
  NL.app = { net, sim, state, loadLab, demoLab, setMode, openDevice: openDeviceDialog };
})();
