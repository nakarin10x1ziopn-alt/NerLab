/*
 * NetLab - หน้าตั้งค่าของ Wi-Fi
 * Access Point และ Router ที่มี Wi-Fi: คลื่น ช่อง ความปลอดภัย 802.1X และเครื่องที่เกาะอยู่
 * Access Point: IP ของเครื่องและตัวควบคุม   Server: ตัวควบคุม AP   เครื่องลูก: ช่องเพิ่มในหน้าตั้งค่า
 * app.js เรียก NL.wifiUi({...ตัวช่วย}) ครั้งเดียว  กติกาอยู่ใน wifi.js
 */
(() => {
  'use strict';

  const NL = window.NL;
  const { Wifi } = NL;

  NL.wifiUi = ({ net, sim, el, toast, dropdown, smallButton, wideTable, gridForm, serviceToggle, hostProblem, cleanIp, refresh }) => {
    const note = (text) => el('p', { className: 'muted dialog-foot', textContent: text });
    const title = (text) => el('h4', { className: 'section-title', textContent: text });
    const plain = (text) => el('p', { className: 'muted', textContent: text });
    const tag = (text, warn) => el('span', { className: warn ? 'tag warn' : 'tag', textContent: text });
    const WARNING = 'รหัสในแล็บเก็บเป็นข้อความธรรมดาและติดไปกับไฟล์ที่ส่งออก อย่าใช้รหัสจริง';
    const BANDS = Object.entries(Wifi.BANDS).map(([key, x]) => [key, x.label]).sort((a, b) => a[0] - b[0]);
    const channelsOf = (band) => [['0', 'เลือกให้เอง'], ...Wifi.BANDS[band].channels.map((x) => [String(x), `ช่อง ${x}`])];
    const fill = (form, values) => {
      for (const [key, value] of Object.entries(values)) form.elements[key].value = value;
    };

    /* ---------- ส่วนที่เปลี่ยนเองระหว่างเปิดหน้าต่างอยู่ ---------- */
    let live = [];
    /** พื้นที่ที่วาดใหม่เมื่อสถานะเปลี่ยน โดยไม่แตะช่องที่กำลังพิมพ์ */
    function region(draw) {
      const box = el('div', { className: 'air-live' });
      live = [...live.filter((x) => x.box.isConnected), { box, draw }];
      box.append(...draw());
      return box;
    }
    function tick() {
      live = live.filter((x) => x.box.isConnected);
      for (const { box, draw } of live) if (!box.contains(document.activeElement)) box.replaceChildren(...draw());
    }

    /* ---------- ฟอร์มค่าของคลื่น ใช้ร่วมกันระหว่าง AP, Router และตัวควบคุม ---------- */
    /** x = ค่าปัจจุบัน  extra = ช่องเพิ่ม  onSave(ค่าที่ตรวจแล้ว, ค่าดิบ) คืนข้อความผิดพลาด */
    function airForm(id, x, { auto, extra, locked }, onSave) {
      const security = dropdown(Object.entries(Wifi.SECURITY).map(([key, s]) => [key, s.label.replace(' (802.1X)', '')]), Wifi.securityOf(x), 'ความปลอดภัย');
      const band = dropdown(BANDS, x.radio.band, 'คลื่น');
      const channel = dropdown(channelsOf(x.radio.band), String(x.radio.channel), 'ช่องสัญญาณ');
      const [form, error] = gridForm([
        ['ssid', 'ชื่อ Wi-Fi (SSID)', ''], ['security', 'ความปลอดภัย', '', security], ['password', 'รหัสผ่าน Wi-Fi', 'อย่างน้อย 8 ตัว'],
        ['radius', 'IP ของ RADIUS Server', '192.168.1.10'], ['key', 'กุญแจร่วม', 'ต้องตรงกับที่ Server'],
        ['band', 'คลื่น', '', band], ...(auto ? [] : [['channel', 'ช่องสัญญาณ', '', channel]]),
        ['power', 'กำลังส่ง', '', dropdown(Object.entries(Wifi.POWERS).map(([key, [label]]) => [key, label]), x.radio.power, 'กำลังส่ง')],
        ...(extra || []),
      ], 'บันทึก', (v) => {
        const mode = Wifi.SECURITY[v.security];
        const next = {
          ssid: v.ssid.replace(/\s+/g, ' '), password: mode.secret ? v.password : '', security: v.security,
          radio: { band: v.band, channel: Number(v.channel || 0), power: v.power },
          radius: mode.login ? { ip: NL.parseIp(v.radius) === null ? '' : cleanIp(v.radius), key: v.radius ? v.key : '' } : x.radius,
        };
        const problem = Wifi.problem(next);
        if (problem) return problem;
        if (/\s/.test(next.password)) return 'รหัสผ่าน Wi-Fi ต้องไม่มีช่องว่าง';
        if (mode.login && v.radius && NL.parseIp(v.radius) === null) return 'RADIUS Server ต้องเป็น IP (ตัวอย่าง 192.168.1.10)';
        if (mode.login && v.key && !NL.Mgmt.isToken(v.key)) return 'กุญแจร่วมต้องเป็นตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง';
        return onSave(next, v);
      });
      form.id = id;
      form.elements.ssid.maxLength = 32;
      form.elements.password.maxLength = 63;
      fill(form, { ssid: x.ssid, password: x.password, radius: x.radius.ip, key: x.radius.key });
      // แสดงเฉพาะช่องที่แบบความปลอดภัยนี้ใช้
      const adjust = () => {
        const mode = Wifi.SECURITY[security.value];
        form.elements.password.closest('label').hidden = !mode.secret;
        for (const key of ['radius', 'key']) form.elements[key].closest('label').hidden = !mode.login;
      };
      security.addEventListener('change', adjust);
      band.addEventListener('change', () => {
        channel.replaceChildren(...channelsOf(band.value).map(([value, textContent]) => el('option', { value, textContent })));
      });
      adjust();
      if (locked) for (const input of form.elements) input.disabled = true;
      return [form, error];
    }

    const save = (dev, patch, text) => {
      net.updateDevice(dev.id, patch);
      toast(text || 'บันทึกแล้ว', 'ok');
      refresh();
      return '';
    };

    /* ---------- คลื่นและความปลอดภัย (Access Point และ Router ที่มี Wi-Fi) ---------- */
    function renderAir(dev, body) {
      const router = dev.type === 'router';
      const port = router ? dev.ports[Wifi.radioPort(dev)] : null;
      const locked = Boolean(dev.wlc);
      if (locked) body.append(plain(`ค่าเหล่านี้มาจากตัวควบคุม ${dev.wlc} แก้ที่นั่นที่เดียว หรือเลิกใช้ในแท็บ IP และตัวควบคุม`));
      const pool = router
        ? [
          ['on', 'Wi-Fi', '', dropdown([['on', 'เปิด'], ['off', 'ปิด']], port.off ? 'off' : 'on', 'Wi-Fi')],
          ['start', 'แจก IP ตั้งแต่', 'ว่าง = ไม่แจก'], ['end', 'ถึง', '192.168.50.150'], ['dns', 'DNS ที่แจก', 'ไม่จำเป็น'],
        ]
        : [];
      const [form, error] = airForm('wf-air', dev, { extra: pool, locked }, (next, v) => {
        if (router) {
          const wanted = Boolean(v.start || v.end);
          if (wanted) {
            if (!NL.isRange(v)) return 'ช่วงที่แจกต้องเป็น IP และตัวแรกต้องไม่มากกว่าตัวสุดท้าย';
            if (!port.ip) return `ตั้ง IP ให้ ${port.name} ในแท็บตั้งค่าก่อน จึงจะแจก IP ได้`;
            if (![v.start, v.end].every((ip) => NL.sameSubnet(ip, port.ip, port.mask))) return `ช่วงที่แจกต้องอยู่วงเดียวกับ ${port.name} (${port.ip})`;
            if (v.dns && NL.parseIp(v.dns) === null) return 'DNS ต้องเป็น IP (ตัวอย่าง 192.168.1.10)';
          }
          next.airDhcp = { on: wanted, start: wanted ? cleanIp(v.start) : '', end: wanted ? cleanIp(v.end) : '', dns: wanted && v.dns ? cleanIp(v.dns) : '' };
          port.off = v.on === 'off';
        }
        return save(dev, next);
      });
      if (router) fill(form, { start: dev.airDhcp.start, end: dev.airDhcp.end, dns: dev.airDhcp.dns });
      body.append(form, error, region(() => {
        const nodes = [];
        const mode = Wifi.SECURITY[Wifi.securityOf(dev)];
        nodes.push(el('p', { className: 'air-now' }, [
          tag(Wifi.isOn(dev) ? `กำลังใช้ ${Wifi.channelText(dev)}` : 'ไม่ได้ปล่อยสัญญาณ', !Wifi.isOn(dev)),
          el('span', { className: 'muted', textContent: ` ${Wifi.BANDS[dev.radio.band].about}` }),
        ]));
        if (mode.login && !dev.radius.ip) nodes.push(el('p', { className: 'form-error', textContent: 'ยังไม่ได้ตั้ง RADIUS Server จึงยังไม่มีใครเข้าได้' }));
        if (mode.login && dev.type === 'ap' && !dev.ip) nodes.push(el('p', { className: 'form-error', textContent: 'Access Point ต้องมี IP ของตัวเองก่อน จึงจะถาม RADIUS Server ได้ ตั้งในแท็บ IP และตัวควบคุม' }));
        const clients = net.airClients(dev);
        nodes.push(title(`เครื่องที่เกาะอยู่ (${clients.length})`));
        if (!clients.length) nodes.push(plain('ยังไม่มีเครื่องต่อเข้ามา'));
        else {
          nodes.push(wideTable(['เครื่อง', 'IP', 'สัญญาณ', 'ข้อมูลหาย', 'สถานะ'], clients.map((x) => [
            x.dev.name, x.dev.ip || '-', `${x.signal}%`, x.noise.loss ? tag(`${x.noise.loss}% ถูก ${x.noise.from.map((y) => y.ap.name).join(', ')} กวน`, true) : '0%',
            x.ok ? tag('ใช้งานได้') : tag(x.text, true),
          ])));
        }
        const near = net.airNear(dev);
        if (near.length) {
          nodes.push(title('Wi-Fi อื่นที่คลื่นทับกัน'));
          nodes.push(wideTable(['เครื่อง', 'ชื่อ Wi-Fi', 'ช่อง', 'ผล'], near.map((x) => [
            x.ap.name, x.ap.ssid, Wifi.channelText(x.ap),
            x.kind ? tag(x.kind === 'same' ? 'ช่องเดียวกัน แย่งเวลากัน' : 'ช่องทับกันบางส่วน กวนกันมากที่สุด', true) : 'ไม่กวนกัน',
          ])));
        }
        return nodes;
      }), note(`${WARNING}  2.4 GHz มีช่องที่ไม่ทับกันแค่ 1, 6 และ 11 ข้อมูลเริ่มหายเมื่อมีเครื่องที่กำหนดช่องเองชนกัน ส่วนเครื่องที่เลือกช่องเองจะหลบให้`));
    }

    /* ---------- Access Point: IP และตัวควบคุม ---------- */
    function renderApManage(dev, body) {
      const [form, error] = gridForm([
        ['ip', 'IP Address', 'ว่าง = ไม่มี IP'], ['mask', 'Subnet Mask', '255.255.255.0'], ['gateway', 'Default Gateway', 'ไม่จำเป็นถ้าอยู่วงเดียวกัน'],
        ['wlc', 'IP ของตัวควบคุม AP', 'ว่าง = ตั้งค่าเอง'],
      ], 'บันทึก', (v) => {
        const problem = hostProblem({ ip: v.ip, mask: v.mask, gateway: v.gateway, dns: '' });
        if (problem) return problem;
        if (v.wlc && NL.parseIp(v.wlc) === null) return 'ตัวควบคุมต้องเป็น IP (ตัวอย่าง 192.168.1.5)';
        if (v.wlc && !v.ip) return 'ต้องตั้ง IP ให้ Access Point ก่อน จึงจะติดต่อตัวควบคุมได้';
        const ip = cleanIp(v.ip);
        const twin = ip && net.ownerOfIp(ip, dev.id);
        if (twin) toast(`IP ${ip} ซ้ำกับ ${twin.name}`, 'error');
        if (ip !== dev.ip) for (const d of net.devices.values()) d.arp.clear();
        return save(dev, { ip, mask: cleanIp(v.mask), gateway: cleanIp(v.gateway), wlc: cleanIp(v.wlc) });
      });
      form.id = 'wf-manage';
      fill(form, { ip: dev.ip, mask: dev.mask, gateway: dev.gateway, wlc: dev.wlc });
      body.append(form, error, region(() => {
        const join = net.joinStatus(dev);
        if (!join) return [plain('ตอนนี้ตั้งค่า Wi-Fi ที่เครื่องนี้เอง')];
        return [
          el('p', {}, [tag(join.text, !join.ok)]),
          ...(join.ok || join.wait ? [] : [smallButton('ติดต่อตัวควบคุมอีกครั้ง', () => { sim.autoWifi(); refresh(); })]),
        ];
      }), note('IP ใช้ดูแลเครื่อง ถาม RADIUS Server และติดต่อตัวควบคุม ไม่ต้องมีก็ปล่อย Wi-Fi ได้ ถ้าตัวควบคุมหายไป Access Point จะใช้ค่าล่าสุดต่อ'));
    }

    /* ---------- Server: ตัวควบคุม AP ---------- */
    function renderController(dev, body) {
      const { wlc } = dev.services;
      body.append(serviceToggle('เปิดบริการควบคุม Access Point', wlc, dev));
      if (wlc.on && !dev.ip) body.append(el('p', { className: 'form-error', textContent: 'ต้องตั้ง IP ให้เครื่องนี้ก่อน' }));
      const [form, error] = airForm('wf-wlc', wlc, { auto: true }, (next) => {
        Object.assign(wlc, next);
        return save(dev, {}, 'บันทึกแล้ว กำลังส่งให้ Access Point ทุกตัว');
      });
      body.append(form, error, title('Access Point ที่ใช้ตัวควบคุมนี้'), region(() => {
        const mine = [...net.devices.values()].filter((x) => x.type === 'ap' && dev.ip && x.wlc === dev.ip);
        if (!mine.length) return [plain(`ยังไม่มี เปิด Access Point แท็บ IP และตัวควบคุม แล้วใส่ ${dev.ip || 'IP ของเครื่องนี้'}`)];
        return [wideTable(['เครื่อง', 'IP', 'ช่อง', 'เครื่องลูก', 'สถานะ'], mine.map((x) => {
          const join = net.joinStatus(x);
          return [x.name, x.ip || '-', Wifi.channelText(x), String(net.airLinks(x).length), tag(join.ok ? 'รับค่าแล้ว' : join.text, !join.ok)];
        }))];
      }), note(`${WARNING}  ถ้าใช้ 802.1X ให้เพิ่มผู้ใช้ที่ AAA ของ RADIUS Server`));
    }

    /* ---------- เครื่องลูก: ช่องเพิ่มในหน้าตั้งค่า ---------- */
    /** คืน {read()} ให้หน้าตั้งค่านำไปรวมกับชื่อและรหัส */
    function clientFields(dev, form, field, ssid) {
      const user = field(form, 'ชื่อผู้ใช้ (802.1X)', 'user', dev.wifi.user || '');
      user.maxLength = 64;
      user.placeholder = 'ใช้กับ Wi-Fi แบบ Enterprise';
      const wpa = dropdown([['wpa3', 'WPA3 (เครื่องรุ่นใหม่)'], ['wpa2', 'WPA2 (เครื่องรุ่นเก่า)']], dev.wifi.wpa || 'wpa3', 'รองรับความปลอดภัยถึง');
      wpa.id = 'f-wpa';
      form.append(el('label', { htmlFor: 'f-wpa', textContent: 'รองรับถึง' }), wpa);
      const adjust = () => { // ช่องชื่อผู้ใช้ขึ้นเฉพาะเมื่อ Wi-Fi นี้ใช้
        const wanted = Boolean(user.value) || net.apsInRange(dev).some((x) => x.ap.ssid === ssid.value.trim() && Wifi.SECURITY[Wifi.securityOf(x.ap)].login);
        user.hidden = !wanted;
        user.previousElementSibling.hidden = !wanted;
      };
      ssid.addEventListener('input', adjust);
      adjust();
      form.append(el('span', { textContent: 'สถานะ Wi-Fi' }), region(() => {
        const status = net.wifiStatus(dev);
        const link = net.links.get(dev.ports[0].link);
        const ap = link && net.devices.get(link.b.dev);
        const noise = ap ? net.airNoise(dev, ap) : { loss: 0 };
        return [
          tag(status.text, !status.ok),
          ...(ap ? [el('p', { className: 'muted', textContent: `สัญญาณ ${net.airSignal(dev, ap)}% ${Wifi.channelText(ap)}${noise.loss ? ` ข้อมูลหาย ${noise.loss}% เพราะ ${noise.from.map((x) => x.ap.name).join(', ')} กวน` : ''}` })] : []),
          ...(link && link.hold && !status.wait ? [smallButton('ลองเชื่อมต่ออีกครั้ง', () => { sim.autoWifi(); refresh(); })] : []),
        ];
      }));
      const near = net.apsInRange(dev).filter((x) => x.ap.ssid);
      form.append(el('span', { textContent: 'สัญญาณในระยะ' }), el('div', {}, near.length
        ? near.map(({ ap }) => el('div', { textContent: `${ap.ssid} จาก ${ap.name} ${net.airSignal(dev, ap)}% ${Wifi.BANDS[ap.radio.band].label} ${Wifi.SECURITY[Wifi.securityOf(ap)].label}` }))
        : ['ไม่มี ลองลากเครื่องนี้เข้าใกล้ Access Point']));
      return { read: () => ({ ...(user.value.trim() && !user.hidden ? { user: user.value.trim() } : {}), ...(wpa.value === 'wpa2' ? { wpa: 'wpa2' } : {}) }) };
    }

    return { renderAir, renderApManage, renderController, clientFields, tick };
  };
})();
