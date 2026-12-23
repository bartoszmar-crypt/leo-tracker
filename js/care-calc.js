// Daily care (1.11): pickup side, vitamins checklist, peak sleep hours. Pure functions, tested in tests/care.test.js.
// All three are stored as ordinary entries, so sync, backup and restore carry them with no extra code:
//   side:   { id: 'side-<day>', type: 'side', start: ms when confirmed, day: 'YYYY-MM-DD', side: 'left'|'right' }
//   vitcfg: { id, type: 'vitcfg', start: ms created, name, note (clinician's instructions, optional), from: day, until: day|null, active }
//   vit:    { id: 'vit-<item id>-<day>', type: 'vit', start: ms given, item, day, name, note } (name/note: copy at the time)
// Fixed ids (one per day, one per item per day) mean a double tap or the other phone can never create a second record.
// Side = which side the caregiver picks Leo up from. Not a sleep position. No vitamin or dose is ever built in.
import { D } from './zone.js';
import { MIN, dayBounds } from './calc.js';
import { dayList } from './stats-calc.js';

const pad = n => String(n).padStart(2, '0');
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const dayKey = ms => { const d = D(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// Calendar days between two keys (b - a), never elapsed hours, so DST does not change it.
const dayNum = k => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 864e5;
export const dayDiff = (a, b) => dayNum(b) - dayNum(a);
export const keyToMs = k => D(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)).getTime();
export const other = s => (s === 'left' ? 'right' : 'left');

// ---- pickup side ----
// Today's side: the confirmed record, or a suggestion that alternates by calendar day from the latest confirmed day before it.
// { side: 'left'|'right'|null, confirmed, entry (today's record), anchor (latest earlier record) }
export function sideFor(entries, now) {
  const k = dayKey(now);
  const sides = entries.filter(e => e.type === 'side');
  const entry = sides.find(e => e.day === k) || null;
  const anchor = sides.filter(e => e.day < k).reduce((m, e) => (!m || e.day > m.day ? e : m), null);
  if (entry) return { side: entry.side, confirmed: true, entry, anchor };
  if (!anchor) return { side: null, confirmed: false, entry: null, anchor: null };
  return { side: dayDiff(anchor.day, k) % 2 ? other(anchor.side) : anchor.side, confirmed: false, entry: null, anchor };
}
export const sideEntry = (now, side) => ({ id: 'side-' + dayKey(now), type: 'side', start: now, day: dayKey(now), side, note: '' });
export const sideHistory = (entries, n = 7) => entries.filter(e => e.type === 'side').sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, n);

// ---- vitamins ----
export const vitItems = entries => entries.filter(e => e.type === 'vitcfg').sort((a, b) => a.start - b.start);
// Items on the checklist of day k: added by the parent, started on or before k and not ended before k.
export const itemsOn = (entries, k) => vitItems(entries).filter(i => i.from <= k && (!i.until || k <= i.until));
export const logId = (itemId, k) => `vit-${itemId}-${k}`;
// 1.18: each phone writes its own report (id ends with the device), so two parents who both logged it offline
// keep both reports. Before 1.18 the second one silently replaced the first.
export const logsOf = (entries, itemId, k) => entries.filter(e => e.type === 'vit' && e.item === itemId && e.day === k).sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
export const logOf = (entries, itemId, k) => logsOf(entries, itemId, k)[0] || null;
// More than one report and the parents have not looked at them yet (rv = reviewed).
export const vitConflict = logs => logs.length > 1 && logs.some(l => !l.rv);
export function checklist(entries, k) {
  const items = itemsOn(entries, k).map(i => { const logs = logsOf(entries, i.id, k); return { item: i, log: logs[0] || null, logs, conflict: vitConflict(logs) }; });
  return { items, done: items.filter(x => x.log).length };
}
// Words for one item. fresh = false: this phone may not have the other phone's latest entries.
export function vitState({ logs, conflict }, fresh = true) {
  if (conflict) return 'conflict';
  if (logs.length) return 'logged';
  return fresh ? 'none' : 'uncertain';
}
export const VIT_WORDS = { conflict: 'Conflicting logs', logged: 'Logged as given', none: 'Not logged', uncertain: 'Shared status uncertain' };
export const vitLog = (item, now, dev = '') => ({ id: logId(item.id, dayKey(now)) + (dev ? '-' + dev : ''), type: 'vit', start: now, item: item.id, day: dayKey(now), name: item.name, note: item.note || '' });
// Past days that had a checklist, newest first (read-only history). Logs keep the name as it was.
export function vitDays(entries, now, n = 7) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    const d = D(now), k = dayKey(D(d.getFullYear(), d.getMonth(), d.getDate() - i).getTime());
    const c = checklist(entries, k);
    const extra = entries.filter(e => e.type === 'vit' && e.day === k && !c.items.some(x => x.logs.some(l => l.id === e.id)));
    if (c.items.length || extra.length) out.push({ day: k, ...c, extra });
  }
  return out;
}
// Checks a typed item. Returns an error message or '' when fine.
export function vitProblem(v) {
  if (!v.name || !v.name.trim()) return 'Type a name.';
  if (v.name.length > 60) return 'Keep the name under 60 characters.';
  if (!DAY_RE.test(v.from || '')) return 'Pick a start date.';
  if (v.until && !DAY_RE.test(v.until)) return 'Pick a valid end date, or leave it empty.';
  if (v.until && v.until < v.from) return 'The end date is before the start date.';
  return '';
}
// Stop an item: off today's list from tomorrow if it was already given today, else from today. Its logs stay.
export const stopDay = (entries, item, now) => {
  const k = dayKey(now);
  if (logOf(entries, item.id, k)) return k;
  const d = D(now); return dayKey(D(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime());
};

// ---- peak sleep hours (descriptive only, not a schedule or a prediction) ----
const BIN = 30 * MIN;
// Local clock bin (0..47) of the half hour that starts at real time t. Works across DST: a repeated hour lands in the
// same bins twice (still one vote a day), a skipped hour has no bins that day.
const offset = t => -D(t).getTimezoneOffset() * MIN;
const binOf = t => Math.floor(((t + offset(t)) % (24 * 60 * MIN) + 24 * 60 * MIN) % (24 * 60 * MIN) / BIN);
const nextEdge = t => { const o = offset(t); return (Math.floor((t + o) / BIN) + 1) * BIN - o; };
function minutesByBin(segs, from, to) {
  const m = new Array(48).fill(0);
  for (const [a0, z0] of segs) {
    let t = Math.max(a0, from); const z = Math.min(z0, to);
    while (t < z) { const n = Math.min(Math.max(nextEdge(t), t + MIN), z); m[binOf(t)] += n - t; t = n; }
  }
  return m;
}
function binsOfDay(b) { const s = new Set(); for (let t = b.start; t < b.end; t = Math.max(nextEdge(t), t + MIN)) s.add(binOf(t)); return s; }
// Valid finished sleeps up to now, overlaps merged so nothing counts twice.
function merged(entries, now) {
  const s = entries.filter(e => e.type === 'sleep' && e.end != null && e.end > e.start && e.end <= now).map(e => [e.start, e.end]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([...x]); }
  return out;
}
export const binLabel = i => `${pad(Math.floor(i / 2) % 24)}:${i % 2 ? '30' : '00'}`;

// range = { from, to } (Sleep Analytics period). Today (partial) is never used.
// Returns { days: usable days, windows: [{ from: bin, len, share, label }] in clock order, low: true when under 3 usable days }.
export function peakSleep(entries, range, now) {
  const today = dayBounds(now).start;
  const segs = merged(entries, now);
  const days = dayList(range.from, Math.min(range.to, today)).filter(d => !d.partial)
    .map(d => ({ d, m: minutesByBin(segs, d.start, d.end) })).filter(x => x.m.some(v => v > 0));
  if (days.length < 3) return { days: days.length, windows: [], low: true };
  const votes = new Array(48).fill(0), denom = new Array(48).fill(0);
  for (const { d, m } of days) {
    const exist = binsOfDay(d);
    for (let i = 0; i < 48; i++) { if (!exist.has(i)) continue; denom[i]++; if (m[i] >= 15 * MIN) votes[i]++; }
  }
  const q = votes.map((v, i) => v >= 2 && denom[i] && v / denom[i] >= 0.6);
  const share = i => votes[i] / denom[i];
  const windows = [];
  if (q.every(Boolean)) windows.push({ from: 0, len: 48 });
  else {
    const first = q.findIndex(x => !x); // start after a gap, so a window can run across midnight
    for (let k = 1; k <= 48; k++) {
      const i = (first + k) % 48;
      if (!q[i]) continue;
      const prev = (i + 47) % 48;
      if (q[prev] && windows.length && k > 1) windows[windows.length - 1].len++;
      else windows.push({ from: i, len: 1 });
    }
  }
  for (const w of windows) { let s = 0; for (let j = 0; j < w.len; j++) s += share((w.from + j) % 48); w.share = s / w.len; }
  windows.sort((a, b) => b.share - a.share || b.len - a.len || a.from - b.from);
  const top = windows.slice(0, 3).sort((a, b) => a.from - b.from);
  for (const w of top) { const e = w.from + w.len; w.label = `${binLabel(w.from)}–${e === 48 ? '24:00' : binLabel(e % 48)}${e > 48 ? ' +1 day' : ''}`; }
  return { days: days.length, windows: top, low: false };
}
