// One combined list of everything logged on a day (History list, "Recent" on Today). Pure functions, tested in tests/list.test.js.
import { fmtTime, fmtDate, fmtDur, historyRows, cap, weeSizeOf, inDay } from './calc.js';
import { dayKey } from './care-calc.js';
import { interval, lengthOf } from './activity-calc.js';
import { fmtKey } from './growth-calc.js';

export const CORE = ['feed', 'sleep', 'diaper', 'spitup'];
const KIND = { wee: 'wee', poo: 'poo', both: 'wee + poo' };
const MEAS = [['weightG', 'Weight'], ['lengthCm', 'Length'], ['headCm', 'Head']];
const mins = ms => fmtDur(ms, true);

function row(e, r, b, now) {
  const base = { id: e.id, type: e.type, by: e.by || '', ed: e.ed || '', note: e.note || '', time: e.start, sub: '' };
  switch (e.type) {
    case 'feed': return { ...base, cat: 'feed', title: `${e.ml} ml · ${e.milk}` };
    case 'sleep': return { ...base, cat: 'sleep', time: r.time, title: r.main === 'asleep' ? 'Asleep now' : `Sleep · ${r.main}`, sub: r.sub, running: e.end == null };
    case 'diaper': return { ...base, cat: 'diaper', title: cap((weeSizeOf(e) ? `${weeSizeOf(e)} ` : '') + KIND[e.kind]) };
    case 'spitup': return { ...base, cat: 'spitup', title: `${cap(e.size)} spit-up`, sub: r.sub.split(' · ')[1] || '' };
    case 'vit': return { ...base, cat: 'care', title: `${e.name} · logged as given`, note: '' };
    case 'side': return { ...base, cat: 'care', title: `Changing side · ${e.side}` };
    case 'act': {
      const iv = interval(e), len = lengthOf(e);
      return { ...base, cat: 'care', time: Math.max(e.start, b.start), title: e.name + (len ? ` · ${mins(len)}` : ''), sub: iv ? `${iv[0] < b.start ? 'from the day before, ' : ''}to ${fmtTime(iv[1])}${iv[1] > b.end ? ' · continues' : ''}` : '' };
    }
    case 'measure': return { ...base, cat: 'growth', title: MEAS.filter(([k]) => e[k] != null).map(([k, t]) => `${t} ${fmtKey(k, e[k])}`).join(' · ') };
    case 'visit': return { ...base, cat: 'visit', title: `Visit · ${e.title}`, sub: e.status === 'cancelled' ? 'cancelled' : '', note: '' };
  }
  return null;
}
// Everything that belongs to the day b, newest first. Vitamins and changing side follow the date they were logged for.
export function dayList(entries, b, now) {
  const core = new Map(historyRows(entries, b, now).map(r => [r.id, r])), k = dayKey(b.start), out = [];
  for (const e of entries) {
    const r = core.get(e.id), iv = e.type === 'act' ? interval(e) : null;
    const here = CORE.includes(e.type) ? !!r : e.type === 'vit' || e.type === 'side' ? e.day === k : iv ? iv[0] < b.end && iv[1] > b.start : ['act', 'measure', 'visit'].includes(e.type) && inDay(e, b);
    if (here) out.push(row(e, r, b, now));
  }
  return out.sort((x, z) => z.time - x.time || (x.id < z.id ? -1 : 1));
}
// The last n things logged up to now, whatever the day (booked visits are not events yet). dayOf(t) -> day bounds.
export function recent(entries, now, dayOf, n = 3) {
  const last = entries.filter(e => e.start <= now && ['feed', 'sleep', 'diaper', 'spitup', 'vit', 'side', 'act', 'measure'].includes(e.type)).sort((a, b) => b.start - a.start || (a.id < b.id ? -1 : 1)).slice(0, n);
  return last.map(e => {
    const b = dayOf(e.start), r = CORE.includes(e.type) ? historyRows(entries, b, now).find(x => x.id === e.id) : null;
    const v = row(e, r, b, now);
    return e.type === 'sleep' && e.end != null ? { ...v, title: `Sleep · ${mins(e.end - e.start)}`, sub: `to ${fmtTime(e.end)}` } : v;
  });
}
// Up to n different amounts really logged, most recent first. Never made-up values.
export function recentAmounts(entries, now, n = 4) {
  const out = [];
  for (const f of entries.filter(e => e.type === 'feed' && e.start <= now && e.ml > 0).sort((a, b) => b.start - a.start || (a.id < b.id ? 1 : -1))) {
    if (!out.includes(f.ml)) out.push(f.ml);
    if (out.length === n) break;
  }
  return out;
}
// A typed amount: whole ml from 1 to max. null = empty, NaN = not usable.
export function parseMl(s, max = 400) {
  const t = String(s ?? '').trim();
  if (!t) return null;
  return /^\d{1,4}$/.test(t) && +t >= 1 && +t <= max ? +t : NaN;
}
export const lastMeasure = entries => {
  const m = entries.filter(e => e.type === 'measure').sort((a, b) => b.start - a.start)[0];
  if (!m) return null;
  const [k, t] = MEAS.find(([x]) => m[x] != null) || [];
  return k ? { at: m.start, text: `${t} ${fmtKey(k, m[k])}`, date: fmtDate(m.start) } : null;
};
