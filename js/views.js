// Screens: Today, History, Settings (Growth is in growth.js). Built as HTML strings; any typed text goes through esc().
import {
  dayBounds, fmtDate, fmtTime, fmtDur, weekday, feedStats, sleepStats, diaperStats,
  lastOf, currentSleep, nextFeed, backupDue, historyRows, historyDays,
} from './calc.js';
import { dVal, dayFromInput, ageText } from './growth-calc.js';
import { spitupDay } from './spitup-calc.js';
import { syncRows, bindSync } from './syncui.js';
import { waitingCount } from './sync-core.js';
import { nextVisit, whenText, daysUntil } from './medical-calc.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DISC = '<p class="disc">Private log only. Not a substitute for medical advice.</p>';
export const roBanner = ctx => (ctx.preview
  ? `<div class="banner ro"><span>Read-only preview · ${esc(ctx.preview)}</span><button id="roClose">Close</button></div>` : '');
export const bindRo = (el, ctx) => { const b = el.querySelector('#roClose'); if (b) b.addEventListener('click', () => ctx.endPreview()); };
const MILK = { expressed: 'expressed', formula: 'formula' };

export function renderToday(el, ctx, now) {
  const { store } = ctx;
  const all = store.all();
  const b = dayBounds(now);
  const f = feedStats(all, b), s = sleepStats(all, b, now), d = diaperStats(all, b), sp = spitupDay(all, b);
  const last = lastOf(all, 'feed', now);
  const sleeping = currentSleep(all);
  const iv = store.settings().intervalMin;
  const nf = nextFeed(all, iv, now);
  const sy = !ctx.preview && store.syncState();
  // Backup reminder only on Bart's phone (or when not syncing).
  const bk = ctx.preview || (sy && sy.who === 'A') ? { due: false } : backupDue(store.settings().lastBackup, now);
  // Not synced for over a minute: say so (saving works as usual).
  const waiting = sy ? waitingCount(store.outbox()) : 0;
  const ps = sy && ctx.sync.state.pendingSince;
  const syncBar = waiting && ps && now - ps >= 60000
    ? `<div class="banner sync"><span>${waiting} ${waiting === 1 ? 'entry' : 'entries'} not synced yet${ctx.sync.state.error ? ' · no connection' : ''}</span></div>` : '';

  const banner = bk.due
    ? `<div class="banner"><span>${bk.days == null ? 'No backup yet' : `Last backup ${bk.days} days ago`}</span><button data-go="settings">Back up</button></div>` : '';
  const hero = last
    ? `<div class="big">${fmtDur(now - last.start)}</div>
       <div class="sub">Last: <b>${fmtTime(last.start)}</b> · ${last.ml} ml ${MILK[last.milk] || ''}</div>`
    : `<div class="big">–</div><div class="sub">No feeds yet</div>`;
  const next = iv
    ? `Next feed: <b>${nf ? '~' + fmtTime(nf) : '–'}</b> <span class="nw">(your interval ${fmtDur(iv * 60000, true)})</span>`
    : `Next feed: <button class="lnk" data-go="settings">Set interval in Settings</button>`;

  // Next visit (Medical): only the nearest upcoming one; nothing when none is booked.
  const nv = nextVisit(all, now), nd = nv ? daysUntil(nv.start, now) : 0;
  const visitCard = nv
    ? `<button class="nextv" data-go="medical" data-visit="${esc(nv.id)}" aria-label="Next visit: ${esc(nv.title)}, ${weekday(nv.start)} ${fmtDate(nv.start)} at ${fmtTime(nv.start)}, ${whenText(nv.start, now)}">
       <span class="tx"><small>Next visit</small><b>${esc(nv.title)}</b><span>${weekday(nv.start).slice(0, 3)} ${fmtDate(nv.start).slice(0, 5)} · ${fmtTime(nv.start)}</span></span>
       <span class="cd">${nd > 1 ? `<b>${nd}</b><small>days</small>` : `<b class="w">${nd === 1 ? 'Tomorrow' : 'Today'}</b>`}</span></button>` : '';

  el.innerHTML = `${roBanner(ctx)}
  <h1>Leo today</h1>
  <p class="date">${weekday(now)} ${fmtDate(now)} · ${fmtTime(now)}</p>
  ${syncBar}${banner}${visitCard}
  <div class="hero"><div class="lbl">Since last feed</div>${hero}<div class="sub">${next}</div></div>
  ${sleeping ? `<div class="sleepnow"><span class="dot"></span><span>Leo is asleep since <b>${fmtTime(sleeping.start)}</b> · ${fmtDur(now - sleeping.start)}</span></div>` : ''}
  <div class="cards">
    <button class="c k-feed" data-go="stats" data-cat="feed" aria-label="Feeds today: ${f.ml} ml, ${f.count} ${f.count === 1 ? 'feed' : 'feeds'}. Open feeding analytics"><div class="t"><span>Feeds</span><span aria-hidden="true">›</span></div><div class="n">${f.ml} ml</div><div class="d">${f.count} ${f.count === 1 ? 'feed' : 'feeds'}</div></button>
    <button class="c k-sleep" data-go="stats" data-cat="sleep" aria-label="Sleep today: ${fmtDur(s.total)}, longest ${fmtDur(s.longest)}. Open sleep analytics"><div class="t"><span>Sleep</span><span aria-hidden="true">›</span></div><div class="n">${fmtDur(s.total, true)}</div><div class="d">Longest <span class="nw">${fmtDur(s.longest, true)}</span></div></button>
    <button class="c k-diaper" data-go="stats" data-cat="diaper" aria-label="Diapers today: ${d.wee} wee, ${d.poo} poo. Open diaper analytics"><div class="t"><span>Diapers</span><span aria-hidden="true">›</span></div><div class="n">${d.wee} · ${d.poo}</div><div class="d">wee · poo</div></button>
    <button class="c k-spit" data-go="spitup" aria-label="Spit-up today: ${sp.count}. Open spit-up stats"><div class="t"><span>Spit-up</span><span aria-hidden="true">›</span></div><div class="n">${sp.count} ${sp.count === 1 ? 'time' : 'times'}</div>
      <div class="d">S ${sp.by.small} · M ${sp.by.medium} · L ${sp.by.large}</div><div class="d mute">${sp.last ? 'Last ' + fmtTime(sp.last.start) : 'None today'}</div></button>
  </div>
  ${DISC}`;
  bindRo(el, ctx);
}

function daySummary(all, b, now) {
  const f = feedStats(all, b), s = sleepStats(all, b, now), d = diaperStats(all, b), sp = spitupDay(all, b).count;
  return `Sleep ${fmtDur(s.total, true)} · ${f.ml} ml · ${d.wee} wee ${d.poo} poo${sp ? ` · ${sp} spit-up${sp === 1 ? '' : 's'}` : ''}`;
}

// History filter; stays while the app is open.
let filter = 'all';
const FILTERS = [['all', 'All'], ['sleep', 'Sleep'], ['feed', 'Feed'], ['diaper', 'Diaper'], ['spitup', 'Spit-up']];
const KCLASS = { sleep: 'sleep', feed: 'feed', diaper: 'diaper', spitup: 'spit' };

const cell = (r, col) => (r.col === col
  ? `<span class="cv k-${KCLASS[r.kind] || col}${r.kind === 'spitup' ? ' wide' : ''}"><b>${esc(r.main)}</b>${[r.sub, r.note].filter(Boolean).map(x => `<small>${esc(x)}</small>`).join('')}</span>`
  : '<span class="cv"></span>');

export function renderHistory(el, ctx, now) {
  const all = ctx.store.all();
  const today = dayBounds(now).start;
  const who = !!ctx.store.syncState(); // letters only when syncing
  const show = r => filter === 'all' || r.kind === filter;
  const days = historyDays(all, now).map(b => {
    const rows = historyRows(all, b, now).filter(show);
    if (!rows.length && filter !== 'all') return '';
    const title = b.start === today ? `Today · ${fmtDate(b.start)}` : `${weekday(b.start)} · ${fmtDate(b.start)}`;
    const body = rows.length
      ? `<div class="tbl"><div class="th"><span></span><span class="k-sleep">Sleep</span><span class="k-feed">Feed · <em>Spit-up</em></span><span class="k-diaper">Diaper</span></div>
         ${rows.map(r => `<button class="tr" data-edit="${esc(r.id)}"><time>${fmtTime(r.time)}${who && r.by ? `<i class="who">${esc(r.by)}</i>` : ''}</time>${(r.kind === 'spitup' ? ['sleep', 'feed'] : ['sleep', 'feed', 'diaper']).map(c => cell(r, c)).join('')}</button>`).join('')}</div>`
      : '<div class="empty">Nothing logged yet.</div>';
    return `<div class="day"><h2>${title}</h2><span>${daySummary(all, b, now)}</span></div>${body}`;
  }).join('');
  const chips = `<div class="fchips" role="group" aria-label="Show">${FILTERS.map(([v, t]) => `<button class="k-${KCLASS[v] || 'all'}" data-filter="${v}" aria-pressed="${filter === v}">${t}</button>`).join('')}</div>`;
  const label = (FILTERS.find(x => x[0] === filter) || ['', ''])[1].toLowerCase();
  el.innerHTML = `${roBanner(ctx)}<h1>History</h1>${chips}${days || `<div class="empty day-gap">No ${label} entries yet.</div>`}${DISC}`;
  bindRo(el, ctx);
  for (const b of el.querySelectorAll('[data-filter]')) b.addEventListener('click', () => { filter = b.dataset.filter; renderHistory(el, ctx, now); });
  if (ctx.store.readOnly) return;
  for (const r of el.querySelectorAll('[data-edit]')) r.addEventListener('click', () => ctx.openEdit(r.dataset.edit));
}

export function renderSettings(el, ctx, now) {
  if (ctx.preview) { el.innerHTML = `${roBanner(ctx)}<h1>Settings</h1><p class="hint">Settings are hidden in a read-only preview.</p>`; bindRo(el, ctx); return; }
  const st = ctx.store.settings();
  const iv = st.intervalMin;
  const snap = ctx.store.snapshot();
  const n = ctx.store.all().length;
  el.innerHTML = `<h1>Settings</h1>
  <h3 class="gh">Sync with Ali</h3>
  ${syncRows(ctx, now)}
  <h3 class="gh">Leo</h3>
  <div class="set"><label class="si"><span>Date of birth<small>${st.birthDate ? `Age ${ageText(st.birthDate, now)} · used in Growth` : 'Optional. Shows age in Growth.'}</small></span>
    <input type="date" class="dob" id="dob" value="${st.birthDate ? dVal(st.birthDate) : ''}" max="${dVal(now)}" aria-label="Leo's date of birth"></label>
    <div class="si"><span>Sex (for WHO charts)<small>${st.sex ? 'WHO percentiles in Growth' : 'Not set. Needed for WHO percentiles.'}</small></span>
    <span class="sexb" role="group" aria-label="Leo's sex">${[['boy', 'Boy'], ['girl', 'Girl']].map(([v, t]) => `<button data-sex="${v}" aria-pressed="${st.sex === v}">${t}</button>`).join('')}</span></div></div>
  <h3 class="gh">Feeding</h3>
  <div class="set"><div class="si"><span>Feeding interval<small>Used only for "Next feed". No default.</small></span>
    <span class="step"><button class="sb" id="ivMinus" aria-label="Shorter" ${iv ? '' : 'disabled'}>−</button><span class="v" id="ivVal">${iv ? fmtDur(iv * 60000, true) : 'Not set'}</span><button class="sb" id="ivPlus" aria-label="Longer">+</button></span></div></div>
  <h3 class="gh">Backup</h3>
  <div class="set">
    <div class="si"><span>Last backup<small>Reminder every 7 days</small></span><span class="v">${st.lastBackup ? fmtDate(st.lastBackup) : 'Never'}</span></div>
    <button class="si" id="bExport"><span class="accent">Export backup file…<small>${n} ${n === 1 ? 'entry' : 'entries'} on this device</small></span><span class="v">›</span></button>
    <button class="si" id="bRestore"><span class="accent">Restore from backup file…<small>Replaces the data on this device</small></span><span class="v">›</span></button>
    <button class="si" id="bPreview"><span class="accent">Preview a backup (read-only)<small>For the Mac. Nothing is changed.</small></span><span class="v">›</span></button>
    ${snap ? `<button class="si" id="bUndoRestore"><span class="accent">Undo last restore<small>Back to the ${snap.entries.length} entries from ${fmtDate(snap.at)} ${fmtTime(snap.at)}</small></span><span class="v">›</span></button>` : ''}
  </div>
  <h3 class="gh">About</h3>
  <div class="set">
    <div class="si"><span>Data stays on this device<small>No account, no cloud, no tracking.</small></span></div>
    <div class="si"><span>Storage: ${esc(ctx.storage)}<small>"Protected" means the system should not clear it on its own. A backup is still needed.</small></span></div>
    <div class="si"><span>Private log only. Not a substitute for medical advice.</span></div>
    <div class="si"><span>Version</span><span class="v">1.8</span></div>
  </div>`;
  // Interval: + starts at 1 h, then 15-min steps up to 8 h; − below 1 h clears it.
  const setIv = v => ctx.save(() => ctx.store.setSettings({ intervalMin: v }), v ? `Feeding interval ${fmtDur(v * 60000, true)}` : 'Feeding interval cleared');
  el.querySelector('#ivPlus').addEventListener('click', () => setIv(iv ? Math.min(iv + 15, 480) : 60));
  el.querySelector('#ivMinus').addEventListener('click', () => setIv(iv > 60 ? iv - 15 : null));
  bindSync(el, ctx);
  el.querySelector('#dob').addEventListener('change', e => {
    const v = dayFromInput(e.target.value);
    if (v === (st.birthDate ?? null)) return;
    ctx.save(() => ctx.store.setSettings({ birthDate: v }), v ? `Date of birth ${fmtDate(v)}` : 'Date of birth cleared');
  });
  el.querySelectorAll('[data-sex]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.sex !== st.sex) ctx.save(() => ctx.store.setSettings({ sex: b.dataset.sex }), `Sex set to ${b.textContent} · WHO charts on`);
  }));
  el.querySelector('#bExport').addEventListener('click', ctx.openExport);
  el.querySelector('#bRestore').addEventListener('click', ctx.openRestore);
  el.querySelector('#bPreview').addEventListener('click', ctx.openPreview);
  const u = el.querySelector('#bUndoRestore');
  if (u) u.addEventListener('click', () => ctx.save(() => ctx.store.undoRestore(), 'Restore undone'));
}
