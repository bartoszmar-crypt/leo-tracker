// Pure functions: no DOM, no storage. Tested in tests/calc.test.js.
// Entry shape: { id, type: 'feed'|'sleep'|'diaper', start: ms, end?: ms|null,
//                ml?: number, milk?: 'expressed'|'formula', kind?: 'wee'|'poo'|'both', weeSize?: 'small'|'medium'|'big', note: string }
// Spit-up: { id, type: 'spitup', start, size: 'small'|'medium'|'large', note }. Its feed is never stored: see feedBefore().
import { D } from './zone.js';

export const MIN = 60000;

const pad = n => String(n).padStart(2, '0');

// Local calendar day [start, end). Built from Y/M/D so DST days are 23 h or 25 h, not 24 h.
export function dayBounds(ms) {
  const d = D(ms);
  const start = D(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const end = D(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return { start, end };
}

export const fmtDate = ms => { const d = D(ms); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
export const fmtTime = ms => { const d = D(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekday = ms => WEEKDAYS[D(ms).getDay()];

// 135 min -> "2 h 15 min"; 45 -> "45 min"; short: "2 h 15"
export function fmtDur(ms, short = false) {
  const m = Math.max(0, Math.floor(ms / MIN));
  const h = Math.floor(m / 60), r = m % 60;
  if (h === 0) return `${r} min`;
  if (short) return `${h} h ${pad(r)}`;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export const inDay = (e, b) => e.start >= b.start && e.start < b.end;

// Overlap of a sleep with [b.start, b.end); ongoing sleep counts until now.
export function sleepOverlap(e, b, now) {
  const end = e.end ?? now;
  return Math.max(0, Math.min(end, b.end) - Math.max(e.start, b.start));
}

export function feedStats(entries, b) {
  const feeds = entries.filter(e => e.type === 'feed' && inDay(e, b));
  return { ml: feeds.reduce((s, e) => s + (e.ml || 0), 0), count: feeds.length };
}

// Overlapping intervals [[a, z], …] joined, so the same minute is never counted twice.
export function union(ivs) {
  const out = [];
  for (const x of ivs.filter(([a, z]) => z > a).sort((p, q) => p[0] - q[0])) {
    const l = out[out.length - 1];
    if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([...x]);
  }
  return out;
}
export const unionMs = ivs => union(ivs).reduce((s, [a, z]) => s + z - a, 0);

// 1.18: the total is the union of all recorded sleeps (two phones may have logged the same sleep).
// conflict: some of them overlap, so the total is provisional until the parents check.
export function sleepStats(entries, b, now) {
  const ivs = entries.filter(e => e.type === 'sleep').map(e => [Math.max(e.start, b.start), Math.min(e.end ?? now, b.end)]).filter(([a, z]) => z > a);
  const total = unionMs(ivs), raw = ivs.reduce((s, [a, z]) => s + z - a, 0);
  return { total, longest: ivs.length ? Math.max(...ivs.map(([a, z]) => z - a)) : 0, conflict: raw > total, count: ivs.length };
}

// Sleeps that cannot all be right: two running at once, or two that overlap. Groups of entries, oldest first.
export function sleepConflicts(entries, now) {
  const s = entries.filter(e => e.type === 'sleep').sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
  const groups = []; let cur = [], until = -Infinity;
  for (const e of s) {
    const end = e.end ?? Math.max(now, e.start + 1);
    if (e.start < until) { cur.push(e); until = Math.max(until, end); }
    else { if (cur.length > 1) groups.push(cur); cur = [e]; until = end; }
  }
  if (cur.length > 1) groups.push(cur);
  return groups;
}
export const openSleeps = entries => entries.filter(e => e.type === 'sleep' && e.end == null).sort((a, b) => b.start - a.start);

export function diaperStats(entries, b) {
  const ds = entries.filter(e => e.type === 'diaper' && inDay(e, b));
  return {
    wee: ds.filter(e => e.kind === 'wee' || e.kind === 'both').length,
    poo: ds.filter(e => e.kind === 'poo' || e.kind === 'both').length,
  };
}

export function lastOf(entries, type, now = Infinity) {
  let best = null;
  for (const e of entries) if (e.type === type && e.start <= now && (!best || e.start > best.start || (e.start === best.start && e.id > best.id))) best = e;
  return best;
}

// The feed a spit-up belongs to: the latest feed at or before time t. Looked up every time,
// so editing or deleting a feed changes the link at once.
export const feedBefore = (entries, t) => lastOf(entries, 'feed', t);

export const SIZES = ['small', 'medium', 'large'];
// Wee size (1.15): a caregiver's rough guess on wee and both diapers. null/missing = not given (never assumed).
// Not a volume and not a medical measure.
export const WEE_SIZES = ['small', 'medium', 'big'];
export const weeSizeOf = e => (e && (e.kind === 'wee' || e.kind === 'both') && WEE_SIZES.includes(e.weeSize) ? e.weeSize : null);
export const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';

export const currentSleep = entries => openSleeps(entries)[0] || null;

// Estimated next feed only when the parent set an interval. No default.
export function nextFeed(entries, intervalMin, now) {
  if (!intervalMin) return null;
  const last = lastOf(entries, 'feed', now);
  return last ? last.start + intervalMin * MIN : null;
}

// The next n estimated feeds (1.15): last feed + 1, 2, 3 intervals. Same rule as nextFeed, no default.
export function nextFeeds(entries, intervalMin, now, n = 3) {
  const first = nextFeed(entries, intervalMin, now);
  return first == null ? [] : Array.from({ length: n }, (_, i) => first + i * intervalMin * MIN);
}

// 1.18: what the "Estimated feeds" area shows. Only the parent's own interval; never a default, never advice.
// Counted from the last feed itself (last + 1, 2, 3… intervals), so it does not drift with the clock.
//   { state: 'nofeed' | 'unset' | 'ok', last, passed, times: [t1, t2, t3], exact }
// passed: the first estimate when it is already behind us. times: the nearest one at or after now, then two more.
export function feedPlan(entries, intervalMin, now, n = 3) {
  const last = lastOf(entries.filter(e => e.type === 'feed' && e.ml > 0), 'feed', now);
  if (!last) return { state: 'nofeed', last: null, passed: null, times: [], exact: false };
  if (!(Number.isFinite(intervalMin) && intervalMin > 0)) return { state: 'unset', last, passed: null, times: [], exact: false };
  // To the minute, as it is shown: at 17:20 an estimate of ~17:20 is "now", not already passed.
  const I = intervalMin * MIN, at = Math.floor(now / MIN) * MIN, L = Math.floor(last.start / MIN) * MIN, k = Math.max(1, Math.ceil((at - L) / I));
  const times = Array.from({ length: n }, (_, i) => L + (k + i) * I);
  return { state: 'ok', last, passed: k > 1 ? L + I : null, times, exact: times[0] === at };
}
// Day next to an estimate when it is not today: '', 'Tomorrow', 'Yesterday' or a date.
export function dayTag(t, now) {
  const today = dayBounds(now);
  if (t >= today.start && t < today.end) return '';
  if (t >= today.end && t < dayBounds(today.end).end) return 'Tomorrow';
  if (t < today.start && t >= dayBounds(today.start - 1).start) return 'Yesterday';
  return fmtDate(t).slice(0, 5);
}

export function backupDue(lastBackup, now, days = 7) {
  if (!lastBackup) return { due: true, days: null };
  const d = Math.floor((now - lastBackup) / (24 * 60 * MIN));
  return { due: d >= days, days: d };
}

// Rows for one History day, newest first. Sleep across midnight appears in both days, split at midnight.
export function historyRows(entries, b, now) {
  const rows = [];
  for (const e of entries) {
    if (e.type === 'sleep') {
      const ov = sleepOverlap(e, b, now);
      if (ov <= 0 && !(e.start >= b.start && e.start < b.end)) continue;
      const from = Math.max(e.start, b.start);
      const ongoing = e.end == null;
      const end = e.end ?? now;
      const notes = [];
      if (ongoing && end <= b.end) notes.push('now');
      else if (end > b.end) notes.push('continues');
      else notes.push('to ' + fmtTime(end));
      if (e.start < b.start) notes.push('from ' + fmtTime(e.start));
      rows.push({ id: e.id, col: 'sleep', kind: 'sleep', time: from, main: ongoing && end <= b.end ? 'asleep' : fmtDur(ov, true), sub: notes.join(' · '), note: e.note, by: e.by || '' });
    } else if (inDay(e, b)) {
      if (e.type === 'feed') rows.push({ id: e.id, col: 'feed', kind: 'feed', time: e.start, main: `${e.ml} ml`, sub: e.milk, note: e.note, by: e.by || '' });
      else if (e.type === 'diaper') rows.push({ id: e.id, col: 'diaper', kind: 'diaper', time: e.start, main: e.kind, sub: weeSizeOf(e) ? cap(weeSizeOf(e)) : '', note: e.note, by: e.by || '' });
      else if (e.type === 'spitup') {
        const f = feedBefore(entries, e.start);
        const sub = `${cap(e.size)} · ${f ? `${fmtDur(e.start - f.start, true)} after ${f.ml} ml` : 'no feed before'}`;
        rows.push({ id: e.id, col: 'feed', kind: 'spitup', time: e.start, main: 'Spit-up', sub, note: e.note, by: e.by || '' });
      }
    }
  }
  return rows.sort((a, z) => z.time - a.time);
}

// Days that have something to show, newest first, from today back to the oldest entry.
export function historyDays(entries, now) {
  if (!entries.length) return [dayBounds(now)];
  const oldest = Math.min(...entries.map(e => e.start));
  const days = [];
  let b = dayBounds(now);
  while (b.end > oldest) {
    if (historyRows(entries, b, now).length) days.push(b);
    const d = D(b.start);
    b = dayBounds(D(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime());
  }
  return days.length ? days : [dayBounds(now)];
}
