// Bottom sheets: quick Feed, quick Diaper, Sleep, Edit entry, and the delete confirmation.
// Every "when" field uses the shared picker in when.js.
import { fmtTime, fmtDate, weekday, lastOf, SIZES, WEE_SIZES, cap, fmtDur, feedBefore, currentSleep, dayBounds } from './calc.js';
import { picker, timeProblem, sleepProblem, sleepSummary, dayWord, parseLocal } from './when.js';
import { esc } from './views.js';
import { recentByOther, NAME } from './sync-core.js';
import { icon, drops } from './icons.js';
import { recentAmounts, parseMl } from './list-calc.js';
import { freshOf } from './fresh.js';

const layer = () => document.querySelector('#layer');
// The Undo message must not cover a new sheet's buttons: it steps aside and is back when the sheet closes.
const toastAside = on => document.querySelector('#toast')?.classList.toggle('aside', on);
// While a sheet is open the screen behind it cannot be reached (also not by VoiceOver); afterwards focus goes back to where it was.
let opener = null;
const behind = on => document.querySelectorAll('.app > .scr, .app > .quick, .app > nav').forEach(x => { x.inert = on; });
function mount(html, name) {
  if (!layer().children.length) {
    toastAside(true); behind(true);
    const a = document.activeElement, d = a && a.dataset, k = d && ['edit', 'row', 'mid', 'vid', 'vit', 'act', 'item'].find(x => d[x]);
    opener = !a || a === document.body ? null : a.id ? '#' + CSS.escape(a.id) : k ? `[data-${k}="${CSS.escape(d[k])}"]` : null;
  }
  layer().innerHTML = `<div class="veil">${html}</div>`;
  const v = layer().querySelector('.veil'), h = v.querySelector(name);
  if (h) { h.id = h.id || 'dlgName'; h.tabIndex = -1; v.firstElementChild.setAttribute('aria-labelledby', h.id); h.focus({ preventScroll: true }); }
  v.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); } });
  return v;
}
export const closeSheet = () => {
  const was = layer().children.length; layer().innerHTML = ''; toastAside(false);
  if (!was) return;
  behind(false); document.dispatchEvent(new CustomEvent('leo-closed'));
  const back = opener; opener = null;
  if (back) setTimeout(() => { if (layer().children.length || document.activeElement !== document.body) return; const x = document.querySelector(`.scr:not([hidden]) ${back}, .quick ${back}`); if (x) x.focus({ preventScroll: true }); }, 0);
};

export function sheet(html, cls = '') {
  const v = mount(`<div class="sheet ${cls}" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`, 'h2');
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
const ML_MAX = 400; // typo catcher only
const amtRow = ml => `<div class="amt"><button data-ml="-10" aria-label="Minus 10 ml">−10</button><label class="amtin"><input id="ml" type="text" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="–" value="${ml ?? ''}" aria-label="Amount in ml"><small aria-hidden="true">ml</small></label><button data-ml="10" aria-label="Plus 10 ml">+10</button></div>`;
const ML_ERR = max => `The amount is a whole number from 1 to ${max} ml.`;

// Amount: type it, −10 / +10, or one of the recent amounts. onChange gets ml, null (empty) or NaN (not usable).
function amountControl(v, start, onChange, max = ML_MAX) {
  const i = v.querySelector('#ml'); let cur = start ?? null;
  const set = (x, typed) => { cur = x; if (!typed) i.value = x ?? ''; i.dataset.n = i.value.length; v.querySelectorAll('[data-amt]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.amt === cur))); onChange(cur); };
  v.querySelectorAll('[data-ml]').forEach(b => b.addEventListener('click', () => { const x = (cur || 0) + Number(b.dataset.ml); set(x < 1 ? null : Math.min(max, x)); }));
  v.querySelectorAll('[data-amt]').forEach(b => b.addEventListener('click', () => set(+b.dataset.amt)));
  i.dataset.n = i.value.length;
  i.addEventListener('input', () => set(parseMl(i.value, max), true));
  i.addEventListener('focus', () => i.select());
}

export function openFeed(ctx) {
  const now = ctx.now(), all = ctx.store.all(), last = lastOf(all, 'feed', now), recent = recentAmounts(all, now), sy = ctx.store.syncState(), fr = freshOf(ctx, now);
  let ml = last ? last.ml : null, milk = last ? last.milk : null;
  const max = Math.max(ML_MAX, ml || 0), other = sy ? recentByOther(all, sy.who, now)[0] : null;
  const v = sheet(`<div class="sh"><h2>Log feeding</h2><button data-close>Cancel</button></div>
    ${other ? `<div class="note-other"><b>${NAME[other.by]} logged a feed at ${fmtTime(other.start)}</b> · ${other.ml} ml ${esc(other.milk)}</div>` : ''}
    ${sy && !fr.ok ? '<p class="hint left warn-t">The shared log may be out of date. The other phone may have logged a feed already.</p>' : ''}
    <div class="lab">Milk</div>${milkSeg(milk)}
    <div class="lab">Amount${last ? ` · last ${last.ml} ml` : ''}</div>${amtRow(ml)}
    ${recent.length > 1 ? `<div class="lab">Recently logged amounts</div><div class="seg amts">${recent.map(x => `<button class="chip" data-amt="${x}" aria-pressed="${x === ml}">${x} ml</button>`).join('')}</div>` : ''}
    ${whenFold('<div class="lab">Note (optional)</div><input type="text" id="note" maxlength="200" placeholder="e.g. spat up a little" autocomplete="off">', 'Time and note')}
    <p class="err" id="err" hidden></p>
    <button class="save" id="save">Log</button>`, 'k-feed');
  const err = errBox(v), save = v.querySelector('#save'), p = quickWhen(v, now, () => err(''));
  const check = () => { save.disabled = !(ml > 0 && milk); save.textContent = ml > 0 ? `Log ${ml} ml` : 'Log'; err(Number.isNaN(ml) ? ML_ERR(max) : ''); };
  amountControl(v, ml, x => { ml = x; check(); }, max);
  segment(v, '[data-milk]', x => { milk = x; check(); });
  check();
  save.addEventListener('click', () => {
    const t = p.isNow() ? ctx.now() : p.get();
    if (err(timeProblem(t, ctx.now()))) return;
    const e = { id: ctx.store.newId(), type: 'feed', start: t, ml, milk, note: v.querySelector('#note').value.trim() };
    save.disabled = true;
    ctx.save(() => ctx.store.add(e), `Feed logged · ${ml} ml · ${at(t, ctx.now())}`, true, m => { err(m); save.disabled = false; });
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
export const whenFold = (extra = '', label = 'Time') => `<details class="whenx"><summary><span class="wl">${label} · <b>Now</b></span><span>Change ›</span></summary><div data-when></div>${extra}</details>`;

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
  // Quick: one more tap saves "now"; both times are in the fold. Editing from History shows them at once.
  const times = '<div data-when="a"></div><div data-when="b"></div><div class="dur" id="dur" hidden></div>';
  const v = sheet(`<div class="sh"><h2>${e ? 'Edit sleep' : running ? 'Woke up' : 'Sleep'}</h2><button data-close>Cancel</button></div>
    ${running ? `<div class="sleepnow">${icon('sleep')}<span class="tx"><b>Asleep for ${fmtDur(now - running.start)}</b><small>Started ${at(running.start, now).replace(/^Today /, '')}</small></span></div>` : ''}
    ${e ? times : `<details class="whenx"><summary><span class="wl">${running ? 'Times' : 'Time · <b>Now</b>'}</span><span>${running ? 'Change' : 'Change or add past'} ›</span></summary>${times}</details>`}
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
    save.textContent = e ? 'Save changes' : running ? (b === null ? 'Save' : B.isNow() ? 'Woke up now' : 'Save · woke up') : b === null ? (A.isNow() ? 'Start sleep now' : 'Start sleep') : 'Save sleep';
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
    feed: `<div class="lab">Milk</div>${milkSeg(milk)}<div class="lab">Amount</div>${amtRow(ml)}`,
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
  const err = errBox(v), max = Math.max(ML_MAX, e.ml || 0);
  if (e.type === 'feed') { amountControl(v, ml, x => { ml = x; err(Number.isNaN(x) ? ML_ERR(max) : ''); }, max); segment(v, '[data-milk]', x => { milk = x; }); }
  if (e.type === 'diaper') {
    segment(v, '[data-kind]', x => { kind = x; v.querySelector('#wsBox').hidden = x === 'poo'; });
    segment(v, '[data-wsize]', x => { wsize = x; });
  }
  if (e.type === 'spitup') segment(v, '[data-size]', x => { size = x; });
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
    if (e.type === 'feed') { if (!(ml > 0)) return err(ML_ERR(max)); Object.assign(next, { ml, milk }); }
    if (e.type === 'diaper') { next.kind = kind; if (kind !== 'poo' && wsize) next.weeSize = wsize; else delete next.weeSize; }
    if (e.type === 'spitup') next.size = size;
    ctx.save(() => ctx.store.put(next), movedMsg(e.start, start), () => ctx.store.put(e));
  });
  v.querySelector('#del').addEventListener('click', () => confirmDelete(ctx, e));
}

export function confirmDelete(ctx, e) {
  mount(`<div class="dlg" role="alertdialog" aria-modal="true">
    <p>Delete this entry? This cannot be undone after a few seconds.</p>
    <div class="row2"><button id="no">Keep</button><button class="danger" id="yes">Delete</button></div></div>`, 'p');
  layer().querySelector('#no').addEventListener('click', closeSheet);
  layer().querySelector('#yes').addEventListener('click', () => {
    ctx.save(() => ctx.store.remove(e.id), 'Entry deleted', () => ctx.store.add(e));
  });
}
