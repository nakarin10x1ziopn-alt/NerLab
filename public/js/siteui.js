/*
 * NetLab - หน้าต่าง “อาคารและตู้”: แปลนแต่ละชั้น หน้าตู้ และความยาวสาย
 * app.js เรียก NL.siteUi({...ตัวช่วย}) ครั้งเดียว  กติกาทั้งหมดอยู่ใน site.js
 */
(() => {
  'use strict';

  const NL = window.NL;
  const { Site, L2 } = NL;

  NL.siteUi = ({ net, el, svg, toast, dropdown, smallButton, wideTable, gridForm, showTool, isReadOnly, openDevice, openLink, saveTextFile, undo }) => {
    const $ = (id) => document.getElementById(id);
    const note = (text) => el('p', { className: 'muted dialog-foot', textContent: text });
    const title = (text) => el('h4', { className: 'section-title', textContent: text });
    const TABS = [['plan', 'แปลนชั้น'], ['rack', 'หน้าตู้'], ['cable', 'ความยาวสาย']];

    const now = { tab: 'plan', floor: 1, extra: 0, picked: '', rack: '', view: null, fiber: true };
    let drag = null;     // กำลังลากบนแปลน {kind, ...}
    let ghost = null;    // ตำแหน่งชั่วคราวของชิ้นที่กำลังย้าย {id, x, y} หรือห้องที่กำลังขยาย {id, w, h}
    let ghostTimer = null;
    let stale = false;   // แล็บเปลี่ยนระหว่างลากหรือพิมพ์ จึงรอวาดทีหลัง

    const get = (id) => net.devices.get(id) || null;
    /** ผู้ชมในห้องแก้ไม่ได้ */
    const allowed = () => {
      if (!isReadOnly()) return true;
      toast('กำลังดูอย่างเดียว จึงแก้ไม่ได้');
      return false;
    };
    const act = (work) => {
      if (!allowed()) return;
      const why = work();
      if (typeof why === 'string' && why) toast(why, 'error');
      draw();
    };

    /* ------------------------------------------------------------------ */
    /* โครงหน้าต่าง                                                         */
    /* ------------------------------------------------------------------ */
    function open(tab) {
      if (tab) now.tab = tab;
      now.view = null;
      showTool('site', 'อาคารและตู้', draw, 'widest');
      if (now.tab === 'plan') draw(); // ขนาดจริงของแปลนรู้หลังหน้าต่างเปิดแล้ว
    }

    function draw() {
      stale = false;
      const body = $('td-body');
      const kept = document.activeElement && body.contains(document.activeElement) ? document.activeElement.dataset.key : '';
      const top = body.scrollTop;
      const inner = ['.rack-front', '.site-panel'].map((name) => [name, (body.querySelector(name) || {}).scrollTop || 0]);
      const same = Boolean(body.querySelector(`.page-of-${now.tab}`)) && (now.tab !== 'rack' || ($('rack-front') || { dataset: {} }).dataset.rack === now.rack);
      const tabs = el('div', { className: 'site-tabs' }, TABS.map(([key, text]) => {
        const button = smallButton(text, () => {
          finishKeys();
          now.tab = key;
          draw();
        });
        button.setAttribute('aria-pressed', String(now.tab === key));
        button.dataset.key = 'tab-' + key;
        return button;
      }));
      const back = smallButton('ย้อนกลับ', () => {
        finishKeys();
        undo();
        draw();
      });
      back.dataset.key = 'undo';
      const page = el('div', { className: `site-page page-of-${now.tab}` });
      body.replaceChildren(el('div', { className: 'site-head' }, [tabs, back]), page);
      ({ plan: renderPlan, rack: renderRack, cable: renderCables })[now.tab](page);
      body.scrollTop = top;
      if (same) for (const [name, at] of inner) if (at && body.querySelector(name)) body.querySelector(name).scrollTop = at;
      if (kept) {
        const node = body.querySelector(`[data-key="${CSS.escape(kept)}"]`);
        if (node) node.focus({ preventScroll: true });
      }
    }

    /** แล็บเปลี่ยน: วาดใหม่ เว้นแต่กำลังลากหรือกำลังพิมพ์อยู่ */
    function tick() {
      const at = document.activeElement;
      if (drag || ghost || (at && $('td-body').contains(at) && at.matches('input:not([type="checkbox"]), select'))) stale = true;
      else draw();
    }
    $('td-body').addEventListener('focusout', () => setTimeout(() => {
      if (stale && $('td-body').querySelector('.site-page') && $('tools-dialog').open) tick();
    }, 0));
    $('tools-dialog').addEventListener('close', () => {
      finishKeys();
      drag = null;
      stale = false;
    });

    /** รายการของที่ยังไม่ได้วาง  onPick(dev) */
    function tray(list, empty, onPick) {
      if (!list.length) return el('p', { className: 'muted', textContent: empty });
      return el('div', { className: 'site-tray' }, list.map((dev) => {
        const button = smallButton('', () => onPick(dev));
        button.draggable = !isReadOnly();
        button.dataset.key = 'tray-' + dev.id;
        button.dataset.device = dev.id;
        button.title = NL.kindLabel(dev);
        button.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/plain', 'netlab-site:' + dev.id);
          e.dataTransfer.effectAllowed = 'move';
        });
        button.append(icon(dev), el('span', { textContent: dev.name }));
        return button;
      }));
    }

    const icon = (dev) => {
      const node = svg('svg', { viewBox: '-27 -27 54 54', 'aria-hidden': 'true', class: 'site-icon' });
      svg('use', { href: '#ico-' + (dev.model || dev.type) }, node);
      return node;
    };

    const dropped = (e) => {
      const data = e.dataTransfer.getData('text/plain');
      return data.startsWith('netlab-site:') ? get(data.slice(12)) : null;
    };

    /* ------------------------------------------------------------------ */
    /* แปลนชั้น                                                             */
    /* ------------------------------------------------------------------ */
    let plan = null;     // svg ของแปลน
    let panel = null;    // ช่องรายละเอียดด้านขวา

    /** ตำแหน่งที่ต้องแสดงตอนนี้ รวมสิ่งที่กำลังลาก */
    function spotOf(dev) {
      const at = dev.site || dev.place;
      if (!ghost) return at;
      if (ghost.id === dev.id) return { ...at, ...(ghost.w ? { w: ghost.w, h: ghost.h } : { x: ghost.x, y: ghost.y }) };
      if (ghost.carry && ghost.carry.has(dev.id)) return { ...at, x: at.x + ghost.x - ghost.from.x, y: at.y + ghost.y - ghost.from.y };
      return at;
    }

    const onFloor = () => Site.things(net).filter((d) => d.place && !d.place.rack && d.place.floor === now.floor);

    /** มุมมองที่เห็นของทั้งชั้น */
    function fitPlan() {
      const boxes = [
        ...Site.rooms(net, now.floor).map(({ site }) => [site.x, site.y, site.x + site.w, site.y + site.h]),
        ...[...Site.racks(net, now.floor).map((d) => d.site), ...onFloor().map((d) => d.place)].map((at) => [at.x - 1, at.y - 1, at.x + 1, at.y + 1]),
      ];
      const { width, height } = plan.getBoundingClientRect();
      const ratio = width && height ? height / width : 0.55;
      const [x1, y1, x2, y2] = boxes.length ? [0, 1, 2, 3].map((i) => Math[i < 2 ? 'min' : 'max'](...boxes.map((b) => b[i]))) : [0, 0, 24, 12];
      const w = Math.max(20, (x2 - x1) * 1.12 + 2, ((y2 - y1) * 1.12 + 3) / ratio);
      now.view = { x: (x1 + x2) / 2 - w / 2, y: (y1 + y2) / 2 - (w * ratio) / 2, w };
    }

    function zoomPlan(factor) {
      const { width, height } = plan.getBoundingClientRect();
      const ratio = height / width || 0.55;
      const w = Math.min(Site.WIDTH * 1.3, Math.max(8, now.view.w * factor));
      now.view = { x: now.view.x + (now.view.w - w) / 2, y: now.view.y + ((now.view.w - w) * ratio) / 2, w };
      paint();
    }

    /** จุดบนแปลนเป็นเมตร */
    function meters(e) {
      const box = plan.getBoundingClientRect();
      const size = now.view.w / box.width;
      return { x: now.view.x + (e.clientX - box.left) * size, y: now.view.y + (e.clientY - box.top) * size };
    }

    function paint() {
      const box = plan.getBoundingClientRect();
      const px = now.view.w / (box.width || 800); // เมตรต่อหนึ่งพิกเซล ใช้ให้ไอคอนและตัวหนังสือขนาดคงที่
      const { view } = now;
      plan.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${(view.w * (box.height || 440)) / (box.width || 800)}`);
      const focused = plan.contains(document.activeElement) ? document.activeElement.dataset.site : '';
      plan.replaceChildren();
      const step = view.w > 60 ? 10 : view.w > 30 ? 5 : 1;
      const lines = [];
      for (let x = 0; x <= Site.WIDTH; x += step) lines.push(`M${x} 0V${Site.DEPTH}`);
      for (let y = 0; y <= Site.DEPTH; y += step) lines.push(`M0 ${y}H${Site.WIDTH}`);
      svg('path', { d: lines.join(''), class: 'site-grid' }, plan);
      svg('rect', { x: 0, y: 0, width: Site.WIDTH, height: Site.DEPTH, class: 'site-edge' }, plan);

      const item = (dev, cls, label) => {
        const g = svg('g', { class: `site-item ${cls}${now.picked === dev.id ? ' on' : ''}`, 'data-site': dev.id, tabindex: 0, role: 'button', 'aria-label': label, 'aria-pressed': String(now.picked === dev.id) }, plan);
        return g;
      };
      const words = (g, x, y, text, cls) => {
        const node = svg('text', { x, y, 'font-size': 13 * px, 'stroke-width': 3 * px, class: cls }, g);
        node.textContent = text;
      };
      const sorted = Site.rooms(net, now.floor).sort((a, b) => b.site.w * b.site.h - a.site.w * a.site.h); // ห้องเล็กอยู่บนจึงกดได้
      for (const dev of sorted) {
        const at = spotOf(dev);
        const g = item(dev, 'site-room', `ห้อง ${dev.name}`);
        svg('rect', { x: at.x, y: at.y, width: at.w, height: at.h, rx: 0.15 }, g);
        const room = Math.floor(at.w / px / 7.5) - 1; // จำนวนตัวอักษรที่พอดีกับความกว้างของห้องบนจอ
        const full = `${dev.name} ${at.w}×${at.h} ม.`;
        words(g, at.x + 7 * px, at.y + 18 * px, full.length <= room ? full : dev.name.length <= room ? dev.name : `${dev.name.slice(0, Math.max(1, room - 1))}…`, 'site-name start');
        if (now.picked === dev.id && !isReadOnly()) svg('rect', { x: at.x + at.w - 8 * px, y: at.y + at.h - 8 * px, width: 16 * px, height: 16 * px, rx: 3 * px, class: 'site-corner', 'data-corner': dev.id }, g);
      }

      // สายในชั้นเดียวกัน เดินเป็นมุมฉากเหมือนที่ใช้คิดความยาว
      const point = (id) => {
        const dev = get(id);
        const at = Site.placeOf(net, dev);
        if (!at || at.floor !== now.floor) return null;
        return spotOf(at.rack || dev);
      };
      for (const { link, need, off } of Site.cables(net)) {
        const [a, b] = [point(link.a.dev), point(link.b.dev)];
        if (!need || !a || !b || (a.x === b.x && a.y === b.y)) continue;
        const own = [link.a.dev, link.b.dev].some((id) => id === now.picked || (get(id).place && get(id).place.rack === now.picked));
        svg('path', { d: `M${a.x} ${a.y}H${b.x}V${b.y}`, class: `site-cable${off ? ' off' : ''}${own ? ' on' : ''}${link.cable === 'fiber' ? ' fiber' : ''}` }, plan);
      }

      for (const dev of Site.racks(net, now.floor)) {
        const at = spotOf(dev);
        const count = Site.inRack(net, dev).length;
        const g = item(dev, 'site-rack', `${dev.name} มีอุปกรณ์ ${count} ชิ้น`);
        svg('rect', { x: at.x - 12 * px, y: at.y - 17 * px, width: 24 * px, height: 34 * px, rx: 3 * px }, g);
        svg('path', { d: [-9, -3, 3, 9].map((y) => `M${at.x - 7 * px} ${at.y + y * px}h${14 * px}`).join('') }, g);
        words(g, at.x, at.y + 33 * px, `${dev.name} (${count})`, 'site-name');
      }
      for (const dev of onFloor()) {
        const at = spotOf(dev);
        const g = item(dev, 'site-thing', `${dev.name} ${NL.kindLabel(dev)}`);
        const inner = svg('g', { transform: `translate(${at.x} ${at.y}) scale(${0.62 * px})` }, g);
        svg('circle', { r: 28, class: 'site-hit' }, inner);
        svg('use', { href: '#ico-' + (dev.model || dev.type) }, inner);
        words(g, at.x, at.y + 31 * px, dev.name, 'site-name');
      }
      if (focused) {
        const node = plan.querySelector(`[data-site="${CSS.escape(focused)}"]`);
        if (node) node.focus({ preventScroll: true });
      }
    }

    /** ที่ว่างใกล้กลางห้องที่เลือก หรือกลางจอ */
    function freeSpot() {
      const chosen = get(now.picked);
      const room = chosen && chosen.site && chosen.site.kind === 'room' && chosen.site.floor === now.floor ? chosen.site : null;
      const box = plan.getBoundingClientRect();
      const clamp = (value, max) => Math.min(max - 1, Math.max(1, value));
      const x = clamp(room ? room.x + room.w / 2 : now.view.x + now.view.w / 2, Site.WIDTH);
      const y = clamp(room ? room.y + room.h / 2 : now.view.y + (now.view.w * (box.height / box.width || 0.55)) / 2, Site.DEPTH);
      const taken = [...Site.racks(net, now.floor).map((d) => d.site), ...onFloor().map((d) => d.place)];
      for (let i = 0; i < 80; i++) {
        const at = { x: x + Math.cos(i * 1.3) * i * 0.35, y: y + Math.sin(i * 1.3) * i * 0.35 };
        const fits = at.x >= 0 && at.y >= 0 && at.x <= Site.WIDTH && at.y <= Site.DEPTH;
        if (fits && !taken.some((o) => Math.abs(o.x - at.x) < 2 && Math.abs(o.y - at.y) < 2)) return at;
      }
      return { x, y };
    }

    function goFloor(floor) {
      finishKeys();
      now.floor = floor;
      now.picked = '';
      now.view = null;
      draw();
    }

    function renderPlan(page) {
      const floors = [...new Set([...Site.floorsOf(net), now.floor, now.extra].filter(Boolean))].sort((a, b) => a - b);
      const bar = el('div', { className: 'site-bar' });
      const levels = el('div', { className: 'site-levels', role: 'group' }, floors.map((floor) => {
        const button = smallButton(`ชั้น ${floor}`, () => goFloor(floor));
        button.setAttribute('aria-pressed', String(floor === now.floor));
        button.dataset.key = 'floor-' + floor;
        return button;
      }));
      levels.setAttribute('aria-label', 'ชั้น');
      const next = [...Array(Site.FLOORS).keys()].map((i) => i + 1).find((x) => !floors.includes(x));
      if (next) {
        const more = smallButton('+ ชั้น', () => {
          now.extra = next;
          goFloor(next);
        });
        more.dataset.key = 'floor-add';
        levels.append(more);
      }
      const room = smallButton('เพิ่มห้อง', () => act(() => {
        const right = Math.max(0, ...Site.rooms(net, now.floor).map((d) => d.site.x + d.site.w));
        now.picked = Site.addRoom(net, now.floor, right ? right + 1 : 2, 2, 8, 6).id;
        now.view = null;
      }));
      room.id = 'site-add-room';
      const rack = smallButton('เพิ่มตู้', () => act(() => {
        const at = freeSpot();
        now.picked = Site.addRack(net, now.floor, at.x, at.y).id;
      }));
      rack.id = 'site-add-rack';
      const zoom = el('div', { className: 'site-zoom' }, [['−', 1.25, 'ซูมออก'], ['+', 0.8, 'ซูมเข้า']].map(([text, factor, label]) => {
        const button = smallButton(text, () => zoomPlan(factor));
        button.setAttribute('aria-label', label);
        button.dataset.key = label;
        return button;
      }));
      const whole = smallButton('พอดีจอ', () => {
        fitPlan();
        paint();
      });
      whole.dataset.key = 'fit';
      zoom.append(whole);
      bar.append(levels, room, rack, zoom);

      plan = svg('svg', { id: 'site-plan', class: 'site-map', role: 'group', 'aria-label': `แปลนชั้น ${now.floor} หน่วยเป็นเมตร` });
      panel = el('div', { className: 'site-panel' });
      page.append(bar, el('div', { className: 'site-split' }, [plan, panel]), note(`ขนาดชั้นละ ${Site.WIDTH}×${Site.DEPTH} เมตร ลากเพื่อย้าย หรือเลือกแล้วกดลูกศร ห้องพาของข้างในไปด้วย ที่ตั้งในหน้านี้ใช้คิดความยาวสาย ไม่เปลี่ยนตำแหน่งบนผังและระยะ Wi-Fi`));
      wirePlan();
      if (!now.view) fitPlan();
      paint();
      renderPanel();
    }

    function pick(id) {
      if (now.picked === id) return;
      now.picked = id;
      paint();
      renderPanel();
    }

    /** รายละเอียดของที่เลือก และของที่ยังไม่ได้วาง */
    function renderPanel() {
      const dev = get(now.picked);
      const parts = [];
      const size = (value, label) => {
        const input = el('input', { type: 'number', step: 0.5, value, autocomplete: 'off' });
        input.setAttribute('aria-label', label);
        return input;
      };
      if (dev && dev.site && dev.site.kind === 'room') {
        const [form, error] = gridForm([['name', 'ชื่อห้อง', '', el('input', { value: dev.name, maxLength: Site.NAME_LIMIT, autocomplete: 'off' })], ['w', 'กว้าง (เมตร)', '', size(dev.site.w, 'กว้าง')], ['h', 'ลึก (เมตร)', '', size(dev.site.h, 'ลึก')]], 'บันทึก', (v) => {
          if (!allowed()) return '';
          const why = Site.edit(net, dev, { name: v.name, site: { w: Number(v.w), h: Number(v.h) } });
          if (!why) draw();
          return why;
        });
        form.id = 'site-room-form';
        parts.push(title('ห้องที่เลือก'), form, error, el('div', { className: 'row-actions' }, [smallButton('ลบห้อง', () => act(() => {
          Site.remove(net, dev);
          now.picked = '';
        }), true)]));
      } else if (dev && dev.site) {
        const [form, error] = gridForm([['name', 'ชื่อตู้', '', el('input', { value: dev.name, maxLength: Site.NAME_LIMIT, autocomplete: 'off' })], ['size', 'ความสูง', '', dropdown(Site.RACK_SIZES.map((x) => [String(x), `${x}U`]), String(dev.site.size), 'ความสูงของตู้')]], 'บันทึก', (v) => {
          if (!allowed()) return '';
          const why = Site.edit(net, dev, { name: v.name, site: { size: Number(v.size) } });
          if (!why) draw();
          return why;
        });
        form.id = 'site-rack-form';
        parts.push(title('ตู้ที่เลือก'), form, error, el('div', { className: 'row-actions' }, [smallButton('เปิดหน้าตู้', () => {
          Object.assign(now, { tab: 'rack', rack: dev.id });
          draw();
        }), smallButton('ลบตู้', () => act(() => {
          Site.remove(net, dev);
          now.picked = '';
        }), true)]));
      } else if (dev && dev.place) {
        const own = Site.cables(net).filter((x) => x.need && [x.link.a.dev, x.link.b.dev].includes(dev.id));
        parts.push(title(dev.name), el('p', { className: 'muted', textContent: Site.whereText(net, dev) }));
        if (own.length) parts.push(el('ul', { className: 'site-list' }, own.map((x) => el('li', { textContent: `ไป ${get(x.link.a.dev === dev.id ? x.link.b.dev : x.link.a.dev).name}: ${x.need.length} เมตร` }))));
        const actions = [smallButton('ตั้งค่า', () => openDevice(dev.id))];
        const boxes = Site.canRack(dev) ? Site.racks(net) : [];
        if (boxes.length) {
          const choose = dropdown([['', 'ย้ายเข้าตู้'], ...boxes.map((d) => [d.id, `${d.name} (ชั้น ${d.site.floor})`])], '', 'ย้ายเข้าตู้');
          choose.id = 'site-into';
          choose.addEventListener('change', () => choose.value && act(() => Site.putInRack(net, dev, get(choose.value))));
          actions.push(choose);
        }
        actions.push(smallButton('เอาออก', () => act(() => {
          Site.remove(net, dev);
          now.picked = '';
        }), true));
        parts.push(el('div', { className: 'row-actions' }, actions));
      }
      const waiting = Site.things(net).filter((d) => !Site.placeOf(net, d));
      parts.push(title(`ยังไม่ได้วาง ${waiting.length} ชิ้น`));
      if (waiting.length) {
        const auto = smallButton('จัดวางให้ทั้งหมด', () => act(() => {
          const count = Site.autoPlace(net, now.floor);
          now.view = null;
          toast(`วาง ${count} ชิ้นที่ชั้น ${now.floor} แล้ว ย้ายต่อได้ตามจริง`, 'ok');
        }));
        auto.id = 'site-auto';
        auto.classList.add('primary');
        parts.push(auto);
      }
      parts.push(tray(waiting, Site.things(net).length ? 'วางครบทุกชิ้นแล้ว' : 'ยังไม่มีอุปกรณ์ในแล็บนี้', (d) => act(() => {
        const at = freeSpot();
        const room = get(now.picked);
        Site.putOnFloor(net, d, now.floor, at.x, at.y);
        if (!room || !room.site || room.site.kind !== 'room') now.picked = d.id; // เลือกห้องอยู่ ให้วางชิ้นต่อไปในห้องเดิมได้
      })));
      panel.replaceChildren(...parts);
    }

    /* ---------- ลากและคีย์บอร์ดบนแปลน ---------- */
    const round = (value) => Math.round(value * 2) / 2;

    function startGhost(dev) {
      const at = dev.site || dev.place;
      ghost = { id: dev.id, x: at.x, y: at.y, from: { x: at.x, y: at.y }, carry: new Set(dev.site && dev.site.kind === 'room' ? Site.contents(net, dev).map((d) => d.id) : []) };
    }

    function commitGhost() {
      const done = ghost;
      ghost = null;
      const dev = done && get(done.id);
      if (!dev || !(dev.site || dev.place)) return;
      if (done.w) {
        const why = Site.edit(net, dev, { site: { w: done.w, h: done.h } });
        if (why) toast(why, 'error');
      } else Site.move(net, dev, done.x, done.y);
    }

    /** กดลูกศรรัว ๆ นับเป็นการย้ายครั้งเดียว */
    function finishKeys() {
      clearTimeout(ghostTimer);
      ghostTimer = null;
      if (ghost && !drag) commitGhost();
    }

    function wirePlan() {
      plan.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || drag) return;
        finishKeys();
        plan.setPointerCapture(e.pointerId);
        const from = meters(e);
        const corner = e.target.closest('[data-corner]');
        const node = e.target.closest('[data-site]');
        const dev = node && get(node.dataset.site);
        if (corner && dev) drag = { kind: 'size', dev, from };
        else if (dev) {
          pick(dev.id);
          drag = { kind: 'move', dev, from };
        } else drag = { kind: 'pan', view: { ...now.view }, x: e.clientX, y: e.clientY };
        Object.assign(drag, { id: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false });
      });
      plan.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < (e.pointerType === 'touch' ? 9 : 4)) return;
        if (!drag.moved && drag.kind !== 'pan' && isReadOnly()) return;
        drag.moved = true;
        if (drag.kind === 'pan') {
          const size = now.view.w / plan.getBoundingClientRect().width;
          now.view = { ...drag.view, x: drag.view.x - (e.clientX - drag.x) * size, y: drag.view.y - (e.clientY - drag.y) * size };
          paint();
          return;
        }
        if (!get(drag.dev.id)) return;
        const p = meters(e);
        if (!ghost) startGhost(drag.dev);
        if (drag.kind === 'size') {
          const { site } = drag.dev;
          Object.assign(ghost, { w: Math.min(Site.WIDTH - site.x, Math.max(2, round(p.x - site.x))), h: Math.min(Site.DEPTH - site.y, Math.max(2, round(p.y - site.y))) });
        } else Object.assign(ghost, { x: round(ghost.from.x + p.x - drag.from.x), y: round(ghost.from.y + p.y - drag.from.y) });
        paint();
      });
      const stop = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const last = drag;
        drag = null;
        if (last.moved && last.kind !== 'pan') {
          commitGhost();
          draw();
        } else if (last.kind === 'pan' && !last.moved) pick('');
        else if (stale) draw();
      };
      plan.addEventListener('pointerup', stop);
      plan.addEventListener('pointercancel', stop);
      plan.addEventListener('dblclick', (e) => {
        const node = e.target.closest('[data-site]');
        const dev = node && get(node.dataset.site);
        if (!dev) return;
        if (dev.site && dev.site.kind === 'rack') {
          Object.assign(now, { tab: 'rack', rack: dev.id });
          draw();
        } else if (dev.place) openDevice(dev.id);
      });
      plan.addEventListener('wheel', (e) => {
        e.preventDefault();
        zoomPlan(Math.exp(e.deltaY * 0.0012));
      }, { passive: false });
      plan.addEventListener('dragover', (e) => e.preventDefault());
      plan.addEventListener('drop', (e) => {
        e.preventDefault();
        const dev = dropped(e);
        const at = meters(e);
        if (dev) act(() => {
          Site.putOnFloor(net, dev, now.floor, at.x, at.y);
          now.picked = dev.id;
        });
      });
      plan.addEventListener('keydown', (e) => {
        const node = e.target.closest('[data-site]');
        const dev = node && get(node.dataset.site);
        if (!dev) return;
        const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (arrow) {
          e.preventDefault();
          if (!allowed()) return;
          pick(dev.id);
          if (ghost && ghost.id !== dev.id) finishKeys();
          if (!ghost) startGhost(dev);
          const step = e.shiftKey ? 5 : 0.5;
          Object.assign(ghost, { x: ghost.x + arrow[0] * step, y: ghost.y + arrow[1] * step });
          paint();
          clearTimeout(ghostTimer);
          ghostTimer = setTimeout(() => {
            finishKeys();
            draw();
            const again = plan.querySelector(`[data-site="${CSS.escape(dev.id)}"]`);
            if (again) again.focus({ preventScroll: true });
          }, 450);
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick(dev.id);
        } else if (e.key === 'Delete') act(() => {
          Site.remove(net, dev);
          now.picked = '';
        });
      });
    }
    window.addEventListener('resize', () => {
      if ($('tools-dialog').open && plan && plan.isConnected) {
        now.view = null;
        fitPlan();
        paint();
      }
    });

    /* ------------------------------------------------------------------ */
    /* หน้าตู้                                                              */
    /* ------------------------------------------------------------------ */
    /** ไฟของแต่ละพอร์ต: เขียว = ใช้ได้, เหลือง = เสียบแล้วแต่ใช้ไม่ได้, ว่าง = ไม่ได้เสียบ */
    function portLights(dev) {
      const lights = dev.ports.filter((p) => !p.wireless).map((port) => {
        const link = port.link && net.links.get(port.link);
        const good = link && link.state && !link.state.fault && link.loss !== 100 && !net.endsOf(link).some((x) => net.isClosed(x.port));
        return el('i', { className: link ? (good ? 'up' : 'down') : '', title: `${port.name}${link ? '' : ' ว่าง'}` });
      });
      return el('span', { className: 'rack-ports' }, lights);
    }

    function renderRack(page) {
      const racks = Site.racks(net);
      if (!racks.length) {
        page.append(el('p', { textContent: 'ยังไม่มีตู้ เพิ่มตู้ในแปลนชั้นก่อน หรือให้ NetLab จัดวางให้' }), el('div', { className: 'row-actions' }, [
          smallButton('เพิ่มตู้ที่ชั้น 1', () => act(() => {
            now.rack = Site.addRack(net, 1, 4, 4).id;
          })),
        ]));
        return;
      }
      const rack = Site.rackOf(net, now.rack) || racks[0];
      now.rack = rack.id;
      const choose = dropdown(racks.map((d) => [d.id, `${d.name} (ชั้น ${d.site.floor}, ${d.site.size}U)`]), rack.id, 'ตู้');
      choose.id = 'rack-pick';
      choose.dataset.key = 'rack-pick';
      choose.addEventListener('change', () => {
        now.rack = choose.value;
        choose.blur();
        draw();
      });
      const items = Site.inRack(net, rack);
      const used = items.reduce((sum, d) => sum + Site.heightOf(d), 0);
      page.append(el('div', { className: 'site-bar' }, [el('label', { htmlFor: 'rack-pick', textContent: 'ตู้' }), choose, el('span', { className: 'muted', textContent: `ใช้ ${used} จาก ${rack.site.size}U` })]));

      const chosen = get(now.picked) && !get(now.picked).site ? get(now.picked) : null;
      const put = (dev, u) => act(() => {
        // กดช่องล่างหรือช่องบนของที่ว่างก็ได้
        const why = Site.slotProblem(net, rack, dev, u) && Site.heightOf(dev) > 1 && !Site.slotProblem(net, rack, dev, u - 1) ? Site.putInRack(net, dev, rack, u - 1) : Site.putInRack(net, dev, rack, u);
        if (!why) now.picked = dev.id;
        return why;
      });
      const front = el('div', { className: 'rack-front', id: 'rack-front' });
      front.dataset.rack = rack.id;
      front.style.setProperty('--units', rack.site.size);
      const row = (u, height) => `${rack.site.size - u - height + 2} / span ${height}`;
      const taken = new Set(items.flatMap((d) => [...Array(Site.heightOf(d)).keys()].map((i) => d.place.u + i)));
      for (let u = rack.site.size; u >= 1; u--) {
        const mark = el('span', { className: 'rack-u', textContent: u });
        mark.style.gridRow = row(u, 1);
        front.append(mark);
        const dev = items.find((d) => d.place.u + Site.heightOf(d) - 1 === u);
        if (dev) {
          const unit = smallButton('', () => {
            now.picked = now.picked === dev.id ? '' : dev.id;
            draw();
          });
          unit.className = `rack-unit tone-${dev.model ? NL.MODELS[dev.model].tone : dev.type}`;
          unit.style.gridRow = row(dev.place.u, Site.heightOf(dev));
          unit.setAttribute('aria-pressed', String(now.picked === dev.id));
          unit.dataset.key = 'unit-' + dev.id;
          unit.dataset.device = dev.id;
          unit.draggable = !isReadOnly();
          unit.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'netlab-site:' + dev.id));
          unit.addEventListener('dblclick', () => openDevice(dev.id));
          unit.append(el('strong', { textContent: dev.name }), el('small', { textContent: NL.kindLabel(dev) }), portLights(dev));
          front.append(unit);
        } else if (!taken.has(u)) {
          const slot = smallButton('', () => (chosen ? put(chosen, u) : toast('เลือกอุปกรณ์ก่อน แล้วกดช่องที่ต้องการวาง')));
          slot.className = 'rack-slot';
          slot.style.gridRow = row(u, 1);
          slot.dataset.key = 'slot-' + u;
          slot.dataset.u = u;
          slot.setAttribute('aria-label', `ช่อง U${u} ว่าง`);
          slot.addEventListener('dragover', (e) => {
            e.preventDefault();
            slot.classList.add('over');
          });
          slot.addEventListener('dragleave', () => slot.classList.remove('over'));
          slot.addEventListener('drop', (e) => {
            e.preventDefault();
            const dev2 = dropped(e);
            if (dev2) put(dev2, u);
          });
          front.append(slot);
        }
      }

      const side = el('div', { className: 'site-panel' });
      if (chosen && chosen.place && chosen.place.rack === rack.id) {
        const shift = (step) => act(() => {
          for (let u = chosen.place.u + step; u >= 1 && u <= rack.site.size; u += step) if (!Site.slotProblem(net, rack, chosen, u)) return Site.putInRack(net, chosen, rack, u);
          return 'ไม่มีช่องว่างทางนั้นแล้ว';
        });
        const [up, down] = [smallButton('เลื่อนขึ้น', () => shift(1)), smallButton('เลื่อนลง', () => shift(-1))];
        up.dataset.key = 'unit-up';
        down.dataset.key = 'unit-down';
        side.append(title(`${chosen.name} อยู่ที่ U${chosen.place.u}`), el('div', { className: 'row-actions' }, [up, down, smallButton('ตั้งค่า', () => openDevice(chosen.id)), smallButton('ถอดออก', () => act(() => {
          Site.remove(net, chosen);
          now.picked = '';
        }), true)]));
      }
      const outside = Site.things(net).filter((d) => Site.canRack(d) && !(Site.placeOf(net, d) || {}).rack);
      side.append(title('ยังไม่ได้เข้าตู้'), tray(outside, 'ของที่ใส่ตู้ได้อยู่ในตู้ครบแล้ว', (d) => act(() => {
        const why = Site.putInRack(net, d, rack);
        if (!why) now.picked = d.id;
        return why;
      })));
      page.append(el('div', { className: 'site-split rack-split' }, [front, side]), note('กดชื่อเพื่อใส่ช่องว่างบนสุด หรือลากไปที่ช่อง ย้ายได้โดยเลือกอุปกรณ์แล้วกดช่องว่าง Server ใช้ 2U ของอื่นใช้ 1U คอมพิวเตอร์ โทรศัพท์ และ Access Point ให้วางบนแปลน'));
    }

    /* ------------------------------------------------------------------ */
    /* ความยาวสาย                                                          */
    /* ------------------------------------------------------------------ */
    function renderCables(page) {
      const list = Site.cables(net);
      if (!list.length) {
        page.append(el('p', { textContent: 'ยังไม่มีสายในแล็บนี้' }));
        return;
      }
      const off = list.filter((x) => x.off);
      const blind = list.filter((x) => !x.need).length;
      const long = list.filter((x) => x.need && Site.wantsFiber(net, x.link, x.need.length));
      const sum = Site.totals(net);
      const use = (ids) => act(() => {
        const count = Site.applyLengths(net, ids, now.fiber);
        toast(count ? `ใช้ความยาวจากแปลนกับสาย ${count} เส้นแล้ว` : 'สายทุกเส้นตรงกับแปลนอยู่แล้ว', 'ok');
      });
      const every = smallButton(`ใช้ความยาวจากแปลน (${new Set([...off, ...(now.fiber ? long : [])]).size} เส้น)`, () => use());
      every.id = 'site-apply';
      every.className = 'primary';
      every.disabled = !off.length && !(now.fiber && long.length);
      const fiber = el('input', { type: 'checkbox', id: 'site-fiber', checked: now.fiber });
      fiber.dataset.key = 'site-fiber';
      fiber.addEventListener('change', () => {
        now.fiber = fiber.checked;
        draw();
      });
      const headers = ['สาย', 'ชนิด', 'ตามแปลน', 'ตั้งไว้', 'ผลตอนนี้'];
      const nameOf = (end) => `${get(end.dev).name} ${get(end.dev).ports[end.port].name}`;
      const kindOf = (link) => L2.CABLE_TEXT[link.cable || 'auto'];
      const stateOf = (link) => link.state.fault || link.state.why || (link.loss ? `ทิ้งข้อมูล ${link.loss}%` : 'ใช้ได้');
      const csv = smallButton('ส่งออก CSV', () => saveTextFile('netlab-cables.csv', NL.Tools.toCsv(['ต้นทาง', 'ที่ตั้งต้นทาง', 'ปลายทาง', 'ที่ตั้งปลายทาง', 'ชนิด', 'ตามแปลน (เมตร)', 'ตั้งไว้ (เมตร)', 'ผล'], list.map((x) => [
        nameOf(x.link.a), Site.whereText(net, get(x.link.a.dev)), nameOf(x.link.b), Site.whereText(net, get(x.link.b.dev)), kindOf(x.link), x.need ? x.need.length : '', x.now, stateOf(x.link),
      ]))));
      page.append(
        el('div', { className: 'site-bar' }, [every, el('label', { className: 'check-row' }, [fiber, 'เปลี่ยนเส้นที่เกิน 100 เมตรเป็นไฟเบอร์ด้วย']), csv]),
        el('p', { id: 'site-sum', textContent: `ต้องใช้สายทองแดงรวม ${sum.copper} เมตร และไฟเบอร์รวม ${sum.fiber} เมตร${blind ? ` (${blind} เส้นยังวางไม่ครบสองฝั่ง จึงนับตามที่ตั้งไว้)` : ''}` }),
        wideTable([...headers, ''], list.map((x) => {
          const link = smallButton(`${nameOf(x.link.a)} ถึง ${nameOf(x.link.b)}`, () => openLink(x.link.id));
          const plan2 = el('span', {}, x.need ? [`${x.need.length} เมตร`, el('small', { className: 'site-how', textContent: x.need.how })] : [el('span', { className: 'muted', textContent: 'ยังวางไม่ครบ' })]);
          const tooLong = x.need && x.link.cable !== 'fiber' && x.need.length > Site.COPPER_MAX;
          const state = stateOf(x.link);
          return [link, kindOf(x.link), plan2, `${x.now} เมตร`,
            el('span', { className: state !== 'ใช้ได้' || (x.off && tooLong) ? 'tag warn' : 'tag', textContent: x.off && tooLong ? 'ตามแปลนยาวเกิน 100 เมตร สายทองแดงใช้ไม่ได้' : state }),
            x.off || (now.fiber && long.includes(x)) ? smallButton('ใช้', () => use([x.link.id])) : x.need ? el('span', { className: 'muted', textContent: 'ตรงแล้ว' }) : ''];
        })),
        note(`วิธีคิด: เดินสายตามแนวผนังเป็นมุมฉาก บวกขึ้นลงรางฝั่งละ ${Site.DROP} เมตร และชั้นละ ${Site.FLOOR_HEIGHT} เมตรเมื่อข้ามชั้น สายในตู้เดียวกันใช้ 1 ถึง 3 เมตร ย้ายของแล้วต้องกดใช้ความยาวใหม่อีกครั้ง`),
      );
    }

    return { open, tick };
  };
})();
