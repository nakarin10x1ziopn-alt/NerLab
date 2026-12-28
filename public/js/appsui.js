/*
 * NetLab - หน้าต่างของบริการบน Server, การดูแพ็กเก็ตตามชั้น และชุดทดสอบ
 * app.js เรียก NL.appsUi({...ตัวช่วย}) ครั้งเดียว  กติกาอยู่ใน apps.js, layers.js และ suite.js
 */
(() => {
  'use strict';

  const NL = window.NL;
  const { Apps, Layers, Suite } = NL;

  NL.appsUi = ({ net, sim, el, toast, dropdown, smallButton, wideTable, gridForm, serviceToggle, refresh, showTool, saveSoon, actionText, targets, isReadOnly }) => {
    const note = (text) => el('p', { className: 'muted dialog-foot', textContent: text });
    const title = (text) => el('h4', { className: 'section-title', textContent: text });
    const plain = (text) => el('p', { className: 'muted', textContent: text });
    const bad = (text) => el('p', { className: 'form-error', textContent: text });
    const WARNING = 'รหัสในแล็บเก็บเป็นข้อความธรรมดาและติดไปกับไฟล์ที่ส่งออก อย่าใช้รหัสจริงของคุณ';
    const save = (dev, text) => {
      net.updateDevice(dev.id, {});
      if (text) toast(text, 'ok');
      refresh();
      return '';
    };
    const fill = (form, values) => {
      for (const [key, value] of Object.entries(values)) form.elements[key].value = value;
    };

    /* ------------------------------------------------------------------ */
    /* Server: ระเบียน DNS อื่น                                             */
    /* ------------------------------------------------------------------ */
    const TYPE_TEXT = { CNAME: 'CNAME ชื่อเล่น', MX: 'MX เครื่องรับอีเมล', NS: 'NS ยกโซนให้ Server อื่น', PTR: 'PTR จาก IP เป็นชื่อ' };
    const HOLDERS = { CNAME: ['www.lab', 'web01.lab'], MX: ['a.lab', 'mail.a.lab'], NS: ['b.lab', 'ns.b.lab'], PTR: ['192.168.1.10', 'web01.lab'] };

    function renderRecords(dev, body) {
      const { dns } = dev.services;
      body.append(title('ระเบียนชนิดอื่น'));
      if (dns.extra.length) {
        body.append(wideTable(['ชนิด', 'ชื่อหรือ IP', 'ชี้ไปที่', ''], dns.extra.map((x) => [x.type, x.name, Apps.answerText(x.type, x), smallButton('ลบ', () => {
          dns.extra = dns.extra.filter((y) => y !== x);
          save(dev);
        }, true)])));
      } else body.append(plain('ยังไม่มี CNAME, MX, NS หรือ PTR'));
      const type = dropdown(Apps.TYPES.map((x) => [x, TYPE_TEXT[x]]), 'CNAME', 'ชนิดของระเบียน');
      const [form, error] = gridForm([['type', 'ชนิด', '', type], ['name', 'ชื่อหรือ IP', HOLDERS.CNAME[0]], ['value', 'ชี้ไปที่ชื่อ', HOLDERS.CNAME[1]], ['pref', 'ลำดับ (เฉพาะ MX)', '10']], 'เพิ่มระเบียน', (v) => {
        const item = Apps.record(v.type, v.name, v.value, v.pref);
        const why = item.error || Apps.clash(dns, item);
        if (why) return why;
        dns.extra = [...dns.extra, item];
        return save(dev);
      });
      form.id = 'ap-record';
      const adjust = () => {
        [form.elements.name.placeholder, form.elements.value.placeholder] = HOLDERS[type.value];
        form.elements.pref.closest('label').hidden = type.value !== 'MX';
      };
      type.addEventListener('change', adjust);
      adjust();
      body.append(form, error, note('NS ต้องมีชื่อของ Server ปลายทาง (เช่น ns.b.lab) ในรายการชื่อด้านบนด้วย ลองถามจาก PC ด้วย nslookup -type=mx a.lab'));
    }

    /* ------------------------------------------------------------------ */
    /* อีเมล                                                                */
    /* ------------------------------------------------------------------ */
    function letterList(letters) {
      return [...letters].reverse().map((x) => el('details', { className: 'mg-file' }, [
        el('summary', { textContent: `${x.subject || '(ไม่มีเรื่อง)'} จาก ${x.from}` }), el('p', { className: 'letter', textContent: `ถึง ${x.to} เวลา ${x.at}\n\n${x.text || '(ไม่มีข้อความ)'}` }),
      ]));
    }

    function renderMailServer(dev, body) {
      const { mail } = dev.services;
      body.append(serviceToggle('เปิดบริการอีเมล (SMTP พอร์ต 25 และ POP3 พอร์ต 110)', mail, dev), note(WARNING));
      if (mail.on && !dev.ip) body.append(bad('ต้องตั้ง IP ให้ Server ก่อน จึงจะรับส่งอีเมลได้'));
      if (mail.on && !mail.domain) body.append(bad('ยังไม่ได้ตั้งโดเมน Server จึงยังไม่มีผู้รับของตัวเอง'));
      const [form, error] = gridForm([['domain', 'โดเมนของอีเมล', 'a.lab']], 'บันทึก', (v) => {
        const domain = NL.normalName(v.domain);
        if (domain && !Apps.isName(domain)) return 'โดเมนใช้ได้เฉพาะ a-z ตัวเลข ขีดกลาง และจุด (ตัวอย่าง a.lab)';
        mail.domain = domain;
        return save(dev, 'บันทึกแล้ว');
      });
      form.id = 'ap-domain';
      form.elements.domain.value = mail.domain;
      body.append(form, error, title('กล่องจดหมาย'));
      if (mail.users.length) {
        body.append(wideTable(['ที่อยู่', 'รหัส', 'จดหมาย', ''], mail.users.map((x) => [
          `${x.name}@${mail.domain || '?'}`, x.secret, String((dev.mailboxes.get(x.name) || []).length),
          smallButton('ลบ', () => {
            mail.users = mail.users.filter((y) => y !== x);
            save(dev);
          }, true),
        ])));
      } else body.append(plain('ยังไม่มีผู้ใช้'));
      const [add, addError] = gridForm([['name', 'ชื่อผู้ใช้', 'somsri'], ['pass', 'รหัส', 'lab123']], 'เพิ่มผู้ใช้', (v) => {
        const name = v.name.toLowerCase();
        if (!Apps.isUser(name)) return 'ชื่อผู้ใช้ใช้ได้เฉพาะ a-z ตัวเลข จุด และขีด ไม่ต้องใส่ @';
        if (!NL.Mgmt.isToken(v.pass)) return 'รหัสต้องเป็นตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง';
        const others = mail.users.filter((x) => x.name !== name);
        if (others.length >= NL.Mgmt.USER_MAX) return `มีผู้ใช้ได้ไม่เกิน ${NL.Mgmt.USER_MAX} คน`;
        mail.users = [...others, { name, secret: v.pass }];
        return save(dev);
      });
      add.id = 'ap-mailuser';
      body.append(add, addError, note('ส่งข้ามโดเมนได้เมื่อ DNS มีระเบียน MX ของโดเมนปลายทาง และ Server นี้ตั้ง DNS Server ไว้ จดหมายหายเมื่อเปิดแล็บใหม่'));
    }

    let writing = null; // ข้อความที่กำลังเขียน {id, to, subject, text} อยู่ต่อเมื่อหน้าต่างวาดใหม่

    function renderEmail(dev, body) {
      const { email } = dev;
      body.append(note(WARNING));
      const [form, error] = gridForm([['address', 'อีเมลของเครื่องนี้', 'somsri@a.lab'], ['pass', 'รหัส', 'lab123'], ['server', 'Mail Server (ชื่อหรือ IP)', 'mail.a.lab']], 'บันทึกบัญชี', (v) => {
        const mine = v.address ? Apps.address(v.address) : { text: '' };
        if (!mine) return 'ที่อยู่อีเมลไม่ถูกต้อง (ตัวอย่าง somsri@a.lab)';
        if (v.pass && !NL.Mgmt.isToken(v.pass)) return 'รหัสต้องเป็นตัวอักษรอังกฤษหรือตัวเลข ไม่มีช่องว่าง';
        const server = Apps.serverName(v.server);
        if (v.server && !server) return 'Mail Server ต้องเป็นชื่อหรือ IP (ตัวอย่าง mail.a.lab)';
        net.updateDevice(dev.id, { email: { address: mine.text, secret: v.pass, server } });
        toast('บันทึกบัญชีแล้ว', 'ok');
        refresh();
        return '';
      });
      form.id = 'ap-account';
      fill(form, { address: email.address, pass: email.secret, server: email.server });
      body.append(form, error);
      if (sim.emailProblem(dev)) return;

      body.append(title('เขียนจดหมาย'));
      const text = el('textarea', { rows: 3, maxLength: Apps.TEXT_MAX });
      const [write, writeError] = gridForm([['to', 'ถึง', 'somchai@b.lab'], ['subject', 'เรื่อง', 'สวัสดี'], ['text', 'ข้อความ', '', text]], 'ส่งอีเมล', (v) => {
        if (!Apps.address(v.to)) return 'ที่อยู่ผู้รับไม่ถูกต้อง (ตัวอย่าง somchai@b.lab)';
        act(write, async () => {
          const done = await sim.sendMail(dev, v.to, v.subject, v.text);
          if (done.error) return done;
          writing = null;
          return { text: done.relay ? 'Server รับแล้ว กำลังส่งต่อไปอีกโดเมน ถ้าไม่สำเร็จจะมีจดหมายแจ้งกลับ' : 'ส่งแล้ว' };
        });
        return '';
      });
      write.id = 'ap-write';
      write.classList.add('letter-form');
      write.elements.subject.maxLength = Apps.SUBJECT_MAX;
      if (writing && writing.id === dev.id) fill(write, { to: writing.to, subject: writing.subject, text: writing.text });
      write.addEventListener('input', () => {
        writing = { id: dev.id, to: write.elements.to.value, subject: write.elements.subject.value, text: text.value };
      });
      body.append(write, writeError, title('กล่องขาเข้า'));
      const get = smallButton('รับจดหมาย', () => act(get, async () => {
        const box = await sim.fetchMail(dev);
        return box.error ? box : { text: `มีจดหมาย ${box.letters.length} ฉบับ` };
      }));
      get.id = 'ap-fetch';
      body.append(get, ...letterList(dev.letters));
      if (!dev.letters.length) body.append(plain('ยังไม่ได้รับจดหมาย'));
    }

    /** ทำงานที่ต้องรอเครือข่าย  work คืน {text} หรือ {error} */
    async function act(node, work) {
      for (const button of node.matches('button') ? [node] : node.querySelectorAll('button')) button.disabled = true;
      if (sim.mode === 'simulation') toast('ปิดหน้าต่างนี้แล้วกด “ขั้นถัดไป” เพื่อดูข้อมูลเดินทางทีละขั้น');
      const done = await work();
      toast(done.error || done.text, done.error ? 'error' : 'ok');
      refresh();
    }

    /* ------------------------------------------------------------------ */
    /* ดูแพ็กเก็ตตามชั้น                                                      */
    /* ------------------------------------------------------------------ */
    function openPacket(ev) {
      let now = ev;
      let picked = 0;
      const draw = () => {
        const events = sim.events.includes(now) ? sim.events : [now];
        const info = Layers.stack(net, now, events);
        const go = (step) => {
          now = info.path[info.at + step];
          draw();
        };
        const back = smallButton('ช่วงก่อนหน้า', () => go(-1));
        const next = smallButton('ช่วงถัดไป', () => go(1));
        back.disabled = info.at < 1;
        next.disabled = info.at >= info.path.length - 1;
        [back.id, next.id] = ['pk-back', 'pk-next'];
        const layers = [];
        for (let n = 7; n >= 1; n--) {
          const here = info.layers.filter((x) => x.n === n);
          layers.push(...(here.length ? here : [{ n, name: Layers.NAMES[n], about: Layers.ABOUT[n], proto: '', rows: [], read: n <= info.read }]));
        }
        if (!picked || !layers.some((x) => x.n + x.proto === picked && x.proto)) {
          const best = layers.find((x) => x.rows.some((y) => y.was !== undefined)) || layers.find((x) => x.proto);
          picked = best.n + best.proto;
        }
        const chosen = layers.find((x) => x.n + x.proto === picked);
        const changes = (x) => x.rows.filter((y) => y.was !== undefined).length;
        const wire = [...info.layers].reverse().filter((x) => x.bytes);
        const pick = (x, node) => {
          node.addEventListener('click', () => {
            picked = x.n + x.proto;
            draw();
            const again = document.querySelector('#pk-layers [aria-pressed="true"]');
            if (again) again.focus();
          });
          node.setAttribute('aria-pressed', String(x === chosen || (chosen && x.n === chosen.n && x.proto === chosen.proto)));
          return node;
        };
        document.getElementById('td-body').replaceChildren(
          el('div', { className: 'pk-head' }, [
            el('div', {}, [el('strong', { textContent: `${now.from} → ${now.to}` }), el('span', { className: `r-${now.action}`, textContent: actionText[now.action] }), el('span', { className: 'muted', textContent: `ช่วงที่ ${info.at + 1} จาก ${info.path.length}` })]),
            el('div', { className: 'pk-move' }, [back, next]),
          ]),
          el('p', { textContent: now.note }),
          el('div', { className: 'pk-wire', title: 'ลำดับไบต์ที่วิ่งในสาย หัวของชั้นล่างอยู่หน้าสุด' }, wire.map((x) => {
            const node = pick(x, el('button', { type: 'button', className: `l${x.n}` }, [el('strong', { textContent: x.proto }), el('span', { textContent: `${x.bytes} ไบต์` })]));
            node.style.flexGrow = String(Math.max(1, Math.sqrt(x.bytes)));
            return node;
          })),
          el('div', { className: 'pk-body' }, [
            el('div', { className: 'pk-layers', id: 'pk-layers' }, layers.map((x) => {
              const label = [el('b', { textContent: x.n }), el('span', {}, [el('strong', { textContent: x.proto || 'ไม่มีหัวของชั้นนี้' }), el('small', { textContent: x.name })])];
              if (changes(x)) label.push(el('em', { textContent: `เปลี่ยน ${changes(x)}` }));
              const node = el('button', { type: 'button', className: `l${x.n}${x.proto ? '' : ' none'}${x.read ? '' : ' closed'}`, disabled: !x.proto }, label);
              return x.proto ? pick(x, node) : node;
            })),
            el('div', { className: 'pk-fields' }, [
              el('h4', { textContent: `ชั้นที่ ${chosen.n} ${chosen.name}: ${chosen.proto}` }),
              el('p', { className: 'muted', textContent: chosen.about }),
              el('dl', {}, chosen.rows.flatMap((x) => [el('dt', { textContent: x.label }), el('dd', { className: x.was === undefined ? '' : 'changed' }, [x.value, ...(x.was === undefined ? [] : [el('small', { textContent: `เดิม ${x.was}` })])])])),
              ...(chosen.read ? [] : [el('p', { className: 'muted', textContent: `${now.to} ไม่ได้เปิดดูชั้นนี้ เพราะอ่านถึงชั้นที่ ${info.read} ก็พอสำหรับงานของมัน` })]),
            ]),
          ]),
          el('p', { className: 'muted dialog-foot', textContent: `${now.to} อ่านถึงชั้นที่ ${info.read} รวมประมาณ ${info.total} ไบต์ ค่าที่ขึ้นว่าเปลี่ยนคือค่าที่ต่างจากช่วงก่อนหน้า` }),
        );
      };
      showTool('packet', `แพ็กเก็ต ${ev.kind} ตามชั้น OSI`, draw, 'wide');
    }

    /* ------------------------------------------------------------------ */
    /* ชุดทดสอบ                                                             */
    /* ------------------------------------------------------------------ */
    const view = { set: 0, results: null, busy: false, items: null };

    const hosts = () => [...net.devices.values()].filter((d) => NL.isHost(d));
    const goals = (kind) => [...net.devices.values()].filter((d) => (kind === 'ftp' ? d.services : kind === 'mail' ? d.email : d.type !== 'note' && (NL.isHost(d) || NL.hasStack(d))));

    function openSuite() {
      view.results = null;
      view.set = 0;
      showTool('suite', 'ชุดทดสอบ', drawSuite, 'wide');
    }

    function drawSuite() {
      if (!net.tests[view.set]) view.set = 0;
      const set = net.tests[view.set];
      const body = document.getElementById('td-body');
      const parts = [];
      const change = () => {
        view.results = null;
        saveSoon();
        drawSuite();
      };
      const readOnly = isReadOnly();

      if (net.tests.length) {
        const chooser = dropdown(net.tests.map((x, i) => [String(i), `${x.name} (${x.items.length} ข้อ)`]), String(view.set), 'ชุดทดสอบ');
        chooser.id = 'st-set';
        chooser.addEventListener('change', () => {
          view.set = Number(chooser.value);
          view.results = null;
          drawSuite();
        });
        const go = el('button', { type: 'button', className: 'primary', id: 'st-run', textContent: view.busy ? 'กำลังทดสอบ' : 'ทดสอบทั้งชุด', disabled: view.busy || !set.items.length });
        go.addEventListener('click', runAll);
        const drop = smallButton('ลบชุดนี้', () => {
          if (set.items.length && !window.confirm(`ลบชุดทดสอบ “${set.name}” ทั้ง ${set.items.length} ข้อใช่ไหม? ย้อนกลับไม่ได้`)) return;
          net.tests.splice(view.set, 1);
          view.set = 0;
          change();
        }, true);
        drop.disabled = readOnly || view.busy;
        parts.push(el('div', { className: 'st-bar' }, [chooser, go, drop]));
        parts.push(suiteScore(set), suiteTable(set, change, readOnly));
        if (!readOnly) parts.push(...suiteForm(set, change));
      } else parts.push(el('p', { textContent: 'เก็บการทดสอบไว้เป็นชุดแล้วกดครั้งเดียวได้ทุกข้อ ใช้ตรวจซ้ำหลังแก้ค่าว่าของเดิมยังใช้ได้' }));

      if (!readOnly && net.tests.length < Suite.SET_MAX) {
        const [form, error] = gridForm([['name', 'ชื่อชุดใหม่', 'เช่น ทดสอบก่อนส่งงาน']], 'สร้างชุด', (v) => {
          net.tests.push({ name: v.name.slice(0, 40) || `ชุดที่ ${net.tests.length + 1}`, items: [] });
          view.set = net.tests.length - 1;
          change();
          return '';
        });
        form.id = 'st-new';
        parts.push(form, error);
      }
      parts.push(note('ทดสอบในสำเนาของแล็บ จึงไม่กระทบผังที่เปิดอยู่ ชุดทดสอบบันทึกไปกับไฟล์แล็บ แต่ไม่ส่งให้คนอื่นในห้องร่วม'));
      body.replaceChildren(...parts);
    }

    function suiteScore(set) {
      const done = view.results && view.items === set.items ? view.results : [];
      const passed = done.filter((x) => x.pass).length;
      const all = done.length === set.items.length && done.length > 0;
      const line = el('p', { id: 'st-score', className: all && passed === done.length ? 'good-line' : 'muted', textContent: done.length ? `ตรงตามที่คาด ${passed} จาก ${set.items.length} ข้อ${all ? '' : ` (ทดสอบแล้ว ${done.length})`}` : set.items.length ? 'ยังไม่ได้ทดสอบ' : 'ชุดนี้ยังไม่มีข้อ' });
      line.setAttribute('role', 'status');
      return line;
    }

    function suiteTable(set, change, readOnly) {
      if (!set.items.length) return el('div');
      const done = view.results && view.items === set.items ? view.results : [];
      return wideTable(['การทดสอบ', 'คาดว่า', 'ผล', ''], set.items.map((item, i) => {
        const result = done[i];
        const live = smallButton('ลองบนผัง', () => runLive(item));
        const remove = smallButton('ลบ', () => {
          set.items = set.items.filter((x) => x !== item);
          change();
        }, true);
        live.disabled = view.busy;
        remove.disabled = view.busy || readOnly;
        return [
          Suite.label(net, item), item.expect === 'ok' ? 'สำเร็จ' : 'ไม่สำเร็จ',
          result ? el('span', { className: result.pass ? 'st-pass' : 'st-fail', textContent: `${result.pass ? 'ตรง' : 'ไม่ตรง'}: ${result.text}` }) : '-',
          el('div', { className: 'st-actions' }, [live, remove]),
        ];
      }));
    }

    function suiteForm(set, change) {
      if (!hosts().length) return [plain('วาง PC, Laptop หรือ Server บนผังก่อน จึงจะเพิ่มข้อได้')];
      if (set.items.length >= Suite.ITEM_MAX) return [plain(`ชุดหนึ่งมีได้ไม่เกิน ${Suite.ITEM_MAX} ข้อ`)];
      const last = set.items[set.items.length - 1];
      const kind = dropdown(Object.entries(Suite.KINDS).map(([key, x]) => [key, x.label]), last ? last.kind : 'ping', 'ชนิด');
      const from = dropdown(hosts().map((d) => [d.id, d.name]), last && net.devices.has(last.from) ? last.from : hosts()[0].id, 'จากเครื่อง');
      const device = el('select', {});
      device.setAttribute('aria-label', 'ไปที่เครื่อง');
      const [form, error] = gridForm([
        ['kind', 'ชนิด', '', kind], ['from', 'จากเครื่อง', '', from], ['device', 'ไปที่เครื่อง', '', device], ['text', 'ชื่อหรือ IP', 'web.lab'], ['port', 'พอร์ต', '80'],
        ['expect', 'คาดว่า', '', dropdown([['ok', 'สำเร็จ'], ['fail', 'ไม่สำเร็จ (ต้องถูกกัน)']], 'ok', 'คาดว่า')],
      ], 'เพิ่มข้อ', (v) => {
        const byDevice = Suite.KINDS[v.kind].target === 'device';
        const to = byDevice ? v.device : v.text;
        if (!to) return byDevice ? (v.kind === 'mail' ? 'ยังไม่มี PC หรือ Laptop ให้รับอีเมล' : 'ยังไม่มีเครื่องปลายทางที่ใช้ได้') : 'ใส่ชื่อหรือ IP ปลายทาง';
        if (byDevice && to === v.from) return 'ต้นทางกับปลายทางต้องเป็นคนละเครื่อง';
        if (!byDevice && /[\s/]/.test(to)) return 'ใส่เฉพาะชื่อหรือ IP ไม่ต้องมี http:// หรือ /';
        if (v.kind === 'web' && !NL.validPort(v.port || 80)) return 'พอร์ตต้องเป็นเลข 1 ถึง 65535';
        if (v.kind === 'mail' && !(net.devices.get(v.from) || {}).email) return 'ผู้ส่งอีเมลต้องเป็น PC หรือ Laptop';
        set.items = [...set.items, Suite.cleanItem({ ...v, to, port: v.port || 80 })];
        change();
        return '';
      });
      form.id = 'st-add';
      form.elements.text.setAttribute('list', 'st-names');
      const names = el('datalist', { id: 'st-names' }, targets('web').map((value) => el('option', { value })));
      const adjust = () => {
        const byDevice = Suite.KINDS[kind.value].target === 'device';
        const before = device.value;
        device.replaceChildren(...goals(kind.value).filter((d) => d.id !== from.value).map((d) => el('option', { value: d.id, textContent: d.name })));
        if ([...device.options].some((x) => x.value === before)) device.value = before;
        device.closest('label').hidden = !byDevice;
        form.elements.text.closest('label').hidden = byDevice;
        form.elements.port.closest('label').hidden = kind.value !== 'web';
      };
      kind.addEventListener('change', adjust);
      from.addEventListener('change', adjust);
      adjust();
      return [title('เพิ่มข้อ'), form, names, error];
    }

    async function runAll() {
      const set = net.tests[view.set];
      if (!set || view.busy) return;
      Object.assign(view, { busy: true, results: [], items: set.items });
      const redraw = () => {
        const dialog = document.getElementById('tools-dialog');
        if (dialog.open && document.getElementById('st-run')) drawSuite();
      };
      redraw();
      try {
        const done = [];
        await Suite.run(net, set.items, (i, result) => {
          done.push(result);
          if (view.items === set.items) view.results = [...done]; // แก้ชุดระหว่างทดสอบแล้ว ผลเดิมใช้ไม่ได้
          redraw();
        });
      } finally {
        view.busy = false;
        redraw();
      }
    }

    /** ลองข้อเดียวบนผังจริง จะเห็นข้อมูลวิ่งและมีแถวในแผงเหตุการณ์ */
    async function runLive(item) {
      document.getElementById('tools-dialog').close();
      if (sim.mode === 'simulation') toast('กด “ขั้นถัดไป” เพื่อดูข้อมูลเดินทางทีละขั้น');
      const result = await Suite.attempt(sim, item);
      const pass = !result.broken && result.ok === (item.expect === 'ok');
      toast(`${Suite.label(net, item)}: ${result.text} (${pass ? 'ตรง' : 'ไม่ตรง'}ตามที่คาด)`, pass ? 'ok' : 'error');
    }

    return { renderRecords, renderMailServer, renderEmail, openPacket, openSuite };
  };
})();
