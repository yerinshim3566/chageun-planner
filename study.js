/* =========================================================
   차근 공부 기록 - study.js
   - 스톱워치 / 뽀모도로로 '순공부 시간'을 기록한다. (휴식·일시정지 시간은 빠진다)
   - 시간은 setInterval 횟수가 아니라 Date.now() 시각으로 계산하므로,
     탭이 백그라운드여도, 새로고침해도 정확하다.
   - 기록은 chageun-study-v1, 타이머 상태는 chageun-timer-v1에 저장한다.
   ========================================================= */
(function () {
  'use strict';

  const C = window.Chageun;
  const h = C.h;
  const KEYS = C.KEYS;

  const DEFAULT_CFG = { focus: 25, short: 5, long: 15, every: 4 };
  const CFG_RANGE = { focus: [1, 180], short: [1, 60], long: [1, 120], every: [2, 10] };
  const MIN_SEGMENT_SEC = 3; // 이보다 짧게 눌렀다 멈춘 건 기록하지 않는다
  const PHASE_LABEL = { focus: '집중', short: '짧은 휴식', long: '긴 휴식' };
  const BASE_TITLE = document.title;

  const $ = (id) => document.getElementById(id);
  const els = {
    timerCard: $('timer-card'),
    modeBtns: Array.from(document.querySelectorAll('[data-mode]')),
    select: $('task-select'),
    hint: $('task-hint'),
    phase: $('phase-label'),
    clock: $('clock'),
    progress: $('phase-progress'),
    progressBar: $('phase-progress-bar'),
    todayTotal: $('today-total'),
    main: $('btn-main'),
    skip: $('btn-skip'),
    end: $('btn-end'),
    status: $('timer-status'),
    restoreNote: $('restore-note'),
    restoreClose: $('restore-close'),
    notice: $('notice-box'),
    cfg: { focus: $('cfg-focus'), short: $('cfg-short'), long: $('cfg-long'), every: $('cfg-every') },
    cfgSound: $('cfg-sound'),
    cfgError: $('cfg-error'),
    statPrev: $('stat-prev'),
    statNext: $('stat-next'),
    statToday: $('stat-today'),
    statLabel: $('stat-label'),
    statTotal: $('stat-total'),
    statMeta: $('stat-meta'),
    planProgress: $('plan-progress'),
    statRows: $('stat-rows'),
    dist: $('dist'),
    pieSvg: $('pie-svg'),
    pieCaption: $('pie-caption'),
    pieLegend: $('pie-legend'),
    tbTitle: $('tb-title'),
    timeblock: $('timeblock'),
    tbTrack: $('tb-track'),
    tbAxis: $('tb-axis'),
    distEmpty: $('dist-empty'),
    statEmpty: $('stat-empty'),
    bars: $('bars'),
    recList: $('rec-list'),
    recEmpty: $('rec-empty')
  };

  /* =======================================================
     타이머 상태
     ======================================================= */
  function defaultTimer() {
    return {
      mode: 'stopwatch',
      status: 'idle',          // idle | running | paused
      task: null,              // { itemId: string|null, title }
      accumMs: 0,              // 이번 단계에서 이미 지나간 시간(멈췄던 구간 합)
      runStart: 0,             // 지금 돌고 있는 구간의 시작 시각
      phase: 'focus',          // 뽀모도로: focus | short | long
      phaseMs: DEFAULT_CFG.focus * 60000,
      cycle: 0,                // 끝낸 집중 횟수 (긴 휴식 주기 계산용)
      cfg: Object.assign({}, DEFAULT_CFG),
      sound: true
    };
  }

  function parseTimer(raw) {
    const t = defaultTimer();
    if (!raw) return t;
    try {
      const s = JSON.parse(raw);
      if (C.MODES.indexOf(s.mode) !== -1) t.mode = s.mode;
      if (['idle', 'running', 'paused'].indexOf(s.status) !== -1) t.status = s.status;
      if (s.task && typeof s.task === 'object' && typeof s.task.title === 'string') {
        t.task = {
          itemId: typeof s.task.itemId === 'string' && /^e\d+$/.test(s.task.itemId) ? s.task.itemId : null,
          title: s.task.title.slice(0, 60) || '자유 공부'
        };
      }
      if (Number.isFinite(s.accumMs) && s.accumMs >= 0) t.accumMs = s.accumMs;
      if (Number.isFinite(s.runStart) && s.runStart > 0) t.runStart = s.runStart;
      if (['focus', 'short', 'long'].indexOf(s.phase) !== -1) t.phase = s.phase;
      if (Number.isFinite(s.cycle) && s.cycle >= 0) t.cycle = Math.floor(s.cycle);
      if (s.cfg && typeof s.cfg === 'object') {
        Object.keys(CFG_RANGE).forEach((key) => {
          const v = Number(s.cfg[key]);
          if (Number.isInteger(v) && v >= CFG_RANGE[key][0] && v <= CFG_RANGE[key][1]) t.cfg[key] = v;
        });
      }
      t.phaseMs = Number.isFinite(s.phaseMs) && s.phaseMs > 0 ? s.phaseMs : t.cfg[t.phase] * 60000;
      if (typeof s.sound === 'boolean') t.sound = s.sound;
      if (t.status === 'running' && !t.runStart) t.status = 'paused';
    } catch (error) {
      return defaultTimer();
    }
    return t;
  }

  let timer = parseTimer(C.safeGet(KEYS.timer));
  let selectedDate = C.todayISO();
  let followToday = true;
  let tickHandle = null;
  let audioCtx = null;

  function persist() {
    C.safeSet(KEYS.timer, JSON.stringify(timer));
  }

  // 다른 탭이 타이머를 바꿨다면 그 상태를 따른다. (두 탭이 같은 기록을 두 번 남기는 일을 막는다)
  function adoptFresh() {
    const raw = C.safeGet(KEYS.timer);
    if (raw === null || raw === JSON.stringify(timer)) return false;
    timer = parseTimer(raw);
    return true;
  }

  const isRecording = () => timer.mode === 'stopwatch' || timer.phase === 'focus';
  const elapsedMs = () => timer.accumMs + (timer.status === 'running' ? Date.now() - timer.runStart : 0);

  /* ----- 기록 남기기 ----- */
  // 자정을 넘긴 구간은 날짜별로 나눠서 각 날에 센다.
  function splitByDay(startMs, endMs) {
    const pieces = [];
    let cursor = startMs;
    while (cursor < endMs) {
      const d = new Date(cursor);
      const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const pieceEnd = Math.min(endMs, nextMidnight);
      const seconds = Math.round((pieceEnd - cursor) / 1000);
      if (seconds >= 1) pieces.push({ date: C.toISO(d), start: cursor, seconds: seconds });
      cursor = pieceEnd;
    }
    return pieces;
  }

  function finishSegment(startMs, endMs, completed) {
    if (!isRecording()) return;
    const pieces = splitByDay(startMs, endMs);
    if (pieces.length === 0) return;
    const total = pieces.reduce((sum, p) => sum + p.seconds, 0);
    if (!completed && total < MIN_SEGMENT_SEC) return;
    const task = timer.task || { itemId: null, title: '자유 공부' };
    C.addSessions(pieces.map((p, i) => ({
      date: p.date,
      start: p.start,
      seconds: p.seconds,
      mode: timer.mode,
      itemId: task.itemId,
      title: task.title,
      done: Boolean(completed) && i === pieces.length - 1
    })));
  }

  /* =======================================================
     동작
     ======================================================= */
  function unlockAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (error) {
      /* 소리를 못 내도 타이머는 계속 동작 */
    }
  }

  function beep() {
    if (!timer.sound || !audioCtx) return;
    try {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const t0 = audioCtx.currentTime;
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.2, t0 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.7);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.75);
    } catch (error) {
      /* 무시 */
    }
  }

  function startOrResume() {
    adoptFresh();
    unlockAudio();
    if (timer.status === 'running') return;
    if (timer.status === 'idle') {
      timer.accumMs = 0;
      timer.phase = timer.mode === 'pomodoro' ? timer.phase : 'focus';
      timer.phaseMs = timer.cfg[timer.phase] * 60000;
    }
    timer.runStart = Date.now();
    timer.status = 'running';
    persist();
    ensureTicking();
    render();
  }

  function pause() {
    adoptFresh();
    if (timer.status !== 'running') return;
    const end = Date.now();
    finishSegment(timer.runStart, end, false);
    timer.accumMs += end - timer.runStart;
    timer.runStart = 0;
    timer.status = 'paused';
    persist();
    render();
    refreshStats();
  }

  function endSession() {
    adoptFresh();
    if (timer.status === 'running') finishSegment(timer.runStart, Date.now(), false);
    timer.status = 'idle';
    timer.accumMs = 0;
    timer.runStart = 0;
    timer.phase = 'focus';
    timer.phaseMs = timer.cfg.focus * 60000;
    timer.cycle = 0;
    persist();
    render();
    refreshStats();
    C.toast('끝냈어요. 지금까지의 기록은 일일 통계에 저장돼 있어요.');
  }

  function skipBreak() {
    adoptFresh();
    if (timer.mode !== 'pomodoro' || timer.phase === 'focus') return;
    timer.status = 'idle';
    timer.phase = 'focus';
    timer.phaseMs = timer.cfg.focus * 60000;
    timer.accumMs = 0;
    timer.runStart = 0;
    persist();
    render();
  }

  // 뽀모도로 한 단계가 끝났을 때. 끝난 '시각'을 기준으로 계산하므로 늦게 감지돼도 기록이 정확하다.
  function completePhase() {
    if (adoptFresh()) return false;
    const endAt = timer.runStart + (timer.phaseMs - timer.accumMs);
    if (timer.phase === 'focus') {
      finishSegment(timer.runStart, endAt, true);
      timer.cycle += 1;
      const next = timer.cycle % timer.cfg.every === 0 ? 'long' : 'short';
      timer.phase = next;
      timer.phaseMs = timer.cfg[next] * 60000;
      timer.accumMs = 0;
      timer.runStart = endAt;
      beep();
      C.toast(next === 'long' ? '집중 완료! 긴 휴식을 시작해요.' : '집중 완료! 짧은 휴식을 시작해요.');
    } else {
      timer.phase = 'focus';
      timer.phaseMs = timer.cfg.focus * 60000;
      timer.accumMs = 0;
      timer.runStart = 0;
      timer.status = 'idle';
      beep();
      C.toast('휴식이 끝났어요. 준비되면 다음 집중을 시작하세요.');
    }
    persist();
    render();
    refreshStats();
    return true;
  }

  function setMode(mode) {
    adoptFresh();
    if (timer.status !== 'idle' || timer.mode === mode) return;
    timer.mode = mode;
    timer.phase = 'focus';
    timer.phaseMs = timer.cfg.focus * 60000;
    timer.accumMs = 0;
    persist();
    render();
  }

  /* ----- 시간 흐름 ----- */
  function ensureTicking() {
    if (tickHandle === null) tickHandle = window.setInterval(tick, 250);
  }

  // 타이머가 멈추면 반복도 멈춘다. (clearInterval)
  function stopTicking() {
    if (tickHandle !== null) {
      window.clearInterval(tickHandle);
      tickHandle = null;
    }
  }

  function tick() {
    const today = C.todayISO();
    if (followToday && today !== selectedDate) {
      selectedDate = today;
      refreshAll(true);
    }
    let guard = 0;
    while (timer.status === 'running' && timer.mode === 'pomodoro' &&
      elapsedMs() >= timer.phaseMs && guard < 4) {
      guard += 1;
      if (!completePhase()) break;
    }
    renderClock();
    if (timer.status !== 'running') stopTicking();
  }

  /* =======================================================
     그리기 — 타이머
     ======================================================= */
  function liveTodaySeconds() {
    const saved = C.sessionsOn(C.todayISO()).reduce((sum, s) => sum + s.seconds, 0);
    const live = timer.status === 'running' && isRecording() ? (Date.now() - timer.runStart) / 1000 : 0;
    return saved + live;
  }

  function renderClock() {
    const el = elapsedMs();
    let text;
    if (timer.mode === 'stopwatch') {
      text = C.formatClock(el, true);
      els.progress.hidden = true;
    } else {
      text = C.formatClock(Math.max(0, timer.phaseMs - el), false);
      const ratio = Math.min(1, el / timer.phaseMs);
      els.progress.hidden = false;
      els.progressBar.style.width = Math.round(ratio * 100) + '%';
      els.progress.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    }
    els.clock.textContent = text;
    els.todayTotal.textContent = C.formatSeconds(liveTodaySeconds());
    document.title = timer.status === 'running'
      ? text + ' · ' + (timer.mode === 'pomodoro' ? PHASE_LABEL[timer.phase] : '공부 중') + ' - 차근 공부 기록'
      : BASE_TITLE;
  }

  function phaseText() {
    if (timer.mode === 'stopwatch') return '스톱워치 · 멈추지 않고 이어서 재요';
    if (timer.phase === 'focus') {
      return '집중 ' + ((timer.cycle % timer.cfg.every) + 1) + ' / ' + timer.cfg.every;
    }
    return PHASE_LABEL[timer.phase] + ' · 쉬는 시간은 공부 시간에 포함되지 않아요';
  }

  function statusText() {
    const title = timer.task ? timer.task.title : '자유 공부';
    const breaking = timer.mode === 'pomodoro' && timer.phase !== 'focus';
    if (timer.status === 'running') return breaking ? '쉬는 중이에요. 이 시간은 기록되지 않아요.' : '기록 중 · ' + title;
    if (timer.status === 'paused') return '일시정지됨 · ‘이어서 하기’를 누르면 계속 기록해요.';
    return timer.mode === 'pomodoro' ? '‘시작’을 누르면 ' + timer.cfg.focus + '분 집중을 시작해요.' : '‘시작’을 누르면 기록을 시작해요.';
  }

  function render() {
    if (timer.status === 'running') ensureTicking();
    const breaking = timer.mode === 'pomodoro' && timer.phase !== 'focus';
    els.timerCard.classList.toggle('timer--break', breaking);
    els.modeBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.mode === timer.mode));
      btn.disabled = timer.status !== 'idle';
      btn.title = timer.status !== 'idle' ? '먼저 ‘끝내기’를 눌러야 방식을 바꿀 수 있어요.' : '';
    });
    els.phase.textContent = phaseText();
    els.main.textContent = timer.status === 'running' ? '일시정지' : timer.status === 'paused' ? '이어서 하기' : '시작';
    els.skip.hidden = !(breaking && timer.status !== 'idle');
    els.end.disabled = timer.status === 'idle';
    els.select.disabled = timer.status === 'running' && !breaking;
    els.status.textContent = statusText();
    renderClock();
  }

  /* ----- 오늘의 계획 불러오기 ----- */
  function buildTaskOptions() {
    const today = C.todayISO();
    const items = C.itemsOn(today);
    const secBy = new Map();
    C.sessionsOn(today).forEach((s) => {
      if (s.itemId) secBy.set(s.itemId, (secBy.get(s.itemId) || 0) + s.seconds);
    });

    els.select.replaceChildren(h('option', { value: '', text: '자유 공부 (계획 없는 공부)' }));
    items.forEach((item) => {
      els.select.append(h('option', {
        value: item.id,
        text: item.title + ' · 계획 ' + C.formatHours(item.hours) + ' · 공부 ' + C.formatSeconds(secBy.get(item.id) || 0)
      }));
    });

    let chosen = timer.task ? timer.task.itemId : null;
    if (chosen && !items.some((i) => i.id === chosen)) chosen = null;
    if (timer.task === null && items.length > 0) {
      const first = items.find((i) => !i.done) || items[0]; // 처음엔 아직 안 끝낸 첫 계획을 골라 둔다
      chosen = first.id;
    }
    els.select.value = chosen || '';
    const picked = items.find((i) => i.id === chosen);
    const next = { itemId: picked ? picked.id : null, title: picked ? picked.title : '자유 공부' };
    if (!timer.task || timer.task.itemId !== next.itemId || timer.task.title !== next.title) {
      timer.task = next;
      persist();
    }

    els.hint.replaceChildren();
    if (items.length === 0) {
      els.hint.append('오늘 계획된 공부가 없어요. ',
        h('a', { href: 'index.html#planner' }, '플래너'),
        '에서 계획을 만들거나 ',
        h('a', { href: 'diary.html#day' }, '다이어리'),
        '에서 추가하면 여기에 나타나요.');
    } else {
      els.hint.textContent = '오늘 계획된 일 ' + items.length + '개를 불러왔어요.';
    }
  }

  function onTaskChange() {
    const item = C.itemsOn(C.todayISO()).find((i) => i.id === els.select.value);
    timer.task = { itemId: item ? item.id : null, title: item ? item.title : '자유 공부' };
    persist();
    els.status.textContent = statusText();
  }

  /* =======================================================
     그리기 — 일일 통계
     ======================================================= */
  function groupsFor(iso) {
    const items = C.itemsOn(iso);
    const sessions = C.sessionsOn(iso).sort((a, b) => a.start - b.start);
    const byItem = new Map();
    const rows = [];
    items.forEach((item) => {
      const row = { key: item.id, title: item.title, planned: item.hours, seconds: 0, note: '' };
      byItem.set(item.id, row);
      rows.push(row);
    });
    let free = null;
    const gone = new Map();
    sessions.forEach((s) => {
      if (s.itemId && byItem.has(s.itemId)) {
        byItem.get(s.itemId).seconds += s.seconds;
      } else if (s.itemId) {
        if (!gone.has(s.itemId)) gone.set(s.itemId, { key: s.itemId, title: s.title, planned: null, seconds: 0, note: '지금은 없는 계획' });
        gone.get(s.itemId).seconds += s.seconds;
      } else {
        if (!free) free = { key: 'free', title: '자유 공부', planned: null, seconds: 0, note: '' };
        free.seconds += s.seconds;
      }
    });
    if (free) rows.push(free);
    gone.forEach((row) => rows.push(row));
    return { rows: rows, sessions: sessions, items: items };
  }

  function renderStats() {
    const iso = selectedDate;
    const g = groupsFor(iso);
    const total = g.sessions.reduce((sum, s) => sum + s.seconds, 0);
    const pomos = g.sessions.filter((s) => s.done).length;

    els.statLabel.textContent = C.fmtLong(iso) + (iso === C.todayISO() ? ' · 오늘' : '');
    els.statNext.disabled = iso >= C.todayISO();
    els.statTotal.textContent = C.formatSeconds(total);
    els.statMeta.textContent = g.sessions.length === 0
      ? '기록 없음'
      : '완료한 뽀모도로 ' + pomos + '개 · 기록 ' + g.sessions.length + '번';

    // 계획 대비
    els.planProgress.replaceChildren();
    const planned = g.items.reduce((sum, i) => sum + i.hours, 0);
    if (planned > 0) {
      const onPlanned = g.rows.filter((r) => r.planned !== null).reduce((sum, r) => sum + r.seconds, 0);
      const percent = Math.round((onPlanned / (planned * 3600)) * 100);
      els.planProgress.append(
        h('p', { class: 'stats__meta', text: '계획한 공부 ' + C.formatHours(planned) + ' 중 ' + C.formatSeconds(onPlanned) + ' (' + percent + '%)' }),
        h('div', {
          class: 'progress', role: 'progressbar', 'aria-label': '계획 대비 공부 시간',
          'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, percent))
        }, h('div', { class: 'progress__bar', style: 'width:' + Math.min(100, percent) + '%' })));
    }

    // 일 별 내역
    els.statRows.replaceChildren();
    g.rows.forEach((row) => {
      const selected = timer.task && iso === C.todayISO() && timer.task.itemId === (row.planned !== null ? row.key : null) && row.note === '';
      const li = h('li', { class: 'stat-row' + (selected ? ' stat-row--selected' : '') });
      const timeText = row.planned !== null
        ? C.formatSeconds(row.seconds) + ' / 계획 ' + C.formatHours(row.planned)
        : C.formatSeconds(row.seconds);
      li.append(h('div', { class: 'stat-row__top' },
        h('span', { class: 'stat-row__title', text: row.title + (row.note ? ' (' + row.note + ')' : '') }),
        h('span', { class: 'stat-row__time', text: timeText })));
      if (row.planned !== null) {
        const percent = Math.round((row.seconds / (row.planned * 3600)) * 100);
        li.append(h('div', {
          class: 'progress', role: 'progressbar', 'aria-label': row.title + ' 진행률',
          'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, percent))
        }, h('div', { class: 'progress__bar', style: 'width:' + Math.min(100, percent) + '%' })));
      }
      els.statRows.append(li);
    });
    els.statEmpty.hidden = g.rows.length > 0;
    els.statRows.hidden = g.rows.length === 0;

    renderDistribution(g.sessions);
    renderBars();
    renderRecords(g.sessions);
  }

  /* =======================================================
     공부 분포 — 원그래프(카테고리별) + 타임블록(시간대별)
     카테고리 = 기록할 때 고른 할 일 (안 고르면 '자유 공부')
     ======================================================= */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PALETTE = ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#b07aa1', '#76b7b2', '#edc948', '#9c755f'];

  function svg(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach((key) => el.setAttribute(key, attrs[key]));
    return el;
  }

  // 같은 이름의 기록을 하나의 카테고리로 묶고, 많이 공부한 순서로 색을 정한다.
  function categoriesOf(sessions) {
    const map = new Map();
    sessions.forEach((s) => {
      const name = s.title || '자유 공부';
      if (!map.has(name)) map.set(name, { name: name, seconds: 0 });
      map.get(name).seconds += s.seconds;
    });
    const list = Array.from(map.values()).sort((a, b) => b.seconds - a.seconds);
    list.forEach((cat, i) => { cat.color = PALETTE[i % PALETTE.length]; });
    return list;
  }

  function renderDistribution(sessions) {
    const total = sessions.reduce((sum, s) => sum + s.seconds, 0);
    const has = total > 0;
    els.dist.hidden = !has;
    els.timeblock.hidden = !has;
    els.tbTitle.hidden = !has;
    els.distEmpty.hidden = has;
    els.pieSvg.replaceChildren();
    els.pieLegend.replaceChildren();
    els.tbTrack.replaceChildren();
    els.tbAxis.replaceChildren();
    if (!has) return;

    const cats = categoriesOf(sessions);
    const colorOf = new Map(cats.map((c) => [c.name, c.color]));

    /* 원그래프: 원 둘레(stroke-dasharray)를 비율만큼 나눠 그린다. */
    const r = 46;
    const circumference = 2 * Math.PI * r;
    let offset = 0;
    els.pieSvg.append(svg('circle', { cx: 60, cy: 60, r: r, class: 'pie__bg' }));
    cats.forEach((cat) => {
      const len = (cat.seconds / total) * circumference;
      const slice = svg('circle', {
        cx: 60, cy: 60, r: r, class: 'pie__slice',
        stroke: cat.color,
        'stroke-dasharray': len + ' ' + (circumference - len),
        'stroke-dashoffset': String(-offset),
        transform: 'rotate(-90 60 60)'
      });
      const tip = svg('title', {});
      tip.textContent = cat.name + ' ' + C.formatSeconds(cat.seconds);
      slice.append(tip);
      els.pieSvg.append(slice);
      offset += len;
    });
    els.pieCaption.textContent = '';
    els.pieCaption.append(h('strong', { text: C.formatSeconds(total) }), h('span', { text: '순공부' }));

    cats.forEach((cat) => {
      const percent = Math.round((cat.seconds / total) * 100);
      els.pieLegend.append(h('li', { class: 'pie-legend__item' },
        h('span', { class: 'pie-legend__dot', style: 'background:' + cat.color, 'aria-hidden': 'true' }),
        h('span', { class: 'pie-legend__name', text: cat.name }),
        h('span', { class: 'pie-legend__value', text: C.formatSeconds(cat.seconds) + ' · ' + percent + '%' })));
    });

    /* 타임블록: 첫 기록 시각 ~ 마지막 기록 시각을 1시간 단위로 펼쳐 놓고, 기록한 구간을 블록으로 표시 */
    const dayStart = C.parseISO(selectedDate).getTime();
    const HOUR = 3600000;
    const first = Math.min.apply(null, sessions.map((s) => s.start));
    const last = Math.max.apply(null, sessions.map((s) => s.start + s.seconds * 1000));
    const fromH = Math.max(0, Math.floor((first - dayStart) / HOUR));
    let toH = Math.min(24, Math.ceil((last - dayStart) / HOUR));
    if (toH <= fromH) toH = fromH + 1;
    const span = (toH - fromH) * HOUR;
    const base = dayStart + fromH * HOUR;

    sessions.forEach((s) => {
      const left = ((s.start - base) / span) * 100;
      const width = Math.max(0.6, ((s.seconds * 1000) / span) * 100);
      const time = new Date(s.start);
      const end = new Date(s.start + s.seconds * 1000);
      const clock = (d) => C.pad(d.getHours()) + ':' + C.pad(d.getMinutes());
      const label = clock(time) + '–' + clock(end) + ' ' + (s.title || '자유 공부') + ' (' + C.formatSeconds(s.seconds) + ')';
      els.tbTrack.append(h('span', {
        class: 'timeblock__block', title: label, 'aria-label': label, role: 'img',
        style: 'left:' + left + '%;width:' + Math.min(width, 100 - left) + '%;background:' + colorOf.get(s.title || '자유 공부')
      }));
    });

    els.tbTrack.style.setProperty('--hours', String(toH - fromH)); // 1시간마다 눈금선
    const step = toH - fromH > 12 ? 3 : toH - fromH > 6 ? 2 : 1;
    for (let hr = fromH; hr <= toH; hr += step) {
      els.tbAxis.append(h('span', {
        class: 'timeblock__tick', style: 'left:' + (((hr - fromH) / (toH - fromH)) * 100) + '%', text: hr + '시'
      }));
    }
  }

  function renderBars() {
    const map = C.studyByDate();
    const end = C.parseISO(selectedDate);
    const days = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = C.addDays(end, -i);
      const iso = C.toISO(d);
      days.push({ iso: iso, dow: C.DAY_NAMES[d.getDay()], sec: map.get(iso) || 0 });
    }
    const max = Math.max(3600, Math.max.apply(null, days.map((d) => d.sec)));
    els.bars.replaceChildren();
    days.forEach((d) => {
      const minutes = Math.round(d.sec / 60);
      els.bars.append(h('button', {
        class: 'bars__col' + (d.iso === selectedDate ? ' bars__col--selected' : '') + (d.sec === 0 ? ' bars__col--empty' : ''),
        type: 'button',
        'aria-label': C.fmtMD(d.iso) + ' ' + C.DAY_LONG[C.parseISO(d.iso).getDay()] + ' 순공부 ' + C.formatSeconds(d.sec),
        'aria-pressed': String(d.iso === selectedDate),
        onclick: () => selectDate(d.iso)
      },
      h('span', { class: 'bars__track' },
        h('span', { class: 'bars__bar', style: 'height:' + Math.round((d.sec / max) * 100) + '%' })),
      h('span', { class: 'bars__time', text: d.sec ? minutes + '분' : '–' }),
      h('span', { class: 'bars__day', text: d.dow })));
    });
  }

  function renderRecords(sessions) {
    els.recList.replaceChildren();
    const list = sessions.slice().sort((a, b) => b.start - a.start).slice(0, 50);
    list.forEach((s) => {
      const t = new Date(s.start);
      const when = C.pad(t.getHours()) + ':' + C.pad(t.getMinutes());
      els.recList.append(h('li', { class: 'rec' },
        h('span', { class: 'rec__text' },
          h('strong', { text: s.title }),
          h('span', { class: 'rec__meta',
            text: when + ' 시작 · ' + C.formatClock(s.seconds * 1000, false) + ' · ' +
              (s.mode === 'pomodoro' ? (s.done ? '뽀모도로 ✓ 완료' : '뽀모도로') : '스톱워치') })),
        h('button', {
          class: 'icon-btn icon-btn--small', type: 'button',
          'aria-label': when + ' ' + s.title + ' 기록 삭제',
          onclick: () => deleteRecord(s)
        }, '✕')));
    });
    els.recEmpty.hidden = list.length > 0;
  }

  function deleteRecord(session) {
    if (!window.confirm(C.formatSeconds(session.seconds) + ' 기록을 삭제할까요?')) return;
    C.deleteSession(session.id);
    C.toast('기록을 삭제했어요.');
    refreshStats();
    buildTaskOptions();
    renderClock();
  }

  function selectDate(iso) {
    selectedDate = iso;
    followToday = iso === C.todayISO();
    renderStats();
  }

  function shiftDate(n) {
    const next = C.toISO(C.addDays(C.parseISO(selectedDate), n));
    if (next > C.todayISO()) return;
    selectDate(next);
  }

  function refreshStats() {
    C.loadStudy();
    renderStats();
    renderClock();
  }

  // 다른 페이지·탭에서 바뀐 내용까지 다시 읽어서 화면을 맞춘다.
  function refreshAll(syncPlanner) {
    C.reload();
    if (syncPlanner) C.syncFromPlanner();
    buildTaskOptions();
    renderStats();
    render();
  }

  /* =======================================================
     설정
     ======================================================= */
  function fillCfg() {
    Object.keys(els.cfg).forEach((key) => { els.cfg[key].value = String(timer.cfg[key]); });
    els.cfgSound.checked = timer.sound;
  }

  function onCfgChange() {
    els.cfgError.textContent = '';
    const next = {};
    let bad = null;
    Object.keys(CFG_RANGE).forEach((key) => {
      const v = els.cfg[key].valueAsNumber;
      if (!Number.isInteger(v) || v < CFG_RANGE[key][0] || v > CFG_RANGE[key][1]) {
        if (!bad) bad = key;
        els.cfg[key].setAttribute('aria-invalid', 'true');
      } else {
        els.cfg[key].removeAttribute('aria-invalid');
        next[key] = v;
      }
    });
    if (bad) {
      const names = { focus: '집중', short: '짧은 휴식', long: '긴 휴식', every: '긴 휴식 주기' };
      els.cfgError.textContent = names[bad] + ' 값은 ' + CFG_RANGE[bad][0] + '에서 ' + CFG_RANGE[bad][1] + ' 사이의 정수로 입력해 주세요.';
      return;
    }
    adoptFresh();
    timer.cfg = next;
    timer.sound = els.cfgSound.checked;
    if (timer.mode === 'pomodoro' && timer.status === 'idle') timer.phaseMs = next.focus * 60000;
    persist();
    render();
  }

  /* =======================================================
     시작
     ======================================================= */
  function bindEvents() {
    els.modeBtns.forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.mode)));
    els.main.addEventListener('click', () => (timer.status === 'running' ? pause() : startOrResume()));
    els.skip.addEventListener('click', skipBreak);
    els.end.addEventListener('click', endSession);
    els.select.addEventListener('change', onTaskChange);
    els.restoreClose.addEventListener('click', () => { els.restoreNote.hidden = true; });

    Object.keys(els.cfg).forEach((key) => els.cfg[key].addEventListener('change', onCfgChange));
    els.cfgSound.addEventListener('change', onCfgChange);

    els.statPrev.addEventListener('click', () => shiftDate(-1));
    els.statNext.addEventListener('click', () => shiftDate(1));
    els.statToday.addEventListener('click', () => selectDate(C.todayISO()));

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      adoptFresh();
      refreshAll(true);
      tick();
    });
    window.addEventListener('storage', (event) => {
      if (event.key === KEYS.timer) {
        adoptFresh();
        render();
      } else if (event.key === KEYS.study || event.key === KEYS.diary) {
        refreshAll(false);
      } else if (event.key === KEYS.planner) {
        refreshAll(true);
      }
    });
  }

  function init() {
    C.initChrome();
    bindEvents();
    if (!C.safeSet('chageun-probe', '1')) {
      els.notice.append(h('p', { class: 'alert alert--warn',
        text: '이 브라우저에서는 저장소를 쓸 수 없어요. 기록이 새로고침하면 사라져요.' }));
    }

    C.reload();
    C.syncFromPlanner();
    const restored = timer.status === 'running';
    buildTaskOptions();
    fillCfg();
    renderStats();
    render();
    if (restored) els.restoreNote.hidden = false;
    ensureTicking();
    tick();
  }

  init();
})();
