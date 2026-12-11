// Visit recording (browser part): consent sheet, recorder, result screen. Pure parts are in rec-calc.js.
// Audio never leaves the phone unless the parent taps "Transcribe and summarise" (AI help on, own key).
// Everything shown goes through esc(). Nothing here gives advice or judges numbers (invariant 7).
import { fmtDate, fmtTime } from './calc.js';
import { fmtKey } from './growth-calc.js';
import { growthEntry, visitMeas, measureId } from './medical-calc.js';
import { fmtBytes, measFromDoc } from './ai-calc.js';
import {
  LANGS, CHUNK_MS, PART_S, MAX_S, langName, baseMime, extFor, chunkId, recPrefix, fmtClock, partsFromChunks, recBytes, recLine,
} from './rec-calc.js';
import { aiReady, transcribePart, summariseRec } from './ai.js';
import { esc } from './views.js';
import { sheet, closeSheet } from './sheets.js';
import { summaryHtml, openSummaryEdit, confirmBox } from './docs.js';

const LABEL = { weightG: 'Weight', lengthCm: 'Length', headCm: 'Head' };
const WHO = { doctor: 'Doctor', parent: 'Parent', other: 'Other', unknown: '' };
const recsOf = v => (Array.isArray(v.recs) ? v.recs : []);
const progress = new Map(); // rec id -> text while transcribing (this phone)
const urls = new Map();     // part key -> blob: URL
let live = null;            // the recording running on this phone
let tab = 'sum';

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
export const isLive = rid => !!live && live.rid === rid;

// ---------- section on the visit screen ----------
export function recSection(ctx, v, hasAudio) {
  const ro = ctx.store.readOnly, rs = recsOf(v);
  const can = !ro && v.status !== 'cancelled' && canRecord();
  if (!rs.length && !can) return '';
  return `<h2 class="gh2">Recording</h2>
  ${rs.map(r => `<button class="vis doc" data-rec="${esc(r.id)}"><span class="pill${r.status === 'draft' || r.status === 'recording' ? ' dr' : ''}">${isLive(r.id) ? '● Recording' : r.status === 'checked' ? 'Checked' : r.status === 'draft' ? 'AI draft' : progress.has(r.id) ? 'Working…' : 'Audio'}</span><b>Visit recording · ${fmtDate(r.added).slice(0, 5)} ${fmtTime(r.added)}</b><small>${esc(isLive(r.id) ? 'recording now' : recLine(r, hasAudio(r)))}</small></button>`).join('')}
  ${can && !live ? '<button class="btn filepick" id="rNew">● Record visit<small>Transcript, English translation, summary</small></button>' : ''}`;
}

export function bindRecs(el, ctx, v, openRec) {
  el.querySelectorAll('[data-rec]').forEach(b => b.addEventListener('click', () => openRec(b.dataset.rec)));
  const n = el.querySelector('#rNew');
  if (n) n.addEventListener('click', () => openRecordSheet(ctx, v, openRec));
}

// Which recordings have their audio on this phone.
export async function localAudio(ctx, v) {
  const have = new Set();
  for (const r of recsOf(v)) { try { if ((await ctx.store.fileInfo(recPrefix(r.id))).length) have.add(r.id); } catch { /* none */ } }
  return have;
}

// ---------- before recording ----------
export function openRecordSheet(ctx, v, openRec) {
  const s = sheet(`<div class="sh"><h2>Record this visit</h2><button data-close>Cancel</button></div>
    <div class="warnbox"><b>Ask the doctor first.</b> Record only with their OK, for your own notes. Do not share the recording.</div>
    <label class="gl"><input type="checkbox" id="agree"><span>The doctor agreed to the recording</span></label>
    <div class="lab">Language spoken</div>
    <select id="lang" class="sel">${LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('')}</select>
    <ul class="bul">
      <li>Keep the app open. The screen stays on while recording.</li>
      <li>Saved every 30 seconds: a call or a locked phone loses only a few seconds.</li>
      <li>Up to 60 minutes. Nothing is sent until you tap Transcribe.</li>
    </ul>
    <p class="err" id="err" hidden></p>
    <button class="save" id="go">● Start recording</button>`, 'k-med');
  const err = m => { const p = s.querySelector('#err'); p.textContent = m; p.hidden = !m; };
  s.querySelector('#go').addEventListener('click', async e => {
    if (!s.querySelector('#agree').checked) return err('Please confirm that the doctor agreed.');
    e.target.disabled = true;
    try {
      const rid = ctx.store.newId();
      const cur = ctx.store.get(v.id) || v;
      const r = { id: rid, added: Date.now(), lang: s.querySelector('#lang').value, status: 'recording', parts: [], durS: 0, marks: [], audio: true, texts: [], turns: [], summary: null, err: '', at: null };
      await startLive(ctx, cur.id, rid, 0, 0);
      closeSheet();
      await ctx.save(() => ctx.store.put({ ...cur, recs: [...recsOf(cur), r] }), 'Recording…');
      openRec(rid);
    } catch (x) {
      err(x && x.name === 'NotAllowedError' ? 'Microphone not allowed. In iPhone Settings, allow the microphone for this app, then try again.' : `Could not start recording. ${x && x.message ? x.message : ''}`);
      e.target.disabled = false;
    }
  });
}

// ---------- the recorder ----------
async function startLive(ctx, vid, rid, firstPart, accS, parts = [], marks = []) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mime = ['audio/mp4', 'audio/webm', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  live = { ctx, vid, rid, stream, mime, part: firstPart, parts: parts.map(p => ({ ...p })), marks: [...marks], acc: accS, runAt: Date.now(), partAcc: 0, paused: false, pending: [], savedAt: Date.now(), wake: null, mr: null };
  newPart();
  await keepAwake();
  live.timer = setInterval(tick, 1000);
}

function newPart() {
  const L = live;
  const mr = L.mime ? new MediaRecorder(L.stream, { mimeType: L.mime }) : new MediaRecorder(L.stream);
  const n = L.part, p = { n, mime: baseMime(mr.mimeType || L.mime || 'audio/mp4'), chunks: 0, bytes: 0, durS: 0 };
  L.parts = [...L.parts.filter(x => x.n !== n), p];
  L.partStart = elapsed();
  let next = 0; // per part: the old part's last chunk arrives after the new part has started
  mr.ondataavailable = e => {
    if (!e.data || !e.data.size) return;
    const id = chunkId(L.rid, n, next++);
    const job = e.data.arrayBuffer().then(data => L.ctx.store.putFiles([{ id, type: p.mime, data }])).then(() => {
      p.chunks++; p.bytes += e.data.size; L.savedAt = Date.now();
    }).catch(err => { console.error(err); L.ctx.toast('Could not save part of the recording.'); });
    L.pending.push(job);
  };
  L.stopped = new Promise(ok => { mr.onstop = ok; });
  mr.start(CHUNK_MS);
  L.mr = mr;
}

const elapsed = () => (live ? live.acc + (live.paused ? 0 : (Date.now() - live.runAt) / 1000) : 0);

async function keepAwake() {
  try { if (navigator.wakeLock) live.wake = await navigator.wakeLock.request('screen'); } catch { /* not available: the hint says keep the app open */ }
}
document.addEventListener('visibilitychange', async () => {
  if (!live || document.hidden) return;
  if (live.mr && live.mr.state === 'inactive') return finishLive(true); // the system stopped it while away
  if (!live.wake || live.wake.released) await keepAwake();
});

function tick() {
  if (!live) return;
  const t = elapsed();
  const el = document.querySelector('#recT');
  if (el) el.textContent = fmtClock(t);
  const sv = document.querySelector('#recSaved');
  if (sv) sv.textContent = `Saved ${Math.round((Date.now() - live.savedAt) / 1000)} s ago · ${fmtBytes(live.parts.reduce((a, p) => a + p.bytes, 0))}`;
  if (t >= MAX_S) return finishLive(false);
  if (!live.paused && t - live.partStart >= PART_S) { // a new part every 10 minutes
    const old = live.mr;
    live.parts.find(p => p.n === live.part).durS = t - live.partStart;
    live.part++;
    newPart();
    old.stop();
  }
}

function pauseLive() {
  if (!live || live.paused) return;
  live.acc = elapsed(); live.paused = true;
  try { live.mr.pause(); } catch { /* ignore */ }
}
function resumeLive() {
  if (!live || !live.paused) return;
  live.runAt = Date.now(); live.paused = false;
  try { live.mr.resume(); } catch { /* ignore */ }
}

// Stop: wait for the last chunk, write the parts into the visit.
async function finishLive(interrupted) {
  const L = live;
  if (!L || L.finishing) return;
  L.finishing = true;
  const t = elapsed();
  clearInterval(L.timer);
  try { if (L.mr.state !== 'inactive') L.mr.stop(); } catch { /* ignore */ }
  await Promise.race([L.stopped, new Promise(ok => setTimeout(ok, 3000))]);
  await Promise.all(L.pending);
  L.stream.getTracks().forEach(x => x.stop());
  try { if (L.wake) await L.wake.release(); } catch { /* ignore */ }
  const cur = L.parts.find(p => p.n === L.part);
  if (cur) cur.durS = Math.max(0, t - L.partStart);
  live = null;
  const ctx = L.ctx, v = ctx.store.get(L.vid);
  if (!v) return;
  const parts = L.parts.filter(p => p.chunks > 0).sort((a, b) => a.n - b.n);
  const recs = recsOf(v).map(r => (r.id === L.rid ? { ...r, status: 'stopped', parts, durS: Math.round(t), marks: L.marks } : r));
  await ctx.save(() => ctx.store.put({ ...v, recs }), interrupted ? `Recording stopped at ${fmtClock(t)} · saved` : `Recording saved · ${fmtClock(t)}`);
}

// After the app was closed mid-recording: rebuild the parts from the chunks on this phone.
async function recover(ctx, v, r) {
  const info = await ctx.store.fileInfo(recPrefix(r.id));
  const parts = partsFromChunks(info, r.id, 'audio/mp4');
  const durS = Math.round(parts.reduce((a, p) => a + p.durS, 0));
  const cur = ctx.store.get(v.id) || v;
  await ctx.save(() => ctx.store.put({ ...cur, recs: recsOf(cur).map(x => (x.id === r.id ? { ...x, status: 'stopped', parts, durS } : x)) }), `Recording saved · about ${fmtClock(durS)}`);
}

async function partBlob(ctx, r, p) {
  const files = await ctx.store.getFiles(`${recPrefix(r.id)}${p.n}-`);
  return files.length ? new Blob(files.map(f => f.data), { type: p.mime }) : null;
}

// ---------- one recording ----------
export async function renderRec(el, ctx, v, recId, back) {
  const r = recsOf(v).find(x => x.id === recId);
  if (!r) return back();
  const ro = ctx.store.readOnly;
  const on = (sel, f) => { const b = el.querySelector(sel); if (b) b.addEventListener('click', f); };
  const head = `<button class="back k-med" id="rBack">‹ ${esc(v.title)}</button>`;

  if (isLive(r.id)) {
    el.innerHTML = `${head}
    <div class="recbox"><span class="recdot">${live.paused ? 'PAUSED' : 'REC'}</span>
      <div class="recclock" id="recT">${fmtClock(elapsed())}</div>
      <small>${esc(langName(r.lang))} · <span id="recSaved">Saved just now</span></small>
      <small>Screen stays on. Keep the app open.</small></div>
    <div class="recctl"><button class="btn" id="rPause">${live.paused ? 'Resume' : 'Pause'}</button>
      <button class="stopbig" id="rStop" aria-label="Stop recording"></button>
      <button class="btn" id="rMark">+ Mark</button></div>
    <p class="hint">“Mark” saves the time, e.g. when the doctor gives a dose, so you can find it later.</p>
    ${live.marks.length ? `<p class="foot">Marks: ${live.marks.map(fmtClock).join(', ')}</p>` : ''}`;
    on('#rBack', back);
    on('#rPause', () => { if (live.paused) resumeLive(); else pauseLive(); renderRec(el, ctx, v, recId, back); });
    on('#rMark', () => { live.marks.push(Math.round(elapsed())); ctx.toast(`Marked at ${fmtClock(elapsed())}`); renderRec(el, ctx, v, recId, back); });
    on('#rStop', () => finishLive(false));
    return;
  }

  const info = ro ? [] : await ctx.store.fileInfo(recPrefix(r.id)).catch(() => []);
  const has = info.length > 0;
  const busy = progress.get(r.id);
  const ready = aiReady() && !ro;
  const size = r.parts.length ? recBytes(r) : info.reduce((a, f) => a + f.bytes, 0);
  let body = '';

  if (r.status === 'recording') {
    body = has ? `<div class="box"><h3>Recording stopped</h3><p>The app was closed or the phone locked during the recording. What was saved (about ${fmtClock(info.length * CHUNK_MS / 1000)}) is kept.</p></div>
      ${ro ? '' : '<button class="btn pri" id="rFix">Finish recording</button>'}`
      : '<div class="box"><p>This visit is being recorded on the other phone.</p></div>';
  } else if (busy) {
    body = `<div class="box"><h3>${esc(busy)}</h3><p class="hint left">This can take a few minutes. You can leave this screen; the result is saved with the visit.</p></div>`;
  } else if (r.status === 'draft' || r.status === 'checked') {
    const s = r.summary;
    const add = r.status === 'draft' ? measFromDoc(visitMeas(ctx.store.all(), v), s) : {};
    const addKeys = Object.keys(add);
    const orig = r.turns.some(t => t.english && t.english !== t.original);
    const tabs = [['sum', 'Summary'], ['en', 'English'], ...(orig ? [['or', langName(r.lang) === 'Detect automatically' ? 'Original' : langName(r.lang)]] : [])];
    if (!tabs.some(t => t[0] === tab)) tab = 'sum';
    const turns = which => r.turns.map(t => `<p class="turn">${WHO[t.who] ? `<span class="who">${WHO[t.who]}</span>` : ''}${esc(which === 'en' ? (t.english || t.original) : t.original)}</p>`).join('');
    body = `<div class="seg2 seg3" role="tablist">${tabs.map(([k, n]) => `<button data-tab="${k}" aria-pressed="${tab === k}">${esc(n)}</button>`).join('')}</div>
      ${tab === 'sum' ? `${r.status === 'draft' ? '<div class="warnbox"><b>Only what was said at the visit.</b> Summarised by AI; check anything important in the original text. It is not advice.</div>' : '<p class="foot">Checked by you. AI summary only of what was said.</p>'}
        ${summaryHtml(s)}
        ${r.marks.length ? `<p class="foot">Your marks: ${r.marks.map(fmtClock).join(', ')}</p>` : ''}
        ${r.status === 'draft' && addKeys.length && !ro ? `<label class="gl"><input type="checkbox" id="rGrow"><span>Add to <b>Growth</b>: ${addKeys.map(k => `${LABEL[k]} ${fmtKey(k, add[k])}`).join(', ')}<small>Becomes the measurement of this visit (one entry, never doubled).</small></span></label>` : ''}`
      : `<div class="box tr">${turns(tab)}<small>Who speaks is a guess by the AI.</small></div>`}
      ${ro ? '' : `<div class="row2b"><button class="btn" id="rEdit">Edit</button>${r.status === 'draft' ? '<button class="btn pri" id="rOk">Looks right · save</button>' : has ? '<button class="btn" id="rAud">Delete audio, keep text</button>' : '<span></span>'}</div>`}`;
    el.dataset.add = JSON.stringify(add);
  } else if (!has) {
    body = `<div class="box"><p>${r.audio ? 'The audio is on the other phone.' : 'The audio was deleted.'} There is no text yet.</p></div>`;
  } else {
    body = `${r.status === 'failed' ? `<p class="err">${esc(r.err || 'Could not transcribe.')} The recording is saved.</p>` : ''}
      ${(r.parts.length ? r.parts : partsFromChunks(info, r.id, 'audio/mp4')).map((p, i) => `<div class="box"><div class="row sp"><b>Part ${i + 1}</b><small>${fmtClock(p.durS)} · ${fmtBytes(p.bytes)}</small></div><audio controls preload="none" data-part="${p.n}"></audio></div>`).join('')}
      ${r.marks.length ? `<p class="foot">Your marks: ${r.marks.map(fmtClock).join(', ')}</p>` : ''}
      ${ro ? '' : ready ? `<div class="warnbox"><b>Sends ${fmtClock(r.durS)} of audio (${fmtBytes(size)})</b> to OpenAI with your key. You get the ${esc(langName(r.lang) === 'Detect automatically' ? 'original' : langName(r.lang))} text, an English translation and a short summary.</div>
        <button class="btn pri" id="rSend">${r.status === 'failed' ? 'Try again' : 'Transcribe and summarise'}</button>`
        : '<p class="hint left">The audio is saved on this phone. To get a transcript, turn on AI help in Settings.</p><button class="btn" id="rAi">Settings › AI help</button>'}`;
  }

  el.innerHTML = `${head}
  <div class="top"><h1 class="h1s">Visit recording</h1>${r.status === 'draft' ? '<span class="pill dr">AI draft</span>' : ''}</div>
  <p class="date">${fmtDate(r.added)} ${fmtTime(r.added)} · ${esc(recLine(r, has))}</p>
  ${body}
  ${ro || r.status === 'recording' ? '' : '<button class="del" id="rDel">Delete recording…</button>'}
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;

  // audio players
  for (const a of el.querySelectorAll('audio[data-part]')) {
    const p = (r.parts.length ? r.parts : partsFromChunks(info, r.id, 'audio/mp4')).find(x => String(x.n) === a.dataset.part);
    const key = `${r.id}-${p.n}`;
    if (!urls.has(key)) { const b = await partBlob(ctx, r, p); if (b) urls.set(key, URL.createObjectURL(b)); }
    if (urls.has(key)) a.src = urls.get(key);
  }

  on('#rBack', back);
  el.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; renderRec(el, ctx, v, recId, back); }));
  if (ro) return;
  on('#rFix', () => recover(ctx, v, r));
  on('#rAi', () => ctx.go('settings'));
  on('#rSend', () => transcribe(ctx, v.id, r.id));
  on('#rEdit', () => openSummaryEdit(r.summary, summary => {
    const cur = ctx.store.get(v.id) || v;
    ctx.save(() => ctx.store.put({ ...cur, recs: recsOf(cur).map(x => (x.id === r.id ? { ...x, summary } : x)) }), 'Summary changed', () => ctx.store.put(cur));
  }));
  on('#rOk', () => confirmRec(ctx, v, r, JSON.parse(el.dataset.add || '{}'), !!(el.querySelector('#rGrow') || {}).checked, has));
  on('#rAud', () => deleteAudio(ctx, v, r));
  on('#rDel', () => confirmBox(ctx, 'Delete this recording, its audio on this phone and its text?', 'Delete', () => {
    const cur = ctx.store.get(v.id) || v;
    back();
    ctx.save(async () => {
      await ctx.store.put({ ...cur, recs: recsOf(cur).filter(x => x.id !== r.id) });
      await ctx.store.removeFiles(info.map(f => f.id));
    }, 'Recording deleted');
  }));
}

async function transcribe(ctx, vid, rid) {
  if (progress.has(rid)) return;
  const get = () => { const v = ctx.store.get(vid); return v ? recsOf(v).find(x => x.id === rid) : null; };
  const putRec = async patch => {
    const v = ctx.store.get(vid); if (!v) return;
    await ctx.store.put({ ...v, recs: recsOf(v).map(x => (x.id === rid ? { ...x, ...patch } : x)) });
  };
  let r = get();
  if (!r) return;
  const parts = r.parts;
  const texts = parts.map((_, i) => (typeof r.texts[i] === 'string' ? r.texts[i] : null));
  try {
    for (let i = 0; i < parts.length; i++) {
      if (texts[i] != null) continue; // done before (a retry only sends what is missing)
      progress.set(rid, `Transcribing part ${i + 1} of ${parts.length}…`); ctx.refresh();
      const blob = await partBlob(ctx, r, parts[i]);
      if (!blob) throw new Error('The audio of this part is not on this phone.');
      texts[i] = await transcribePart(blob, `part${i + 1}.${extFor(parts[i].mime)}`, r.lang, parts[i].durS / 60);
      await putRec({ texts: [...texts] });
    }
    progress.set(rid, 'Translating and summarising…'); ctx.refresh();
    const res = await summariseRec(texts, r.lang);
    progress.delete(rid);
    tab = 'sum';
    await ctx.save(() => putRec({ status: 'draft', texts, turns: res.turns, summary: res.summary, at: Date.now(), err: '' }), 'Summary ready · check it');
  } catch (err) {
    progress.delete(rid);
    await ctx.save(() => putRec({ status: 'failed', texts, err: String(err && err.message || err).slice(0, 200) }), 'Could not transcribe · the recording is saved');
  }
}

function confirmRec(ctx, v0, r, add, grow, has) {
  const v = ctx.store.get(v0.id) || v0;
  let next = { ...v, recs: recsOf(v).map(x => (x.id === r.id ? { ...x, status: 'checked' } : x)) };
  const oldM = ctx.store.get(measureId(v.id));
  let newM = null;
  if (grow && Object.keys(add).length) {
    next = { ...next, meas: { ...visitMeas(ctx.store.all(), v), ...add }, inGrowth: true };
    newM = growthEntry(next);
  }
  ctx.save(async () => {
    await ctx.store.put(next);
    if (newM) await ctx.store.put(newM);
  }, `Summary saved${newM ? ' · added to Growth' : ''}`, async () => {
    await ctx.store.put(v);
    if (newM) { if (oldM) await ctx.store.put(oldM); else await ctx.store.remove(newM.id); }
  }).then(ok => { if (ok && has) askAudio(ctx, v.id, r); });
}

function askAudio(ctx, vid, r) {
  const s = sheet(`<div class="sh"><h2>Keep the audio?</h2><button data-close>Keep</button></div>
    <p>The text is saved. The audio takes <b>${fmtBytes(recBytes(r))}</b> on this phone and makes backups with files bigger.</p>
    <button class="save" id="del">Delete audio, keep text</button>
    <button class="btn" data-close>Keep audio on this phone</button>
    <p class="hint">Kept audio is never synced. It goes into a backup only with “Include photos, PDFs and audio”. You can delete it later.</p>`, 'k-med');
  s.querySelector('#del').addEventListener('click', () => { const v = ctx.store.get(vid); if (v) deleteAudio(ctx, v, r); });
}

async function deleteAudio(ctx, v0, r) {
  const info = await ctx.store.fileInfo(recPrefix(r.id));
  const v = ctx.store.get(v0.id) || v0;
  ctx.save(async () => {
    await ctx.store.put({ ...v, recs: recsOf(v).map(x => (x.id === r.id ? { ...x, audio: false } : x)) });
    await ctx.store.removeFiles(info.map(f => f.id));
  }, 'Audio deleted · text kept');
}

// For printing a visit: only checked recordings.
export function printRecs(v) {
  return recsOf(v).filter(r => r.status === 'checked' && r.summary)
    .map(r => `<h3>Visit recording, ${fmtDate(r.added)} (summary, checked)</h3>${summaryHtml(r.summary)}`).join('');
}
