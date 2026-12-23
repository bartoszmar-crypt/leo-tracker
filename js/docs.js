// Doctor documents inside a visit: add photos or a PDF, keep them on this phone, and (only if the parent turned
// AI help on) get a summary of what the doctor wrote. The summary is an "AI draft" until the parent checks it.
// Everything shown goes through esc(). Nothing here gives advice or judges numbers (invariant 7).
import { fmtDate, fmtTime } from './calc.js';
import { fmtKey } from './growth-calc.js';
import { growthEntry, visitMeas } from './medical-calc.js';
import { MAX_PAGES, MAX_PDF, fmtBytes, docLine, measFromDoc, isEmptySummary, maskKey, keyLooksRight, cleanSummary } from './ai-calc.js';
import { aiSettings, aiReady, aiSuspended, setAi, testKey, summariseDoc, usesThisMonth, minutesThisMonth } from './ai.js';
import { b64 } from './backup.js';
import { esc } from './views.js';
import { sheet, closeSheet } from './sheets.js';

const LABEL = { weightG: 'Weight', lengthCm: 'Length', headCm: 'Head' };
const working = new Set();   // doc ids being read by the AI right now (this phone)
const urls = new Map();      // file id -> blob: URL for previews (kept while the app is open)
const AI_NOTE = 'AI summary only of what the doctor wrote or said. Check it against the original.';

const docsOf = v => (Array.isArray(v.docs) ? v.docs : []);
const pagesBytes = d => d.pages.reduce((a, p) => a + p.bytes, 0);

// ---------- section on the visit screen ----------
export function docsSection(ctx, v, hasFile) {
  const ro = ctx.store.readOnly, ds = docsOf(v);
  if (!ds.length && (ro || v.status === 'cancelled')) return '';
  return `<h2 class="gh2">Documents</h2>
  ${ds.map(d => `<button class="vis doc" data-doc="${esc(d.id)}"><span class="pill${d.status === 'draft' ? ' dr' : ''}">${d.status === 'checked' ? 'Checked' : d.status === 'draft' ? 'AI draft' : working.has(d.id) ? 'Reading…' : d.pages[0].mime === 'application/pdf' ? 'PDF' : 'Photo'}</span><b>${esc(d.name)}</b><small>${esc(docLine(d, hasFile(d)))}</small></button>`).join('')}
  ${ro || v.status === 'cancelled' ? '' : `<label class="btn filepick">+ Photo or PDF<small>Doctor's letter, prescription, results</small><input type="file" id="dPick" accept="image/*,application/pdf" multiple></label>`}`;
}

// Which documents have their files on this phone (the other phone's files are not synced).
export async function localFiles(ctx, v) {
  const have = new Set();
  for (const d of docsOf(v)) { try { if (await ctx.store.getFile(d.pages[0].fid)) have.add(d.id); } catch { /* none */ } }
  return have;
}

export function bindDocs(el, ctx, v, openDoc) {
  el.querySelectorAll('[data-doc]').forEach(b => b.addEventListener('click', () => openDoc(b.dataset.doc)));
  const pick = el.querySelector('#dPick');
  if (pick) pick.addEventListener('change', e => addFiles(ctx, v, [...e.target.files], openDoc));
}

// Photos are made smaller on the phone (long side 1600 px, JPEG) so backups stay small.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.78));
    if (!blob) throw new Error('no image');
    return { type: 'image/jpeg', data: await blob.arrayBuffer() };
  } finally { URL.revokeObjectURL(url); }
}

async function addFiles(ctx, v0, files, openDoc) {
  if (!files.length) return;
  const pdfs = files.filter(f => f.type === 'application/pdf'), imgs = files.filter(f => f.type.startsWith('image/'));
  if (pdfs.length + imgs.length !== files.length) return ctx.toast('Only photos or PDF files can be added.');
  if (pdfs.length && (pdfs.length > 1 || imgs.length)) return ctx.toast('Add one PDF at a time, or up to 5 photos.');
  if (imgs.length > MAX_PAGES) return ctx.toast(`Up to ${MAX_PAGES} photos per document.`);
  if (pdfs.length && pdfs[0].size > MAX_PDF) return ctx.toast('This PDF is bigger than 10 MB.');
  ctx.toast('Saving…');
  let made;
  try { made = pdfs.length ? [{ type: 'application/pdf', data: await pdfs[0].arrayBuffer() }] : await Promise.all(imgs.map(shrink)); }
  catch (err) { console.error(err); return ctx.toast('This file could not be opened.'); }
  const id = ctx.store.newId(), now = Date.now();
  const stored = made.map((f, i) => ({ id: `${id}-f${i}`, type: f.type, data: f.data }));
  const base = pdfs.length ? pdfs[0].name.replace(/\.pdf$/i, '') : '';
  const doc = {
    id, name: (base || `Document ${fmtDate(now).slice(0, 5)}`).slice(0, 80), added: now,
    pages: stored.map(f => ({ fid: f.id, mime: f.type, bytes: f.data.byteLength })), status: 'saved', err: '', summary: null, at: null,
  };
  const v = ctx.store.get(v0.id) || v0;
  // File and visit in one step: a failure never leaves a document without its file.
  const ok = await ctx.save(() => ctx.store.batch({ files: stored, put: [{ ...v, docs: [...docsOf(v), doc] }] }), `Saved · ${doc.pages.length === 1 ? fmtBytes(doc.pages[0].bytes) : `${doc.pages.length} pages`}`);
  if (ok) openDoc(id);
}

// ---------- one document ----------
export async function renderDoc(el, ctx, v, docId, back) {
  const d = docsOf(v).find(x => x.id === docId);
  if (!d) return back();
  const ro = ctx.store.readOnly;
  const files = await Promise.all(d.pages.map(p => ctx.store.getFile(p.fid).catch(() => null)));
  const has = files.every(Boolean);
  const ready = aiReady() && !ro;
  const busy = working.has(d.id);
  const s = d.summary;
  const add = s && d.status === 'draft' ? measFromDoc(visitMeas(ctx.store.all(), v), s) : {};
  const addKeys = Object.keys(add);
  const pdf = d.pages[0].mime === 'application/pdf';

  let state = '';
  if (busy) state = `<div class="box"><h3>Reading the document…</h3><p class="hint left">Usually under a minute. You can leave this screen; the result is saved with the visit.</p></div>`;
  else if (d.status === 'draft' || d.status === 'checked') state = `
    ${d.status === 'draft' ? `<div class="warnbox"><b>Check against the document.</b> This is only what the doctor wrote, summarised by AI. It is not advice.</div>` : `<p class="foot">Checked by you${d.at ? ` · read ${fmtDate(d.at)}` : ''}. ${AI_NOTE}</p>`}
    ${summaryHtml(s)}
    ${d.status === 'draft' && addKeys.length && !ro ? `<label class="gl"><input type="checkbox" id="dGrow"><span>Add to <b>Growth</b>: ${addKeys.map(k => `${LABEL[k]} ${fmtKey(k, add[k])}`).join(', ')}<small>Becomes the measurement of this visit (one entry, never doubled).</small></span></label>` : ''}
    ${ro ? '' : `<div class="row2b"><button class="btn" id="dEdit">Edit</button>${d.status === 'draft' ? '<button class="btn pri" id="dOk">Looks right · save</button>' : aiSuspended ? '<span></span>' : '<button class="btn" id="dRedo">Read again</button>'}</div>`}`;
  else if (!has) state = `<div class="box"><p>The original is on the other phone. Only its summary is shared.</p></div>`;
  else if (ro) state = '';
  else if (ready) state = `${d.status === 'failed' ? `<p class="err">${esc(d.err || 'Could not summarise.')} The file is saved.</p>` : ''}
    <div class="warnbox"><b>Sends ${pdf ? 'the PDF' : `${d.pages.length} ${d.pages.length === 1 ? 'photo' : 'photos'}`} (${fmtBytes(pagesBytes(d))})</b> to OpenAI with your key, to read what the doctor wrote.</div>
    <button class="btn pri" id="dSend">${d.status === 'failed' ? 'Try again' : 'Send and summarise'}</button>`;
  else if (aiSuspended) state = '<p class="hint left">The file is saved on this phone. AI assistance is suspended, so there is no automatic summary.</p>';
  else state = `<p class="hint left">The file is saved on this phone. To get a summary, turn on AI help in Settings.</p>
    <button class="btn" id="dAi">Settings › AI help</button>`;

  el.innerHTML = `<button class="back k-med" id="dBack">‹ ${esc(v.title)}</button>
  <div class="top"><h1 class="h1s">${esc(d.name)}</h1>${ro ? '' : '<button class="lk" id="dName">Rename</button>'}</div>
  <p class="date">Added ${fmtDate(d.added)} ${fmtTime(d.added)} · ${esc(docLine(d, has))}</p>
  ${has ? (pdf ? '<a class="btn" id="dOpen" target="_blank" rel="noopener">Open PDF</a>' : `<div class="pages">${d.pages.map((p, i) => `<a class="pg" data-fid="${esc(p.fid)}" target="_blank" rel="noopener" aria-label="Page ${i + 1}"><img alt="Page ${i + 1}" data-img="${esc(p.fid)}"></a>`).join('')}</div>`) : ''}
  ${state}
  ${ro ? '' : '<button class="del" id="dDel">Delete document…</button>'}
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;

  // previews from the stored files
  d.pages.forEach((p, i) => {
    if (!files[i]) return;
    if (!urls.has(p.fid)) urls.set(p.fid, URL.createObjectURL(new Blob([files[i].data], { type: files[i].type })));
    const u = urls.get(p.fid);
    const im = el.querySelector(`[data-img="${CSS.escape(p.fid)}"]`); if (im) im.src = u;
    const a = el.querySelector(`[data-fid="${CSS.escape(p.fid)}"]`); if (a) a.href = u;
    if (pdf) { const o = el.querySelector('#dOpen'); if (o) o.href = u; }
  });

  const on = (sel, f) => { const b = el.querySelector(sel); if (b) b.addEventListener('click', f); };
  on('#dBack', back);
  if (ro) return;
  on('#dAi', () => ctx.go('settings'));
  on('#dSend', () => send(ctx, v.id, d.id, files));
  on('#dRedo', () => confirmBox(ctx, 'Read the document again? Your checked summary is replaced by a new AI draft.', 'Read again', () => { closeSheet(); send(ctx, v.id, d.id, files); }));
  on('#dName', () => rename(ctx, v, d));
  on('#dEdit', () => edit(ctx, v, d));
  on('#dOk', () => confirmDoc(ctx, v, d, add, !!(el.querySelector('#dGrow') || {}).checked));
  on('#dDel', () => confirmBox(ctx, 'Delete this document and its file on this phone?', 'Delete', () => {
    const cur = ctx.store.get(v.id) || v;
    back();
    ctx.save(() => ctx.store.batch({ put: [{ ...cur, docs: docsOf(cur).filter(x => x.id !== d.id) }], dropFiles: d.pages.map(p => p.fid) }), 'Document deleted');
  }));
}

export function summaryHtml(s) {
  if (!s) return '';
  if (isEmptySummary(s)) return '<div class="box"><p>Nothing about measurements, instructions or medicines was found in this document.</p></div>';
  const q = x => (x ? `<span class="quote">“${esc(x)}”</span>` : '');
  const sec = (title, items) => (items ? `<div class="box sumbox"><h3>${title}</h3>${items}</div>` : '');
  return sec('Measurements', s.measurements.map(m => `<div class="si2"><div class="row"><b>${esc(m.label || m.kind)}</b><span class="mv">${esc(m.value)}${m.unit ? ` ${esc(m.unit)}` : ''}</span></div>${q(m.quote)}</div>`).join(''))
    + sec("Doctor's instructions", s.instructions.map(x => `<div class="si2"><b>${esc(x.text)}</b>${q(x.quote)}</div>`).join(''))
    + sec('Medicines', s.medicines.map(x => `<div class="si2"><b>${esc(x.name)}${x.dose ? ` · ${esc(x.dose)}` : ''}</b>${x.how || x.duration ? `<small>${esc([x.how, x.duration].filter(Boolean).join(' · '))}</small>` : ''}${q(x.quote)}</div>`).join(''))
    + sec('Unclear', s.unclear.map(x => `<div class="si2"><small>${esc(x)}</small></div>`).join(''));
}

async function send(ctx, vid, did, files) {
  if (working.has(did)) return;
  working.add(did); ctx.refresh();
  let patch;
  try {
    const pages = files.map(f => ({ mime: f.type, b64: b64(f.data) }));
    const summary = await summariseDoc(pages);
    patch = { status: 'draft', summary, at: Date.now(), err: '' };
  } catch (err) { // shown to the parent on the document
    patch = { status: 'failed', err: String(err && err.message || err).slice(0, 200) };
  }
  working.delete(did);
  const v = ctx.store.get(vid);
  if (!v) return;
  const docs = docsOf(v).map(x => (x.id === did ? { ...x, ...patch } : x));
  ctx.save(() => ctx.store.put({ ...v, docs }), patch.status === 'draft' ? 'Summary ready · check it' : 'Could not summarise · the file is saved');
}

function confirmDoc(ctx, v0, d, add, grow) {
  const v = ctx.store.get(v0.id) || v0;
  const docs = docsOf(v).map(x => (x.id === d.id ? { ...x, status: 'checked' } : x));
  let next = { ...v, docs };
  let newM = null;
  if (grow && Object.keys(add).length) {
    next = { ...next, meas: { ...visitMeas(ctx.store.all(), v), ...add }, inGrowth: true };
    newM = growthEntry(next);
  }
  ctx.save(() => ctx.store.batch({ put: newM ? [next, newM] : [next] }), `Summary saved${newM ? ' · added to Growth' : ''}`, true);
}

function rename(ctx, v, d) {
  const s = sheet(`<div class="sh"><h2>Rename</h2><button data-close>Cancel</button></div>
    <input type="text" id="nm" maxlength="80" autocomplete="off" value="${esc(d.name)}" aria-label="Document name">
    <button class="save" id="ok">Save</button>`, 'k-med');
  s.querySelector('#ok').addEventListener('click', () => {
    const name = s.querySelector('#nm').value.trim() || 'Document';
    const cur = ctx.store.get(v.id) || v;
    ctx.save(() => ctx.store.put({ ...cur, docs: docsOf(cur).map(x => (x.id === d.id ? { ...x, name } : x)) }), 'Renamed', () => ctx.store.put(cur));
  });
}

// Edit: one line per item. A line left as it was keeps the doctor's words next to it.
function edit(ctx, v, d) {
  openSummaryEdit(d.summary, summary => {
    const cur = ctx.store.get(v.id) || v;
    ctx.save(() => ctx.store.put({ ...cur, docs: docsOf(cur).map(x => (x.id === d.id ? { ...x, summary } : x)) }), 'Summary changed', () => ctx.store.put(cur));
  });
}

export function openSummaryEdit(s0, onSave) {
  const medLine = m => [m.name, m.dose, m.how, m.duration].filter(Boolean).join(' · ');
  const s = sheet(`<div class="sh"><h2>Edit summary</h2><button data-close>Cancel</button></div>
    <p class="hint left">One item per line. Lines you change lose the quote from the original.</p>
    <div class="lab">Doctor's instructions</div><textarea id="eI" rows="5">${esc(s0.instructions.map(x => x.text).join('\n'))}</textarea>
    <div class="lab">Medicines</div><textarea id="eM" rows="4">${esc(s0.medicines.map(medLine).join('\n'))}</textarea>
    <div class="lab">Unclear</div><textarea id="eU" rows="2">${esc(s0.unclear.join('\n'))}</textarea>
    <p class="hint left">Measurements are changed in the visit summary.</p>
    <button class="save" id="ok">Save</button>`, 'k-med');
  const lines = id => s.querySelector(id).value.split('\n').map(x => x.trim()).filter(Boolean);
  s.querySelector('#ok').addEventListener('click', () => {
    const keepI = new Map(s0.instructions.map(x => [x.text, x])), keepM = new Map(s0.medicines.map(m => [medLine(m), m]));
    onSave(cleanSummary({
      language: s0.lang, measurements: s0.measurements,
      instructions: lines('#eI').map(t => keepI.get(t) || { text: t, quote: '' }),
      medicines: lines('#eM').map(t => keepM.get(t) || { name: t, dose: '', how: '', duration: '', quote: '' }),
      unclear: lines('#eU'),
    }));
  });
}

export function confirmBox(ctx, text, yes, fn) {
  const layer = document.querySelector('#layer');
  layer.innerHTML = `<div class="veil top"><div class="dlg" role="alertdialog" aria-modal="true"><p>${esc(text)}</p>
    <div class="row2"><button id="no">Keep</button><button class="danger" id="yes">${esc(yes)}</button></div></div></div>`;
  layer.querySelector('#no').addEventListener('click', closeSheet);
  layer.querySelector('#yes').addEventListener('click', fn);
}

// For printing a visit: only summaries the parent checked.
export function printDocs(v) {
  const ds = docsOf(v).filter(d => d.status === 'checked' && d.summary);
  return ds.map(d => `<h3>${esc(d.name)} (document summary, checked)</h3>${summaryHtml(d.summary)}`).join('');
}

// ---------- Settings › AI help ----------
export function openAiSettings(ctx) {
  const s = aiSettings();
  if (aiSuspended) return openSuspended(ctx, s);
  if (!s.on || !s.key) return openTurnOn(ctx);
  const v = sheet(`<div class="sh"><h2>AI help</h2><button data-close>Done</button></div>
    <div class="set">
      <div class="si"><span>Status<small>Only after you tap “Send and summarise”</small></span><span class="v">On</span></div>
      <div class="si"><span>OpenAI key<small>This phone only. Not in backups, not synced.</small></span><span class="v">${esc(maskKey(s.key))}</span></div>
      <div class="si"><span>Last check</span><span class="v" id="chk">${s.checked ? `${s.checked.ok ? 'Works' : 'Not working'} · ${fmtDate(s.checked.at).slice(0, 5)}` : 'Not checked'}</span></div>
      <div class="si"><span>This month</span><span class="v">${usesThisMonth(Date.now())} ${usesThisMonth(Date.now()) === 1 ? 'document' : 'documents'} · ${minutesThisMonth(Date.now())} min recorded</span></div>
    </div>
    <p class="err" id="err" hidden></p>
    <button class="btn" id="test">Test key</button>
    <button class="btn" id="chg">Change key</button>
    <button class="del" id="off">Turn off and remove the key</button>
    <p class="hint">${AI_NOTE}</p>`, 'k-med');
  const err = m => { const p = v.querySelector('#err'); p.textContent = m; p.hidden = !m; };
  v.querySelector('#test').addEventListener('click', async e => {
    err(''); e.target.disabled = true; e.target.textContent = 'Checking…';
    try { await testKey(); v.querySelector('#chk').textContent = `Works · ${fmtDate(Date.now()).slice(0, 5)}`; }
    catch (x) { err(x.message); v.querySelector('#chk').textContent = 'Not working'; }
    e.target.disabled = false; e.target.textContent = 'Test key';
  });
  v.querySelector('#chg').addEventListener('click', () => openTurnOn(ctx, true));
  v.querySelector('#off').addEventListener('click', () => {
    try { setAi({ on: false, key: '', checked: null }); } catch (x) { return err(x.message); }
    closeSheet(); ctx.toast('AI help off · key removed from this phone'); ctx.refresh();
  });
}

function openSuspended(ctx, s) {
  const v = sheet(`<div class="sh"><h2>AI assistance</h2><button data-close>Done</button></div>
    <p>AI assistance and new visit recordings are suspended in this version. Leo cannot send anything to an AI service.</p>
    <p>Documents, recordings, transcripts and summaries you already have stay readable, with their “AI draft” or “Checked” mark.</p>
    ${s.key ? `<div class="warnbox"><b>An OpenAI key is still saved on this phone</b> (${esc(maskKey(s.key))}). It is not used. Remove it here, then also delete it at platform.openai.com.</div><button class="del" id="rmKey">Remove saved OpenAI key</button><p class="err" id="err" hidden></p>` : ''}`, 'k-med');
  const b = v.querySelector('#rmKey');
  if (b) b.addEventListener('click', () => {
    try { setAi({ on: false, key: '', checked: null }); } catch (x) { const p = v.querySelector('#err'); p.textContent = x.message; p.hidden = false; return; }
    closeSheet(); ctx.toast('OpenAI key removed from this phone'); ctx.refresh();
  });
}

function openTurnOn(ctx, change = false) {
  const v = sheet(`<div class="sh"><h2>${change ? 'Change key' : 'Turn on AI help?'}</h2><button data-close>Cancel</button></div>
    ${change ? '' : `<div class="warnbox"><b>Leo's health data leaves this phone.</b> Documents and recordings you choose are sent over the internet to OpenAI, using your own key.</div>
    <ul class="bul">
      <li>Only what you pick is sent, after you tap <b>Send and summarise</b> or <b>Transcribe</b>. Nothing is sent in the background.</li>
      <li>The AI only summarises what the doctor wrote or said. It does not give advice.</li>
      <li>AI can make mistakes. Always check against the original.</li>
      <li>OpenAI bills your key. Ali uses a separate key on Ali's phone.</li>
    </ul>
    <label class="gl"><input type="checkbox" id="agree"><span>I understand that the documents and recordings I send leave this phone.</span></label>`}
    <div class="lab">Your OpenAI API key</div><input type="password" id="key" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-…" aria-label="OpenAI API key">
    <p class="hint left">Create it at platform.openai.com → API keys. It stays on this phone only.</p>
    <p class="err" id="err" hidden></p>
    <button class="save" id="on">${change ? 'Check and save' : 'Check key and turn on'}</button>`, 'k-med');
  const err = m => { const p = v.querySelector('#err'); p.textContent = m; p.hidden = !m; };
  v.querySelector('#on').addEventListener('click', async e => {
    err('');
    const agree = v.querySelector('#agree'), key = v.querySelector('#key').value.trim();
    if (agree && !agree.checked) return err('Please tick the box first.');
    if (!keyLooksRight(key)) return err('This does not look like an OpenAI key (it starts with sk-).');
    e.target.disabled = true; e.target.textContent = 'Checking the key…';
    try {
      await testKey(key);
      setAi({ on: true, key, consent: aiSettings().consent || Date.now(), checked: { at: Date.now(), ok: true } });
      v.querySelector('#key').value = '';
      closeSheet(); ctx.toast(change ? 'Key changed · works' : 'AI help on · key works'); ctx.refresh();
    } catch (x) {
      err(x.message);
      e.target.disabled = false; e.target.textContent = change ? 'Check and save' : 'Check key and turn on';
    }
  });
}
