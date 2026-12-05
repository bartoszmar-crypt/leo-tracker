// App shell: start-up, navigation, toast with Undo, quick-entry buttons, read-only preview mode.
import { currentSleep, fmtTime, fmtDur } from './calc.js';
import { idbStore } from './store.js';
import { renderToday, renderHistory, renderSettings } from './views.js';
import { openFeed, openDiaper, openSleep, openEdit, closeSheet } from './sheets.js';
import { openExport, openRestore, openPreview } from './backupui.js';
import { renderGrowth } from './growth.js';
import { renderSpitup, openSpitup } from './spitup.js';
import { createSync } from './sync.js';
import { renderMedical, showVisit } from './medical.js';
import { renderStats, showStats } from './stats.js';

const $ = s => document.querySelector(s);
let screen = 'today';
const ctx = {
  store: null, realStore: null, preview: null, storage: 'checking',
  now: () => Date.now(), refresh, toast, go, save,
  openEdit: id => openEdit(ctx, id),
  openExport: () => openExport(ctx), openRestore: () => openRestore(ctx), openPreview: () => openPreview(ctx),
  startPreview(store, label) { ctx.store = store; ctx.preview = label; go('history'); },
  endPreview() { ctx.store = ctx.realStore; ctx.preview = null; go('settings'); },
};

// Runs a write. On failure nothing on screen changes and the parent sees why.
async function save(fn, okMsg, undo) {
  try {
    await fn();
    toast(okMsg, undo);
  } catch (err) {
    console.error(err);
    toast('Could not save. Nothing was changed. ' + (err && err.message ? err.message : ''));
  }
  refresh();
}

function go(id) {
  screen = id;
  for (const s of document.querySelectorAll('.scr')) s.hidden = s.id !== id;
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-current', String(b.dataset.go === (id === 'spitup' || id === 'stats' ? 'today' : id)));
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
  if (screen === 'medical') renderMedical($('#medical'), ctx, now);
  if (screen === 'settings') renderSettings($('#settings'), ctx, now);
  const s = currentSleep(ctx.store.all());
  $('#qSleep').innerHTML = s ? `Woke up<small>asleep ${fmtDur(now - s.start)}</small>` : 'Asleep<small>start sleep</small>';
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
  go(g.dataset.go);
});

setInterval(() => { if (screen === 'today') refresh(); }, 30 * 1000);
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
