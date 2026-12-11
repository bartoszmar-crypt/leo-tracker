// App shell: start-up, navigation, toast with Undo, quick-entry buttons, read-only preview mode.
import { currentSleep, fmtTime, fmtDur } from './calc.js';
import { idbStore } from './store.js';
import { renderToday, renderHistory, renderSettings, resetHistoryDay } from './views.js';
import { openFeed, openDiaper, openSleep, openEdit, closeSheet } from './sheets.js';
import { openExport, openRestore, openPreview } from './backupui.js';
import { renderGrowth } from './growth.js';
import { renderSpitup, openSpitup } from './spitup.js';
import { createSync } from './sync.js';
import { renderMedical, showVisit } from './medical.js';
import { openAiSettings } from './docs.js';
import { renderStats, showStats } from './stats.js';
import { renderVitamins } from './care.js';
import { renderFamily, showFamily, openHandover } from './family.js';
import { renderCare, renderAct, showAct } from './activity.js';

const $ = s => document.querySelector(s);
let screen = 'today';
const ctx = {
  store: null, realStore: null, preview: null, storage: 'checking',
  now: () => Date.now(), refresh, toast, go, save,
  openEdit: id => openEdit(ctx, id),
  openAi: () => openAiSettings(ctx),
  openHandover: id => openHandover(ctx, ctx.store.get(id)),
  openExport: () => openExport(ctx), openRestore: () => openRestore(ctx), openPreview: () => openPreview(ctx),
  startPreview(store, label) { ctx.store = store; ctx.preview = label; resetHistoryDay(); go('history'); },
  endPreview() { ctx.store = ctx.realStore; ctx.preview = null; resetHistoryDay(); go('settings'); },
};

// Runs a write. On failure nothing on screen changes and the parent sees why.
// onFail (quick sheets): the sheet stays open with the message, so the same tap can be tried again.
async function save(fn, okMsg, undo, onFail) {
  let ok = false;
  try {
    await fn();
    ok = true;
    toast(okMsg, undo);
  } catch (err) {
    console.error(err);
    const msg = 'Could not save. Nothing was changed. ' + (err && err.message ? err.message : '');
    if (onFail) onFail(msg); else toast(msg);
  }
  refresh();
  return ok;
}

// Screens reached from a tab: the tab stays highlighted.
const SUB = { spitup: 'today', stats: 'today', vitamins: 'today', care: 'today', act: 'today', family: 'today' };
function go(id) {
  screen = id;
  for (const s of document.querySelectorAll('.scr')) s.hidden = s.id !== id;
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-current', String(b.dataset.go === (SUB[id] || id)));
  hideToast();
  refresh();
  $('#' + id).scrollTop = 0;
}

function refresh() {
  if (!ctx.store) return;
  const now = Date.now();
  $('#quick').hidden = screen !== 'today' || !!ctx.preview;
  if (screen === 'today') renderToday($('#today'), ctx, now);
  if (screen === 'history') renderHistory($('#history'), ctx, now);
  if (screen === 'growth') renderGrowth($('#growth'), ctx, now);
  if (screen === 'spitup') renderSpitup($('#spitup'), ctx, now);
  if (screen === 'stats') renderStats($('#stats'), ctx, now);
  if (screen === 'vitamins') renderVitamins($('#vitamins'), ctx, now);
  if (screen === 'family') renderFamily($('#family'), ctx, now);
  if (screen === 'care') renderCare($('#care'), ctx, now);
  if (screen === 'act') renderAct($('#act'), ctx, now);
  if (screen === 'medical') renderMedical($('#medical'), ctx, now);
  if (screen === 'settings') renderSettings($('#settings'), ctx, now);
  const s = currentSleep(ctx.store.all());
  $('#qSleepT').innerHTML = s ? `Woke up<small>${fmtDur(now - s.start, true)}</small>` : 'Sleep';
  $('#qSleep').setAttribute('aria-label', s ? `Woke up. Asleep for ${fmtDur(now - s.start)}` : 'Sleep. Start a sleep');
}

// Toast with Undo for 5 seconds.
let toastTimer, undoFn = null;
function toast(msg, undo = null) {
  closeSheet();
  $('#toastMsg').textContent = msg;
  undoFn = undo;
  $('#toastUndo').hidden = !undo;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 5000 : 4000);
}
function hideToast() { $('#toast').hidden = true; undoFn = null; }
$('#toastUndo').addEventListener('click', async () => {
  const fn = undoFn;
  hideToast();
  if (fn) await save(fn, 'Undone');
});

// Sleep: opens the Sleep sheet (start, or wake up when a sleep is running; both times can be changed).
$('#qSleep').addEventListener('click', () => openSleep(ctx));
$('#qFeed').addEventListener('click', () => openFeed(ctx));
$('#qDiaper').addEventListener('click', () => openDiaper(ctx));
$('#qSpit').addEventListener('click', () => openSpitup(ctx));

document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]');
  if (!g) return;
  e.preventDefault();
  // Medical tab: a tap on the tab opens the list; the Today card opens its visit.
  if (g.dataset.go === 'medical') showVisit(g.dataset.visit || null);
  // Today cards Feeds / Sleep / Diapers open their analytics.
  if (g.dataset.go === 'stats') showStats(g.dataset.cat);
  if (g.dataset.go === 'act' && g.dataset.act) showAct(g.dataset.act);
  if (g.dataset.go === 'family' && !g.closest('#family')) showFamily();
  go(g.dataset.go);
});

setInterval(() => { if (screen === 'today' || screen === 'care') refresh(); }, 30 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

async function start() {
  try {
    ctx.realStore = ctx.store = await idbStore();
    ctx.sync = createSync(ctx.realStore);
  } catch (err) {
    console.error(err);
    $('#today').innerHTML = `<h1>Leo today</h1><div class="banner"><span>This browser cannot store data here (${String(err && err.message || err).replace(/[<>&]/g, '')}). Nothing will be saved. In Safari, turn off Private Browsing.</span></div>`;
    $('#quick').hidden = true;
    return;
  }
  go('today');
  // Changes from the other phone: redraw, but not while a sheet is open (the parent may be typing).
  ctx.sync.onUpdate(() => { if (!document.querySelector('#layer').children.length) refresh(); });
  if (ctx.realStore.syncState()) ctx.sync.start();
  // Ask the system to keep our data (Safari may otherwise clear it). Shown in Settings.
  try { ctx.storage = navigator.storage && navigator.storage.persist ? ((await navigator.storage.persist()) ? 'protected' : 'not protected') : 'unknown'; }
  catch { ctx.storage = 'unknown'; }
  refresh();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(err => console.error(err));
}
start();
