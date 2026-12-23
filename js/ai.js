// AI help (browser part): this phone's AI setting and the calls to OpenAI.
// The setting lives in localStorage on this phone only: never in backups, never synced (each parent uses their own key).
// The only network call is call() below, to AI_URL from config.js, and only after a tap (tests/privacy.test.js).
import { AI_URL, AI_MODEL } from './config.js';
import { docRequest, parseDocReply, outputText, aiError, monthKey, maskKey } from './ai-calc.js';
import { recRequest, recResult, transcriptText, transcribeFields } from './rec-calc.js';

const KEY = 'leo-ai';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch { return {}; } };
const write = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } };

// { on: bool, key: 'sk-…', consent: ms, checked: { at, ok } , uses: { 'YYYY-MM': documents, 'YYYY-MM-min': recorded minutes sent } }
export const aiSettings = () => ({ on: false, key: '', consent: null, checked: null, uses: {}, ...read() });
// 1.18: AI help and new recordings are suspended (no address in config.js = no way to send anything). Old summaries stay readable.
export const aiSuspended = !AI_URL;
export const savedKey = () => !!aiSettings().key;
export const aiReady = () => { const s = aiSettings(); return !!(AI_URL && s.on && s.key); };
export function setAi(patch) { if (!write({ ...aiSettings(), ...patch })) throw new Error('Could not save on this browser.'); }
export const usesThisMonth = now => aiSettings().uses[monthKey(now)] || 0;
export const minutesThisMonth = now => aiSettings().uses[`${monthKey(now)}-min`] || 0;
const countUse = (n = 1, suffix = '') => {
  const s = aiSettings(), m = monthKey(Date.now()), k = m + suffix;
  s.uses = Object.fromEntries(Object.entries({ ...s.uses, [k]: (s.uses[k] || 0) + n }).filter(([x]) => x.startsWith(m)));
  write(s);
};

// body: null (GET), an object (sent as JSON) or FormData (audio upload).
async function call(path, body, key, ms) {
  const form = typeof FormData !== 'undefined' && body instanceof FormData;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  let res;
  try {
    res = await fetch(AI_URL + path, {
      method: body ? 'POST' : 'GET', signal: ctl.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { Authorization: `Bearer ${key}`, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
      body: !body ? undefined : form ? body : JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(err && err.name === 'AbortError' ? 'The AI service took too long. The file is saved; try again.' : aiError(0));
  } finally { clearTimeout(timer); }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok) throw new Error(aiError(res.status, json));
  return json;
}

// Settings › Test key: lists models (free). Remembers the result.
export async function testKey(key = aiSettings().key) {
  try { await call('/models', null, key.trim(), 20000); setAi({ checked: { at: Date.now(), ok: true } }); return true; }
  catch (err) { setAi({ checked: { at: Date.now(), ok: false } }); throw err; }
}

// pages: [{ mime, b64 }] -> clean summary. Throws Error with a message for the parent.
export async function summariseDoc(pages) {
  const s = aiSettings();
  if (!aiReady()) throw new Error('AI help is off. Turn it on in Settings › AI help.');
  const json = await call('/responses', docRequest(pages, AI_MODEL), s.key, 180000);
  countUse();
  return parseDocReply(json);
}

// One part of a recording (an audio Blob) -> transcript text in the spoken language.
export async function transcribePart(blob, name, lang, minutes) {
  const s = aiSettings();
  if (!aiReady()) throw new Error('AI help is off. Turn it on in Settings › AI help.');
  const fd = new FormData();
  fd.append('file', blob, name);
  for (const [k, v] of transcribeFields(lang)) fd.append(k, v);
  const json = await call('/audio/transcriptions', fd, s.key, 300000);
  countUse(Math.max(1, Math.round(minutes)), '-min');
  return transcriptText(json);
}

// Transcript parts -> { turns (original + English), summary }.
export async function summariseRec(texts, lang) {
  const s = aiSettings();
  if (!aiReady()) throw new Error('AI help is off. Turn it on in Settings › AI help.');
  const json = await call('/responses', recRequest(texts, lang, AI_MODEL), s.key, 300000);
  let data;
  const text = outputText(json);
  try { data = JSON.parse(text); } catch { throw new Error('The AI answer could not be read. The recording is saved; try again.'); }
  return recResult(data);
}

// One line for the Settings list.
export function aiStatusLine() {
  const s = aiSettings();
  if (!s.on || !s.key) return 'Off. Summaries of doctor documents and visit recordings.';
  return `On · ${maskKey(s.key)}${s.checked ? (s.checked.ok ? ' · key works' : ' · key not working') : ''}`;
}
