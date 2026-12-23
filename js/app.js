// App shell: start-up, navigation, toast with Undo, quick-entry buttons, read-only preview mode.
import { currentSleep, openSleeps, fmtTime, fmtDur } from './calc.js';
import { setZone } from './zone.js';
import { idbStore } from './store.js';
import { renderSettings } from './views.js';
import { renderToday } from './today.js';
import { renderHistory, resetHistoryDay } from './history.js';
import { renderTrends, renderMore, renderHelp } from './hub.js';
import { applyTextSize } from './textsize.js';
import { openFeed, openDiaper, openSleep, openEdit, closeSheet } from './sheets.js';
import { openExport, openRestore, openPreview, openCheck } from './backupui.js';
import { renderRecover, loadFacts } from './recover.js';
import { renderReview } from './review.js';
import { renderGrowth, openMeasure } from './growth.js';
import { renderSpitup, openSpitup, showSpitup } from './spitup.js';
import { createSync } from './sync.js';
import { renderMedical, showVisit } from './medical.js';
import { openAiSettings } from './docs.js';
import { renderStats, showStats, statsRange } from './stats.js';
import { renderVitamins } from './care.js';
import { renderCare, renderAct, showAct } from './activity.js';

const $ = s => document.querySelector(s);
let screen = 'today';
let trail = []; // the screens on the way to this one (for its Back button)
const scrolls = {}; // where each screen was scrolled to, for coming back to it
const ctx = {
  store: null, realStore: null, preview: null, storage: 'checking',
  now: () => Date.now(), refresh, toast, go, save,
  openEdit: id => openEdit(ctx, id),
  openAi: () => openAiSettings(ctx),
  openExport: () => openExport(ctx), openRestore: () => openRestore(ctx), openPreview: () => openPreview(ctx), openCheck: () => openCheck(ctx),
  openMeasure: () => openMeasure(ctx),
  back: id => trail[trail.length - 1] || TAB[id] || 'today',
  startPreview(store, label) { ctx.store = store; ctx.preview = label; resetHistoryDay(); go('history'); },
  endPreview() { ctx.store = ctx.realStore; ctx.preview = null; resetHistoryDay(); go('more'); },
};

// Runs a write. On failure nothing on screen changes and the parent sees why.
// onFail (quick sheets): the sheet stays open with the message, so the same tap can be tried again.
async function save(fn, okMsg, undo, onFail) {
  let ok = false;
  try {
    const token = await fn();
    ok = true;
    // Undo takes back exactly this change; if the entry changed again meanwhile (here or on the other phone) it says so.
    toast(okMsg, undo && token && token.changes ? () => ctx.realStore.undo(token) : undo);
  } catch (err) {
    console.error(err);
    const msg = err && err.name === 'ChangedError' ? err.message : 'Could not save. Nothing was changed. ' + (err && err.message ? err.message : '');
    if (onFail) onFail(msg); else toast(msg);
  }
  refresh();
  return ok;
}

// Tabs, and the tab each other screen belongs to when it is opened directly.
const TABS = ['today', 'history', 'care', 'trends', 'more'];
const TAB = { spitup: 'trends', stats: 'trends', growth: 'trends', vitamins: 'care', act: 'care', medical: 'more', settings: 'more', recover: 'more', review: 'more', help: 'more' };
// back: coming back to a screen puts it where it was scrolled to.
function go(id, back = false) {
  scrolls[screen] = $('#' + screen).scrollTop;
  if (TABS.includes(id)) trail = [];
  else if (trail.includes(id)) trail = trail.slice(0, trail.indexOf(id));
  else if (id !== screen) trail = [...trail, screen];
  screen = id;
  const tab = TABS.includes(id) ? id : TABS.includes(trail[0]) ? trail[0] : TAB[id];
  for (const s of document.querySelectorAll('.scr')) s.hidden = s.id !== id;
  for (const b of document.querySelectorAll('nav button')) { if (b.dataset.go === tab) b.setAttribute('aria-current', id === tab ? 'page' : 'true'); else b.removeAttribute('aria-current'); }
  hideToast();
  refresh();
  $('#' + id).scrollTop = back ? scrolls[id] || 0 : 0;
  if (id === 'recover') loadFacts(ctx);
}

function refresh() {
  if (!ctx.store) return;
  setZone(ctx.store.settings().zone);
  const now = Date.now();
  $('#quick').hidden = !['today', 'history'].includes(screen) || !!ctx.preview;
  if (screen === 'today') renderToday($('#today'), ctx, now);
  if (screen === 'history') renderHistory($('#history'), ctx, now);
  if (screen === 'trends') renderTrends($('#trends'), ctx, now);
  if (screen === 'more') renderMore($('#more'), ctx, now);
  if (screen === 'help') renderHelp($('#help'), ctx);
  if (screen === 'growth') renderGrowth($('#growth'), ctx, now);
  if (screen === 'spitup') renderSpitup($('#spitup'), ctx, now);
  if (screen === 'stats') renderStats($('#stats'), ctx, now);
  if (screen === 'vitamins') renderVitamins($('#vitamins'), ctx, now);
  if (screen === 'care') renderCare($('#care'), ctx, now);
  if (screen === 'act') renderAct($('#act'), ctx, now);
  if (screen === 'medical') renderMedical($('#medical'), ctx, now);
  if (screen === 'settings') renderSettings($('#settings'), ctx, now);
  if (screen === 'recover') renderRecover($('#recover'), ctx, now);
  if (screen === 'review') renderReview($('#review'), ctx, now);
  const s = currentSleep(ctx.store.all());
  $('#qSleepT').innerHTML = s ? `Woke up<small>${fmtDur(now - s.start, true)}</small>` : 'Sleep';
  $('#qSleep').setAttribute('aria-label', s ? `Woke up. Asleep for ${fmtDur(now - s.start)}` : 'Sleep. Start a sleep');
}

// Toast with Undo for 10 seconds.
let toastTimer, undoFn = null;
function toast(msg, undo = null, keepSheet = false) {
  if (!keepSheet) closeSheet();
  $('#toastMsg').textContent = msg;
  undoFn = undo;
  $('#toastUndo').hidden = !undo;
  $('#toast').hidden = false; $('#toast').classList.remove('aside');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 10000 : 4000);
}
function hideToast() { $('#toast').hidden = true; undoFn = null; }
$('#toastUndo').addEventListener('click', async () => {
  const fn = undoFn;
  hideToast();
  if (fn) await save(fn, 'Undone');
});

// Sleep: opens the Sleep sheet (start, or wake up when a sleep is running; both times can be changed).
// Two sleeps running at once (two phones): the parents decide first which one is right.
$('#qSleep').addEventListener('click', () => (openSleeps(ctx.store.all()).length > 1 ? go('review') : openSleep(ctx)));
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
  if (g.dataset.go === 'spitup') showSpitup(screen === 'trends' ? statsRange([], ctx.now()).period : 1);
  if (g.dataset.go === 'act' && g.dataset.act) showAct(g.dataset.act);
  const back = 'back' in g.dataset, was = screen;
  go(g.dataset.go, back);
  // Keyboard and VoiceOver: start at the title of the new screen; after Back, at the button that led here.
  if (g.closest('nav') || !$('#' + screen).contains(g)) { const t = (back && $(`#${screen} [data-go="${was}"]`)) || (!g.closest('nav') && $(`#${screen} h1`)); if (t) { if (t.tagName === 'H1') t.tabIndex = -1; t.focus({ preventScroll: true }); } }
});

setInterval(() => { if (screen === 'today' || screen === 'care') refresh(); }, 30 * 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden) return; applyTextSize(); if (!document.querySelector('#layer').children.length) refresh(); });

async function start() {
  applyTextSize();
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
  ctx.sync.onUpdate(quietRefresh);
  ctx.realStore.onChange(quietRefresh);
  await ctx.sync.replay().catch(err => console.error(err));
  if (ctx.realStore.syncState()) ctx.sync.start();
  // Ask the system to keep our data (Safari may otherwise clear it). Shown in Settings.
  try { ctx.storage = navigator.storage && navigator.storage.persist ? ((await navigator.storage.persist()) ? 'protected' : 'not protected') : 'unknown'; }
  catch { ctx.storage = 'unknown'; }
  refresh();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) watchUpdates().catch(err => console.error(err));
}

// Redraw after a change from outside, but never under an open sheet (the parent may be typing).
let missed = false;
function quietRefresh() { if (document.querySelector('#layer').children.length) missed = true; else refresh(); }
document.addEventListener('leo-closed', () => { if (missed) { missed = false; refresh(); } });

// A new version is downloaded and checked in the background. It starts only when a parent taps "Restart Leo",
// with no sheet open and nothing being written. Entries waiting to be sent are in the phone's storage and stay there.
async function watchUpdates() {
  const sw = navigator.serviceWorker, reg = await sw.register('sw.js');
  let going = false;
  const offer = () => { if (reg.waiting && sw.controller) $('#update').hidden = false; };
  reg.addEventListener('updatefound', () => { const w = reg.installing; if (w) w.addEventListener('statechange', offer); });
  offer();
  $('#updGo').addEventListener('click', async () => {
    if (document.querySelector('#layer').children.length) return toast('Finish or cancel the open sheet first.', null, true);
    $('#updGo').disabled = true; going = true;
    await ctx.realStore.idle();
    if (reg.waiting) reg.waiting.postMessage('start'); else location.reload();
  });
  sw.addEventListener('controllerchange', () => { if (going) { going = false; location.reload(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}
start();
