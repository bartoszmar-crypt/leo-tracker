// Daily care (1.11): "Changing side" and "Vitamins" on the Care tab, the side picker, the Vitamins screen
// and the vitamin item sheet. Rules and storage are in care-calc.js. Every write goes through ctx.save
// (saved first, then shown), so a failed write never looks like a success.
import { D } from './zone.js';
import { fmtTime, fmtDate, weekday } from './calc.js';
import { sideFor, sideEntry, sideHistory, other, dayKey, keyToMs, checklist, vitItems, vitLog, vitState, VIT_WORDS, vitDays, vitProblem, stopDay } from './care-calc.js';
import { sheet, errBox, closeSheet } from './sheets.js';
import { esc, roBanner, bindRo, backBtn } from './views.js';
import { NAME } from './sync-core.js';
import { icon } from './icons.js';
import { freshOf } from './fresh.js';

const SIDE = { left: 'Left side', right: 'Right side' };
const byWho = e => (e && e.by && NAME[e.by] ? ` · ${NAME[e.by]}` : '');
const short = k => { const t = keyToMs(k); return `${weekday(t).slice(0, 3)} ${fmtDate(t).slice(0, 5)}`; };
const SIDE_NOTE = "Which side Leo is handled from when changing. It is not about feeding or sleep. Follow your clinician's handling guidance. For sleep, place baby on their back unless your clinician gives specific medical instructions.";
const VIT_NOTE = 'Only items you add, as directed by your clinician. A blank box means not logged, not that it was not given.';

// ---- Care tab: vitamins and changing side ----
export function careTop(ctx, now) {
  const all = ctx.store.all(), ro = !!ctx.store.readOnly, s = sideFor(all, now), c = checklist(all, dayKey(now)), fresh = freshOf(ctx, now).ok;
  const st = s.confirmed ? `Confirmed today${byWho(s.entry)}` : s.side ? `Suggested: ${SIDE[s.side].toLowerCase()} · not confirmed` : 'Not set today';
  return `<h2 class="gh2">Vitamins</h2>
  <div class="box k-vit vbox2">${c.items.length ? c.items.map(x => vitRow(x, ro, fresh, true)).join('') : '<p class="vnone">No vitamins configured</p>'}
    ${c.items.length ? '<p class="foot">“Not logged” does not mean not given.</p>' : ''}<button class="vmore" data-go="vitamins">${c.items.length ? 'Manage and past days ›' : 'Add a vitamin ›'}</button></div>
  <h2 class="gh2">Changing side</h2>
  <div class="box k-side"><p class="cov">${st}</p>
    <div class="seg" role="group" aria-label="Changing side today">${['left', 'right'].map(x => `<button class="chip${!s.confirmed && s.side === x ? ' sug' : ''}" data-setside="${x}" aria-pressed="${s.confirmed && s.side === x}" ${ro ? 'disabled' : ''}>${SIDE[x]}</button>`).join('')}</div>
    <p class="foot">Which side Leo is handled from when changing. Not about feeding or sleep.</p><button class="vmore" id="sideOpen">More and past days ›</button></div>`;
}

// "Not logged" is not "not given"; when the shared log may be old, Leo says that it does not know.
function vitRow(x, ro, fresh, long = false) {
  const { item, log } = x, st = vitState(x, fresh);
  const word = st === 'logged' ? `${VIT_WORDS.logged} ${fmtTime(log.start)}${byWho(log)}` : VIT_WORDS[st];
  const label = `${item.name}: ${word}. ${st === 'logged' ? 'Open details' : st === 'conflict' ? 'Open to check together' : 'Tap to log as given'}`;
  return `<button class="vrow${st === 'conflict' || st === 'uncertain' ? ' unsure' : ''}" data-vit="${esc(item.id)}" aria-pressed="${!!log}" aria-label="${esc(label)}" ${ro ? 'disabled' : ''}><span class="vbox">${st === 'conflict' || st === 'uncertain' ? '?' : log ? icon('check') : ''}</span><span class="vn">${esc(item.name)}<small>${esc(long || st !== 'logged' ? word : `Logged ${fmtTime(log.start)}${byWho(log)}`)}</small></span></button>`;
}

export function bindCare(el, ctx) {
  const o = el.querySelector('#sideOpen'); if (o) o.addEventListener('click', () => openSide(ctx));
  if (ctx.store.readOnly) return;
  el.querySelectorAll('[data-setside]').forEach(b => b.addEventListener('click', () => setSide(ctx, b.dataset.setside)));
  el.querySelectorAll('[data-vit]').forEach(b => b.addEventListener('click', () => tapVit(ctx, b)));
}
// From History: details of a vitamin log or a changing-side record of any day.
export function openCareLog(ctx, e) {
  if (e.type === 'vit') return openVitLog(ctx, null, e);
  const v = sheet(`<div class="sh"><div><h2>Changing side</h2><p class="sub2">${short(e.day)}</p></div><button data-close>Close</button></div>
    <div class="set"><div class="si"><span>Recorded</span><span class="v">${SIDE[e.side]} · ${fmtTime(e.start)}</span></div>${e.by && NAME[e.by] ? `<div class="si"><span>Logged by</span><span class="v">${NAME[e.by]}</span></div>` : ''}</div>
    <button class="btn" id="sFlip">Change to ${SIDE[other(e.side)].toLowerCase()}</button>
    <button class="del" id="sDel">Remove this record</button>`, 'k-side');
  v.querySelector('#sFlip').addEventListener('click', () => ctx.save(() => ctx.store.put({ ...e, side: other(e.side) }), `Changing side ${short(e.day)}: ${other(e.side)}`, true));
  v.querySelector('#sDel').addEventListener('click', () => ctx.save(() => ctx.store.remove(e.id), 'Changing side record removed', true));
}

// ---- side ----
function setSide(ctx, side) {
  const now = ctx.now(), prev = sideFor(ctx.store.all(), now).entry;
  if (prev && prev.side === side) { closeSheet(); return; }
  const e = sideEntry(now, side);
  ctx.save(() => ctx.store.put(e), `Changing side: ${side} today`, prev ? () => ctx.store.put(prev) : () => ctx.store.remove(e.id));
}

export function openSide(ctx) {
  const now = ctx.now(), all = ctx.store.all(), s = sideFor(all, now);
  const hist = sideHistory(all).filter(e => e.day !== dayKey(now));
  const v = sheet(`<div class="sh"><div><h2>Changing side</h2><p class="sub2">${s.confirmed ? 'Confirmed today. Tap the other side to correct it.' : s.side ? `Suggested: ${SIDE[s.side].toLowerCase()} (alternates daily). Not confirmed yet.` : 'Choose today’s side.'}</p></div><button data-close>Cancel</button></div>
    <div class="sidegrid">${['left', 'right'].map(x => `<button data-side="${x}" aria-pressed="${s.confirmed && s.side === x}" class="${!s.confirmed && s.side === x ? 'sug' : ''}" aria-label="${SIDE[x]}. Saves at once">${x === 'left' ? '← ' : ''}${SIDE[x]}${x === 'right' ? ' →' : ''}${!s.confirmed && s.side === x ? '<small>suggested</small>' : s.confirmed && s.side === x ? '<small>today</small>' : ''}</button>`).join('')}</div>
    <p class="err" id="err" hidden></p>
    <p class="hint">Tap once to record. Left and right are Leo’s own left and right.</p>
    <p class="hint left">${SIDE_NOTE}</p>
    ${hist.length ? `<div class="lab">Recorded days</div><div class="set">${hist.map(e => `<div class="si"><span>${short(e.day)}</span><span class="v">${SIDE[e.side]}${byWho(e)}</span></div>`).join('')}</div>` : ''}`, 'k-side instant');
  v.querySelectorAll('[data-side]').forEach(b => b.addEventListener('click', () => {
    v.querySelectorAll('[data-side]').forEach(x => { x.disabled = true; });
    setSide(ctx, b.dataset.side);
  }));
}

// ---- vitamins ----
// Unticked: log it as given now (one record per item per day, so a double tap cannot make two).
// Ticked: show who and when, with an explicit "Remove this log" for a mistake. Never asks to give it again.
function tapVit(ctx, b) {
  const now = ctx.now(), k = dayKey(now), item = vitItems(ctx.store.all()).find(i => i.id === b.dataset.vit);
  if (!item) return;
  const x = checklist(ctx.store.all(), k).items.find(i => i.item.id === item.id);
  if (x && x.conflict) return ctx.go('review');
  if (x && x.log) return openVitLog(ctx, item, x.log);
  b.disabled = true;
  const log = () => { const t = ctx.now(), e = vitLog(item, t, ctx.store.deviceId()); return ctx.save(() => ctx.store.add(e), `${item.name} logged as given · ${fmtTime(t)}`, true); };
  if (freshOf(ctx, now).ok) return log();
  // The other phone may already have a log that has not arrived here.
  const v = sheet(`<div class="sh"><h2>${esc(item.name)}</h2><button data-close>Cancel</button></div>
    <div class="warnbox"><b>Shared status uncertain.</b> This phone has not received the shared log recently, so it cannot tell whether someone else already logged this today. Ask them if you are not sure.</div>
    <button class="save" id="vGo">Log as given</button>`, 'k-vit');
  v.querySelector('#vGo').addEventListener('click', e => { e.target.disabled = true; log(); });
  b.disabled = false;
}

function openVitLog(ctx, item, log) {
  const v = sheet(`<div class="sh"><div><h2>${esc(log.name)}</h2><p class="sub2">Logged as given</p></div><button data-close>Close</button></div>
    <div class="set"><div class="si"><span>Given at</span><span class="v">${fmtTime(log.start)} · ${fmtDate(log.start)}</span></div>
    ${log.by && NAME[log.by] ? `<div class="si"><span>Logged by</span><span class="v">${NAME[log.by]}</span></div>` : ''}
    ${log.note ? `<div class="si"><span>Instructions<small>${esc(log.note)}</small></span></div>` : ''}</div>
    <button class="del" id="unlog">Remove this log (logged by mistake)</button>
    <p class="hint">Removing only corrects the record.</p>`, 'k-vit');
  v.querySelector('#unlog').addEventListener('click', () => ctx.save(() => ctx.store.remove(log.id), `${log.name}: log removed`, () => ctx.store.add(log)));
}

export function renderVitamins(el, ctx, now) {
  const all = ctx.store.all(), ro = !!ctx.store.readOnly, k = dayKey(now);
  const c = checklist(all, k), items = vitItems(all), past = vitDays(all, now);
  const status = i => (i.until && i.until < k ? `Stopped after ${short(i.until)}` : i.from > k ? `Starts ${short(i.from)}` : `Since ${short(i.from)}${i.until ? ` · until ${short(i.until)}` : ''}`);
  el.className = 'scr k-vit';
  el.innerHTML = `${roBanner(ctx)}
  ${backBtn(ctx, 'vitamins')}
  <h1>Vitamins</h1>
  <p class="date">${D(now).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} · daily checklist</p>
  <div class="box vbox2"><div class="vh"><h3>Today's checklist</h3><span class="vc">${c.items.length ? `${c.done}/${c.items.length}` : ''}</span></div>
    ${c.items.length ? c.items.map(x => vitRow(x, ro, freshOf(ctx, now).ok, true)).join('') : '<p class="vnone">No vitamins configured</p>'}</div>
  <h2 class="gh2">Manage daily items</h2>
  <div class="set">${items.map(i => `<button class="si" data-item="${esc(i.id)}" ${ro ? 'disabled' : ''}><span>${esc(i.name)}<small>${esc(status(i))}${i.note ? ` · ${esc(i.note)}` : ''}</small></span><span class="v">›</span></button>`).join('')}
    ${ro ? '' : '<button class="si" id="vAdd"><span class="accent">+ Add vitamin</span></button>'}</div>
  ${past.length ? `<h2 class="gh2">Past days</h2><div class="set">${past.map(d => `<div class="si"><span>${short(d.day)}<small>${[...d.items.filter(x => x.log).map(x => `${esc(x.log.name)} ${fmtTime(x.log.start)}${byWho(x.log)}`), ...d.extra.map(x => `${esc(x.name)} ${fmtTime(x.start)}${byWho(x)}`)].join(' · ') || 'Not logged'}</small></span><span class="v">${d.items.length ? `${d.done}/${d.items.length}` : ''}</span></div>`).join('')}</div>` : ''}
  <p class="foot">${VIT_NOTE} Once a day per item. No doses or schedules are built in.</p>
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;
  bindRo(el, ctx);
  if (ro) return;
  el.querySelectorAll('[data-vit]').forEach(b => b.addEventListener('click', () => tapVit(ctx, b)));
  el.querySelectorAll('[data-item]').forEach(b => b.addEventListener('click', () => openVitItem(ctx, items.find(i => i.id === b.dataset.item))));
  el.querySelector('#vAdd').addEventListener('click', () => openVitItem(ctx, null));
}

// Add or edit one item: name, the clinician's instructions as typed, start and optional end date. No dose field on purpose.
export function openVitItem(ctx, item) {
  const now = ctx.now(), k = dayKey(now);
  const v = sheet(`<div class="sh"><h2>${item ? 'Edit vitamin' : 'Add vitamin'}</h2><button data-close>Cancel</button></div>
    <div class="lab">Name</div><input type="text" id="vName" maxlength="60" value="${esc(item ? item.name : '')}" placeholder="As on the label" autocomplete="off">
    <div class="lab">Instructions from your clinician (optional)</div><input type="text" id="vNote" maxlength="200" value="${esc(item ? item.note : '')}" autocomplete="off">
    <div class="lab">Start date</div><input type="date" id="vFrom" value="${item ? item.from : k}">
    <div class="lab">End date (optional)</div><input type="date" id="vUntil" value="${item && item.until ? item.until : ''}">
    <p class="hint left">One tick a day. Past days keep the name as it was logged.</p>
    <p class="err" id="err" hidden></p>
    <button class="save" id="vSave">${item ? 'Save changes' : 'Add to checklist'}</button>
    ${item && !(item.until && item.until < k) ? '<button class="del" id="vStop">Stop (keeps past logs)</button>' : ''}`, 'k-vit');
  const err = errBox(v), val = s => v.querySelector(s).value;
  v.querySelector('#vSave').addEventListener('click', () => {
    const next = { ...(item || { id: ctx.store.newId(), type: 'vitcfg', start: now, active: true }), name: val('#vName').trim(), note: val('#vNote').trim(), from: val('#vFrom'), until: val('#vUntil') || null };
    if (err(vitProblem(next))) return;
    if (next.until && next.until >= k) next.active = true;
    ctx.save(() => (item ? ctx.store.put(next) : ctx.store.add(next)), item ? 'Vitamin updated' : `${next.name} added`, item ? () => ctx.store.put(item) : () => ctx.store.remove(next.id));
  });
  const stop = v.querySelector('#vStop');
  if (stop) stop.addEventListener('click', () => {
    const until = stopDay(ctx.store.all(), item, now);
    // Added today and never ticked: nothing to keep, so it simply goes (with Undo).
    if (until < item.from) return ctx.save(() => ctx.store.remove(item.id), `${item.name} removed`, () => ctx.store.add(item));
    const next = { ...item, until, active: false };
    ctx.save(() => ctx.store.put(next), `${item.name} stopped · past logs kept`, () => ctx.store.put(item));
  });
}
