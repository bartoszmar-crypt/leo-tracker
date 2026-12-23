// Spit-up counting. Pure functions: no DOM, no storage. Tested in tests/spitup.test.js.
// Counts only what the parent logged. No norms, no thresholds, no judgement of sizes (invariant 7).
import { D } from './zone.js';
import { dayBounds, feedBefore, SIZES } from './calc.js';

const spitups = entries => entries.filter(e => e.type === 'spitup').sort((a, b) => a.start - b.start);
const feeds = entries => entries.filter(e => e.type === 'feed').sort((a, b) => a.start - b.start);
const bySize = list => Object.fromEntries(SIZES.map(z => [z, list.filter(e => e.size === z).length]));
// Start of the local day n days before the day of ms (DST-safe).
const dayStartBack = (ms, n) => { const d = D(ms); return D(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime(); };

// Today card: count, sizes, last one.
export function spitupDay(entries, b) {
  const s = spitups(entries).filter(e => e.start >= b.start && e.start < b.end);
  return { count: s.length, by: bySize(s), last: s.length ? s[s.length - 1] : null };
}

// Trends: spit-ups from `from` up to now, their sizes, and on how many days any was logged.
export function spitupIn(entries, from, now) {
  const s = spitups(entries).filter(e => e.start >= from && e.start <= now);
  return { count: s.length, by: bySize(s), days: new Set(s.map(e => dayBounds(e.start).start)).size };
}

// Statistics for Today (days = 1) or the last 7 / 14 / 30 days, today included, up to now.
export function spitupStats(entries, days, now) {
  const from = dayStartBack(now, days - 1);
  const all = spitups(entries), fs = feeds(entries);
  const S = all.filter(e => e.start >= from && e.start <= now);
  // A feed counts as "followed" when at least one spit-up was logged from that feed until the next feed (or now).
  const F = fs.filter(f => f.start >= from && f.start <= now);
  let followed = 0;
  for (const f of F) {
    const i = fs.indexOf(f);
    const to = i + 1 < fs.length ? fs[i + 1].start : Infinity;
    if (all.some(s => feedBefore(fs, s.start) === f && s.start < to)) followed++;
  }
  const gaps = S.map(s => { const f = feedBefore(fs, s.start); return f ? s.start - f.start : null; }).filter(g => g != null);
  // Average per day: over the period, but not over days before the first entry in the app.
  const logged = entries.filter(e => e.type !== 'visit'); // a visit typed in later (or booked ahead) is not app use
  const first = logged.length ? Math.min(...logged.map(e => e.start)) : now;
  const known = Math.max(1, Math.round((dayBounds(now).start - dayBounds(Math.max(first, from)).start) / 86400000) + 1);
  const span = Math.min(days, known);
  const perDay = [];
  for (let i = 0; i < days; i++) {
    const a = dayStartBack(now, days - 1 - i), z = dayStartBack(now, days - 2 - i);
    perDay.push({ start: a, by: bySize(S.filter(e => e.start >= a && e.start < z)) });
  }
  return {
    count: S.length, by: bySize(S), last: S.length ? S[S.length - 1] : null,
    avg: S.length / span, span,
    feeds: F.length, followed,
    avgGap: gaps.length ? gaps.reduce((x, y) => x + y, 0) / gaps.length : null,
    days: perDay,
    // For the Today timeline: feeds and spit-ups of the day.
    todayFeeds: fs.filter(f => f.start >= dayStartBack(now, 0) && f.start <= now).map(f => f.start),
    todaySpitups: all.filter(s => s.start >= dayStartBack(now, 0) && s.start <= now).map(s => ({ start: s.start, size: s.size })),
  };
}

// Whole percent, or null when there is nothing to divide.
export const pct = (n, d) => (d ? Math.round(n / d * 100) : null);
