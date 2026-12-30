/*
 * NetLab - อาคารและตู้: ที่ตั้งจริงของอุปกรณ์ และความยาวสายที่คิดจากที่ตั้ง
 * ไม่ยุ่งกับ DOM  โหลดต่อจาก routing.js ทั้งหน้าผู้เรียนและหน้าผู้สอน  หน้าต่างอยู่ใน siteui.js
 *
 * ห้องและตู้เก็บเป็นอุปกรณ์ชนิด note ที่มี dev.site จึงย้อนกลับได้และตรงกันในห้องร่วมเหมือนของอื่น แต่ไม่แสดงบนผัง
 *   ห้อง  site = {kind: 'room', floor, x, y, w, h}   x, y = มุมซ้ายบน
 *   ตู้   site = {kind: 'rack', floor, x, y, size}   x, y = กลางตู้, size = จำนวน U
 * อุปกรณ์มี dev.place = {floor, x, y} หรือ {rack: id ของตู้, u: ช่องล่างสุดที่ใช้}  ไม่มี = ยังไม่ได้วาง
 * หน่วยเป็นเมตร วัดจากมุมซ้ายบนของชั้น
 */
'use strict';

(function () {
  const NL = window.NL;
  const { L2 } = NL;

  const WIDTH = 120;            // ขนาดพื้นที่ของหนึ่งชั้น
  const DEPTH = 60;
  const FLOORS = 9;
  const FLOOR_HEIGHT = 4;       // ระยะระหว่างชั้น
  const DROP = 3;               // สายขึ้นหรือลงรางบนฝ้า ต่อหนึ่งฝั่ง
  const RACK_SIZES = [9, 12, 24, 42];
  const U_METERS = 0.045;
  const ROOM_MIN = 2;
  const NAME_LIMIT = 30;
  const COPPER_MAX = 100;       // ตรงกับ switching.js
  // ของที่ใส่ตู้ไม่ได้ แม้ชนิดหลักจะใส่ได้
  const LOOSE = ['isp', 'wifirouter', 'printer', 'camera', 'converter'];
  const TALL = { server: 2 };   // ชนิดที่สูงเกิน 1U
  const SLIM = ['wlc'];         // Server ที่สูง 1U

  const half = (value) => Math.round(value * 2) / 2;
  const inside = (value, min, max) => Math.min(max, Math.max(min, value));
  const number = (value) => typeof value === 'number' && Number.isFinite(value);
  const validFloor = (value) => Number.isInteger(value) && value >= 1 && value <= FLOORS;
  const cleanName = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT) : '');

  /* ---------- ค่าที่บันทึก ---------- */
  function cleanSite(src) {
    if (!src || typeof src !== 'object' || !validFloor(src.floor) || !number(src.x) || !number(src.y)) return null;
    if (src.kind === 'rack') {
      if (!RACK_SIZES.includes(src.size)) return null;
      return { kind: 'rack', floor: src.floor, x: inside(half(src.x), 0.5, WIDTH - 0.5), y: inside(half(src.y), 0.5, DEPTH - 0.5), size: src.size };
    }
    if (src.kind !== 'room' || !number(src.w) || !number(src.h)) return null;
    const [w, h] = [inside(half(src.w), ROOM_MIN, WIDTH), inside(half(src.h), ROOM_MIN, DEPTH)];
    return { kind: 'room', floor: src.floor, x: inside(half(src.x), 0, WIDTH - w), y: inside(half(src.y), 0, DEPTH - h), w, h };
  }

  function cleanPlace(src) {
    if (!src || typeof src !== 'object') return null;
    if (typeof src.rack === 'string' && src.rack) return Number.isInteger(src.u) && src.u >= 1 && src.u <= 42 ? { rack: src.rack.slice(0, 100), u: src.u } : null;
    if (!validFloor(src.floor) || !number(src.x) || !number(src.y)) return null;
    return { floor: src.floor, x: inside(half(src.x), 0, WIDTH), y: inside(half(src.y), 0, DEPTH) };
  }

  function applySettings(dev, src) {
    dev.site = dev.type === 'note' ? cleanSite(src.site) : null;
    dev.place = dev.type === 'note' ? null : cleanPlace(src.place);
  }

  /** มีเฉพาะเมื่อใช้ แล็บที่ไม่ได้จัดอาคารจึงได้ไฟล์เหมือนเดิม */
  const exportSettings = (dev) => ({ ...(dev.site ? { site: { ...dev.site } } : {}), ...(dev.place ? { place: { ...dev.place } } : {}) });

  /* ---------- อ่านที่ตั้ง ---------- */
  const all = (net) => [...net.devices.values()];
  const rooms = (net, floor) => all(net).filter((d) => d.site && d.site.kind === 'room' && (!floor || d.site.floor === floor));
  const racks = (net, floor) => all(net).filter((d) => d.site && d.site.kind === 'rack' && (!floor || d.site.floor === floor));
  const things = (net) => all(net).filter((d) => d.type !== 'note');
  const rackOf = (net, id) => {
    const rack = net.devices.get(id);
    return rack && rack.site && rack.site.kind === 'rack' ? rack : null;
  };

  /** ใส่ตู้ได้หรือไม่ */
  const canRack = (dev) => ['hub', 'switch', 'router', 'server'].includes(dev.type) && !LOOSE.includes(dev.model);
  const heightOf = (dev) => (SLIM.includes(dev.model) ? 1 : TALL[dev.type] || 1);

  /** ที่ตั้งบนแปลน {floor, x, y, rack?, u?} หรือ null ถ้ายังไม่ได้วาง (รวมถึงตู้ที่ถูกลบไปแล้ว) */
  function placeOf(net, dev) {
    if (!dev || !dev.place) return null;
    if (!dev.place.rack) return dev.place;
    const rack = rackOf(net, dev.place.rack);
    return rack ? { floor: rack.site.floor, x: rack.site.x, y: rack.site.y, rack, u: dev.place.u } : null;
  }

  const inRack = (net, rack) => things(net).filter((d) => d.place && d.place.rack === rack.id).sort((a, b) => b.place.u - a.place.u);

  function floorsOf(net) {
    const found = new Set([1]);
    for (const d of all(net)) {
      if (d.site) found.add(d.site.floor);
      const at = placeOf(net, d);
      if (at) found.add(at.floor);
    }
    return [...found].sort((a, b) => a - b);
  }

  const holds = (site, x, y) => x >= site.x && x <= site.x + site.w && y >= site.y && y <= site.y + site.h;

  /** ห้องเล็กที่สุดที่ครอบจุดนี้ */
  function roomAt(net, floor, x, y) {
    return rooms(net, floor).filter((d) => holds(d.site, x, y)).sort((a, b) => a.site.w * a.site.h - b.site.w * b.site.h)[0] || null;
  }

  /** ที่ตั้งเป็นข้อความ เช่น ชั้น 1 ห้อง Server ตู้ A ช่อง U12 */
  function whereText(net, dev) {
    const at = placeOf(net, dev);
    if (!at) return 'ยังไม่ได้วาง';
    const room = roomAt(net, at.floor, at.x, at.y);
    return [`ชั้น ${at.floor}`, room && room.name, at.rack && `${at.rack.name} U${at.u}`].filter(Boolean).join(' • ');
  }

  /** ใส่อุปกรณ์ที่ช่อง u ได้หรือไม่ คืนเหตุผลที่ไม่ได้ หรือ '' */
  function slotProblem(net, rack, dev, u) {
    if (!canRack(dev)) return `${dev.name} ใส่ตู้ไม่ได้ ให้วางบนแปลนแทน`;
    const top = u + heightOf(dev) - 1;
    if (!Number.isInteger(u) || u < 1 || top > rack.site.size) return `${rack.name} มีช่อง U1 ถึง U${rack.site.size}${heightOf(dev) > 1 ? ` และ ${dev.name} ใช้ ${heightOf(dev)} ช่อง` : ''}`;
    const other = inRack(net, rack).find((d) => d !== dev && u <= d.place.u + heightOf(d) - 1 && top >= d.place.u);
    return other ? `ช่องนี้มี ${other.name} อยู่แล้ว` : '';
  }

  /** ช่องว่างบนสุดที่ใส่ได้ 0 = เต็ม */
  function freeSlot(net, rack, dev) {
    for (let u = rack.site.size - heightOf(dev) + 1; u >= 1; u--) if (!slotProblem(net, rack, dev, u)) return u;
    return 0;
  }

  /* ---------- ความยาวสาย ---------- */
  /** ความยาวที่ต้องใช้ {length, how} หรือ null ถ้ายังวางไม่ครบสองฝั่ง */
  function measure(net, link) {
    if (link.wireless) return null;
    const [a, b] = [link.a, link.b].map((x) => placeOf(net, net.devices.get(x.dev)));
    if (!a || !b) return null;
    if (a.rack && a.rack === b.rack) {
      const length = Math.ceil(1 + Math.abs(a.u - b.u) * U_METERS);
      return { length, how: 'อยู่ตู้เดียวกัน' };
    }
    const across = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    const climb = Math.abs(a.floor - b.floor) * FLOOR_HEIGHT;
    return { length: Math.ceil(across + climb + DROP * 2), how: `แนวราบ ${across}${climb ? ` + ข้ามชั้น ${climb}` : ''} + ขึ้นลงราง ${DROP * 2}` };
  }

  /** สายทุกเส้นที่ไม่ใช่ Wi-Fi  need = null ถ้ายังวางไม่ครบ */
  function cables(net) {
    return [...net.links.values()].filter((l) => !l.wireless).map((link) => {
      const need = measure(net, link);
      const now = link.length || L2.LENGTH;
      return { link, need, now, off: Boolean(need) && need.length !== now };
    });
  }

  /** สายทองแดงที่ยาวเกินแต่เปลี่ยนเป็นไฟเบอร์ได้ */
  function wantsFiber(net, link, length) {
    return link.cable !== 'fiber' && length > COPPER_MAX && net.endsOf(link).every((x) => L2.isManaged(x.dev) || x.dev.model === 'converter');
  }

  /** เมตรรวมของสายแต่ละชนิด ใช้ความยาวจากแปลนถ้ารู้ */
  function totals(net) {
    const sum = { copper: 0, fiber: 0 };
    for (const x of cables(net)) sum[x.link.cable === 'fiber' ? 'fiber' : 'copper'] += x.need ? x.need.length : x.now;
    return sum;
  }

  /* ---------- แก้ที่ตั้ง ทุกคำสั่งเป็นขั้นเดียวของการย้อนกลับ ---------- */
  const done = (net, dev, count) => net.emit('change', { what: 'site', id: dev.id, count: count || 1 });

  function freeName(net, base) {
    const used = new Set(all(net).map((d) => d.name));
    let n = 1;
    while (used.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  }

  const make = (net, site, name) => net.addDeviceSilent({ type: 'note', name, x: 0, y: 0, site });

  function addRoom(net, floor, x, y, w, h, name) {
    const room = make(net, { kind: 'room', floor, x, y, w, h }, cleanName(name) || freeName(net, 'ห้อง'));
    done(net, room);
    return room;
  }

  function addRack(net, floor, x, y, size, name) {
    const rack = make(net, { kind: 'rack', floor, x, y, size: size || 24 }, cleanName(name) || freeName(net, 'ตู้'));
    done(net, rack);
    return rack;
  }

  /** ของในห้อง ใช้ตอนย้ายห้อง */
  function contents(net, room) {
    const { floor } = room.site;
    const within = (at) => at.floor === floor && holds(room.site, at.x, at.y);
    return [...racks(net).filter((d) => within(d.site)), ...things(net).filter((d) => d.place && !d.place.rack && within(d.place))];
  }

  /** ย้ายห้อง ตู้ หรืออุปกรณ์ไปที่ x, y ของชั้นเดิม ห้องพาของข้างในไปด้วย */
  function move(net, dev, x, y) {
    const at = dev.site || dev.place;
    if (!at || at.rack) return;
    const before = { x: at.x, y: at.y };
    const carried = dev.site && dev.site.kind === 'room' ? contents(net, dev) : [];
    if (dev.site) dev.site = cleanSite({ ...at, x, y });
    else dev.place = cleanPlace({ ...at, x, y });
    const now = dev.site || dev.place;
    const [dx, dy] = [now.x - before.x, now.y - before.y];
    if (!dx && !dy) return;
    for (const d of carried) {
      if (d.site) d.site = cleanSite({ ...d.site, x: d.site.x + dx, y: d.site.y + dy });
      else d.place = cleanPlace({ ...d.place, x: d.place.x + dx, y: d.place.y + dy });
    }
    done(net, dev);
  }

  /** ตั้งชื่อหรือขนาดของห้องหรือตู้ คืนข้อความเมื่อทำไม่ได้ */
  function edit(net, dev, values) {
    const name = values.name === undefined ? dev.name : cleanName(values.name);
    if (!name) return 'ใส่ชื่อก่อน';
    const { kind } = dev.site;
    if (all(net).some((d) => d !== dev && d.site && d.site.kind === kind && d.name === name)) return `มี “${name}” อยู่แล้ว`;
    const site = { ...dev.site, ...values.site };
    if (kind === 'room') {
      if (!(site.w >= ROOM_MIN && site.w <= WIDTH && site.h >= ROOM_MIN && site.h <= DEPTH)) return `ห้องกว้างได้ ${ROOM_MIN} ถึง ${WIDTH} เมตร และลึกได้ ${ROOM_MIN} ถึง ${DEPTH} เมตร`;
    } else {
      const over = inRack(net, dev).find((d) => d.place.u + heightOf(d) - 1 > site.size);
      if (over) return `${over.name} อยู่ที่ U${over.place.u} ย้ายลงมาก่อนจึงจะใช้ตู้ ${site.size}U ได้`;
    }
    const clean = cleanSite(site);
    if (!clean) return 'ขนาดหรือตำแหน่งไม่ถูกต้อง';
    dev.name = name;
    dev.site = clean;
    done(net, dev);
    return '';
  }

  /** วางอุปกรณ์บนพื้นของชั้น */
  function putOnFloor(net, dev, floor, x, y) {
    dev.place = cleanPlace({ floor, x, y });
    done(net, dev);
  }

  /** ใส่ตู้ ไม่บอกช่อง = ช่องว่างบนสุด คืนข้อความเมื่อทำไม่ได้ */
  function putInRack(net, dev, rack, u) {
    if (!canRack(dev)) return slotProblem(net, rack, dev, 1);
    const slot = u === undefined ? freeSlot(net, rack, dev) : u;
    if (!slot && u === undefined) return `${rack.name} ไม่มีที่ว่างพอ`;
    const why = slotProblem(net, rack, dev, slot);
    if (why) return why;
    dev.place = { rack: rack.id, u: slot };
    done(net, dev);
    return '';
  }

  /** เอาอุปกรณ์ออกจากแปลน หรือลบห้องหรือตู้ (อุปกรณ์ในตู้กลับไปเป็นยังไม่ได้วาง) */
  function remove(net, dev) {
    if (dev.site) {
      if (dev.site.kind === 'rack') for (const d of inRack(net, dev)) d.place = null;
      net.devices.delete(dev.id);
    } else dev.place = null;
    done(net, dev);
  }

  /** ใช้ความยาวจากแปลนกับสาย  ids ว่าง = ทุกเส้น  fiber = เปลี่ยนเส้นที่ยาวเกินเป็นไฟเบอร์ด้วย  คืนจำนวนเส้นที่เปลี่ยน */
  function applyLengths(net, ids, fiber) {
    let count = 0;
    let last = '';
    for (const { link, need, off } of cables(net)) {
      if (!need || (ids && !ids.includes(link.id))) continue;
      const change = Boolean(fiber) && wantsFiber(net, link, need.length);
      if (!off && !change) continue;
      L2.setCable(link, { cable: change ? 'fiber' : link.cable, length: need.length });
      last = link.id;
      count++;
    }
    if (count) net.emit('change', { what: 'link-update', id: last });
    return count;
  }

  /** วางของที่ยังไม่ได้วางให้ทั้งหมดบนชั้นนี้: ของใส่ตู้ได้เข้าตู้ ที่เหลือเรียงในห้องทำงาน  คืนจำนวนชิ้น */
  function autoPlace(net, floor) {
    const waiting = things(net).filter((d) => !placeOf(net, d));
    if (!waiting.length) return 0;
    const rackable = waiting.filter(canRack);
    const desks = waiting.filter((d) => !canRack(d));
    const right = () => Math.max(0, ...rooms(net, floor).map((d) => d.site.x + d.site.w));
    const spot = (w) => Math.min(WIDTH - w, right() ? right() + 1 : 2);
    let rackList = racks(net, floor);
    for (const dev of rackable) {
      let rack = rackList.find((d) => freeSlot(net, d, dev));
      if (!rack) {
        let room = rooms(net, floor).find((d) => d.name.startsWith('ห้องเครือข่าย'));
        if (!room) room = make(net, { kind: 'room', floor, x: spot(8), y: 2, w: 8, h: 6 }, all(net).some((d) => d.name === 'ห้องเครือข่าย') ? freeName(net, 'ห้องเครือข่าย') : 'ห้องเครือข่าย');
        const used = racks(net, floor).filter((d) => holds(room.site, d.site.x, d.site.y)).length;
        rack = make(net, { kind: 'rack', floor, x: room.site.x + 2 + (used * 2) % Math.max(2, room.site.w - 2), y: room.site.y + 3, size: 24 }, freeName(net, 'ตู้'));
        rackList = [...rackList, rack];
      }
      dev.place = { rack: rack.id, u: freeSlot(net, rack, dev) };
    }
    if (desks.length) {
      const columns = Math.max(2, Math.ceil(Math.sqrt(desks.length * 1.5)));
      const [w, h] = [Math.min(WIDTH - 4, columns * 4), Math.min(DEPTH - 4, Math.ceil(desks.length / columns) * 4)];
      const room = make(net, { kind: 'room', floor, x: spot(w), y: 2, w, h }, all(net).some((d) => d.name === 'ห้องทำงาน') ? freeName(net, 'ห้องทำงาน') : 'ห้องทำงาน');
      desks.forEach((dev, i) => {
        dev.place = cleanPlace({ floor, x: room.site.x + 2 + (i % columns) * 4, y: room.site.y + 2 + Math.floor(i / columns) * 4 });
      });
    }
    done(net, waiting[0], waiting.length);
    return waiting.length;
  }

  NL.Site = {
    WIDTH, DEPTH, FLOORS, FLOOR_HEIGHT, DROP, RACK_SIZES, NAME_LIMIT, COPPER_MAX,
    applySettings, exportSettings, rooms, racks, things, rackOf, canRack, heightOf, placeOf, inRack, floorsOf, roomAt, whereText, slotProblem, freeSlot,
    measure, cables, wantsFiber, totals, addRoom, addRack, contents, move, edit, putOnFloor, putInRack, remove, applyLengths, autoPlace,
  };
})();
