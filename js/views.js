// Screens: Today, History, Settings (Growth is in growth.js). Built as HTML strings; any typed text goes through esc().
import {
  dayBounds, fmtDate, fmtTime, fmtDur, weekday, feedStats, sleepStats, diaperStats,
  lastOf, currentSleep, nextFeeds, backupDue, historyRows, cap,
} from './calc.js';
import { dVal, dayFromInput, ageText } from './growth-calc.js';
import { spitupDay } from './spitup-calc.js';
import { syncRows, bindSync } from './syncui.js';
import { waitingCount } from './sync-core.js';
import { nextVisit, whenText, daysUntil } from './medical-calc.js';
import { icon } from './icons.js';
import { aiStatusLine } from './ai.js';
import { careCards, bindCare } from './care.js';
import { familyCard, sw } from './family.js';
import { CG, CG_IDS } from './family-calc.js';
import { dailyCard, bindDaily, careRows, openCareRecord } from './activity.js';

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
  const nf = nextFeeds(all, iv, now, 3);
  const sy = !ctx.preview && store.syncState();
  // Backup reminder only on Bart's phone (or when not syncing).
  const bk = ctx.preview || (sy && sy.who === 'A') ? { due: false } : backupDue(store.settings().lastBackup, now);
  // Not synced for over a minute: say so (saving works as usual).
  const waiting = sy ? waitingCount(store.outbox()) : 0;
  const ps = sy && ctx.sync.state.pendingSince;
  const syncBar = waiting && ps && now - ps >= 60000
    ? `<div class="banner sync"><span>${waiting} ${waiting === 1 ? 'entry' : 'entries'} not synced yet${ctx.sync.state.error ? ' · no connection' : ''}</span></div>` : '';

  const banner = bk.due
    ? `<div class="banner"><span>${bk.days == null ? 'No backup yet' : `Last backup ${bk.days} days ago`}</span><button data-go="settings">Back up ›</button></div>` : '';
  const hero = last
    ? `<div class="big">${fmtDur(now - last.start)}</div>
       <div class="kv2"><span>Last feed</span><b>${fmtTime(last.start)} · ${last.ml} ml ${MILK[last.milk] || ''}</b></div>`
    : `<div class="big">–</div><div class="kv2"><span>No feeds yet</span></div>`;
  // "Next feed" is only an estimate from the parent's own interval (no default, not advice).
  const next = iv
    ? `<div class="kv2"><span>Estimated next feed<small>your interval ${fmtDur(iv * 60000, true)}</small></span><span class="nf3"><b>${nf.length ? '~' + fmtTime(nf[0]) : '–'}</b>${nf.length ? `<small>then ~${fmtTime(nf[1])} · ~${fmtTime(nf[2])}</small>` : ''}</span></div>`
    : `<div class="kv2"><span>Estimated next feed</span><button class="lnk" data-go="settings">Set interval in Settings</button></div>`;

  // Next visit (Medical): only the nearest upcoming one; nothing when none is booked.
  const nv = nextVisit(all, now), nd = nv ? daysUntil(nv.start, now) : 0;
  const visitCard = nv
    ? `<button class="nextv" data-go="medical" data-visit="${esc(nv.id)}" aria-label="Next visit: ${esc(nv.title)}, ${weekday(nv.start)} ${fmtDate(nv.start)} at ${fmtTime(nv.start)}, ${whenText(nv.start, now)}">
       <span class="tx"><small>Next appointment</small><b>${esc(nv.title)}</b><span>${weekday(nv.start).slice(0, 3)} ${fmtDate(nv.start).slice(0, 5)} · ${fmtTime(nv.start)}</span></span>
       <span class="cd">${nd > 1 ? `<b>${nd}</b><small>days</small>` : `<b class="w">${nd === 1 ? 'Tomorrow' : 'Today'}</b>`}</span></button>` : '';

  // Sleep status: asleep since the start of the running sleep, or awake since the end of the last one.
  const lastSleep = sleeping ? null : all.filter(e => e.type === 'sleep' && e.end != null && e.end <= now).reduce((m, e) => (!m || e.end > m.end ? e : m), null);
  const sleepCard = sleeping
    ? `<div class="sleepnow">${icon('sleep')}<span class="tx"><b>Leo is asleep</b><small>Since ${fmtTime(sleeping.start)}</small></span><span class="dur2">${fmtDur(now - sleeping.start, true)}</span></div>`
    : lastSleep ? `<div class="sleepnow">${icon('sun')}<span class="tx"><b>Leo is awake</b><small>Since ${fmtTime(lastSleep.end)}</small></span><span class="dur2">${fmtDur(now - lastSleep.end, true)}</span></div>` : '';
  const bd = store.settings().birthDate;
  const chev = '<span class="chev" aria-hidden="true">›</span>';

  el.innerHTML = `${roBanner(ctx)}
  <h1>Leo today</h1>
  <p class="date">${weekday(now)} ${fmtDate(now)} · ${fmtTime(now)}${bd ? ` · ${esc(ageText(bd, now))}` : ''}</p>
  ${syncBar}${banner}
  ${familyCard(ctx, now)}
  <div class="hero k-feed"><div class="lbl">${icon('feed')}Since last feed</div>${hero}${next}</div>
  ${sleepCard}
  <h2 class="sec">Daily overview</h2>
  <div class="cards">
    <button class="c k-feed" data-go="stats" data-cat="feed" aria-label="Feeds today: ${f.ml} ml, ${f.count} ${f.count === 1 ? 'feed' : 'feeds'}. Open feeding analytics"><div class="t">${icon('feed')}<span>Feeding</span>${chev}</div><div class="n">${f.ml} ml</div><div class="d">${f.count} ${f.count === 1 ? 'feed' : 'feeds'}</div></button>
    <button class="c k-sleep" data-go="stats" data-cat="sleep" aria-label="Sleep today: ${fmtDur(s.total)}, longest ${fmtDur(s.longest)}. Open sleep analytics"><div class="t">${icon('sleep')}<span>Sleep</span>${chev}</div><div class="n">${fmtDur(s.total, true)}</div><div class="d">Longest <span class="nw">${fmtDur(s.longest, true)}</span></div></button>
    <button class="c k-diaper" data-go="stats" data-cat="diaper" aria-label="Diapers today: ${d.wee} wee, ${d.poo} poo. Open diaper analytics"><div class="t">${icon('diaper')}<span>Diapers</span>${chev}</div><div class="n">${d.wee} · ${d.poo}</div><div class="d">wee · poo</div></button>
    <button class="c k-spit" data-go="spitup" aria-label="Spit-up today: ${sp.count}. Open spit-up stats"><div class="t">${icon('spit')}<span>Spit-ups</span>${chev}</div><div class="n">${sp.count} ${sp.count === 1 ? 'time' : 'times'}</div>
      <div class="d">S ${sp.by.small} · M ${sp.by.medium} · L ${sp.by.large}</div><div class="d mute">${sp.last ? 'Last ' + fmtTime(sp.last.start) : 'None today'}</div></button>
  </div>
  <h2 class="sec">Daily care</h2>
  ${careCards(ctx, now)}
  ${dailyCard(ctx, now)}
  ${visitCard}
  ${DISC}`;
  bindRo(el, ctx);
  bindCare(el, ctx);
  bindDaily(el, ctx);
}

// History: one day at a time with date navigation. Filter and day stay while the app is open.
let filter = 'all';
let hday = null; // start of the shown day; null = today
const KCLASS = { sleep: 'sleep', feed: 'feed', diaper: 'diaper', spitup: 'spit' };
const KNAME = { sleep: 'Sleep', feed: 'Feed', diaper: 'Diaper', spitup: 'Spit-up' };
const LANE = { sleep: 1, feed: 2, spitup: 2, diaper: 3 };
const shiftDay = (start, n) => { const d = new Date(start); return dayBounds(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime()).start; };
const longDate = ms => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export const resetHistoryDay = () => { hday = null; };

function eventCell(r, who, ro) {
  const k = KCLASS[r.kind];
  const label = `${KNAME[r.kind]} ${fmtTime(r.time)}: ${r.main}${r.sub ? ', ' + r.sub : ''}${r.note ? '. Note: ' + r.note : ''}${who && r.by ? `. Logged by ${r.by}` : ''}${ro ? '' : '. Open to edit'}`;
  return `<button class="ev k-${k}" data-edit="${esc(r.id)}" aria-label="${esc(label)}"${ro ? ' disabled' : ''}><b>${esc(r.kind === 'diaper' ? cap(r.main) : r.main)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}${r.note ? `<small class="nt">${esc(r.note)}</small>` : ''}</button>`;
}

export function renderHistory(el, ctx, now) {
  const all = ctx.store.all();
  const today = dayBounds(now).start;
  // First open: today (a read-only backup preview opens on its newest day). Never a future day.
  if (hday == null) hday = ctx.preview && all.length ? dayBounds(Math.min(now, Math.max(...all.map(e => e.start)))).start : today;
  if (hday > today) hday = today;
  const b = dayBounds(hday);
  const who = !!ctx.store.syncState(); // letters only when syncing
  const ro = !!ctx.store.readOnly;
  const rowsAll = historyRows(all, b, now);
  const care = careRows(all, b);
  const rows = rowsAll.filter(r => filter === 'all' || r.kind === filter);
  // Day totals: always for the whole day, whatever the filter.
  const f = feedStats(all, b), sl = sleepStats(all, b, now), d = diaperStats(all, b), sp = spitupDay(all, b).count;
  const SUM = [['sleep', 'Sleep', fmtDur(sl.total, true)], ['feed', 'Feed', `${f.ml} ml`], ['spitup', 'Spit-up', String(sp)], ['diaper', 'Diaper', `${d.wee} · ${d.poo}`]];
  const sumLabel = { sleep: `Sleep ${fmtDur(sl.total)}`, feed: `Feed ${f.ml} ml, ${f.count} feeds`, spitup: `Spit-up ${sp} times`, diaper: `Diapers ${d.wee} wee, ${d.poo} poo` };
  const oldest = all.length ? Math.min(...all.map(e => e.start)) : now;
  const title = hday === today ? `Today, ${new Date(hday).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}` : `${weekday(hday)}, ${longDate(hday)}`;
  const grid = rows.length
    ? `<div class="hgrid" role="table" aria-label="Activity, ${esc(title)}">
        <div class="lanes lanehead" role="row"><span role="columnheader">Time</span><span class="k-sleep" role="columnheader">${icon('sleep')}<span>Sleep</span></span><span class="k-feed" role="columnheader">${icon('feed')}<span>Feed · <em>Spit-up</em></span></span><span class="k-diaper" role="columnheader">${icon('diaper')}<span>Diaper</span></span></div>
        ${rows.map(r => `<div class="lanes erow" role="row"><time role="cell">${fmtTime(r.time)}${who && r.by ? `<i>${esc(r.by)}</i>` : ''}</time>${[1, 2, 3].map(l => `<span role="cell">${LANE[r.kind] === l ? eventCell(r, who, ro) : ''}</span>`).join('')}</div>`).join('')}
      </div>`
    : `<div class="empty">${rowsAll.length ? `No ${KNAME[filter].toLowerCase()} entries on this day.` : hday === today ? 'Nothing logged yet today.' : 'Nothing logged on this day.'}</div>`;
  el.innerHTML = `${roBanner(ctx)}
  <div class="ttl"><div><h1>History</h1><small>Daily activity</small></div></div>
  <div class="datebar">
    <button id="hPrev" aria-label="Previous day"${hday <= dayBounds(oldest).start ? ' disabled' : ''}>${icon('prev')}</button>
    <div class="mid"><b>${esc(title)}</b><input type="date" id="hDate" value="${dVal(hday)}" max="${dVal(now)}" aria-label="Choose a day"></div>
    <button id="hNext" aria-label="Next day"${hday >= today ? ' disabled' : ''}>${icon('next')}</button>
  </div>
  <div class="summ" role="group" aria-label="Day totals. Tap one to show only that kind">${SUM.map(([k, t, v]) => `<button class="k-${KCLASS[k]}" data-filter="${k}" aria-pressed="${filter === k}" aria-label="${esc(sumLabel[k])}${filter === k ? '. Showing only these, tap to show all' : '. Show only these'}"><small>${t}</small><b>${v}</b></button>`).join('')}</div>
  <div class="ghead"><h2>Activity grid</h2>${filter !== 'all' ? '<button id="hAll">Show all</button>' : '<span>Latest first</span>'}</div>
  ${grid}
  <p class="gfoot">Tap a total to filter. Tap an entry for details and to edit.</p>
  ${care.length ? `<h2 class="gh2">Daily care &amp; handovers</h2><div class="set">${care.map(c => `<button class="si" data-care="${esc(c.id)}" data-ck="${c.kind}" ${ro ? 'disabled' : ''}><span><b class="ct">${fmtTime(c.time)}</b> ${esc(c.title)}<small>${esc(c.sub)}</small></span><span class="v">›</span></button>`).join('')}</div>` : ''}
  ${DISC}`;
  bindRo(el, ctx);
  const again = () => renderHistory(el, ctx, now);
  for (const x of el.querySelectorAll('[data-filter]')) x.addEventListener('click', () => { filter = filter === x.dataset.filter ? 'all' : x.dataset.filter; again(); });
  const showAll = el.querySelector('#hAll');
  if (showAll) showAll.addEventListener('click', () => { filter = 'all'; again(); });
  el.querySelector('#hPrev').addEventListener('click', () => { hday = shiftDay(hday, -1); again(); });
  el.querySelector('#hNext').addEventListener('click', () => { hday = Math.min(shiftDay(hday, 1), today); again(); });
  el.querySelector('#hDate').addEventListener('change', e => {
    const v = dayFromInput(e.target.value);
    if (v == null) return;
    hday = Math.min(dayBounds(v).start, today); again();
  });
  if (ro) return;
  for (const r of el.querySelectorAll('[data-edit]')) r.addEventListener('click', () => ctx.openEdit(r.dataset.edit));
  for (const r of el.querySelectorAll('[data-care]')) r.addEventListener('click', () => (r.dataset.ck === 'act' ? openCareRecord(ctx, r.dataset.care) : ctx.openHandover(r.dataset.care)));
}

const familyRows = () => CG_IDS.map(id => `<div class="si"><span>${CG[id].name}<small>${id === 'A' || id === 'B' ? 'Same as the sync letter ' + id : 'Caregiver label'}</small></span>${sw(id)}</div>`).join('');

export function renderSettings(el, ctx, now) {
  if (ctx.preview) { el.innerHTML = `${roBanner(ctx)}<h1>Settings</h1><p class="hint">Settings are hidden in a read-only preview.</p>`; bindRo(el, ctx); return; }
  const st = ctx.store.settings();
  const iv = st.intervalMin;
  const snap = ctx.store.snapshot();
  const n = ctx.store.all().length;
  const th = globalThis.leoTheme ? globalThis.leoTheme.get() : 'warm';
  const cur = globalThis.leoTheme ? globalThis.leoTheme.current() : 'warm';
  const tcard = (v, name) => `<button data-theme-pick="${v}" aria-pressed="${th === v}" aria-label="${name}${th === v ? ', selected' : th === 'system' && cur === v ? ', in use now (follows the phone)' : ''}"><span class="tprev tp-${v}" aria-hidden="true"><i></i><i></i><i></i></span><b>${name}</b><small>${th === v ? 'Selected' : th === 'system' && cur === v ? 'In use now' : 'Select'}</small></button>`;
  el.innerHTML = `<h1>Settings</h1>
  <h3 class="gh">Appearance</h3>
  <div class="themes" role="group" aria-label="Appearance">${tcard('warm', 'Warm Dark')}${tcard('nordic', 'Nordic Calm')}</div>
  <div class="set mt8"><label class="si sw-row2"><span>Follow system appearance<small>Light when the phone is light, Warm Dark when it is dark. This phone only.</small></span>
    <input type="checkbox" class="switch" id="themeSys" ${th === 'system' ? 'checked' : ''}></label></div>
  <h3 class="gh">Sync devices</h3>
  ${syncRows(ctx, now)}
  <h3 class="gh">Leo</h3>
  <div class="set"><label class="si"><span>Date of birth<small>${st.birthDate ? `Age ${ageText(st.birthDate, now)} · used in Growth` : 'Optional. Shows age in Growth.'}</small></span>
    <input type="date" class="dob" id="dob" value="${st.birthDate ? dVal(st.birthDate) : ''}" max="${dVal(now)}" aria-label="Leo's date of birth"></label>
    <div class="si"><span>Sex (for WHO charts)<small>${st.sex ? 'WHO percentiles in Growth' : 'Not set. Needed for WHO percentiles.'}</small></span>
    <span class="sexb" role="group" aria-label="Leo's sex">${[['boy', 'Boy'], ['girl', 'Girl']].map(([v, t]) => `<button data-sex="${v}" aria-pressed="${st.sex === v}">${t}</button>`).join('')}</span></div></div>
  <div class="set mt8"><button class="si" data-go="vitamins"><span class="accent">Vitamins<small>Daily checklist items you add</small></span><span class="v">›</span></button></div>
  <h3 class="gh">Family</h3>
  <div class="set">${familyRows()}<button class="si" data-go="family"><span class="accent">Care schedule<small>Planned shifts and who is on duty</small></span><span class="v">›</span></button></div>
  <h3 class="gh">Daily care</h3>
  <div class="set"><button class="si" data-go="care"><span class="accent">Configure activities<small>Bath, walk, tummy time and your own; schedules are optional</small></span><span class="v">›</span></button></div>
  <h3 class="gh">Feeding</h3>
  <div class="set"><div class="si"><span>Feeding interval<small>Used only for "Next feed". No default.</small></span>
    <span class="step"><button class="sb" id="ivMinus" aria-label="Shorter" ${iv ? '' : 'disabled'}>−</button><span class="v" id="ivVal">${iv ? fmtDur(iv * 60000, true) : 'Not set'}</span><button class="sb" id="ivPlus" aria-label="Longer">+</button></span></div></div>
  <h3 class="gh">AI help</h3>
  <div class="set"><button class="si" id="aiOpen"><span class="accent">AI help for doctor documents<small>${esc(aiStatusLine())}</small></span><span class="v">›</span></button></div>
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
    <div class="si"><span>Data stays on this device<small>No account, no tracking. Sync sends only locked data. AI help (if on) sends only the document you choose.</small></span></div>
    <div class="si"><span>Storage: ${esc(ctx.storage)}<small>"Protected" means the system should not clear it on its own. A backup is still needed.</small></span></div>
    <div class="si"><span>Private log only. Not a substitute for medical advice.</span></div>
    <div class="si"><span>Version</span><span class="v">1.16</span></div>
  </div>`;
  // Interval: + starts at 1 h, then 15-min steps up to 8 h; − below 1 h clears it.
  const setIv = v => ctx.save(() => ctx.store.setSettings({ intervalMin: v }), v ? `Feeding interval ${fmtDur(v * 60000, true)}` : 'Feeding interval cleared');
  el.querySelector('#ivPlus').addEventListener('click', () => setIv(iv ? Math.min(iv + 15, 480) : 60));
  el.querySelector('#ivMinus').addEventListener('click', () => setIv(iv > 60 ? iv - 15 : null));
  bindSync(el, ctx);
  // Appearance: stored on this phone only; does not touch entries, sync or backups.
  const setTheme = v => { if (globalThis.leoTheme && globalThis.leoTheme.set(v)) renderSettings(el, ctx, now); else ctx.toast('Could not change the appearance on this browser.'); };
  el.querySelectorAll('[data-theme-pick]').forEach(b => b.addEventListener('click', () => setTheme(b.dataset.themePick)));
  el.querySelector('#themeSys').addEventListener('change', e => setTheme(e.target.checked ? 'system' : (globalThis.leoTheme ? globalThis.leoTheme.current() : 'warm')));
  el.querySelector('#dob').addEventListener('change', e => {
    const v = dayFromInput(e.target.value);
    if (v === (st.birthDate ?? null)) return;
    ctx.save(() => ctx.store.setSettings({ birthDate: v }), v ? `Date of birth ${fmtDate(v)}` : 'Date of birth cleared');
  });
  el.querySelectorAll('[data-sex]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.sex !== st.sex) ctx.save(() => ctx.store.setSettings({ sex: b.dataset.sex }), `Sex set to ${b.textContent} · WHO charts on`);
  }));
  el.querySelector('#aiOpen').addEventListener('click', ctx.openAi);
  el.querySelector('#bExport').addEventListener('click', ctx.openExport);
  el.querySelector('#bRestore').addEventListener('click', ctx.openRestore);
  el.querySelector('#bPreview').addEventListener('click', ctx.openPreview);
  const u = el.querySelector('#bUndoRestore');
  if (u) u.addEventListener('click', () => ctx.save(() => ctx.store.undoRestore(), 'Restore undone'));
}
