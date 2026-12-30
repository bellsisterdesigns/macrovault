import './styles.css';
import { COMMON_FOODS, searchCommonFoods } from './commonFoods.js';
import {
  formatDayLabel,
  lastNDateKeys,
  localDateKey,
  msUntilNextMidnight,
  weekDateKeys,
} from './dates.js';
import { extractBarcode, lookupBarcode, searchFoods } from './nutrition.js';
import { startScanner, stopScanner } from './scanner.js';
import {
  dayRecord,
  effectiveGoal,
  loadState,
  rememberRecent,
  rolloverIfNeeded,
  saveState,
  sumCalories,
} from './storage.js';
import { caloriesForQuantity, formatCalories } from './units.js';

const RING_RADIUS = 54;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const ui = {
  tab: 'today',
  sheet: null,
  toast: '',
  searchQuery: '',
  searchStatus: '',
  searchHits: [],
  searching: false,
  selectedFood: null,
  quantity: 1,
  editingId: null,
  focusSearch: false,
  scannerError: '',
  barcodeInput: '737628064502',
  barcodeStatus: '',
  historyFocus: null,
};

let state = loadState();
let midnightTimer = null;
let searchTimer = null;
let toastTimer = null;

function persist() {
  saveState(state);
}

function applyRollover() {
  const changed = rolloverIfNeeded(state);
  if (changed) persist();
  return changed;
}

function scheduleMidnight() {
  clearTimeout(midnightTimer);
  midnightTimer = setTimeout(() => {
    if (applyRollover()) {
      showToast('New day, fresh vault. Yesterday is saved in History.');
    }
    render();
    scheduleMidnight();
  }, msUntilNextMidnight() + 400);
}

function showToast(message) {
  ui.toast = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast = '';
    render();
  }, 2400);
}

function todayCalories() {
  return sumCalories(state.today.entries);
}

function motivationFor(consumed, goal) {
  const ratio = goal > 0 ? consumed / goal : 0;
  if (consumed === 0) return 'A fresh vault. Log your first bite and start strong.';
  if (ratio < 0.25) return 'Strong start. Every log is a win.';
  if (ratio < 0.5) return 'Momentum is building. Keep stacking good choices.';
  if (ratio < 0.75) return 'Halfway hero. Stay locked in.';
  if (ratio < 0.9) return 'Almost there. Finish the day proud.';
  if (ratio < 1) return 'Goal in sight. You’ve got this.';
  if (ratio < 1.08) return 'Goal crushed. MacroVault secured.';
  return 'Over today’s goal. Tomorrow is a brand-new vault.';
}

function weekStats() {
  const keys = weekDateKeys();
  const days = keys.map((key) => dayRecord(state, key));
  const consumed = days.reduce((total, day) => total + day.calories, 0);
  const weeklyGoal = Number(state.goals.weekly) || 14000;
  const elapsed = keys.filter((key) => key <= state.currentDate).length || 1;
  return {
    keys,
    days,
    consumed,
    weeklyGoal,
    dailyAverageGoal: Math.round(weeklyGoal / 7),
    averageSoFar: Math.round(consumed / elapsed),
  };
}

function openSheet(name) {
  ui.sheet = name;
  ui.scannerError = '';
  ui.barcodeStatus = '';
  if (name === 'add') {
    ui.searchQuery = '';
    ui.searchHits = [];
    ui.searchStatus = '';
    ui.searching = false;
    ui.focusSearch = true;
  }
  render();
  if (name === 'scan') {
    queueMicrotask(() => bootScanner());
  }
}

async function closeSheet() {
  if (ui.sheet === 'scan') await stopScanner();
  ui.sheet = null;
  ui.selectedFood = null;
  ui.editingId = null;
  ui.quantity = 1;
  render();
}

function addFood(food, quantity = 1) {
  const calories = caloriesForQuantity(food.calories, quantity);
  const entry = {
    id: `entry-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    foodId: food.id,
    name: food.name,
    brand: food.brand || '',
    servingLabel: food.servingLabel,
    quantity,
    baseCalories: food.calories,
    calories,
    source: food.source,
    barcode: food.barcode || null,
    loggedAt: new Date().toISOString(),
  };
  state.today.entries.unshift(entry);
  rememberRecent(state, food);
  persist();
  showToast(`${food.name} added · ${formatCalories(calories)} cal`);
}

function updateEntry(entryId, quantity) {
  const entry = state.today.entries.find((item) => item.id === entryId);
  if (!entry) return;
  entry.quantity = quantity;
  entry.calories = caloriesForQuantity(entry.baseCalories, quantity);
  persist();
}

function deleteEntry(entryId) {
  state.today.entries = state.today.entries.filter((item) => item.id !== entryId);
  persist();
  showToast('Removed from today’s log');
}

async function runSearch(query) {
  ui.searchQuery = query;
  ui.searching = true;
  ui.searchStatus = 'Searching Open Food Facts and USDA…';
  render();

  const localHits = searchCommonFoods(query).map((food) => ({ ...food }));
  try {
    const result = await searchFoods(query);
    const merged = [...localHits, ...result.foods].sort((a, b) => {
      const an = a.name.toLowerCase();
      const bn = b.name.toLowerCase();
      const q = query.trim().toLowerCase();
      const score = (food, name) =>
        (food.source === 'common' ? 50 : 0) + (name === q ? 40 : name.startsWith(q) ? 20 : 0);
      return score(b, bn) - score(a, an);
    });
    ui.searchHits = merged;
    if (result.foods.length) {
      const labels = result.sources.map((label) =>
        label === 'Open Food Facts Search' ? 'Open Food Facts' : label,
      );
      ui.searchStatus = `Live results from ${[...new Set(labels)].join(' + ')}`;
    } else if (localHits.length) {
      ui.searchHits = localHits;
      ui.searchStatus = 'Live lookup missed. Showing familiar foods and custom entry.';
    } else {
      ui.searchStatus = 'No matches yet. Add a custom food below.';
    }
  } catch (error) {
    ui.searchHits = localHits;
    ui.searchStatus = localHits.length
      ? 'Live lookup is busy. Showing familiar foods — or add a custom food.'
      : `Lookup paused (${error.message}). You can still add a custom food.`;
  } finally {
    ui.searching = false;
    render();
  }
}

async function bootScanner() {
  const mount = document.getElementById('scanner-region');
  if (!mount) return;
  try {
    await startScanner('scanner-region', async (decoded) => {
      const code = extractBarcode(decoded);
      if (!code) {
        ui.barcodeStatus = 'QR read, but no barcode digits were found.';
        render();
        return;
      }
      ui.barcodeInput = code;
      await handleBarcodeLookup(code);
    });
    ui.scannerError = '';
  } catch (error) {
    const raw = error?.message || '';
    ui.scannerError = /device not found|NotFoundError|Permission|NotAllowed/i.test(raw)
      ? 'Camera unavailable on this device. Enter the barcode below.'
      : raw || 'Camera unavailable. Enter the barcode manually.';
    render();
  }
}

async function handleBarcodeLookup(code) {
  ui.barcodeStatus = `Looking up ${code}…`;
  render();
  try {
    const food = await lookupBarcode(code);
    await stopScanner();
    ui.selectedFood = food;
    ui.quantity = 1;
    ui.sheet = 'confirm';
    ui.barcodeStatus = '';
    render();
  } catch (error) {
    ui.barcodeStatus = error.message || 'Barcode lookup failed.';
    render();
  }
}

function sourceLabel(source) {
  if (source === 'usda') return 'USDA';
  if (source === 'openfoodfacts') return 'Open Food Facts';
  if (source === 'custom') return 'Custom';
  return 'Staple';
}

function renderRing(consumed, goal) {
  const ratio = goal > 0 ? Math.min(consumed / goal, 1.15) : 0;
  const offset = RING_CIRCUMFERENCE * (1 - Math.min(ratio, 1));
  const over = consumed > goal;
  return `
    <div class="ring-wrap" data-testid="calorie-ring">
      <svg viewBox="0 0 140 140" aria-hidden="true">
        <defs>
          <linearGradient id="ringGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="${over ? '#fb7185' : '#2dd4bf'}"></stop>
            <stop offset="100%" stop-color="${over ? '#fbbf24' : '#fbbf24'}"></stop>
          </linearGradient>
        </defs>
        <circle class="ring-track" cx="70" cy="70" r="${RING_RADIUS}"></circle>
        <circle
          class="ring-value"
          cx="70"
          cy="70"
          r="${RING_RADIUS}"
          stroke-dasharray="${RING_CIRCUMFERENCE}"
          stroke-dashoffset="${offset}"
        ></circle>
      </svg>
      <div class="ring-center">
        <div class="consumed" data-testid="calories-consumed">${formatCalories(consumed)}</div>
        <div class="label">calories eaten</div>
        <div class="remain" data-testid="calories-remaining">${
          consumed <= goal
            ? `${formatCalories(goal - consumed)} left`
            : `${formatCalories(consumed - goal)} over`
        }</div>
      </div>
    </div>
  `;
}

function renderToday() {
  const consumed = todayCalories();
  const goal = effectiveGoal(state);
  const week = weekStats();
  const weekPct = Math.min(100, Math.round((week.consumed / week.weeklyGoal) * 100));
  const recents = state.recents.length ? state.recents : COMMON_FOODS.slice(0, 6);

  return `
    <section class="hero">
      ${renderRing(consumed, goal)}
      <p class="motivation" data-testid="motivation">${motivationFor(consumed, goal)}</p>
      <div class="stat-row">
        <div class="stat"><strong data-testid="goal-value">${formatCalories(goal)}</strong><span>Today’s goal</span></div>
        <div class="stat"><strong>${formatCalories(consumed)}</strong><span>Eaten</span></div>
        <div class="stat"><strong>${formatCalories(Math.max(goal - consumed, 0))}</strong><span>Remaining</span></div>
      </div>
    </section>

    <section class="week-card">
      <div class="week-head">
        <h2>This week</h2>
        <span class="muted">${formatCalories(week.consumed)} / ${formatCalories(week.weeklyGoal)} cal</span>
      </div>
      <div class="progress-bar" aria-hidden="true"><span style="width:${weekPct}%"></span></div>
      <p class="muted" style="margin:8px 0 0">Daily average goal ${formatCalories(week.dailyAverageGoal)} · so far ${formatCalories(week.averageSoFar)} / day</p>
    </section>

    <section class="panel">
      <div class="section-head">
        <h2>Quick add</h2>
        <span class="muted">Recents</span>
      </div>
      <div class="chips" data-testid="recents">
        ${recents
          .map(
            (food) => `
          <button class="recent-card" data-quick-add="${food.id}">
            <strong>${escapeHtml(food.name)}</strong>
            <span>${formatCalories(food.calories)} cal · ${escapeHtml(food.servingLabel)}</span>
          </button>`,
          )
          .join('')}
      </div>
    </section>

    <section class="panel">
      <div class="section-head">
        <h2>Today’s log</h2>
        <span class="muted">${state.today.entries.length} items</span>
      </div>
      <div class="entry-list" data-testid="today-log">
        ${
          state.today.entries.length
            ? state.today.entries
                .map(
                  (entry) => `
            <article class="entry">
              <div>
                <strong>${escapeHtml(entry.name)}</strong>
                <span>${entry.quantity} × ${escapeHtml(entry.servingLabel)} · ${formatCalories(entry.calories)} cal</span>
              </div>
              <div class="entry-actions">
                <button class="tiny-btn" data-edit="${entry.id}" aria-label="Edit ${escapeHtml(entry.name)}">✎</button>
                <button class="tiny-btn" data-delete="${entry.id}" aria-label="Delete ${escapeHtml(entry.name)}">✕</button>
              </div>
            </article>`,
                )
                .join('')
            : '<p class="empty">Nothing logged yet. Tap Add Food or Scan.</p>'
        }
      </div>
    </section>
  `;
}

function renderHistory() {
  const days = lastNDateKeys(14).map((key) => dayRecord(state, key));
  const week = weekStats();
  const focus = ui.historyFocus ? dayRecord(state, ui.historyFocus) : null;

  return `
    <section class="week-card">
      <div class="week-head">
        <h2>Weekly trend</h2>
        <span class="muted">${formatCalories(week.averageSoFar)} cal/day</span>
      </div>
      <div class="progress-bar"><span style="width:${Math.min(100, Math.round((week.consumed / week.weeklyGoal) * 100))}%"></span></div>
      <p class="muted" style="margin:8px 0 0">Weekly goal ${formatCalories(week.weeklyGoal)} · daily average target ${formatCalories(week.dailyAverageGoal)}</p>
    </section>
    <section class="panel">
      <div class="section-head"><h2>History</h2><span class="muted">Saved on this device</span></div>
      <div class="history-list" data-testid="history-list">
        ${days
          .map((day) => {
            const pct = day.goal ? Math.min(100, Math.round((day.calories / day.goal) * 100)) : 0;
            return `
              <button class="history-day" data-history-day="${day.date}">
                <div>
                  <strong>${formatDayLabel(day.date, state.currentDate)}</strong>
                  <span>${formatCalories(day.calories)} / ${formatCalories(day.goal)} cal · ${pct}%</span>
                </div>
                <span>${day.entries.length} ${day.entries.length === 1 ? 'food' : 'foods'}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    </section>
    ${
      focus
        ? `<section class="panel">
            <div class="section-head"><h2>${formatDayLabel(focus.date, state.currentDate)}</h2></div>
            <div class="entry-list">
              ${
                focus.entries.length
                  ? focus.entries
                      .map(
                        (entry) => `
                    <article class="entry">
                      <div>
                        <strong>${escapeHtml(entry.name)}</strong>
                        <span>${entry.quantity} × ${escapeHtml(entry.servingLabel)} · ${formatCalories(entry.calories)} cal</span>
                      </div>
                    </article>`,
                      )
                      .join('')
                  : '<p class="empty">No foods saved for this day.</p>'
              }
            </div>
          </section>`
        : ''
    }
  `;
}

function renderGoals() {
  const override = state.goals.todayOverride;
  const week = weekStats();
  return `
    <section class="goal-card">
      <h2>Daily baseline</h2>
      <p class="muted">Your usual calorie target, used every day unless you override today.</p>
      <form id="goal-form">
        <div class="field">
          <label for="daily-goal">Calories per day</label>
          <input id="daily-goal" name="daily" type="number" min="800" max="8000" step="10" value="${state.goals.daily}" />
        </div>
        <div class="field">
          <label for="weekly-goal">Weekly goal</label>
          <input id="weekly-goal" name="weekly" type="number" min="5600" max="56000" step="50" value="${state.goals.weekly}" />
        </div>
        <p class="muted">Daily average from weekly goal: <strong>${formatCalories(week.dailyAverageGoal)} cal/day</strong></p>
        <div class="field">
          <label for="today-override">Today-only override</label>
          <input id="today-override" name="override" type="number" min="500" max="8000" step="10" placeholder="e.g. 1000" value="${
            override?.date === state.currentDate ? override.calories : ''
          }" />
        </div>
        <div class="row-2">
          <button class="primary-btn" type="submit">Save goals</button>
          <button class="ghost-btn" type="button" id="clear-override">Clear today override</button>
        </div>
      </form>
    </section>
    <section class="panel">
      <h2>How goals work</h2>
      <p class="muted">The ring uses today’s override when set, otherwise your daily baseline. History keeps each day’s total so weekly trends stay honest after midnight.</p>
    </section>
  `;
}

function renderAddSheet() {
  const hits = ui.searchHits.length ? ui.searchHits : searchCommonFoods(ui.searchQuery);
  return `
    <div class="sheet-backdrop" data-close-sheet>
      <div class="sheet" role="dialog" aria-label="Add food">
        <div class="section-head">
          <h2>Add Food</h2>
          <button class="tiny-btn" data-close-sheet aria-label="Close">✕</button>
        </div>
        <input class="search-box" id="food-search" data-testid="food-search" placeholder="Search banana, yogurt, oats…" value="${escapeHtml(ui.searchQuery)}" />
        <p class="muted" data-testid="search-status">${ui.searching ? 'Searching…' : ui.searchStatus || 'Search the web, or pick a staple below.'}</p>
        <div class="hit-list" data-testid="search-results">
          ${hits
            .map(
              (food) => `
            <button class="search-hit" data-pick-food="${escapeHtml(food.id)}">
              <div>
                <strong>${escapeHtml(food.name)}</strong>
                <span>${escapeHtml(food.brand || sourceLabel(food.source))} · ${escapeHtml(food.servingLabel)}</span>
              </div>
              <div class="hit-meta">
                <strong>${formatCalories(food.calories)}</strong>
                <span class="badge">${sourceLabel(food.source)}</span>
              </div>
            </button>`,
            )
            .join('')}
        </div>
        <section class="panel">
          <h2>Custom food</h2>
          <form id="custom-food-form">
            <div class="field"><label for="custom-name">Name</label><input id="custom-name" required placeholder="Homemade chili" /></div>
            <div class="row-2">
              <div class="field"><label for="custom-cals">Calories</label><input id="custom-cals" type="number" min="1" required placeholder="320" /></div>
              <div class="field"><label for="custom-serving">US serving</label><input id="custom-serving" placeholder="1 cup" value="1 serving" /></div>
            </div>
            <button class="primary-btn" type="submit">Add custom food</button>
          </form>
        </section>
      </div>
    </div>
  `;
}

function renderConfirmSheet() {
  const food = ui.selectedFood;
  if (!food) return '';
  const calories = caloriesForQuantity(food.calories, ui.quantity);
  return `
    <div class="sheet-backdrop" data-close-sheet>
      <div class="sheet" role="dialog" aria-label="Confirm food">
        <div class="section-head">
          <h2>${ui.editingId ? 'Edit food' : 'Log food'}</h2>
          <button class="tiny-btn" data-close-sheet aria-label="Close">✕</button>
        </div>
        <p><strong>${escapeHtml(food.name)}</strong></p>
        <p class="muted">${escapeHtml(food.brand || sourceLabel(food.source))} · ${escapeHtml(food.servingLabel)}</p>
        <div class="field">
          <label>Servings</label>
          <div class="stepper">
            <button type="button" data-qty="-0.5">−</button>
            <strong data-testid="quantity-value">${ui.quantity}</strong>
            <button type="button" data-qty="0.5">+</button>
          </div>
        </div>
        <p data-testid="confirm-calories">${formatCalories(calories)} calories</p>
        <button class="primary-btn" id="confirm-log">${ui.editingId ? 'Save changes' : 'Add to today'}</button>
      </div>
    </div>
  `;
}

function renderScanSheet() {
  return `
    <div class="sheet-backdrop" data-close-sheet>
      <div class="sheet" role="dialog" aria-label="Scan barcode">
        <div class="section-head">
          <h2>Scan</h2>
          <button class="tiny-btn" data-close-sheet aria-label="Close">✕</button>
        </div>
        <div id="scanner-region" class="scanner-box" data-testid="scanner-region"></div>
        <p class="muted">${ui.scannerError || 'Point your camera at a UPC, EAN, or QR code.'}</p>
        <form id="barcode-form">
          <div class="field">
            <label for="barcode-input">Manual barcode</label>
            <input id="barcode-input" data-testid="barcode-input" inputmode="numeric" value="${escapeHtml(ui.barcodeInput)}" />
          </div>
          <button class="primary-btn" type="submit">Look up barcode</button>
        </form>
        <p class="muted" data-testid="barcode-status">${escapeHtml(ui.barcodeStatus)}</p>
      </div>
    </div>
  `;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function render() {
  applyRollover();
  const app = document.getElementById('app');
  const page =
    ui.tab === 'history' ? renderHistory() : ui.tab === 'goals' ? renderGoals() : renderToday();

  app.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <img src="./icons/icon-192.png" alt="" />
          <div>
            <h1>MacroVault</h1>
            <p>Private calorie vault · stays on this phone</p>
          </div>
        </div>
        <button class="icon-btn" data-tab="goals" aria-label="Edit goals">◎</button>
      </header>
      ${page}
    </div>
    <div class="dock">
      <div class="dock-actions">
        <button class="primary-btn" data-open="add" data-testid="add-food">+ Add Food</button>
        <button class="ghost-btn" data-open="scan" data-testid="scan-button">Scan</button>
      </div>
      <nav class="tabs">
        <button class="tab ${ui.tab === 'today' ? 'active' : ''}" data-tab="today">Today</button>
        <button class="tab ${ui.tab === 'history' ? 'active' : ''}" data-tab="history">History</button>
        <button class="tab ${ui.tab === 'goals' ? 'active' : ''}" data-tab="goals">Goals</button>
      </nav>
    </div>
    ${ui.sheet === 'add' ? renderAddSheet() : ''}
    ${ui.sheet === 'confirm' ? renderConfirmSheet() : ''}
    ${ui.sheet === 'scan' ? renderScanSheet() : ''}
    ${ui.toast ? `<div class="toast" data-testid="toast">${escapeHtml(ui.toast)}</div>` : ''}
  `;

  bindEvents();
}

function bindEvents() {
  document.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      ui.tab = button.getAttribute('data-tab');
      render();
    });
  });

  document.querySelectorAll('[data-open]').forEach((button) => {
    button.addEventListener('click', () => openSheet(button.getAttribute('data-open')));
  });

  document.querySelectorAll('[data-close-sheet]').forEach((node) => {
    node.addEventListener('click', (event) => {
      if (event.target === node || node.classList.contains('tiny-btn')) closeSheet();
    });
  });

  document.querySelectorAll('[data-quick-add]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.getAttribute('data-quick-add');
      const food = [...state.recents, ...COMMON_FOODS].find((item) => item.id === id);
      if (!food) return;
      ui.selectedFood = food;
      ui.quantity = 1;
      ui.sheet = 'confirm';
      render();
    });
  });

  document.querySelectorAll('[data-delete]').forEach((button) => {
    button.addEventListener('click', () => {
      deleteEntry(button.getAttribute('data-delete'));
      render();
    });
  });

  document.querySelectorAll('[data-edit]').forEach((button) => {
    button.addEventListener('click', () => {
      const entry = state.today.entries.find((item) => item.id === button.getAttribute('data-edit'));
      if (!entry) return;
      ui.editingId = entry.id;
      ui.selectedFood = {
        id: entry.foodId,
        name: entry.name,
        brand: entry.brand,
        calories: entry.baseCalories,
        servingLabel: entry.servingLabel,
        source: entry.source,
        barcode: entry.barcode,
      };
      ui.quantity = entry.quantity;
      ui.sheet = 'confirm';
      render();
    });
  });

  document.querySelectorAll('[data-history-day]').forEach((button) => {
    button.addEventListener('click', () => {
      ui.historyFocus = button.getAttribute('data-history-day');
      render();
    });
  });

  const search = document.getElementById('food-search');
  if (search) {
    search.addEventListener('input', () => {
      const value = search.value;
      ui.searchQuery = value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (value.trim().length >= 2) runSearch(value);
        else {
          ui.searchHits = [];
          ui.searchStatus = '';
          render();
          document.getElementById('food-search')?.focus();
        }
      }, 320);
    });
    if (ui.sheet === 'add') {
      const caret = search.value.length;
      search.focus();
      search.setSelectionRange(caret, caret);
      ui.focusSearch = false;
    }
  }

  document.querySelectorAll('[data-pick-food]').forEach((button) => {
    button.addEventListener('click', () => {
      const id = button.getAttribute('data-pick-food');
      const food = [...ui.searchHits, ...COMMON_FOODS, ...state.recents].find((item) => item.id === id);
      if (!food) return;
      ui.selectedFood = food;
      ui.quantity = 1;
      ui.sheet = 'confirm';
      render();
    });
  });

  document.querySelectorAll('[data-qty]').forEach((button) => {
    button.addEventListener('click', () => {
      const delta = Number(button.getAttribute('data-qty'));
      ui.quantity = Math.max(0.5, Math.round((ui.quantity + delta) * 10) / 10);
      render();
    });
  });

  document.getElementById('confirm-log')?.addEventListener('click', () => {
    if (!ui.selectedFood) return;
    if (ui.editingId) {
      updateEntry(ui.editingId, ui.quantity);
      showToast('Log updated');
    } else {
      addFood(ui.selectedFood, ui.quantity);
    }
    closeSheet();
  });

  document.getElementById('custom-food-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = document.getElementById('custom-name').value.trim();
    const calories = Number(document.getElementById('custom-cals').value);
    const servingLabel = document.getElementById('custom-serving').value.trim() || '1 serving';
    if (!name || !calories) return;
    ui.selectedFood = {
      id: `custom-${name.toLowerCase()}`,
      name,
      brand: 'Custom',
      calories,
      servingLabel,
      source: 'custom',
    };
    ui.quantity = 1;
    ui.sheet = 'confirm';
    render();
  });

  document.getElementById('goal-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const daily = Number(document.getElementById('daily-goal').value);
    const weekly = Number(document.getElementById('weekly-goal').value);
    const overrideRaw = document.getElementById('today-override').value;
    state.goals.daily = daily || 2000;
    state.goals.weekly = weekly || daily * 7;
    if (overrideRaw) {
      state.goals.todayOverride = { date: state.currentDate, calories: Number(overrideRaw) };
    }
    persist();
    showToast('Goals saved');
    ui.tab = 'today';
    render();
  });

  document.getElementById('clear-override')?.addEventListener('click', () => {
    state.goals.todayOverride = null;
    persist();
    showToast('Today is back on your daily baseline');
    render();
  });

  document.getElementById('barcode-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = document.getElementById('barcode-input').value;
    ui.barcodeInput = value;
    await handleBarcodeLookup(extractBarcode(value) || value);
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

function boot() {
  applyRollover();
  persist();
  scheduleMidnight();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && applyRollover()) {
      showToast('New day, fresh vault. Yesterday is saved in History.');
      render();
    }
  });
  window.addEventListener('focus', () => {
    if (applyRollover()) render();
  });
  setInterval(() => {
    if (applyRollover()) {
      showToast('New day, fresh vault. Yesterday is saved in History.');
      render();
    }
  }, 30000);
  registerServiceWorker();
  render();
}

boot();
