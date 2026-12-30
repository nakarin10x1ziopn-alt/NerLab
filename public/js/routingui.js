/*
 * NetLab - หน้าตั้งค่าของ Routing เพิ่มเติม
 * โปรโตคอลรายพอร์ตและ DR, แลกข้ามโปรโตคอลและรวมเส้นทาง, เส้นทางตามเงื่อนไขและ IP SLA, อุโมงค์ GRE
 * app.js เรียก NL.routingUi({...ตัวช่วย}) ครั้งเดียว  กติกาและการแก้ค่าอยู่ใน routing.js
 */
(() => {
  'use strict';

  const NL = window.NL;
  const { Routing } = NL;

  NL.routingUi = ({ net, el, toast, dropdown, smallButton, wideTable, gridForm, textInput, refresh }) => {
    const intro = (text) => el('p', { className: 'muted learner-note', textContent: text });
    const note = (text) => el('p', { className: 'muted dialog-foot', textContent: text });
    const title = (text) => el('h4', { className: 'section-title', textContent: text });
    const plain = (text) => el('p', { className: 'muted', textContent: text });
    const tag = (text, warn) => el('span', { className: warn ? 'tag warn' : 'tag', textContent: text });
    const words = (text) => el('span', { textContent: text });
    const nameOf = (id) => (net.devices.has(id) ? net.devices.get(id).name : '-');
    const sideText = (ip, mask) => (mask === Routing.ANY ? 'ทั้งหมด' : `${ip}/${NL.prefixLength(mask)}`);

    /** แก้หนึ่งค่าด้วยกติกาเดียวกับคำสั่ง คืนข้อความผิดพลาด หรือ '' เมื่อสำเร็จ */
    function change(dev, key, list, remove) {
      try {
        Routing.edit(net, dev, key, list.map(String), remove);
      } catch (err) {
        return err.message;
      }
      refresh();
      return '';
    }
    /** ช่องในตารางที่บันทึกทันที ถ้าค่าผิดให้คืนค่าเดิม */
    function instant(node, before, dev, key, list) {
      node.addEventListener('change', () => {
        const wrong = change(dev, key, list(node.value.trim()));
        if (!wrong) return;
        node.value = before;
        toast(wrong, 'error');
      });
      return node;
    }
    const drop = (dev, key, list) => smallButton('ลบ', () => {
      const wrong = change(dev, key, list, true);
      if (wrong) toast(wrong, 'error');
    }, true);
    const named = (form, id, values) => {
      form.id = id;
      for (const [key, value] of Object.entries(values || {})) form.elements[key].value = value;
      return form;
    };
    const portList = (dev, all) => [...(all ? [['', all]] : []), ...net.ifaces(dev).filter((x) => x.ip).map((x) => [x.name, x.name])];

    /* ---------- โปรโตคอลรายพอร์ต, รหัสยืนยัน, DR และ Stub Area ---------- */
    function renderPorts(dev, body) {
      const spots = net.ifaces(dev).filter((x) => x.ip);
      const main = dev.routing ? Routing.NAMES[dev.routing] : 'ไม่ใช้';
      body.append(intro('แต่ละพอร์ตใช้คนละโปรโตคอลได้ เช่น OSPF ภายในองค์กรและ EIGRP ไปอีกสาขา พอร์ตที่ตั้งเป็น “ตามเครื่อง” ใช้ตัวที่เลือกไว้ในแท็บตาราง Routing'));
      if (!spots.length) {
        body.append(plain('ตั้ง IP ให้พอร์ตก่อน'));
        return;
      }
      const roles = { DR: 'DR', BDR: 'BDR', DROTHER: 'ไม่ใช่ DR' };
      body.append(wideTable(['พอร์ต', 'IP', 'โปรโตคอล', 'Priority', 'รหัสยืนยัน', 'หน้าที่ในวง'], spots.map((x) => {
        const proto = Routing.protocolOf(dev, x);
        const pick = dropdown([['auto', `ตามเครื่อง (${main})`], ...Routing.PROTOCOLS.map((key) => [key, Routing.NAMES[key]]), ['off', 'ไม่แลกเส้นทาง']], x.igp || 'auto', `โปรโตคอลของ ${x.name}`);
        pick.id = 'rp-igp-' + x.name;
        instant(pick, x.igp || 'auto', dev, 'igp', (value) => [x.name, value]);
        if (proto !== 'ospf') return [x.name, `${x.ip}/${NL.prefixLength(x.mask)}`, pick, '-', '-', '-'];
        const priority = textInput(x.ospfPriority, `Priority ของ ${x.name}`, { id: 'rp-priority-' + x.name, inputMode: 'numeric', className: 'short-input' });
        const key = textInput(x.ospfKey, `รหัสยืนยันของ ${x.name}`, { id: 'rp-key-' + x.name, placeholder: 'ไม่ใช้', maxLength: 16 });
        const seat = dev.seats.find((s) => s.key === x.key);
        const role = !seat ? '-' : `${roles[seat.role] || seat.role}${seat.role === 'DR' ? '' : ` (DR คือ ${nameOf(seat.dr)})`}`;
        return [x.name, `${x.ip}/${NL.prefixLength(x.mask)}`, pick,
          instant(priority, x.ospfPriority, dev, 'ospfpriority', (value) => [x.name, value]),
          instant(key, x.ospfKey, dev, 'ospfkey', (value) => [x.name, value || 'off']), words(role)];
      })));
      body.append(note('DR คือตัวกลางของวงที่ Router อื่นส่งข้อมูล OSPF ให้ เลือกจาก Priority สูงสุดก่อน แล้วจึงดู Router ID สูงสุด ใส่ 0 ถ้าไม่ให้เป็น DR ส่วนรหัสยืนยันต้องตรงกันทั้งสองฝั่ง และเก็บเป็นข้อความธรรมดา อย่าใช้รหัสจริง'));

      const [idForm, idError] = gridForm([['id', 'Router ID', net.routerId(dev)], ['as', 'เลข AS ของ EIGRP', '1']], 'บันทึก', (v) => {
        try {
          Routing.edit(net, dev, 'eigrpas', [v.as]);
          Routing.edit(net, dev, 'routerid', [v.id || 'off']);
        } catch (err) {
          return err.message;
        }
        refresh();
        return '';
      });
      body.append(title('หมายเลขของเครื่อง'), named(idForm, 'rp-id', { id: dev.rt.id, as: dev.rt.as }), idError,
        note('เว้น Router ID ว่างไว้จะใช้ IP สูงสุดของเครื่อง ส่วนเลข AS ของ EIGRP ต้องตรงกับเพื่อนบ้าน'));

      if (Routing.protocolsOf(net, dev).includes('ospf') || dev.rt.stubs.length) {
        body.append(title('Stub Area ของ OSPF'));
        if (dev.rt.stubs.length) body.append(wideTable(['Area', 'แบบ', ''], dev.rt.stubs.map((x) => [String(x.area), x.total ? 'Totally Stub (ไม่รับวงของ Area อื่นด้วย)' : 'Stub (ไม่รับวงจากนอก OSPF)', drop(dev, 'stub', [x.area])])));
        const [form, error] = gridForm([['area', 'Area', '1'], ['kind', 'แบบ', '', dropdown([['', 'Stub'], ['total', 'Totally Stub']], '', 'แบบของ Stub')]], 'เพิ่ม', (v) => change(dev, 'stub', [v.area, ...(v.kind ? [v.kind] : [])]));
        body.append(named(form, 'rp-stub'), error, note('Router ใน Stub Area ได้ Default Route จากตัวที่ต่อกับ Area 0 (ABR) แทนวงจากนอก ตารางจึงสั้นลง ต้องตั้งให้ครบทุกตัวใน Area นั้น'));
      }

      if (Routing.protocolsOf(net, dev).includes('eigrp')) {
        body.append(title('ทางที่ EIGRP รู้จัก'));
        const rows = dev.topology.flatMap((x) => x.paths.map((p) => [Routing.spanText(x), p.via, String(p.metric), String(p.reported),
          tag({ successor: 'ใช้อยู่ (Successor)', feasible: 'สำรองพร้อมใช้ (Feasible Successor)' }[p.role] || 'ไม่ผ่านเงื่อนไขทางสำรอง', !p.role)]));
        body.append(rows.length ? wideTable(['ปลายทาง', 'ส่งต่อไปที่', 'Metric รวม', 'Metric ที่อีกฝั่งบอก', 'สถานะ'], rows) : plain('ยังไม่มีเส้นทางจากเพื่อนบ้าน'));
        body.append(note('ทางสำรองพร้อมใช้ได้ก็ต่อเมื่อ Metric ที่อีกฝั่งบอกน้อยกว่า Metric รวมของทางที่ใช้อยู่ จึงแน่ใจว่าไม่วนกลับมาหาตัวเอง'));
      }
    }

    /* ---------- แลกข้ามโปรโตคอล และรวมเส้นทาง ---------- */
    function renderShare(dev, body) {
      const { rt } = dev;
      const hasBgp = dev.type === 'router' && dev.bgp.as;
      const used = [...Routing.protocolsOf(net, dev), ...(hasBgp ? ['bgp'] : [])];
      body.append(intro('ปกติแต่ละโปรโตคอลประกาศเฉพาะวงของตัวเอง ถ้าต้องการให้อีกโปรโตคอลรู้จักด้วย ต้องสั่งนำเข้ามาประกาศ (Redistribution) ทีละทิศทาง'), title('นำเส้นทางเข้ามาประกาศ'));
      if (rt.redistribute.length) {
        body.append(wideTable(['นำมาจาก', 'ประกาศใน', 'Metric', 'สถานะ', ''], rt.redistribute.map((x) => {
          const count = net.redistributed({ ...dev, rt: { ...rt, redistribute: [x] } }, x.to).length;
          const missing = !used.includes(x.to) ? `ยังไม่มีพอร์ตที่ใช้ ${Routing.NAMES[x.to]}` : !count ? 'ยังไม่มีวงให้ประกาศ' : '';
          return [words(Routing.NAMES[x.from]), words(Routing.NAMES[x.to]), x.to === 'bgp' ? '-' : x.metric ? String(x.metric) : `${Routing.SEED[x.to]} (ค่าปกติ)`, tag(missing || `ประกาศ ${count} วง`, Boolean(missing)), drop(dev, 'redistribute', [x.from, 'to', x.to])];
        })));
      }
      const targets = [...Routing.PROTOCOLS, ...(hasBgp ? ['bgp'] : [])].map((key) => [key, Routing.NAMES[key]]);
      const sources = Routing.SOURCES.filter((x) => x !== 'bgp' || dev.type === 'router').map((key) => [key, Routing.NAMES[key]]);
      const [form, error] = gridForm([['from', 'นำมาจาก', '', dropdown(sources, 'static', 'นำมาจาก')], ['to', 'ประกาศใน', '', dropdown(targets, used[0] || 'ospf', 'ประกาศใน')], ['metric', 'Metric (ไม่ใส่ก็ได้)', 'ค่าปกติ']], 'เพิ่ม',
        (v) => change(dev, 'redistribute', [v.from, 'to', v.to, ...(v.metric ? ['metric', v.metric] : [])]));
      body.append(named(form, 'rs-share'), error, note('Metric ของ RIP คือจำนวน Router (1 ถึง 15) ของ OSPF คือ Cost ส่วนของ EIGRP คือความเร็วเป็น Kbps วงที่มาจากนอกจะขึ้นคำว่า “จากนอก” ในตาราง Routing'));

      body.append(title('รวมวงก่อนประกาศออกพอร์ต (RIP และ EIGRP)'));
      const summaries = net.ifaces(dev).flatMap((x) => (x.summaries || []).map((s) => ({ iface: x, span: Routing.spanText(s) })));
      if (summaries.length) body.append(wideTable(['พอร์ต', 'วงที่รวมแล้ว', ''], summaries.map((x) => [x.iface.name, x.span, drop(dev, 'summary', [x.iface.name, x.span])])));
      const ports = portList(dev);
      if (ports.length) {
        const [sumForm, sumError] = gridForm([['port', 'ประกาศออกทาง', '', dropdown(ports, ports[0][0], 'ประกาศออกทาง')], ['span', 'วงที่รวมแล้ว', '10.1.0.0/16']], 'เพิ่ม', (v) => change(dev, 'summary', [v.port, v.span]));
        body.append(named(sumForm, 'rs-summary'), sumError);
      } else body.append(plain('ตั้ง IP ให้พอร์ตก่อน'));

      body.append(title('รวมวงของ Area ก่อนประกาศข้าม Area (OSPF)'));
      if (rt.ranges.length) body.append(wideTable(['Area', 'วงที่รวมแล้ว', ''], rt.ranges.map((x) => [String(x.area), Routing.spanText(x), drop(dev, 'range', [x.area, Routing.spanText(x)])])));
      const [rangeForm, rangeError] = gridForm([['area', 'Area ที่มีวงย่อย', '1'], ['span', 'วงที่รวมแล้ว', '10.1.0.0/16']], 'เพิ่ม', (v) => change(dev, 'range', [v.area, v.span]));
      body.append(named(rangeForm, 'rs-range'), rangeError, note('ประกาศวงรวมเมื่อมีวงย่อยอยู่จริงอย่างน้อยหนึ่งวง ส่วน OSPF ต้องตั้งที่ Router ที่ต่อหลาย Area (ABR)'));
    }

    /* ---------- เส้นทางตามเงื่อนไข และ IP SLA ---------- */
    function renderPolicy(dev, body) {
      const { rt } = dev;
      body.append(intro('ปกติ Router ดูแค่ปลายทาง แต่ Policy Routing เลือกทางจากต้นทาง ชนิด หรือพอร์ตที่เข้ามาได้ ข้อที่ลำดับน้อยกว่าถูกตรวจก่อน ถ้าไม่ตรงข้อใดจะใช้ตาราง Routing ตามเดิม'), title('เส้นทางตามเงื่อนไข (Policy Routing)'));
      if (rt.policies.length) {
        body.append(wideTable(['ลำดับ', 'เข้าทาง', 'ต้นทาง', 'ปลายทาง', 'ชนิด', 'ส่งต่อไปที่', ''], rt.policies.map((x) => [String(x.seq), x.port || 'ทุกพอร์ต', sideText(x.src, x.srcMask), sideText(x.dst, x.dstMask), x.proto === 'any' ? 'ทั้งหมด' : x.proto.toUpperCase(), x.via, drop(dev, 'policy', [x.seq])])));
      }
      const next = String(Math.min(9999, (rt.policies.length ? rt.policies[rt.policies.length - 1].seq : 0) + 10));
      const [form, error] = gridForm([['seq', 'ลำดับ', next], ['in', 'เข้าทาง', '', dropdown(portList(dev, 'ทุกพอร์ต'), '', 'เข้าทาง')], ['from', 'ต้นทาง', 'ทั้งหมด'], ['to', 'ปลายทาง', 'ทั้งหมด'],
        ['proto', 'ชนิด', '', dropdown([['any', 'ทั้งหมด'], ...NL.ACL_KINDS.filter((x) => x !== 'any').map((x) => [x, x.toUpperCase()])], 'any', 'ชนิด')], ['via', 'ส่งต่อไปที่', '10.0.0.2']], 'บันทึก',
      (v) => change(dev, 'policy', [v.seq || next, 'via', v.via, ...['in', 'from', 'to'].flatMap((key) => (v[key] ? [key, v[key]] : [])), 'proto', v.proto]));
      body.append(named(form, 'rl-policy'), error, note('ต้นทางและปลายทางเขียนแบบ 192.168.1.0/24 ถ้า Router ที่ให้ส่งต่อใช้งานไม่ได้ จะกลับไปใช้ตาราง Routing'));

      body.append(title('ตรวจว่ายังไปถึงหรือไม่ (IP SLA)'));
      const rows = Routing.slaRows(net, dev);
      if (rows.length) {
        body.append(wideTable(['เลข', 'IP ที่ใช้ตรวจ', 'ตรวจผ่าน', 'ผล', ''], rows.map((x) => {
          const state = tag(x.up ? 'ไปถึง' : 'ไปไม่ถึง', !x.up);
          return [String(x.id), x.target || '-', x.via || 'ตามตาราง Routing', el('span', {}, [state, ...(x.why ? [el('small', { className: 'muted', textContent: ' ' + x.why })] : [])]), drop(dev, 'sla', [x.id])];
        })));
      }
      const free = [...Array(255).keys()].map((x) => x + 1).find((x) => !rt.slas.some((s) => s.id === x));
      const [slaForm, slaError] = gridForm([['id', 'เลข', String(free)], ['target', 'IP ที่ใช้ตรวจ', '8.8.8.8']], 'บันทึก', (v) => (v.target ? change(dev, 'sla', [v.id || free, v.target]) : 'ใส่ IP ที่ใช้ตรวจ'));
      body.append(named(slaForm, 'rl-sla'), slaError, note('ใส่เลขนี้ในช่อง “ใช้เมื่อ IP SLA ผ่าน” ของ Static Route ถ้าตรวจไม่ผ่าน เส้นทางนั้นจะหยุดใช้ และทางสำรองที่ Distance มากกว่ารับช่วงต่อเอง NetLab คำนวณผลให้ทันที จึงไม่เห็น Ping ของ IP SLA บนผัง'));
    }

    /* ---------- อุโมงค์ GRE ---------- */
    function renderGre(dev, body) {
      body.append(intro('GRE ห่อแพ็กเก็ตไว้ในอีกซองหนึ่ง สอง Router ที่อยู่ไกลกันจึงคุยเหมือนต่อสายตรง ใช้ OSPF หรือ EIGRP ข้ามอุโมงค์ได้ แต่ GRE ไม่เข้ารหัส ถ้าต้องการความลับให้ใช้คู่กับ VPN'));
      const { tunnels } = dev.rt;
      if (tunnels.length) {
        body.append(wideTable(['อุโมงค์', 'IP', 'ออกทาง', 'ปลายอุโมงค์', 'สถานะ', ''], tunnels.map((x) => {
          const state = net.tunnelState(dev, x.id);
          const text = state.up && state.peer ? `เชื่อมต่อกับ ${nameOf(state.peer.id)} แล้ว` : state.why || 'ใช้งานได้';
          return [Routing.tunnelName(x.id), x.ip ? `${x.ip}/${NL.prefixLength(x.mask)}` : '-', x.source || '-', x.dest || '-', tag(text, !(state.up && state.peer)), el('span', { className: 'row-actions' }, [
            smallButton('แก้', () => {
              named(form, 'gre-form', { id: x.id, ip: x.ip ? `${x.ip}/${NL.prefixLength(x.mask)}` : '', from: x.source, to: x.dest, cost: x.cost });
              form.elements.ip.focus();
            }), drop(dev, 'tunnel', [x.id])])];
        })));
      }
      const free = [...Array(255).keys()].map((x) => x + 1).find((x) => !tunnels.some((t) => t.id === x));
      const real = portList(dev).filter(([key]) => !key.startsWith('tunnel'));
      if (!real.length) {
        body.append(plain('ตั้ง IP ให้พอร์ตที่ออกไปหาอีกฝั่งก่อน'));
        return;
      }
      const wan = net.routingTable(dev).find((x) => x.best && x.iface && x.dest === Routing.ANY); // ส่วนใหญ่ออกทางเดียวกับ Default Route
      const [form, error] = gridForm([['id', 'เลขอุโมงค์', String(free)], ['ip', 'IP ในอุโมงค์', '172.16.0.1/30'], ['from', 'ออกทาง', '', dropdown(real, wan && real.some(([key]) => key === wan.iface.name) ? wan.iface.name : real[0][0], 'ออกทาง')], ['to', 'IP ของ Router อีกฝั่ง', '203.0.113.2'], ['cost', 'OSPF Cost', String(Routing.TUNNEL_COST)]], 'บันทึก', (v) => {
        if (!v.ip || !v.to) return 'ใส่ IP ในอุโมงค์ และ IP ของ Router อีกฝั่ง';
        return change(dev, 'tunnel', [v.id || free, 'ip', v.ip, 'from', v.from, 'to', v.to, 'cost', v.cost || Routing.TUNNEL_COST]);
      });
      body.append(title('สร้างหรือแก้อุโมงค์'), named(form, 'gre-form'), error, note('อีกฝั่งต้องตั้งกลับมาให้ตรงกัน: IP ในอุโมงค์อยู่วงเดียวกัน และปลายอุโมงค์คือ IP พอร์ตจริงของเครื่องนี้ จากนั้นเพิ่ม Static Route หรือเปิดโปรโตคอลให้ส่งข้อมูลผ่านอุโมงค์'));
    }

    return { renderPorts, renderShare, renderPolicy, renderGre };
  };
})();
