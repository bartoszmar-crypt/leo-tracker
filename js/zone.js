// One family time zone for "which day is it" (v1.18). Pure: no DOM, no storage. Tested in tests/zone.test.js.
// Entries store exact moments (ms). A calendar day, a clock time and a date typed in a sheet depend on a zone:
//   - zone set (Settings, shared by both phones): that zone, also when a phone travels;
//   - zone not set: the phone's own zone, exactly as before 1.18.
// D(...) is a stand-in for `new Date(...)` with the same getters, reading the family zone.
const MIN = 60000, SLOT = 15 * MIN; // every real offset change falls on a quarter of an hour
let zone = null, fmt = null, cache = new Map();

export const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
export function validZone(z) {
  if (typeof z !== 'string' || !z || z.length > 64) return false;
  try { new Intl.DateTimeFormat('en-GB', { timeZone: z }); return true; } catch { return false; }
}
export function setZone(z) {
  z = validZone(z) ? z : null;
  if (z === zone) return;
  zone = z; cache = new Map();
  fmt = z ? new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }) : null;
}
export const familyZone = () => zone;

// Minutes ahead of UTC at a moment.
export function offsetAt(ms) {
  if (!zone) return -new Date(ms).getTimezoneOffset();
  const k = Math.floor(ms / SLOT);
  let o = cache.get(k);
  if (o === undefined) {
    const p = {};
    for (const x of fmt.formatToParts(k * SLOT)) p[x.type] = Number(x.value);
    o = Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - k * SLOT) / MIN);
    if (cache.size > 20000) cache.clear();
    cache.set(k, o);
  }
  return o;
}
// All moments that show this clock time: none (skipped hour), one, or two (repeated hour), earliest first.
export function momentsOf(y, mo, d, h = 0, mi = 0, s = 0, ms = 0) {
  const g = Date.UTC(y, mo, d, h, mi, s, ms);
  const offs = [...new Set([offsetAt(g - 864e5), offsetAt(g + 864e5)])];
  return offs.map(o => g - o * MIN).filter((t, i) => offsetAt(t) === offs[i]).sort((a, b) => a - b);
}
function build(y, mo, d = 1, h = 0, mi = 0, s = 0, ms = 0) {
  if (!zone) return new Date(y, mo, d, h, mi, s, ms).getTime();
  const m = momentsOf(y, mo, d, h, mi, s, ms);
  if (m.length) return m[0];
  const g = Date.UTC(y, mo, d, h, mi, s, ms);
  return g - offsetAt(g - 864e5) * MIN; // skipped hour: moved forward, like Date does
}
class ZDate {
  constructor(t) { this.t = t; this.u = new Date(t + offsetAt(t) * MIN); }
  getTime() { return this.t; }
  valueOf() { return this.t; }
  getFullYear() { return this.u.getUTCFullYear(); }
  getMonth() { return this.u.getUTCMonth(); }
  getDate() { return this.u.getUTCDate(); }
  getDay() { return this.u.getUTCDay(); }
  getHours() { return this.u.getUTCHours(); }
  getMinutes() { return this.u.getUTCMinutes(); }
  getSeconds() { return this.u.getUTCSeconds(); }
  getMilliseconds() { return this.u.getUTCMilliseconds(); }
  getTimezoneOffset() { return -offsetAt(this.t); }
  toLocaleDateString(loc, o = {}) { return new Date(this.t).toLocaleDateString(loc, { ...o, timeZone: zone }); }
}
export function D(...a) {
  if (a.length > 1) { const t = build(...a); return zone ? new ZDate(t) : new Date(t); }
  return zone && Number.isFinite(+a[0]) ? new ZDate(+a[0]) : new Date(a[0]);
}
// Short zone text for the parent: "Rome (UTC+1)".
export function zoneText(z, ms) {
  if (!validZone(z)) return '';
  const was = zone; setZone(z); const o = offsetAt(ms); setZone(was);
  const a = Math.abs(o);
  return `${z.split('/').pop().replace(/_/g, ' ')} (UTC${o < 0 ? '−' : '+'}${Math.floor(a / 60)}${a % 60 ? ':' + String(a % 60).padStart(2, '0') : ''})`;
}
// Saved with every new or changed entry: where the phone was. Kept for context, not used for totals.
export const stampZone = ms => { const z = deviceZone(); return { tz: z, off: -new Date(ms).getTimezoneOffset() }; };
