/* =========================================================
   차근 플래너 - script.js
   1) 계획 계산 로직 (DOM과 무관한 순수 함수)
   2) 화면 그리기 / 이벤트 처리
   ========================================================= */
(function () {
  'use strict';

  /* ---------- 설정값 ---------- */
  const STORAGE_KEY = 'chageun-planner-v2'; // v2: 시간 단위가 1분
  const MAX_MINUTES = 960; // 하루 최대 16시간
  const MAX_TASKS = 20;
  const MAX_FUTURE_DAYS = 365;
  const TOAST_DURATION = 3000; // 알림이 사라지는 시간(ms)

  // data.json을 불러오지 못했을 때 쓰는 기본 내용
  const FALLBACK_DATA = {
    samples: [
      { name: '기말 프로젝트 만들기', minutes: 90, offsetDays: 19 },
      { name: '전공 과제 제출', minutes: 45, offsetDays: 6 }
    ]
  };

  /* =======================================================
     1. 계획 계산 로직 (순수 함수)
     ======================================================= */
  // ==== PLAN LOGIC START ====
  // 계획의 시간 단위는 1분이다. (units = 분)
  const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

  const pad = (n) => String(n).padStart(2, '0');

  function toISO(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function parseISO(iso) {
    const parts = iso.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function addDays(date, n) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
  }

  function diffDays(a, b) {
    return Math.round((a.getTime() - b.getTime()) / 86400000);
  }

  function formatDate(iso) {
    const d = parseISO(iso);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + DAY_NAMES[d.getDay()] + ')';
  }

  function formatRelative(iso, todayISO) {
    const diff = diffDays(parseISO(iso), parseISO(todayISO));
    if (diff === 0) return '오늘';
    if (diff === 1) return '내일';
    if (diff > 1) return diff + '일 뒤';
    return Math.abs(diff) + '일 전';
  }

  // 분 → "1시간 20분" 같은 글자
  function formatUnits(minutes) {
    const total = Math.round(minutes);
    if (total <= 0) return '0분';
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    if (hours > 0 && rest > 0) return hours + '시간 ' + rest + '분';
    if (hours > 0) return hours + '시간';
    return rest + '분';
  }

  function putUnits(day, task, amount) {
    if (amount <= 0) return 0;
    const existing = day.items.find((item) => item.taskId === task.id);
    if (existing) {
      existing.units += amount;
    } else {
      day.items.push({ taskId: task.id, name: task.name, units: amount, deadline: task.deadline });
    }
    day.used += amount;
    return amount;
  }

  /**
   * 마감이 빠른 할 일부터 하루 가능 시간 안에서 날짜별로 채운다.
   * - 각 할 일은 오늘~마감일(또는 마감 하루 전)까지 매일 '하루에 쓸 시간'만큼 담는다.
   * - 하루 합계가 가능 시간을 넘으면 넘친 만큼 shortages에 기록한다.
   */
  function buildPlan(tasks, settings, startISO) {
    const start = parseISO(startISO);
    const capacity = Math.max(1, Math.round(settings.dailyMinutes));

    const overdue = [];
    const active = [];
    tasks.forEach((task) => {
      if (diffDays(parseISO(task.deadline), start) < 0) overdue.push(task);
      else active.push(task);
    });
    active.sort((a, b) => a.deadline.localeCompare(b.deadline) || a.id - b.id);

    const result = {
      startISO: startISO,
      settings: { dailyMinutes: settings.dailyMinutes, weekends: settings.weekends, buffer: settings.buffer },
      days: [],
      shortages: [],
      overdue: overdue.map((task) => ({ taskId: task.id, name: task.name })),
      stale: false
    };
    if (active.length === 0) return result;

    const lastIndex = diffDays(parseISO(active[active.length - 1].deadline), start);
    const days = [];
    for (let i = 0; i <= lastIndex; i += 1) {
      const date = addDays(start, i);
      const weekday = date.getDay();
      days.push({
        date: toISO(date),
        usable: settings.weekends || (weekday !== 0 && weekday !== 6),
        used: 0,
        items: []
      });
    }

    const usableUpTo = (endIndex) => days.slice(0, endIndex + 1).filter((day) => day.usable);

    // 각 할 일은 "하루에 쓸 분"만큼을 오늘부터 마감일까지 매일 채운다.
    active.forEach((task) => {
      const perDay = Math.max(1, Math.round(task.minutes));
      const deadlineIndex = diffDays(parseISO(task.deadline), start);

      let windowDays = usableUpTo(deadlineIndex);
      // 마감 하루 전에 끝내기 옵션: 마감 전날까지만 채운다.
      if (settings.buffer && deadlineIndex >= 2) windowDays = usableUpTo(deadlineIndex - 1);

      let lacking = 0;
      windowDays.forEach((day) => {
        const put = putUnits(day, task, Math.min(perDay, capacity - day.used));
        lacking += perDay - put; // 그날 못 채운 분
      });
      if (lacking > 0) {
        result.shortages.push({ taskId: task.id, name: task.name, units: lacking });
      }
    });

    result.days = days
      .filter((day) => day.items.length > 0)
      .map((day) => ({ date: day.date, units: day.used, items: day.items }));
    return result;
  }
  // ==== PLAN LOGIC END ====

  /* =======================================================
     2. 화면 / 이벤트
     ======================================================= */
  const $ = (id) => document.getElementById(id);

  const els = {
    taskForm: $('task-form'),
    taskName: $('task-name'),
    taskNameError: $('task-name-error'),
    taskDeadline: $('task-deadline'),
    taskDeadlineError: $('task-deadline-error'),
    taskMinutes: $('task-minutes'),
    taskMinutesPreview: $('task-minutes-hint'),
    taskMinutesError: $('task-minutes-error'),
    sampleBtn: $('sample-btn'),
    taskList: $('task-list'),
    taskEmpty: $('task-empty'),
    taskCount: $('task-count'),
    taskHelp: $('task-help'),
    planForm: $('plan-form'),
    dailyMinutes: $('daily-minutes'),
    dailyMinutesError: $('daily-minutes-error'),
    optWeekends: $('opt-weekends'),
    optBuffer: $('opt-buffer'),
    planError: $('plan-error'),
    resetBtn: $('reset-btn'),
    resultTitle: $('result-title'),
    summary: $('summary'),
    summaryText: $('summary-text'),
    progressTrack: $('progress-track'),
    progressBar: $('progress-bar'),
    progressText: $('progress-text'),
    planAlerts: $('plan-alerts'),
    planGrid: $('plan-grid'),
    planEmpty: $('plan-empty'),
    toast: $('toast'),
    prefillNote: $('prefill-note')
  };

  const state = {
    tasks: [],
    nextId: 1,
    plan: null,
    done: {},
    settings: { dailyMinutes: 180, weekends: true, buffer: true },
    samples: FALLBACK_DATA.samples
  };

  let toastTimer = null;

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
    } catch (error) {
      /* 저장 실패는 무시 */
    }
  }

  function saveState() {
    safeSet(STORAGE_KEY, JSON.stringify({
      tasks: state.tasks,
      nextId: state.nextId,
      plan: state.plan,
      done: state.done,
      settings: state.settings
    }));
  }

  function isValidTask(task) {
    return task && typeof task === 'object' &&
      Number.isInteger(task.id) &&
      typeof task.name === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(task.deadline) &&
      typeof task.minutes === 'number' && task.minutes >= 1;
  }

  function isValidPlan(plan) {
    return plan && typeof plan === 'object' &&
      typeof plan.startISO === 'string' &&
      Array.isArray(plan.days) &&
      plan.days.every((day) => typeof day.date === 'string' && typeof day.units === 'number' &&
        Array.isArray(day.items) &&
        day.items.every((item) => typeof item.name === 'string' && typeof item.units === 'number' &&
          Number.isInteger(item.taskId)));
  }

  function loadState() {
    const raw = safeGet(STORAGE_KEY);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.tasks)) state.tasks = saved.tasks.filter(isValidTask);
      if (saved.settings && typeof saved.settings === 'object') {
        const minutes = Number(saved.settings.dailyMinutes);
        if (minutes >= 1 && minutes <= MAX_MINUTES) state.settings.dailyMinutes = Math.round(minutes);
        state.settings.weekends = saved.settings.weekends !== false;
        state.settings.buffer = saved.settings.buffer !== false;
      }
      if (isValidPlan(saved.plan)) {
        state.plan = saved.plan;
        state.plan.shortages = Array.isArray(saved.plan.shortages) ? saved.plan.shortages : [];
        state.plan.overdue = Array.isArray(saved.plan.overdue) ? saved.plan.overdue : [];
      }
      if (saved.done && typeof saved.done === 'object') state.done = saved.done;
      const maxId = state.tasks.reduce((max, task) => Math.max(max, task.id), 0);
      state.nextId = Math.max(Number(saved.nextId) || 1, maxId + 1);
    } catch (error) {
      /* 저장된 데이터가 깨졌다면 새로 시작 */
    }
  }

  /* ---------- 알림 (setTimeout으로 자동으로 사라짐) ---------- */
  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, TOAST_DURATION);
  }

  /* ---------- 폼 검증 ---------- */
  function showError(input, errorEl, message) {
    errorEl.textContent = message;
    input.setAttribute('aria-invalid', 'true');
  }

  function clearError(input, errorEl) {
    errorEl.textContent = '';
    input.removeAttribute('aria-invalid');
  }

  function clearTaskErrors() {
    clearError(els.taskName, els.taskNameError);
    clearError(els.taskDeadline, els.taskDeadlineError);
    clearError(els.taskMinutes, els.taskMinutesError);
  }

  function maxDeadlineISO() {
    return toISO(addDays(new Date(), MAX_FUTURE_DAYS));
  }

  function setupDateLimits() {
    els.taskDeadline.min = toISO(new Date());
    els.taskDeadline.max = maxDeadlineISO();
  }

  function onTaskSubmit(event) {
    event.preventDefault();
    clearTaskErrors();

    const name = els.taskName.value.trim();
    const deadline = els.taskDeadline.value;
    const minutes = els.taskMinutes.valueAsNumber;
    const today = toISO(new Date());
    let firstInvalid = null;

    const fail = (input, errorEl, message) => {
      showError(input, errorEl, message);
      if (!firstInvalid) firstInvalid = input;
    };

    if (!name) {
      fail(els.taskName, els.taskNameError, '할 일 이름을 입력해 주세요.');
    }

    if (!deadline) {
      fail(els.taskDeadline, els.taskDeadlineError, '마감일을 선택해 주세요.');
    } else if (deadline < today) {
      fail(els.taskDeadline, els.taskDeadlineError, '마감일은 오늘 이후로 정해 주세요.');
    } else if (deadline > maxDeadlineISO()) {
      fail(els.taskDeadline, els.taskDeadlineError, '마감일은 1년 안으로 정해 주세요.');
    }

    if (Number.isNaN(minutes)) {
      fail(els.taskMinutes, els.taskMinutesError, '하루에 쓸 시간을 분 단위로 입력해 주세요.');
    } else if (!Number.isInteger(minutes)) {
      fail(els.taskMinutes, els.taskMinutesError, '분은 소수 없이 정수로 입력해 주세요.');
    } else if (minutes < 1 || minutes > MAX_MINUTES) {
      fail(els.taskMinutes, els.taskMinutesError, '1분에서 ' + MAX_MINUTES + '분(16시간) 사이로 입력해 주세요.');
    }

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    if (state.tasks.length >= MAX_TASKS) {
      showToast('할 일은 최대 ' + MAX_TASKS + '개까지 추가할 수 있어요.');
      return;
    }

    addTask(name, deadline, minutes);
    els.taskForm.reset();
    updateMinutesPreview();
    els.taskName.focus();
    afterTasksChanged();
    showToast('‘' + name + '’을(를) 추가했어요.');
  }

  /* ---------- 할 일 목록 ---------- */
  function addTask(name, deadline, minutes) {
    state.tasks.push({ id: state.nextId, name: name, deadline: deadline, minutes: minutes });
    state.nextId += 1;
    state.tasks.sort((a, b) => a.deadline.localeCompare(b.deadline) || a.id - b.id);
  }

  // markStale: 할 일을 추가·수정했을 때만 '계획 다시 만들기' 안내를 띄운다.
  function afterTasksChanged(markStale) {
    renderTasks();
    if (state.plan) {
      if (markStale !== false) state.plan.stale = true;
      renderPlan();
    }
    saveState();
  }

  // 분 입력칸 아래에 "= 1시간 20분"처럼 바로 보여 준다.
  function updateMinutesPreview() {
    const value = els.taskMinutes.valueAsNumber;
    els.taskMinutesPreview.textContent = Number.isInteger(value) && value >= 1 && value <= MAX_MINUTES
      ? '= ' + formatUnits(value) + ' (매일)'
      : '분 단위로 입력해요. 3분, 15분, 80분도 괜찮아요.';
  }

  function renderTasks() {
    const todayISO = toISO(new Date());
    els.taskList.replaceChildren();
    els.taskCount.textContent = String(state.tasks.length);
    els.taskEmpty.hidden = state.tasks.length > 0;
    els.taskHelp.hidden = state.tasks.length === 0;

    state.tasks.forEach((task) => {
      const item = document.createElement('li');
      item.className = 'task-list__item';

      const info = document.createElement('div');
      const name = document.createElement('span');
      name.className = 'task-list__name';
      name.textContent = task.name;
      const meta = document.createElement('span');
      meta.className = 'task-list__meta';
      meta.textContent = '마감 ' + formatDate(task.deadline) + ' · ' +
        formatRelative(task.deadline, todayISO) + ' · 하루 ' + formatUnits(task.minutes);
      info.append(name, meta);

      const makeButton = (action, label, text, extraClass) => {
        const btn = document.createElement('button');
        btn.className = 'icon-btn icon-btn--small' + (extraClass ? ' ' + extraClass : '');
        btn.type = 'button';
        btn.dataset.id = String(task.id);
        btn.dataset.action = action;
        btn.setAttribute('aria-label', '‘' + task.name + '’ ' + label);
        btn.textContent = text;
        return btn;
      };
      const buttons = document.createElement('div');
      buttons.className = 'task-list__buttons';
      buttons.append(
        makeButton('edit', '수정', '✎'),
        makeButton('clear-plan', '계획만 지우기', '계획 지우기', 'task-list__text-btn'),
        makeButton('delete', '삭제', '✕')
      );

      item.append(info, buttons);
      els.taskList.append(item);
    });
  }

  // 할 일 하나의 날짜별 계획을 모두 지운다. (할 일 자체는 그대로)
  function removePlanOfTask(taskId) {
    const plan = state.plan;
    if (!plan) return 0;
    let dayCount = 0;
    plan.days.forEach((day) => {
      const before = day.items.length;
      day.items = day.items.filter((item) => item.taskId !== taskId);
      if (day.items.length !== before) dayCount += 1;
      day.units = day.items.reduce((sum, item) => sum + item.units, 0);
    });
    plan.days = plan.days.filter((day) => day.items.length > 0);
    plan.shortages = plan.shortages.filter((item) => item.taskId !== taskId);
    plan.overdue = plan.overdue.filter((item) => item.taskId !== taskId);
    Object.keys(state.done).forEach((key) => {
      if (key.split('|')[1] === String(taskId)) delete state.done[key];
    });
    if (plan.days.length === 0 && plan.shortages.length === 0 && plan.overdue.length === 0) state.plan = null;
    return dayCount;
  }

  function planDayCount(taskId) {
    if (!state.plan) return 0;
    return state.plan.days.filter((day) => day.items.some((item) => item.taskId === taskId)).length;
  }

  function onTaskListClick(event) {
    const button = event.target.closest('button[data-id]');
    if (!button) return;
    const id = Number(button.dataset.id);
    const target = state.tasks.find((task) => task.id === id);
    if (!target) return;
    const action = button.dataset.action;

    if (action === 'edit') {
      // 입력칸으로 내용을 옮기고 목록에서는 잠시 뺀다. '할 일 추가'를 누르면 다시 들어간다.
      els.taskName.value = target.name;
      els.taskDeadline.value = target.deadline;
      els.taskMinutes.value = String(target.minutes);
      updateMinutesPreview();
      state.tasks = state.tasks.filter((task) => task.id !== id);
      afterTasksChanged(true);
      showToast('왼쪽 입력칸으로 옮겼어요. 고친 뒤 ‘할 일 추가’를 눌러 주세요.');
      els.taskName.focus();
      return;
    }

    if (action === 'clear-plan') {
      const days = planDayCount(id);
      if (days === 0) {
        showToast('‘' + target.name + '’은(는) 아직 만들어진 계획이 없어요.');
        return;
      }
      if (!window.confirm('‘' + target.name + '’의 날짜별 계획 ' + days + '일치를 모두 지울까요?\n(할 일은 목록에 그대로 남아요)')) return;
      removePlanOfTask(id);
      afterTasksChanged(false);
      showToast('‘' + target.name + '’의 계획을 모두 지웠어요.');
      return;
    }

    const days = planDayCount(id);
    const extra = days > 0 ? '\n날짜별 계획 ' + days + '일치도 함께 지워져요.' : '';
    if (!window.confirm('‘' + target.name + '’ 할 일을 삭제할까요?' + extra)) return;
    state.tasks = state.tasks.filter((task) => task.id !== id);
    removePlanOfTask(id);
    afterTasksChanged(false);
    showToast('‘' + target.name + '’을(를) 삭제했어요.');
    const nextButton = els.taskList.querySelector('button[data-id]');
    (nextButton || els.taskName).focus();
  }

  function onSampleClick() {
    const today = new Date();
    let added = 0;
    state.samples.forEach((sample) => {
      const exists = state.tasks.some((task) => task.name === sample.name);
      if (exists || state.tasks.length >= MAX_TASKS) return;
      addTask(sample.name, toISO(addDays(today, sample.offsetDays)), sample.minutes);
      added += 1;
    });
    if (added === 0) {
      showToast('이미 예시를 불러왔어요.');
      return;
    }
    afterTasksChanged();
    showToast('예시 할 일 ' + added + '개를 불러왔어요.');
  }

  function onReset() {
    if (!window.confirm('입력한 할 일과 계획을 모두 지울까요?')) return;
    state.tasks = [];
    state.plan = null;
    state.done = {};
    renderTasks();
    renderPlan();
    saveState();
    showToast('처음 상태로 돌렸어요.');
  }

  /* ---------- 계획 만들기 ---------- */
  function applySettingsToForm() {
    els.dailyMinutes.value = String(state.settings.dailyMinutes);
    els.optWeekends.checked = state.settings.weekends;
    els.optBuffer.checked = state.settings.buffer;
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function onPlanSubmit(event) {
    event.preventDefault();
    clearError(els.dailyMinutes, els.dailyMinutesError);
    els.planError.textContent = '';

    const dailyMinutes = els.dailyMinutes.valueAsNumber;
    if (Number.isNaN(dailyMinutes)) {
      showError(els.dailyMinutes, els.dailyMinutesError, '하루에 쓸 수 있는 시간을 분 단위로 입력해 주세요.');
      els.dailyMinutes.focus();
      return;
    }
    if (!Number.isInteger(dailyMinutes) || dailyMinutes < 1 || dailyMinutes > MAX_MINUTES) {
      showError(els.dailyMinutes, els.dailyMinutesError, '1분에서 ' + MAX_MINUTES + '분(16시간) 사이의 정수로 입력해 주세요.');
      els.dailyMinutes.focus();
      return;
    }
    if (state.tasks.length === 0) {
      els.planError.textContent = '먼저 할 일을 하나 이상 추가해 주세요.';
      els.taskName.focus();
      return;
    }

    state.settings = {
      dailyMinutes: dailyMinutes,
      weekends: els.optWeekends.checked,
      buffer: els.optBuffer.checked
    };
    state.plan = buildPlan(state.tasks, state.settings, toISO(new Date()));
    pruneDone();
    renderPlan();
    saveState();
    showToast('계획이 만들어졌어요! 오늘 할 몫부터 확인해 보세요.');

    document.getElementById('result').scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start'
    });
    els.resultTitle.focus({ preventScroll: true });
  }

  function keyOf(date, taskId) {
    return date + '|' + taskId;
  }

  // 새 계획에 없는 항목의 체크 기록은 정리
  function pruneDone() {
    const valid = new Set();
    state.plan.days.forEach((day) => {
      day.items.forEach((item) => valid.add(keyOf(day.date, item.taskId)));
    });
    Object.keys(state.done).forEach((key) => {
      if (!valid.has(key)) delete state.done[key];
    });
  }

  /* ---------- 계획 그리기 ---------- */
  function addAlert(kind, message) {
    const box = document.createElement('p');
    box.className = 'alert' + (kind === 'warn' ? ' alert--warn' : '');
    box.textContent = message;
    els.planAlerts.append(box);
  }

  function renderPlan() {
    const plan = state.plan;
    els.planGrid.replaceChildren();
    els.planAlerts.replaceChildren();
    els.planEmpty.hidden = Boolean(plan);
    els.summary.hidden = !plan;
    if (!plan) return;

    const todayISO = toISO(new Date());

    if (plan.stale) {
      addAlert('info', '할 일이 바뀌었어요. ‘계획 만들기’를 다시 눌러야 새 계획에 반영돼요.');
    } else if (plan.startISO !== todayISO) {
      addAlert('info', '이 계획은 ' + formatDate(plan.startISO) + '에 만들었어요. 지난 날짜는 흐리게 보여요. ' +
        '오늘 기준으로 다시 나누려면 ‘계획 만들기’를 눌러 주세요.');
    }
    plan.overdue.forEach((task) => {
      addAlert('warn', '‘' + task.name + '’은(는) 마감일이 이미 지나서 계획에서 뺐어요.');
    });
    plan.shortages.forEach((shortage) => {
      addAlert('warn', '‘' + shortage.name + '’은(는) ' + formatUnits(shortage.units) +
        '만큼 시간이 모자라요. 하루 작업 시간을 늘리거나 마감일을 늦춰 보세요.');
    });

    const totalUnits = plan.days.reduce((sum, day) => sum + day.units, 0);
    const dayCount = plan.days.length;
    if (dayCount === 0) {
      els.summaryText.textContent = '계획에 넣을 수 있는 할 일이 없어요.';
    } else {
      const taskIds = new Set();
      plan.days.forEach((day) => day.items.forEach((item) => taskIds.add(item.taskId)));
      els.summaryText.textContent = '할 일 ' + taskIds.size + '개를 ' + dayCount + '일에 나눠 담았어요. ' +
        '총 ' + formatUnits(totalUnits) + ', 하루 평균 약 ' + formatUnits(Math.round(totalUnits / dayCount)) + '예요.';
    }

    plan.days.forEach((day) => {
      els.planGrid.append(createDayCard(day, todayISO));
    });
    updateProgress();
  }

  function createDayCard(day, todayISO) {
    const card = document.createElement('article');
    card.className = 'day-card';
    if (day.date === todayISO) card.classList.add('day-card--today');
    else if (day.date < todayISO) card.classList.add('day-card--past');

    const head = document.createElement('div');
    head.className = 'day-card__head';
    const title = document.createElement('h3');
    title.className = 'day-card__title';
    title.textContent = formatDate(day.date);
    const badges = document.createElement('div');
    badges.className = 'day-card__badges';
    const relative = document.createElement('span');
    relative.className = 'day-card__badge' + (day.date === todayISO ? ' day-card__badge--today' : '');
    relative.textContent = formatRelative(day.date, todayISO);
    const doneBadge = document.createElement('span');
    doneBadge.className = 'day-card__badge day-card__badge--done';
    doneBadge.textContent = '✓ 완료';
    doneBadge.hidden = true;
    badges.append(relative, doneBadge);
    head.append(title, badges);

    const list = document.createElement('ul');
    list.className = 'day-card__items';

    day.items.forEach((item) => {
      const key = keyOf(day.date, item.taskId);
      const li = document.createElement('li');
      li.className = 'plan-item';

      const label = document.createElement('label');
      label.className = 'plan-item__label';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'plan-item__check';
      check.checked = Boolean(state.done[key]);
      const text = document.createElement('span');
      text.className = 'plan-item__name';
      text.textContent = item.name;
      if (item.deadline === day.date) {
        const tag = document.createElement('span');
        tag.className = 'plan-item__tag';
        tag.textContent = '마감';
        text.append(tag);
      }
      label.append(check, text);

      const time = document.createElement('span');
      time.className = 'plan-item__time';
      time.textContent = formatUnits(item.units);

      li.classList.toggle('plan-item--done', check.checked);
      li.append(label, time);
      list.append(li);

      check.addEventListener('change', () => {
        const before = progressPercent();
        if (check.checked) state.done[key] = true;
        else delete state.done[key];
        li.classList.toggle('plan-item--done', check.checked);
        refreshCard(card, day, doneBadge);
        updateProgress();
        saveState();
        if (before < 100 && progressPercent() === 100) {
          showToast('모든 계획을 끝냈어요! 정말 수고했어요 🎉');
        }
      });
    });

    const total = document.createElement('p');
    total.className = 'day-card__total';
    const totalLabel = document.createElement('span');
    totalLabel.textContent = '이 날의 몫';
    const totalValue = document.createElement('strong');
    totalValue.textContent = formatUnits(day.units);
    total.append(totalLabel, totalValue);

    card.append(head, list, total);
    refreshCard(card, day, doneBadge);
    return card;
  }

  function refreshCard(card, day, doneBadge) {
    const allDone = day.items.every((item) => state.done[keyOf(day.date, item.taskId)]);
    card.classList.toggle('day-card--complete', allDone);
    doneBadge.hidden = !allDone;
  }

  function progressTotals() {
    let total = 0;
    let done = 0;
    if (!state.plan) return { total: 0, done: 0 };
    state.plan.days.forEach((day) => {
      day.items.forEach((item) => {
        total += item.units;
        if (state.done[keyOf(day.date, item.taskId)]) done += item.units;
      });
    });
    return { total: total, done: done };
  }

  function progressPercent() {
    const totals = progressTotals();
    return totals.total ? Math.round((totals.done / totals.total) * 100) : 0;
  }

  function updateProgress() {
    const totals = progressTotals();
    const percent = progressPercent();
    els.progressBar.style.width = percent + '%';
    els.progressTrack.setAttribute('aria-valuenow', String(percent));
    els.progressText.textContent = totals.total
      ? '진행률 ' + percent + '% · ' + formatUnits(totals.done) + ' / ' + formatUnits(totals.total) + ' 완료'
      : '';
  }

  /* ---------- 데이터 불러오기 (fetch + async/await + try...catch) ---------- */
  async function loadData() {
    try {
      const response = await fetch('data.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('데이터 응답 오류 (' + response.status + ')');
      const data = await response.json();
      const samples = Array.isArray(data.samples) ? data.samples.filter((v) => v && typeof v.name === 'string' &&
        Number.isInteger(v.minutes) && v.minutes >= 1 && Number.isInteger(v.offsetDays)) : [];
      return { samples: samples.length ? samples : FALLBACK_DATA.samples, failed: false };
    } catch (error) {
      console.error('data.json을 불러오지 못했어요:', error);
      return { samples: FALLBACK_DATA.samples, failed: true };
    }
  }

  /* ---------- 시작 ---------- */
  function bindEvents() {
    els.taskForm.addEventListener('submit', onTaskSubmit);
    [
      [els.taskName, els.taskNameError],
      [els.taskDeadline, els.taskDeadlineError],
      [els.taskMinutes, els.taskMinutesError],
      [els.dailyMinutes, els.dailyMinutesError]
    ].forEach((pair) => {
      pair[0].addEventListener('input', () => clearError(pair[0], pair[1]));
    });
    els.taskMinutes.addEventListener('input', updateMinutesPreview);
    els.taskList.addEventListener('click', onTaskListClick);
    els.sampleBtn.addEventListener('click', onSampleClick);
    els.planForm.addEventListener('submit', onPlanSubmit);
    els.resetBtn.addEventListener('click', onReset);

  }

  /* ---------- 다이어리에서 넘어온 일정으로 입력칸 채우기 ---------- */
  // 주소가 index.html?name=이름&deadline=2026-12-10#planner 형태일 때만 동작한다.
  function applyPrefill() {
    let params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch (error) {
      return;
    }
    const name = (params.get('name') || '').trim().slice(0, 40);
    const deadline = params.get('deadline') || '';
    if (!name && !deadline) return;

    const validDeadline = /^\d{4}-\d{2}-\d{2}$/.test(deadline) &&
      deadline >= toISO(new Date()) && deadline <= maxDeadlineISO();
    if (name) els.taskName.value = name;
    if (validDeadline) els.taskDeadline.value = deadline;

    // textContent로 넣으므로 주소에 들어 있는 글자가 HTML로 해석되지 않는다.
    els.prefillNote.textContent = '다이어리의 일정에서 가져왔어요' +
      (name ? ': ‘' + name + '’' : '') + (validDeadline ? ' · 마감 ' + formatDate(deadline) : '') +
      '. 하루에 쓸 시간(분)만 입력하고 ‘할 일 추가’를 눌러 주세요.';
    els.prefillNote.hidden = false;

    // 새로고침할 때 다시 채워지지 않도록 주소에서 값을 지운다.
    try {
      window.history.replaceState(null, '', window.location.pathname + '#planner');
    } catch (error) {
      /* 주소 갱신 실패는 무시 */
    }
    els.taskMinutes.focus();
  }

  async function init() {
    window.Chageun.initChrome(); // 테마 선택과 모바일 메뉴 (common.js)
    bindEvents();
    setupDateLimits();
    loadState();
    applySettingsToForm();
    renderTasks();
    renderPlan();
    applyPrefill();

    const result = await loadData();
    state.samples = result.samples;
    if (result.failed) {
      showToast('예시 데이터를 불러오지 못해서 기본 예시로 대신할게요.');
    }
  }

  init();
})();
