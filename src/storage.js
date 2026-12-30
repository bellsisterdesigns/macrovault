import { localDateKey } from './dates.js';

const STORAGE_KEY = 'macrovault.v1';

export function defaultState() {
  const today = localDateKey();
  return {
    version: 1,
    currentDate: today,
    goals: {
      daily: 2000,
      weekly: 14000,
      todayOverride: null,
    },
    today: {
      date: today,
      entries: [],
    },
    history: {},
    recents: [],
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const base = defaultState();
    return {
      ...base,
      ...parsed,
      goals: { ...base.goals, ...(parsed.goals || {}) },
      today: {
        date: parsed.today?.date || parsed.currentDate || base.today.date,
        entries: Array.isArray(parsed.today?.entries) ? parsed.today.entries : [],
      },
      history: parsed.history && typeof parsed.history === 'object' ? parsed.history : {},
      recents: Array.isArray(parsed.recents) ? parsed.recents : [],
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function sumCalories(entries = []) {
  return entries.reduce((total, entry) => total + (Number(entry.calories) || 0), 0);
}

export function effectiveGoal(state, dateKey = state.currentDate) {
  const override = state.goals.todayOverride;
  if (override && override.date === dateKey && Number(override.calories) > 0) {
    return Number(override.calories);
  }
  return Number(state.goals.daily) || 2000;
}

export function archiveDay(state, dateKey, entries, goal) {
  state.history[dateKey] = {
    date: dateKey,
    calories: sumCalories(entries),
    goal,
    entries: clone(entries),
  };
}

export function rolloverIfNeeded(state, todayKey = localDateKey()) {
  if (state.currentDate === todayKey) {
    state.today.date = todayKey;
    if (state.goals.todayOverride && state.goals.todayOverride.date !== todayKey) {
      state.goals.todayOverride = null;
    }
    return false;
  }

  if (state.currentDate) {
    archiveDay(state, state.currentDate, state.today.entries || [], effectiveGoal(state, state.currentDate));
  }

  state.currentDate = todayKey;
  state.today = { date: todayKey, entries: [] };
  if (state.goals.todayOverride && state.goals.todayOverride.date !== todayKey) {
    state.goals.todayOverride = null;
  }
  return true;
}

export function rememberRecent(state, food) {
  const recent = {
    id: food.id,
    name: food.name,
    brand: food.brand || '',
    calories: food.calories,
    servingLabel: food.servingLabel,
    source: food.source,
    barcode: food.barcode || null,
  };
  state.recents = [recent, ...state.recents.filter((item) => item.id !== recent.id)].slice(0, 12);
}

export function dayRecord(state, dateKey) {
  if (dateKey === state.currentDate) {
    return {
      date: dateKey,
      calories: sumCalories(state.today.entries),
      goal: effectiveGoal(state, dateKey),
      entries: state.today.entries,
    };
  }
  return (
    state.history[dateKey] || {
      date: dateKey,
      calories: 0,
      goal: Number(state.goals.daily) || 2000,
      entries: [],
    }
  );
}
