// The shared "When" picker used by every entry sheet (Feed, Sleep, Diaper, Spit-up, Edit),
// plus the pure time checks behind it (tested in tests/when.test.js).
// Times are local: built with new Date(y, m, d, h, min), so the phone's time zone and DST apply.
import { MIN, fmtTime, fmtDate, fmtDur, weekday, dayBounds } from './calc.js';

export const OFFSETS = [0, 5, 15, 30, 60];
export const offLabel = o => (o === 0 ? 'Now' : o === 60 ? '−1 hour' : `−${o} min`);

const pad = n => String(n).padStart(2, '0');
export const dVal = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// Date and time inputs -> ms (local time), or null if either is missing.
export function parseLocal(date, time) {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ''), tm = /^(\d{2}):(\d{2})/.exec(time || '');
  if (!dm || !tm) return null;
  return new Date(+dm[1], +dm[2] - 1, +dm[3], +tm[1], +tm[2]).getTime();
}

// "Today" / "Yesterday" / weekday name, by local calendar day.
export function dayWord(t, now) {
  const a = dayBounds(t).start, today = dayBounds(now).start;
  if (a === today) return 'Today';
  if (a === dayBounds(today - 1).start) return 'Yesterday';
  return weekday(t);
}

// Problem with one time, or '' if fine.
export function timeProblem(t, now, what = 'The time') {
  if (t == null || Number.isNaN(t)) return 'Please pick a date and a time.';
  if (t > now) return `${what} is in the future.`;
  return '';
}

// Problem with a sleep from start to end (null = still asleep), or '' if fine.
// selfId: the sleep being changed, so it is not compared with itself.
export function sleepProblem(entries, start, end, now, selfId = null) {
  const p = timeProblem(start, now, 'Fell asleep');
  if (p) return p;
  if (end !== null) {
    if (end === undefined || Number.isNaN(end)) return 'Please pick a date and a time for waking up.';
    if (end > now) return 'Woke up is in the future.';
    if (end <= start) return 'Woke up must be after fell asleep.';
  }
  const until = end ?? now;
  const o = entries.find(x => x.type === 'sleep' && x.id !== selfId && start < (x.end ?? now) && until > x.start);
  if (o) {
    const when = `${weekday(o.start).slice(0, 3)} ${fmtTime(o.start)}–${o.end == null ? 'now' : fmtTime(o.end)}`;
    return `This overlaps another sleep (${when}). Change the times, or edit that sleep in History.`;
  }
  return '';
}

// How a sleep is shared between calendar days: [{ day: dayStart, ms }], in order.
export function splitByDay(start, end) {
  const parts = [];
  for (let a = start; a < end;) {
    const b = Math.min(dayBounds(a).end, end);
    parts.push({ day: dayBounds(a).start, ms: b - a });
    a = b;
  }
  return parts;
}

// The picker. box: an empty element. initial: ms, or 'still' (only with still: true).
// The quick chips count back from `now` (the time the sheet opened). Custom opens the phone's own
// date and time wheels, filled with the time already chosen. Returns { get } where get() gives
// ms, null ("Still asleep") or NaN (Custom not filled in).
export function picker(box, { label, now, initial = now, still = false, onChange = () => {} }) {
  let sel = initial === 'still' ? 'still' : initial === now ? '0' : 'c';
  box.innerHTML = `<div class="lab">${label}</div>
    <div class="tgrid">${still ? '<button class="chip wide" data-o="still">Still asleep</button>' : ''}${OFFSETS.map(o =>
      `<button class="chip" data-o="${o}">${offLabel(o)}<small>${fmtTime(now - o * MIN)}</small></button>`).join('')}<button class="chip" data-o="c">Custom<small>date · time</small></button></div>
    <div class="dt dt-gap" hidden><input type="date" max="${dVal(now)}" aria-label="${label}: date"><input type="time" aria-label="${label}: time"></div>
    <div class="when"></div>`;
  const [dI, tI] = box.querySelectorAll('input'), dt = box.querySelector('.dt'), line = box.querySelector('.when');
  const get = () => (sel === 'still' ? null : sel === 'c' ? (parseLocal(dI.value, tI.value) ?? NaN) : now - Number(sel) * MIN);
  const fill = ms => { dI.value = dVal(ms); tI.value = fmtTime(ms); };
  const show = () => {
    box.querySelectorAll('[data-o]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.o === sel)));
    dt.hidden = sel !== 'c';
    const t = get();
    line.innerHTML = t === null ? 'No wake-up time yet. The sleep keeps running.'
      : Number.isNaN(t) ? 'Pick a date and a time.'
      : `${dayWord(t, now)} · ${fmtDate(t)} · <b>${fmtTime(t)}</b>`;
    onChange();
  };
  if (sel === 'c') fill(initial);
  box.querySelectorAll('[data-o]').forEach(b => b.addEventListener('click', () => {
    const before = get();
    sel = b.dataset.o;
    if (sel === 'c') fill(before == null || Number.isNaN(before) ? now : before);
    show();
  }));
  [dI, tI].forEach(i => i.addEventListener('input', show));
  show();
  // isNow(): the parent left it on Now, so a quick log can take the time at the moment of saving.
  return { get, isNow: () => sel === '0' };
}

// Duration panel for the Sleep sheet ('' when the times are not usable yet).
export function sleepSummary(start, end, now) {
  if (start == null || Number.isNaN(start) || Number.isNaN(end)) return '';
  const until = end ?? now;
  if (until <= start) return '';
  const parts = splitByDay(start, until);
  const day3 = ms => weekday(ms).slice(0, 3);
  const split = parts.length > 1 ? `<br>Crosses midnight: ${parts.map(p => `${fmtDur(p.ms)} on ${weekday(p.day)}`).join(', ')}.` : '';
  return `<div class="big">${fmtDur(until - start)}${end == null ? ' <small>so far</small>' : ''}</div>
    <div class="sub"><b>${day3(start)} ${fmtTime(start)}</b> → <b>${end == null ? 'still asleep' : `${day3(end)} ${fmtTime(end)}`}</b>${split}</div>`;
}
