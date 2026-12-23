// AI help for doctor documents: pure parts (no DOM, no network). Tested in tests/ai.test.js.
// The AI only summarises what the doctor wrote. It never adds advice, norms or judgements (invariant 7):
// the instructions below say so, every item carries the doctor's own words, and the parent checks it before it counts.
//
// A document lives inside its visit (visit.docs). Only this text travels to the other phone; the files stay on the
// phone that added them (IndexedDB store "files", see store.js):
// { id, name, added: ms, pages: [{ fid, mime, bytes }], status: 'saved'|'failed'|'draft'|'checked', err: '',
//   summary: null | { measurements: [...], instructions: [...], medicines: [...], unclear: [...], lang }, at: ms|null }
import { D } from './zone.js';
import { LIMITS } from './growth-calc.js';

export const DOC_STATUSES = ['saved', 'failed', 'draft', 'checked'];
export const MIMES = ['image/jpeg', 'image/png', 'application/pdf'];
export const MAX_PAGES = 5;          // photos per document
export const MAX_PDF = 10 * 1024 * 1024;
const LIM = { name: 80, text: 400, quote: 400, list: 30, err: 200, short: 80 };
const isNum = x => typeof x === 'number' && Number.isFinite(x);
const str = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

// ---- what the model is told ----
export const DOC_PROMPT = [
  'You read a document written by a doctor about a baby (for example a visit letter, discharge letter or prescription).',
  'Copy out only what the doctor wrote. Translate it into plain English for the parent.',
  'Rules:',
  '- Do not add advice, explanations, warnings, normal ranges or opinions of your own. Do not say whether anything is good or bad.',
  '- If the document does not say something, leave it out. Never guess a dose, a number or a date.',
  '- For every item, put the exact words from the document (in its original language) in "quote".',
  '- Measurements: give the value and unit exactly as written. Use kind "weight", "length" or "head" for weight, length/height and head circumference; "other" for anything else.',
  '- Medicines: name, dose, how often and how long, only as written. Use "" for any part the document does not give.',
  '- Put anything you cannot read or are unsure about in "unclear".',
].join('\n');

const S = { type: 'string' };
const arr = (props) => ({ type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(props), properties: props } });
export const DOC_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['language', 'measurements', 'instructions', 'medicines', 'unclear'],
  properties: {
    language: S,
    measurements: arr({ kind: { type: 'string', enum: ['weight', 'length', 'head', 'other'] }, label: S, value: S, unit: S, quote: S }),
    instructions: arr({ text: S, quote: S }),
    medicines: arr({ name: S, dose: S, how: S, duration: S, quote: S }),
    unclear: { type: 'array', items: S },
  },
};

// pages: [{ mime, b64 }] -> request body for POST /responses. Nothing is stored at OpenAI (store: false).
export function docRequest(pages, model) {
  const content = pages.map((p, i) => (p.mime === 'application/pdf'
    ? { type: 'input_file', filename: 'document.pdf', file_data: `data:application/pdf;base64,${p.b64}` }
    : { type: 'input_image', image_url: `data:${p.mime};base64,${p.b64}`, detail: 'high' }));
  content.push({ type: 'input_text', text: pages.length > 1 ? `These are ${pages.length} pages of one document, in order.` : 'This is the document.' });
  return {
    model, store: false, reasoning: { effort: 'low' },
    instructions: DOC_PROMPT,
    input: [{ role: 'user', content }],
    text: { format: { type: 'json_schema', name: 'doctor_document', strict: true, schema: DOC_SCHEMA } },
  };
}

// The answer text from a /responses reply (the REST reply has no output_text shortcut).
export function outputText(json) {
  if (!json || typeof json !== 'object') return '';
  if (typeof json.output_text === 'string') return json.output_text;
  for (const item of Array.isArray(json.output) ? json.output : []) {
    if (item && item.type === 'message' && Array.isArray(item.content)) {
      for (const c of item.content) {
        if (c && c.type === 'refusal') throw new Error('The AI service would not read this document.');
        if (c && c.type === 'output_text' && typeof c.text === 'string') return c.text;
      }
    }
  }
  return '';
}

// "5,42" kg -> 5420 g; "58,5" cm -> 58.5; anything else -> null. Only for the three Growth numbers.
export function toGrowth(m) {
  const key = { weight: 'weightG', length: 'lengthCm', head: 'headCm' }[m && m.kind];
  if (!key) return null;
  const n = Number(String(m.value || '').replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = String(m.unit || '').trim().toLowerCase();
  let v = null;
  if (key === 'weightG') v = u === 'kg' ? Math.round(n * 1000) : u === 'g' ? Math.round(n) : null;
  else v = u === 'cm' ? Math.round(n * 10) / 10 : u === 'mm' ? Math.round(n) / 10 : null;
  if (v == null || v < LIMITS[key][0] || v > LIMITS[key][1]) return null;
  return { key, v };
}

// Model answer (or a stored/synced copy) -> clean summary, or null when unusable.
export function cleanSummary(s) {
  if (!s || typeof s !== 'object') return null;
  const list = (xs, f) => (Array.isArray(xs) ? xs : []).slice(0, LIM.list).map(f).filter(Boolean);
  const t = x => str(x, LIM.text).trim();
  const measurements = list(s.measurements, m => (m && t(m.value) ? {
    kind: ['weight', 'length', 'head', 'other'].includes(m.kind) ? m.kind : 'other',
    label: str(m.label, LIM.short).trim(), value: str(m.value, LIM.short).trim(), unit: str(m.unit, 20).trim(), quote: str(m.quote, LIM.quote).trim(),
  } : null));
  const instructions = list(s.instructions, x => (x && t(x.text) ? { text: t(x.text), quote: str(x.quote, LIM.quote).trim() } : null));
  const medicines = list(s.medicines, x => (x && t(x.name) ? {
    name: t(x.name), dose: t(x.dose), how: t(x.how), duration: t(x.duration), quote: str(x.quote, LIM.quote).trim(),
  } : null));
  const unclear = list(s.unclear, x => t(x) || null);
  return { lang: str(s.language ?? s.lang, 40).trim(), measurements, instructions, medicines, unclear };
}

// Raw reply JSON -> clean summary. Throws an Error with a message for the parent.
export function parseDocReply(json) {
  const text = outputText(json); // a refusal throws its own message
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('The AI answer could not be read. The file is saved; try again.'); }
  const s = cleanSummary(data);
  if (!s) throw new Error('The AI answer could not be read. The file is saved; try again.');
  return s;
}

export const isEmptySummary = s => !s || (!s.measurements.length && !s.instructions.length && !s.medicines.length && !s.unclear.length);

// HTTP status / network failure -> short message for the parent. The file is always kept.
export function aiError(status, body) {
  const code = body && body.error && body.error.code;
  if (status === 0) return 'No internet. The file is saved; try again later.';
  if (status === 401) return 'The API key was not accepted. Check it in Settings › AI help.';
  if (status === 429 && /quota|credit|billing/.test(String(code))) return 'No credit left on the OpenAI account. Add credit at platform.openai.com.';
  if (status === 429) return 'The AI service is busy. Try again in a minute.';
  if (status === 413) return 'The file is too big for the AI service.';
  if (status === 400) return 'The AI service could not read this file.';
  if (status >= 500) return 'The AI service is not working right now. Try again later.';
  return `The AI service answered with an error (${status}). The file is saved.`;
}

export const keyLooksRight = k => typeof k === 'string' && /^sk-[A-Za-z0-9_\-]{20,}$/.test(k.trim());
export const maskKey = k => (k ? `sk-••••${k.trim().slice(-4)}` : '');
export const fmtBytes = b => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const monthKey = t => { const d = D(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

// Visit measurement filled from a checked document: only the numbers the visit does not have yet.
export function measFromDoc(visitMeas, summary) {
  const add = {};
  for (const m of (summary && summary.measurements) || []) {
    const g = toGrowth(m);
    if (g && visitMeas[g.key] == null && add[g.key] == null) add[g.key] = g.v;
  }
  return add;
}

// One document inside a visit (backup restore and sync). Returns a clean doc or null.
export function cleanDoc(d) {
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id || !isNum(d.added)) return null;
  const pages = (Array.isArray(d.pages) ? d.pages : []).slice(0, MAX_PAGES)
    .filter(p => p && typeof p.fid === 'string' && p.fid && MIMES.includes(p.mime) && isNum(p.bytes) && p.bytes >= 0)
    .map(p => ({ fid: p.fid, mime: p.mime, bytes: p.bytes }));
  if (!pages.length) return null;
  const status = DOC_STATUSES.includes(d.status) ? d.status : 'saved';
  const summary = status === 'draft' || status === 'checked' ? cleanSummary(d.summary) : null;
  return {
    id: d.id, name: str(d.name, LIM.name).trim() || 'Document', added: d.added, pages,
    status: (status === 'draft' || status === 'checked') && !summary ? 'saved' : status,
    err: status === 'failed' ? str(d.err, LIM.err) : '', summary, at: summary && isNum(d.at) ? d.at : null,
  };
}
export const cleanDocs = xs => (Array.isArray(xs) ? xs : []).slice(0, LIM.list).map(cleanDoc).filter(Boolean);

// Short state line under a document's name.
export function docLine(d, hasFile) {
  const n = d.pages.length, what = d.pages[0].mime === 'application/pdf' ? 'PDF' : `${n} ${n === 1 ? 'page' : 'pages'}`;
  const st = d.status === 'checked' ? 'summary checked ✓' : d.status === 'draft' ? 'AI draft · check it' : d.status === 'failed' ? 'not summarised · try again' : 'saved';
  return `${what} · ${st}${hasFile ? '' : ' · original on the other phone'}`;
}
