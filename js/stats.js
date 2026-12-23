// Feeding, Sleep and Diaper analytics screen, opened from the Today cards (Feeds / Sleep / Diapers).
// Numbers come from stats-calc.js and are recounted on every render, so any add, edit, delete, sync or restore shows at once.
// Descriptive only: no targets, no good/bad words or colours, no advice (invariant 7).
import { D } from './zone.js';
import { MIN, fmtDate, fmtTime, fmtDur, weekday, dayBounds } from './calc.js';
import { CATS, PERIODS, DAY_FROM, DAY_TO, rangeFor, previousRange, analytics, headline, dayValue, total, trailing7, shiftDays, comparable } from './stats-calc.js';
import { ageText, dVal, dayFromInput } from './growth-calc.js';
import { roBanner, bindRo, esc, backBtn } from './views.js';
import { openFeed, openSleep, openDiaper } from './sheets.js';
import { printHtml } from './medical.js';
import { peakSleep } from './care-calc.js';
import { feedCards, sleepCards, diaperCards } from './insights.js';
import { icon } from './icons.js';

const H = 60 * MIN;
const pad = n => String(n).padStart(2, '0');
// Screen state; stays while the app is open.
let cat = 'feed', period = 7, custom = null, sel = null, showAvg = false, moreDays = 0, ro = null;
// Trends shows the same period as the details.
export const statsRange = (all, now) => ({ period, range: rangeFor(all, period, now, custom) });
export function setStatsPeriod(p) { period = p; sel = null; moreDays = 0; }
const metricOf = { feed: 'Volume', sleep: 'Duration', diaper: 'All' };
export function showStats(c) { if (CATS[c] && c !== cat) { cat = c; sel = null; moreDays = 0; } }

// ---- formatting ----
const num = v => (v == null ? '–' : Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));
const grp = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export function fmtVal(v, kind, long = false) {
  if (v == null) return '–';
  if (kind === 'ml') return `${grp(v)} ml`;
  if (kind === 'ms') return fmtDur(v, !long);
  if (kind === 'pct') return `${Math.round(v)}%`;
  return num(v);
}
function diffText(now, prev, kind) {
  if (now == null || prev == null) return '';
  const d = now - prev, sign = d > 0 ? '+' : d < 0 ? '−' : '±';
  const a = Math.abs(d);
  if (kind === 'ms') return a < MIN ? 'same' : `${sign}${fmtDur(a, true)}`;
  if (kind === 'pct') return Math.round(a) === 0 ? 'same' : `${sign}${Math.round(a)} pts`;
  if (kind === 'ml') return Math.round(a) === 0 ? 'same' : `${sign}${grp(a)} ml`;
  return a < 0.05 ? 'same' : `${sign}${num(a)}`;
}
const dm = t => `${pad(D(t).getDate())}/${pad(D(t).getMonth() + 1)}`;
const dayName = (t, now) => (t === dayBounds(now).start ? 'Today' : t === shiftDays(dayBounds(now).start, -1) ? 'Yesterday' : `${weekday(t).slice(0, 3)} ${dm(t)}`);
const KIND = { wee: 'Wet', poo: 'Dirty', both: 'Wet + dirty' };
const periodLabel = (r, now) => (period === 1 ? 'today' : period === 'all' ? 'all time' : period === 'custom' ? `${dm(r.from)}–${dm(r.to - 1)}` : `last ${period} days`);
const prevLabel = r => (period === 1 ? 'Yesterday by this time' : `Previous ${r.n} ${r.n === 1 ? 'day' : 'days'}`);

// ---- supporting tiles ----
function tiles(a, now) {
  const T = (t, n, d = '') => `<div class="tile"><div class="t">${t}</div><div class="n">${n}</div>${d ? `<div class="d">${d}</div>` : ''}</div>`;
  const per = a.single ? 'so far today' : a.base ? `average of ${a.base} ${a.base === 1 ? 'day' : 'days'} with entries` : 'no finished day with entries';
  const when = t => (t == null ? '' : `${dayName(dayBounds(t).start, now)} ${fmtTime(t)}`);
  if (a.cat === 'feed') {
    const ml = a.totalMl;
    return [
      T(a.single ? 'Milk' : 'Milk per day', fmtVal(a.mlPerDay, 'ml'), per),
      T(a.single ? 'Feeds' : 'Feeds per day', num(a.feedsPerDay), per),
      T('Average feed', fmtVal(a.meanFeed, 'ml'), `${a.totalFeeds} ${a.totalFeeds === 1 ? 'feed' : 'feeds'} · ${fmtVal(ml, 'ml')} in all`),
      T('Average interval', fmtVal(a.meanInterval, 'ms'), 'feed start to next feed start'),
      T('Longest interval', fmtVal(a.longestInterval, 'ms'), a.longestIntervalAt ? `ended ${when(a.longestIntervalAt)}` : 'needs two feeds'),
      T('Formula · expressed', `<span class="sm">${fmtVal(a.formula, 'ml')} · ${fmtVal(a.expressed, 'ml')}</span>`, ml ? `${Math.round(a.formula / ml * 100)}% · ${Math.round(a.expressed / ml * 100)}% of ml` : 'no feeds'),
      T('ml per kg per day', a.mlPerKg == null ? '–' : num(a.mlPerKg), a.weight ? `${a.single ? 'today so far' : 'milk per day'} ÷ ${grp(a.weight.g)} g weighed ${fmtDate(a.weight.at)}` : 'needs a weight in Growth'),
      T('Last feed', a.last ? fmtTime(a.last.start) : '–', a.last ? `${dayName(dayBounds(a.last.start).start, now)} · ${a.last.ml} ml` : 'none in this range'),
    ].join('');
  }
  if (a.cat === 'sleep') {
    return [
      T(a.single ? 'Sleep' : 'Sleep per day', fmtVal(a.sleepPerDay, 'ms'), per),
      T(a.single ? 'Sleeps' : 'Sleeps per day', num(a.sessionsPerDay), per),
      T('Average sleep', fmtVal(a.meanSession, 'ms'), 'finished sleeps that started in range'),
      T('Longest sleep', fmtVal(a.longest && a.longest.ms, 'ms'), a.longest ? `from ${when(a.longest.start)}` : 'no finished sleep'),
      T('Average awake', fmtVal(a.meanGap, 'ms'), 'woke up to next sleep'),
      T('Longest awake', fmtVal(a.longestGap, 'ms'), 'between logged sleeps'),
      T(`Day · night`, `<span class="sm">${fmtVal(a.dayPerDay, 'ms')} · ${fmtVal(a.nightPerDay, 'ms')}</span>`, `day ${pad(a.dayFrom)}:00–${pad(a.dayTo)}:00${a.single ? '' : ', per day'}`),
      T('Night wakings', a.wakingsPerDay == null ? '–' : num(a.wakingsPerDay), `${a.wakings} recorded${a.single ? '' : ' in range, per day'}`),
    ].join('');
  }
  return [
    T(a.single ? 'Changes' : 'Changes per day', num(a.perDay), per),
    T(a.single ? 'Wet' : 'Wet per day', num(a.wetPerDay), `${a.wet} wet in range`),
    T(a.single ? 'Dirty' : 'Dirty per day', num(a.dirtyPerDay), `${a.dirty} dirty in range`),
    T('Wet only · dirty only · both', `<span class="sm">${a.wetOnly} · ${a.dirtyOnly} · ${a.both}</span>`, `${a.total} ${a.total === 1 ? 'change' : 'changes'}, each counted once`),
    T('Wet size · small · medium · big', `<span class="sm">${a.weeSizes.small} · ${a.weeSizes.medium} · ${a.weeSizes.big}</span>`, `${a.weeSizes.unspecified} unspecified · your guess, not a volume`),
    T('Last wet', a.lastWet ? fmtTime(a.lastWet) : '–', a.lastWet ? dayName(dayBounds(a.lastWet).start, now) : 'none logged'),
    T('Last dirty', a.lastDirty ? fmtTime(a.lastDirty) : '–', a.lastDirty ? dayName(dayBounds(a.lastDirty).start, now) : 'none logged'),
  ].join('');
}

// ---- history (entries in range, newest first, by day) ----
function history(a, now, readOnly) {
  const days = a.days.filter(d => d.logged).slice().reverse();
  const shown = days.slice(0, 3 + moreDays);
  const row = (id, time, main, sub, note) => `<button class="srow" data-edit="${esc(id)}" ${readOnly ? 'disabled' : ''}><time>${time}</time><span><b>${main}</b>${[sub, note].filter(Boolean).map(x => `<small>${esc(x)}</small>`).join('')}</span><span class="chev">${readOnly ? '' : '›'}</span></button>`;
  const body = shown.map(d => {
    let items = '', sumText = '';
    if (a.cat === 'feed') {
      const fs = a.list.filter(e => e.start >= d.start && e.start < d.end).reverse();
      items = fs.map(e => row(e.id, fmtTime(e.start), `${e.ml} ml`, e.milk, e.note)).join('');
      sumText = `${fmtVal(d.v.ml, 'ml')} · ${d.v.count} ${d.v.count === 1 ? 'feed' : 'feeds'}`;
    } else if (a.cat === 'sleep') {
      items = d.v.segments.slice().reverse().map(s => {
        const full = s.ongoing ? `asleep ${fmtDur(now - s.start, true)} so far` : fmtDur(s.end - s.start, true);
        const cut = s.start < d.start ? `from ${dm(s.start)} ${fmtTime(s.start)}` : (s.end ?? now) > d.end && !s.ongoing ? `continues to ${fmtTime(s.end)}` : '';
        const note = (a.list.find(e => e.id === s.id) || {}).note;
        return row(s.id, fmtTime(s.a), `${fmtTime(s.a)}–${s.ongoing && s.z >= now - MIN ? 'now' : fmtTime(s.z)}`, [full, cut].filter(Boolean).join(' · '), note);
      }).join('');
      sumText = `${fmtVal(d.v.total, 'ms')} · ${d.v.sessions} ${d.v.sessions === 1 ? 'sleep' : 'sleeps'}`;
    } else {
      const ds = a.list.filter(e => e.start >= d.start && e.start < d.end).reverse();
      items = ds.map(e => row(e.id, fmtTime(e.start), KIND[e.kind] || esc(e.kind), e.kind !== 'poo' && ['small', 'medium', 'big'].includes(e.weeSize) ? `${e.weeSize} wee` : '', e.note)).join('');
      sumText = `${d.v.count} · ${d.v.wet} wet · ${d.v.dirty} dirty`;
    }
    return `<div class="sday"><h3>${dayName(d.start, now)}${d.start === dayBounds(now).start ? '' : ` · ${fmtDate(d.start)}`}</h3><span>${d.partial ? 'so far · ' : ''}${sumText}</span></div><div class="slist">${items}</div>`;
  }).join('');
  const more = days.length > shown.length ? `<button class="more" id="sMore">Show ${Math.min(7, days.length - shown.length)} more ${days.length - shown.length === 1 ? 'day' : 'days'}</button>` : '';
  return body ? body + more : `<div class="empty">Nothing logged in this range.</div>`;
}

// ---- the screen ----
export function renderStats(el, ctx, now) {
  const all = ctx.store.all();
  const st = ctx.store.settings();
  const opts = { dayFrom: st.dayFrom ?? DAY_FROM, dayTo: st.dayTo ?? DAY_TO };
  const readOnly = !!ctx.store.readOnly;
  const metric = metricOf[cat];
  const r = rangeFor(all, period, now, custom);
  const a = analytics(all, cat, r, now, opts);
  const h = headline(a, metric);
  const p = period === 'all' ? null : analytics(all, cat, previousRange(r), now, opts);
  const ph = p ? headline(p, metric) : null;
  const wantAvg = a.n >= 14 && metric !== 'Patterns';
  const trail = wantAvg && showAvg ? trailing7(analytics(all, cat, { from: shiftDays(r.from, -6), to: r.to, n: r.n + 6 }, now, opts), a, cat, metric) : null;
  if (sel != null && sel >= a.days.length) sel = null;
  const birth = st.birthDate ?? null;
  const title = CATS[cat].title;
  const unlogged = a.n - a.loggedDays;
  const coverage = [
    `${dm(a.from)}${a.n > 1 ? `–${dm(a.to - 1)}` : ''}`,
    a.single ? (a.loggedDays ? 'today so far' : 'nothing logged yet today') : `${a.base} finished ${a.base === 1 ? 'day' : 'days'} with entries`,
    !a.single && unlogged ? `${unlogged} without entries` : '',
    !a.single && a.days.some(d => d.partial && d.logged) ? 'today so far not in averages' : '',
  ].filter(Boolean).join(' · ');
  const cmp = !p ? '' : ph.value == null
    ? `${prevLabel(r)}: nothing logged`
    : `${prevLabel(r)}: <b>${fmtVal(ph.value, h.kind)}</b>${h.value == null ? '' : comparable(a, p) ? ` · ${diffText(h.value, ph.value, h.kind)}` : ' · no difference shown, too few days with entries'}${!p.single && p.base < p.n ? ` <span class="mute">(${p.base} of ${p.n} days with entries)</span>` : ''}`;
  const chartLabel = `${h.label}, ${periodLabel(r, now)}`;
  const isPattern = metric === 'Patterns';
  const showCustom = period === 'custom';
  const cFrom = custom ? custom.from : shiftDays(dayBounds(now).start, -6), cTo = custom ? custom.to : dayBounds(now).start;

  el.className = `scr k-${cat}`;
  el.innerHTML = `${roBanner(ctx)}
  ${backBtn(ctx, 'stats')}
  <div class="top"><h1>${title}</h1>${readOnly ? '' : '<button class="add sadd" id="sAdd">+ Add</button>'}</div>
  <p class="date">${birth != null ? `Leo is ${ageText(birth, now)} · ` : ''}Analytics of what you logged</p>
  <div class="cseg" role="group" aria-label="Category">${Object.keys(CATS).map(c => `<button class="k-${c}" data-cat="${c}" aria-pressed="${c === cat}">${CATS[c].title}</button>`).join('')}</div>
  <div class="mseg" role="group" aria-label="Metric">${CATS[cat].metrics.map(m => `<button data-metric="${m}" aria-pressed="${m === metric}">${m}</button>`).join('')}</div>
  <div class="pchips" role="group" aria-label="Date range">${PERIODS.map(([v, t]) => `<button data-period="${v}" aria-pressed="${v === period}">${t}</button>`).join('')}</div>
  ${showCustom ? `<div class="crange"><label>From<input type="date" id="cFrom" value="${dVal(cFrom)}" max="${dVal(now)}"></label><label>To<input type="date" id="cTo" value="${dVal(cTo)}" max="${dVal(now)}"></label></div>` : ''}
  <div class="box shead">
    <div class="t">${h.label} · ${periodLabel(r, now)}</div>
    <div class="hl">${fmtVal(h.value, h.kind, true)}</div>
    ${cmp ? `<p class="cmp">${cmp}</p>` : ''}
    <p class="cov">${coverage}</p>
    ${a.loggedDays ? `<p class="cov">Leo counts what was logged. It cannot know if something was left out.</p>${isPattern ? `<div class="tlfig"><svg id="sTl" role="img" aria-label="Sleep timeline, ${chartLabel}"></svg></div>` : `<div class="sfig sbars"><svg id="sSvg" tabindex="0" role="img" aria-label="${esc(chartLabel)} per day. Tap a day, or use the arrow keys, for its exact value."></svg></div>`}
      <p class="sdet" id="sDet" aria-live="polite"></p>
      <div class="legs">${legend(metric, !!trail)}</div>
      ${wantAvg ? `<label class="avgt"><input type="checkbox" id="sAvg" ${showAvg ? 'checked' : ''}> 7-day average</label>` : ''}`
    : `<p class="cov">Nothing logged in this range. Tap + Add to log ${cat === 'feed' ? 'a feed' : cat === 'sleep' ? 'a sleep' : 'a diaper'}.</p>`}
  </div>
  ${cat === 'sleep' && metric === 'Day / Night' && !readOnly ? `<div class="box dwin"><h3>Day window</h3><div class="dwrow"><label>Day starts<select id="dFrom">${[4, 5, 6, 7, 8, 9, 10].map(x => `<option value="${x}" ${x === opts.dayFrom ? 'selected' : ''}>${pad(x)}:00</option>`).join('')}</select></label><label>Night starts<select id="dTo">${[17, 18, 19, 20, 21, 22, 23].map(x => `<option value="${x}" ${x === opts.dayTo ? 'selected' : ''}>${pad(x)}:00</option>`).join('')}</select></label></div><p class="foot">Sleep in this window counts as day, the rest as night. Only on this phone.</p></div>` : ''}
  ${cat === 'feed' && metric === 'Frequency' && a.totalFeeds ? `<div class="box"><h3>Time of day · feeds per hour, ${periodLabel(r, now)}</h3><div class="hfig"><svg id="sHr" viewBox="0 0 340 110" role="img" aria-label="Feeds by hour of the day">${hours(a.hours)}</svg></div></div>` : ''}
  <div class="tiles stiles">${tiles(a, now)}</div>
  ${cat === 'sleep' ? peakBox(all, r, now) + sleepCards(all, r, now) : `<h2 class="gh2">Insights</h2>${cat === 'feed' ? feedCards(all, r, now) : diaperCards(all, r, now)}`}
  <h2 class="gh2">${title} history</h2>
  ${history(a, now, readOnly)}
  <p class="foot">Counts of what you logged, recounted after every change. Days with nothing logged are left out, not counted as zero.</p>
  ${a.loggedDays ? '<button class="more" id="sPrint">Print or save as PDF</button>' : ''}
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;

  bindRo(el, ctx);
  const on = (s, f) => { const x = el.querySelector(s); if (x) x.addEventListener('click', f); };
  const again = () => renderStats(el, ctx, ctx.now());
  el.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => { if (b.dataset.cat !== cat) { cat = b.dataset.cat; sel = null; moreDays = 0; again(); } }));
  el.querySelectorAll('[data-metric]').forEach(b => b.addEventListener('click', () => { metricOf[cat] = b.dataset.metric; sel = null; again(); }));
  el.querySelectorAll('[data-period]').forEach(b => b.addEventListener('click', () => {
    const v = b.dataset.period; period = v === 'all' || v === 'custom' ? v : Number(v);
    if (period === 'custom' && !custom) custom = { from: cFrom, to: cTo };
    sel = null; moreDays = 0; again();
  }));
  el.querySelectorAll('#cFrom,#cTo').forEach(i => i.addEventListener('change', () => {
    const f = dayFromInput(el.querySelector('#cFrom').value), t = dayFromInput(el.querySelector('#cTo').value);
    if (f == null || t == null) return;
    const today = dayBounds(now).start;
    custom = { from: Math.min(dayBounds(f).start, today), to: Math.min(dayBounds(t).start, today) };
    if (custom.from > custom.to) custom = { from: custom.to, to: custom.from };
    sel = null; moreDays = 0; again();
  }));
  on('#sAdd', () => (cat === 'feed' ? openFeed(ctx) : cat === 'sleep' ? openSleep(ctx) : openDiaper(ctx)));
  on('#sMore', () => { moreDays += 7; again(); });
  const avg = el.querySelector('#sAvg');
  if (avg) avg.addEventListener('change', () => { showAvg = avg.checked; again(); });
  el.querySelectorAll('#dFrom,#dTo').forEach(s => s.addEventListener('change', () => {
    const f = Number(el.querySelector('#dFrom').value), t = Number(el.querySelector('#dTo').value);
    ctx.save(() => ctx.store.setSettings({ dayFrom: f, dayTo: t }), `Day window ${pad(f)}:00–${pad(t)}:00`);
  }));
  if (!readOnly) el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => ctx.openEdit(b.dataset.edit)));
  on('#sPrint', () => printHtml(printView(a, h, cmp, coverage, now)));

  const det = el.querySelector('#sDet');
  const svg = el.querySelector('#sSvg');
  if (svg) {
    const draw = () => { drawBars(svg, a, metric, trail, now); det.innerHTML = detail(a, metric, trail, now); };
    if (ro) ro.disconnect();
    ro = new ResizeObserver(draw); ro.observe(svg);
    draw();
    const pick = x => { const w = svg.clientWidth, L = 34, R = 6; const i = Math.floor((x - L) / ((w - L - R) / a.days.length)); if (i >= 0 && i < a.days.length) { sel = sel === i ? null : i; draw(); } };
    svg.addEventListener('click', e => pick(e.clientX - svg.getBoundingClientRect().left));
    svg.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      sel = sel == null ? a.days.length - 1 : Math.max(0, Math.min(a.days.length - 1, sel + (e.key === 'ArrowLeft' ? -1 : 1)));
      draw();
    });
  }
  const tl = el.querySelector('#sTl');
  if (tl) {
    if (ro) { ro.disconnect(); ro = null; }
    tl.outerHTML = timeline(a, opts, now, chartLabel);
    det.textContent = 'Tap a sleep for its times.';
    const box = el.querySelector('#sTl');
    const show = g => { if (g) det.textContent = g.dataset.d; };
    box.addEventListener('click', e => show(e.target.closest('[data-d]')));
    box.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(e.target.closest('[data-d]')); } });
  }
}

// Peak sleep hours: only here, in Sleep analytics (never on Today). Describes past logs, not a schedule.
function peakBox(all, r, now) {
  const pk = period === 1 ? { days: 0, windows: [], low: true } : peakSleep(all, r, now);
  const body = pk.windows.length
    ? `<div class="pwins">${pk.windows.map(w => `<span aria-label="${esc(w.label.replace('+1 day', 'next day'))}, asleep on ${Math.round(w.share * 100)}% of these days">${w.label}<small>${Math.round(w.share * 100)}% of days</small></span>`).join('')}</div>`
    : `<p class="pempty">${pk.low ? 'Not enough logged sleep days to identify a pattern yet.' : 'No clock time stood out in these days.'}</p>${period === 1 ? '<button class="more" data-period="7">Look at the last 7 days</button>' : ''}`;
  return `<h2 class="gh2">Insights</h2>
  <div class="box peak"><h3>${icon('sleep')}Peak sleep hours</h3>
    <p class="cov">${period === 1 ? 'Today has no finished day yet' : `${periodLabel(r, now)} · ${pk.days} ${pk.days === 1 ? 'day' : 'days'} with logged sleep · today not included`}</p>
    ${body}
    <p class="foot">Times Leo was most often logged asleep. Observed patterns, not a sleep schedule. Days with no sleep logged are left out.</p></div>`;
}

function legend(metric, trail) {
  const L = (c, t) => `<span><i class="${c}"></i>${t}</span>`;
  const parts = {
    'Milk type': L('p0', 'Formula') + L('p1', 'Expressed'),
    'Day / Night': L('p1', 'Day') + L('p0', 'Night'),
    All: L('dw', 'Wet only') + L('dd', 'Dirty only') + L('db', 'Both'),
  }[metric] || '';
  return parts + L('part', 'Today so far') + L('nl', 'Not logged') + (trail ? L('avg', '7-day average · dashed where under 7 days with entries') : '');
}

function detail(a, metric, trail, now) {
  if (sel == null) return 'Tap a day for its exact value.';
  const d = a.days[sel], v = dayValue(d, a.cat, metric), kind = headline(a, metric).kind === 'pct' ? 'ml' : headline(a, metric).kind;
  const name = `<b>${dayName(d.start, now)}</b>`;
  if (!d.logged) return `${name} · not logged`;
  const so = d.partial ? ' so far' : '';
  let t;
  if (metric === 'Milk type') t = `${fmtVal(v[0], 'ml')} formula · ${fmtVal(v[1], 'ml')} expressed`;
  else if (metric === 'Day / Night') t = `${fmtDur(v[0], true)} day · ${fmtDur(v[1], true)} night`;
  else if (metric === 'All') t = `${total(v)} changes · ${v[0]} wet only · ${v[1]} dirty only · ${v[2]} both`;
  else if (metric === 'Intervals') t = v == null ? 'no interval that day' : `average interval ${fmtDur(v, true)}`;
  else if (metric === 'Volume') t = `${fmtVal(v, 'ml')} · ${d.v.count} ${d.v.count === 1 ? 'feed' : 'feeds'}`;
  else if (metric === 'Frequency') t = `${v} ${v === 1 ? 'feed' : 'feeds'} · ${fmtVal(d.v.ml, 'ml')}`;
  else if (metric === 'Duration') t = `${fmtDur(v, true)} · ${d.v.sessions} ${d.v.sessions === 1 ? 'sleep' : 'sleeps'} started`;
  else if (metric === 'Sessions') t = `${v} ${v === 1 ? 'sleep' : 'sleeps'} started · ${fmtDur(d.v.total, true)} asleep`;
  else t = `${v} ${metric.toLowerCase()}`;
  const tr = trail && trail[sel] ? ` · 7-day average ${fmtVal(trail[sel].value, kind)}${trail[sel].full ? '' : ` (${trail[sel].n} of 7 days with entries)`}` : '';
  return `${name} · ${t}${so}${tr}`;
}

// Y axis: 4 round steps.
function niceMax(v, kind) {
  const steps = kind === 'ms' ? [0.25, 0.5, 1, 2, 3, 4, 6].map(h => h * H) : kind === 'ml' ? [25, 50, 100, 200, 250, 500, 1000] : [1, 2, 5, 10, 20, 50];
  const st = steps.find(x => x * 4 >= v) || steps[steps.length - 1] * Math.ceil(v / (4 * steps[steps.length - 1]));
  return st * 4;
}
const axisText = (v, kind) => (kind === 'ms' ? (v % H ? fmtDur(v, true) : `${v / H} h`) : kind === 'ml' ? grp(v) : num(v));

function drawBars(svg, a, metric, trail, now) {
  const W = svg.clientWidth, Hh = svg.clientHeight;
  if (!W || !Hh) return;
  const kind = metric === 'Milk type' ? 'ml' : headline(a, metric).kind;
  const vals = a.days.map(d => dayValue(d, a.cat, metric));
  const tops = vals.map(total).filter(x => x != null).concat(trail ? trail.filter(Boolean).map(t => t.value) : []);
  const mx = niceMax(Math.max(0, ...tops), kind);
  const L = 34, R = 6, T = 8, B = 22, iw = W - L - R, ih = Hh - T - B, n = a.days.length;
  const y = v => T + ih - v / mx * ih;
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = mx * i / 4; g += `<line x1="${L}" x2="${L + iw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="gl"/><text x="${L - 5}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${axisText(v, kind)}</text>`; }
  const bw = iw / n, w = Math.max(1.5, Math.min(28, bw * 0.66));
  const step = n > 60 ? Math.ceil(n / 6) : n > 14 ? (W < 360 ? 7 : 5) : n > 7 ? 2 : 1;
  a.days.forEach((d, i) => {
    const cx = L + bw * i + bw / 2, v = vals[i];
    if (sel === i) g += `<rect x="${(L + bw * i).toFixed(1)}" y="${T}" width="${bw.toFixed(1)}" height="${ih}" class="selc"/>`;
    if (!d.logged) g += `<circle cx="${cx.toFixed(1)}" cy="${T + ih - 3}" r="${Math.min(3, Math.max(1.2, w / 3)).toFixed(1)}" class="nl"/>`;
    else if (v != null) {
      const parts = Array.isArray(v) ? v : [v];
      const cls = metric === 'All' ? ['dw', 'dd', 'db'] : metric === 'Day / Night' ? ['p1', 'p0'] : ['p0', 'p1'];
      let acc = 0;
      parts.forEach((c, k) => {
        if (!c) return;
        g += `<rect x="${(cx - w / 2).toFixed(1)}" y="${y(acc + c).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1, y(acc) - y(acc + c) - (parts.length > 1 ? 1 : 0)).toFixed(1)}" rx="${Math.min(3, w / 4).toFixed(1)}" class="${cls[k]}${d.partial ? ' part' : ''}"/>`;
        acc += c;
      });
    }
    if ((n - 1 - i) % step === 0) g += `<text x="${(i === n - 1 ? L + iw : cx).toFixed(1)}" y="${Hh - 6}" text-anchor="${i === n - 1 ? 'end' : 'middle'}">${d.start === dayBounds(now).start ? 'Today' : n > 7 ? D(d.start).getDate() : weekday(d.start).slice(0, 3)}</text>`;
  });
  if (trail) {
    let seg = [], prevFull = null;
    const flush = () => { if (seg.length > 1) g += `<polyline points="${seg.join(' ')}" class="avgl${prevFull ? '' : ' dash'}"/>`; };
    trail.forEach((t, i) => {
      if (!t) { flush(); seg = []; prevFull = null; return; }
      const pt = `${(L + bw * i + bw / 2).toFixed(1)},${y(t.value).toFixed(1)}`;
      if (prevFull !== null && prevFull !== t.full) { seg.push(pt); flush(); seg = [seg[seg.length - 1]]; prevFull = t.full; return; }
      seg.push(pt); prevFull = t.full;
    });
    flush();
  }
  svg.innerHTML = g;
}

// Feeds per hour of the day, 24 small bars.
function hours(hs) {
  const mx = Math.max(1, ...hs), L = 22, iw = 312, ih = 78, T = 6, bw = iw / 24;
  let g = `<line x1="${L}" x2="${L + iw}" y1="${T + ih}" y2="${T + ih}" class="gl"/><text x="${L - 4}" y="${T + 8}" text-anchor="end">${mx}</text>`;
  hs.forEach((c, h) => {
    if (c) g += `<rect x="${(L + h * bw + 1).toFixed(1)}" y="${(T + ih - c / mx * ih).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(c / mx * ih).toFixed(1)}" rx="1.5" class="p0"><title>${pad(h)}:00–${pad(h)}:59 · ${c} ${c === 1 ? 'feed' : 'feeds'}</title></rect>`;
    if (h % 6 === 0) g += `<text x="${(L + h * bw).toFixed(1)}" y="${T + ih + 18}" text-anchor="start">${pad(h)}:00</text>`;
  });
  return g + `<text x="${L + iw}" y="${T + ih + 18}" text-anchor="end">24:00</text>`;
}

// Sleep timeline: one row per logged day (latest 14), 00:00–24:00, day window shaded.
function timeline(a, opts, now, label) {
  const days = a.days.filter(d => d.logged).slice(-14);
  const L = 44, iw = 290, rh = 22, T = 18, Hh = T + days.length * rh + 6;
  const x = ms => L + ms / (24 * H) * iw;
  let g = '';
  for (let h = 0; h <= 24; h += 6) g += `<line x1="${x(h * H).toFixed(1)}" x2="${x(h * H).toFixed(1)}" y1="${T - 4}" y2="${Hh - 4}" class="gl dash"/><text x="${x(h * H).toFixed(1)}" y="11" text-anchor="${h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}">${pad(h)}:00</text>`;
  days.forEach((d, i) => {
    const yy = T + i * rh;
    g += `<rect x="${x(opts.dayFrom * H).toFixed(1)}" y="${yy}" width="${(x(opts.dayTo * H) - x(opts.dayFrom * H)).toFixed(1)}" height="${rh - 6}" class="dzone"/>`;
    g += `<text x="${L - 6}" y="${yy + 12}" text-anchor="end">${d.start === dayBounds(now).start ? 'Today' : dm(d.start)}</text>`;
    for (const s of d.v.segments) {
      // Offsets from the day's own midnight (DST days are 23 or 25 h; the bar is clipped at 24:00).
      const a0 = Math.min(24 * H, s.a - d.start), z0 = Math.min(24 * H, s.z - d.start);
      const txt = `${dayName(d.start, now)} · ${fmtTime(s.a)}–${s.ongoing && s.z >= now - MIN ? 'now' : fmtTime(s.z)} · ${fmtDur(s.z - s.a, true)}${s.start < d.start ? ' (from the day before)' : ''}${!s.ongoing && s.end > d.end ? ' (continues)' : ''}`;
      g += `<g tabindex="0" role="button" aria-label="${esc(txt)}" data-d="${esc(txt)}"><rect x="${x(a0).toFixed(1)}" y="${yy}" width="${Math.max(2, x(z0) - x(a0)).toFixed(1)}" height="${rh - 6}" rx="3" class="p0${d.partial ? ' part' : ''}"/></g>`;
    }
  });
  return `<svg id="sTl" viewBox="0 0 340 ${Hh}" role="img" aria-label="Sleep timeline, ${esc(label)}${a.loggedDays > 14 ? ', latest 14 logged days' : ''}">${g}</svg>`;
}

function printView(a, h, cmp, coverage, now) {
  const tl = tiles(a, now).replace(/<span class="sm">|<\/span>/g, '');
  return `<h1>Leo · ${CATS[a.cat].title.toLowerCase()} analytics</h1><p class="date">${fmtDate(a.from)} – ${fmtDate(a.to - 1)} · ${coverage}</p>
    <div class="box"><p>${h.label}: <b>${fmtVal(h.value, h.kind, true)}</b></p>${cmp ? `<p>${cmp}</p>` : ''}</div>
    <div class="tiles">${tl}</div>
    <p class="foot">Counts of what was logged. Days with nothing logged are left out, not counted as zero.</p>`;
}
