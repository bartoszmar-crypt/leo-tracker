// Daily care activities (1.16): Bath, Walk, Tummy time and parent-added activities. Pure functions, tested in
// tests/activity.test.js. Stored as ordinary entries (sync, backup and restore carry them):
//   actdef: { id: 'def-bath'|'def-walk'|'def-tummy'|'def-<id>', type: 'actdef', start, kind: 'bath'|'walk'|'tummy'|'custom',
//             name, mode: 'done'|'time', vers: [{ from: day, rec: 'need'|'daily'|'days'|'every', days: [0..6], every: n, goal: min|null }],
//             until: day|null (archived after that day) }
//             Built-in Bath / Walk / Tummy time exist without a record and are "as needed" (no schedule, no goal) until a parent sets one.
//   act:    { id, type: 'act', start, act: 'bath'|'walk'|'tummy'|'<def id>', name (copy at the time), prec, end, dur, cg, note }
//             prec 'interval' = exact start..end (timer or typed); 'duration' = only a length (dur s) reported at `start`;
//             'done' = completed, length unknown (dur null). Unknown length is never counted as 0 minutes.
//   actrun: { id: 'run-<act>', type: 'actrun', start, act, cg }   a running timer. Fixed id: one timer per activity.
//             Stop writes one act with id 'ses-<act>-<start>' and removes the run in one transaction, so a second Stop
//             or a retry writes the same record again instead of a second one.
// Completion derives from these records only (no separate tick). A new day only resets what Today shows.
import { D } from './zone.js';
import { MIN } from './calc.js';
import { dayKey, keyToMs, dayDiff, DAY_RE } from './care-calc.js';

export const BUILTIN = {
  bath: { kind: 'bath', name: 'Bath', mode: 'done' },
  walk: { kind: 'walk', name: 'Walk', mode: 'time' },
  tummy: { kind: 'tummy', name: 'Tummy time', mode: 'time' },
  // 1.17: repeatable completed-action log, always as needed (no schedule, no target, no duration).
  nasal: { kind: 'nasal', name: 'Nasal suction', mode: 'done', sub: 'Mucus removal', needOnly: true },
};
export const QUICK = { walk: [15, 30, 60], tummy: [1, 2, 5, 10] }; // quick add, minutes
export const IDEAS = ['Massage', 'Skin care', 'Exercises'];
export const weekdayOf = k => D(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)).getDay();
export const addDays = (k, n) => dayKey(D(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10) + n).getTime());
const nextKey = k => addDays(k, 1);

// key of a definition as used in act.act: built-ins by kind, custom ones by their id.
export const keyOf = d => (d.kind === 'custom' ? d.id : d.kind);
// All definitions: built-ins (stored record if a parent configured one) then custom ones, in creation order.
export function defs(entries) {
  const stored = entries.filter(e => e.type === 'actdef');
  const out = Object.entries(BUILTIN).map(([k, b]) => stored.find(d => d.id === 'def-' + k) || { id: 'def-' + k, type: 'actdef', start: 0, ...b, vers: [], until: null, builtin: true });
  return [...out, ...stored.filter(d => d.kind === 'custom').sort((a, b) => a.start - b.start)];
}
export const defOf = (entries, key) => defs(entries).find(d => keyOf(d) === key) || null;
// Schedule version in force on day k (null = not active that day: before it was added, or archived).
export function versionOn(d, k) {
  if (d.until && k > d.until) return null;
  if (d.needOnly) return { from: '0000-00-00', rec: 'need', days: [], every: null, goal: null };
  if (d.kind === 'custom' && d.vers.length && k < d.vers[0].from) return null;
  let v = null;
  for (const x of d.vers || []) if (x.from <= k) v = x;
  return v || (d.kind === 'custom' ? null : { from: '0000-00-00', rec: 'need', days: [], every: null, goal: null });
}
export function plannedOn(d, k) {
  const v = versionOn(d, k);
  if (!v) return false;
  if (v.rec === 'daily') return true;
  if (v.rec === 'days') return (v.days || []).includes(weekdayOf(k));
  if (v.rec === 'every') return v.every >= 1 && dayDiff(v.from, k) >= 0 && dayDiff(v.from, k) % v.every === 0;
  return false; // 'need': as needed, never planned
}
export const activeOn = (d, k) => !!versionOn(d, k);
export const goalOn = (d, k) => { const v = versionOn(d, k); return d.mode === 'time' && v && v.goal ? v.goal : null; };
export function recText(v) {
  if (!v || v.rec === 'need') return 'As needed';
  if (v.rec === 'daily') return 'Every day';
  if (v.rec === 'every') return v.every === 1 ? 'Every day' : `Every ${v.every} days`;
  const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return (v.days || []).slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(i => W[i]).join(' ');
}
// New schedule from day k on. Earlier days keep the version that was in force (so past checklists do not change).
export function withVersion(d, k, v) {
  const vers = (d.vers || []).filter(x => x.from < k);
  return { ...d, builtin: undefined, vers: [...vers, { from: k, rec: v.rec, days: v.rec === 'days' ? [...v.days].sort() : [], every: v.rec === 'every' ? v.every : null, goal: d.mode === 'time' && v.goal ? v.goal : null }] };
}
export function defProblem(d, v) {
  if (!d.name || !d.name.trim()) return 'Type a name.';
  if (d.name.length > 40) return 'Keep the name under 40 characters.';
  if (v.rec === 'days' && !(v.days || []).length) return 'Pick at least one weekday.';
  if (v.rec === 'every' && !(Number.isInteger(v.every) && v.every >= 1 && v.every <= 60)) return 'Every 1 to 60 days.';
  if (v.goal != null && !(Number.isInteger(v.goal) && v.goal > 0 && v.goal <= 600)) return 'A goal is 1 to 600 minutes, or empty.';
  return '';
}

// ---- events ----
export const events = (entries, key = null) => entries.filter(e => e.type === 'act' && (key == null || e.act === key)).sort((a, b) => a.start - b.start);
// Exact interval of an event, or null when its times are not exact.
export const interval = e => (e.prec === 'interval' && e.end > e.start ? [e.start, e.end] : null);
// Length in ms, or null when unknown (completion-only).
export const lengthOf = e => (e.prec === 'interval' ? e.end - e.start : e.prec === 'duration' && e.dur > 0 ? e.dur * 1000 : null);
// Does event e count for day k? Interval: positive overlap with the day. Others: the reported date.
export function onDay(e, k) {
  const a = keyToMs(k), z = keyToMs(nextKey(k));
  const iv = interval(e);
  return iv ? iv[0] < z && iv[1] > a : e.start >= a && e.start < z;
}
const union = ivs => {
  const s = ivs.slice().sort((a, b) => a[0] - b[0]), out = [];
  for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([...x]); }
  return out;
};
// Minutes logged on day k for one activity: exact intervals clipped to the day (overlaps counted once),
// plus duration-only records reported that day. Completion-only records are left out (and counted separately).
export function dayMinutes(entries, key, k) {
  const a = keyToMs(k), z = keyToMs(nextKey(k));
  const ev = events(entries, key).filter(e => onDay(e, k));
  const ivs = ev.map(interval).filter(Boolean).map(([s, t]) => [Math.max(s, a), Math.min(t, z)]).filter(([s, t]) => t > s);
  const u = union(ivs);
  const exact = u.reduce((s, [x, y]) => s + (y - x), 0);
  const raw = ivs.reduce((s, [x, y]) => s + (y - x), 0);
  const dur = ev.filter(e => e.prec === 'duration' && e.dur > 0).reduce((s, e) => s + e.dur * 1000, 0);
  const started = ev.filter(e => (interval(e) ? e.start >= a && e.start < z : true));
  const lens = ev.map(e => { const iv = interval(e); return iv ? Math.min(iv[1], z) - Math.max(iv[0], a) : lengthOf(e); }).filter(x => x != null);
  return {
    ms: exact + dur, sessions: started.length, all: ev.length, unknown: ev.filter(e => e.prec === 'done').length,
    longest: lens.length ? Math.max(...lens) : 0, overlap: raw > exact, events: ev,
  };
}
// Today's checklist: planned items (denominator) and the rest (as needed / unplanned) kept apart.
export function dailyCare(entries, k) {
  const ds = defs(entries).filter(d => activeOn(d, k));
  const rows = ds.map(d => { const m = dayMinutes(entries, keyOf(d), k); return { def: d, key: keyOf(d), planned: plannedOn(d, k), done: m.all > 0, m, goal: goalOn(d, k) }; });
  const planned = rows.filter(r => r.planned);
  return { rows, planned: planned.length, done: planned.filter(r => r.done).length };
}
// Last and next planned date for an activity (next only when a schedule is set; never a recommended interval).
export function lastAndNext(entries, key, now) {
  const ev = events(entries, key).filter(e => e.start <= now);
  const last = ev.length ? ev[ev.length - 1] : null;
  const d = defOf(entries, key), k = dayKey(now);
  let next = null;
  if (d) for (let i = 0; i < 400 && !next; i++) {
    const day = addDays(k, i);
    if (plannedOn(d, day) && !(i === 0 && dayMinutes(entries, key, day).all)) next = day;
  }
  return { last, next };
}
// Daily totals for the n days up to and including day k (chart). ms null = nothing logged that day (not zero).
export function lastDays(entries, key, k, n = 7) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) { const day = addDays(k, -i), m = dayMinutes(entries, key, day); out.push({ day, ms: m.all ? m.ms : null, sessions: m.sessions, unknown: m.unknown, count: m.all }); }
  return out;
}

// ---- timer ----
export const runId = key => 'run-' + key;
export const runOf = (entries, key) => entries.find(e => e.type === 'actrun' && e.act === key) || null;
export const runs = entries => entries.filter(e => e.type === 'actrun');
export const sessionId = run => `ses-${run.act}-${run.start}`;
// Stop: the finished session. Clock went back (now before start): null, so the screen asks for the times instead.
export function stopRun(run, now, name) {
  if (!(now > run.start)) return null;
  return { id: sessionId(run), type: 'act', start: run.start, act: run.act, name, prec: 'interval', end: now, dur: Math.round((now - run.start) / 1000), cg: run.cg || null, note: '' };
}
export const elapsed = (run, now) => Math.max(0, now - run.start);

// Quick add / custom minutes: a length only, reported at `at` (the time it ended). No invented start time.
export const durEvent = (id, key, name, minutes, at, cg) => ({ id, type: 'act', start: at, act: key, name, prec: 'duration', end: null, dur: Math.round(minutes * 60), cg: cg || null, note: '' });
export const doneEvent = (id, key, name, at, cg) => ({ id, type: 'act', start: at, act: key, name, prec: 'done', end: null, dur: null, cg: cg || null, note: '' });
export const ivEvent = (id, key, name, a, z, cg) => ({ id, type: 'act', start: a, act: key, name, prec: 'interval', end: z, dur: Math.round((z - a) / 1000), cg: cg || null, note: '' });

// Problems with an event before saving ('' = fine).
export function eventProblem(e, now) {
  if (!Number.isFinite(e.start)) return 'Please pick a date and a time.';
  if (e.start > now) return 'The time is in the future.';
  if (e.prec === 'interval') {
    if (!Number.isFinite(e.end)) return 'Please pick an end time.';
    if (e.end <= e.start) return 'The end must be after the start.';
    if (e.end > now) return 'The end is in the future.';
    if (e.end - e.start > 12 * 60 * MIN) return 'A session can be at most 12 hours.';
  }
  if (e.prec === 'duration' && !(e.dur > 0 && e.dur <= 12 * 3600)) return 'Minutes: 1 to 720.';
  return '';
}
// A tummy time with exact times that overlaps a logged sleep: a warning (tummy time is awake and supervised).
export function sleepClash(entries, e, now) {
  const iv = interval(e);
  if (!iv) return null;
  return entries.find(s => s.type === 'sleep' && s.start < iv[1] && (s.end ?? now) > iv[0]) || null;
}
// Bath tapped again within 2 minutes on Today: most likely a double tap, so the app asks instead of logging twice.
export const recentDuplicate = (entries, key, now, ms = 2 * MIN) => events(entries, key).find(e => Math.abs(now - e.start) < ms) || null;

export { DAY_RE };
