/*
 * NetLab Collab
 * เปรียบเทียบและรวมการเปลี่ยนแปลงของแล็บเมื่อหลายคนแก้พร้อมกัน ไม่ยุ่งกับ DOM หรือเครือข่ายจริง
 *
 * state = {devices: Map(id -> ข้อมูล), links: Map(id -> ข้อมูล)}
 * ops   = {delL: [id], delD: [id], setD: [[id, เฉพาะช่องที่เปลี่ยน]], setL: [[id, สาย]]}
 * apply() ต้องทำงานเหมือน apply_ops ใน server.py ทุกเครื่องจึงได้ผลตรงกัน
 */
'use strict';

(function () {
  const NL = (window.NL = window.NL || {});
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function stateOf(net) {
    const json = net.toJSON();
    return {
      devices: new Map(json.devices.map((d) => [d.id, d])),
      links: new Map(json.links.map(({ id, ...link }) => [id, link])),
    };
  }

  /** สถานะที่เซิร์ฟเวอร์ส่งมาเป็นรายการ [id, ข้อมูล] */
  function fromMessage(message) {
    return { devices: new Map(message.devices), links: new Map(message.links) };
  }

  function clone(state) {
    return { devices: new Map([...state.devices].map(([id, d]) => [id, { ...d }])), links: new Map(state.links) };
  }

  /** สิ่งที่ต้องทำเพื่อเปลี่ยนจาก before เป็น after */
  function diff(before, after) {
    const ops = { delL: [], delD: [], setD: [], setL: [] };
    for (const [id, link] of before.links) if (!same(after.links.get(id), link)) ops.delL.push(id);
    for (const [id, dev] of before.devices) {
      const now = after.devices.get(id);
      if (!now || now.type !== dev.type || now.model !== dev.model) ops.delD.push(id);
    }
    const gone = new Set(ops.delD);
    for (const [id, dev] of after.devices) {
      const old = gone.has(id) ? null : before.devices.get(id);
      const changed = old ? Object.keys(dev).filter((key) => !same(dev[key], old[key])) : Object.keys(dev);
      // ค่าที่เคยมีแล้วหายไป (เช่น เอาออกจากตู้) ส่งเป็น null เพราะ setD รวมเข้ากับของเดิมจึงลบเองไม่ได้
      const lostKeys = old ? Object.keys(old).filter((key) => old[key] !== null && !(key in dev)) : [];
      if (changed.length || lostKeys.length) ops.setD.push([id, Object.fromEntries([...changed.map((key) => [key, dev[key]]), ...lostKeys.map((key) => [key, null])])]);
    }
    for (const [id, link] of after.links) {
      const lost = gone.has(link.a.dev) || gone.has(link.b.dev);
      if (lost || !same(before.links.get(id), link)) ops.setL.push([id, link]);
    }
    return ops;
  }

  function isEmpty(ops) {
    return !Object.values(ops).some((x) => x.length);
  }

  /** ทำ ops กับ state โดยตรง (สายที่ชนพอร์ตเดียวกัน คนที่มาถึงก่อนได้ไป) */
  function apply(state, ops) {
    const { devices, links } = state;
    for (const id of ops.delL) links.delete(id);
    for (const id of ops.delD) {
      devices.delete(id);
      for (const [key, link] of links) if (link.a.dev === id || link.b.dev === id) links.delete(key);
    }
    for (const [id, values] of ops.setD) {
      if (devices.has(id)) devices.set(id, { ...devices.get(id), ...values });
      else if ('type' in values && 'ports' in values) devices.set(id, { ...values });
    }
    for (const [id, link] of ops.setL) {
      links.delete(id);
      const ends = [link.a, link.b];
      if (link.a.dev === link.b.dev) continue;
      if (ends.some((x) => !devices.has(x.dev) || x.port >= (devices.get(x.dev).ports || []).length)) continue;
      const clash = [...links.values()].some((other) => [other.a, other.b].some((x) => ends.some((y) => x.dev === y.dev && x.port === y.port)));
      if (!clash) links.set(id, link);
    }
    return state;
  }

  NL.Collab = { stateOf, fromMessage, clone, diff, isEmpty, apply };
})();
