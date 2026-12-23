// History: one day at a time, as a list of everything or as the time grid. Day, filter and scroll stay while the app is open;
// the choice between list and grid is remembered on this phone.
import { D } from './zone.js';
import { dayBounds, fmtTime, fmtDur, weekday, feedStats, sleepStats, diaperStats, historyRows, cap } from './calc.js';
import { dVal, dayFromInput } from './growth-calc.js';
import { spitupDay } from './spitup-calc.js';
import { reviewList } from './review.js';
import { flagged } from './review-calc.js';
import { NAME } from './sync-core.js';
import { dayList, CORE } from './list-calc.js';
import { openCareRecord } from './activity.js';
import { openCareLog } from './care.js';
import { openMeasure } from './growth.js';
import { showVisit } from './medical.js';
import { bigText } from './textsize.js';
import { icon } from './icons.js';
import { esc, roBanner, bindRo, DISC } from './views.js';

let filter = 'all', hday = null; // hday: start of the shown day; null = today
const KCLASS = { sleep: 'sleep', feed: 'feed', diaper: 'diaper', spitup: 'spit', care: 'vit', growth: 'grow', visit: 'med' };
const KNAME = { sleep: 'Sleep', feed: 'Feed', diaper: 'Diaper', spitup: 'Spit-up', care: 'Care', growth: 'Growth', visit: 'Medical' };
const KICON = { sleep: 'sleep', feed: 'feed', diaper: 'diaper', spitup: 'spit', care: 'pill', growth: 'growth', visit: 'medical' };
const LANE = { sleep: 1, feed: 2, spitup: 2, diaper: 3 };
const shiftDay = (start, n) => { const d = D(start); return dayBounds(D(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime()).start; };
const longDate = ms => D(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
export const resetHistoryDay = () => { hday = null; filter = 'all'; };

const VIEW = 'leo-history-view';
let picked = null; try { picked = localStorage.getItem(VIEW); } catch { /* the default below */ }
// Without a choice: the grid Bart and Ali know; the list on a very narrow screen or with large text.
export const historyView = () => (picked === 'list' || picked === 'grid' ? picked : innerWidth < 350 || bigText() ? 'list' : 'grid');

// One line of the list, also used by "Recent" on Today.
export function listRow(r, { ro = false, mark = '', day = '', author = false } = {}) {
  const who = NAME[r.by] || '', by = who || (author ? 'author unknown' : '');
  const label = `${day ? day + ' ' : ''}${fmtTime(r.time)}, ${r.title}${r.sub ? ', ' + r.sub : ''}${r.note ? '. Note: ' + r.note : ''}${by ? `. Logged by ${by}` : ''}${mark ? `. ${mark}` : ''}${ro ? '' : '. Open'}`;
  return `<button class="hl k-${KCLASS[r.cat]}" data-row="${esc(r.id)}" aria-label="${esc(label)}"${ro ? ' disabled' : ''}><time>${day ? `<small>${esc(day)}</small>` : ''}${fmtTime(r.time)}</time>${icon(KICON[r.cat])}<span class="tx"><b>${esc(r.title)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}${r.note ? `<small class="nt">${esc(r.note)}</small>` : ''}${mark ? `<small class="mk">${mark}</small>` : ''}</span><span class="who">${who}</span></button>`;
}
export function openRecord(ctx, id) {
  const e = ctx.store.get(id);
  if (!e || ctx.store.readOnly) return;
  if (CORE.includes(e.type)) return ctx.openEdit(id);
  if (e.type === 'act') return openCareRecord(ctx, id);
  if (e.type === 'vit' || e.type === 'side') return openCareLog(ctx, e);
  if (e.type === 'measure') return openMeasure(ctx, id);
  if (e.type === 'visit') { showVisit(id); ctx.go('medical'); }
}
export const bindRows = (el, ctx) => el.querySelectorAll('[data-row]').forEach(b => b.addEventListener('click', () => openRecord(ctx, b.dataset.row)));

function eventCell(r, who, ro, mark = '') {
  const k = KCLASS[r.kind];
  const label = `${KNAME[r.kind]} ${fmtTime(r.time)}: ${r.main}${r.sub ? ', ' + r.sub : ''}${r.note ? '. Note: ' + r.note : ''}${who && r.by ? `. Logged by ${r.by}` : ''}${mark ? `. ${mark}` : ''}${ro ? '' : '. Open to edit'}`;
  return `<button class="ev k-${k}" data-edit="${esc(r.id)}" aria-label="${esc(label)}"${ro ? ' disabled' : ''}><b>${esc(r.kind === 'diaper' ? cap(r.main) : r.main)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}${r.note ? `<small class="nt">${esc(r.note)}</small>` : ''}${mark ? `<small class="mk">${mark}</small>` : ''}</button>`;
}

export function renderHistory(el, ctx, now) {
  const all = ctx.store.all(), today = dayBounds(now).start;
  // First open: today (a read-only backup preview opens on its newest day). Never a future day.
  if (hday == null) hday = ctx.preview && all.length ? dayBounds(Math.min(now, Math.max(...all.map(e => e.start)))).start : today;
  if (hday > today) hday = today;
  const b = dayBounds(hday), who = !!ctx.store.syncState(), ro = !!ctx.store.readOnly, view = historyView();
  // What two phones logged differently, and what this phone has not sent to the shared log yet.
  const chk = flagged(reviewList(ctx, now)), wait = new Set(who ? ctx.store.outboxRows().filter(x => now - x.at > 60000).map(x => x.id) : []);
  const mark = id => (chk.has(id) ? 'Check together' : wait.has(id) ? 'Not sent yet' : '');
  const list = dayList(all, b, now), other = list.filter(r => !CORE.includes(r.cat));
  const gridRows = historyRows(all, b, now).filter(r => filter === 'all' || r.kind === filter), rows = list.filter(r => filter === 'all' || r.cat === filter);
  // Day totals: always for the whole day, whatever the filter. Nothing logged is shown as "–", never as zero.
  const f = feedStats(all, b), sl = sleepStats(all, b, now), d = diaperStats(all, b), sp = spitupDay(all, b).count, any = c => list.some(r => r.cat === c);
  const SUM = [['sleep', 'Sleep', any('sleep') ? fmtDur(sl.total, true) : '–', `Sleep ${fmtDur(sl.total)}`], ['feed', 'Feed', any('feed') ? `${f.ml} ml` : '–', `Feed ${f.ml} ml, ${f.count} feeds`],
    ['spitup', 'Spit-up', sp ? String(sp) : '–', `Spit-up ${sp} times`], ['diaper', 'Diaper', any('diaper') ? `${d.wee} · ${d.poo}` : '–', `Diapers ${d.wee} wee, ${d.poo} poo`]];
  const chips = [['all', 'All'], ['care', 'Care'], ...['growth', 'visit'].filter(c => any(c) || filter === c).map(c => [c, KNAME[c]])];
  const oldest = all.length ? Math.min(...all.map(e => e.start)) : now;
  const title = hday === today ? `Today, ${D(hday).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}` : `${weekday(hday)}, ${longDate(hday)}`;
  const none = list.length && filter !== 'all' ? `No ${KNAME[filter].toLowerCase()} entries on this day.` : hday === today ? 'Nothing logged yet today.' : 'Nothing logged on this day.';
  const asList = rs => (rs.length ? `<div class="hlist">${rs.map(r => listRow(r, { ro, mark: mark(r.id), author: who })).join('')}</div>` : `<div class="empty">${none}</div>`);
  const grid = () => (gridRows.length
    ? `<p class="gfoot swipe">Swipe the grid sideways to see every column.</p><div class="hgrid" role="table" aria-label="Activity, ${esc(title)}">
        <div class="lanes lanehead" role="row"><span role="columnheader">Time</span><span class="k-sleep" role="columnheader">${icon('sleep')}<span>Sleep</span></span><span class="k-feed" role="columnheader">${icon('feed')}<span>Feed · <em>Spit-up</em></span></span><span class="k-diaper" role="columnheader">${icon('diaper')}<span>Diaper</span></span></div>
        ${gridRows.map(r => `<div class="lanes erow" role="row"><time role="cell">${fmtTime(r.time)}${who && r.by ? `<i>${esc(r.by)}</i>` : ''}</time>${[1, 2, 3].map(l => `<span role="cell">${LANE[r.kind] === l ? eventCell(r, who, ro, mark(r.id)) : ''}</span>`).join('')}</div>`).join('')}
      </div>${filter === 'all' && other.length ? `<h2 class="gh2">Also on this day</h2>${asList(other)}` : ''}`
    : filter === 'all' && other.length ? asList(other) : `<div class="empty">${none}</div>`);
  const core = filter === 'all' || CORE.includes(filter);
  el.innerHTML = `${roBanner(ctx)}
  <div class="top"><h1>History</h1><div class="vseg" role="group" aria-label="Show as">${[['list', 'List'], ['grid', 'Grid']].map(([v, t]) => `<button data-view="${v}" aria-pressed="${view === v}">${t}</button>`).join('')}</div></div>
  <div class="datebar">
    <button id="hPrev" aria-label="Previous day"${hday <= dayBounds(oldest).start ? ' disabled' : ''}>${icon('prev')}</button>
    <div class="mid"><b aria-live="polite">${esc(title)}</b><input type="date" id="hDate" value="${dVal(hday)}" max="${dVal(now)}" aria-label="Choose a day"></div>
    <button id="hNext" aria-label="Next day"${hday >= today ? ' disabled' : ''}>${icon('next')}</button>
  </div>
  <div class="summ" role="group" aria-label="Logged that day. Tap one to show only that kind">${SUM.map(([k, t, v, l]) => `<button class="k-${KCLASS[k]}" data-filter="${k}" aria-pressed="${filter === k}" aria-label="${v === '–' ? `${t}: nothing logged` : esc(l)}${filter === k ? '. Showing only these, tap to show all' : '. Show only these'}"><small>${t}</small><b>${v}</b></button>`).join('')}</div>
  <div class="fchips" role="group" aria-label="Show">${chips.map(([k, t]) => `<button data-filter="${k}" aria-pressed="${filter === k}">${t}</button>`).join('')}${CORE.includes(filter) ? '<button id="hAll">Show all</button>' : ''}</div>
  ${view === 'grid' && core ? grid() : asList(rows)}
  <p class="gfoot">Only what was logged; Leo cannot know if something is missing.${ro ? '' : ' Tap an entry for details or to change it.'}</p>
  ${DISC}`;
  bindRo(el, ctx);
  const again = () => renderHistory(el, ctx, ctx.now()), on = (q, fn) => el.querySelectorAll(q).forEach(x => x.addEventListener('click', () => { const id = x.id ? '#' + x.id : x.dataset.filter ? `[data-filter="${x.dataset.filter}"]` : `[data-view="${x.dataset.view}"]`; fn(x); again(); const n = el.querySelector(id); if (n && !n.disabled) n.focus({ preventScroll: true }); }));
  on('[data-filter]', x => { filter = filter === x.dataset.filter ? 'all' : x.dataset.filter; });
  on('#hAll', () => { filter = 'all'; });
  on('[data-view]', x => { picked = x.dataset.view; try { localStorage.setItem(VIEW, picked); } catch { /* kept until the app closes */ } });
  on('#hPrev', () => { hday = shiftDay(hday, -1); });
  on('#hNext', () => { hday = Math.min(shiftDay(hday, 1), today); });
  el.querySelector('#hDate').addEventListener('change', e => { const v = dayFromInput(e.target.value); if (v != null) { hday = Math.min(dayBounds(v).start, today); again(); } });
  if (ro) return;
  el.querySelectorAll('[data-edit]').forEach(r => r.addEventListener('click', () => ctx.openEdit(r.dataset.edit)));
  bindRows(el, ctx);
}
