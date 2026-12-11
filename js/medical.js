// Medical screen: visits from booking to summary. One visit = one entry (type 'visit'); its id never changes,
// so changing the date, finishing the summary or cancelling never makes a second copy.
// Views inside the tab: list, visit, summary (form after the visit), report (summary for the doctor).
// Everything typed goes through esc(). Nothing here gives advice or judges numbers (invariant 7).
import { fmtDate, fmtTime, fmtDur, weekday, MIN } from './calc.js';
import { KEYS, fmtKey, fmtG, parseNum, LIMITS, dVal, ageText } from './growth-calc.js';
import {
  upcoming, past, whenText, pastLabel, moveTarget, moveQuestion, growthEntry, visitMeas, measureId,
  report, periodFrom, ranges, ics, icsName, localZone,
} from './medical-calc.js';
import { esc, roBanner, bindRo } from './views.js';
import { sheet, closeSheet, parseLocal } from './sheets.js';
import { docsSection, bindDocs, renderDoc, localFiles, printDocs } from './docs.js';
import { recSection, bindRecs, renderRec, localAudio, printRecs } from './rec.js';

const DISC = '<p class="disc">Private log only. Not a substitute for medical advice.</p>';
const LABEL = { weightG: 'Weight', lengthCm: 'Length', headCm: 'Head' };
let view = { name: 'list', id: null };
let form = null;          // summary form being typed (kept across redraws, e.g. a sync update)
let period = 7, custom = null; // report period: 7 / 14 / 30 days or { from, to } day values
let showSaved = true;     // report view: show the saved copy first, if there is one
let docId = null;         // document open inside the visit (view 'doc')
let recId = null;         // recording open inside the visit (view 'rec')
const haveAudio = new Map(); // visit id -> ids of its recordings whose audio is on this phone
const haveFiles = new Map(); // visit id -> ids of its documents whose files are on this phone ('' = not checked yet)

export function showVisit(id) { view = { name: id ? 'visit' : 'list', id }; form = null; docId = null; }
const go = (ctx, name, id = view.id) => { view = { name, id }; ctx.refresh(); const s = document.querySelector('#medical'); if (s) s.scrollTop = 0; };
const qid = ctx => ctx.store.newId();
const longDate = t => `${weekday(t).slice(0, 3)} ${fmtDate(t)} · ${fmtTime(t)}`;

export function renderMedical(el, ctx, now) {
  const v = view.id ? ctx.store.get(view.id) : null;
  if (view.name !== 'list' && (!v || v.type !== 'visit')) view = { name: 'list', id: null };
  if (view.name === 'visit') return renderVisit(el, ctx, v, now);
  if (view.name === 'summary') return renderSummary(el, ctx, v, now);
  if (view.name === 'report') return renderReport(el, ctx, v, now);
  if (view.name === 'doc') return renderDoc(el, ctx, v, docId, () => go(ctx, 'visit'));
  if (view.name === 'rec') return renderRec(el, ctx, v, recId, () => go(ctx, 'visit'));
  renderList(el, ctx, now);
}

// ---------- list ----------
function row(v, now, up) {
  const lab = up ? whenText(v.start, now) : pastLabel(v);
  const sub = [v.doctor, up && v.questions.length ? `${v.questions.length} ${v.questions.length === 1 ? 'question' : 'questions'} ready` : '',
    !up && v.status === 'done' && v.meas.weightG ? fmtG(v.meas.weightG) : '',
    !up && v.todos.some(t => !t.done) ? `${v.todos.filter(t => !t.done).length} to-do open` : ''].filter(Boolean).join(' · ');
  return `<button class="vis${up ? '' : ' past'}" data-vid="${esc(v.id)}">${lab ? `<span class="pill${v.status === 'draft' || (!up && v.status === 'planned') ? ' dr' : v.status === 'cancelled' ? ' cx' : ''}">${esc(lab)}</span>` : ''}<b>${esc(v.title)}</b><span class="w">${longDate(v.start)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
}

function renderList(el, ctx, now) {
  const all = ctx.store.all(), ro = ctx.store.readOnly;
  const up = upcoming(all, now), ps = past(all, now);
  el.innerHTML = `${roBanner(ctx)}
  <div class="top"><h1>Medical</h1>${ro ? '' : '<button class="add k-med" id="vAdd">+ Add</button>'}</div>
  <p class="date">Visits and appointments</p>
  <h2 class="gh2">Upcoming</h2>
  ${up.length ? up.map(v => row(v, now, true)).join('') : '<div class="empty">No visits booked.</div>'}
  <h2 class="gh2">Past visits</h2>
  ${ps.length ? ps.map(v => row(v, now, false)).join('') : '<div class="empty">No past visits yet.</div>'}
  ${ps.length || up.length ? '<button class="btn" id="vPrintAll">Print all visits or save as PDF</button>' : ''}
  ${DISC}`;
  bindRo(el, ctx);
  el.querySelectorAll('[data-vid]').forEach(b => b.addEventListener('click', () => go(ctx, 'visit', b.dataset.vid)));
  const pa = el.querySelector('#vPrintAll');
  if (pa) pa.addEventListener('click', () => printHtml(`<h1>Leo · medical visits</h1>${[...up.slice().reverse(), ...ps].map(v => printVisit(ctx, v, now)).join('')}`));
  if (!ro) el.querySelector('#vAdd').addEventListener('click', () => openVisitSheet(ctx));
}

// ---------- one visit ----------
function renderVisit(el, ctx, v, now) {
  const all = ctx.store.all(), ro = ctx.store.readOnly;
  const ahead = v.status === 'planned' && upcoming(all, now).some(x => x.id === v.id);
  const parent = v.followOf ? ctx.store.get(v.followOf) : null;
  const follows = all.filter(x => x.type === 'visit' && x.followOf === v.id).sort((a, b) => a.start - b.start);
  const target = moveTarget(all, v);
  const m = visitMeas(all, v);
  const status = v.status === 'cancelled' ? ' · cancelled' : ahead ? ` · ${whenText(v.start, now)}` : v.status === 'draft' ? ' · summary draft' : '';
  const qs = v.questions.map(q => `<div class="q2"><input type="checkbox" data-q="${esc(q.id)}" ${q.done ? 'checked' : ''} ${ro ? 'disabled' : ''} aria-label="Discussed: ${esc(q.text)}">
    <div><p>${esc(q.text)}</p>${q.answer ? `<div class="a">${esc(q.answer)}</div>` : ''}${!ahead && !q.done && !ro ? (target ? `<button class="lk" data-move="${esc(q.id)}">Move to ${esc(target.title)} · ${fmtDate(target.start).slice(0, 5)} →</button>` : '<small>Not discussed</small>') : ''}${ahead && !ro ? `<button class="lk sm" data-qedit="${esc(q.id)}">Edit</button>` : ''}</div></div>`).join('');
  const todos = v.todos.map(t => `<div class="q2"><input type="checkbox" data-t="${esc(t.id)}" ${t.done ? 'checked' : ''} ${ro ? 'disabled' : ''} aria-label="Done: ${esc(t.text)}"><p>${esc(t.text)}</p></div>`).join('');
  const meas = KEYS.some(k => m[k] != null)
    ? `<div class="tiles t3">${KEYS.map(k => `<div class="tile"><div class="t">${LABEL[k]}</div><div class="n sm${m[k] == null ? ' na' : ''}">${m[k] == null ? '–' : fmtKey(k, m[k])}</div></div>`).join('')}</div>${v.inGrowth ? '<p class="foot">In Growth · linked to this visit</p>' : ''}` : '';

  el.innerHTML = `${roBanner(ctx)}
  <button class="back k-med" id="vBack">‹ Medical</button>
  <div class="top"><h1>${esc(v.title)}</h1>${ro ? '' : '<button class="lk" id="vEdit">Edit</button>'}</div>
  <p class="date">${longDate(v.start)}${status}</p>
  ${v.doctor || v.place ? `<dl class="kv">${v.doctor ? `<dt>Doctor</dt><dd>${esc(v.doctor)}</dd>` : ''}${v.place ? `<dt>Place</dt><dd>${esc(v.place)}</dd>` : ''}</dl>` : ''}
  ${parent ? `<button class="lk" data-vid="${esc(parent.id)}">Follow-up of ${esc(parent.title)} · ${fmtDate(parent.start)}</button>` : ''}
  ${!ahead ? meas : ''}
  ${!ahead && v.said ? `<div class="box"><h3>What the doctor said</h3><p class="pre">${esc(v.said)}</p></div>` : ''}
  ${docsSection(ctx, v, d => { const h = haveFiles.get(v.id); return !h || h.has(d.id); })}
  ${recSection(ctx, v, r => { const h = haveAudio.get(v.id); return !h || h.has(r.id); })}
  <h2 class="gh2">${ahead ? 'Questions to ask' : 'Questions'}</h2>
  ${qs ? `<div class="ql">${qs}</div>` : `<div class="empty">${ahead ? 'No questions yet.' : 'No questions.'}</div>`}
  ${ahead && !ro ? '<button class="lk" id="qAdd">+ Add a question</button>' : ''}
  ${!ahead && v.todos.length ? `<h2 class="gh2">To do</h2><div class="ql">${todos}</div>` : ''}
  ${follows.length ? `<h2 class="gh2">Next visit</h2>${follows.map(f => row(f, now, f.status === 'planned' && f.start >= now)).join('')}` : ''}
  ${ahead ? `<h2 class="gh2">Prepare</h2>
    <button class="btn" id="vReport">Summary for the doctor<small>${v.report ? `Saved ${fmtDate(v.report.made)} · ${v.report.days} days` : 'Feeds, sleep, diapers, spit-ups, weight · last 7 / 14 / 30 days'}</small></button>
    ${ro ? '' : '<button class="btn" id="vCal">Add to Calendar<small>Your iPhone Calendar reminds you 1 day and 2 hours before</small></button>'}` : ''}
  ${!ro && ahead ? `<h2 class="gh2">After the visit</h2><button class="btn pri" id="vDone">Visit done · write summary</button>
    <div class="row2 mt"><button id="vMove">Change date</button><button id="vCancel">Cancel visit</button></div>` : ''}
  ${!ro && !ahead && v.status !== 'cancelled' ? `<button class="btn pri" id="vDone">${v.status === 'done' ? 'Edit summary' : 'Write summary'}</button>` : ''}
  ${!ahead && v.report ? '<button class="btn" id="vReport">Summary for the doctor<small>Saved copy</small></button>' : ''}
  ${!ro && !ahead && v.status !== 'cancelled' ? '<button class="btn" id="vFollow">+ Book follow-up visit</button>' : ''}
  ${!ro && v.status === 'cancelled' ? '<button class="btn" id="vUncancel">Not cancelled after all</button>' : ''}
  <button class="btn" id="vPrint">Print or save as PDF</button>
  ${ro ? '' : '<button class="del" id="vDel">Delete visit…</button>'}
  ${DISC}`;
  bindRo(el, ctx);
  const on = (s, f) => { const b = el.querySelector(s); if (b) b.addEventListener('click', f); };
  on('#vBack', () => go(ctx, 'list', null));
  el.querySelectorAll('[data-vid]').forEach(b => b.addEventListener('click', () => go(ctx, 'visit', b.dataset.vid)));
  on('#vReport', () => { showSaved = true; go(ctx, 'report'); });
  on('#vPrint', () => printHtml(printVisit(ctx, v, now)));
  bindDocs(el, ctx, v, id => { docId = id; go(ctx, 'doc'); });
  bindRecs(el, ctx, v, id => { recId = id; go(ctx, 'rec'); });
  if ((v.recs || []).length) localAudio(ctx, v).then(have => {
    const old = haveAudio.get(v.id), same = old && old.size === have.size && [...have].every(x => old.has(x));
    haveAudio.set(v.id, have);
    if (!same && (old || have.size !== v.recs.length) && view.name === 'visit' && view.id === v.id) ctx.refresh();
  }).catch(err => console.error(err));
  // Which documents have their file on this phone (files are not synced): redraw once if the answer changed.
  if ((v.docs || []).length) localFiles(ctx, v).then(have => {
    const old = haveFiles.get(v.id), same = old && old.size === have.size && [...have].every(x => old.has(x));
    haveFiles.set(v.id, have);
    if (!same && (!old ? have.size !== v.docs.length : true) && view.name === 'visit' && view.id === v.id) ctx.refresh();
  }).catch(err => console.error(err));
  if (ro) return;
  const put = (next, msg) => ctx.save(() => ctx.store.put(next), msg, () => ctx.store.put(v));
  el.querySelectorAll('[data-q]').forEach(c => c.addEventListener('change', () =>
    put({ ...v, questions: v.questions.map(q => (q.id === c.dataset.q ? { ...q, done: c.checked } : q)) }, c.checked ? 'Marked as discussed' : 'Marked as not discussed')));
  el.querySelectorAll('[data-t]').forEach(c => c.addEventListener('change', () =>
    put({ ...v, todos: v.todos.map(t => (t.id === c.dataset.t ? { ...t, done: c.checked } : t)) }, c.checked ? 'To-do done' : 'To-do open again')));
  el.querySelectorAll('[data-move]').forEach(b => b.addEventListener('click', () => doMove(ctx, v, target, b.dataset.move)));
  el.querySelectorAll('[data-qedit]').forEach(b => b.addEventListener('click', () => openQuestion(ctx, v, b.dataset.qedit)));
  on('#qAdd', () => openQuestion(ctx, v));
  on('#vEdit', () => openVisitSheet(ctx, v));
  on('#vMove', () => openVisitSheet(ctx, v));
  on('#vCal', () => openCalendar(ctx, v));
  on('#vDone', () => { form = null; go(ctx, 'summary'); });
  on('#vFollow', () => openVisitSheet(ctx, null, v));
  on('#vCancel', () => confirm(ctx, 'Cancel this visit? It stays in Past visits as cancelled.', 'Cancel visit', () => put({ ...v, status: 'cancelled' }, 'Visit cancelled')));
  on('#vUncancel', () => openVisitSheet(ctx, { ...v, status: 'planned' }));
  on('#vDel', () => confirm(ctx, `Delete this visit?${v.inGrowth ? ' Its measurement stays in Growth.' : ''}`, 'Delete', () => {
    view = { name: 'list', id: null };
    ctx.save(() => ctx.store.remove(v.id), 'Visit deleted', () => ctx.store.add(v));
  }));
}

function doMove(ctx, v, target, id) {
  const r = moveQuestion(v, target, id);
  if (!r) return;
  ctx.save(async () => { await ctx.store.put(r.to); await ctx.store.put(r.from); }, `Question moved to ${fmtDate(target.start).slice(0, 5)}`,
    async () => { await ctx.store.put(target); await ctx.store.put(v); });
}

// ---------- new / edit visit (sheet) ----------
// v = visit to edit (or null for new). after = the visit this one follows up (new follow-up).
function openVisitSheet(ctx, v = null, after = null) {
  const now = ctx.now();
  let when = v ? null : 'up';
  const start = v ? v.start : null;
  const sheetV = sheet(`<div class="sh"><h2>${v ? (v.status === 'planned' ? 'Visit details' : 'Edit visit') : after ? 'Follow-up visit' : 'New visit'}</h2><button data-close>Cancel</button></div>
    ${v || after ? '' : '<div class="seg2" role="group"><button data-when="up" aria-pressed="true">Upcoming</button><button data-when="past" aria-pressed="false">Already happened</button></div>'}
    <div class="lab">What for</div><input type="text" id="vT" maxlength="120" autocomplete="off" placeholder="e.g. Check-up, vaccination" value="${esc(v ? v.title : after ? after.title : '')}">
    <div class="lab">Date and time</div><div class="dt"><input type="date" id="vD" value="${start ? dVal(start) : ''}" aria-label="Date"><input type="time" id="vH" value="${start ? fmtTime(start) : ''}" aria-label="Time"></div>
    <details ${v && (v.doctor || v.place) ? 'open' : ''}><summary>Doctor and place (optional)</summary><div>
      <div class="lab">Doctor</div><input type="text" id="vDr" maxlength="120" autocomplete="off" value="${esc(v ? v.doctor : after ? after.doctor : '')}">
      <div class="lab">Place</div><input type="text" id="vPl" maxlength="200" autocomplete="off" value="${esc(v ? v.place : after ? after.place : '')}"></div></details>
    ${v ? '' : `<details><summary>Questions to ask (optional)</summary><div><textarea id="vQ" rows="3" placeholder="One question per line"></textarea></div></details>`}
    <p class="err" id="err" hidden></p>
    <button class="save" id="vSave">Save</button>`, 'k-med');
  const err = m => { const p = sheetV.querySelector('#err'); p.textContent = m; p.hidden = false; };
  sheetV.querySelectorAll('[data-when]').forEach(b => b.addEventListener('click', () => {
    when = b.dataset.when;
    sheetV.querySelectorAll('[data-when]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }));
  sheetV.querySelector('#vSave').addEventListener('click', () => {
    const title = sheetV.querySelector('#vT').value.trim();
    if (!title) return err('Please say what the visit is for.');
    const t = parseLocal(sheetV.querySelector('#vD').value, sheetV.querySelector('#vH').value);
    if (t == null) return err('Please enter a date and a time.');
    if (when === 'up' && t < now - 5 * MIN) return err('This time has passed. Choose “Already happened”.');
    if (when === 'past' && t > now) return err('This time is in the future. Choose “Upcoming”.');
    const doctor = sheetV.querySelector('#vDr').value.trim(), place = sheetV.querySelector('#vPl').value.trim();
    sheetV.querySelector('#vSave').disabled = true; // one tap = one visit
    if (v) {
      const old = ctx.store.get(v.id) || v;
      const next = { ...old, title, start: t, tz: localZone(), doctor, place, status: v.status };
      const moved = old.start !== t ? ` · ${fmtDate(t).slice(0, 5)} ${fmtTime(t)}` : '';
      return ctx.save(() => ctx.store.put(next), `Visit saved${moved}`, () => ctx.store.put(old));
    }
    const qs = (sheetV.querySelector('#vQ').value || '').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 60)
      .map(text => ({ id: qid(ctx), text: text.slice(0, 300), done: false, answer: '' }));
    const e = {
      id: ctx.store.newId(), type: 'visit', start: t, tz: localZone(), status: when === 'past' ? 'draft' : 'planned',
      title, doctor, place, said: '', questions: qs, todos: [], meas: {}, inGrowth: false,
      followOf: after ? after.id : null, report: null, created: now, note: '',
    };
    view = when === 'past' ? { name: 'summary', id: e.id } : { name: 'visit', id: e.id };
    form = null;
    ctx.save(() => ctx.store.add(e), when === 'past' ? 'Visit saved · add the summary' : `Visit saved · ${whenText(t, now)}`, () => ctx.store.remove(e.id));
  });
}

function openQuestion(ctx, v, id = null) {
  const q = id ? v.questions.find(x => x.id === id) : null;
  const s = sheet(`<div class="sh"><h2>${q ? 'Edit question' : 'New question'}</h2><button data-close>Cancel</button></div>
    <textarea id="qT" rows="3" maxlength="300" placeholder="What do you want to ask?">${esc(q ? q.text : '')}</textarea>
    <p class="err" id="err" hidden></p>
    <button class="save" id="qSave">Save</button>${q ? '<button class="del" id="qDel">Delete question</button>' : ''}`, 'k-med');
  s.querySelector('#qSave').addEventListener('click', () => {
    const text = s.querySelector('#qT').value.trim();
    if (!text) { const p = s.querySelector('#err'); p.textContent = 'Please type the question.'; p.hidden = false; return; }
    const questions = q ? v.questions.map(x => (x.id === q.id ? { ...x, text } : x)) : [...v.questions, { id: qid(ctx), text, done: false, answer: '' }];
    ctx.save(() => ctx.store.put({ ...v, questions }), q ? 'Question saved' : 'Question added', () => ctx.store.put(v));
  });
  const d = s.querySelector('#qDel');
  if (d) d.addEventListener('click', () => ctx.save(() => ctx.store.put({ ...v, questions: v.questions.filter(x => x.id !== q.id) }), 'Question deleted', () => ctx.store.put(v)));
}

function confirm(ctx, text, yes, fn) {
  const layer = document.querySelector('#layer');
  layer.innerHTML = `<div class="veil top"><div class="dlg" role="alertdialog" aria-modal="true"><p>${esc(text)}</p>
    <div class="row2"><button id="no">Keep</button><button class="danger" id="yes">${esc(yes)}</button></div></div></div>`;
  layer.querySelector('#no').addEventListener('click', closeSheet);
  layer.querySelector('#yes').addEventListener('click', fn);
}

// ---------- calendar ----------
function openCalendar(ctx, v) {
  const file = new File([ics(v, Date.now())], icsName(v), { type: 'text/calendar' });
  const s = sheet(`<div class="sh"><h2>Add to Calendar</h2><button data-close>Close</button></div>
    <p>A calendar file for <b>${esc(v.title)}</b> on ${longDate(v.start)}, with alerts 1 day and 2 hours before. Your Calendar sends the alerts, even when Leo is closed.</p>
    <button class="save" id="cOpen">Open in Calendar</button>
    <button class="btn" id="cShare">Share the file…<small>If nothing opened: Save to Files, then tap the file and Add</small></button>
    <p class="hint">Leo itself does not send notifications. If you change the date later, add it to Calendar again.</p>`, 'k-med');
  s.querySelector('#cOpen').addEventListener('click', () => {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url; a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  s.querySelector('#cShare').addEventListener('click', async () => {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: v.title }); } catch (e) { if (!e || e.name !== 'AbortError') ctx.toast('Could not share the file.'); }
    } else ctx.toast('Sharing files is not available here. Use Open in Calendar.');
  });
}

// ---------- summary after the visit ----------
function startForm(ctx, v) {
  const m = visitMeas(ctx.store.all(), v);
  return {
    id: v.id, said: v.said, doctor: v.doctor, place: v.place,
    meas: Object.fromEntries(KEYS.map(k => [k, m[k] != null ? String(m[k]).replace('.', ',') : ''])),
    inGrowth: v.status === 'planned' || v.status === 'draft' && !v.meas.weightG && !v.meas.lengthCm && !v.meas.headCm ? true : v.inGrowth,
    questions: v.questions.map(q => ({ ...q })), todos: v.todos.map(t => ({ ...t })),
  };
}

function renderSummary(el, ctx, v, now) {
  if (ctx.store.readOnly) { view.name = 'visit'; return renderVisit(el, ctx, v, now); }
  if (!form || form.id !== v.id) form = startForm(ctx, v);
  const target = moveTarget(ctx.store.all(), v);
  const unit = k => (k === 'weightG' ? 'g' : 'cm');
  el.innerHTML = `<button class="back k-med" id="fBack">‹ ${esc(v.title)}</button>
  <h1>Visit summary</h1>
  <p class="date">${esc(v.title)} · ${longDate(v.start)}</p>
  <h2 class="gh2">Measured at the visit</h2>
  <div class="meas">${KEYS.map(k => `<label>${LABEL[k]} ${unit(k)}<input data-m="${k}" inputmode="${k === 'weightG' ? 'numeric' : 'decimal'}" autocomplete="off" value="${esc(form.meas[k])}" placeholder="–"></label>`).join('')}</div>
  <label class="gl"><input type="checkbox" id="fGrow" ${form.inGrowth ? 'checked' : ''}><span>Also add to <b>Growth</b><small>One measurement, linked to this visit. It never doubles; untick to take it out of Growth.</small></span></label>
  <h2 class="gh2">Your questions</h2>
  <div class="ql">${form.questions.map((q, i) => `<div class="q2"><input type="checkbox" data-qd="${i}" ${q.done ? 'checked' : ''} aria-label="Discussed">
    <div><input type="text" class="qt" data-qt="${i}" maxlength="300" value="${esc(q.text)}" aria-label="Question">
    <textarea data-qa="${i}" rows="2" maxlength="1000" placeholder="Answer, in your words">${esc(q.answer)}</textarea>
    ${!q.done && target && v.questions.some(x => x.id === q.id) ? `<button class="lk" data-fmove="${esc(q.id)}">Move to ${esc(target.title)} · ${fmtDate(target.start).slice(0, 5)} →</button>` : ''}</div></div>`).join('')}</div>
  <button class="lk" id="fQAdd">+ Add a question</button>
  <h2 class="gh2">What the doctor said</h2>
  <textarea id="fSaid" rows="4" maxlength="4000" placeholder="In your own words">${esc(form.said)}</textarea>
  <h2 class="gh2">To do</h2>
  <div class="ql">${form.todos.map((t, i) => `<div class="q2"><input type="checkbox" data-td="${i}" ${t.done ? 'checked' : ''} aria-label="Done"><input type="text" class="qt" data-tt="${i}" maxlength="300" value="${esc(t.text)}" aria-label="To-do"></div>`).join('')}</div>
  <button class="lk" id="fTAdd">+ Add a to-do</button>
  <details><summary>Doctor and place</summary><div>
    <div class="lab">Doctor</div><input type="text" id="fDr" maxlength="120" value="${esc(form.doctor)}">
    <div class="lab">Place</div><input type="text" id="fPl" maxlength="200" value="${esc(form.place)}"></div></details>
  <p class="err" id="err" hidden></p>
  <button class="btn pri" id="fDone">Finish</button>
  <button class="btn" id="fDraft">Save as draft</button>
  <p class="foot">The same visit becomes a past visit. Nothing is copied, so there is never a second entry for it.</p>
  ${DISC}`;
  const $ = s => el.querySelector(s);
  // Keep typing in `form`, so a redraw never loses it.
  el.querySelectorAll('[data-m]').forEach(i => i.addEventListener('input', () => { form.meas[i.dataset.m] = i.value; }));
  $('#fGrow').addEventListener('change', e => { form.inGrowth = e.target.checked; });
  el.querySelectorAll('[data-qd]').forEach(c => c.addEventListener('change', () => { form.questions[c.dataset.qd].done = c.checked; renderSummary(el, ctx, v, now); }));
  el.querySelectorAll('[data-qt]').forEach(i => i.addEventListener('input', () => { form.questions[i.dataset.qt].text = i.value; }));
  el.querySelectorAll('[data-qa]').forEach(i => i.addEventListener('input', () => { form.questions[i.dataset.qa].answer = i.value; }));
  el.querySelectorAll('[data-td]').forEach(c => c.addEventListener('change', () => { form.todos[c.dataset.td].done = c.checked; }));
  el.querySelectorAll('[data-tt]').forEach(i => i.addEventListener('input', () => { form.todos[i.dataset.tt].text = i.value; }));
  $('#fSaid').addEventListener('input', e => { form.said = e.target.value; });
  $('#fDr').addEventListener('input', e => { form.doctor = e.target.value; });
  $('#fPl').addEventListener('input', e => { form.place = e.target.value; });
  $('#fQAdd').addEventListener('click', () => { form.questions.push({ id: qid(ctx), text: '', done: true, answer: '' }); renderSummary(el, ctx, v, now); });
  $('#fTAdd').addEventListener('click', () => { form.todos.push({ id: qid(ctx), text: '', done: false }); renderSummary(el, ctx, v, now); });
  $('#fBack').addEventListener('click', () => { form = null; go(ctx, 'visit'); });
  el.querySelectorAll('[data-fmove]').forEach(b => b.addEventListener('click', () => {
    form.questions = form.questions.filter(q => q.id !== b.dataset.fmove); // the rest of the form stays as typed
    doMove(ctx, ctx.store.get(v.id), target, b.dataset.fmove);
  }));
  $('#fDone').addEventListener('click', () => saveSummary(el, ctx, v, 'done'));
  $('#fDraft').addEventListener('click', () => saveSummary(el, ctx, v, 'draft'));
}

function saveSummary(el, ctx, v0, status) {
  const err = m => { const p = el.querySelector('#err'); p.textContent = m; p.hidden = false; };
  const meas = {};
  for (const k of KEYS) {
    const n = parseNum(form.meas[k]);
    if (n === null) continue;
    if (Number.isNaN(n)) return err('Check the number: use digits only, e.g. 4250 or 54,5.');
    if (n < LIMITS[k][0] || n > LIMITS[k][1]) return err(`Check the number: ${LABEL[k].toLowerCase()} should be between ${LIMITS[k][0]} and ${LIMITS[k][1]} ${k === 'weightG' ? 'g' : 'cm'}.`);
    meas[k] = k === 'weightG' ? Math.round(n) : Math.round(n * 10) / 10;
  }
  const v = ctx.store.get(v0.id) || v0; // newest copy (the other phone may have changed it)
  const next = {
    ...v, status, said: form.said.trim(), doctor: form.doctor.trim(), place: form.place.trim(), meas,
    inGrowth: form.inGrowth && Object.keys(meas).length > 0,
    questions: form.questions.filter(q => q.text.trim()).map(q => ({ ...q, text: q.text.trim(), answer: q.answer.trim() })),
    todos: form.todos.filter(t => t.text.trim()).map(t => ({ ...t, text: t.text.trim() })),
  };
  const oldM = ctx.store.get(measureId(v.id));
  const newM = growthEntry(next);
  form = null;
  view = { name: 'visit', id: v.id };
  ctx.save(async () => {
    await ctx.store.put(next);
    if (newM) await ctx.store.put(newM); else if (oldM) await ctx.store.remove(oldM.id);
  }, status === 'done' ? `Visit summary saved${newM ? ' · added to Growth' : ''}` : 'Draft saved', async () => {
    await ctx.store.put(v);
    if (oldM) await ctx.store.put(oldM); else if (newM) await ctx.store.remove(newM.id);
  });
}

// ---------- summary for the doctor ----------
const num = (x, d = 1) => (x == null ? '–' : (Math.round(x * 10 ** d) / 10 ** d).toFixed(d).replace(/\.0+$/, '').replace('.', ','));
const dayMonth = t => { const d = new Date(t); return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}`; };

function reportHtml(r, birth) {
  const x = r.rows;
  const none = '<span class="na">no data</span>';
  const tiles = r.logged ? `<div class="tiles">
    <div class="tile"><div class="t">Feeds per day</div><div class="n">${num(x.feeds)}</div><div class="d">${num(x.ml, 0)} ml a day${x.mlMin != null ? ` · ${x.mlMin === x.mlMax ? x.mlMin : `${x.mlMin}–${x.mlMax}`} ml each` : ''}</div></div>
    <div class="tile"><div class="t">Sleep per day</div><div class="n">${fmtDur(x.sleep, true)}</div><div class="d">${x.sleepLongest ? `longest ${fmtDur(x.sleepLongest, true)}` : 'no sleep logged'}</div></div>
    <div class="tile"><div class="t">Diapers per day</div><div class="n">${num(x.wee + x.poo)}</div><div class="d">wee ${num(x.wee)} · poo ${num(x.poo)}</div></div>
    <div class="tile"><div class="t">Spit-ups per day</div><div class="n">${num(x.spit)}</div><div class="d">S ${x.spitS} · M ${x.spitM} · L ${x.spitL}</div></div></div>`
    : `<div class="empty">Nothing logged in these days.</div>`;
  const w = r.weights || [];
  const wl = w.length ? w.slice().reverse().map(p => `<dt>${dayMonth(p.t)}</dt><dd>${fmtG(p.g)}</dd>`).join('')
    + (w.length > 1 ? `<dt>Change</dt><dd>${w[w.length - 1].g - w[0].g >= 0 ? '+' : '−'}${fmtG(Math.abs(w[w.length - 1].g - w[0].g))} in ${Math.round((w[w.length - 1].t - w[0].t) / 864e5)} days</dd>` : '') : '';
  const miss = ranges(r.missing).map(([a, b]) => (a === b ? dayMonth(a) : `${dayMonth(a)}–${dayMonth(b)}`));
  return `<p class="date">${dayMonth(r.from)} – ${dayMonth(r.to - 1)} ${new Date(r.to - 1).getFullYear()} (until ${fmtTime(r.to)})${birth != null && ageText(birth, r.to) ? ` · Leo ${ageText(birth, r.to)}` : ''}</p>
    ${tiles}
    <div class="box"><h3>Weight</h3>${wl ? `<dl class="kv">${wl}</dl>` : `<p>${none}: no weight in Growth for these days.</p>`}</div>
    ${miss.length ? `<div class="box"><h3>Not logged</h3><p>${esc(miss.join(', '))}: no entries, so ${miss.length === 1 && r.missing.length === 1 ? 'this day is' : 'these days are'} left out of the averages (no data, not zero).</p></div>` : ''}
    <p class="foot">Averages over ${r.logged} of ${r.days} days. Only what you logged; no norms, no judgements.</p>`;
}

function renderReport(el, ctx, v, now) {
  const all = ctx.store.all(), ro = ctx.store.readOnly;
  const birth = ctx.store.settings().birthDate ?? null;
  const saved = v.report && showSaved ? v.report : null;
  let r;
  if (saved) r = saved;
  else if (period === 0 && custom) r = report(all, custom.from, Math.min(custom.to, now), now);
  else r = report(all, periodFrom(now, period || 7), now, now);
  const P = [[7, '7 days'], [14, '14 days'], [30, '30 days'], [0, 'Dates…']];
  el.innerHTML = `${roBanner(ctx)}<button class="back k-med" id="rBack">‹ ${esc(v.title)}</button>
  <h1>For the doctor</h1>
  ${saved ? `<p class="hint left">Saved copy from ${fmtDate(saved.made)} ${fmtTime(saved.made)}. It does not change when entries change.</p>`
    : `<div class="pseg" role="group" aria-label="Period">${P.map(([d, t]) => `<button data-p="${d}" aria-pressed="${period === d}">${t}</button>`).join('')}</div>
    ${period === 0 ? `<div class="dt dt2"><input type="date" id="rF" value="${custom ? dVal(custom.from) : dVal(periodFrom(now, 7))}" max="${dVal(now)}" aria-label="From"><input type="date" id="rT" value="${custom ? dVal(custom.to - 1) : dVal(now)}" max="${dVal(now)}" aria-label="To"></div>` : ''}`}
  ${reportHtml(r, birth)}
  ${saved && !ro ? '<button class="btn" id="rNew">Make a new one</button>' : ''}
  ${!saved && !ro ? '<button class="btn pri" id="rSave">Save with this visit</button>' : ''}
  <button class="btn" id="rPrint">Print or save as PDF</button>
  ${DISC}`;
  bindRo(el, ctx);
  const on = (s, f) => { const b = el.querySelector(s); if (b) b.addEventListener('click', f); };
  on('#rBack', () => go(ctx, 'visit'));
  on('#rPrint', () => printHtml(`<h1>Leo · for the doctor</h1><p>${esc(v.title)} · ${longDate(v.start)}</p>${reportHtml(r, birth)}`));
  el.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { period = Number(b.dataset.p); renderReport(el, ctx, v, now); }));
  const dates = () => {
    const f = parseLocal(el.querySelector('#rF').value, '00:00'), t = parseLocal(el.querySelector('#rT').value, '00:00');
    if (f == null || t == null || t < f) return;
    const e = new Date(t); custom = { from: f, to: new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1).getTime() };
    renderReport(el, ctx, v, now);
  };
  el.querySelectorAll('#rF,#rT').forEach(i => i.addEventListener('change', dates));
  on('#rNew', () => { showSaved = false; renderReport(el, ctx, v, now); });
  on('#rSave', () => { showSaved = true; ctx.save(() => ctx.store.put({ ...v, report: r }), 'Saved with the visit', () => ctx.store.put(v)); });
}

// ---------- print (iPhone: Print, then pinch out or Share → Save to Files for a PDF) ----------
function printVisit(ctx, v, now) {
  const m = visitMeas(ctx.store.all(), v);
  const q = v.questions.map(x => `<li><b>${esc(x.text)}</b>${x.answer ? `<br>${esc(x.answer)}` : x.done ? '' : ' (not discussed)'}</li>`).join('');
  return `<section class="pv"><h2>${esc(v.title)}</h2><p>${longDate(v.start)}${v.status === 'cancelled' ? ' · cancelled' : v.status === 'draft' ? ' · draft' : ''}${v.doctor ? ` · ${esc(v.doctor)}` : ''}${v.place ? ` · ${esc(v.place)}` : ''}</p>
    ${KEYS.some(k => m[k] != null) ? `<p>${KEYS.filter(k => m[k] != null).map(k => `${LABEL[k]} ${fmtKey(k, m[k])}`).join(' · ')}</p>` : ''}
    ${v.said ? `<h3>What the doctor said</h3><p class="pre">${esc(v.said)}</p>` : ''}
    ${q ? `<h3>Questions</h3><ul>${q}</ul>` : ''}
    ${v.todos.length ? `<h3>To do</h3><ul>${v.todos.map(t => `<li>${t.done ? '✓ ' : ''}${esc(t.text)}</li>`).join('')}</ul>` : ''}
    ${printDocs(v)}${printRecs(v)}
    ${v.report ? `<h3>Summary for the doctor</h3>${reportHtml(v.report, ctx.store.settings().birthDate ?? null)}` : ''}</section>`;
}
export function printHtml(html) {
  let p = document.querySelector('#print');
  if (!p) { p = document.createElement('div'); p.id = 'print'; document.body.append(p); }
  p.innerHTML = `${html}<p class="disc">Private log only. Not a substitute for medical advice. Printed ${fmtDate(Date.now())} ${fmtTime(Date.now())}.</p>`;
  window.print();
}
