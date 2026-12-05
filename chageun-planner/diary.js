/* =========================================================
   차근 다이어리 - diary.js
   - 플래너(index.html)가 만든 추천 계획을 날짜별 '공부 계획'으로 가져온다.
     추천 → 고치면 '수정됨' → 언제든 '추천으로 되돌리기' / 직접 추가는 '내가 추가'.
   - 시험·과제 마감·생일·기념일·약속·예약 같은 '일정'을 직접 적는다. (매년 반복 가능)
   - 일정을 새로 저장하면 '이 일정에 대한 계획을 등록하시겠습니까?'라고 묻고,
     '예'면 플래너의 '할 일 입력' 화면으로 이름·마감일을 채워서 보낸다.
   - 달력에는 그날의 순공부 시간(공부 기록 페이지에서 쌓인 값)이 색으로 나타난다.
   공통 코드(날짜, 저장, 동기화)는 common.js에 있다.
   ========================================================= */
(function () {
  'use strict';

  const C = window.Chageun;
  const h = C.h;
  const KEYS = C.KEYS;
  const DAY_NAMES = C.DAY_NAMES;
  const DAY_LONG = C.DAY_LONG;
  const toISO = C.toISO;
  const parseISO = C.parseISO;
  const addDays = C.addDays;
  const daysInMonth = C.daysInMonth;
  const startOfWeek = C.startOfWeek;
  const fmtMD = C.fmtMD;
  const fmtLong = C.fmtLong;
  const formatHours = C.formatHours;
  const formatSeconds = C.formatSeconds;

  const MAX_MEMO = 500;
  const STATUS_LABEL = { recommended: '추천', edited: '수정됨', custom: '내가 추가' };
  const VIEWS = ['year', 'month', 'week', 'day'];

  const $ = (id) => document.getElementById(id);
  const els = {
    segBtns: Array.from(document.querySelectorAll('.seg__btn[data-view]')),
    prev: $('nav-prev'),
    next: $('nav-next'),
    today: $('nav-today'),
    label: $('range-label'),
    add: $('add-btn'),
    stats: $('stats'),
    notice: $('notice-box'),
    view: $('view'),
    dialog: $('entry-dialog'),
    form: $('entry-form'),
    dialogTitle: $('dialog-title'),
    kindField: $('kind-field'),
    kindRadios: Array.from(document.querySelectorAll('input[name="kind"]')),
    titleLabel: $('entry-title-label'),
    title: $('entry-title'),
    titleError: $('entry-title-error'),
    categoryField: $('field-category'),
    category: $('entry-category'),
    date: $('entry-date'),
    dateError: $('entry-date-error'),
    timeField: $('field-time'),
    time: $('entry-time'),
    hoursField: $('field-hours'),
    hours: $('entry-hours'),
    hoursError: $('entry-hours-error'),
    yearlyField: $('field-yearly'),
    yearly: $('entry-yearly'),
    note: $('dialog-note'),
    cancel: $('entry-cancel'),
    reset: $('entry-reset'),
    del: $('entry-delete'),
    delTask: $('entry-delete-task'),
    ask: $('ask-dialog'),
    askEvent: $('ask-event'),
    askYes: $('ask-yes'),
    askNo: $('ask-no')
  };

  /* ---------- 상태 (저장되는 데이터는 common.js의 data와 같은 객체) ---------- */
  const state = C.data;
  state.view = 'month';
  state.cursor = new Date();
  state.heat = 'study'; // 연간 보기 색 기준: study | plan

  let editing = null;      // { type: 'item' | 'event', id } — 새로 만들 때는 null
  let openerFocus = null;
  let pendingFocus = null;
  let focusLabelAfter = false;
  let askTarget = null;

  /* =======================================================
     조회 · 계산
     ======================================================= */
  const find = (id) => state.items.find((i) => i.id === id);
  const findEvent = (id) => state.events.find((e) => e.id === id);
  const visibleItems = () => state.items.filter((i) => i.status !== 'removed');

  function eachDay(startISO, endISO, callback) {
    for (let d = parseISO(startISO); toISO(d) <= endISO; d = addDays(d, 1)) callback(toISO(d), d);
  }

  function levelOfPlan(hours) {
    if (hours <= 0) return 0;
    if (hours <= 1) return 1;
    if (hours <= 2.5) return 2;
    if (hours <= 4) return 3;
    return 4;
  }

  // 순공부 시간 → 0~4단계 (1시간 미만 / 2시간 미만 / 4시간 미만 / 4시간 이상)
  function levelOfStudy(sec) {
    if (sec <= 0) return 0;
    if (sec < 3600) return 1;
    if (sec < 7200) return 2;
    if (sec < 14400) return 3;
    return 4;
  }

  const STUDY_LEGEND = ['기록 없음', '1시간 미만', '2시간 미만', '4시간 미만', '4시간 이상'];
  const PLAN_LEGEND = ['계획 없음', '1시간 이하', '2.5시간 이하', '4시간 이하', '4시간 초과'];

  function buildIndex() {
    const byDate = new Map();
    const stat = new Map();
    visibleItems().forEach((item) => {
      if (!byDate.has(item.date)) byDate.set(item.date, []);
      byDate.get(item.date).push(item);
      const s = stat.get(item.date) || { hours: 0, doneHours: 0, count: 0 };
      s.hours += item.hours;
      s.count += 1;
      if (item.done) s.doneHours += item.hours;
      stat.set(item.date, s);
    });
    return { byDate: byDate, stat: stat, study: C.studyByDate() };
  }

  function rangeOf() {
    const c = state.cursor;
    if (state.view === 'year') {
      return [toISO(new Date(c.getFullYear(), 0, 1)), toISO(new Date(c.getFullYear(), 11, 31))];
    }
    if (state.view === 'month') {
      return [toISO(new Date(c.getFullYear(), c.getMonth(), 1)),
        toISO(new Date(c.getFullYear(), c.getMonth(), daysInMonth(c.getFullYear(), c.getMonth())))];
    }
    if (state.view === 'week') {
      const s = startOfWeek(c);
      return [toISO(s), toISO(addDays(s, 6))];
    }
    return [toISO(c), toISO(c)];
  }

  function rangeLabel() {
    const c = state.cursor;
    if (state.view === 'year') return c.getFullYear() + '년';
    if (state.view === 'month') return c.getFullYear() + '년 ' + (c.getMonth() + 1) + '월';
    if (state.view === 'week') {
      const s = startOfWeek(c);
      const e = addDays(s, 6);
      const tail = s.getFullYear() === e.getFullYear() ? fmtMD(toISO(e)) : fmtLong(toISO(e));
      return s.getFullYear() + '년 ' + fmtMD(toISO(s)) + ' – ' + tail;
    }
    return fmtLong(toISO(c));
  }

  /* =======================================================
     그리기
     ======================================================= */
  function chipClass(item) {
    return 'chip' + (item.status === 'edited' ? ' chip--edited' : '') +
      (item.status === 'custom' ? ' chip--custom' : '') + (item.done ? ' chip--done' : '');
  }

  function studyPill(sec) {
    return h('span', {
      class: 'study-pill lv' + levelOfStudy(sec), 'aria-hidden': 'true', title: '순공부 ' + formatSeconds(sec)
    }, h('span', { class: 'study-pill__text', text: '📚 ' + formatSeconds(sec) }));
  }

  function legend(texts) {
    return h('ul', { class: 'legend', 'aria-label': '색 설명' }, texts.map((text, level) => h('li', { class: 'legend__item' },
      h('span', { class: 'legend__box lv' + level, 'aria-hidden': 'true' }), text)));
  }

  /* ----- 마지막으로 보던 보기(연·월·주·일) 기억 ----- */
  function saveView() {
    C.safeSet(KEYS.view, JSON.stringify({ view: state.view, cursor: toISO(state.cursor), savedOn: C.todayISO() }));
  }

  // 주소에 #week 같은 값이 없을 때만 쓴다. 날짜는 같은 날 다시 왔을 때만 이어서 보여 준다.
  function restoreView() {
    try {
      const saved = JSON.parse(C.safeGet(KEYS.view) || 'null');
      if (!saved || VIEWS.indexOf(saved.view) === -1) return;
      state.view = saved.view;
      if (saved.savedOn === C.todayISO() && C.isValidISO(saved.cursor)) state.cursor = parseISO(saved.cursor);
    } catch (error) {
      /* 저장값이 깨졌다면 기본(월간)으로 */
    }
  }

  function render() {
    saveView();
    const active = document.activeElement;
    const fk = pendingFocus || (active && active.dataset && active.dataset.fk) || null;
    pendingFocus = null;

    const idx = buildIndex();
    updateToolbar(idx);
    els.view.replaceChildren();
    if (state.view === 'year') els.view.append(renderYear(idx));
    else if (state.view === 'month') els.view.append(renderMonth(idx));
    else if (state.view === 'week') els.view.append(renderWeek(idx));
    else els.view.append(renderDay(idx));
    renderNotice();

    if (focusLabelAfter) {
      focusLabelAfter = false;
      els.label.focus({ preventScroll: true });
    } else if (fk) {
      const target = document.querySelector('[data-fk="' + fk + '"]');
      if (target) target.focus({ preventScroll: true });
      else if (document.activeElement === document.body) els.label.focus({ preventScroll: true });
    }
  }

  function updateToolbar(idx) {
    els.label.textContent = rangeLabel();
    els.segBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.view === state.view));
    });

    const range = rangeOf();
    let count = 0;
    let total = 0;
    let done = 0;
    visibleItems().forEach((item) => {
      if (item.date >= range[0] && item.date <= range[1]) {
        count += 1;
        total += item.hours;
        if (item.done) done += item.hours;
      }
    });
    let eventCount = 0;
    eachDay(range[0], range[1], (iso) => { eventCount += C.eventsOn(iso).length; });
    let studySec = 0;
    idx.study.forEach((sec, date) => { if (date >= range[0] && date <= range[1]) studySec += sec; });

    const parts = [];
    if (eventCount) parts.push('일정 ' + eventCount + '개');
    if (count) parts.push('공부 계획 ' + count + '개 · 총 ' + formatHours(total) + ' · 완료 ' + Math.round((done / total) * 100) + '%');
    if (studySec) parts.push('순공부 ' + formatSeconds(studySec));
    els.stats.textContent = parts.length ? parts.join(' · ') : '이 기간에는 일정이 없어요.';
  }

  function renderNotice() {
    els.notice.replaceChildren();
    if (!state.storageOk) {
      els.notice.append(h('p', { class: 'alert alert--warn',
        text: '이 브라우저에서는 저장소를 쓸 수 없어요. 지금 입력한 내용은 새로고침하면 사라져요.' }));
    }
    if (!state.hasPlan && state.items.length === 0 && state.events.length === 0) {
      els.notice.append(h('p', { class: 'alert' },
        '아직 아무것도 없어요. ',
        h('a', { href: 'index.html#planner' }, '플래너에서 계획을 만들면'),
        ' 추천 계획이 날짜별로 들어오고, ‘+ 일정·계획 추가’로 시험이나 약속을 직접 적을 수도 있어요.'));
    }
  }

  /* ----- 연간 ----- */
  function renderYear(idx) {
    const y = state.cursor.getFullYear();
    const todayISO = C.todayISO();
    const byStudy = state.heat === 'study';

    const toggle = h('div', { class: 'heat-bar' },
      h('span', { class: 'heat-bar__label', text: '달력 색 기준' }),
      h('div', { class: 'seg seg--small', role: 'group', 'aria-label': '달력 색 기준' },
        [['study', '순공부 시간'], ['plan', '계획 시간']].map((pair) => h('button', {
          class: 'seg__btn', type: 'button', 'aria-pressed': String(state.heat === pair[0]),
          dataset: { fk: 'heat:' + pair[0] },
          onclick: () => {
            state.heat = pair[0];
            C.safeSet(KEYS.heat, pair[0]);
            render();
          }
        }, pair[1]))));

    const year = h('div', { class: 'year' });
    for (let m = 0; m < 12; m += 1) {
      const first = new Date(y, m, 1);
      const cells = [];
      for (let i = 0; i < first.getDay(); i += 1) cells.push(h('span', { 'aria-hidden': 'true' }));

      let monthHours = 0;
      let monthStudy = 0;
      let monthCount = 0;
      const dim = daysInMonth(y, m);
      for (let d = 1; d <= dim; d += 1) {
        const iso = toISO(new Date(y, m, d));
        const info = idx.stat.get(iso);
        const hours = info ? info.hours : 0;
        const sec = idx.study.get(iso) || 0;
        const evCount = C.eventsOn(iso).length;
        monthHours += hours;
        monthStudy += sec;
        monthCount += info ? info.count : 0;

        const level = byStudy ? levelOfStudy(sec) : levelOfPlan(hours);
        const bits = [];
        if (evCount) bits.push('일정 ' + evCount + '개');
        if (info) bits.push('공부 계획 ' + info.count + '개, ' + formatHours(hours));
        if (sec) bits.push('순공부 ' + formatSeconds(sec));
        const label = fmtMD(iso) + (bits.length ? ', ' + bits.join(', ') : ', 일정 없음');
        cells.push(h('button', {
          class: 'mini__day lv' + level + (iso === todayISO ? ' mini__day--today' : '') + (evCount ? ' mini__day--event' : ''),
          type: 'button', 'aria-label': label, title: label,
          onclick: () => go('day', iso)
        }, String(d)));
      }

      const sumText = byStudy
        ? (monthStudy ? '공부 ' + formatSeconds(monthStudy) : '')
        : (monthCount ? monthCount + '개 · ' + formatHours(monthHours) : '');
      year.append(h('section', { class: 'mini card' },
        h('div', { class: 'mini__head' },
          h('button', {
            class: 'mini__title', type: 'button',
            'aria-label': y + '년 ' + (m + 1) + '월 월간 보기',
            onclick: () => go('month', toISO(first))
          }, (m + 1) + '월'),
          h('span', { class: 'mini__sum', text: sumText })),
        h('div', { class: 'mini__dow', 'aria-hidden': 'true' }, DAY_NAMES.map((n) => h('span', { text: n }))),
        h('div', { class: 'mini__grid' }, cells)));
    }

    return h('div', null, toggle, year, legend(byStudy ? STUDY_LEGEND : PLAN_LEGEND),
      h('p', { class: 'legend__note', text: '점(•)이 찍힌 날은 시험·약속 같은 일정이 있는 날이에요.' }));
  }

  /* ----- 월간 ----- */
  function renderMonth(idx) {
    const y = state.cursor.getFullYear();
    const m = state.cursor.getMonth();
    const first = new Date(y, m, 1);
    const weeks = Math.ceil((first.getDay() + daysInMonth(y, m)) / 7);
    const gridStart = addDays(first, -first.getDay());
    const todayISO = C.todayISO();
    const cal = h('div', { class: 'cal' });

    DAY_NAMES.forEach((name, i) => {
      cal.append(h('div', { class: 'cal__dow' + (i === 0 ? ' cal__dow--sun' : ''), 'aria-hidden': 'true', text: name }));
    });

    for (let i = 0; i < weeks * 7; i += 1) {
      const date = addDays(gridStart, i);
      const iso = toISO(date);
      const evs = C.eventsOn(iso);
      const items = idx.byDate.get(iso) || [];
      const info = idx.stat.get(iso);
      const sec = idx.study.get(iso) || 0;
      const deadline = state.deadlines[iso];

      const bits = [];
      if (evs.length) bits.push('일정 ' + evs.length + '개: ' + evs.map((e) => e.title).join(', '));
      if (items.length) bits.push('공부 계획 ' + items.length + '개, ' + formatHours(info.hours));
      if (sec) bits.push('순공부 ' + formatSeconds(sec));
      if (deadline) bits.push('마감: ' + deadline.join(', '));
      if (state.confirmed[iso]) bits.push('확정됨');
      const label = fmtMD(iso) + ' ' + DAY_LONG[date.getDay()] + (bits.length ? ', ' + bits.join(', ') : ', 일정 없음');

      const marks = [];
      if (deadline) marks.push('🚩');
      if (state.confirmed[iso]) marks.push('✓');

      const chips = evs.map((ev) => h('span', {
        class: 'chip chip--event', 'aria-hidden': 'true', text: C.categoryOf(ev.category).icon + ' ' + ev.title
      })).concat(items.map((item) => h('span', { class: chipClass(item), 'aria-hidden': 'true', text: item.title })));
      const total = chips.length;

      cal.append(h('button', {
        class: 'cal-cell' + (date.getMonth() !== m ? ' cal-cell--other' : '') + (iso === todayISO ? ' cal-cell--today' : ''),
        type: 'button', 'aria-label': label,
        onclick: () => go('day', iso)
      },
      h('span', { class: 'cal-cell__head' },
        h('span', { class: 'cal-cell__num', text: String(date.getDate()) }),
        h('span', { class: 'cal-cell__marks', 'aria-hidden': 'true', text: marks.join(' ') })),
      chips.slice(0, 3),
      total > 3 ? h('span', { class: 'chip chip--more', 'aria-hidden': 'true', text: '+' + (total - 3) + '개 더' }) : null,
      total ? h('span', { class: 'cal-cell__count', 'aria-hidden': 'true', text: String(total) }) : null,
      sec ? studyPill(sec) : null));
    }
    return h('div', null, cal, legend(STUDY_LEGEND),
      h('p', { class: 'legend__note', text: '칸 아래쪽의 📚는 그날의 순공부 시간이고, 오래 공부할수록 진한 색이에요.' }));
  }

  /* ----- 공부 계획 한 줄 (주간·일간 공통) ----- */
  function entryRow(item, opts) {
    const options = opts || {};
    const check = h('input', { type: 'checkbox', class: 'entry__check', dataset: { fk: 'chk:' + item.id } });
    check.checked = item.done;
    check.addEventListener('change', () => toggleDone(item.id, check.checked));

    const side = h('div', { class: 'entry__side' },
      h('span', { class: 'entry__time', text: formatHours(item.hours) }),
      h('span', { class: 'tag tag--' + item.status, text: STATUS_LABEL[item.status] }),
      h('button', {
        class: 'icon-btn icon-btn--small', type: 'button',
        'aria-label': '수정: ' + item.title,
        dataset: { fk: 'edit:' + item.id },
        onclick: () => openDialog({ id: item.id })
      }, '✎'));

    if (options.deletable) {
      side.append(h('button', {
        class: 'icon-btn icon-btn--small', type: 'button',
        'aria-label': '삭제: ' + item.title,
        dataset: { fk: 'del:' + item.id },
        onclick: () => removeItem(item.id)
      }, '✕'));
    }

    return h('li', { class: 'entry' + (options.compact ? ' entry--compact' : '') + (item.done ? ' entry--done' : '') },
      h('label', { class: 'entry__label' }, check, h('span', { class: 'entry__title', text: item.title })),
      side);
  }

  /* ----- 일정(시험·마감·생일 …) 한 줄 ----- */
  function eventRow(ev, opts) {
    const options = opts || {};
    const cat = C.categoryOf(ev.category);
    const side = h('div', { class: 'entry__side' },
      h('span', { class: 'tag tag--event', text: cat.label }),
      ev.yearly ? h('span', { class: 'tag tag--custom', text: '매년' }) : null,
      h('button', {
        class: 'icon-btn icon-btn--small', type: 'button',
        'aria-label': '수정: ' + ev.title,
        dataset: { fk: 'edit:' + ev.id },
        onclick: () => openDialog({ id: ev.id })
      }, '✎'));
    if (options.deletable) {
      side.append(h('button', {
        class: 'icon-btn icon-btn--small', type: 'button',
        'aria-label': '삭제: ' + ev.title,
        dataset: { fk: 'del:' + ev.id },
        onclick: () => removeEvent(ev.id)
      }, '✕'));
    }
    return h('li', { class: 'entry entry--event' + (options.compact ? ' entry--compact' : '') },
      h('div', { class: 'entry__label entry__label--static' },
        h('span', { class: 'event__icon', 'aria-hidden': 'true', text: cat.icon }),
        h('span', { class: 'entry__title' },
          ev.time ? h('span', { class: 'event__time', text: ev.time + ' ' }) : null, ev.title)),
      side);
  }

  /* ----- 주간 ----- */
  function renderWeek(idx) {
    const start = startOfWeek(state.cursor);
    const todayISO = C.todayISO();
    const week = h('div', { class: 'week' });

    for (let i = 0; i < 7; i += 1) {
      const date = addDays(start, i);
      const iso = toISO(date);
      const evs = C.eventsOn(iso);
      const items = idx.byDate.get(iso) || [];
      const info = idx.stat.get(iso);
      const sec = idx.study.get(iso) || 0;
      const deadline = state.deadlines[iso];

      week.append(h('section', {
        class: 'week-col' + (iso === todayISO ? ' week-col--today' : ''),
        'aria-labelledby': 'wk-' + iso
      },
      h('div', { class: 'week-col__head' },
        h('button', {
          class: 'week-col__title', type: 'button', id: 'wk-' + iso,
          'aria-label': fmtLong(iso) + ' 일간 보기',
          onclick: () => go('day', iso)
        },
        h('span', { class: 'week-col__dow', text: DAY_NAMES[date.getDay()] }),
        h('span', { class: 'week-col__date', text: String(date.getDate()) })),
        h('span', { class: 'week-col__sum', text: info ? formatHours(info.hours) : '' })),
      sec ? studyPill(sec) : null,
      deadline ? h('p', { class: 'week-col__deadline', text: '🚩 마감: ' + deadline.join(', ') }) : null,
      evs.length ? h('ul', { class: 'entry-list' }, evs.map((ev) => eventRow(ev, { compact: true }))) : null,
      items.length ? h('ul', { class: 'entry-list' }, items.map((item) => entryRow(item, { compact: true }))) : null,
      !evs.length && !items.length ? h('p', { class: 'week-col__empty', text: '일정 없음' }) : null,
      h('button', {
        class: 'btn btn--quiet btn--small week-col__add', type: 'button',
        'aria-label': fmtMD(iso) + ' 일정·계획 추가',
        dataset: { fk: 'add:' + iso },
        onclick: () => openDialog({ date: iso })
      }, '+ 추가')));
    }
    return week;
  }

  /* ----- 일간 ----- */
  function renderDay(idx) {
    const iso = toISO(state.cursor);
    const evs = C.eventsOn(iso);
    const items = idx.byDate.get(iso) || [];
    const info = idx.stat.get(iso);
    const deadline = state.deadlines[iso];
    const removed = state.items.filter((i) => i.status === 'removed' && i.orig && i.orig.date === iso);
    const changed = state.items.filter((i) => i.recId && i.orig && i.orig.date === iso && i.status !== 'recommended');
    const isConfirmed = Boolean(state.confirmed[iso]);

    /* 일정 카드 */
    const eventsCard = h('div', { class: 'card day-panel day-panel--events' },
      h('div', { class: 'day-panel__head' },
        h('h3', { class: 'card__title', text: '이 날의 일정' }),
        h('button', {
          class: 'btn btn--quiet btn--small', type: 'button', dataset: { fk: 'addev:' + iso },
          onclick: () => openDialog({ kind: 'event', date: iso })
        }, '+ 일정 추가')),
      evs.length
        ? h('ul', { class: 'entry-list' }, evs.map((ev) => eventRow(ev, { deletable: true })))
        : h('p', { class: 'empty', text: '시험·약속·생일 같은 일정이 아직 없어요.' }));

    /* 공부 계획 카드 */
    const percent = info && info.hours ? Math.round((info.doneHours / info.hours) * 100) : 0;
    const progress = info
      ? [h('div', {
        class: 'progress', role: 'progressbar', 'aria-label': '이 날의 진행률',
        'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(percent)
      }, h('div', { class: 'progress__bar', style: 'width:' + percent + '%' })),
      h('p', { class: 'day-panel__progress',
        text: '진행률 ' + percent + '% · ' + formatHours(info.doneHours) + ' / ' + formatHours(info.hours) + ' 완료' })]
      : null;

    const actions = h('div', { class: 'day-panel__actions' },
      h('button', {
        class: 'btn btn--primary btn--small', type: 'button', dataset: { fk: 'addstudy:' + iso },
        onclick: () => openDialog({ kind: 'study', date: iso })
      }, '+ 공부 계획 추가'),
      h('button', {
        class: 'btn btn--ghost btn--small', type: 'button', 'aria-pressed': String(isConfirmed),
        dataset: { fk: 'confirm' }, onclick: () => toggleConfirm(iso)
      }, isConfirmed ? '확정 취소' : '이 날 계획 확정'),
      changed.length
        ? h('button', {
          class: 'btn btn--quiet btn--small', type: 'button', dataset: { fk: 'resetday' },
          onclick: () => resetDay(iso)
        }, '이 날을 추천 계획으로 되돌리기')
        : null);

    const planCard = h('div', { class: 'card day-panel day-panel--plan' },
      h('div', { class: 'day-panel__head' },
        h('h3', { class: 'card__title', text: '이 날의 공부 계획' }),
        isConfirmed ? h('span', { class: 'tag tag--confirmed', text: '✓ 확정됨' }) : null),
      deadline ? h('p', { class: 'alert alert--warn', text: '🚩 오늘 마감: ' + deadline.join(', ') }) : null,
      items.length
        ? h('ul', { class: 'entry-list' }, items.map((item) => entryRow(item, { deletable: true })))
        : h('p', { class: 'empty', text: '이 날은 아직 공부 계획이 없어요.' }),
      progress,
      actions,
      removed.length
        ? h('div', null,
          h('h4', { class: 'day-panel__sub', text: '삭제한 추천 계획' }),
          h('ul', { class: 'restore-list' }, removed.map((item) => h('li', { class: 'restore-list__item' },
            h('span', { text: item.orig.title + ' · ' + formatHours(item.orig.hours) }),
            h('button', {
              class: 'btn btn--quiet btn--small', type: 'button',
              'aria-label': '복원: ' + item.orig.title,
              dataset: { fk: 'restore:' + item.id },
              onclick: () => restoreItem(item.id)
            }, '복원')))))
        : null);

    /* 순공부 시간 카드 */
    const sessions = C.sessionsOn(iso);
    const totalSec = sessions.reduce((sum, s) => sum + s.seconds, 0);
    const pomos = sessions.filter((s) => s.done).length;
    const groups = new Map();
    sessions.forEach((s) => {
      const key = s.itemId || 'free';
      const item = s.itemId ? find(s.itemId) : null;
      if (!groups.has(key)) groups.set(key, { title: item ? item.title : s.title, sec: 0 });
      groups.get(key).sec += s.seconds;
    });
    const studyCard = h('div', { class: 'card day-panel day-panel--study' },
      h('h3', { class: 'card__title', text: '순공부 시간' }),
      h('p', { class: 'study-total' },
        h('strong', { text: formatSeconds(totalSec) }),
        totalSec ? studyPill(totalSec) : null,
        pomos ? h('span', { class: 'study-total__meta', text: '뽀모도로 ' + pomos + '개 완료' }) : null),
      groups.size
        ? h('ul', { class: 'study-list' }, Array.from(groups.values()).map((g) => h('li', { class: 'study-list__item' },
          h('span', { text: g.title }), h('span', { class: 'study-list__time', text: formatSeconds(g.sec) }))))
        : h('p', { class: 'empty', text: '이 날은 공부 기록이 없어요.' }),
      h('a', { class: 'btn btn--ghost btn--small study-link', href: 'study.html' }, '공부 기록하러 가기 →'));

    /* 메모 카드 */
    const memo = h('textarea', {
      class: 'memo__input', id: 'day-memo', maxlength: String(MAX_MEMO),
      placeholder: '오늘 어땠는지, 내일의 나에게 남길 말을 적어 보세요.'
    });
    memo.value = state.memos[iso] || '';
    memo.addEventListener('input', () => {
      if (memo.value) state.memos[iso] = memo.value;
      else delete state.memos[iso];
      C.saveDiary();
    });
    const memoCard = h('div', { class: 'card' },
      h('h3', { class: 'card__title', text: '하루 메모' }),
      h('label', { class: 'field__label', for: 'day-memo', text: '메모' }),
      memo,
      h('p', { class: 'memo__hint', text: '입력하는 대로 자동으로 저장돼요. (최대 ' + MAX_MEMO + '자)' }));

    return h('div', { class: 'day' },
      h('div', { class: 'day__col' }, eventsCard, planCard),
      h('div', { class: 'day__col' }, studyCard, memoCard));
  }

  /* =======================================================
     동작
     ======================================================= */
  function replaceHash(view) {
    try {
      window.history.replaceState(null, '', '#' + view);
    } catch (error) {
      /* 주소 갱신 실패는 무시 */
    }
  }

  function go(view, iso) {
    state.view = view;
    state.cursor = parseISO(iso);
    focusLabelAfter = true;
    replaceHash(view);
    render();
  }

  function setView(view) {
    state.view = view;
    replaceHash(view);
    render();
  }

  function shift(direction) {
    const c = state.cursor;
    if (state.view === 'year') {
      const y = c.getFullYear() + direction;
      state.cursor = new Date(y, c.getMonth(), Math.min(c.getDate(), daysInMonth(y, c.getMonth())));
    } else if (state.view === 'month') {
      state.cursor = C.shiftMonths(c, direction);
    } else if (state.view === 'week') {
      state.cursor = addDays(c, 7 * direction);
    } else {
      state.cursor = addDays(c, direction);
    }
    render();
  }

  function toggleDone(id, checked) {
    const item = find(id);
    if (!item) return;
    item.done = checked;
    if (item.recId && item.status === 'recommended') C.writeBackDone(item);
    C.saveDiary();
    render();
  }

  function toggleConfirm(iso) {
    if (state.confirmed[iso]) {
      delete state.confirmed[iso];
      C.toast('확정을 취소했어요.');
    } else {
      state.confirmed[iso] = true;
      C.toast(fmtMD(iso) + ' 계획을 확정했어요.');
    }
    C.saveDiary();
    render();
  }

  function resetItem(item) {
    if (!item.recId || !item.orig) return;
    item.date = item.orig.date;
    item.title = item.orig.title;
    item.hours = item.orig.hours;
    item.status = 'recommended';
    const planner = C.readPlanner();
    if (planner.ok) item.done = Boolean(planner.done[item.recId]);
  }

  function resetDay(iso) {
    const targets = state.items.filter((i) => i.recId && i.orig && i.orig.date === iso && i.status !== 'recommended');
    if (targets.length === 0) return;
    targets.forEach(resetItem);
    C.saveDiary();
    render();
    C.toast('추천 계획 ' + targets.length + '개를 되돌렸어요.');
  }

  function restoreItem(id) {
    const item = find(id);
    if (!item) return;
    resetItem(item);
    C.saveDiary();
    pendingFocus = 'edit:' + id;
    render();
    C.toast('‘' + item.title + '’을(를) 복원했어요.');
  }

  function removeItem(id) {
    const item = find(id);
    if (!item) return;
    if (item.recId) {
      item.status = 'removed';
      C.toast('추천 계획을 삭제했어요. 일간 보기 아래쪽에서 복원할 수 있어요.');
    } else {
      if (!window.confirm('‘' + item.title + '’ 공부 계획을 삭제할까요?')) return;
      state.items = state.items.filter((i) => i.id !== id);
      C.toast('공부 계획을 삭제했어요.');
    }
    C.saveDiary();
    render();
  }

  function removeEvent(id) {
    const ev = findEvent(id);
    if (!ev) return;
    const extra = ev.yearly ? '\n매년 반복되는 일정이라 모든 해에서 사라져요.' : '';
    if (!window.confirm('‘' + ev.title + '’ 일정을 삭제할까요?' + extra)) return;
    state.events = state.events.filter((e) => e.id !== id);
    C.saveDiary();
    render();
    C.toast('일정을 삭제했어요.');
  }

  /* ----- 입력 대화상자 ----- */
  function clearDialogErrors() {
    [[els.title, els.titleError], [els.date, els.dateError], [els.hours, els.hoursError]].forEach((pair) => {
      pair[1].textContent = '';
      pair[0].removeAttribute('aria-invalid');
    });
  }

  function fail(input, errorEl, message, first) {
    errorEl.textContent = message;
    input.setAttribute('aria-invalid', 'true');
    return first || input;
  }

  function selectedKind() {
    const radio = els.kindRadios.find((r) => r.checked);
    return radio ? radio.value : 'event';
  }

  // 일정 / 공부 계획에 따라 필요한 입력칸만 보여준다.
  function applyKind(kind) {
    const isEvent = kind === 'event';
    els.categoryField.hidden = !isEvent;
    els.timeField.hidden = !isEvent;
    els.yearlyField.hidden = !isEvent;
    els.hoursField.hidden = isEvent;
    els.titleLabel.textContent = isEvent ? '일정 이름' : '할 일 이름';
  }

  function openDialog(opts) {
    clearDialogErrors();
    openerFocus = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.fk || null : null;
    els.note.hidden = true;
    els.reset.hidden = true;
    els.del.hidden = true;
    els.delTask.hidden = true;

    if (opts.id) {
      const isEvent = opts.id.charAt(0) === 'v';
      editing = { type: isEvent ? 'event' : 'item', id: opts.id };
      els.kindField.hidden = true;
      applyKind(isEvent ? 'event' : 'study');
      els.del.hidden = false;

      if (isEvent) {
        const ev = findEvent(opts.id);
        if (!ev) return;
        els.dialogTitle.textContent = '일정 수정';
        els.title.value = ev.title;
        els.category.value = ev.category;
        els.date.value = ev.date;
        els.time.value = ev.time;
        els.yearly.checked = ev.yearly;
        els.hours.value = '60';
        if (ev.yearly) {
          els.note.textContent = '매년 반복되는 일정이에요. 고치면 모든 해에 적용돼요.';
          els.note.hidden = false;
        }
      } else {
        const item = find(opts.id);
        if (!item) return;
        els.dialogTitle.textContent = '공부 계획 수정';
        els.delTask.hidden = !item.recId; // 플래너가 만든 계획만 '할 일 전체 삭제' 가능
        els.title.value = item.title;
        els.date.value = item.date;
        els.hours.value = String(Math.round(item.hours * 60)); // 시간(소수) → 분
        if (item.recId && item.status === 'recommended') {
          els.note.textContent = '플래너가 만든 추천 계획이에요. 고치면 ‘수정됨’으로 표시되고, 언제든 추천으로 되돌릴 수 있어요.';
          els.note.hidden = false;
        } else if (item.recId && item.status === 'edited') {
          els.note.textContent = '추천 계획에서 고친 일정이에요. 원래 추천: ' + fmtMD(item.orig.date) + ' · ' +
            item.orig.title + ' · ' + formatHours(item.orig.hours);
          els.note.hidden = false;
          els.reset.hidden = false;
        }
      }
    } else {
      editing = null;
      const kind = opts.kind || 'event';
      els.kindField.hidden = false;
      els.kindRadios.forEach((r) => { r.checked = r.value === kind; });
      applyKind(kind);
      els.dialogTitle.textContent = kind === 'event' ? '일정 추가' : '공부 계획 추가';
      els.title.value = '';
      els.category.value = 'appointment';
      els.date.value = opts.date || toISO(state.cursor);
      els.time.value = '';
      els.yearly.checked = false;
      els.hours.value = '60';
    }
    els.dialog.showModal();
    els.title.focus();
  }

  function closeDialog(restoreFocusKey) {
    if (els.dialog.open) els.dialog.close();
    if (restoreFocusKey) pendingFocus = restoreFocusKey;
  }

  function onEntrySubmit(event) {
    event.preventDefault();
    clearDialogErrors();

    const kind = editing ? (editing.type === 'event' ? 'event' : 'study') : selectedKind();
    const title = els.title.value.trim();
    const date = els.date.value;
    let firstInvalid = null;

    if (!title) firstInvalid = fail(els.title, els.titleError, '이름을 입력해 주세요.', firstInvalid);
    if (!C.isValidISO(date)) {
      firstInvalid = fail(els.date, els.dateError, '날짜를 선택해 주세요.', firstInvalid);
    } else if (date < '2000-01-01' || date > '2100-12-31') {
      firstInvalid = fail(els.date, els.dateError, '2000년부터 2100년 사이의 날짜를 골라 주세요.', firstInvalid);
    }

    let hours = 0;
    if (kind === 'study') {
      const minutes = els.hours.valueAsNumber;
      if (Number.isNaN(minutes)) {
        firstInvalid = fail(els.hours, els.hoursError, '시간을 분 단위로 입력해 주세요.', firstInvalid);
      } else if (!Number.isInteger(minutes)) {
        firstInvalid = fail(els.hours, els.hoursError, '분은 소수 없이 정수로 입력해 주세요.', firstInvalid);
      } else if (minutes < 1 || minutes > 960) {
        firstInvalid = fail(els.hours, els.hoursError, '1분에서 960분(16시간) 사이로 입력해 주세요.', firstInvalid);
      } else {
        hours = minutes / 60; // 저장은 시간(소수)으로
      }
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    let savedId;
    let newEvent = null;
    if (kind === 'event') {
      const fields = {
        title: title, date: date, category: els.category.value,
        time: els.time.value || '', yearly: els.yearly.checked
      };
      if (editing) {
        const ev = findEvent(editing.id);
        if (!ev) return;
        Object.assign(ev, fields);
        savedId = ev.id;
      } else {
        newEvent = Object.assign({ id: C.newId('v') }, fields);
        state.events.push(newEvent);
        savedId = newEvent.id;
      }
    } else if (editing) {
      const item = find(editing.id);
      if (!item) return;
      item.title = title;
      item.date = date;
      item.hours = hours;
      if (item.recId && item.orig) {
        const same = item.orig.date === date && item.orig.title === title && item.orig.hours === hours;
        item.status = same ? 'recommended' : 'edited';
      }
      savedId = item.id;
    } else {
      savedId = C.newId('e');
      state.items.push({ id: savedId, date: date, title: title, hours: hours, done: false, status: 'custom' });
    }

    C.saveDiary();
    closeDialog(openerFocus || (editing ? 'edit:' + savedId : null));
    render();

    const range = rangeOf();
    const outside = date < range[0] || date > range[1];
    C.toast(outside ? '‘' + title + '’을(를) ' + fmtMD(date) + '에 저장했어요.' : '저장했어요.');

    if (newEvent) maybeAskPlan(newEvent);
  }

  function onEntryReset() {
    if (!editing || editing.type !== 'item') return;
    const item = find(editing.id);
    if (!item) return;
    resetItem(item);
    C.saveDiary();
    closeDialog(openerFocus);
    render();
    C.toast('추천 계획으로 되돌렸어요.');
  }

  // 같은 할 일에서 나온 날짜별 계획을 한꺼번에 삭제한다. (각 날짜에서 복원 가능)
  function onEntryDeleteTask() {
    if (!editing || editing.type !== 'item') return;
    const item = find(editing.id);
    if (!item || !item.recId) return;
    const taskId = item.recId.split('|')[1];
    const group = state.items.filter((i) => i.recId && i.recId.split('|')[1] === taskId && i.status !== 'removed');
    const name = item.orig ? item.orig.title : item.title;
    if (!window.confirm('‘' + name + '’의 날짜별 계획 ' + group.length + '일치를 모두 삭제할까요?\n' +
      '(각 날짜의 ‘삭제한 추천 계획’에서 다시 복원할 수 있어요)')) return;
    group.forEach((i) => { i.status = 'removed'; });
    C.saveDiary();
    closeDialog(null);
    render();
    C.toast('‘' + name + '’의 계획 ' + group.length + '일치를 삭제했어요.');
  }

  function onEntryDelete() {
    const target = editing;
    closeDialog(null);
    if (!target) return;
    if (target.type === 'event') removeEvent(target.id);
    else removeItem(target.id);
  }

  /* ----- 일정을 저장한 뒤: 계획을 등록할지 묻기 ----- */
  function planNameFor(ev) {
    const base = ev.title.trim();
    if (ev.category === 'deadline' || /준비$/.test(base)) return base.slice(0, 40);
    const suffix = ' 준비';
    return base.slice(0, 40 - suffix.length) + suffix;
  }

  function maybeAskPlan(ev) {
    const target = C.nextOccurrence(ev, C.todayISO()); // 이미 지난 날짜면 계획을 세울 수 없으니 묻지 않는다
    if (!target) return;
    askTarget = { name: planNameFor(ev), deadline: target };
    els.askEvent.textContent = C.categoryOf(ev.category).icon + ' ' + ev.title + ' · ' + fmtLong(target);
    els.ask.showModal();
  }

  function onAskYes() {
    if (!askTarget) return;
    const query = new URLSearchParams({ name: askTarget.name, deadline: askTarget.deadline });
    window.location.href = 'index.html?' + query.toString() + '#planner';
  }

  /* =======================================================
     시작
     ======================================================= */
  // 다른 탭·페이지에서 바뀐 내용을 다시 읽어 화면에 맞춘다.
  function refresh(syncPlanner) {
    if (els.dialog.open || els.ask.open) return;
    const active = document.activeElement;
    if (active && active.tagName === 'TEXTAREA') return; // 메모를 쓰는 중이면 방해하지 않는다
    C.reload();
    if (syncPlanner) C.syncFromPlanner();
    render();
  }

  function bindEvents() {
    els.segBtns.forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));
    els.prev.addEventListener('click', () => shift(-1));
    els.next.addEventListener('click', () => shift(1));
    els.today.addEventListener('click', () => {
      state.cursor = new Date();
      render();
    });
    els.add.addEventListener('click', () => openDialog({ date: toISO(state.cursor) }));

    els.form.addEventListener('submit', onEntrySubmit);
    els.cancel.addEventListener('click', () => closeDialog(null));
    els.reset.addEventListener('click', onEntryReset);
    els.del.addEventListener('click', onEntryDelete);
    els.delTask.addEventListener('click', onEntryDeleteTask);
    els.dialog.addEventListener('click', (event) => {
      if (event.target === els.dialog) closeDialog(null);
    });
    els.kindRadios.forEach((radio) => radio.addEventListener('change', () => {
      applyKind(selectedKind());
      els.dialogTitle.textContent = selectedKind() === 'event' ? '일정 추가' : '공부 계획 추가';
    }));
    els.category.addEventListener('change', () => {
      if (els.category.value === 'birthday' || els.category.value === 'anniversary') els.yearly.checked = true;
    });
    [[els.title, els.titleError], [els.date, els.dateError], [els.hours, els.hoursError]].forEach((pair) => {
      pair[0].addEventListener('input', () => {
        pair[1].textContent = '';
        pair[0].removeAttribute('aria-invalid');
      });
    });

    els.askYes.addEventListener('click', onAskYes);
    els.askNo.addEventListener('click', () => els.ask.close());
    els.ask.addEventListener('click', (event) => {
      if (event.target === els.ask) els.ask.close();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh(true);
    });
    window.addEventListener('storage', (event) => {
      if (event.key === KEYS.planner) refresh(true);
      else if (event.key === KEYS.study || event.key === KEYS.diary) refresh(false);
    });
  }

  function init() {
    C.initChrome();
    C.CATEGORIES.forEach((cat) => {
      els.category.append(h('option', { value: cat.key, text: cat.icon + ' ' + cat.label + ' — ' + cat.hint }));
    });
    bindEvents();

    state.heat = C.safeGet(KEYS.heat) === 'plan' ? 'plan' : 'study';
    state.cursor = new Date();
    restoreView();
    const hash = window.location.hash.replace('#', '');
    if (VIEWS.indexOf(hash) !== -1) state.view = hash; // 주소의 #week 등이 있으면 그걸 우선

    state.storageOk = C.safeSet('chageun-probe', '1');
    C.reload();
    C.syncFromPlanner();
    render();
  }

  init();
})();
