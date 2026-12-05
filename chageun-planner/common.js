/* =========================================================
   차근 플래너 - common.js
   다이어리(diary.html)와 공부 기록(study.html)이 함께 쓰는 코드.
   - 날짜·시간 도우미, 저장소 읽기/쓰기
   - 다이어리 데이터(공부 계획, 일정, 메모) + 플래너 추천 계획 동기화
   - 공부 기록 데이터(세션)
   - 테마 / 모바일 메뉴 / 알림
   저장 키를 나눠서, 한 페이지가 다른 페이지의 데이터를 덮어쓰지 않게 한다.
     chageun-planner-v2 : 플래너 (script.js만 씀, 다이어리가 진행 체크만 반영)
     chageun-diary-v1   : 다이어리 (공부 계획·일정·메모·확정)
     chageun-study-v1   : 공부 기록 세션 (공부 기록 페이지만 씀)
     chageun-timer-v1   : 실행 중인 타이머 상태 (공부 기록 페이지만 씀)
   ========================================================= */
(function () {
  'use strict';

  const KEYS = {
    planner: 'chageun-planner-v2', // v2: 계획의 시간 단위가 30분 → 1분으로 바뀌어서 키를 새로 씀
    diary: 'chageun-diary-v1',
    study: 'chageun-study-v1',
    timer: 'chageun-timer-v1',
    theme: 'chageun-theme',
    heat: 'chageun-heat',
    view: 'chageun-diary-view'
  };

  const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];
  const DAY_LONG = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const STATUSES = ['recommended', 'edited', 'removed', 'custom'];
  const MODES = ['stopwatch', 'pomodoro'];

  // 다이어리에 직접 적는 일정의 종류
  const CATEGORIES = [
    { key: 'exam', label: '시험', icon: '📝', hint: '시험' },
    { key: 'deadline', label: '과제 마감', icon: '📌', hint: '과제 마감' },
    { key: 'birthday', label: '생일', icon: '🎂', hint: '친구 생일 등' },
    { key: 'anniversary', label: '기념일', icon: '💝', hint: '기념일' },
    { key: 'appointment', label: '약속', icon: '🤝', hint: '약속' },
    { key: 'reservation', label: '예약', icon: '💇', hint: '미용실·병원 예약 등' },
    { key: 'other', label: '기타', icon: '⭐', hint: '그 밖의 일정' }
  ];
  const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);

  /* ---------- 날짜 · 시간 도우미 ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const toISO = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const todayISO = () => toISO(new Date());

  function parseISO(iso) {
    const p = iso.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function isValidISO(s) {
    return typeof s === 'string' && ISO_RE.test(s) && toISO(parseISO(s)) === s;
  }

  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  const startOfWeek = (d) => addDays(d, -d.getDay()); // 일요일 시작
  const isLeapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

  function shiftMonths(d, n) {
    const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
    t.setDate(Math.min(d.getDate(), daysInMonth(t.getFullYear(), t.getMonth())));
    return t;
  }

  function fmtMD(iso) {
    const d = parseISO(iso);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }

  function fmtLong(iso) {
    const d = parseISO(iso);
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + DAY_NAMES[d.getDay()] + ')';
  }

  // 시간(소수) → "1시간 30분"
  function formatHours(hours) {
    const mins = Math.round(hours * 60);
    const hh = Math.floor(mins / 60);
    const mm = mins % 60;
    if (hh && mm) return hh + '시간 ' + mm + '분';
    if (hh) return hh + '시간';
    return mm + '분';
  }

  // 초 → "1시간 20분" (1분 미만은 '1분 미만')
  function formatSeconds(sec) {
    const s = Math.max(0, Math.round(sec));
    if (s === 0) return '0분';
    if (s < 60) return '1분 미만';
    return formatHours(Math.round(s / 60) / 60);
  }

  // 밀리초 → "01:05:09" 또는 "05:09"
  function formatClock(ms, withHours) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const hh = Math.floor(total / 3600);
    const mm = Math.floor((total % 3600) / 60);
    const ss = total % 60;
    return (withHours || hh > 0)
      ? pad(hh) + ':' + pad(mm) + ':' + pad(ss)
      : pad(mm) + ':' + pad(ss);
  }

  function isHalfStep(value) {
    return Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
  }

  /* ---------- 저장소 (막혀 있어도 앱은 계속 동작) ---------- */
  function safeGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function safeSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      return false;
    }
  }

  /* =======================================================
     데이터
     ======================================================= */
  const data = {
    items: [],          // 공부 계획 (추천·수정됨·내가 추가·삭제한 추천)
    memos: {},          // 날짜 → 하루 메모
    confirmed: {},      // 날짜 → 계획 확정 여부
    events: [],         // 시험·마감·생일·약속 같은 일정
    sessions: [],       // 공부 기록(순공부 구간)
    nextId: 1,
    studyNextId: 1,
    deadlines: {},      // 날짜 → 플래너 할 일 마감 (플래너에서 읽어 옴)
    hasPlan: false,
    storageOk: true
  };

  function newId(prefix) {
    const id = prefix + data.nextId;
    data.nextId += 1;
    return id;
  }

  /* ----- 공부 계획 항목 ----- */
  function validItem(i) {
    return i && typeof i === 'object' &&
      typeof i.id === 'string' && /^e\d+$/.test(i.id) &&
      isValidISO(i.date) &&
      typeof i.title === 'string' && i.title.trim() !== '' &&
      typeof i.hours === 'number' && i.hours >= 1 / 60 - 1e-9 && i.hours <= 24 &&
      STATUSES.indexOf(i.status) !== -1;
  }

  function normalizeItem(i) {
    const item = {
      id: i.id,
      date: i.date,
      title: i.title.slice(0, 60),
      hours: i.hours,
      done: Boolean(i.done),
      status: i.status
    };
    if (typeof i.recId === 'string' && i.status !== 'custom') {
      item.recId = i.recId;
      const o = i.orig;
      item.orig = o && isValidISO(o.date) && typeof o.title === 'string' && typeof o.hours === 'number'
        ? { date: o.date, title: o.title, hours: o.hours }
        : { date: i.date, title: item.title, hours: i.hours };
    } else {
      item.status = 'custom';
    }
    return item;
  }

  /* ----- 일정 (시험·마감·생일·약속 …) ----- */
  function validEvent(e) {
    return e && typeof e === 'object' &&
      typeof e.id === 'string' && /^v\d+$/.test(e.id) &&
      isValidISO(e.date) &&
      typeof e.title === 'string' && e.title.trim() !== '';
  }

  function normalizeEvent(e) {
    return {
      id: e.id,
      date: e.date,
      title: e.title.slice(0, 60),
      category: CATEGORY_KEYS.indexOf(e.category) !== -1 ? e.category : 'other',
      time: typeof e.time === 'string' && TIME_RE.test(e.time) ? e.time : '',
      yearly: e.yearly === true
    };
  }

  /* ----- 공부 기록 세션 ----- */
  function validSession(s) {
    return s && typeof s === 'object' &&
      typeof s.id === 'string' && /^s\d+$/.test(s.id) &&
      isValidISO(s.date) &&
      typeof s.seconds === 'number' && s.seconds >= 1 && s.seconds <= 86400 &&
      typeof s.start === 'number';
  }

  function normalizeSession(s) {
    return {
      id: s.id,
      date: s.date,
      start: s.start,
      seconds: Math.round(s.seconds),
      mode: MODES.indexOf(s.mode) !== -1 ? s.mode : 'stopwatch',
      itemId: typeof s.itemId === 'string' && /^e\d+$/.test(s.itemId) ? s.itemId : null,
      title: typeof s.title === 'string' && s.title ? s.title.slice(0, 60) : '자유 공부',
      done: s.done === true
    };
  }

  /* ----- 읽기 / 쓰기 ----- */
  function loadStudy() {
    data.sessions = [];
    data.studyNextId = 1;
    const raw = safeGet(KEYS.study);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.sessions)) data.sessions = saved.sessions.filter(validSession).map(normalizeSession);
      const maxN = data.sessions.reduce((max, s) => Math.max(max, Number(s.id.slice(1)) || 0), 0);
      data.studyNextId = Math.max(Number(saved.nextId) || 1, maxN + 1);
    } catch (error) {
      /* 깨진 기록은 무시하고 새로 시작 */
    }
  }

  function saveStudy() {
    const ok = safeSet(KEYS.study, JSON.stringify({ version: 1, sessions: data.sessions, nextId: data.studyNextId }));
    if (!ok) data.storageOk = false;
  }

  // 저장소에서 다시 읽는다. (다른 탭·다른 페이지에서 바뀐 내용을 반영할 때)
  function reload() {
    data.items = [];
    data.memos = {};
    data.confirmed = {};
    data.events = [];
    data.nextId = 1;

    const raw = safeGet(KEYS.diary);
    if (raw) {
      try {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved.items)) data.items = saved.items.filter(validItem).map(normalizeItem);
        if (Array.isArray(saved.events)) data.events = saved.events.filter(validEvent).map(normalizeEvent);
        if (saved.memos && typeof saved.memos === 'object') {
          Object.keys(saved.memos).forEach((key) => {
            if (isValidISO(key) && typeof saved.memos[key] === 'string' && saved.memos[key]) {
              data.memos[key] = saved.memos[key].slice(0, 500);
            }
          });
        }
        if (saved.confirmed && typeof saved.confirmed === 'object') {
          Object.keys(saved.confirmed).forEach((key) => {
            if (isValidISO(key) && saved.confirmed[key] === true) data.confirmed[key] = true;
          });
        }
        const ids = data.items.map((i) => Number(i.id.slice(1)) || 0)
          .concat(data.events.map((e) => Number(e.id.slice(1)) || 0));
        data.nextId = Math.max(Number(saved.nextId) || 1, Math.max(0, Math.max.apply(null, ids)) + 1);
      } catch (error) {
        /* 저장된 데이터가 깨졌다면 새로 시작 */
      }
    }
    loadStudy();
  }

  function saveDiary() {
    const ok = safeSet(KEYS.diary, JSON.stringify({
      version: 2,
      items: data.items,
      events: data.events,
      memos: data.memos,
      confirmed: data.confirmed,
      nextId: data.nextId
    }));
    if (!ok) data.storageOk = false;
  }

  // 공부 기록은 항상 최신 저장 내용을 읽은 뒤 더해서 쓴다. (탭이 둘 열려 있어도 안전)
  function addSessions(list) {
    loadStudy();
    list.forEach((s) => {
      data.sessions.push(normalizeSession(Object.assign({}, s, { id: 's' + data.studyNextId })));
      data.studyNextId += 1;
    });
    saveStudy();
  }

  function deleteSession(id) {
    loadStudy();
    data.sessions = data.sessions.filter((s) => s.id !== id);
    saveStudy();
  }

  /* ----- 플래너(추천 계획) 읽기 · 동기화 ----- */
  function validPlan(plan) {
    return plan && typeof plan === 'object' && Array.isArray(plan.days) &&
      plan.days.every((day) => day && isValidISO(day.date) && Array.isArray(day.items) &&
        day.items.every((item) => item && typeof item.name === 'string' &&
          typeof item.units === 'number' && Number.isInteger(item.taskId)));
  }

  function readPlanner() {
    const raw = safeGet(KEYS.planner);
    if (!raw) return { ok: true, plan: null, done: {}, tasks: [] };
    try {
      const saved = JSON.parse(raw);
      return {
        ok: true,
        plan: validPlan(saved.plan) ? saved.plan : null,
        done: saved.done && typeof saved.done === 'object' ? saved.done : {},
        tasks: Array.isArray(saved.tasks)
          ? saved.tasks.filter((t) => t && typeof t.name === 'string' && isValidISO(t.deadline))
          : []
      };
    } catch (error) {
      return { ok: false };
    }
  }

  /**
   * 플래너의 최신 추천 계획을 다이어리에 맞춘다.
   * - 새 추천 항목은 '추천'으로 추가한다.
   * - 손대지 않은 추천은 플래너의 최신 값을 따라간다.
   * - 수정했거나 삭제한 추천은 사용자의 선택을 지킨다.
   * - 새 계획에서 사라진 추천은 지우되, 사용자가 고친 일정은 '내가 추가'로 남긴다.
   */
  function syncFromPlanner() {
    const planner = readPlanner();
    if (!planner.ok) return;

    data.deadlines = {};
    planner.tasks.forEach((task) => {
      if (!data.deadlines[task.deadline]) data.deadlines[task.deadline] = [];
      data.deadlines[task.deadline].push(task.name);
    });
    data.hasPlan = Boolean(planner.plan);

    const planItems = new Map();
    if (planner.plan) {
      planner.plan.days.forEach((day) => {
        day.items.forEach((item) => {
          const recId = day.date + '|' + item.taskId;
          planItems.set(recId, {
            recId: recId,
            date: day.date,
            title: item.name.slice(0, 60),
            hours: item.units / 60, // units = 분
            done: Boolean(planner.done[recId])
          });
        });
      });
    }

    const byRec = new Map();
    data.items.forEach((i) => { if (i.recId) byRec.set(i.recId, i); });

    planItems.forEach((p) => {
      const orig = { date: p.date, title: p.title, hours: p.hours };
      const existing = byRec.get(p.recId);
      if (!existing) {
        data.items.push({
          id: newId('e'), date: p.date, title: p.title, hours: p.hours,
          done: p.done, status: 'recommended', recId: p.recId, orig: orig
        });
        return;
      }
      existing.orig = orig;
      if (existing.status === 'recommended') {
        existing.date = p.date;
        existing.title = p.title;
        existing.hours = p.hours;
        existing.done = p.done;
      }
    });

    data.items = data.items.filter((i) => {
      if (!i.recId || planItems.has(i.recId)) return true;
      if (i.status === 'edited') {
        i.status = 'custom';
        delete i.recId;
        delete i.orig;
        return true;
      }
      return false;
    });

    saveDiary();
  }

  // 다이어리에서 체크한 내용을 플래너 진행률에도 반영
  function writeBackDone(item) {
    const raw = safeGet(KEYS.planner);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;
      if (!saved.done || typeof saved.done !== 'object') saved.done = {};
      if (item.done) saved.done[item.recId] = true;
      else delete saved.done[item.recId];
      safeSet(KEYS.planner, JSON.stringify(saved));
    } catch (error) {
      /* 플래너 저장 형식이 다르면 건드리지 않음 */
    }
  }

  /* ----- 조회 ----- */
  const itemsOn = (iso) => data.items.filter((i) => i.date === iso && i.status !== 'removed');

  function occurrenceISO(ev, year) {
    const parts = ev.date.split('-').map(Number);
    const day = parts[1] === 2 && parts[2] === 29 && !isLeapYear(year) ? 28 : parts[2];
    return year + '-' + pad(parts[1]) + '-' + pad(day);
  }

  function occursOn(ev, iso) {
    if (!ev.yearly) return ev.date === iso;
    if (iso < ev.date) return false;
    return occurrenceISO(ev, Number(iso.slice(0, 4))) === iso;
  }

  // 시간이 있는 일정이 뒤로, 없는 일정(종일)이 앞으로 오게 정렬
  function eventsOn(iso) {
    return data.events.filter((e) => occursOn(e, iso)).sort((a, b) => {
      if (a.time !== b.time) return a.time === '' ? -1 : b.time === '' ? 1 : a.time.localeCompare(b.time);
      return a.id.localeCompare(b.id, undefined, { numeric: true });
    });
  }

  // 오늘(fromISO) 이후 가장 가까운 날짜. 지났고 반복도 아니면 null
  function nextOccurrence(ev, fromISO) {
    if (!ev.yearly) return ev.date >= fromISO ? ev.date : null;
    const startYear = Math.max(Number(ev.date.slice(0, 4)), Number(fromISO.slice(0, 4)));
    for (let y = startYear; y <= startYear + 1; y += 1) {
      const iso = occurrenceISO(ev, y);
      if (iso >= fromISO && iso >= ev.date) return iso;
    }
    return null;
  }

  const sessionsOn = (iso) => data.sessions.filter((s) => s.date === iso);

  function studyByDate() {
    const map = new Map();
    data.sessions.forEach((s) => map.set(s.date, (map.get(s.date) || 0) + s.seconds));
    return map;
  }

  const categoryOf = (key) => CATEGORIES.find((c) => c.key === key) || CATEGORIES[CATEGORIES.length - 1];

  /* =======================================================
     화면 공통 (테마, 모바일 메뉴, 알림)
     ======================================================= */
  // DOM 만들기 도우미. 사용자가 쓴 글은 항상 textContent로 넣어서 HTML로 해석되지 않게 한다.
  function h(tag, props) {
    const el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach((key) => {
        const value = props[key];
        if (value === null || value === undefined || value === false) return;
        if (key === 'class') el.className = value;
        else if (key === 'text') el.textContent = value;
        else if (key === 'dataset') Object.assign(el.dataset, value);
        else if (key.indexOf('on') === 0) el.addEventListener(key.slice(2), value);
        else if (value === true) el.setAttribute(key, '');
        else el.setAttribute(key, value);
      });
    }
    for (let i = 2; i < arguments.length; i += 1) {
      const kid = arguments[i];
      if (kid === null || kid === undefined || kid === false) continue;
      if (Array.isArray(kid)) kid.forEach((k) => el.append(k));
      else el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  let toastTimer = null;

  function toast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove('is-visible'), 3000);
  }

  /* ----- 테마: 깔끔(clean) / 야간(night) / 그림일기(kitsch) ----- */
  const THEMES = [
    { key: 'clean', label: '깔끔' },
    { key: 'night', label: '야간' },
    { key: 'kitsch', label: '일기장' }
  ];

  // 예전 저장값(light/dark)도 알아본다.
  function normalizeTheme(value) {
    if (value === 'dark') return 'night';
    if (value === 'light') return 'clean';
    return THEMES.some((t) => t.key === value) ? value : null;
  }

  function loadKitschFont() {
    if (document.getElementById('kitsch-font')) return;
    const link = document.createElement('link');
    link.id = 'kitsch-font';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Gaegu:wght@400;700&family=Jua&display=swap';
    document.head.append(link);
  }

  function applyTheme(theme) {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'night');
    root.classList.toggle('kitsch', theme === 'kitsch');
    if (theme === 'kitsch') loadKitschFont();
  }

  function initChrome() {
    const themeSelect = document.getElementById('theme-select');
    const menuBtn = document.getElementById('menu-toggle');
    const nav = document.getElementById('site-nav');

    function setMenu(open) {
      nav.classList.toggle('is-open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
    }

    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const current = normalizeTheme(safeGet(KEYS.theme)) || (prefersDark ? 'night' : 'clean');
    themeSelect.replaceChildren();
    THEMES.forEach((t) => {
      const option = document.createElement('option');
      option.value = t.key;
      option.textContent = t.label;
      themeSelect.append(option);
    });
    themeSelect.value = current;
    applyTheme(current);
    themeSelect.addEventListener('change', () => {
      applyTheme(themeSelect.value);
      safeSet(KEYS.theme, themeSelect.value);
    });
    menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
    nav.addEventListener('click', (event) => {
      if (event.target.closest('a')) setMenu(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && nav.classList.contains('is-open')) {
        setMenu(false);
        menuBtn.focus();
      }
    });
  }

  window.Chageun = {
    KEYS, DAY_NAMES, DAY_LONG, CATEGORIES, MODES,
    data,
    pad, toISO, todayISO, parseISO, isValidISO, addDays, daysInMonth, startOfWeek, shiftMonths,
    fmtMD, fmtLong, formatHours, formatSeconds, formatClock, isHalfStep,
    safeGet, safeSet,
    newId, reload, loadStudy, saveDiary, addSessions, deleteSession,
    syncFromPlanner, readPlanner, writeBackDone,
    itemsOn, eventsOn, nextOccurrence, sessionsOn, studyByDate, categoryOf,
    h, toast, initChrome
  };
})();
