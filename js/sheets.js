// Bottom sheets: quick Feed, quick Diaper, Sleep, Edit entry, and the delete confirmation.
// Every "when" field uses the shared picker in when.js.
import { fmtTime, fmtDate, weekday, lastOf, SIZES, WEE_SIZES, cap, fmtDur, feedBefore, currentSleep, dayBounds } from './calc.js';
import { picker, timeProblem, sleepProblem, sleepSummary, dayWord, parseLocal } from './when.js';
import { esc } from './views.js';
import { recentByOther, NAME } from './sync-core.js';
import { icon, drops } from './icons.js';

const layer = () => document.querySelector('#layer');
export const closeSheet = () => { layer().innerHTML = ''; };

export function sheet(html, cls = '') {
  layer().innerHTML = `<div class="veil"><div class="sheet ${cls}" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  const v = layer().querySelector('.veil');
  v.addEventListener('click', e => { if (e.target === v || e.target.closest('[data-close]')) closeSheet(); });
  return v;
}

function segment(root, sel, onPick) {
  root.querySelectorAll(sel).forEach(b => b.addEventListener('click', () => {
    root.querySelectorAll(sel).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    onPick(b.dataset.v);
  }));
}

const milkSeg = m => `<div class="seg">${[['expressed', 'Expressed'], ['formula', 'Formula']].map(([v, t]) =>
  `<button class="chip" data-milk data-v="${v}" aria-pressed="${m === v}">${t}</button>`).join('')}</div>`;
const amtRow = ml => `<div class="amt"><button data-ml="-10" aria-label="Minus 10 ml">−10</button><output id="ml">${ml} <small>ml</small></output><button data-ml="10" aria-label="Plus 10 ml">+10</button></div>`;

function amountControl(v, get, set) {
  v.querySelectorAll('[data-ml]').forEach(b => b.addEventListener('click', () => {
    set(Math.max(0, Math.min(400, get() + Number(b.dataset.ml))));
    v.querySelector('#ml').innerHTML = `${get()} <small>ml</small>`;
  }));
}

export function openFeed(ctx) {
  const now = ctx.now();
  const last = lastOf(ctx.store.all(), 'feed', now);
  let ml = last ? last.ml : 0, milk = last ? last.milk : null;
  const sy = ctx.store.syncState();
  const other = sy ? recentByOther(ctx.store.all(), sy.who, now)[0] : null;
  const v = sheet(`<div class="sh"><h2>Feed</h2><button data-close>Cancel</button></div>
    ${other ? `<div class="note-other"><b>${NAME[other.by]} logged a feed at ${fmtTime(other.start)}</b> · ${other.ml} ml ${esc(other.milk)}</div>` : ''}
    <div data-when></div>
    <div class="lab">Amount${last ? ` (last: ${last.ml} ml)` : ''}</div>${amtRow(ml)}
    <div class="lab">Milk</div>${milkSeg(milk)}
    <div class="lab">Note (optional)</div><input type="text" id="note" maxlength="200" placeholder="e.g. spat up a little" autocomplete="off">
    <p class="err" id="err" hidden></p>
    <button class="save" id="save">Save</button>`, 'k-feed');
  const err = errBox(v);
  const p = picker(v.querySelector('[data-when]'), { label: 'Time', now, onChange: () => err('') });
  const save = v.querySelector('#save');
  const check = () => { save.disabled = !(ml > 0 && milk); };
  amountControl(v, () => ml, x => { ml = x; check(); });
  segment(v, '[data-milk]', x => { milk = x; check(); });
  check();
  save.addEventListener('click', () => {
    const t = p.get();
    if (err(timeProblem(t, ctx.now()))) return;
    const e = { id: ctx.store.newId(), type: 'feed', start: t, ml, milk, note: v.querySelector('#note').value.trim() };
    save.disabled = true;
    ctx.save(() => ctx.store.add(e), `Feed saved · ${ml} ml · ${at(t, ctx.now())}`, () => ctx.store.remove(e.id));
  });
}

// Quick log (one tap): tapping Wee / Poo / Both saves at once and closes. No Save button.
// Time is optional and folded away; Now = the moment of the tap.
export function quickWhen(v, now, onChange = () => {}) {
  const box = v.querySelector('[data-when]');
  let p = null;
  p = picker(box, { label: 'Time', now, onChange: () => {
    const sum = v.querySelector('.whenx summary b');
    if (p && sum) { const t = p.get(); sum.textContent = p.isNow() ? 'Now' : Number.isNaN(t) ? 'Pick a date and a time' : at(t, now); }
    onChange(p);
  } });
  return p;
}
export const whenFold = (extra = '') => `<details class="whenx"><summary><span class="wl">Time · <b>Now</b></span><span>Change ›</span></summary><div data-when></div>${extra}</details>`;

// Saves one quick entry. Buttons stay disabled while writing (no double entries); on failure they come back.
export function quickCommit(ctx, v, sel, make, msg) {
  v.querySelectorAll(sel).forEach(b => b.addEventListener('click', () => {
    const err = errBox(v);
    const e = make(b);
    if (!e) return;
    if (err(timeProblem(e.start, ctx.now()))) return;
    v.querySelectorAll(sel).forEach(x => { x.disabled = true; });
    ctx.save(() => ctx.store.add(e), msg(e), () => ctx.store.remove(e.id), m => {
      err(m); v.querySelectorAll(sel).forEach(x => { x.disabled = false; });
    });
  }));
}

// 1.15: wee has three sizes (a caregiver's guess, not a volume). Both stays one tap with no size.
const DW = [['small', 'Small wee', 'slightly wet', 1], ['medium', 'Medium wee', 'moderately wet', 2], ['big', 'Big wee', 'very wet', 3]];
const DK = [['poo', 'Poo', 'dirty'], ['both', 'Both', 'wee + poo']];
export function openDiaper(ctx) {
  const now = ctx.now();
  const v = sheet(`<div class="sh"><div><h2>Diaper</h2><p class="sub2">What happened?</p></div><button data-close>Cancel</button></div>
    <div class="dgrid">${DW.map(([z, t, d, n]) => `<button data-kind="wee" data-wsize="${z}" aria-label="${t} (${d}). Saves at once"><span class="dic">${icon('diaper')}${drops(n)}</span>${t}<small>${d}</small></button>`).join('')}</div>
    <div class="dgrid two">${DK.map(([k, t, d]) => `<button data-kind="${k}" aria-label="${t} (${d}). Saves at once">${icon('diaper')}${t}<small>${d}</small></button>`).join('')}</div>
    <p class="err" id="err" hidden></p>
    <p class="hint">Tap once to log. No Save button. Add a note later in History.</p>
    ${whenFold()}`, 'k-diaper instant');
  const p = quickWhen(v, now, () => errBox(v)(''));
  quickCommit(ctx, v, '[data-kind]', b => ({ id: ctx.store.newId(), type: 'diaper', start: p.isNow() ? ctx.now() : p.get(), kind: b.dataset.kind, ...(b.dataset.wsize ? { weeSize: b.dataset.wsize } : {}), note: '' }),
    e => `Diaper logged · ${e.weeSize ? e.weeSize + ' ' : ''}${e.kind} · ${at(e.start, ctx.now())}`);
}

// "Last feed 19:00 · 130 ml · 40 min before" for a spit-up at time t (looked up, never stored).
export function spRef(entries, t) {
  if (t == null || Number.isNaN(t)) return '<span>Pick a date and a time</span>';
  const f = feedBefore(entries, t);
  return f ? `<span>Last feed <b>${fmtTime(f.start)}</b> · ${f.ml} ml</span><span>${fmtDur(t - f.start, true)} before</span>` : '<span>No feed logged before this time</span>';
}

export { parseLocal };

// Error line under a sheet: err('') hides it; returns true when there is a problem.
export function errBox(v) {
  return m => { const p = v.querySelector('#err'); p.textContent = m; p.hidden = !m; return !!m; };
}
// "Today 22:11" / "Yesterday 23:50" / "Thursday 03/12/2026 08:00" for toasts.
export function at(t, now) {
  const w = dayWord(t, now);
  return w === 'Today' || w === 'Yesterday' ? `${w} ${fmtTime(t)}` : `${w} ${fmtDate(t)} ${fmtTime(t)}`;
}
const movedMsg = (before, after) => dayBounds(before).start === dayBounds(after).start ? 'Changes saved'
  : `Changes saved · moved to ${weekday(after)} ${fmtDate(after)}`;

// Sleep: both times, live duration, checks. Opened by the Asleep / Woke up button (e = null)
// or from History (e = the sleep). While a sleep runs, the button opens it with Woke up = Now.
export function openSleep(ctx, e = null) {
  if (e && ctx.store.readOnly) return;
  const now = ctx.now();
  const running = e ? null : currentSleep(ctx.store.all());
  const cur = e || running;
  const v = sheet(`<div class="sh"><h2>${e ? 'Edit sleep' : running ? 'Woke up' : 'Sleep'}</h2><button data-close>Cancel</button></div>
    <div data-when="a"></div><div data-when="b"></div>
    <div class="dur" id="dur" hidden></div>
    ${e ? `<div class="lab">Note</div><input type="text" id="note" maxlength="200" value="${esc(e.note)}" autocomplete="off">` : ''}
    <p class="err" id="err" hidden></p>
    <button class="save" id="save">Save</button>
    ${e ? '<button class="del" id="del">Delete entry…</button>' : ''}`, 'k-sleep');
  const err = errBox(v), save = v.querySelector('#save'), dur = v.querySelector('#dur');
  let A = null, B = null;
  const upd = () => {
    if (!A || !B) return;
    const a = A.get(), b = B.get(), html = sleepSummary(a, b, now);
    dur.innerHTML = html; dur.hidden = !html;
    save.textContent = e ? 'Save changes' : running ? (b === null ? 'Save' : 'Save · woke up') : b === null ? 'Start sleep' : 'Save sleep';
    err(sleepProblem(ctx.store.all(), a, b, ctx.now(), cur && cur.id));
  };
  A = picker(v.querySelector('[data-when="a"]'), { label: 'Fell asleep', now, initial: cur ? cur.start : now, onChange: upd });
  B = picker(v.querySelector('[data-when="b"]'), { label: 'Woke up', now, still: true, initial: e ? (e.end ?? 'still') : running ? now : 'still', onChange: upd });
  upd();
  save.addEventListener('click', () => {
    const a = A.get(), b = B.get();
    if (err(sleepProblem(ctx.store.all(), a, b, ctx.now(), cur && cur.id))) return;
    save.disabled = true;
    if (e) {
      const next = { ...e, start: a, end: b, note: v.querySelector('#note').value.trim() };
      ctx.save(() => ctx.store.put(next), movedMsg(e.start, a), () => ctx.store.put(e));
    } else if (running) {
      const next = { ...running, start: a, end: b };
      ctx.save(() => ctx.store.put(next), b === null ? `Sleep changed · asleep since ${fmtTime(a)}` : `Leo woke up at ${fmtTime(b)} · slept ${fmtDur(b - a)}`, () => ctx.store.put(running));
    } else {
      const n = { id: ctx.store.newId(), type: 'sleep', start: a, end: b, note: '' };
      ctx.save(() => ctx.store.add(n), b === null ? `Leo fell asleep at ${at(a, ctx.now())}` : `Sleep saved · ${fmtDur(b - a)} · ${at(a, ctx.now())}`, () => ctx.store.remove(n.id));
    }
  });
  if (e) v.querySelector('#del').addEventListener('click', () => confirmDelete(ctx, e));
}

export function openEdit(ctx, id) {
  const e = ctx.store.get(id);
  if (!e || ctx.store.readOnly) return;
  if (e.type === 'sleep') return openSleep(ctx, e);
  const now = ctx.now();
  let ml = e.ml, milk = e.milk, kind = e.kind, size = e.size, wsize = WEE_SIZES.includes(e.weeSize) ? e.weeSize : '';
  const title = { feed: 'Edit feed', diaper: 'Edit diaper', spitup: 'Edit spit-up' }[e.type];
  const fields = {
    feed: `<div class="lab">Amount</div>${amtRow(ml)}<div class="lab">Milk</div>${milkSeg(milk)}`,
    diaper: `<div class="lab">Kind</div><div class="seg">${['wee', 'poo', 'both'].map(k =>
      `<button class="chip" data-kind data-v="${k}" aria-pressed="${kind === k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
      <div id="wsBox"${kind === 'poo' ? ' hidden' : ''}><div class="lab">Wee size <small>your guess, optional</small></div><div class="seg">${[...WEE_SIZES, ''].map(z =>
      `<button class="chip" data-wsize data-v="${z}" aria-pressed="${wsize === z}">${z ? cap(z) : 'Not set'}</button>`).join('')}</div></div>`,
    spitup: `<div class="fref" id="spRef">${spRef(ctx.store.all(), e.start)}</div>
      <div class="lab">Size</div><div class="seg">${SIZES.map(z =>
      `<button class="chip" data-size data-v="${z}" aria-pressed="${size === z}">${cap(z)}</button>`).join('')}</div>`,
  }[e.type];
  const v = sheet(`<div class="sh"><h2>${title}</h2><button data-close>Cancel</button></div><div data-when></div>${fields}
    <div class="lab">Note</div><input type="text" id="note" maxlength="200" value="${esc(e.note)}" autocomplete="off">
    <p class="err" id="err" hidden></p>
    <button class="save" id="save">Save changes</button>
    <button class="del" id="del">Delete entry…</button>`, 'k-' + (e.type === 'spitup' ? 'spit' : e.type));
  if (e.type === 'feed') { amountControl(v, () => ml, x => { ml = x; }); segment(v, '[data-milk]', x => { milk = x; }); }
  if (e.type === 'diaper') {
    segment(v, '[data-kind]', x => { kind = x; v.querySelector('#wsBox').hidden = x === 'poo'; });
    segment(v, '[data-wsize]', x => { wsize = x; });
  }
  if (e.type === 'spitup') segment(v, '[data-size]', x => { size = x; });
  const err = errBox(v);
  const others = ctx.store.all().filter(x => x.id !== e.id);
  let p = null;
  p = picker(v.querySelector('[data-when]'), { label: 'Time', now, initial: e.start, onChange: () => {
    err('');
    if (e.type === 'spitup') v.querySelector('#spRef').innerHTML = spRef(others, p ? p.get() : e.start);
  } });

  v.querySelector('#save').addEventListener('click', () => {
    const start = p.get();
    if (err(timeProblem(start, ctx.now()))) return;
    const next = { ...e, start, note: v.querySelector('#note').value.trim() };
    if (e.type === 'feed') { if (!(ml > 0)) return err('Amount must be more than 0 ml.'); Object.assign(next, { ml, milk }); }
    if (e.type === 'diaper') { next.kind = kind; if (kind !== 'poo' && wsize) next.weeSize = wsize; else delete next.weeSize; }
    if (e.type === 'spitup') next.size = size;
    ctx.save(() => ctx.store.put(next), movedMsg(e.start, start), () => ctx.store.put(e));
  });
  v.querySelector('#del').addEventListener('click', () => confirmDelete(ctx, e));
}

export function confirmDelete(ctx, e) {
  layer().innerHTML = `<div class="veil"><div class="dlg" role="alertdialog" aria-modal="true">
    <p>Delete this entry? This cannot be undone after a few seconds.</p>
    <div class="row2"><button id="no">Keep</button><button class="danger" id="yes">Delete</button></div></div></div>`;
  layer().querySelector('#no').addEventListener('click', closeSheet);
  layer().querySelector('#yes').addEventListener('click', () => {
    ctx.save(() => ctx.store.remove(e.id), 'Entry deleted', () => ctx.store.add(e));
  });
}
