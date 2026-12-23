// Visit recording: pure parts (no DOM, no network). Tested in tests/rec.test.js.
// The parent records a visit (with the doctor's OK). Audio stays on this phone in parts of up to 10 minutes,
// each saved as 30-second chunks (files "<recId>-a<part>-<chunk>"), so an interruption loses only seconds.
// Only after a tap, the audio is transcribed (OpenAI gpt-transcribe), then translated to English and summarised.
// The AI only repeats what was said; no advice of its own (invariant 7). The result is an AI draft until checked.
// Only the text travels to the other phone. Recording entry inside its visit (visit.recs):
// { id, added: ms, lang: 'it'|'en'|'pl'|'auto', status: 'recording'|'stopped'|'failed'|'draft'|'checked',
//   parts: [{ n, mime, chunks, bytes, durS }], durS, marks: [seconds], audio: bool (kept on the phone that recorded),
//   texts: [transcript per part or null], turns: [{ who, original, english }], summary (see ai-calc.js), err, at }
import { cleanSummary } from './ai-calc.js';

export const REC_STATUSES = ['recording', 'stopped', 'failed', 'draft', 'checked'];
export const LANGS = [['it', 'Italian'], ['en', 'English'], ['pl', 'Polish'], ['auto', 'Detect automatically']];
export const AUDIO_MIMES = ['audio/mp4', 'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/wav'];
export const CHUNK_MS = 30000;      // a chunk is saved every 30 s
export const PART_S = 600;          // a new part every 10 min (each part = one file for transcription, < 25 MB)
export const MAX_S = 3600;          // recording stops by itself at 60 min
export const TRANSCRIBE_MODEL = 'gpt-transcribe';
const LIM = { turns: 800, text: 2000, texts: 12, marks: 60, err: 200 };
const isNum = x => typeof x === 'number' && Number.isFinite(x);
const str = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

export const langName = code => (LANGS.find(l => l[0] === code) || [code, 'Unknown'])[1];
export const baseMime = t => String(t || '').split(';')[0].trim().toLowerCase();
export const extFor = mime => ({ 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' })[baseMime(mime)] || 'm4a';
export const chunkId = (recId, part, k) => `${recId}-a${part}-${String(k).padStart(4, '0')}`;
export const recPrefix = recId => `${recId}-a`;
export const fmtClock = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return `${h ? `${h}:` : ''}${h ? String(m).padStart(2, '0') : String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`; };

// Saved chunk ids (+ sizes) -> parts. Used after an interruption, when only the chunks on the phone are known.
export function partsFromChunks(list, recId, mime) {
  const by = new Map();
  for (const f of list) {
    const m = new RegExp(`^${recId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-a(\\d+)-(\\d+)$`).exec(f.id);
    if (!m) continue;
    const n = Number(m[1]);
    const p = by.get(n) || { n, mime: baseMime(f.type || mime), chunks: 0, bytes: 0, durS: 0 };
    p.chunks++; p.bytes += f.bytes || 0; p.durS = p.chunks * CHUNK_MS / 1000;
    by.set(n, p);
  }
  return [...by.values()].sort((a, b) => a.n - b.n);
}

// What the transcription request carries besides the file (multipart fields).
export function transcribeFields(lang) {
  const f = [['model', TRANSCRIBE_MODEL], ['prompt', 'A visit with a paediatrician about a baby: measurements, feeding, sleep, medicines and doses, next appointment.']];
  if (lang && lang !== 'auto') f.push(['languages[]', lang]);
  return f;
}

export const REC_PROMPT = [
  'You get the transcript of a visit with a doctor about a baby, recorded by the parent with the doctor\'s permission.',
  'Tasks: split it into turns, guess who speaks (doctor, parent, other, or unknown), translate each turn into plain English,',
  'and list only what was actually said about measurements, the doctor\'s instructions and medicines.',
  'Rules:',
  '- Do not add advice, explanations, warnings, normal ranges or opinions of your own. Do not say whether anything is good or bad.',
  '- If something was not said, leave it out. Never guess a dose, a number or a date.',
  '- For every summary item, put the exact words from the transcript (in its original language) in "quote".',
  '- Keep every turn in "original" exactly as transcribed. If the visit was in English, repeat the turn in "english".',
  '- Measurements: value and unit as said. Kind "weight", "length" or "head" for weight, length/height and head circumference; "other" otherwise.',
  '- Medicines: name, dose, how often and how long, only as said. Use "" for anything not said.',
  '- Put anything you are unsure about in "unclear".',
].join('\n');

const S = { type: 'string' };
const obj = props => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props });
export const REC_SCHEMA = obj({
  language: S,
  turns: { type: 'array', items: obj({ who: { type: 'string', enum: ['doctor', 'parent', 'other', 'unknown'] }, original: S, english: S }) },
  measurements: { type: 'array', items: obj({ kind: { type: 'string', enum: ['weight', 'length', 'head', 'other'] }, label: S, value: S, unit: S, quote: S }) },
  instructions: { type: 'array', items: obj({ text: S, quote: S }) },
  medicines: { type: 'array', items: obj({ name: S, dose: S, how: S, duration: S, quote: S }) },
  unclear: { type: 'array', items: S },
});

// texts: transcript of each part, in order -> body for POST /responses (nothing stored at OpenAI).
export function recRequest(texts, lang, model) {
  const body = texts.map((t, i) => `Part ${i + 1} (from ${fmtClock(i * PART_S)}):\n${t}`).join('\n\n');
  return {
    model, store: false, reasoning: { effort: 'low' }, instructions: REC_PROMPT,
    input: [{ role: 'user', content: [{ type: 'input_text', text: `Language spoken: ${lang === 'auto' ? 'not known' : langName(lang)}.\n\n${body}` }] }],
    text: { format: { type: 'json_schema', name: 'visit_recording', strict: true, schema: REC_SCHEMA } },
  };
}

export function cleanTurns(xs) {
  return (Array.isArray(xs) ? xs : []).slice(0, LIM.turns).map(t => (t && str(t.original, LIM.text).trim() ? {
    who: ['doctor', 'parent', 'other', 'unknown'].includes(t.who) ? t.who : 'unknown',
    original: str(t.original, LIM.text).trim(), english: str(t.english, LIM.text).trim(),
  } : null)).filter(Boolean);
}

// Parsed reply object -> { turns, summary }.
export function recResult(data) {
  if (!data || typeof data !== 'object') throw new Error('The AI answer could not be read. The recording is saved; try again.');
  return { turns: cleanTurns(data.turns), summary: cleanSummary(data) };
}

// Transcription reply -> text.
export function transcriptText(json) {
  if (!json || typeof json.text !== 'string') throw new Error('The transcript could not be read. The recording is saved; try again.');
  return json.text.trim();
}

// One recording inside a visit (backup restore and sync). Returns a clean recording or null.
export function cleanRec(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id || !isNum(r.added)) return null;
  const status = REC_STATUSES.includes(r.status) ? r.status : 'stopped';
  const parts = (Array.isArray(r.parts) ? r.parts : []).slice(0, 12)
    .filter(p => p && isNum(p.n) && AUDIO_MIMES.includes(baseMime(p.mime)) && isNum(p.chunks) && isNum(p.bytes) && isNum(p.durS))
    .map(p => ({ n: p.n, mime: baseMime(p.mime), chunks: p.chunks, bytes: p.bytes, durS: p.durS }));
  const summary = status === 'draft' || status === 'checked' ? cleanSummary(r.summary) : null;
  return {
    id: r.id, added: r.added, lang: LANGS.some(l => l[0] === r.lang) ? r.lang : 'auto',
    status: (status === 'draft' || status === 'checked') && !summary ? 'stopped' : status,
    parts, durS: isNum(r.durS) && r.durS >= 0 ? Math.min(r.durS, MAX_S + 60) : 0,
    marks: (Array.isArray(r.marks) ? r.marks : []).filter(isNum).slice(0, LIM.marks),
    audio: r.audio !== false,
    texts: (Array.isArray(r.texts) ? r.texts : []).slice(0, LIM.texts).map(t => (typeof t === 'string' ? t.slice(0, 60000) : null)),
    turns: summary ? cleanTurns(r.turns) : [], summary, err: status === 'failed' ? str(r.err, LIM.err) : '', at: summary && isNum(r.at) ? r.at : null,
  };
}
export const cleanRecs = xs => (Array.isArray(xs) ? xs : []).slice(0, 30).map(cleanRec).filter(Boolean);

export const recBytes = r => r.parts.reduce((a, p) => a + p.bytes, 0);

// Short state line under a recording.
export function recLine(r, hasAudio) {
  const st = { recording: 'recording', stopped: 'not transcribed yet', failed: 'not transcribed · try again', draft: 'AI draft · check it', checked: 'text checked ✓' }[r.status];
  const audio = r.status === 'recording' ? '' : !r.audio ? ' · audio deleted' : hasAudio ? '' : ' · audio on the other phone';
  return `${fmtClock(r.durS)} · ${langName(r.lang)} · ${st}${audio}`;
}
