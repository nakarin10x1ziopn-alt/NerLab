/*
 * NetLab - หน้าตั้งค่าของชั้นสายและ Switch
 * สายและความเร็ว, PoE กับ Voice VLAN, STP แยก VLAN, Storm Control กับ RA Guard, เพื่อนบ้าน (CDP/LLDP) และส่วนชนิดสายในหน้าต่างของสาย
 * app.js เรียก NL.layer2Ui({...ตัวช่วย}) ครั้งเดียว แล้วได้ฟังก์ชันวาดแต่ละหน้า (dev, body)  กติกาทั้งหมดอยู่ใน switching.js
 */
(() => {
  'use strict';

  const NL = window.NL;
  const { L2 } = NL;

  NL.layer2Ui = ({ net, sim, el, toast, dropdown, checkbox, textInput, smallButton, alertLine, wideTable, portCell, portIssues, savePorts, refresh, closeDialog }) => {
    const note = (text) => el('p', { className: 'muted dialog-foot', textContent: text });
    const title = (text) => el('h4', { className: 'section-title', textContent: text });
    const tag = (text, warn) => el('span', { className: warn ? 'tag warn' : 'tag', textContent: text });

    /** ช่องแก้ค่าหนึ่งช่องของพอร์ต {node, read}  read() คืนค่าใหม่ หรือโยน Error ที่บอกวิธีแก้ */
    const pick = (key, options, label) => (port) => {
      const node = dropdown(options.map(([value, text]) => [String(value), text]), port[key], `${label} ของ ${port.name}`);
      const values = new Map(options.map(([value]) => [String(value), value]));
      return { key, node, read: () => values.get(node.value) };
    };
    const tick = (key, label) => (port) => {
      const node = checkbox(port[key], `${label} ที่ ${port.name}`);
      return { key, node, read: () => node.checked };
    };
    const count = (key, label, max, empty) => (port) => {
      const node = textInput(port[key] || '', `${label} ของ ${port.name}`, { type: 'number', min: 1, max, placeholder: empty });
      return {
        key,
        node,
        read: () => {
          if (!node.value && !node.validity.badInput) return 0;
          if (!NL.wholeIn(node.value, 1, max)) throw new Error(`${label}ต้องเป็นเลข 1 ถึง ${max} หรือเว้นว่าง`);
          return Number(node.value);
        },
      };
    };

    /**
     * ตารางตั้งค่ารายพอร์ต  columns = [[หัวข้อ, ช่องแก้(port) | null, แสดงผล(port, index) | null]]
     * extra = {nodes: ส่วนบนของฟอร์ม, read: () => ค่าระดับเครื่อง}
     */
    function portForm(dev, body, id, columns, extra) {
      const form = el('form', { className: 'router-form', id, noValidate: true });
      const cells = dev.ports.map((port) => columns.map(([, edit]) => (edit && !port.wireless ? edit(port) : null)));
      cells.forEach((row, i) => row.forEach((cell) => {
        if (cell) cell.node.id = `${id}-${cell.key}-${i}`;
      }));
      if (extra) form.append(...extra.nodes);
      form.append(el('div', { className: 'port-table' }, [wideTable(['พอร์ต', ...columns.map(([head]) => head)], dev.ports.map((port, i) => (port.wireless ? null : [ // พอร์ต Wi-Fi ไม่มีสาย จึงไม่อยู่ในตาราง
        portCell(dev, i), ...columns.map(([, , show], c) => (cells[i][c] ? cells[i][c].node : show(port, i))),
      ])).filter(Boolean))]));
      if (dev.type === 'switch') form.append(...portIssues(dev));
      const error = alertLine();
      form.append(error, el('button', { type: 'submit', className: 'primary', textContent: 'บันทึก' }));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const next = [];
        let patch = {};
        try {
          if (extra && extra.read) patch = extra.read();
          dev.ports.forEach((port, i) => {
            try {
              const values = Object.fromEntries(cells[i].filter(Boolean).map((cell) => [cell.key, cell.read()]));
              const problem = L2.portProblem({ ...port, ...values });
              if (problem) throw new Error(problem);
              next.push(values);
            } catch (err) {
              throw new Error(`${port.name}: ${err.message}`);
            }
          });
        } catch (err) {
          error.textContent = err.message;
          return;
        }
        dev.ports.forEach((port, i) => Object.assign(port, next[i]));
        savePorts(dev, patch);
        refresh();
        toast(`บันทึกค่า ${dev.name} แล้ว`, 'ok');
      });
      body.append(form);
    }

    /* ---------- สายและความเร็ว (Switch และ Router) ---------- */
    function renderLink(dev, body) {
      const speeds = L2.SPEEDS.map((x) => [x, x === 'auto' ? 'อัตโนมัติ' : `${x} Mbps`]);
      const duplexes = [['auto', 'อัตโนมัติ'], ['full', 'Full'], ['half', 'Half']];
      portForm(dev, body, 'l2-link', [
        ['ความเร็ว', pick('speed', speeds, 'ความเร็ว')],
        ['Duplex', pick('duplex', duplexes, 'Duplex')],
        ...(dev.type === 'switch' ? [['สลับคู่สายเอง', tick('mdix', 'Auto-MDIX')]] : []),
        ['ใช้งานจริง', null, (port, i) => {
          const deal = net.linkSpeed(dev, i);
          return deal ? `${deal.speed} ${deal.duplex}` : '-';
        }],
        ['ข้อมูลเสีย', null, (port) => {
          const { crc, late } = port.errors;
          return crc || late ? tag(late ? `CRC ${crc}, ชนช้า ${late}` : `CRC ${crc}`, true) : '-';
        }],
      ]);
      body.append(note('ถ้าตั้งเอง ให้ตั้งทั้งความเร็วและ Duplex ให้ตรงกันสองฝั่ง ฝั่งที่เป็นอัตโนมัติจะเดาว่าอีกฝั่งเป็น Half เมื่ออีกฝั่งไม่ยอมเจรจา ชนิดและความยาวของสายตั้งได้โดยดับเบิลคลิกที่สายบนผัง'));
    }

    /* ---------- PoE และ Voice VLAN ---------- */
    function renderPower(dev, body) {
      const budget = textInput(dev.poeBudget, 'กำลังไฟรวม', { id: 'l2-budget', type: 'number', min: 0, max: L2.POE_MAX });
      const top = el('div', { className: 'routing-row' }, [
        el('label', { htmlFor: 'l2-budget', textContent: 'จ่ายไฟได้รวม (วัตต์)' }), budget, tag(`ใช้อยู่ ${dev.poeUsed} จาก ${dev.poeBudget} W`, dev.poeUsed >= dev.poeBudget && dev.poeUsed > 0),
      ]);
      portForm(dev, body, 'l2-power', [
        ['จ่ายไฟ', tick('poe', 'จ่ายไฟ')],
        ['ใช้ไฟ', null, (port) => (port.watts ? `${port.watts} W` : '-')],
        ['Voice VLAN', count('voice', 'Voice VLAN ', 4094, 'ไม่ใช้')],
        ['อุปกรณ์', null, (port, i) => {
          const peer = net.peer(dev.id, i);
          if (!peer) return '-';
          if (peer.dev.dark) return tag('ไม่มีไฟ', true);
          if (NL.isPhone(peer.dev)) return peer.dev.voiceVlan ? `เสียงอยู่ VLAN ${peer.dev.voiceVlan}` : 'โทรศัพท์ ไม่แยก VLAN';
          return L2.wattsOf(peer.dev) ? (peer.dev.power === 'poe' ? 'รับไฟจากสาย' : 'ใช้อะแดปเตอร์') : '-';
        }],
      ], {
        nodes: L2.givesPower(dev) ? [top] : [el('p', { className: 'muted', textContent: 'รุ่นนี้จ่ายไฟผ่านสายไม่ได้' })],
        read: () => {
          if (!NL.wholeIn(budget.value, 0, L2.POE_MAX)) throw new Error(`กำลังไฟรวมต้องเป็นเลข 0 ถึง ${L2.POE_MAX}`);
          return { poeBudget: Number(budget.value) };
        },
      });
      body.append(note('ให้อุปกรณ์รับไฟจากสายได้ในหน้าตั้งค่าของ Access Point กล้อง โทรศัพท์ IP และเครื่องสแกน พอร์ตเลขน้อยได้ไฟก่อน ส่วนโทรศัพท์รู้เลข Voice VLAN จาก CDP หรือ LLDP จึงต้องเปิดไว้อย่างน้อยหนึ่งตัว'));
    }

    /* ---------- STP ---------- */
    function renderStp(dev, body) {
      if (!dev.stp) {
        const open = smallButton('เปิด STP', () => {
          net.updateDevice(dev.id, { stp: true });
          refresh();
        });
        body.append(el('p', { textContent: 'STP ปิดอยู่ ถ้าต่อสายเป็นวงรอบ ข้อมูลจะวนไม่หยุด' }), open);
        return;
      }
      const setTree = (vlan, priority) => {
        const others = dev.stpVlans.filter((x) => x.vlan !== vlan);
        net.updateDevice(dev.id, { stpVlans: [...others, ...(priority === null ? [] : [{ vlan, priority }])].sort((a, b) => a.vlan - b.vlan) });
        refresh();
      };
      const levels = Array.from({ length: 16 }, (_, i) => [String(i * 4096), String(i * 4096)]);
      const seen = new Set(dev.stpTrees.map((x) => x.vlan));
      const rows = [...dev.stpTrees, ...dev.stpVlans.filter((x) => !seen.has(x.vlan)).map((x) => ({ ...x, idle: true }))].sort((a, b) => a.vlan - b.vlan);
      if (rows.length) {
        body.append(wideTable(['VLAN', 'Priority', 'Root Bridge', 'Cost', 'ทางไป Root', ''], rows.map((x) => {
          const own = dev.stpVlans.some((y) => y.vlan === x.vlan);
          const level = dropdown([['', `ตามเครื่อง (${dev.priority})`], ...levels], own ? String(x.priority) : '', `Priority ของ VLAN ${x.vlan}`);
          level.id = `stp-priority-${x.vlan}`;
          level.addEventListener('change', () => setTree(x.vlan, level.value === '' ? null : Number(level.value)));
          const win = smallButton('ให้เป็น Root', () => setTree(x.vlan, net.rootPriority(dev, x.vlan, 'primary')));
          win.id = `stp-root-${x.vlan}`;
          return [String(x.vlan), level, x.idle ? 'ไม่มีพอร์ตใช้งาน' : x.root ? tag('เครื่องนี้') : x.rootName, x.idle ? '-' : String(x.cost), x.idle || x.root ? '-' : dev.ports[x.rootPort].name, x.idle || x.root ? '' : win];
        })));
      } else body.append(el('p', { className: 'muted', textContent: 'ยังไม่มีพอร์ตที่ใช้งานอยู่ ต่อสายก่อนจึงจะเห็นผลของแต่ละ VLAN' }));
      body.append(title('พอร์ต'));
      const role = { root: 'Root', designated: 'Designated', blocked: 'ปิดกันวน' };
      portForm(dev, body, 'l2-stp', [
        ['บทบาท', null, (port) => {
          if (port.guard.tripped) return tag('ถูกปิด', true);
          if (port.stpIssue) return tag('ถูก Guard กั้น', true);
          const names = new Map();
          for (const [vlan, x] of Object.entries(port.roles)) names.set(x, [...(names.get(x) || []), Number(vlan)]);
          const text = [...names].map(([x, vlans]) => (names.size > 1 ? `${role[x]} (VLAN ${NL.formatVlans(vlans)})` : role[x])).join(', ');
          return text ? tag(text, port.stp === 'blocked') : '-';
        }],
        ['PortFast', tick('fast', 'PortFast')],
        ['BPDU Guard', tick('bpduGuard', 'BPDU Guard')],
        ['Guard', pick('stpGuard', [['', 'ไม่ใช้'], ['root', 'Root Guard'], ['loop', 'Loop Guard']], 'Guard')],
        ['BPDU Filter', tick('bpduFilter', 'BPDU Filter')],
        ['Cost', count('stpCost', 'Cost ', L2.COST_MAX, 'auto')],
      ]);
      body.append(note('พอร์ตของเครื่องทั่วไป: เปิด PortFast และ BPDU Guard ให้ปิดพอร์ตทันทีที่มีคนเอา Switch มาเสียบ  พอร์ตที่ไปหา Switch ลูก: ใช้ Root Guard  ทางสำรอง: ใช้ Loop Guard  ส่วน BPDU Filter ทำให้ STP มองไม่เห็นกัน จึงวนได้ NetLab คำนวณ STP ให้ทันที จึงไม่เห็นการรอ 30 วินาทีของพอร์ตที่ไม่ได้เปิด PortFast'));
    }

    /* ---------- Storm Control และ RA Guard ---------- */
    function renderStorm(dev, body) {
      portForm(dev, body, 'l2-storm', [
        ['Broadcast สูงสุด', count('storm', 'จำนวน Broadcast ', L2.STORM_MAX, 'ไม่จำกัด')],
        ['เมื่อเกิน', pick('stormAction', [['drop', 'ทิ้งส่วนที่เกิน'], ['shutdown', 'ปิดพอร์ต']], 'เมื่อเกิน')],
        ['RA Guard', tick('raGuard', 'RA Guard')],
        ['ทิ้งไปแล้ว', null, (port) => {
          const parts = [port.stormSeen.dropped ? `Broadcast ${port.stormSeen.dropped}` : '', port.fakes.ra ? `RA ${port.fakes.ra}` : ''].filter(Boolean);
          return parts.length ? tag(parts.join(', '), true) : '-';
        }],
      ]);
      body.append(note(`Storm Control นับ Broadcast และ Multicast ที่เข้าพอร์ตในทุก ${L2.STORM_TICKS} จังหวะของการจำลอง ส่วน RA Guard ทิ้งประกาศของ Router (IPv6) ที่มาจากพอร์ตของเครื่องทั่วไป อย่าเปิดที่พอร์ตซึ่งไปหา Router จริง`));
    }

    /* ---------- เพื่อนบ้าน: CDP และ LLDP (Switch และ Router) ---------- */
    function renderNear(dev, body) {
      const PROTOS = [['cdp', 'CDP'], ['lldp', 'LLDP (มาตรฐานกลาง)']];
      const row = el('div', { className: 'routing-row' }, PROTOS.map(([proto, label]) => {
        const box = checkbox(dev[proto], `เปิด ${proto.toUpperCase()}`, `near-${proto}`);
        box.addEventListener('change', () => {
          net.updateDevice(dev.id, { [proto]: box.checked });
          refresh();
        });
        return el('label', { className: 'choice-inline' }, [box, ` ${label}`]);
      }));
      const send = smallButton('ส่งประกาศให้ดูบนผัง', () => {
        const sent = PROTOS.reduce((sum, [proto]) => sum + (dev[proto] ? sim.announceNearby(dev, proto) : 0), 0);
        if (!sent) {
          toast('ไม่มีพอร์ตที่ส่งได้ เปิด CDP หรือ LLDP และต่อสายก่อน', 'error');
          return;
        }
        closeDialog();
        toast(`${dev.name} ส่งประกาศออกไป ${sent} เฟรม`, 'ok');
      });
      send.id = 'near-send';
      row.append(send);
      body.append(row);
      const found = new Map();
      for (const [proto] of PROTOS) {
        for (const x of dev[proto] ? net.nearby(dev, proto) : []) {
          const key = `${x.port}|${x.dev.id}|${x.remote}`;
          if (!found.has(key)) found.set(key, { ...x, by: [] });
          found.get(key).by.push(proto.toUpperCase());
        }
      }
      if (found.size) {
        body.append(wideTable(['พอร์ตนี้', 'ต่อกับ', 'พอร์ตของเขา', 'ชนิด', 'IP', 'พบด้วย'], [...found.values()].sort((a, b) => a.port - b.port).map((x) => [
          dev.ports[x.port].name, x.dev.name, x.dev.ports[x.remote].name, L2.platformOf(x.dev).label, net.ipsOf(x.dev).join(', ') || '-', x.by.join(', '),
        ])));
      } else body.append(el('p', { className: 'muted', textContent: dev.cdp || dev.lldp ? 'ยังไม่พบเพื่อนบ้าน อีกฝั่งต้องเปิดโปรโตคอลเดียวกันด้วย' : 'ปิดทั้งสองแบบอยู่ จึงไม่รู้จักใครและไม่มีใครรู้จักเครื่องนี้' }));
      body.append(title('ใช้ที่พอร์ตไหน'));
      portForm(dev, body, 'l2-near', [['CDP', tick('cdp', 'CDP')], ['LLDP', tick('lldp', 'LLDP')]]);
      body.append(note('Switch, Router, Access Point และโทรศัพท์ IP บอกชื่อ พอร์ต และ IP ของตัวเองให้เครื่องที่ต่อสายถึงกันรู้ ใช้ไล่ผังจริงได้โดยไม่ต้องเดินตามสาย ควรปิดที่พอร์ตซึ่งต่อกับคนนอก เพราะเขาจะเห็นข้อมูลนี้ด้วย'));
    }

    /* ---------- หน้าต่างของสาย ---------- */
    /** ส่วนชนิด ความยาว และผลตกลงความเร็วของสาย */
    function cablePart(link, redraw) {
      const kind = dropdown(L2.CABLES.map((x) => [x, L2.CABLE_TEXT[x]]), link.cable || 'auto', 'ชนิดสาย');
      kind.id = 'link-cable';
      kind.addEventListener('change', () => {
        net.updateCable(link.id, { cable: kind.value });
        redraw();
      });
      const length = textInput(link.length || L2.LENGTH, 'ความยาวเป็นเมตร', { id: 'link-length', type: 'number', min: 1, max: L2.LENGTH_MAX });
      const error = alertLine();
      length.addEventListener('change', () => {
        if (!NL.wholeIn(length.value, 1, L2.LENGTH_MAX)) {
          error.textContent = `ความยาวต้องเป็นเลข 1 ถึง ${L2.LENGTH_MAX} เมตร`;
          return;
        }
        net.updateCable(link.id, { length: Number(length.value) });
        redraw();
      });
      return [
        el('div', { className: 'routing-row' }, [
          el('label', { htmlFor: 'link-cable', textContent: 'ชนิดสาย' }), kind,
          el('label', { htmlFor: 'link-length', textContent: 'ยาว (เมตร)' }), length,
        ]),
        error,
      ];
    }

    /** สรุปว่าสายใช้ได้หรือไม่ เป็นข้อความเดียว */
    function cableState(link) {
      const { fault, why, speed, duplex } = link.state;
      const ends = net.endsOf(link);
      if (fault || why) return { bad: true, text: fault || why };
      const shut = ends.find((x) => net.isClosed(x.port));
      if (shut) return { bad: true, text: `พอร์ต ${shut.port.name} ของ ${shut.dev.name} ปิดอยู่` };
      return { bad: false, text: `${speed} Mbps ${duplex[0] === 'full' ? 'Full' : 'Half'} Duplex` };
    }

    /** ช่องเลือกแหล่งจ่ายไฟของอุปกรณ์ที่รับไฟจากสายได้ */
    function powerPick(dev) {
      const pickPower = dropdown([['adapter', 'อะแดปเตอร์'], ['poe', `จากสาย LAN (PoE ${L2.wattsOf(dev)} W)`]], dev.power, 'แหล่งจ่ายไฟ');
      pickPower.id = 'f-power';
      return pickPower;
    }

    return { renderLink, renderPower, renderStp, renderStorm, renderNear, cablePart, cableState, powerPick };
  };
})();
