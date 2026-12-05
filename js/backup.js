// Backup file format and checks. Pure parts (build, parse, validate) are tested in tests/backup.test.js.
// Encryption uses the browser's built-in Web Crypto: PBKDF2-SHA256 (600 000 rounds) -> AES-GCM 256.
// The passphrase is never stored.
import { KEYS, LIMITS } from './growth-calc.js';
import { cleanVisit } from './medical-calc.js';
export const FORMAT = 5; // 2 = adds measurements and date of birth; 3 = adds spit-ups; 4 = adds medical visits; 5 = adds sex (WHO charts). Older files still restore.
export const READS = [1, 2, 3, 4, 5];
export const APP = 'leo-tracker';
const ITER = 600000;

export function buildPlain(entries, settings, now) {
  return { app: APP, format: FORMAT, exportedAt: now, encrypted: false, data: { entries, settings: { intervalMin: settings.intervalMin ?? null, birthDate: settings.birthDate ?? null, sex: settings.sex ?? null } } };
}

const isNum = x => typeof x === 'number' && Number.isFinite(x);
const KINDS = ['wee', 'poo', 'both'], MILKS = ['expressed', 'formula'], SIZES = ['small', 'medium', 'large'];

// Returns a clean entry or null if the row is broken.
export function cleanEntry(e) {
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id || !isNum(e.start)) return null;
  const note = typeof e.note === 'string' ? e.note.slice(0, 200) : '';
  if (e.type === 'feed') return isNum(e.ml) && e.ml > 0 && e.ml <= 1000 && MILKS.includes(e.milk) ? { id: e.id, type: 'feed', start: e.start, ml: e.ml, milk: e.milk, note } : null;
  if (e.type === 'diaper') return KINDS.includes(e.kind) ? { id: e.id, type: 'diaper', start: e.start, kind: e.kind, note } : null;
  if (e.type === 'spitup') return SIZES.includes(e.size) ? { id: e.id, type: 'spitup', start: e.start, size: e.size, note } : null;
  if (e.type === 'sleep') {
    const end = e.end == null ? null : e.end;
    if (end !== null && (!isNum(end) || end <= e.start)) return null;
    return { id: e.id, type: 'sleep', start: e.start, end, note };
  }
  if (e.type === 'visit') return cleanVisit(e);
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
  const iv = data.settings && data.settings.intervalMin, bd = data.settings && data.settings.birthDate, sx = data.settings && data.settings.sex;
  return { entries, settings: { intervalMin: isNum(iv) && iv > 0 ? iv : null, birthDate: isNum(bd) ? bd : null, sex: sx === 'boy' || sx === 'girl' ? sx : null }, rejected, counts: countTypes(entries) };
}

export function countTypes(entries) {
  const c = { feed: 0, sleep: 0, diaper: 0, spitup: 0, measure: 0, visit: 0, total: entries.length };
  for (const e of entries) c[e.type]++;
  return c;
}

export function fileName(now, encrypted) {
  const d = new Date(now), p = n => String(n).padStart(2, '0');
  return `leo-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}${encrypted ? '-encrypted' : ''}.json`;
}

// ---- Encryption (browser only) ----
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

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
