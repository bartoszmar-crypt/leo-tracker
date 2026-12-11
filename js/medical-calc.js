// Medical visits: pure functions (no DOM, no storage). Tested in tests/medical.test.js.
// Only what the parent types. The app never adds advice, norms or judgements (invariant 7).
// Visit entry (type 'visit'), one record from booking to summary; the id never changes:
// { id, type: 'visit', start: ms (time of the visit), tz: IANA zone when saved, status: 'planned'|'draft'|'done'|'cancelled',
//   title, doctor, place, said (what the doctor said, in the parent's words),
//   questions: [{ id, text, done, answer }], todos: [{ id, text, done }],
//   meas: { weightG?, lengthCm?, headCm? }, inGrowth: bool (a 'measure' entry with id `${id}-m` exists for it),
//   followOf: id of the visit this one follows up, or null, report: frozen summary for the doctor or null,
//   created: ms (first saved), note: '', docs: [doctor documents, see ai-calc.js], recs: [visit recordings, see rec-calc.js] }. `upd` (last change) is stamped by the store, like every entry.
import { dayBounds, feedStats, sleepStats, diaperStats, fmtTime } from './calc.js';
import { spitupDay } from './spitup-calc.js';
import { KEYS, LIMITS } from './growth-calc.js';
import { cleanDocs } from './ai-calc.js';
import { cleanRecs } from './rec-calc.js';

export const STATUSES = ['planned', 'draft', 'done', 'cancelled'];
const LIM = { title: 120, doctor: 120, place: 200, said: 4000, text: 300, answer: 1000, list: 60 };
const isNum = x => typeof x === 'number' && Number.isFinite(x);
const str = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');
const DAY = 864e5;

export const measureId = visitId => `${visitId}-m`;

// Clean one visit (backup restore and sync). Returns a clean visit or null when broken.
export function cleanVisit(e) {
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id || !isNum(e.start)) return null;
  if (!STATUSES.includes(e.status)) return null;
  const title = str(e.title, LIM.title).trim();
  if (!title) return null;
  const list = (xs, f) => (Array.isArray(xs) ? xs : []).slice(0, LIM.list).map(f).filter(Boolean);
  const questions = list(e.questions, q => (q && typeof q.id === 'string' && str(q.text, LIM.text).trim()
    ? { id: q.id, text: str(q.text, LIM.text), done: q.done === true, answer: str(q.answer, LIM.answer) } : null));
  const todos = list(e.todos, t => (t && typeof t.id === 'string' && str(t.text, LIM.text).trim()
    ? { id: t.id, text: str(t.text, LIM.text), done: t.done === true } : null));
  const meas = {};
  if (e.meas && typeof e.meas === 'object') {
    for (const k of KEYS) {
      const v = e.meas[k];
      if (v == null) continue;
      if (!isNum(v) || v < LIMITS[k][0] || v > LIMITS[k][1]) return null;
      meas[k] = v;
    }
  }
  return {
    id: e.id, type: 'visit', start: e.start, tz: str(e.tz, 64), status: e.status,
    title, doctor: str(e.doctor, LIM.doctor), place: str(e.place, LIM.place), said: str(e.said, LIM.said),
    questions, todos, meas, inGrowth: e.inGrowth === true && Object.keys(meas).length > 0,
    followOf: typeof e.followOf === 'string' && e.followOf ? e.followOf : null,
    report: cleanReport(e.report), created: isNum(e.created) ? e.created : e.start, note: str(e.note, 200),
    docs: cleanDocs(e.docs), recs: cleanRecs(e.recs),
  };
}

function cleanReport(r) {
  if (!r || typeof r !== 'object' || !isNum(r.from) || !isNum(r.to) || !isNum(r.made) || r.to <= r.from) return null;
  const out = { from: r.from, to: r.to, made: r.made, days: isNum(r.days) ? r.days : 0, logged: isNum(r.logged) ? r.logged : 0, missing: [], rows: {} };
  if (Array.isArray(r.missing)) out.missing = r.missing.filter(isNum).slice(0, 400);
  if (r.rows && typeof r.rows === 'object') {
    for (const [k, v] of Object.entries(r.rows)) if (/^[a-zA-Z]{1,20}$/.test(k) && (v === null || isNum(v))) out.rows[k] = v;
  }
  if (Array.isArray(r.weights)) out.weights = r.weights.filter(w => w && isNum(w.t) && isNum(w.g)).slice(0, 60).map(w => ({ t: w.t, g: w.g }));
  return out;
}

export const visits = entries => entries.filter(e => e.type === 'visit');

// Upcoming: planned and not before today (a visit later today still counts). Soonest first.
export function upcoming(entries, now) {
  const today = dayBounds(now).start;
  return visits(entries).filter(v => v.status === 'planned' && v.start >= today).sort((a, b) => a.start - b.start);
}
// Past: everything else, newest first (done, drafts, cancelled, and planned visits whose day has passed).
export function past(entries, now) {
  const up = new Set(upcoming(entries, now).map(v => v.id));
  return visits(entries).filter(v => !up.has(v.id)).sort((a, b) => b.start - a.start);
}
export const nextVisit = (entries, now) => upcoming(entries, now)[0] || null;

// Whole local calendar days from today to the visit day (0 = today). DST-safe.
export function daysUntil(t, now) {
  const a = new Date(dayBounds(now).start), b = new Date(dayBounds(t).start);
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY);
}
export function whenText(t, now) {
  const d = daysUntil(t, now);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d > 1) return `in ${d} days`;
  if (d === -1) return 'yesterday';
  return `${-d} days ago`;
}

// What the list shows next to a past visit.
export function pastLabel(v) {
  if (v.status === 'cancelled') return 'Cancelled';
  if (v.status === 'draft') return 'Summary draft';
  if (v.status === 'planned') return 'Add summary';
  return '';
}

// Questions not discussed yet can move to a later visit, only when the parent taps it.
// Target: the follow-up of this visit if planned, else the soonest planned visit after it.
export function moveTarget(entries, v) {
  const later = visits(entries).filter(x => x.id !== v.id && x.status === 'planned' && x.start > v.start).sort((a, b) => a.start - b.start);
  return later.find(x => x.followOf === v.id) || later[0] || null;
}
export function moveQuestion(from, to, qid) {
  const q = from.questions.find(x => x.id === qid);
  if (!q || q.done || !to) return null;
  return {
    from: { ...from, questions: from.questions.filter(x => x.id !== qid) },
    to: { ...to, questions: [...to.questions, { ...q, answer: '' }] },
  };
}

// Measurements typed at the visit -> the linked Growth entry (one stable id, so it never doubles).
// Growth stores a date (noon of the local day), like its own sheet.
export function growthEntry(v) {
  if (!v.inGrowth || !Object.keys(v.meas || {}).length) return null;
  const d = new Date(v.start);
  return { id: measureId(v.id), type: 'measure', start: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime(), ...v.meas, note: v.title.slice(0, 200) };
}

// Prefills when a booked visit becomes a summary: what Growth already has for that day stays visible.
export function visitMeas(entries, v) {
  const m = entries.find(e => e.id === measureId(v.id) && e.type === 'measure');
  if (!m) return v.meas || {};
  return Object.fromEntries(KEYS.filter(k => m[k] != null).map(k => [k, m[k]]));
}

// ---- Summary for the doctor ----
// Days from `from` (local midnight) up to `to` (now, or the end of the last chosen day).
// A day with no feed, sleep, diaper or spit-up logged is "no data": left out of every average, never counted as zero.
const TRACKED = ['feed', 'sleep', 'diaper', 'spitup'];
const nextDay = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };
export function periodFrom(now, days) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (days - 1)).getTime();
}
export function report(entries, from, to, now) {
  const tracked = entries.filter(e => TRACKED.includes(e.type));
  const dayList = [];
  for (let s = dayBounds(from).start; s < to; s = nextDay(s)) dayList.push({ start: s, end: Math.min(dayBounds(s).end, to) });
  const has = b => tracked.some(e => (e.start >= b.start && e.start < b.end) || (e.type === 'sleep' && e.start < b.end && (e.end ?? now) > b.start));
  const logged = dayList.filter(has), missing = dayList.filter(b => !has(b)).map(b => b.start);
  const n = logged.length;
  const sum = f => logged.reduce((s, b) => s + f(b), 0);
  const inP = e => e.start >= from && e.start < to;
  const feeds = tracked.filter(e => e.type === 'feed' && inP(e));
  const sleepParts = logged.map(b => sleepStats(tracked, b, now));
  const r = n ? {
    feeds: sum(b => feedStats(tracked, b).count) / n,
    ml: sum(b => feedStats(tracked, b).ml) / n,
    mlMin: feeds.length ? Math.min(...feeds.map(e => e.ml)) : null,
    mlMax: feeds.length ? Math.max(...feeds.map(e => e.ml)) : null,
    sleep: sleepParts.reduce((s, x) => s + x.total, 0) / n,
    sleepLongest: sleepParts.length ? Math.max(...sleepParts.map(x => x.longest)) : null,
    wee: sum(b => diaperStats(tracked, b).wee) / n,
    poo: sum(b => diaperStats(tracked, b).poo) / n,
    spit: sum(b => spitupDay(tracked, b).count) / n,
    spitS: sum(b => spitupDay(tracked, b).by.small), spitM: sum(b => spitupDay(tracked, b).by.medium), spitL: sum(b => spitupDay(tracked, b).by.large),
  } : {};
  const weights = entries.filter(e => e.type === 'measure' && e.weightG != null && e.start < to).sort((a, b) => a.start - b.start);
  // Weights in the period, plus the last one before it (so the change has a starting point).
  const before = weights.filter(e => e.start < from).slice(-1);
  const w = [...before, ...weights.filter(inP)].map(e => ({ t: e.start, g: e.weightG }));
  return { from, to, made: now, days: dayList.length, logged: n, missing, rows: r, weights: w };
}

// Group missing days into short ranges: [d1] or [d1, d2] for readable "28–29 Nov".
export function ranges(days) {
  const out = [];
  for (const d of [...days].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && daysUntil(d, last[1]) === 1) last[1] = d; else out.push([d, d]);
  }
  return out;
}

// ---- Calendar file (.ics, RFC 5545) ----
// Times are written in UTC (…Z), so any calendar shows them right in its own zone. Two alerts: 1 day and 2 hours before.
const icsEsc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const utc = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 bytes are folded (continuation lines start with a space).
// UTF-8 length counted by hand (Safari's test engine has no TextEncoder).
export const utf8Len = s => { let n = 0; for (const ch of s) { const c = ch.codePointAt(0); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; };
function fold(line) {
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (utf8Len(cur + ch) > (out.length ? 74 : 75)) { out.push(cur); cur = ''; }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}
export function ics(v, now, minutes = 60) {
  const desc = [v.doctor && `Doctor: ${v.doctor}`, ...v.questions.filter(q => !q.done).map(q => `Ask: ${q.text}`)].filter(Boolean).join('\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Leo Tracker//Medical//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${v.id}@leo-tracker.local`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(v.start)}`, `DTEND:${utc(v.start + minutes * 60000)}`,
    `SUMMARY:${icsEsc('Leo: ' + v.title)}`, ...(v.place ? [`LOCATION:${icsEsc(v.place)}`] : []), ...(desc ? [`DESCRIPTION:${icsEsc(desc)}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc('Leo: ' + v.title)}`, 'TRIGGER:-P1D', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc('Leo: ' + v.title + ' at ' + fmtTime(v.start))}`, 'TRIGGER:-PT2H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
const pad = n => String(n).padStart(2, '0');
export const icsName = v => { const d = new Date(v.start); return `leo-visit-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.ics`; };

// Time zone of this phone (kept with each visit, so a visit booked abroad can be explained later).
export const localZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
