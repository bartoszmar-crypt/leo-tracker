// Personal pattern insights (1.16): descriptive numbers from what was logged, on this phone only.
// Pure functions, tested in tests/insights.test.js. No diagnosis, no targets, no "should", no causes (invariant 7).
// Rules (also in SPEC/zmiany/2026-12-11-family-daily-care.md):
// - Only finished local days: the selected range without today. The previous range is the same number of days before.
// - "Dates with logs" = days with at least one record of that kind. Days with nothing are unknown, never zero.
// - A group needs at least MIN_DATES dates with logs and MIN_RECS records; otherwise it says "Not enough data".
//   A comparison needs both periods qualified and a non-zero previous value. These are product thresholds, not health rules.
// - Every result says its period, its counts and what was left out.
import { D } from './zone.js';
import { MIN, dayBounds, feedBefore } from './calc.js';
import { dayKey, keyToMs } from './care-calc.js';
import { events, interval, lengthOf } from './activity-calc.js';

export const MIN_DATES = 3, MIN_RECS = 5;
const pad = n => String(n).padStart(2, '0');
const sum = a => a.reduce((s, x) => s + x, 0);
const mean = a => (a.length ? sum(a) / a.length : null);

// Finished days of a range { from, to } (ms): [from, start of today). n = number of those days.
export function doneRange(r, now) {
  const today = dayBounds(now).start;
  const to = Math.min(r.to, today), from = Math.min(r.from, to);
  let n = 0;
  for (let s = from; s < to; s = dayBounds(s).end) n++;
  return { from, to, n };
}
export function prevOf(r) {
  const d = D(r.from);
  return { from: D(d.getFullYear(), d.getMonth(), d.getDate() - r.n).getTime(), to: r.from, n: r.n };
}
const inR = (t, r) => t >= r.from && t < r.to;
const dates = list => new Set(list.map(e => dayKey(e.start)));
const enough = (list, nd = MIN_DATES, nr = MIN_RECS) => dates(list).size >= nd && list.length >= nr;

// ---- feeding ----
// Mean recorded volume per feed, this period vs previous. Common logged hours (count and share of feeds).
export function feedInsights(entries, r) {
  const valid = e => e.type === 'feed' && e.ml > 0 && e.ml <= 1000;
  const cur = entries.filter(e => valid(e) && inR(e.start, r)), prev = entries.filter(e => valid(e) && inR(e.start, prevOf(r)));
  const out = { feeds: cur.length, dates: dates(cur).size, ok: enough(cur) };
  out.mean = out.ok ? mean(cur.map(e => e.ml)) : null;
  out.prev = { feeds: prev.length, dates: dates(prev).size, ok: enough(prev) };
  out.prev.mean = out.prev.ok ? mean(prev.map(e => e.ml)) : null;
  out.change = out.ok && out.prev.ok && out.prev.mean > 0 ? (out.mean - out.prev.mean) / out.prev.mean : null;
  const bins = new Array(24).fill(0);
  for (const e of cur) bins[D(e.start).getHours()]++;
  out.hours = out.ok ? bins.map((c, h) => ({ h, c, share: c / cur.length })).filter(x => x.c).sort((a, b) => b.c - a.c || a.h - b.h).slice(0, 3) : [];
  return out;
}
export const hourLabel = h => `${pad(h)}:00–${pad((h + 1) % 24)}:00`;

// ---- sleep ----
// Longest finished sessions that started in the range: their start hours (counts). Gaps between consecutive logged
// sleeps on the same or next day: unlogged time between sleeps, not proof of being awake.
export function sleepInsights(entries, r, now) {
  const done = entries.filter(e => e.type === 'sleep' && e.end != null && e.end > e.start && e.end <= now && inR(e.start, r)).sort((a, b) => a.start - b.start);
  const out = { sessions: done.length, dates: dates(done).size, ok: enough(done) };
  const top = done.slice().sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, Math.min(5, done.length));
  const bins = new Map();
  for (const e of top) { const h = D(e.start).getHours(); bins.set(h, (bins.get(h) || 0) + 1); }
  out.longest = out.ok ? { n: top.length, hours: [...bins].map(([h, c]) => ({ h, c })).sort((a, b) => b.c - a.c || a.h - b.h), ms: top[0].end - top[0].start } : null;
  const gaps = [];
  for (let i = 1; i < done.length; i++) {
    const g = done[i].start - done[i - 1].end;
    if (g > 0 && g <= 12 * 60 * MIN) gaps.push(g); // over 12 h apart: probably not logged in between, left out
  }
  out.gaps = { n: gaps.length, median: gaps.length >= MIN_RECS ? median(gaps) : null };
  return out;
}
const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---- spit-up ----
export const LAT_BINS = [[0, 15], [15, 30], [30, 60], [60, 120], [120, Infinity]];
export const latLabel = ([a, b]) => (b === Infinity ? `${a / 60} h or more` : b <= 60 ? `${a}–${b} min` : `${a / 60}–${b / 60} h`);
// Time from the preceding logged feed (same link as everywhere in the app). Spit-ups with no feed before are unlinked.
export function spitInsights(entries, r) {
  const fs = entries.filter(e => e.type === 'feed').sort((a, b) => a.start - b.start);
  const sp = entries.filter(e => e.type === 'spitup' && inR(e.start, r));
  const lat = [];
  let unlinked = 0;
  for (const s of sp) { const f = feedBefore(fs, s.start); if (f) lat.push((s.start - f.start) / MIN); else unlinked++; }
  const out = { spitups: sp.length, linked: lat.length, unlinked, dates: dates(sp).size, ok: dates(sp).size >= MIN_DATES && lat.length >= MIN_RECS };
  out.bins = LAT_BINS.map(b => ({ bin: b, c: lat.filter(m => m >= b[0] && m < b[1]).length }));
  // By feed volume: feeds in range split at the median recorded volume. A feed is "followed" when a spit-up was logged
  // after it and before the next feed. The last feed with no next feed yet is left out (its window is still open).
  const F = fs.filter(f => inR(f.start, r) && f.ml > 0);
  const closed = F.filter(f => fs.indexOf(f) < fs.length - 1);
  const follow = f => { const nx = fs[fs.indexOf(f) + 1]; return entries.some(s => s.type === 'spitup' && s.start >= f.start && s.start < nx.start); };
  const mid = closed.length ? median(closed.map(f => f.ml)) : null;
  const grp = list => ({ feeds: list.length, followed: list.filter(follow).length, dates: dates(list).size, ok: enough(list) });
  const lo = grp(closed.filter(f => f.ml <= mid)), hi = grp(closed.filter(f => f.ml > mid));
  out.byVolume = mid == null ? null : { mid, lo, hi, open: F.length - closed.length };
  return out;
}

// ---- diapers ----
// Unique changes; Both counts once as a change and once each as wet and dirty. Size: known sizes only, unknown apart.
export function diaperInsights(entries, r) {
  const ds = entries.filter(e => e.type === 'diaper' && inR(e.start, r));
  const wet = ds.filter(e => e.kind === 'wee' || e.kind === 'both');
  const c = { small: 0, medium: 0, big: 0 };
  let unknown = 0;
  for (const e of wet) if (c[e.weeSize] != null) c[e.weeSize]++; else unknown++;
  const known = c.small + c.medium + c.big;
  const max = Math.max(c.small, c.medium, c.big);
  const mode = known ? ['small', 'medium', 'big'].filter(z => c[z] === max) : [];
  return {
    changes: ds.length, wet: wet.length, dirty: ds.filter(e => e.kind === 'poo' || e.kind === 'both').length,
    dates: dates(ds).size, ok: dates(ds).size >= MIN_DATES && ds.length >= MIN_RECS,
    sizes: c, known, unknown, mode, modeOk: known >= MIN_RECS && dates(wet).size >= MIN_DATES,
  };
}

// ---- daily care ----
// Walks with exact times that overlap recorded sleep (union of sleeps, a running sleep up to now). Others are excluded
// and counted. Describes what was logged together, not that walking causes sleep.
export function walkSleep(entries, r, now) {
  const ws = events(entries, 'walk').filter(e => inR(e.start, r));
  const exact = ws.filter(e => interval(e));
  const sl = entries.filter(e => e.type === 'sleep').map(e => [e.start, e.end ?? now]).filter(([a, b]) => b > a);
  const withSleep = exact.filter(e => { const [a, b] = interval(e); return sl.some(([s, t]) => s < b && t > a); }).length;
  return { walks: ws.length, eligible: exact.length, withSleep, excluded: ws.length - exact.length, dates: dates(exact).size, ok: dates(exact).size >= MIN_DATES && exact.length >= MIN_DATES, sleepLogged: sl.some(([a, b]) => a < r.to && b > r.from) };
}
// Tummy time minutes per date with a known length, this period vs previous. Unknown lengths excluded and counted.
export function tummyTrend(entries, r) {
  const per = rr => {
    const ev = events(entries, 'tummy').filter(e => inR(e.start, rr));
    const known = ev.filter(e => lengthOf(e) != null);
    const byDay = new Map();
    for (const e of known) byDay.set(dayKey(e.start), (byDay.get(dayKey(e.start)) || 0) + lengthOf(e));
    return { sessions: ev.length, unknown: ev.length - known.length, dates: byDay.size, ok: byDay.size >= MIN_DATES, perDate: byDay.size ? sum([...byDay.values()]) / byDay.size / MIN : null };
  };
  const cur = per(r), prev = per(prevOf(r));
  return { ...cur, prev, diff: cur.ok && prev.ok ? cur.perDate - prev.perDate : null };
}

export { keyToMs };
