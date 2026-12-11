// Daily care activities (1.16): the Daily care card on Today, the Daily care screen, one screen per activity
// (Bath, Walk, Tummy time, parent-added ones), the shared timer, quick add, the event sheet and the activity settings.
// Rules are in activity-calc.js; patterns in insights-calc.js. Every write goes through ctx.save (saved first).
import { fmtTime, fmtDate, fmtDur, weekday, MIN, currentSleep } from './calc.js';
import { defs, defOf, keyOf, dailyCare, dayMinutes, lastAndNext, lastDays, runOf, runId, stopRun, elapsed, durEvent, doneEvent, ivEvent,
  eventProblem, sleepClash, recentDuplicate, events, versionOn, recText, withVersion, defProblem, QUICK, IDEAS, BUILTIN, lengthOf } from './activity-calc.js';
import { walkSleep, tummyTrend, doneRange } from './insights-calc.js';
import { dayKey, keyToMs } from './care-calc.js';
import { onDuty, CG, CG_IDS, cgName, addDays } from './family-calc.js';
import { sheet, errBox, closeSheet, at } from './sheets.js';
import { picker, dayWord } from './when.js';
import { esc, roBanner, bindRo } from './views.js';
import { sw } from './family.js';
import { NAME } from './sync-core.js';
import { icon } from './icons.js';

const ICON = { bath: 'bath', walk: 'walk', tummy: 'tummy' };
const icoOf = d => icon(ICON[d.kind] || 'list');
const short = k => { const t = keyToMs(k); return `${weekday(t).slice(0, 3)} ${fmtDate(t).slice(0, 5)}`; };
const mins = ms => fmtDur(ms, true);
const clock = ms => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60, p = n => String(n).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`; };
const NOTE = { tummy: 'Only while Leo is awake and supervised. The timer is a log; it does not replace watching.', walk: 'No location is recorded.', bath: 'No timer and no Save step. No bathing frequency is suggested.' };
// Caregiver for a new record: the person confirmed on duty right now (a recorded handover), or none. Never from a plan.
const dutyCg = (ctx, t) => { const h = onDuty(ctx.store.all(), t); return h ? h.to : null; };
const who = e => [e.cg ? cgName(e.cg) : '', e.by && NAME[e.by] ? `logged on ${NAME[e.by]}’s phone` : ''].filter(Boolean).join(' · ');
export function evText(e) {
  const len = lengthOf(e);
  if (e.prec === 'interval') return `${mins(len)} · ${fmtTime(e.start)}–${fmtTime(e.end)}`;
  if (e.prec === 'duration') return `${mins(len)} · logged ${fmtTime(e.start)} (length only)`;
  return `Done · ${fmtTime(e.start)}${e.act === 'walk' ? ' · length not logged' : ''}`;
}

// ---- Today card ----
let open = false;
export function dailyCard(ctx, now) {
  const all = ctx.store.all(), k = dayKey(now), ro = !!ctx.store.readOnly;
  const c = dailyCare(all, k);
  const tile = key => {
    const r = c.rows.find(x => x.key === key), run = runOf(all, key), d = r.def;
    const sub = run ? `Running ${mins(elapsed(run, now))}` : d.mode === 'time' ? (r.m.all ? (r.m.ms ? mins(r.m.ms) : 'Done') : 'Not logged') : r.done ? `Done ${fmtTime(r.m.events[r.m.events.length - 1].start)}` : 'Not logged';
    const act = key === 'bath' ? `data-bath="1"` : `data-go="act" data-act="${key}"`;
    return `<button class="dct${r.done ? ' done' : ''}${run ? ' run' : ''}" ${act} ${ro && key === 'bath' ? 'disabled' : ''} aria-label="${esc(`${d.name}: ${sub}. ${key === 'bath' ? 'Tap to log a bath now' : 'Open'}`)}">${icoOf(d)}<b>${esc(d.name === 'Tummy time' ? 'Tummy' : d.name)}</b><small>${esc(sub)}</small></button>`;
  };
  const extra = c.rows.filter(r => !BUILTIN[r.key] && r.planned);
  return `<div class="cc k-out dcare">
    <div class="vh"><button class="t" id="dcHead" aria-expanded="${open}" aria-label="Daily care${c.planned ? `, ${c.done} of ${c.planned} planned logged today` : ''}. ${open ? 'Hide' : 'Show'} details">${icon('list')}<span>Daily care</span></button><span class="vc">${c.planned ? `${c.done}/${c.planned}` : ''}</span><button class="vmore inl" data-go="care" aria-label="Open daily care">›</button></div>
    <div class="dct3">${tile('bath')}${tile('walk')}${tile('tummy')}</div>
    ${open ? `<div class="dcx">${extra.length ? extra.map(r => `<button class="vrow" data-go="act" data-act="${esc(r.key)}" aria-pressed="${r.done}"><span class="vbox">${r.done ? icon('check') : ''}</span><span class="vn">${esc(r.def.name)}</span><small>${r.done ? 'logged' : 'not logged'}</small></button>`).join('') : ''}
      <p class="vnone">${c.planned ? `${c.done} of ${c.planned} planned activities logged today.` : 'Nothing scheduled. Set a schedule in Daily care if you want one.'} Not logged ≠ missed.</p></div>` : ''}
  </div>`;
}
export function bindDaily(el, ctx) {
  const h = el.querySelector('#dcHead');
  if (h) h.addEventListener('click', () => { open = !open; ctx.refresh(); });
  el.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => showAct(b.dataset.act)));
  const b = el.querySelector('[data-bath]');
  if (b && !ctx.store.readOnly) b.addEventListener('click', () => {
    const now = ctx.now(), dup = recentDuplicate(ctx.store.all(), 'bath', now);
    if (dup) { showAct('bath'); ctx.go('act'); ctx.toast(`A bath was logged at ${fmtTime(dup.start)}. Use “Log bath now” for another one.`); return; }
    b.disabled = true;
    logDone(ctx, 'bath');
  });
}
function logDone(ctx, key, t = null) {
  const now = ctx.now(), d = defOf(ctx.store.all(), key), when = t ?? now;
  const e = doneEvent(ctx.store.newId(), key, d.name, when, dutyCg(ctx, when));
  return ctx.save(() => ctx.store.add(e), `${d.name} logged · ${at(when, now)}`, () => ctx.store.remove(e.id));
}

// ---- Daily care screen ----
export function renderCare(el, ctx, now) {
  const all = ctx.store.all(), k = dayKey(now), ro = !!ctx.store.readOnly;
  const c = dailyCare(all, k);
  const row = r => {
    const run = runOf(all, r.key);
    const st = run ? `Running ${mins(elapsed(run, now))}` : r.m.all ? (r.def.mode === 'time' ? `${r.m.ms ? mins(r.m.ms) + ' logged' : 'Logged'}${r.m.unknown ? ` · ${r.m.unknown} without length` : ''}` : `Logged ${fmtTime(r.m.events[r.m.events.length - 1].start)}${r.m.all > 1 ? ` · ${r.m.all}×` : ''}`) : 'Not logged';
    return `<button class="si" data-go="act" data-act="${esc(r.key)}" aria-label="${esc(`${r.def.name}: ${st}. ${recText(versionOn(r.def, k))}. Open`)}"><span class="hrow">${icoOf(r.def)}<span>${esc(r.def.name)}<small>${esc(st)}${r.goal ? ` · your goal ${r.goal} min` : ''}</small></span></span><span class="v">${r.done ? icon('check') : '›'}</span></button>`;
  };
  const planned = c.rows.filter(r => r.planned), other = c.rows.filter(r => !r.planned);
  el.className = 'scr k-out';
  el.innerHTML = `${roBanner(ctx)}
  <button class="back" data-go="today">‹ Today</button>
  <h1>Daily care</h1>
  <p class="date">${weekday(now)} ${fmtDate(now)} · activities you choose</p>
  <div class="box prog"><div class="vh"><span>Planned activities logged</span><b>${c.planned ? `${c.done}/${c.planned}` : '–'}</b></div>
    ${c.planned ? `<div class="bar" role="img" aria-label="${c.done} of ${c.planned}"><i data-w="${Math.round(c.done / c.planned * 100)}"></i></div>` : '<p class="foot">Nothing has a schedule. Everything below is “as needed”.</p>'}</div>
  ${planned.length ? `<h2 class="gh2">Planned today</h2><div class="set">${planned.map(row).join('')}</div>` : ''}
  <h2 class="gh2">${planned.length ? 'When needed' : 'Activities'}</h2><div class="set">${other.map(row).join('')}</div>
  ${ro ? '' : '<div class="set mt8"><button class="si" id="cAdd"><span class="accent">+ Add activity<small>Massage, nose cleaning, skin care, exercises or your own</small></span><span class="v">›</span></button></div>'}
  ${patterns(all, now)}
  <p class="foot">Progress counts only activities with a schedule. A blank means not logged, not missed. Vitamins stay in their own card. Names are your own and not medical instructions.</p>
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;
  bindRo(el, ctx);
  el.querySelectorAll('.bar i[data-w]').forEach(i => { i.parentNode.style.setProperty('--w', i.getAttribute('data-w') + '%'); });
  el.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => showAct(b.dataset.act)));
  el.querySelectorAll('[data-ip]').forEach(b => b.addEventListener('click', () => { ip = +b.dataset.ip; renderCare(el, ctx, ctx.now()); }));
  const add = el.querySelector('#cAdd');
  if (add) add.addEventListener('click', () => openDef(ctx, null));
}

// Patterns for Walk and Tummy time (descriptive, finished days only). On the Daily care screen, never on Today.
let ip = 7;
function patterns(all, now) {
  const d = new Date(now), r = doneRange({ from: new Date(d.getFullYear(), d.getMonth(), d.getDate() - ip).getTime(), to: now }, now);
  const ws = walkSleep(all, r, now), tt = tummyTrend(all, r);
  const per = `last ${ip} finished days`;
  const card = (cls, t, v, small) => `<div class="ins ${cls}"><small>Daily care</small><b>${t}</b><div class="iv">${v}</div><p>${small}</p></div>`;
  const walk = ws.ok
    ? card('k-out', 'Sleep during walks', `${ws.withSleep} of ${ws.eligible} walks`, `Walks with exact times that overlap a logged sleep, ${per}.${ws.excluded ? ` ${ws.excluded} walk${ws.excluded === 1 ? '' : 's'} without exact times left out.` : ''}${ws.sleepLogged ? '' : ' No sleep logged in this period.'} Logged together, not a cause.`)
    : card('k-out', 'Sleep during walks', 'Not enough data', `Needs walks with exact times on at least 3 dates (${ws.eligible} walk${ws.eligible === 1 ? '' : 's'} on ${ws.dates} date${ws.dates === 1 ? '' : 's'} so far).`);
  const tum = !tt.ok
    ? card('k-grow', 'Tummy time', 'Not enough data', `Needs tummy time with a length on at least 3 dates, ${per} (${tt.dates} so far).`)
    : card('k-grow', 'Tummy time per logged date', `${Math.round(tt.perDate)} min`, `${tt.dates} dates with a length, ${per}.${tt.diff != null ? ` Previous ${ip} days: ${Math.round(tt.prev.perDate)} min (${tt.diff >= 0 ? '+' : '−'}${Math.abs(Math.round(tt.diff))} min).` : ' Previous period: not enough data to compare.'}${tt.unknown ? ` ${tt.unknown} without length left out.` : ''}`);
  return `<h2 class="gh2">Patterns</h2>
  <div class="pseg p3" role="group" aria-label="Period">${[7, 14, 30].map(n => `<button data-ip="${n}" aria-pressed="${ip === n}">${n}D</button>`).join('')}</div>
  <p class="cov">${per} · completeness unknown: days with nothing logged are left out</p>${walk}${tum}`;
}

// ---- one activity ----
let cur = 'bath', tick = null;
export const showAct = k => { cur = k; };
export function renderAct(el, ctx, now) {
  const all = ctx.store.all(), ro = !!ctx.store.readOnly, k = dayKey(now);
  const d = defOf(all, cur);
  if (!d) { cur = 'bath'; return renderAct(el, ctx, now); }
  const key = keyOf(d), m = dayMinutes(all, key, k), run = runOf(all, key), v = versionOn(d, k), goal = d.mode === 'time' && v ? v.goal : null;
  const ln = lastAndNext(all, key, now);
  const kind = d.kind === 'walk' ? 'k-out' : d.kind === 'tummy' ? 'k-grow' : d.kind === 'bath' ? 'k-spit' : 'k-out';
  let head;
  if (d.mode === 'done') {
    const L = ln.last;
    head = `<div class="box ahead"><small>Last ${esc(d.name.toLowerCase())}</small><div class="hv">${L ? dayWord(L.start, now) : 'Not logged yet'}</div>${L ? `<p>${fmtDate(L.start)} · ${fmtTime(L.start)}${L.cg ? ' · ' + esc(cgName(L.cg)) : ''}</p>` : ''}
      <p class="sub3">${v && v.rec !== 'need' ? `Next planned: ${ln.next ? (ln.next === k ? 'today' : short(ln.next)) : '–'} · ${esc(recText(v))}` : 'No schedule set (as needed)'}</p></div>
      ${ro ? '' : `<button class="save" id="aLog">${icoOf(d)} Log ${esc(d.name.toLowerCase())} now</button>`}`;
  } else {
    head = `<div class="box ahead"><small>Total logged today</small><div class="hv">${m.ms ? mins(m.ms) : m.all ? 'Logged' : '0 min'}</div>
      <p>${m.sessions} session${m.sessions === 1 ? '' : 's'}${m.longest ? ` · longest ${mins(m.longest)}` : ''}${m.unknown ? ` · ${m.unknown} without length` : ''}${m.overlap ? ' · overlapping sessions counted once' : ''}</p>
      <p class="sub3">${goal ? `Your goal: ${goal} min (set by you)` : 'No goal set'}${d.kind === 'tummy' ? ' · awake and supervised' : ''}</p></div>
      ${ro ? '' : run ? `<div class="box runbox"><small>Running since ${fmtTime(run.start)}${run.cg ? ' · ' + esc(cgName(run.cg)) : ''}</small><div class="hv" id="aClock" aria-live="off">${clock(elapsed(run, now))}</div>
        <button class="save" id="aStop">Stop and save</button><button class="del" id="aCancel">Cancel timer…</button></div>`
        : `<button class="save" id="aStart">Start ${d.kind === 'tummy' ? 'session' : esc(d.name.toLowerCase())}</button>`}
      ${ro ? '' : `<div class="lab">Quick add <small>a length only, ended now</small></div><div class="qadd">${(QUICK[d.kind] || [5, 10, 15, 30]).map(x => `<button class="chip" data-q="${x}">+${x} min</button>`).join('')}</div>
        <div class="row2 mt8"><button class="chip" id="aCustom">Custom…</button>${d.kind === 'walk' ? '<button class="chip" id="aDone">Walk without length</button>' : `<button class="chip" id="aDone">Done, no length</button>`}</div>`}`;
  }
  const days = lastDays(all, key, k, 7);
  const max = Math.max(1, ...days.map(x => (d.mode === 'time' ? x.ms || 0 : x.sessions + x.unknown)));
  const chart = `<div class="box"><h3>Last 7 days</h3><div class="mini" role="img" aria-label="${esc(days.map(x => `${weekday(keyToMs(x.day))}: ${x.ms == null ? 'not logged' : d.mode === 'time' ? mins(x.ms) : 'logged'}`).join(', '))}">${days.map(x => {
    const val = d.mode === 'time' ? x.ms || 0 : x.ms == null ? 0 : x.sessions + x.unknown || 1;
    return `<span class="mb${x.day === k ? ' now' : ''}${x.ms == null ? ' none' : ''}"><i data-h="${Math.round(val / max * 100)}"></i><small>${weekday(keyToMs(x.day)).slice(0, 2)}</small></span>`;
  }).join('')}</div><p class="foot">${d.mode === 'time' ? 'Minutes with a known length. ' : ''}Empty = nothing logged, not zero.</p></div>`;
  const recent = events(all, key).filter(e => e.start <= now + MIN).slice(-12).reverse();
  el.className = 'scr ' + kind;
  el.innerHTML = `${roBanner(ctx)}
  <button class="back" data-go="care">‹ Daily care</button>
  <div class="top"><h1>${esc(d.name)}</h1>${ro ? '' : '<button class="add sadd" id="aCfg">Schedule</button>'}</div>
  <p class="date">${d.kind === 'tummy' ? 'Awake and supervised activity' : d.kind === 'walk' ? 'Outdoor time · no GPS' : 'Simple care log'}</p>
  ${head}
  ${chart}
  <h2 class="gh2">${d.mode === 'done' ? 'History' : 'Sessions'}</h2>
  ${recent.length ? `<div class="set">${recent.map(e => `<button class="si" data-ev="${esc(e.id)}" ${ro ? 'disabled' : ''}><span>${dayWord(e.start, now)} · ${esc(evText(e))}<small>${esc(who(e)) || '&nbsp;'}${e.note ? ` · ${esc(e.note)}` : ''}</small></span><span class="v">›</span></button>`).join('')}</div>` : '<div class="empty">Nothing logged yet.</div>'}
  <p class="foot">${NOTE[d.kind] || 'Your own activity. Not a medical instruction.'}</p>
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;
  bindRo(el, ctx);
  el.querySelectorAll('.mini i[data-h]').forEach(i => i.parentNode.style.setProperty('--h', i.dataset.h + '%'));
  clearInterval(tick);
  if (run) tick = setInterval(() => { const c = document.querySelector('#aClock'); if (!c || document.querySelector('#act').hidden) return clearInterval(tick); c.textContent = clock(elapsed(run, ctx.now())); }, 1000);
  if (ro) return;
  const on = (s, f) => { const x = el.querySelector(s); if (x) x.addEventListener('click', f); };
  on('#aLog', () => { el.querySelector('#aLog').disabled = true; logDone(ctx, key); });
  on('#aStart', () => startRun(ctx, d));
  on('#aStop', () => { el.querySelector('#aStop').disabled = true; stop(ctx, d); });
  on('#aCancel', () => cancelRun(ctx, d));
  on('#aCustom', () => openEvent(ctx, d, null));
  on('#aDone', () => logDone(ctx, key));
  on('#aCfg', () => openDef(ctx, d));
  el.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => {
    b.disabled = true;
    const t = ctx.now(), e = durEvent(ctx.store.newId(), key, d.name, +b.dataset.q, t, dutyCg(ctx, t));
    ctx.save(() => ctx.store.add(e), `${d.name} · ${b.dataset.q} min added`, () => ctx.store.remove(e.id));
  }));
  el.querySelectorAll('[data-ev]').forEach(b => b.addEventListener('click', () => openEvent(ctx, d, ctx.store.get(b.dataset.ev))));
}

// ---- timer ----
function startRun(ctx, d) {
  const now = ctx.now(), key = keyOf(d);
  if (runOf(ctx.store.all(), key)) return ctx.toast('A timer is already running for this.');
  const go = () => { const r = { id: runId(key), type: 'actrun', start: ctx.now(), act: key, cg: dutyCg(ctx, now) }; ctx.save(() => ctx.store.add(r), `${d.name} started · ${fmtTime(r.start)}`, () => ctx.store.remove(r.id)); };
  if (d.kind === 'tummy' && currentSleep(ctx.store.all())) {
    const v = sheet(`<div class="sh"><h2>Leo is logged as asleep</h2><button data-close>Cancel</button></div>
      <p class="hint left">Tummy time is only while Leo is awake and supervised. If Leo woke up, log that first with the Sleep button.</p>
      <button class="save" id="go">Start anyway</button>`, 'k-grow');
    v.querySelector('#go').addEventListener('click', go);
    return;
  }
  go();
}
function stop(ctx, d) {
  const all = ctx.store.all(), run = runOf(all, keyOf(d));
  if (!run) return ctx.refresh();
  const e = stopRun(run, ctx.now(), d.name);
  if (!e) return openEvent(ctx, d, null, run); // the phone's clock is before the start: ask for the times
  const clash = d.kind === 'tummy' ? sleepClash(all, e, ctx.now()) : null;
  ctx.save(() => ctx.store.swap([e], [run.id]), `${d.name} saved · ${mins(e.end - e.start)}${clash ? ' · overlaps a logged sleep, check the times' : ''}`, () => ctx.store.swap([run], [e.id]));
}
function cancelRun(ctx, d) {
  const run = runOf(ctx.store.all(), keyOf(d));
  if (!run) return;
  const v = sheet(`<div class="sh"><h2>Cancel timer?</h2><button data-close>Keep running</button></div>
    <p class="hint left">The running ${esc(d.name.toLowerCase())} since ${fmtTime(run.start)} will not be saved.</p>
    <button class="del" id="yes">Cancel timer, save nothing</button>`, 'k-out');
  v.querySelector('#yes').addEventListener('click', () => ctx.save(() => ctx.store.remove(run.id), 'Timer cancelled · nothing saved', () => ctx.store.add(run)));
}

// ---- add or change one record ----
// e = record to change, or null to add. run = a timer whose clock went wrong (its start is offered).
export function openEvent(ctx, d, e, run = null) {
  const now = ctx.now(), key = keyOf(d);
  let prec = e ? e.prec : d.mode === 'time' ? 'duration' : 'done', cg = e ? e.cg : dutyCg(ctx, now);
  const v = sheet(`<div class="sh"><h2>${e ? 'Change' : 'Add'} · ${esc(d.name)}</h2><button data-close>Cancel</button></div>
    ${d.mode === 'time' || (e && e.prec !== 'done') ? `<div class="seg" role="group" aria-label="What to record">${[['interval', 'Start and end'], ['duration', 'Minutes only'], ...(d.kind === 'walk' || (e && e.prec === 'done') ? [['done', 'No length']] : [])].map(([p, t]) => `<button class="chip" data-prec="${p}" aria-pressed="${prec === p}">${t}</button>`).join('')}</div>` : ''}
    <div data-when="a"></div><div data-when="b"></div>
    <div id="minBox"><div class="lab">Minutes</div><input type="number" id="aMin" min="1" max="720" inputmode="numeric" value="${e && e.prec === 'duration' ? Math.round(e.dur / 60) : ''}"></div>
    <div class="lab">Caregiver <small>optional</small></div><div class="seg cgseg">${[...CG_IDS, ''].map(id => `<button class="chip" data-cg="${id}" aria-pressed="${(cg || '') === id}">${id ? sw(id) + CG[id].name : 'Not set'}</button>`).join('')}</div>
    <div class="lab">Note <small>optional</small></div><input type="text" id="aNote" maxlength="200" value="${esc(e ? e.note : '')}" autocomplete="off">
    ${d.kind === 'tummy' ? '<p class="hint left">Awake and supervised only.</p>' : ''}
    <p class="err" id="err" hidden></p>
    <button class="save" id="aSave">${e ? 'Save changes' : 'Add'}</button>
    ${e ? '<button class="del" id="aDel">Delete this record…</button>' : ''}`, d.kind === 'tummy' ? 'k-grow' : 'k-out');
  const err = errBox(v);
  const A = picker(v.querySelector('[data-when="a"]'), { label: 'Started', now, initial: run ? run.start : e && e.prec === 'interval' ? e.start : now - 15 * MIN, onChange: () => err('') });
  const B = picker(v.querySelector('[data-when="b"]'), { label: 'Ended / done at', now, initial: e ? (e.prec === 'interval' ? e.end : e.start) : now, onChange: () => err('') });
  const show = () => {
    v.querySelector('[data-when="a"]').hidden = prec !== 'interval';
    v.querySelector('#minBox').hidden = prec !== 'duration';
    v.querySelector('[data-when="b"] .lab').textContent = prec === 'interval' ? 'Ended' : prec === 'duration' ? 'Ended at' : 'Done at';
  };
  show();
  v.querySelectorAll('[data-prec]').forEach(b => b.addEventListener('click', () => { prec = b.dataset.prec; v.querySelectorAll('[data-prec]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); show(); err(''); }));
  v.querySelectorAll('[data-cg]').forEach(b => b.addEventListener('click', () => { cg = b.dataset.cg || null; v.querySelectorAll('[data-cg]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  v.querySelector('#aSave').addEventListener('click', () => {
    const id = e ? e.id : run ? `ses-${run.act}-${run.start}` : ctx.store.newId(), b = B.get();
    let n = prec === 'interval' ? ivEvent(id, key, d.name, A.get(), b, cg) : prec === 'duration' ? durEvent(id, key, d.name, Number(v.querySelector('#aMin').value), b, cg) : doneEvent(id, key, d.name, b, cg);
    n = { ...n, name: e ? e.name : d.name, note: v.querySelector('#aNote').value.trim() };
    if (prec === 'duration' && !(Number(v.querySelector('#aMin').value) >= 1)) return err('Type the minutes (1 to 720).');
    if (err(eventProblem(n, ctx.now()))) return;
    const clash = d.kind === 'tummy' ? sleepClash(ctx.store.all().filter(x => x.id !== id), n, ctx.now()) : null;
    const msg = `${d.name} ${e ? 'changed' : 'added'}${clash ? ' · overlaps a logged sleep, check the times' : ''}`;
    if (run) return ctx.save(() => ctx.store.swap([n], [run.id]), msg, () => ctx.store.swap([run], [n.id]));
    ctx.save(() => (e ? ctx.store.put(n) : ctx.store.add(n)), msg, e ? () => ctx.store.put(e) : () => ctx.store.remove(n.id));
  });
  const del = v.querySelector('#aDel');
  if (del) del.addEventListener('click', () => ctx.save(() => ctx.store.remove(e.id), `${d.name} record deleted`, () => ctx.store.add(e)));
}

// ---- activity settings (schedule, optional goal, archive) ----
export function openDef(ctx, d) {
  const now = ctx.now(), k = dayKey(now), isNew = !d, v0 = d ? versionOn(d, k) : null;
  let mode = d ? d.mode : 'done', rec = v0 ? v0.rec : 'need', days = v0 ? [...(v0.days || [])] : [];
  const W = [[1, 'Mo'], [2, 'Tu'], [3, 'We'], [4, 'Th'], [5, 'Fr'], [6, 'Sa'], [0, 'Su']];
  const v = sheet(`<div class="sh"><h2>${isNew ? 'Add activity' : esc(d.name)}</h2><button data-close>Cancel</button></div>
    ${isNew || d.kind === 'custom' ? `<div class="lab">Name</div><input type="text" id="dName" maxlength="40" value="${esc(d ? d.name : '')}" autocomplete="off">
      ${isNew ? `<div class="chips mt8">${IDEAS.map(x => `<button class="chip" data-idea="${x}">${x}</button>`).join('')}</div>` : ''}
      <div class="lab">Track as</div><div class="seg"><button class="chip" data-mode="done" aria-pressed="${mode === 'done'}">Done / not done</button><button class="chip" data-mode="time" aria-pressed="${mode === 'time'}">With minutes</button></div>` : ''}
    <div class="lab">Schedule</div><div class="seg">${[['need', 'As needed'], ['daily', 'Every day'], ['days', 'Weekdays'], ['every', 'Every N days']].map(([r, t]) => `<button class="chip" data-rec="${r}" aria-pressed="${rec === r}">${t}</button>`).join('')}</div>
    <div id="dDays" class="wdays mt8">${W.map(([n, t]) => `<button class="chip" data-wd="${n}" aria-pressed="${days.includes(n)}">${t}</button>`).join('')}</div>
    <div id="dEvery"><div class="lab">Every how many days (from today)</div><input type="number" id="dN" min="1" max="60" inputmode="numeric" value="${v0 && v0.every ? v0.every : 2}"></div>
    <div id="dGoal"><div class="lab">Your own goal, minutes a day <small>optional, empty = none</small></div><input type="number" id="dG" min="1" max="600" inputmode="numeric" value="${v0 && v0.goal ? v0.goal : ''}"></div>
    <p class="hint left">A schedule only decides what counts as planned. It is your choice, not advice. Changes apply from today; earlier days keep their old schedule.</p>
    <p class="err" id="err" hidden></p>
    <button class="save" id="dSave">${isNew ? 'Add activity' : 'Save'}</button>
    ${d && d.kind === 'custom' ? '<button class="del" id="dArch">Archive (keeps past logs)</button>' : ''}`, 'k-out');
  const err = errBox(v);
  const show = () => { v.querySelector('#dDays').hidden = rec !== 'days'; v.querySelector('#dEvery').hidden = rec !== 'every'; v.querySelector('#dGoal').hidden = mode !== 'time'; };
  show();
  const seg = (sel, f) => v.querySelectorAll(sel).forEach(b => b.addEventListener('click', () => { v.querySelectorAll(sel).forEach(x => x.setAttribute('aria-pressed', String(x === b))); f(b); show(); }));
  seg('[data-rec]', b => { rec = b.dataset.rec; });
  seg('[data-mode]', b => { mode = b.dataset.mode; });
  v.querySelectorAll('[data-wd]').forEach(b => b.addEventListener('click', () => { const n = +b.dataset.wd; days = days.includes(n) ? days.filter(x => x !== n) : [...days, n]; b.setAttribute('aria-pressed', String(days.includes(n))); }));
  v.querySelectorAll('[data-idea]').forEach(b => b.addEventListener('click', () => { v.querySelector('#dName').value = b.dataset.idea; }));
  v.querySelector('#dSave').addEventListener('click', () => {
    const nameI = v.querySelector('#dName');
    const base = d ? { ...d } : { id: 'def-' + ctx.store.newId(), type: 'actdef', start: now, kind: 'custom', vers: [], until: null };
    if (nameI) base.name = nameI.value.trim();
    if (!d || d.kind === 'custom') base.mode = mode;
    const g = v.querySelector('#dG').value, ver = { rec, days, every: Number(v.querySelector('#dN').value), goal: base.mode === 'time' && g !== '' ? Number(g) : null };
    if (err(defProblem(base, ver))) return;
    const next = withVersion(base, k, ver);
    delete next.builtin;
    ctx.save(() => ctx.store.put(next), `${next.name}: ${recText(next.vers[next.vers.length - 1])}`, d && !d.builtin ? () => ctx.store.put(d) : () => ctx.store.remove(next.id));
  });
  const arch = v.querySelector('#dArch');
  if (arch) arch.addEventListener('click', () => {
    const n = { ...d, until: addDays(k, -1) < (d.vers[0] ? d.vers[0].from : k) ? null : addDays(k, -1) };
    if (!n.until) return ctx.save(() => ctx.store.remove(d.id), `${d.name} removed`, () => ctx.store.add(d));
    ctx.save(() => ctx.store.put(n), `${d.name} archived · past logs kept`, () => ctx.store.put(d));
  });
}

// History: care records of a day (secondary list under the grid). Returns [{ id, time, title, sub, kind }].
export function careRows(all, b) {
  const k = dayKey(b.start);
  const acts = all.filter(e => e.type === 'act' && (e.prec === 'interval' ? e.start < b.end && e.end > b.start : e.start >= b.start && e.start < b.end))
    .map(e => ({ id: e.id, kind: 'act', time: Math.max(e.start, b.start), title: e.name, sub: evText(e) + (e.cg ? ' · ' + cgName(e.cg) : '') + (e.prec === 'interval' && dayKey(e.start) !== k ? ' · from the day before' : '') + (e.prec === 'interval' && e.end > b.end ? ' · continues' : '') }));
  const hos = all.filter(e => e.type === 'handover' && e.start >= b.start && e.start < b.end)
    .map(e => ({ id: e.id, kind: 'handover', time: e.start, title: `${cgName(e.to)} on duty`, sub: `Handover ${fmtTime(e.start)}${e.from ? ` from ${cgName(e.from)}` : ''}${e.note ? ' · ' + e.note : ''}` }));
  return [...acts, ...hos].sort((a, z) => z.time - a.time);
}
export function openCareRecord(ctx, id) {
  const e = ctx.store.get(id);
  if (!e || e.type !== 'act') return;
  const d = defOf(ctx.store.all(), e.act) || { id: e.act, kind: 'custom', name: e.name, mode: e.prec === 'done' ? 'done' : 'time', vers: [] };
  openEvent(ctx, d, e);
}
export { closeSheet, defs };
