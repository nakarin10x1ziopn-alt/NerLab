/*
 * NetLab - หน้าสรุปสำหรับผู้สอน
 * รหัสเข้าใช้ (token) อยู่ใน sessionStorage ปิดแท็บแล้วต้องเข้าใหม่
 */
'use strict';

(function () {
  const TOKEN_KEY = 'netlab.teacher.v1';
  const { NL } = window;
  let custom = [];   // โจทย์ของผู้สอน ตามที่เก็บบนเซิร์ฟเวอร์
  let LESSONS = NL.LESSONS;  // โจทย์ของผู้สอน + บทเรียนในตัว
  const TABS = ['board', 'stuck', 'due', 'lessons', 'rooms', 'classcode', 'backup'];
  let tab = 'board';
  let rules = {};  // คะแนนเต็มและกำหนดส่ง {รหัสบท: {points, due, late}}
  const $ = (id) => document.getElementById(id);
  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let gateAction = 'login';
  let learners = [];
  let timer = null;

  function el(tag, props, children) {
    const node = Object.assign(document.createElement(tag), props || {});
    node.append(...(children || []));
    return node;
  }

  /** ข้อมูลที่ทุกคนในชั้นเรียนอ่านได้ เช่น แล็บและโจทย์ (ผู้สอนใช้ token แทนรหัสชั้นเรียน) */
  async function open(path) {
    let data = null;
    let status = 0;
    try {
      const res = await fetch('/api/' + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
      status = res.status;
      data = await res.json();
    } catch (err) {
      throw new Error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    }
    if (!data.ok) throw Object.assign(new Error(data.error), { status });
    return data;
  }

  async function api(path, options) {
    const { method, body } = options || {};
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch('/api/teacher' + path, { method: method || 'GET', headers, body: body && JSON.stringify(body) });
    } catch (err) {
      throw new Error('ติดต่อเซิร์ฟเวอร์ไม่ได้');
    }
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.ok) return data;
    throw Object.assign(new Error((data && data.error) || 'เซิร์ฟเวอร์ตอบกลับผิดพลาด'), { status: res.status });
  }

  function setToken(value) {
    token = value;
    if (value) sessionStorage.setItem(TOKEN_KEY, value);
    else sessionStorage.removeItem(TOKEN_KEY);
  }

  /* ---------- หน้าใส่รหัส ---------- */
  function showGate(action, text, needsCode) {
    gateAction = action;
    $('gate-code').hidden = $('gate-code-label').hidden = !needsCode;
    $('gate-code').required = Boolean(needsCode);
    $('gate-code').value = '';
    clearInterval(timer);
    if ($('detail').open) $('detail').close();
    for (const id of [...TABS, 'status', 'teacher-actions', 'teacher-tabs']) $(id).hidden = true;
    $('gate').hidden = false;
    $('gate-title').textContent = { setup: 'ตั้งรหัสผู้สอน', login: 'เข้าใช้หน้าผู้สอน', password: 'เปลี่ยนรหัสผู้สอน' }[action];
    $('gate-submit').textContent = { setup: 'ตั้งรหัส', login: 'เข้าใช้', password: 'บันทึกรหัสใหม่' }[action];
    $('gate-password').autocomplete = action === 'login' ? 'current-password' : 'new-password';
    $('gate-cancel').hidden = action !== 'password';
    $('gate-form').hidden = false;
    $('gate-text').textContent = text;
    $('gate-error').textContent = '';
    $('gate-password').value = '';
    $('gate-password').focus();
  }

  async function start() {
    if (token) {
      await openBoard();
      return;
    }
    try {
      const info = await api('');
      if (info.configured) showGate('login', 'ใส่รหัสที่ตั้งไว้บนเซิร์ฟเวอร์นี้');
      else {
        showGate('setup', 'ยังไม่ได้ตั้งรหัส ใช้อย่างน้อย 6 ตัว', info.needsCode);
        if (!info.canSetup) {
          $('gate-form').hidden = true;
          $('gate-text').textContent = 'ยังไม่ได้ตั้งรหัส ให้เปิดหน้านี้ผ่าน http://localhost บนเครื่องที่รันเซิร์ฟเวอร์ แล้วตั้งรหัสครั้งแรกที่นั่น';
        }
      }
    } catch (err) {
      showGate('login', '');
      $('gate-error').textContent = err.message;
    }
  }

  $('gate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submit = $('gate-submit');
    submit.disabled = true;
    $('gate-error').textContent = '';
    try {
      const data = await api('/' + gateAction, { method: 'POST', body: { password: $('gate-password').value, ...(gateAction === 'setup' ? { setupCode: $('gate-code').value } : {}) } });
      setToken(data.token);
      await openBoard();
    } catch (err) {
      $('gate-error').textContent = err.message;
      $('gate-password').select();
    } finally {
      submit.disabled = false;
    }
  });
  $('gate-cancel').addEventListener('click', openBoard);

  /* ---------- ตารางความคืบหน้า ---------- */
  async function openBoard() {
    $('gate').hidden = true;
    $('gate-password').value = '';
    $('gate-code').value = '';
    try {
      const info = await api('/class');
      if (info.online && !info.code) tab = 'classcode'; // ผู้เรียนยังเข้าไม่ได้จนกว่าจะตั้ง
    } catch (err) {
      // refresh ใน showTab จัดการเรื่องหมดเวลาหรือเซิร์ฟเวอร์ไม่ตอบ
    }
    for (const id of ['status', 'teacher-actions', 'teacher-tabs']) $(id).hidden = false;
    clearInterval(timer);
    timer = setInterval(refresh, 30000);
    await showTab(tab);
  }

  async function showTab(name) {
    tab = name;
    for (const id of TABS) $(id).hidden = id !== name;
    for (const button of $('teacher-tabs').children) button.classList.toggle('active', button.dataset.tab === name);
    $('t-csv').hidden = name !== 'board';
    await refresh();
    if (name === 'lessons' && !editing) editLesson(null);
  }

  async function refresh() {
    try {
      custom = (await open('lessons')).lessons;
      LESSONS = [...custom.map(NL.customLesson), ...NL.LESSONS];
      rules = (await open('assignments')).lessons;
      if (tab === 'board' || tab === 'stuck') {
        learners = (await api('/learners')).learners;
        if (tab === 'board') render();
        else renderStuck();
      } else if (tab === 'due') {
        if (!draft) renderDue();
      } else if (tab === 'classcode') {
        renderClass(await api('/class'));
      } else if (tab === 'backup') {
        renderCounts((await api('/data')).counts);
      } else if (tab === 'rooms') {
        rooms = (await api('/rooms')).rooms;
        renderRooms();
      } else {
        labs = (await open('labs')).labs;
        renderLessons();
      }
      $('status').textContent = 'อัปเดตล่าสุด ' + new Date().toLocaleTimeString('th-TH');
    } catch (err) {
      if (err.status === 401) {
        setToken('');
        showGate('login', 'หมดเวลาเข้าใช้ หรือเซิร์ฟเวอร์เพิ่งเปิดใหม่ ใส่รหัสอีกครั้ง');
      } else $('status').textContent = err.message;
    }
  }

  const shortName = (x) => (x.custom ? 'ครู' + (LESSONS.indexOf(x) + 1) : NL.LESSONS.indexOf(x) + 1);
  const scored = () => LESSONS.filter((x) => rules[x.id]);
  const score = (learner, lesson) => NL.scoreOf(rules[lesson.id], learner.done.includes(lesson.id), learner.passed[lesson.id]);
  const total = (learner) => Math.round(scored().reduce((sum, x) => sum + score(learner, x).points, 0) * 100) / 100;
  const maximum = () => scored().reduce((sum, x) => sum + rules[x.id].points, 0);
  const shortTime = (ms) => (ms ? new Date(ms).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : 'ไม่ทราบเวลา');
  const passed = (learner) => LESSONS.filter((x) => learner.done.includes(x.id)).length;
  const when = (learner) => (learner.updated ? new Date(learner.updated).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-');

  function change(learner, method, question) {
    const button = el('button', { type: 'button', textContent: method === 'DELETE' ? 'ลบ' : 'รีเซ็ต', className: method === 'DELETE' ? 'danger' : '' });
    button.disabled = Boolean(learner.broken);
    button.addEventListener('click', async () => {
      if (!window.confirm(question)) return;
      button.disabled = true;
      try {
        await api('/learners/' + encodeURIComponent(learner.name), { method });
        await refresh();
      } catch (err) {
        $('status').textContent = err.message;
        button.disabled = false;
      }
    });
    return button;
  }

  /** สถานะของผู้เรียนหนึ่งคนในหนึ่งบท */
  function progress(learner, lesson) {
    const tried = learner.tries[lesson.id];
    if (learner.done.includes(lesson.id)) {
      const { late } = score(learner, lesson);
      return { mark: late ? 'ช้า' : '✓', style: late ? 'late' : 'yes', text: late ? 'ผ่านหลังกำหนดส่ง' : 'ผ่าน' };
    }
    if (tried && tried.n) return { mark: String(tried.n), style: 'try', text: `ตรวจแล้ว ${tried.n} ครั้ง ยังไม่ผ่าน` };
    if (tried) return { mark: '○', style: 'no', text: 'เปิดบทแล้ว ยังไม่กดตรวจ' };
    return { mark: '·', style: 'no', text: 'ยังไม่ผ่าน' };
  }

  function progressCell(learner, lesson) {
    const { mark, style, text } = progress(learner, lesson);
    if (mark === '·') {
      const empty = el('td', { className: style, textContent: mark, title: lesson.title });
      empty.setAttribute('aria-label', `${lesson.title}: ${text}`);
      return empty;
    }
    const button = el('button', { type: 'button', className: 'cell', textContent: mark, title: `${lesson.title}: ${text}` });
    button.setAttribute('aria-label', `${learner.name} ${lesson.title}: ${text}`);
    button.addEventListener('click', () => showDetail(learner, lesson));
    return el('td', { className: style }, [button]);
  }

  function showDetail(learner, lesson) {
    const tried = learner.tries[lesson.id];
    const done = learner.done.includes(lesson.id);
    const rule = rules[lesson.id];
    const rows = [['บท', lesson.title], ['สถานะ', progress(learner, lesson).text]];
    if (done) rows.push(['ผ่านเมื่อ', shortTime(learner.passed[lesson.id])]);
    if (rule) {
      rows.push(['คะแนน', `${score(learner, lesson).points} จาก ${rule.points}`]);
      if (rule.due) rows.push(['กำหนดส่ง', shortTime(rule.due)]);
    }
    if (tried) {
      rows.push(['เปิดบทครั้งแรก', shortTime(tried.opened)], ['กดตรวจ', `${tried.n} ครั้ง`], ['เปิดคำใบ้', `${tried.hints} จาก ${lesson.hints.length} ข้อ`]);
      if (!done) rows.push(['ล่าสุด', shortTime(tried.at)]);
      if (!done && tried.miss.length) rows.push(['ยังขาด', el('ul', {}, tried.miss.map((text) => el('li', { textContent: text })))]);
    }
    $('detail-title').textContent = learner.name;
    $('detail-body').replaceChildren(el('dl', {}, rows.flatMap(([name, value]) => [el('dt', { textContent: name }), el('dd', {}, [value])])));
    $('detail').showModal();
  }
  $('detail-close').addEventListener('click', () => $('detail').close());

  /* ---------- จุดที่ติด ---------- */
  function renderStuck() {
    const groups = LESSONS.map((lesson) => {
      const people = learners.filter((x) => !x.done.includes(lesson.id) && x.tries[lesson.id] && x.tries[lesson.id].n);
      const missing = new Map(); // ข้อความของข้อ -> ผู้เรียนที่ยังไม่ผ่านข้อนั้น
      for (const learner of people) {
        for (const text of learner.tries[lesson.id].miss) missing.set(text, [...(missing.get(text) || []), learner]);
      }
      return { lesson, people, missing: [...missing].sort((a, b) => b[1].length - a[1].length) };
    }).filter((x) => x.missing.length).sort((a, b) => b.people.length - a.people.length);
    $('s-empty').hidden = groups.length > 0;
    $('s-rows').replaceChildren(...groups.flatMap(({ lesson, people, missing }) => missing.map(([text, names], i) => {
      const buttons = [...names].sort((a, b) => b.tries[lesson.id].n - a.tries[lesson.id].n).map((learner) => {
        const button = el('button', { type: 'button', textContent: `${learner.name} (${learner.tries[lesson.id].n} ครั้ง)` });
        button.addEventListener('click', () => showDetail(learner, lesson));
        return button;
      });
      return el('tr', {}, [
        ...(i ? [] : [el('td', { className: 'who', rowSpan: missing.length, textContent: `${shortName(lesson)}. ${lesson.title} (ติด ${people.length} คน)` })]),
        el('td', { className: 'left', textContent: text }),
        el('td', { textContent: names.length }),
        el('td', {}, [el('div', { className: 'names' }, buttons)]),
      ]);
    })));
  }

  /* ---------- คะแนนและกำหนดส่ง ---------- */
  let draft = null; // ค่าที่แก้แล้วแต่ยังไม่บันทึก การอัปเดตอัตโนมัติจะไม่ทับ
  const toLocalInput = (ms) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

  function renderDue() {
    const shown = draft || rules;
    $('d-save').disabled = $('d-undo').disabled = !draft;
    $('d-state').textContent = draft ? 'มีการแก้ที่ยังไม่บันทึก' : '';
    $('d-rows').replaceChildren(...LESSONS.map((lesson) => {
      const rule = { points: 0, due: 0, late: 50, ...shown[lesson.id] };
      const field = (props, label, read) => {
        const input = el('input', props);
        input.setAttribute('aria-label', `${label} ${lesson.title}`);
        input.addEventListener('input', () => {
          draft = draft || JSON.parse(JSON.stringify(rules));
          read(input);
          draft[lesson.id] = rule;
          $('d-save').disabled = $('d-undo').disabled = false;
          $('d-state').textContent = 'มีการแก้ที่ยังไม่บันทึก';
        });
        return el('td', {}, [input]);
      };
      return el('tr', {}, [
        el('td', { className: 'who', textContent: `${shortName(lesson)}. ${lesson.title}` }),
        field({ type: 'number', min: 0, max: 1000, step: 1, required: true, value: rule.points }, 'คะแนนเต็ม', (x) => { rule.points = Number(x.value); }),
        field({ type: 'datetime-local', max: '2999-12-31T23:59', value: toLocalInput(rule.due) }, 'กำหนดส่ง', (x) => { rule.due = x.value ? new Date(x.value).getTime() : 0; }),
        field({ type: 'number', min: 0, max: 100, step: 1, required: true, value: rule.late }, 'เปอร์เซ็นต์คะแนนเมื่อส่งช้า', (x) => { rule.late = Number(x.value); }),
      ]);
    }));
  }

  $('d-undo').addEventListener('click', () => {
    draft = null;
    renderDue();
  });
  $('d-save').addEventListener('click', async () => {
    const wrong = $('d-rows').querySelector('input:invalid');
    if (wrong) {
      wrong.reportValidity();
      return;
    }
    const known = new Set(LESSONS.map((x) => x.id));
    const wanted = Object.fromEntries(Object.entries(draft).filter(([id, x]) => known.has(id) && (x.points || x.due)));
    $('d-save').disabled = true;
    try {
      await api('/assignments', { method: 'POST', body: { lessons: wanted } });
      rules = wanted;
      draft = null;
      renderDue();
      $('d-state').textContent = 'บันทึกแล้ว ผู้เรียนจะเห็นเมื่อเปิดหน้าต่าง “บทเรียน”';
    } catch (err) {
      $('d-state').textContent = err.message;
      $('d-save').disabled = false;
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (draft) e.preventDefault();
  });

  function render() {
    $('head').replaceChildren(
      el('th', { className: 'who', textContent: 'ผู้เรียน' }),
      el('th', { textContent: 'ผ่าน' }),
      ...(scored().length ? [el('th', { textContent: 'คะแนน' })] : []),
      ...LESSONS.map((x) => el('th', { textContent: shortName(x), title: x.title })),
      el('th', { textContent: 'ล่าสุด' }),
      el('th')
    );
    const word = $('search').value.trim().toLowerCase();
    const shown = learners.filter((x) => x.name.toLowerCase().includes(word));
    $('rows').replaceChildren(...shown.map((learner) => el('tr', {}, [
      el('td', { className: 'who', textContent: learner.name, title: learner.name }),
      el('td', { className: 'count', textContent: learner.broken ? 'ไฟล์เสียหาย' : `${passed(learner)}/${LESSONS.length}` }),
      ...(scored().length ? [el('td', { className: 'count', textContent: learner.broken ? '-' : `${total(learner)}/${maximum()}` })] : []),
      ...LESSONS.map((x) => progressCell(learner, x)),
      el('td', { textContent: when(learner) }),
      el('td', {}, [
        change(learner, 'POST', `ล้างความคืบหน้าทั้งหมดของ “${learner.name}” ใช่ไหม? กู้คืนไม่ได้`),
        change(learner, 'DELETE', `ลบ “${learner.name}” และความคืบหน้าทั้งหมดใช่ไหม? กู้คืนไม่ได้`),
      ]),
    ])));
    const finished = learners.filter((x) => passed(x) === LESSONS.length).length;
    $('summary').textContent = `ผู้เรียน ${learners.length} คน ผ่านครบ ${LESSONS.length} บท ${finished} คน`;
    $('board-empty').hidden = shown.length > 0;
    $('board-empty').textContent = learners.length ? 'ไม่พบชื่อที่ค้นหา' : 'ยังไม่มีผู้เรียน ชื่อจะขึ้นเมื่อมีคนใส่ชื่อในหน้าต่าง “บทเรียน”';
  }

  function exportCsv() {
    // ขึ้นต้นด้วย - อาจถูก Excel อ่านเป็นสูตร จึงใส่ ' นำหน้า
    const cell = (value) => `"${String(value).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
    const lines = [
      ['ผู้เรียน', 'ผ่าน', 'คะแนน', 'คะแนนเต็ม', ...LESSONS.map((x) => `${shortName(x)}. ${x.title}`), ...scored().map((x) => `คะแนน ${shortName(x)}`), ...scored().map((x) => `ส่งช้า ${shortName(x)}`), 'ล่าสุด'],
      ...learners.map((x) => [
        x.name, passed(x), total(x), maximum(), ...LESSONS.map((l) => (x.done.includes(l.id) ? 1 : 0)),
        ...scored().map((l) => score(x, l).points), ...scored().map((l) => (score(x, l).late ? 1 : 0)), x.updated,
      ]),
    ];
    download(new Blob(['\ufeff' + lines.map((line) => line.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'netlab-learners.csv');
  }

  function download(blob, name) {
    const link = el('a', { href: URL.createObjectURL(blob), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  /* ---------- โจทย์ ---------- */
  let labs = [];
  let editing = null;  // {id, lab, checks}
  const TYPE_NAMES = Object.entries(NL.DEVICE_TYPES).filter(([key]) => key !== 'note').map(([key, x]) => [key, x.label]);

  function select(options, value, label, onChange) {
    const node = el('select', {}, options.map(([key, text]) => el('option', { value: key, textContent: text })));
    if (options.some(([key]) => key === String(value))) node.value = String(value);
    node.setAttribute('aria-label', label);
    node.addEventListener('change', () => onChange(node.value));
    return node;
  }

  function renderLessons() {
    $('l-list').replaceChildren(...custom.map((lesson) => {
      const edit = el('button', { type: 'button', textContent: 'แก้' });
      const remove = el('button', { type: 'button', textContent: 'ลบ', className: 'danger' });
      edit.addEventListener('click', () => editLesson(lesson));
      remove.addEventListener('click', async () => {
        if (!window.confirm(`ลบโจทย์ “${lesson.title}” ใช่ไหม? กู้คืนไม่ได้`)) return;
        try {
          await api('/lessons/' + lesson.id, { method: 'DELETE' });
          if (editing && editing.id === lesson.id) editLesson(null);
          await refresh();
        } catch (err) {
          $('status').textContent = err.message;
        }
      });
      return el('div', { className: 'lesson-item' }, [
        el('div', {}, [lesson.title, el('small', { textContent: `${lesson.checks.length} เงื่อนไข` })]), edit, remove,
      ]);
    }));
    if (!custom.length) $('l-list').append(el('p', { className: 'muted', textContent: 'ยังไม่มีโจทย์ กรอกแบบฟอร์มเพื่อสร้างข้อแรก' }));
    if (editing) renderLabChoice();
  }

  function renderLabChoice() {
    const now = $('l-lab').value;
    const options = [...(editing.id ? [['', 'ใช้แล็บเดิมของโจทย์นี้']] : [['', 'เลือกแล็บ']]), ...labs.map((x) => ['lab:' + x.name, x.name])];
    $('l-lab').replaceChildren(...options.map(([key, text]) => el('option', { value: key, textContent: text })));
    if (options.some(([key]) => key === now)) $('l-lab').value = now;
  }

  function editLesson(lesson) {
    editing = {
      id: lesson ? lesson.id : '',
      lab: lesson ? lesson.lab : null,
      checks: lesson ? JSON.parse(JSON.stringify(lesson.checks)) : [{ type: 'ping' }],
    };
    $('l-heading').textContent = lesson ? 'แก้โจทย์' : 'สร้างโจทย์ใหม่';
    $('l-title').value = lesson ? lesson.title : '';
    $('l-goal').value = lesson ? lesson.goal : '';
    $('l-hints').value = lesson ? lesson.hints.join('\n') : '';
    $('l-error').textContent = '';
    $('l-lab').value = '';
    renderLabChoice();
    $('l-lab').value = '';
    renderChecks();
  }

  function renderChecks() {
    const devices = editing.lab ? editing.lab.devices : [];
    const hosts = devices.filter((d) => NL.isHost(d)).map((d) => [d.id, d.name]);
    $('l-add').disabled = editing.checks.length >= 12;
    $('l-checks').replaceChildren(...editing.checks.map((check, index) => {
      const line = el('div', { className: 'check-line' }, [
        select(Object.entries(NL.CHECKS).map(([key, x]) => [key, x.label]), check.type, `ชนิดของเงื่อนไข ${index + 1}`, (type) => {
          editing.checks[index] = { a: check.a, b: check.b, type };
          renderChecks();
        }),
      ]);
      for (const field of NL.CHECKS[check.type].fields) {
        if (field === 'a' || field === 'b') {
          if (!hosts.length) {
            line.append(el('span', { className: 'muted', textContent: field === 'a' ? 'เลือกแล็บเริ่มต้นก่อน' : '' }));
            continue;
          }
          if (!hosts.some(([id]) => id === check[field])) check[field] = (hosts[field === 'b' ? 1 : 0] || hosts[0])[0];
          if (field === 'b') line.append('ไป');
          line.append(select(hosts, check[field], field === 'a' ? 'เครื่องต้นทาง' : 'เครื่องปลายทาง', (id) => {
            check[field] = id;
          }));
        } else if (field === 'kind') {
          check.kind = check.kind || 'switch';
          line.append(select(TYPE_NAMES, check.kind, 'ชนิดอุปกรณ์', (kind) => {
            check.kind = kind;
          }));
        } else {
          if (check[field] === undefined) check[field] = field === 'port' ? 80 : 1;
          const input = el('input', { type: 'number', value: check[field], min: field === 'port' ? 1 : 0, max: field === 'port' ? 65535 : 100 });
          input.setAttribute('aria-label', field === 'port' ? 'พอร์ต' : 'จำนวน');
          input.addEventListener('input', () => {
            check[field] = Number(input.value);
          });
          line.append(field === 'port' ? 'พอร์ต' : 'จำนวน', input);
        }
      }
      const remove = el('button', { type: 'button', textContent: 'ลบ', className: 'danger', disabled: editing.checks.length === 1 });
      remove.addEventListener('click', () => {
        editing.checks.splice(index, 1);
        renderChecks();
      });
      line.append(remove);
      return el('li', {}, [line]);
    }));
  }

  $('l-new').addEventListener('click', () => {
    editLesson(null);
    $('l-title').focus();
  });
  $('l-add').addEventListener('click', () => {
    editing.checks.push({ type: 'ping' });
    renderChecks();
  });
  $('l-lab').addEventListener('change', async () => {
    const name = $('l-lab').value.slice('lab:'.length);
    const target = editing;
    $('l-error').textContent = '';
    try {
      const saved = custom.find((x) => x.id === target.id);
      const lab = name ? (await open('labs/' + encodeURIComponent(name))).lab : saved ? saved.lab : null;
      if (target !== editing) return;
      target.lab = lab;
      renderChecks();
    } catch (err) {
      $('l-error').textContent = err.message;
    }
  });
  $('l-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('l-error').textContent = '';
    if (!editing.lab) {
      $('l-error').textContent = 'เลือกแล็บเริ่มต้นก่อน';
      return;
    }
    const lesson = {
      id: editing.id,
      title: $('l-title').value.trim(),
      goal: $('l-goal').value.trim(),
      hints: $('l-hints').value.split('\n').map((x) => x.trim()).filter(Boolean),
      lab: editing.lab,
      checks: editing.checks,
    };
    $('l-save').disabled = true;
    try {
      // ลองตรวจกับแล็บเริ่มต้น ถ้าผ่านหมดตั้งแต่แรกแปลว่าโจทย์ไม่มีอะไรให้ทำ
      const results = await checkLab(NL.customLesson(lesson), lesson.lab);
      if (results.every((x) => x.ok) && !window.confirm('แล็บเริ่มต้นผ่านทุกเงื่อนไขอยู่แล้ว ผู้เรียนจะไม่ต้องทำอะไรเลย บันทึกต่อไหม?')) return;
      await api('/lessons', { method: 'POST', body: lesson });
      editLesson(null);
      await refresh();
      $('status').textContent = `บันทึกโจทย์ “${lesson.title}” แล้ว`;
    } catch (err) {
      $('l-error').textContent = err.message;
    } finally {
      $('l-save').disabled = false;
    }
  });

  /** ตรวจแล็บกับบทเรียนในหน้านี้ ไม่กระทบแล็บของผู้เรียน */
  function checkLab(lesson, lab) {
    const net = new NL.Network();
    net.load(JSON.parse(JSON.stringify(lab)));
    return NL.checkLesson(lesson, net);
  }

  /* ---------- ห้อง ---------- */
  let rooms = [];
  const verdicts = new Map(); // ชื่อห้อง -> ผลตรวจล่าสุด

  const chosenRooms = new Set(); // ห้องที่ติ๊กไว้เพื่อแจกโจทย์

  function renderRooms() {
    const giving = $('a-lesson').value;
    $('a-lesson').replaceChildren(...LESSONS.map((x) => el('option', { value: x.id, textContent: `${shortName(x)}. ${x.title}` })));
    if (LESSONS.some((x) => x.id === giving)) $('a-lesson').value = giving;
    for (const name of chosenRooms) if (!rooms.some((x) => x.name === name)) chosenRooms.delete(name);
    const chosen = $('r-lesson').value;
    $('r-lesson').replaceChildren(
      el('option', { value: '', textContent: 'บทที่แต่ละห้องทำอยู่' }),
      ...LESSONS.map((x) => el('option', { value: x.id, textContent: `${shortName(x)}. ${x.title}` }))
    );
    if (LESSONS.some((x) => x.id === chosen)) $('r-lesson').value = chosen;
    $('r-empty').hidden = rooms.length > 0;
    $('r-rows').replaceChildren(...rooms.map((room) => {
      const lesson = LESSONS.find((x) => x.id === room.lesson) || NL.faultLesson(room.lesson);
      const verdict = verdicts.get(room.name);
      const view = el('a', { href: 'index.html#watch=' + encodeURIComponent(room.name), target: '_blank', rel: 'noopener', textContent: 'เปิดดู' });
      const tick = el('input', { type: 'checkbox', checked: chosenRooms.has(room.name) });
      tick.addEventListener('change', () => (tick.checked ? chosenRooms.add(room.name) : chosenRooms.delete(room.name)));
      return el('tr', {}, [
        el('td', { className: 'who', title: room.name }, [el('label', {}, [tick, el('span', { textContent: room.name })])]),
        el('td', { className: 'left', textContent: room.members.join(', ') || '-' }),
        el('td', { className: 'left', textContent: lesson ? (lesson.fault ? `หาจุดเสีย: ${lesson.title}` : lesson.title) : '-' }),
        el('td', { textContent: room.lab.devices.length }),
        el('td', { className: verdict && verdict.done ? 'left yes' : 'left', textContent: verdict ? verdict.text : '-' }),
        el('td', {}, [view]),
      ]);
    }));
  }

  $('a-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const result = $('a-result');
    const typed = $('a-new').value.split(/[,\n]/).map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
    $('a-send').disabled = true;
    try {
      await refresh(); // รายชื่อห้องล่าสุด เพื่อเตือนให้ตรงว่าห้องไหนจะถูกแทนที่
      const names = new Map([...chosenRooms, ...typed].map((name) => [name.toLowerCase(), name]));
      if (!names.size) {
        result.textContent = 'ติ๊กห้องในตาราง หรือพิมพ์ชื่อห้องใหม่ก่อน';
        return;
      }
      const lesson = LESSONS.find((x) => x.id === $('a-lesson').value);
      const used = rooms.filter((x) => names.has(x.name.toLowerCase()) && x.lab.devices.length);
      if (used.length && !window.confirm(`แล็บที่ทำอยู่ใน ${used.length} ห้อง (${used.map((x) => x.name).join(', ')}) จะถูกแทนที่ด้วยโจทย์ “${lesson.title}”\n\nแล็บเดิมจะอยู่ในถังขยะของหน้าต่าง “บันทึก / เปิด” แจกต่อไหม?`)) return;
      const net = new NL.Network();
      net.load(lesson.lab());
      const ops = NL.Collab.diff({ devices: new Map(), links: new Map() }, NL.Collab.stateOf(net));
      const { results } = await api('/rooms', { method: 'POST', body: { rooms: [...names.values()], lesson: lesson.id, ops } });
      const failed = results.filter((x) => x.error);
      for (const x of results) verdicts.delete(x.name);
      chosenRooms.clear();
      $('a-new').value = failed.map((x) => x.name).join(', ');
      result.textContent = [
        ...(results.length > failed.length ? [`แจก “${lesson.title}” ให้ ${results.length - failed.length} ห้องแล้ว`] : []),
        ...failed.map((x) => `“${x.name}” ไม่สำเร็จ: ${x.error}`),
      ].join(' / ');
      await refresh();
    } catch (err) {
      result.textContent = err.message;
    } finally {
      $('a-send').disabled = false;
    }
  });

  /* ---------- รหัสชั้นเรียน ---------- */
  let classInfo = null;

  function renderClass(info) {
    const typing = classInfo && $('c-code').value !== classInfo.code; // กำลังพิมพ์รหัสใหม่อยู่ ห้ามทับ
    classInfo = info;
    if (!typing) $('c-code').value = info.code;
    $('c-state').textContent = info.code
      ? `ใช้รหัสอยู่ บอกรหัสนี้กับผู้เรียน: ${info.code}`
      : info.online ? 'ยังไม่ได้ตั้งรหัส ผู้เรียนจึงยังใช้ข้อมูลบนเซิร์ฟเวอร์ไม่ได้' : 'ไม่ได้ใช้รหัส ทุกเครื่องที่เปิดเว็บนี้ได้ดู แก้ และลบแล็บได้';
    $('c-note').textContent = `ผู้เรียนใส่ครั้งเดียวต่อเบราว์เซอร์ พิมพ์เล็กหรือใหญ่ก็ได้ ถ้าเปลี่ยนรหัส ทุกคนต้องใส่ใหม่${info.online ? ' เซิร์ฟเวอร์นี้อยู่บนอินเทอร์เน็ต จึงปิดการใช้รหัสไม่ได้' : ''}`;
    $('c-off').hidden = info.online || !info.code;
  }

  async function saveClass(code, text) {
    $('c-save').disabled = $('c-off').disabled = true;
    $('c-result').textContent = '';
    try {
      const info = await api('/class', { method: 'POST', body: { code } });
      classInfo = null;
      renderClass(info);
      $('c-result').textContent = text;
    } catch (err) {
      $('c-result').textContent = err.message;
      if (err.status === 401) await refresh();
    } finally {
      $('c-save').disabled = $('c-off').disabled = false;
    }
  }

  $('c-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('c-code').value.trim();
    if (classInfo && classInfo.code && code !== classInfo.code && !window.confirm('เปลี่ยนรหัสชั้นเรียนใช่ไหม? ผู้เรียนทุกคนต้องใส่รหัสใหม่')) return;
    saveClass(code, 'บันทึกรหัสแล้ว');
  });
  $('c-off').addEventListener('click', () => {
    if (window.confirm('ปิดการใช้รหัสใช่ไหม? ทุกเครื่องที่เปิดเว็บนี้ได้จะดู แก้ และลบแล็บได้')) saveClass('', 'ปิดการใช้รหัสแล้ว');
  });
  $('c-random').addEventListener('click', () => {
    const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // ไม่มีตัวที่อ่านสับสน เช่น 0 o 1 l i
    const pick = () => {
      let value;
      do [value] = crypto.getRandomValues(new Uint8Array(1)); while (value >= letters.length * 8);
      return letters[value % letters.length];
    };
    $('c-code').value = Array.from({ length: 8 }, pick).join('');
  });

  /* ---------- สำรองข้อมูล ---------- */
  const KINDS = [['learners', 'ผู้เรียน', 'คน'], ['labs', 'แล็บ', 'รายการ'], ['lessons', 'โจทย์', 'ข้อ'], ['rooms', 'ห้อง', 'ห้อง'], ['trash', 'ถังขยะ', 'รายการ']];
  const countText = (counts) => KINDS.map(([key, name, unit]) => `${name} ${counts[key]} ${unit}`).join(', ');

  function renderCounts(counts) {
    $('b-counts').textContent = `ตอนนี้มี ${countText(counts)} รวมคะแนนและกำหนดส่ง`;
  }

  $('b-save').addEventListener('click', async () => {
    $('b-save').disabled = true;
    $('b-result').textContent = 'กำลังเตรียมไฟล์';
    try {
      const res = await fetch('/api/teacher/backup', { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'สำรองข้อมูลไม่สำเร็จ');
      const now = new Date();
      const stamp = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
      download(await res.blob(), `netlab-backup-${stamp}.zip`);
      $('b-result').textContent = `ดาวน์โหลด netlab-backup-${stamp}.zip แล้ว`;
    } catch (err) {
      $('b-result').textContent = err instanceof TypeError ? 'ติดต่อเซิร์ฟเวอร์ไม่ได้' : err.message;
    } finally {
      $('b-save').disabled = false;
    }
  });
  $('b-file').addEventListener('change', () => {
    $('b-restore').disabled = !$('b-file').files.length;
  });
  $('b-restore').addEventListener('click', async () => {
    const file = $('b-file').files[0];
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) {
      $('b-result').textContent = 'ไฟล์สำรองต้องไม่เกิน 100 MB';
      return;
    }
    if (!window.confirm(`กู้คืนจาก “${file.name}” ใช่ไหม?\n\nข้อมูลที่ชื่อเดียวกันจะกลับเป็นของในไฟล์ รวมทั้งห้องที่มีคนกำลังทำอยู่`)) return;
    $('b-restore').disabled = true;
    $('b-result').textContent = 'กำลังกู้คืน';
    try {
      const res = await fetch('/api/teacher/restore', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/zip' }, body: file });
      const data = await res.json().catch(() => ({}));
      if (!data.ok) throw new Error(data.error || 'กู้คืนไม่สำเร็จ');
      const skipped = data.skipped.length ? ` ข้ามไฟล์ที่ใช้ไม่ได้ ${data.skipped.length} ไฟล์: ${data.skipped.slice(0, 5).join(', ')}` : '';
      $('b-result').textContent = `กู้คืนแล้ว ${countText(data.counts)}${skipped} (สำเนาก่อนกู้คืน: data/backups/${data.snapshot})`;
      draft = null;
      await refresh();
    } catch (err) {
      $('b-result').textContent = err instanceof TypeError ? 'ติดต่อเซิร์ฟเวอร์ไม่ได้' : err.message;
    } finally {
      $('b-restore').disabled = false;
    }
  });

  $('r-check').addEventListener('click', async () => {
    $('r-check').disabled = true;
    try {
      await refresh();
      const wanted = $('r-lesson').value;
      for (const room of rooms) {
        const lesson = LESSONS.find((x) => x.id === (wanted || room.lesson)) || NL.faultLesson(room.lesson);
        if (!lesson) {
          verdicts.set(room.name, { text: 'ไม่ได้เปิดบทเรียน' });
          continue;
        }
        const results = await checkLab(lesson, room.lab);
        const missing = results.filter((x) => !x.ok).map((x) => x.text);
        verdicts.set(room.name, { done: !missing.length, text: missing.length ? `ผ่าน ${results.length - missing.length}/${results.length} ยังขาด: ${missing.join(', ')}` : `ผ่านครบ ${results.length} ข้อ` });
      }
      renderRooms();
    } finally {
      $('r-check').disabled = false;
    }
  });

  for (const button of $('teacher-tabs').children) button.addEventListener('click', () => showTab(button.dataset.tab));
  $('search').addEventListener('input', render);
  $('t-refresh').addEventListener('click', refresh);
  $('t-csv').addEventListener('click', exportCsv);
  $('t-password').addEventListener('click', () => showGate('password', 'ใช้อย่างน้อย 6 ตัว เครื่องอื่นที่เข้าใช้อยู่จะต้องใส่รหัสใหม่'));
  $('t-logout').addEventListener('click', () => {
    setToken('');
    start();
  });

  start();
})();
