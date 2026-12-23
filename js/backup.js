// Backup file format and checks. Pure parts (build, parse, validate) are tested in tests/backup.test.js.
// Encryption uses the browser's built-in Web Crypto: PBKDF2-SHA256 (600 000 rounds) -> AES-GCM 256.
// The passphrase is never stored.
import { D, validZone } from './zone.js';
import { KEYS, LIMITS } from './growth-calc.js';
import { cleanVisit } from './medical-calc.js';
import { DAY_RE } from './care-calc.js';
export const FORMAT = 11; // 2 = adds measurements and date of birth; 3 = adds spit-ups; 4 = adds medical visits; 5 = adds sex (WHO charts);
// 6 = visits carry doctor documents (text), and data.files holds their photos/PDFs when "Include files" was ticked;
// 7 = adds daily care entries (pickup side, vitamin items and their daily logs);
// 8 = visits carry recordings (text), data.files may hold their audio chunks;
// 9 = wee and both diapers may carry weeSize (small/medium/big);
// 10 = adds family care (shift, handover; retired in 1.17 but still read and kept, never shown) and daily care activities (actdef, act, actrun). Older files still restore
// (they simply have none of these);
// 11 = a list of contents with checksums (manifest), deletions, records this version cannot read, the family time zone;
// the header is authenticated together with the encrypted part, so it cannot be changed unnoticed.
export const READS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
export const MAX_TEXT = 400 * 1024 * 1024, MAX_ENTRIES = 200000, MAX_FILES = 5000, ITER_MIN = 100000, ITER_MAX = 2000000;
const FILE_MIMES = ['image/jpeg', 'image/png', 'application/pdf', 'audio/mp4', 'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/wav'];
export const MAX_FILE_B64 = 15 * 1024 * 1024; // one photo or PDF (10 MB PDF ≈ 13.4 MB as text)
export const APP = 'leo-tracker';
const ITER = 600000;

const SEXES = ['boy', 'girl'];
// files: null (not included) or [{ id, type, b64 }]. more = { tombs: {id: upd}, unread: [records], omitted: [file ids left out] }.
export function buildPlain(entries, settings, now, files = null, more = null) {
  const data = { entries, settings: { intervalMin: settings.intervalMin ?? null, birthDate: settings.birthDate ?? null, sex: settings.sex ?? null, ...(settings.zone ? { zone: settings.zone } : {}) } };
  if (files && files.length) data.files = files;
  if (more) {
    data.tombs = Object.entries(more.tombs || {}).map(([id, upd]) => ({ id, upd }));
    data.unread = more.unread || [];
    data.omitted = more.omitted || [];
  }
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

// Every field name this version uses. Anything else came from a newer version: it is kept as it is and never shown.
const KNOWN = new Set(['id', 'type', 'start', 'end', 'note', 'upd', 'by', 'ed', 'tz', 'off', 'rv', 'del', 'ml', 'milk', 'kind', 'weeSize', 'size',
  'day', 'side', 'name', 'from', 'until', 'active', 'item', ...KEYS, 'status', 'title', 'doctor', 'place', 'said', 'questions', 'todos', 'meas', 'inGrowth',
  'followOf', 'report', 'created', 'docs', 'recs', 'cg', 'at', 'dur', 'days', 'skip', 'series', 'to', 'fix', 'mode', 'vers', 'act', 'prec', '__proto__', 'constructor', 'prototype']);
const EXTRA_MAX = 4000;

// Returns a clean entry or null if the row is broken or of a type this version does not know.
export function cleanEntry(e) {
  const c = cleanKnown(e);
  if (!c) return null;
  if (typeof e.tz === 'string' && e.tz.length <= 64) c.tz = e.tz;
  if (Number.isInteger(e.off) && Math.abs(e.off) <= 900) c.off = e.off;
  if (e.ed === 'A' || e.ed === 'B') c.ed = e.ed;
  if (e.rv === true) c.rv = true;
  const extra = Object.keys(e).filter(k => !KNOWN.has(k));
  if (extra.length) {
    const x = Object.fromEntries(extra.map(k => [k, e[k]]));
    if (JSON.stringify(x).length > EXTRA_MAX) return null;
    Object.assign(c, x);
  }
  return c;
}
function cleanKnown(e) {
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
  if (text.length > MAX_TEXT) throw new Error('This file is too big to be a Leo backup.');
  let o;
  try { o = JSON.parse(text); } catch { throw new Error('This file is damaged or is not a Leo Tracker backup.'); }
  if (!o || o.app !== APP) throw new Error('This file is not a Leo Tracker backup.');
  if (Number.isInteger(o.format) && o.format > FORMAT) throw new Error(`This backup was made by a newer Leo (format ${o.format}). Update Leo on this device first.`);
  if (!READS.includes(o.format)) throw new Error(`This backup uses format ${o.format}, which this version cannot read.`);
  if (o.encrypted) {
    const k = o.kdf || {}, c = o.cipher || {}, b = (x, n) => typeof x === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(x) && Math.floor(x.replace(/=/g, '').length * 3 / 4) === n;
    if (k.name !== 'PBKDF2' || k.hash !== 'SHA-256' || !Number.isInteger(k.iterations) || k.iterations < ITER_MIN || k.iterations > ITER_MAX || !b(k.salt, 16)
      || c.name !== 'AES-GCM' || !b(c.iv, 12) || typeof o.data !== 'string') throw new Error('The start of this backup file is damaged. Nothing was changed.');
  }
  return o;
}

// Plain data -> { entries, settings, files, tombs, unread, omitted, rejected, problems, counts }.
// Nothing is dropped quietly: broken rows are listed in `problems`, rows of a newer type are kept in `unread`.
export function validateData(data) {
  if (!data || !Array.isArray(data.entries)) throw new Error('This backup has no entries list. It may be damaged.');
  if (data.entries.length > MAX_ENTRIES || (Array.isArray(data.files) && data.files.length > MAX_FILES)) throw new Error('This backup holds more than Leo can restore safely.');
  const entries = [], seen = new Set(), problems = [], unread = Array.isArray(data.unread) ? data.unread.slice(0, 1000) : [];
  for (const [i, raw] of data.entries.entries()) {
    const e = cleanEntry(raw);
    if (!e || seen.has(e.id)) {
      const known = raw && typeof raw === 'object' && typeof raw.type === 'string', newer = !e && known && typeof raw.id === 'string' && !TYPES.includes(raw.type);
      if (newer) unread.push(raw);
      problems.push({ row: i + 1, type: known ? raw.type.slice(0, 30) : '', why: e ? 'twice in the file' : newer ? 'made by a newer version' : 'damaged' });
      continue;
    }
    // Which change this is and whose: needed to compare with what is on the phone.
    if (isNum(raw.upd)) e.upd = raw.upd;
    if (raw.by === 'A' || raw.by === 'B') e.by = raw.by;
    seen.add(e.id); entries.push(e);
  }
  const fv = validateFiles(data.files);
  const s = data.settings || {};
  const tombs = Object.fromEntries((Array.isArray(data.tombs) ? data.tombs : []).filter(x => x && typeof x.id === 'string' && isNum(x.upd)).map(x => [x.id, x.upd]));
  return {
    entries, files: fv.files, tombs, unread, omitted: (Array.isArray(data.omitted) ? data.omitted : []).filter(x => typeof x === 'string'),
    settings: { intervalMin: isNum(s.intervalMin) && s.intervalMin > 0 ? s.intervalMin : null, birthDate: isNum(s.birthDate) ? s.birthDate : null, sex: SEXES.includes(s.sex) ? s.sex : null, ...(validZone(s.zone) ? { zone: s.zone } : {}) },
    problems, rejected: problems.length + fv.rejected, counts: { ...countTypes(entries), files: fv.files.length },
  };
}

const TYPES = ['feed', 'sleep', 'diaper', 'spitup', 'measure', 'visit', 'side', 'vitcfg', 'vit', 'shift', 'handover', 'actdef', 'act', 'actrun'];
export function countTypes(entries) {
  const c = { feed: 0, sleep: 0, diaper: 0, spitup: 0, measure: 0, visit: 0, side: 0, vitcfg: 0, vit: 0, shift: 0, handover: 0, actdef: 0, act: 0, actrun: 0, total: entries.length };
  for (const e of entries) c[e.type]++;
  return c;
}

export function fileName(now, encrypted) {
  const d = D(now), p = n => String(n).padStart(2, '0');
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

// The readable part of an encrypted file. It is authenticated with the data (from format 11).
const header = o => new TextEncoder().encode(JSON.stringify(['leo-backup', o.format, o.exportedAt, o.kdf.name, o.kdf.hash, o.kdf.iterations, o.kdf.salt, o.cipher.name, o.cipher.iv]));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async x => hex(await crypto.subtle.digest('SHA-256', typeof x === 'string' ? new TextEncoder().encode(x) : x));

// What is in the file and its checksums, so a damaged or shortened file is noticed before anything is changed.
export async function addManifest(plain) {
  const d = plain.data, files = [];
  for (const f of d.files || []) files.push({ id: f.id, sha: await sha256(f.b64) });
  d.manifest = { entries: d.entries.length, sha: await sha256(JSON.stringify([d.entries, d.settings, d.tombs || [], d.unread || [], d.omitted || []])), files };
  return plain;
}
async function checkManifest(d) {
  const bad = () => { throw new Error('The contents do not match the list inside this backup. The file is damaged. Nothing was changed.'); };
  const m = d && d.manifest;
  if (!m || !Array.isArray(m.files) || !Array.isArray(d.entries) || m.entries !== d.entries.length || m.files.length !== (d.files || []).length) bad();
  if (m.sha !== await sha256(JSON.stringify([d.entries, d.settings, d.tombs || [], d.unread || [], d.omitted || []]))) bad();
  for (const [i, f] of (d.files || []).entries()) if (!f || m.files[i].id !== f.id || typeof f.b64 !== 'string' || m.files[i].sha !== await sha256(f.b64)) bad();
}

export async function encrypt(plain, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const o = { app: APP, format: FORMAT, exportedAt: plain.exportedAt, encrypted: true,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITER, salt: b64(salt) }, cipher: { name: 'AES-GCM', iv: b64(iv) } };
  const key = await keyFrom(pass, salt, ITER);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header(o) }, key, new TextEncoder().encode(JSON.stringify(plain.data)));
  return { ...o, data: b64(ct) };
}

export async function decrypt(outer, pass) {
  try {
    const key = await keyFrom(pass, unb64(outer.kdf.salt), outer.kdf.iterations);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(outer.cipher.iv), ...(outer.format >= 11 ? { additionalData: header(outer) } : {}) }, key, unb64(outer.data));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    throw new Error('Wrong passphrase, or the file is damaged. Nothing was changed.');
  }
}

// Full read: text (+ passphrase if needed) -> checked data.
export async function readBackup(text, pass) {
  const o = parseOuter(text);
  const data = o.encrypted ? await decrypt(o, pass) : o.data;
  if (o.format >= 11) await checkManifest(data);
  return { ...validateData(data), format: o.format, exportedAt: o.exportedAt, encrypted: !!o.encrypted };
}
