// Feeding, Sleep and Diaper analytics. Pure functions: no DOM, no storage. Tested in tests/stats.test.js.
// Everything is counted from the entries on every call (nothing is stored), so edits, deletions,
// sync and restore show up at once. Descriptive numbers only: no targets, no norms, no judgement (invariant 7).
//
// Rules (also in SPEC/zmiany/2026-12-05-analityka.md):
// - A day is a local calendar day from midnight (invariant 3). Sleep across midnight is split at midnight.
// - A range is [from, to). Its last day is "partial" when `to` cuts it (today, up to now).
// - A day is "logged" for a category when at least one entry of that category touches it.
//   A day with nothing logged is "not logged": never counted as zero, left out of every average.
// - Per-day averages use finished days with entries only. A one-day range (Today) shows its own total so far.
//   Entries on a day never mean the day was logged fully: the screen says "days with entries".
// - Equivalent period: the same range moved back by its number of days, same clock time
//   (Today until 14:30 is compared with yesterday until 14:30; 7 days with the 7 days before).
import { D } from './zone.js';
import { MIN, dayBounds, unionMs } from './calc.js';

export const CATS = {
  feed: { title: 'Feeding', metrics: ['Volume', 'Frequency', 'Intervals', 'Milk type'] },
  sleep: { title: 'Sleep', metrics: ['Duration', 'Sessions', 'Patterns', 'Day / Night'] },
  diaper: { title: 'Diapers', metrics: ['All', 'Wet', 'Dirty'] },
};
export const PERIODS = [[1, 'Today'], [7, '7D'], [14, '14D'], [30, '30D'], [90, '90D'], ['all', 'All'], ['custom', 'Custom']];
export const DAY_FROM = 7, DAY_TO = 19; // default "day" window 07:00–19:00; the parent can change it

const TRACKED = ['feed', 'sleep', 'diaper', 'spitup'];
// Same clock time n days earlier (DST-safe: built from Y/M/D h:m).
export function shiftDays(ms, n) {
  const d = D(ms);
  return D(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime();
}
const atHour = (dayStart, h) => { const d = D(dayStart); return D(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime(); };
const nextDayStart = ms => dayBounds(ms).end;
const avg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const sum = a => a.reduce((s, x) => s + x, 0);
const byStart = (a, b) => a.start - b.start;

// ---- ranges ----
// period: 1 | 7 | 14 | 30 | 90 | 'all' | 'custom' (custom = { from: day ms, to: day ms }, both days included).
export function rangeFor(entries, period, now, custom = null) {
  const today = dayBounds(now).start;
  if (period === 'custom' && custom) {
    const from = dayBounds(Math.min(custom.from, custom.to)).start;
    const to = Math.min(dayBounds(Math.max(custom.from, custom.to)).end, now);
    return { from, to, n: countDays(from, to) };
  }
  if (period === 'all') {
    const t = entries.filter(e => TRACKED.includes(e.type) && e.start <= now);
    const from = t.length ? dayBounds(Math.min(...t.map(e => e.start))).start : today;
    return { from, to: now, n: countDays(from, now), all: true };
  }
  const n = Number(period) || 7;
  return { from: shiftDays(today, -(n - 1)), to: now, n };
}
export function countDays(from, to) {
  let n = 0;
  for (let s = dayBounds(from).start; s < to; s = nextDayStart(s)) n++;
  return n;
}
// The range just before, same length and same clock time.
export const previousRange = r => ({ from: shiftDays(r.from, -r.n), to: shiftDays(r.to, -r.n), n: r.n });

// 1.18: a difference between two periods is shown only when at least 4 of every 5 finished days in both have entries.
// A one-day range compares two single days by the same clock time, so both need an entry.
export const comparable = (a, p) => (a.single ? !!(a.loggedDays && p.loggedDays) : [a, p].every(x => { const n = x.days.filter(d => !d.partial).length; return n > 0 && x.completeDays / n >= 0.8; }));

// Day list for [from, to): { start, end, partial }
export function dayList(from, to) {
  const out = [];
  for (let s = dayBounds(from).start; s < to; s = nextDayStart(s)) {
    const end = dayBounds(s).end;
    out.push({ start: s, end: Math.min(end, to), partial: end > to });
  }
  return out;
}

// ---- one day ----
const touches = (e, b, now) => (e.type === 'sleep'
  ? e.start < b.end && (e.end ?? now) > b.start
  : e.start >= b.start && e.start < b.end);

function feedDay(list, b) {
  const fs = list.filter(e => e.start >= b.start && e.start < b.end);
  const ml = m => sum(fs.filter(e => e.milk === m).map(e => e.ml || 0));
  return { ml: sum(fs.map(e => e.ml || 0)), count: fs.length, formula: ml('formula'), expressed: ml('expressed') };
}
function sleepDay(list, b, now, dayFrom, dayTo) {
  const until = Math.min(now, b.end);
  // 1.18: union of intervals, so a sleep logged on both phones is not counted twice.
  const inside = w => unionMs(list.map(e => [Math.max(e.start, w.start), Math.min(e.end ?? now, w.end)]));
  const win = { start: atHour(b.start, dayFrom), end: Math.min(atHour(b.start, dayTo), until) };
  const day = win.end > win.start ? inside(win) : 0;
  const total = inside({ start: b.start, end: until });
  return { total, sessions: list.filter(e => e.start >= b.start && e.start < b.end).length, day, night: total - day };
}
// Wee size split of wet diapers (wee + both) in range (1.15). Unknown stays its own count, never 'medium'.
export function weeSizeCounts(ds) {
  const c = { small: 0, medium: 0, big: 0, unspecified: 0 };
  for (const e of ds) if (e.kind === 'wee' || e.kind === 'both') c[['small', 'medium', 'big'].includes(e.weeSize) ? e.weeSize : 'unspecified']++;
  return c;
}
function diaperDay(list, b) {
  const ds = list.filter(e => e.start >= b.start && e.start < b.end);
  const k = x => ds.filter(e => e.kind === x).length;
  const wetOnly = k('wee'), dirtyOnly = k('poo'), both = k('both');
  return { count: ds.length, wet: wetOnly + both, dirty: dirtyOnly + both, wetOnly, dirtyOnly, both };
}

// ---- intervals and gaps ----
// Feed intervals: time from one feed to the next. Kept only when no day in between has no feeds logged
// (a gap over an unlogged day is a gap in the log, not an observed interval). Belongs to the day of the later feed.
function feedIntervals(feeds, loggedDay) {
  const out = [];
  for (let i = 1; i < feeds.length; i++) {
    const a = feeds[i - 1].start, z = feeds[i].start;
    if (!noUnloggedBetween(a, z, loggedDay)) continue;
    out.push({ at: z, from: a, ms: z - a });
  }
  return out;
}
function noUnloggedBetween(a, z, loggedDay) {
  for (let s = nextDayStart(a); s < dayBounds(z).start; s = nextDayStart(s)) if (!loggedDay(s)) return false;
  return true;
}
// Awake gaps: from the end of one sleep to the start of the next, same rule.
function awakeGaps(sleeps, loggedDay) {
  const done = sleeps.filter(e => e.end != null);
  const out = [];
  for (let i = 1; i < sleeps.length; i++) {
    const p = sleeps[i - 1];
    if (p.end == null || !done.includes(p)) continue;
    const z = sleeps[i].start;
    if (z <= p.end || !noUnloggedBetween(p.end, z, loggedDay)) continue;
    out.push({ at: z, from: p.end, ms: z - p.end });
  }
  return out;
}
// Recorded night wakings: a sleep that ended during the night window and another sleep that started
// before that night was over. Belongs to the day the waking happened. Only what was logged.
function nightWakings(sleeps, dayFrom, dayTo) {
  const out = [];
  for (let i = 0; i < sleeps.length - 1; i++) {
    const e = sleeps[i].end;
    if (e == null) continue;
    const h = D(e).getHours() + D(e).getMinutes() / 60;
    const night = h >= dayTo || h < dayFrom;
    if (!night) continue;
    const ds = dayBounds(e).start;
    const over = h >= dayTo ? atHour(nextDayStart(ds), dayFrom) : atHour(ds, dayFrom);
    if (sleeps[i + 1].start < over) out.push(e);
  }
  return out;
}

// ---- the whole range ----
// opts: { dayFrom, dayTo } (sleep day window, whole hours). Returns per-day values, totals and averages.
export function analytics(entries, cat, range, now, opts = {}) {
  const dayFrom = opts.dayFrom ?? DAY_FROM, dayTo = opts.dayTo ?? DAY_TO;
  const to = Math.min(range.to, now);
  const list = entries.filter(e => e.type === cat && e.start <= now).sort(byStart);
  const loggedSet = new Map();
  const loggedDay = s => {
    if (!loggedSet.has(s)) { const b = dayBounds(s); loggedSet.set(s, list.some(e => touches(e, b, now))); }
    return loggedSet.get(s);
  };
  const days = dayList(range.from, to).map(b => {
    const logged = loggedDay(b.start);
    const v = !logged ? null
      : cat === 'feed' ? feedDay(list, b)
      : cat === 'sleep' ? sleepDay(list, b, now, dayFrom, dayTo)
      : diaperDay(list, b);
    return { ...b, logged, v };
  });
  const inR = t => t >= range.from && t < to;
  const complete = days.filter(d => d.logged && !d.partial);
  const base = days.length === 1 ? days.filter(d => d.logged) : complete; // one-day range: its own total so far
  const out = { cat, from: range.from, to, n: days.length, days, loggedDays: days.filter(d => d.logged).length, completeDays: complete.length, base: base.length, single: days.length === 1 };
  const perDay = f => avg(base.map(d => f(d.v)));
  const tot = f => sum(days.filter(d => d.logged).map(d => f(d.v)));

  if (cat === 'feed') {
    const feeds = list.filter(e => inR(e.start));
    const ivAll = feedIntervals(list, loggedDay);
    const iv = ivAll.filter(x => inR(x.at));
    for (const d of days) if (d.v) { const xs = iv.filter(x => x.at >= d.start && x.at < d.end); d.v.interval = avg(xs.map(x => x.ms)); }
    const hours = Array(24).fill(0);
    for (const f of feeds) hours[D(f.start).getHours()]++;
    const ml = tot(v => v.ml);
    Object.assign(out, {
      totalMl: ml, totalFeeds: feeds.length,
      mlPerDay: perDay(v => v.ml), feedsPerDay: perDay(v => v.count),
      meanFeed: feeds.length ? ml / feeds.length : null,
      meanInterval: avg(iv.map(x => x.ms)), longestInterval: iv.length ? Math.max(...iv.map(x => x.ms)) : null,
      longestIntervalAt: iv.length ? iv.reduce((a, b) => (b.ms > a.ms ? b : a)).at : null,
      formula: tot(v => v.formula), expressed: tot(v => v.expressed),
      formulaShare: ml ? tot(v => v.formula) / ml : null,
      hours, last: feeds.length ? feeds[feeds.length - 1] : null,
      list: feeds,
    });
    // ml per kg per day: average daily volume over the latest weight at or before the end of the range.
    const w = entries.filter(e => e.type === 'measure' && e.weightG != null && e.start < to).sort(byStart).pop() || null;
    out.weight = w ? { g: w.weightG, at: w.start } : null;
    out.mlPerKg = w && out.mlPerDay != null ? out.mlPerDay / (w.weightG / 1000) : null;
  }
  if (cat === 'sleep') {
    const touching = list.filter(e => e.start < to && (e.end ?? now) > range.from);
    const done = touching.filter(e => e.end != null && inR(e.start));
    const gaps = awakeGaps(list, loggedDay).filter(x => inR(x.at));
    const wak = nightWakings(list, dayFrom, dayTo).filter(inR);
    for (const d of days) if (d.v) {
      d.v.wakings = wak.filter(t => t >= d.start && t < d.end).length;
      d.v.segments = touching.map(e => ({ id: e.id, a: Math.max(e.start, d.start), z: Math.min(e.end ?? now, d.end), ongoing: e.end == null, start: e.start, end: e.end }))
        .filter(s => s.z > s.a);
    }
    const longest = done.length ? done.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a)) : null;
    Object.assign(out, {
      totalSleep: tot(v => v.total), sleepPerDay: perDay(v => v.total), sessionsPerDay: perDay(v => v.sessions),
      sessions: list.filter(e => inR(e.start)).length,
      meanSession: avg(done.map(e => e.end - e.start)),
      longest: longest ? { ms: longest.end - longest.start, start: longest.start } : null,
      meanGap: avg(gaps.map(x => x.ms)), longestGap: gaps.length ? Math.max(...gaps.map(x => x.ms)) : null,
      dayPerDay: perDay(v => v.day), nightPerDay: perDay(v => v.night),
      totalDay: tot(v => v.day), totalNight: tot(v => v.night),
      wakings: wak.length, wakingsPerDay: perDay(v => v.wakings), dayFrom, dayTo,
      ongoing: list.find(e => e.end == null) || null,
      list: touching,
    });
  }
  if (cat === 'diaper') {
    const ds = list.filter(e => inR(e.start));
    const lastOfKind = ks => { const x = list.filter(e => e.start < to && ks.includes(e.kind)); return x.length ? x[x.length - 1].start : null; };
    Object.assign(out, {
      total: ds.length, wet: tot(v => v.wet), dirty: tot(v => v.dirty),
      wetOnly: tot(v => v.wetOnly), dirtyOnly: tot(v => v.dirtyOnly), both: tot(v => v.both),
      perDay: perDay(v => v.count), wetPerDay: perDay(v => v.wet), dirtyPerDay: perDay(v => v.dirty),
      lastWet: lastOfKind(['wee', 'both']), lastDirty: lastOfKind(['poo', 'both']),
      weeSizes: weeSizeCounts(ds),
      list: ds,
    });
  }
  return out;
}

// ---- the number at the top, per metric ----
// { value, kind: 'ml'|'count'|'ms'|'pct', label }. value null = nothing to show.
export function headline(a, metric) {
  const s = a.single;
  const H = (value, kind, label) => ({ value, kind, label });
  switch (a.cat + ':' + metric) {
    case 'feed:Volume': return H(a.mlPerDay, 'ml', s ? 'Milk so far' : 'Milk per day');
    case 'feed:Frequency': return H(a.feedsPerDay, 'count', s ? 'Feeds so far' : 'Feeds per day');
    case 'feed:Intervals': return H(a.meanInterval, 'ms', 'Average interval');
    case 'feed:Milk type': return H(a.formulaShare == null ? null : a.formulaShare * 100, 'pct', 'Formula share of ml');
    case 'sleep:Duration': return H(a.sleepPerDay, 'ms', s ? 'Sleep so far' : 'Sleep per day');
    case 'sleep:Sessions': return H(a.sessionsPerDay, 'count', s ? 'Sleeps so far' : 'Sleeps per day');
    case 'sleep:Patterns': return H(a.longest && a.longest.ms, 'ms', 'Longest sleep');
    case 'sleep:Day / Night': return H(a.nightPerDay, 'ms', s ? 'Night sleep so far' : 'Night sleep per day');
    case 'diaper:All': return H(a.perDay, 'count', s ? 'Changes so far' : 'Changes per day');
    case 'diaper:Wet': return H(a.wetPerDay, 'count', s ? 'Wet so far' : 'Wet per day');
    case 'diaper:Dirty': return H(a.dirtyPerDay, 'count', s ? 'Dirty so far' : 'Dirty per day');
  }
  return H(null, 'count', '');
}

// ---- chart values per day ----
// Single value or stacked parts. null = not logged (or nothing to measure that day).
export function dayValue(d, cat, metric) {
  if (!d.v) return null;
  switch (cat + ':' + metric) {
    case 'feed:Volume': return d.v.ml;
    case 'feed:Frequency': return d.v.count;
    case 'feed:Intervals': return d.v.interval;
    case 'feed:Milk type': return [d.v.formula, d.v.expressed];
    case 'sleep:Duration': case 'sleep:Patterns': return d.v.total;
    case 'sleep:Sessions': return d.v.sessions;
    case 'sleep:Day / Night': return [d.v.day, d.v.night];
    case 'diaper:All': return [d.v.wetOnly, d.v.dirtyOnly, d.v.both];
    case 'diaper:Wet': return d.v.wet;
    case 'diaper:Dirty': return d.v.dirty;
  }
  return null;
}
export const total = v => (v == null ? null : Array.isArray(v) ? sum(v) : v);

// Trailing 7-day average for each day of `a`: mean over complete logged days among that day and the 6 before.
// Needs analytics over a range that starts 6 days earlier (`wide`). `full` is false when fewer than 7 such days.
export function trailing7(wide, a, cat, metric) {
  return a.days.map(d => {
    const i = wide.days.findIndex(x => x.start === d.start);
    const win = wide.days.slice(Math.max(0, i - 6), i + 1).filter(x => x.logged && !x.partial);
    const vals = win.map(x => total(dayValue(x, cat, metric))).filter(x => x != null);
    return vals.length ? { value: avg(vals), full: vals.length === 7, n: vals.length } : null;
  });
}

// Shared reporting interface (for Medical's "Summary for the doctor" or other future reports).
// One call, all three categories, same rules as the screens.
export function summaryFor(entries, range, now, opts = {}) {
  const f = analytics(entries, 'feed', range, now, opts), s = analytics(entries, 'sleep', range, now, opts), d = analytics(entries, 'diaper', range, now, opts);
  return {
    from: f.from, to: f.to, days: f.n,
    feed: { loggedDays: f.loggedDays, mlPerDay: f.mlPerDay, feedsPerDay: f.feedsPerDay, meanFeed: f.meanFeed, meanInterval: f.meanInterval, longestInterval: f.longestInterval, formula: f.formula, expressed: f.expressed, mlPerKg: f.mlPerKg, weight: f.weight },
    sleep: { loggedDays: s.loggedDays, sleepPerDay: s.sleepPerDay, sessionsPerDay: s.sessionsPerDay, meanSession: s.meanSession, longest: s.longest, dayPerDay: s.dayPerDay, nightPerDay: s.nightPerDay, wakings: s.wakings },
    diaper: { loggedDays: d.loggedDays, perDay: d.perDay, wetPerDay: d.wetPerDay, dirtyPerDay: d.dirtyPerDay, wetOnly: d.wetOnly, dirtyOnly: d.dirtyOnly, both: d.both },
  };
}

export const H_MS = 60 * MIN;
