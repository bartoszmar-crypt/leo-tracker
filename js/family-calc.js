// Family care schedule and handover (1.16). Pure functions: no DOM, no storage. Tested in tests/family.test.js.
// Stored as ordinary entries, so sync, backup and restore carry them like everything else:
//   shift:    { id, type: 'shift', start: ms created, cg, from: 'YYYY-MM-DD' (first day), at: 'HH:MM' (local start),
//               dur: minutes (15..1440, may run past midnight), days: [] one-off | [0..6] weekdays it repeats on,
//               until: day|null (last day of a series), skip: [days] (cancelled occurrences), series: id|null
//               (a one-off that replaces one occurrence of that series), note }
//   handover: { id, type: 'handover', start: ms it happened, to: cg, from: cg|null (confirmed before it), note,
//               by: phone that recorded it (actor), fix: [{ at, by, to, start }] (corrections, oldest first) }
// A planned shift never makes anyone "on duty": only a recorded handover does. Gaps and overlaps are warnings.
// Caregivers are labels and colours only; they are not accounts and do not grant or limit access.
import { MIN } from './calc.js';
import { dayKey, keyToMs, dayDiff, DAY_RE } from './care-calc.js';

// B and A are the same letters the sync uses for Bart's and Ali's phones, so "logged by" and "caregiver" match.
export const CG = {
  B: { name: 'Bart', ini: 'B' },
  A: { name: 'Ali', ini: 'A' },
  N: { name: 'Noni', ini: 'N' },
  S: { name: 'Babysitter', ini: 'BS' },
};
export const CG_IDS = ['A', 'B', 'N', 'S'];
export const cgName = id => (CG[id] ? CG[id].name : 'Not set');
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DAY_MS = 24 * 60 * MIN;

// Local start of an occurrence on day k at 'HH:MM'. A time skipped by DST moves forward (the phone's own rule);
// moved: true then, so the screen can say so instead of pretending.
export function occStart(k, at) {
  const h = +at.slice(0, 2), m = +at.slice(3, 5);
  const d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10), h, m);
  return { ms: d.getTime(), moved: d.getHours() !== h || d.getMinutes() !== m };
}
const addDays = (k, n) => dayKey(new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10) + n).getTime());
export const weekdayOf = k => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)).getDay();

export const shifts = entries => entries.filter(e => e.type === 'shift');
// Does shift s have an occurrence starting on day k?
export function occursOn(s, k) {
  if (s.skip && s.skip.includes(k)) return false;
  if (!s.days || !s.days.length) return s.from === k;
  return k >= s.from && (!s.until || k <= s.until) && s.days.includes(weekdayOf(k));
}
// One occurrence: { key, shift, cg, day, start, end, moved, repeat }. key = '<shift id>@<day>' (stable, never duplicated).
function occ(s, k) {
  const st = occStart(k, s.at);
  return { key: `${s.id}@${k}`, shift: s, cg: s.cg, day: k, start: st.ms, end: st.ms + s.dur * MIN, moved: st.moved, repeat: !!(s.days && s.days.length), note: s.note || '' };
}
// Occurrences that touch day k (a shift that started the day before and runs past midnight counts), by start time.
export function occurrencesOn(entries, k) {
  const a = keyToMs(k), z = keyToMs(addDays(k, 1));
  const out = [];
  for (const s of shifts(entries)) for (const d of [addDays(k, -1), k]) {
    if (!occursOn(s, d)) continue;
    const o = occ(s, d);
    if (o.start < z && o.end > a) out.push(o);
  }
  return out.sort((x, y) => x.start - y.start || x.cg.localeCompare(y.cg));
}
// Occurrences in [from, to) (ms), expanding only those days. Each occurrence once (by key).
export function occurrencesBetween(entries, from, to) {
  const seen = new Map();
  for (let k = dayKey(from); keyToMs(k) < to; k = addDays(k, 1)) for (const o of occurrencesOn(entries, k)) if (o.end > from && o.start < to) seen.set(o.key, o);
  return [...seen.values()].sort((x, y) => x.start - y.start);
}

// Day roster with clipped times, uncovered gaps and overlaps. Gaps only when the day has at least one shift.
export function roster(entries, k) {
  const a = keyToMs(k), z = keyToMs(addDays(k, 1));
  const list = occurrencesOn(entries, k).map(o => ({ ...o, from: Math.max(o.start, a), to: Math.min(o.end, z), before: o.start < a, after: o.end > z }));
  const gaps = [], overlaps = [];
  if (list.length) {
    let t = a;
    for (const o of list) { if (o.from > t) gaps.push({ from: t, to: o.from }); t = Math.max(t, o.to); }
    if (t < z) gaps.push({ from: t, to: z });
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const f = Math.max(list[i].from, list[j].from), g = Math.min(list[i].to, list[j].to);
      if (g > f) overlaps.push({ from: f, to: g, a: list[i].cg, b: list[j].cg });
    }
  }
  return { day: k, list, gaps, overlaps };
}

// Planned now (may be several) and the next planned occurrence starting after now (looks 14 days ahead).
export function planNow(entries, now) {
  const cur = occurrencesBetween(entries, now - DAY_MS, now + 1).filter(o => o.start <= now && o.end > now);
  const next = occurrencesBetween(entries, now, now + 14 * DAY_MS).find(o => o.start > now) || null;
  return { cur, next };
}

// Checks a shift before saving. Returns an error message or ''.
export function shiftProblem(s) {
  if (!CG[s.cg]) return 'Choose who.';
  if (!DAY_RE.test(s.from || '')) return 'Pick a date.';
  if (!TIME_RE.test(s.at || '')) return 'Pick a start time.';
  if (!(Number.isInteger(s.dur) && s.dur > 0)) return 'The end must be after the start.';
  if (s.dur > 24 * 60) return 'A shift can be at most 24 hours.';
  if (s.days && s.days.length && s.until && s.until < s.from) return 'The repeat end date is before the first day.';
  return '';
}
// End 'HH:MM' on the same or next day -> minutes from start. End earlier than (or equal to) start means overnight.
export function durFrom(at, end) {
  if (!TIME_RE.test(at || '') || !TIME_RE.test(end || '')) return NaN;
  const m = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const d = m(end) - m(at);
  return d > 0 ? d : d + 24 * 60;
}
export const endText = s => { const m = (+s.at.slice(0, 2) * 60 + +s.at.slice(3, 5) + s.dur) % (24 * 60); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

// ---- changes to a series (past occurrences and handovers are never touched) ----
// Cancel one occurrence of a repeating shift: add its day to skip. A one-off is simply removed (caller).
export const skipOne = (s, k) => ({ ...s, skip: [...new Set([...(s.skip || []), k])].sort() });
// Change only day k: skip it in the series and add a one-off for that day.
export function editOne(s, k, values, newId) {
  return { series: skipOne(s, k), one: { ...values, id: newId, type: 'shift', start: values.start || Date.now(), from: k, days: [], until: null, skip: [], series: s.id } };
}
// Change from day k on: the old series ends the day before, a new one starts on k. When k is the first day, edit in place.
export function editFuture(s, k, values, newId) {
  if (k <= s.from) return { old: { ...s, ...values, id: s.id, from: s.from }, next: null };
  return { old: { ...s, until: addDays(k, -1) }, next: { ...s, ...values, id: newId, from: k, skip: (s.skip || []).filter(d => d >= k), series: null } };
}
// Stop a series from day k on (keeps earlier days). null = nothing left (k is its first day): remove it.
export const endFrom = (s, k) => (k <= s.from ? null : { ...s, until: addDays(k, -1), skip: (s.skip || []).filter(d => d < k) });

// ---- handovers (who is actually on duty) ----
export const handovers = entries => entries.filter(e => e.type === 'handover').sort((a, b) => a.start - b.start || (a.upd || 0) - (b.upd || 0));
// Confirmed caregiver at time t: the latest handover at or before t. null when none was recorded.
export function onDuty(entries, t) {
  const h = handovers(entries).filter(e => e.start <= t);
  return h.length ? h[h.length - 1] : null;
}
// Two handovers recorded on different phones within 10 minutes of each other to different people: shown as a
// conflict so a parent can check it. The later one still counts (the app never silently changes past records).
export function conflicts(entries, now, within = 10 * MIN) {
  const h = handovers(entries).filter(e => e.start <= now && now - e.start <= DAY_MS);
  const out = [];
  for (let i = 1; i < h.length; i++) {
    const a = h[i - 1], b = h[i];
    if (b.start - a.start <= within && a.to !== b.to && (a.by || '') !== (b.by || '')) out.push([a, b]);
  }
  return out;
}
export function handoverEntry(id, entries, t, to, note, now) {
  const prev = onDuty(entries.filter(e => e.id !== id), t);
  return { id, type: 'handover', start: t, to, from: prev ? prev.to : null, note: note || '', fix: [] };
}
// A correction keeps what it was before in fix (audit), so the history of a handover stays readable.
export function correctHandover(h, t, to, note, by, now) {
  const fix = [...(h.fix || []), { at: now, by: by || '', to: h.to, start: h.start }].slice(-10);
  return { ...h, start: t, to, note: note || '', fix };
}
// Last logged things for a handover summary. Only what was logged; nothing is filled in.
export function handoverSummary(entries, now) {
  const last = type => entries.filter(e => e.type === type && e.start <= now).reduce((m, e) => (!m || e.start > m.start ? e : m), null);
  const sleeping = entries.find(e => e.type === 'sleep' && e.end == null) || null;
  return { feed: last('feed'), diaper: last('diaper'), spitup: last('spitup'), sleep: sleeping || last('sleep'), sleeping: !!sleeping };
}

export { dayKey, addDays, dayDiff };
