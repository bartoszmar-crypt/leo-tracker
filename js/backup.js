// Backup file format and checks. Pure parts (build, parse, validate) are tested in tests/backup.test.js.
// Encryption uses the browser's built-in Web Crypto: PBKDF2-SHA256 (600 000 rounds) -> AES-GCM 256.
// The passphrase is never stored.
import { KEYS, LIMITS } from './growth-calc.js';
import { cleanVisit } from './medical-calc.js';
import { DAY_RE } from './care-calc.js';
export const FORMAT = 10; // 2 = adds measurements and date of birth; 3 = adds spit-ups; 4 = adds medical visits; 5 = adds sex (WHO charts);
// 6 = visits carry doctor documents (text), and data.files holds their photos/PDFs when "Include files" was ticked;
// 7 = adds daily care entries (pickup side, vitamin items and their daily logs);
// 8 = visits carry recordings (text), data.files may hold their audio chunks;
// 9 = wee and both diapers may carry weeSize (small/medium/big);
// 10 = adds family care (shift, handover) and daily care activities (actdef, act, actrun). Older files still restore
// (they simply have none of these).
export const READS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const FILE_MIMES = ['image/jpeg', 'image/png', 'application/pdf', 'audio/mp4', 'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/wav'];
export const MAX_FILE_B64 = 15 * 1024 * 1024; // one photo or PDF (10 MB PDF ≈ 13.4 MB as text)
export const APP = 'leo-tracker';
const ITER = 600000;

// files: null (not included) or [{ id, type, b64 }].
export function buildPlain(entries, settings, now, files = null) {
  const data = { entries, settings: { intervalMin: settings.intervalMin ?? null, birthDate: settings.birthDate ?? null, sex: settings.sex ?? null } };
  if (files && files.length) data.files = files;
  return { app: APP, format: FORMAT, exportedAt: now, encrypted: false, data };
}

// Files from a backup: only well-formed ones; broken ones are counted, not silently dropped.
export function validateFiles(list) {
  const files = [], seen = new Set();
  let rejected = 0;
  for (const f of Array.isArray(list) ? list : []) {
    const good = f && typeof f.id === 'string' && f.id && !seen.has(f.id) && FILE_MIMES.includes(f.type)
      && typeof f.b64 === 'string' && f.b64.length <= MAX_FILE_B64 && /^[A-Za-z0-9+/]*={0,2}$/.test(f.b64.slice(-64));
    if (!good) { rejected++; continue; }
    seen.add(f.id); files.push({ id: f.id, type: f.type, b64: f.b64 });
  }
  return { files, rejected };
}

const isNum = x => typeof x === 'number' && Number.isFinite(x);
const KINDS = ['wee', 'poo', 'both'], WEE = ['small', 'medium', 'big'], MILKS = ['expressed', 'formula'], SIZES = ['small', 'medium', 'large'];

// Returns a clean entry or null if the row is broken.
export function cleanEntry(e) {
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id || !isNum(e.start)) return null;
  const note = typeof e.note === 'string' ? e.note.slice(0, 200) : '';
  if (e.type === 'feed') return isNum(e.ml) && e.ml > 0 && e.ml <= 1000 && MILKS.includes(e.milk) ? { id: e.id, type: 'feed', start: e.start, ml: e.ml, milk: e.milk, note } : null;
  if (e.type === 'diaper') {
    if (!KINDS.includes(e.kind)) return null;
    const d = { id: e.id, type: 'diaper', start: e.start, kind: e.kind, note };
    if (e.kind !== 'poo' && WEE.includes(e.weeSize)) d.weeSize = e.weeSize; // missing = not given
    return d;
  }
  if (e.type === 'spitup') return SIZES.includes(e.size) ? { id: e.id, type: 'spitup', start: e.start, size: e.size, note } : null;
  if (e.type === 'sleep') {
    const end = e.end == null ? null : e.end;
    if (end !== null && (!isNum(end) || end <= e.start)) return null;
    return { id: e.id, type: 'sleep', start: e.start, end, note };
  }
  if (e.type === 'visit') return cleanVisit(e);
  const day = k => (typeof k === 'string' && DAY_RE.test(k) ? k : null);
  const txt = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
  if (e.type === 'side') return day(e.day) && (e.side === 'left' || e.side === 'right') ? { id: e.id, type: 'side', start: e.start, day: e.day, side: e.side, note: '' } : null;
  if (e.type === 'vitcfg') {
    const name = txt(e.name, 60).trim(), until = e.until == null ? null : day(e.until);
    if (!name || !day(e.from) || (e.until != null && (!until || until < e.from))) return null;
    return { id: e.id, type: 'vitcfg', start: e.start, name, note: txt(e.note, 200), from: e.from, until, active: e.active !== false };
  }
  if (e.type === 'vit') {
    return day(e.day) && typeof e.item === 'string' && e.item && txt(e.name, 60).trim()
      ? { id: e.id, type: 'vit', start: e.start, item: e.item, day: e.day, name: txt(e.name, 60), note: txt(e.note, 200) } : null;
  }
  if (FAMILY.includes(e.type)) return cleanFamily(e);
  if (e.type === 'measure') {
    const m = { id: e.id, type: 'measure', start: e.start };
    for (const k of KEYS) {
      if (e[k] == null) continue;
      if (!isNum(e[k]) || e[k] < LIMITS[k][0] || e[k] > LIMITS[k][1]) return null;
      m[k] = e[k];
    }
    return Object.keys(m).length > 3 ? { ...m, note } : null;
  }
  return null;
}

// ---- 1.16 family care and daily care activities ----
const FAMILY = ['shift', 'handover', 'actdef', 'act', 'actrun'];
const CGS = ['A', 'B', 'N', 'S'];
const DAYK = /^\d{4}-\d{2}-\d{2}$/, HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const t = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
const cgOr = x => (CGS.includes(x) ? x : null);
const wdays = a => (Array.isArray(a) ? [...new Set(a.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : []);
function cleanFamily(e) {
  const base = { id: e.id, type: e.type, start: e.start };
  if (e.type === 'shift') {
    if (!cgOr(e.cg) || !DAYK.test(e.from || '') || !HHMM.test(e.at || '') || !(Number.isInteger(e.dur) && e.dur > 0 && e.dur <= 1440)) return null;
    const until = e.until == null ? null : DAYK.test(e.until) ? e.until : undefined;
    if (until === undefined) return null;
    const skip = Array.isArray(e.skip) ? [...new Set(e.skip.filter(k => typeof k === 'string' && DAYK.test(k)))].sort() : [];
    return { ...base, cg: e.cg, from: e.from, at: e.at, dur: e.dur, days: wdays(e.days), until, skip, series: typeof e.series === 'string' ? e.series : null, note: t(e.note, 200) };
  }
  if (e.type === 'handover') {
    if (!cgOr(e.to)) return null;
    const fix = Array.isArray(e.fix) ? e.fix.filter(f => f && isNum(f.at) && isNum(f.start) && cgOr(f.to)).slice(-10).map(f => ({ at: f.at, by: f.by === 'A' || f.by === 'B' ? f.by : '', to: f.to, start: f.start })) : [];
    return { ...base, to: e.to, from: cgOr(e.from), note: t(e.note, 200), fix, ...(e.by === 'A' || e.by === 'B' ? { by: e.by } : {}) };
  }
  if (e.type === 'actdef') {
    const kind = ['bath', 'walk', 'tummy', 'custom'].includes(e.kind) ? e.kind : null, name = t(e.name, 40).trim();
    if (!kind || !name || (kind !== 'custom' && e.id !== 'def-' + kind)) return null;
    const vers = (Array.isArray(e.vers) ? e.vers : []).filter(v => v && DAYK.test(v.from || '') && ['need', 'daily', 'days', 'every'].includes(v.rec))
      .map(v => ({ from: v.from, rec: v.rec, days: v.rec === 'days' ? wdays(v.days) : [], every: v.rec === 'every' && Number.isInteger(v.every) && v.every >= 1 ? v.every : null, goal: Number.isInteger(v.goal) && v.goal > 0 ? v.goal : null }))
      .filter(v => (v.rec !== 'days' || v.days.length) && (v.rec !== 'every' || v.every)).sort((a, b) => (a.from < b.from ? -1 : 1));
    return { ...base, kind, name, mode: e.mode === 'time' ? 'time' : 'done', vers, until: typeof e.until === 'string' && DAYK.test(e.until) ? e.until : null };
  }
  if (e.type === 'act') {
    if (typeof e.act !== 'string' || !e.act || !['interval', 'duration', 'done'].includes(e.prec)) return null;
    const a = { ...base, act: e.act, name: t(e.name, 40) || 'Activity', prec: e.prec, end: null, dur: null, cg: cgOr(e.cg), note: t(e.note, 200) };
    if (e.prec === 'interval') { if (!isNum(e.end) || e.end <= e.start) return null; a.end = e.end; a.dur = Math.round((e.end - e.start) / 1000); }
    if (e.prec === 'duration') { if (!isNum(e.dur) || e.dur <= 0 || e.dur > 43200) return null; a.dur = e.dur; }
    return a;
  }
  // actrun: a running timer (kept in a backup so it can carry on after a restore)
  return typeof e.act === 'string' && e.act && e.id === 'run-' + e.act ? { ...base, act: e.act, cg: cgOr(e.cg) } : null;
}

// Text of a file -> outer object. Throws Error with a message meant for the parent.
export function parseOuter(text) {
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('This file is damaged or is not a Leo Tracker backup.'); }
  if (!o || o.app !== APP) throw new Error('This file is not a Leo Tracker backup.');
  if (!READS.includes(o.format)) throw new Error(`This backup uses format ${o.format}, which this version cannot read.`);
  return o;
}

// Plain data -> { entries, settings, rejected, counts }. Broken rows are reported, never silently dropped.
export function validateData(data) {
  if (!data || !Array.isArray(data.entries)) throw new Error('This backup has no entries list. It may be damaged.');
  const entries = [], seen = new Set();
  let rejected = 0;
  for (const raw of data.entries) {
    const e = cleanEntry(raw);
    if (!e || seen.has(e.id)) { rejected++; continue; }
    seen.add(e.id); entries.push(e);
  }
  const running = entries.filter(e => e.type === 'sleep' && e.end == null);
  if (running.length > 1) { // keep only the newest running sleep
    running.sort((a, b) => b.start - a.start).slice(1).forEach(e => { entries.splice(entries.indexOf(e), 1); rejected++; });
  }
  const fv = validateFiles(data.files);
  rejected += fv.rejected;
  const iv = data.settings && data.settings.intervalMin, bd = data.settings && data.settings.birthDate, sx = data.settings && data.settings.sex;
  return { entries, settings: { intervalMin: isNum(iv) && iv > 0 ? iv : null, birthDate: isNum(bd) ? bd : null, sex: sx === 'boy' || sx === 'girl' ? sx : null }, files: fv.files, rejected, counts: { ...countTypes(entries), files: fv.files.length } };
}

export function countTypes(entries) {
  const c = { feed: 0, sleep: 0, diaper: 0, spitup: 0, measure: 0, visit: 0, side: 0, vitcfg: 0, vit: 0, shift: 0, handover: 0, actdef: 0, act: 0, actrun: 0, total: entries.length };
  for (const e of entries) c[e.type]++;
  return c;
}

export function fileName(now, encrypted) {
  const d = new Date(now), p = n => String(n).padStart(2, '0');
  return `leo-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}${encrypted ? '-encrypted' : ''}.json`;
}

// ---- Base64 in chunks (a spread of a few MB would overflow the call stack) ----
export function b64(buf) {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
export const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// ---- Encryption (browser only) ----

async function keyFrom(pass, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encrypt(plain, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(pass, salt, ITER);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(plain.data)));
  return { app: APP, format: FORMAT, exportedAt: plain.exportedAt, encrypted: true,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITER, salt: b64(salt) }, cipher: { name: 'AES-GCM', iv: b64(iv) }, data: b64(ct) };
}

export async function decrypt(outer, pass) {
  try {
    const key = await keyFrom(pass, unb64(outer.kdf.salt), outer.kdf.iterations);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(outer.cipher.iv) }, key, unb64(outer.data));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    throw new Error('Wrong passphrase, or the file is damaged.');
  }
}

// Full read: text (+ passphrase if needed) -> validated data.
export async function readBackup(text, pass) {
  const o = parseOuter(text);
  const data = o.encrypted ? await decrypt(o, pass) : o.data;
  return { ...validateData(data), exportedAt: o.exportedAt, encrypted: !!o.encrypted };
}
