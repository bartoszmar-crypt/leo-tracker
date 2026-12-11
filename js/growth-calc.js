// Pure functions for measurements (weight, length, head). No judgements or advice: Leo's own numbers, plus WHO percentiles as plain numbers.
import { WHO } from './who-lms.js';
// Measure entry: { id, type: 'measure', start: ms, weightG?: number, lengthCm?: number, headCm?: number, note }
export const KEYS = ['weightG', 'lengthCm', 'headCm'];
export const LIMITS = { weightG: [300, 30000], lengthCm: [20, 130], headCm: [15, 60] }; // typo catcher only
const DAY = 864e5;

const grp = v => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export const fmtG = v => grp(v) + ' g';
export const fmtCm = v => String(Math.round(v * 10) / 10).replace('.', ',') + ' cm';
export const fmtKey = (k, v) => (k === 'weightG' ? fmtG(v) : fmtCm(v));

// Accepts "4250", "4 250", "54,5", "54.5". Returns a number, null for empty, NaN for garbage.
export function parseNum(s) {
  const t = String(s ?? '').trim().replace(/\s+/g, '').replace(',', '.');
  if (!t) return null;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

// Check a form: returns { values } or { error }.
export function checkMeasure(raw) {
  const values = {};
  for (const k of KEYS) {
    const v = parseNum(raw[k]);
    if (v === null) continue;
    if (Number.isNaN(v)) return { error: 'Check the number: use digits only, e.g. 4250 or 54,5.' };
    const [lo, hi] = LIMITS[k];
    if (v < lo || v > hi) return { error: `Check the number: ${k === 'weightG' ? 'weight in grams' : k === 'lengthCm' ? 'length in cm' : 'head in cm'} should be between ${grp(lo)} and ${grp(hi)}.` };
    values[k] = k === 'weightG' ? Math.round(v) : Math.round(v * 10) / 10;
  }
  if (!Object.keys(values).length) return { error: 'Fill in at least one measurement.' };
  return { values };
}

export const measures = entries => entries.filter(e => e.type === 'measure').sort((a, b) => a.start - b.start);

// Change against the previous measurement of the same kind (earlier date).
export function change(entries, e, k) {
  if (e[k] == null) return null;
  let prev = null;
  for (const m of measures(entries)) if (m.id !== e.id && m[k] != null && m.start < e.start && (!prev || m.start > prev.start)) prev = m;
  if (!prev) return null;
  const delta = k === 'weightG' ? e[k] - prev[k] : Math.round((e[k] - prev[k]) * 10) / 10;
  return { delta, days: Math.round((startOfDay(e.start) - startOfDay(prev.start)) / DAY) };
}
export function changeText(k, c) {
  if (!c) return '';
  const sign = c.delta > 0 ? '+' : c.delta < 0 ? '−' : '±';
  return `${sign}${fmtKey(k, Math.abs(c.delta))} in ${c.days} ${c.days === 1 ? 'day' : 'days'}`;
}

const startOfDay = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

// Age in calendar terms: "5 d", "4 wk 4 d" (under 13 weeks), then "3 mo 12 d".
export function ageText(birth, t) {
  if (birth == null || t < startOfDay(birth)) return '';
  const days = Math.round((startOfDay(t) - startOfDay(birth)) / DAY);
  if (days < 7) return `${days} d`;
  if (days < 91) return `${Math.floor(days / 7)} wk ${days % 7} d`;
  const b = new Date(birth), d = new Date(t);
  let mo = (d.getFullYear() - b.getFullYear()) * 12 + d.getMonth() - b.getMonth();
  if (d.getDate() < b.getDate()) mo--;
  const anchor = new Date(b.getFullYear(), b.getMonth() + mo, b.getDate()).getTime();
  return `${mo} mo ${Math.round((startOfDay(t) - anchor) / DAY)} d`;
}

// Points for one chart: x = days from birth (or from first point when no birth date), y = value.
export function series(entries, k, birth) {
  const pts = measures(entries).filter(m => m[k] != null);
  if (!pts.length) return [];
  const origin = birth != null ? startOfDay(birth) : startOfDay(pts[0].start);
  return pts.map(m => ({ x: Math.round((startOfDay(m.start) - origin) / DAY), y: m[k], id: m.id, t: m.start }));
}

// <input type=date> value <-> noon of that local day (a measurement or birth date has a date, not a time).
const pad = n => String(n).padStart(2, '0');
export const dVal = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const dayFromInput = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12).getTime() : null; };

// ---- WHO percentiles (approved 05/12/2026). Numbers and reference curves only: no judgements, no advice. ----
// Computed on display, never stored. Needs sex ('boy' | 'girl') and date of birth; age 0-730 days.
const TABLE = { weightG: 'w', lengthCm: 'l', headCm: 'h' };
const UNIT = { weightG: 1000, lengthCm: 1, headCm: 1 }; // WHO weight is in kg, ours in grams
export const PZ = { 3: -1.880794, 15: -1.036433, 50: 0, 85: 1.036433, 97: 1.880794 };

// Whole local calendar days from birth to t (DST-safe: both ends at local midnight, then rounded).
export const ageDays = (birth, t) => (birth == null ? null : Math.round((startOfDay(t) - startOfDay(birth)) / DAY));

export function lms(k, sex, days) {
  const s = sex === 'boy' ? 1 : sex === 'girl' ? 2 : 0;
  if (!s || !TABLE[k] || !Number.isInteger(days) || days < 0 || days > 730) return null;
  return WHO[TABLE[k] + s][days];
}
const yAt = ([L, M, S], z) => (L === 0 ? M * Math.exp(S * z) : M * Math.pow(1 + L * S * z, 1 / L));

// z-score from the LMS method; weight and head use WHO's restricted adjustment beyond ±3 SD.
export function zScore(y, p, restricted) {
  const [L, M, S] = p;
  let z = L === 0 ? Math.log(y / M) / S : (Math.pow(y / M, L) - 1) / (L * S);
  if (restricted && Math.abs(z) > 3) {
    const sg = z > 0 ? 1 : -1, sd3 = yAt(p, 3 * sg), sd23 = Math.abs(sd3 - yAt(p, 2 * sg));
    z = 3 * sg + (y - sd3) / sd23;
  }
  return z;
}

// Standard normal cumulative: Abramowitz & Stegun 7.1.26 erf (error < 1.5e-7).
export function phi(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

// Percentile (0-100, unrounded) of one value, or null when sex, date of birth or age 0-730 is missing.
export function percentile(k, v, sex, birth, t) {
  const p = lms(k, sex, ageDays(birth, t));
  if (!p || v == null) return null;
  return phi(zScore(v / UNIT[k], p, k !== 'lengthCm')) * 100;
}
export const pctText = p => (p == null ? '' : p < 1 ? 'below P1' : p > 99 ? 'above P99' : 'P' + Math.round(p));

// WHO reference value (in our units: grams or cm) at a given age and z.
export function curve(k, sex, days, z) {
  const p = lms(k, sex, days);
  return p ? yAt(p, z) * UNIT[k] : null;
}
