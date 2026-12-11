// Family care (1.16): the "on duty" card on Today, the Care schedule screen (day and week), the shift sheet and the
// handover sheet. Rules are in family-calc.js. Every write goes through ctx.save (saved first, then shown).
// A planned shift never makes anyone on duty; only "Hand over / Take over" records that, and it never changes who
// logged anything else.
import { fmtTime, fmtDate, fmtDur, weekday, MIN, cap } from './calc.js';
import { CG, CG_IDS, cgName, roster, planNow, onDuty, conflicts, handovers, handoverEntry, correctHandover, handoverSummary,
  shiftProblem, durFrom, endText, skipOne, editOne, editFuture, endFrom, dayKey, addDays, weekdayOf, occurrencesOn } from './family-calc.js';
import { keyToMs } from './care-calc.js';
import { checklist } from './care-calc.js';
import { sheet, errBox, closeSheet } from './sheets.js';
import { picker, timeProblem, dayWord } from './when.js';
import { esc, roBanner, bindRo } from './views.js';
import { NAME } from './sync-core.js';
import { icon } from './icons.js';

export const sw = (id, cls = '') => `<span class="cgs cg-${CG[id] ? id : 'X'}${cls ? ' ' + cls : ''}" aria-hidden="true">${CG[id] ? CG[id].ini : '?'}</span>`;
const actor = by => (by && NAME[by] ? `${NAME[by]}’s phone` : 'this phone');
const short = k => { const t = keyToMs(k); return `${weekday(t).slice(0, 3)} ${fmtDate(t).slice(0, 5)}`; };
const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const SCOPE_NOTE = 'Planned shifts never change who is confirmed on duty or who logged anything.';

// ---- Today ----
export function familyCard(ctx, now) {
  const all = ctx.store.all();
  const h = onDuty(all, now), p = planNow(all, now);
  const nx = p.next ? `Next planned: ${cgName(p.next.cg)} · ${dayWord(p.next.start, now) === 'Today' ? '' : short(dayKey(p.next.start)) + ' '}${fmtTime(p.next.start)}` : '';
  const planned = p.cur.length ? `Planned now: ${p.cur.map(o => cgName(o.cg)).join(' & ')}` : '';
  if (!h && !p.cur.length && !p.next) {
    return `<button class="duty none" data-go="family" aria-label="Care schedule. No one is confirmed on duty. Open care schedule">${icon('people')}<span class="tx"><b>Who’s on duty?</b><small>Not recorded · open care schedule</small></span>${icon('calendar')}</button>`;
  }
  const head = h ? `${esc(cgName(h.to))} is on duty` : 'On duty: not confirmed';
  const sub = [h ? `Confirmed ${fmtTime(h.start)}${dayWord(h.start, now) === 'Today' ? '' : ' ' + short(dayKey(h.start))}` : planned, h ? '' : '', nx].filter(Boolean).join(' · ');
  const warn = conflicts(all, now).length ? '<small class="wn">Two handovers close together · check</small>' : '';
  return `<button class="duty" data-go="family" aria-label="${esc(head)}. ${esc(sub)}. Open care schedule">${h ? sw(h.to) : '<span class="cgs cg-X" aria-hidden="true">?</span>'}<span class="tx"><b>${head}</b><small>${esc(sub)}</small>${warn}</span>${icon('calendar')}</button>`;
}

// ---- Care schedule screen ----
let mode = 'day', sday = null;
export const showFamily = () => { sday = null; };

export function renderFamily(el, ctx, now) {
  const all = ctx.store.all(), ro = !!ctx.store.readOnly, today = dayKey(now);
  if (!sday) sday = today;
  const h = onDuty(all, now), p = planNow(all, now), cf = conflicts(all, now);
  const duty = `<div class="box dutybox"><div class="lab0">Confirmed on duty</div>
    <div class="drow">${h ? sw(h.to, 'big') : '<span class="cgs cg-X big" aria-hidden="true">?</span>'}<span><b>${h ? esc(cgName(h.to)) : 'Not confirmed'}</b>
    <small>${h ? `Since ${dayWord(h.start, now) === 'Today' ? '' : short(dayKey(h.start)) + ' '}${fmtTime(h.start)} · recorded on ${actor(h.by)}${h.fix && h.fix.length ? ' · corrected' : ''}` : 'No handover recorded yet'}</small></span></div>
    ${p.cur.length ? `<p class="plan">Planned now: ${p.cur.map(o => `${esc(cgName(o.cg))} ${fmtTime(o.start)}–${fmtTime(o.end)}`).join(', ')}${h && p.cur.some(o => o.cg === h.to) ? '' : ' · not confirmed'}</p>` : ''}
    ${p.next ? `<p class="plan">Next planned: ${esc(cgName(p.next.cg))} · ${dayWord(p.next.start, now)} ${fmtTime(p.next.start)}</p>` : ''}
    ${cf.length ? cf.map(([a, b]) => `<p class="warnl">Two handovers close together: ${fmtTime(a.start)} → ${esc(cgName(a.to))} (${actor(a.by)}), ${fmtTime(b.start)} → ${esc(cgName(b.to))} (${actor(b.by)}). The later one counts. Tap it below to correct.</p>`).join('') : ''}
    ${ro ? '' : '<button class="save k-fam" id="hNew">Hand over / Take over</button>'}</div>`;
  const body = mode === 'day' ? dayView(all, sday, ro, now) : weekView(all, sday, today);
  const hs = handovers(all).filter(x => x.start <= now + MIN).slice(-6).reverse();
  el.className = 'scr k-fam';
  el.innerHTML = `${roBanner(ctx)}
  <button class="back" data-go="today">‹ Today</button>
  <div class="top"><h1>Care schedule</h1></div>
  <p class="date">Family · planned vs confirmed</p>
  <div class="seg2" role="group" aria-label="View"><button data-mode="day" aria-pressed="${mode === 'day'}">Day</button><button data-mode="week" aria-pressed="${mode === 'week'}">Week</button></div>
  ${duty}
  <div class="datebar">
    <button id="fPrev" aria-label="Previous ${mode}">${icon('prev')}</button>
    <div class="mid"><b>${mode === 'day' ? `${sday === today ? 'Today' : weekday(keyToMs(sday))}, ${fmtDate(keyToMs(sday))}` : `Week of ${short(weekStart(sday))}`}</b><input type="date" id="fDate" value="${sday}" aria-label="Choose a day"></div>
    <button id="fNext" aria-label="Next ${mode}">${icon('next')}</button>
  </div>
  ${body}
  ${hs.length ? `<h2 class="gh2">Recent handovers</h2><div class="set">${hs.map(x => `<button class="si" data-ho="${esc(x.id)}" ${ro ? 'disabled' : ''} aria-label="${esc(`${cgName(x.to)} took over at ${fmtTime(x.start)} ${fmtDate(x.start)}, recorded on ${actor(x.by)}. Open to correct`)}"><span class="hrow">${sw(x.to)}<span>${esc(cgName(x.to))}<small>${dayWord(x.start, now)} ${fmtTime(x.start)} · ${actor(x.by)}${x.from ? ` · from ${esc(cgName(x.from))}` : ''}${x.fix && x.fix.length ? ' · corrected' : ''}${x.note ? ` · ${esc(x.note)}` : ''}</small></span></span><span class="v">›</span></button>`).join('')}</div>` : ''}
  <p class="foot">${SCOPE_NOTE} Caregiver names are labels, not accounts: every phone joined in Sync devices sees the whole log. Example times are never filled in for you.</p>
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;
  bindRo(el, ctx);
  const again = () => renderFamily(el, ctx, ctx.now());
  el.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { mode = b.dataset.mode; again(); }));
  el.querySelector('#fPrev').addEventListener('click', () => { sday = addDays(sday, mode === 'day' ? -1 : -7); again(); });
  el.querySelector('#fNext').addEventListener('click', () => { sday = addDays(sday, mode === 'day' ? 1 : 7); again(); });
  el.querySelector('#fDate').addEventListener('change', e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { sday = e.target.value; again(); } });
  el.querySelectorAll('[data-wday]').forEach(b => b.addEventListener('click', () => { sday = b.dataset.wday; mode = 'day'; again(); }));
  if (ro) return;
  el.querySelector('#hNew').addEventListener('click', () => openHandover(ctx, null));
  el.querySelectorAll('[data-ho]').forEach(b => b.addEventListener('click', () => openHandover(ctx, ctx.store.get(b.dataset.ho))));
  const add = el.querySelector('#sAddShift');
  if (add) add.addEventListener('click', () => openShift(ctx, null, sday));
  el.querySelectorAll('[data-occ]').forEach(b => b.addEventListener('click', () => {
    const [id, k] = b.dataset.occ.split('@');
    openShift(ctx, { shift: ctx.store.get(id), day: k }, k);
  }));
}

function dayView(all, k, ro, now) {
  const r = roster(all, k);
  const rows = r.list.map(o => {
    const t = `${o.before ? '← ' : ''}${fmtTime(o.start)}–${fmtTime(o.end)}${o.after ? ' →' : ''}`;
    return `<button class="si" data-occ="${esc(o.key)}" ${ro ? 'disabled' : ''} aria-label="${esc(`${cgName(o.cg)}, ${t.replace(/[←→]/g, '')}${o.repeat ? ', repeats' : ''}${o.moved ? ', time moved by daylight saving' : ''}. Open to change`)}"><span class="hrow">${sw(o.cg)}<span>${esc(cgName(o.cg))}<small>${t}${o.before ? ' (from the day before)' : ''}${o.after ? ' (until next day)' : ''}${o.repeat ? ' · repeats' : ''}${o.moved ? ' · moved by clock change' : ''}${o.note ? ` · ${esc(o.note)}` : ''}</small></span></span><span class="v">Edit</span></button>`;
  }).join('');
  const warns = [
    ...r.gaps.map(g => `<li>No one planned ${fmtTime(g.from)}–${g.to === keyToMs(addDays(k, 1)) ? '24:00' : fmtTime(g.to)}</li>`),
    ...r.overlaps.map(o => `<li>Overlap ${esc(cgName(o.a))} & ${esc(cgName(o.b))} ${fmtTime(o.from)}–${fmtTime(o.to)}</li>`),
  ];
  return `<div class="ghead"><h2>Planned shifts</h2>${ro ? '' : '<button class="add k-fam" id="sAddShift">+ Shift</button>'}</div>
  ${r.list.length ? `<div class="set">${rows}</div>` : '<div class="empty">No shifts planned on this day.</div>'}
  ${warns.length ? `<div class="box warnbox"><h3>Check the plan</h3><ul>${warns.join('')}</ul><p class="foot">Gaps and overlaps are only shown, never filled in.</p></div>` : ''}`;
}

const weekStart = k => addDays(k, -((weekdayOf(k) + 6) % 7));
function weekView(all, k, today) {
  const s = weekStart(k);
  const cols = ORDER.map((_, i) => addDays(s, i)).map(d => {
    const list = occurrencesOn(all, d).filter(o => dayKey(o.start) === d || o.start < keyToMs(d));
    const lab = list.map(o => `${cgName(o.cg)} ${fmtTime(o.start)}–${fmtTime(o.end)}`).join(', ') || 'nothing planned';
    return `<button class="wcol${d === today ? ' now' : ''}${d === k ? ' sel' : ''}" data-wday="${d}" aria-label="${esc(`${weekday(keyToMs(d))} ${fmtDate(keyToMs(d))}: ${lab}. Open this day`)}"><span class="wd">${W[weekdayOf(d)]}<small>${+d.slice(8)}</small></span>${list.map(o => `<span class="wc cg-${o.cg}">${CG[o.cg].ini}<small>${fmtTime(Math.max(o.start, keyToMs(d))).slice(0, 2)}</small></span>`).join('')}</button>`;
  }).join('');
  return `<div class="ghead"><h2>Weekly planner</h2><span>Tap a day</span></div>
  <div class="week" role="group" aria-label="Week">${cols}</div>
  <div class="legend">${CG_IDS.map(id => `<span>${sw(id)}${CG[id].name}</span>`).join('')}</div>`;
}

// ---- shift sheet ----
// occ = { shift, day } to change an occurrence; null to add one on day k.
export function openShift(ctx, occ, k) {
  const s = occ && occ.shift, rep = !!(s && s.days && s.days.length);
  let cg = s ? s.cg : null, days = s ? [...(s.days || [])] : [], scope = 'one';
  const v = sheet(`<div class="sh"><h2>${s ? 'Change shift' : 'Add shift'}</h2><button data-close>Cancel</button></div>
    ${rep ? `<div class="seg2" role="group" aria-label="Change which days"><button data-scope="one" aria-pressed="true">Only ${esc(short(occ.day))}</button><button data-scope="future" aria-pressed="false">This and later</button></div>` : ''}
    <div class="lab">Caregiver</div><div class="seg cgseg">${CG_IDS.map(id => `<button class="chip" data-cg="${id}" aria-pressed="${cg === id}">${sw(id)}${CG[id].name}</button>`).join('')}</div>
    <div class="lab">Date</div><input type="date" id="sDay" value="${occ ? occ.day : k}">
    <div class="dt2"><label class="lab">Start<input type="time" id="sAt" value="${s ? s.at : ''}"></label><label class="lab">End<input type="time" id="sEnd" value="${s ? endText(s) : ''}"></label></div>
    <p class="hint left" id="sLen"></p>
    <div class="lab">Repeat on <small>optional</small></div><div class="wdays">${ORDER.map(d => `<button class="chip" data-wd="${d}" aria-pressed="${days.includes(d)}" aria-label="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}">${W[d].slice(0, 2)}</button>`).join('')}</div>
    <div id="untilBox"${days.length ? '' : ' hidden'}><div class="lab">Repeat until <small>optional</small></div><input type="date" id="sUntil" value="${s && s.until ? s.until : ''}"></div>
    <div class="lab">Note <small>optional</small></div><input type="text" id="sNote" maxlength="200" value="${esc(s ? s.note : '')}" autocomplete="off">
    <p class="err" id="err" hidden></p>
    <button class="save" id="sSave">${s ? 'Save changes' : 'Add shift'}</button>
    ${s ? `<button class="del" id="sDel">${rep ? 'Cancel shift…' : 'Delete shift'}</button>` : ''}
    <p class="hint left">End earlier than start means overnight. ${SCOPE_NOTE}</p>`, 'k-fam');
  const err = errBox(v), val = q => v.querySelector(q).value;
  const len = () => { const d = durFrom(val('#sAt'), val('#sEnd')); v.querySelector('#sLen').textContent = Number.isNaN(d) ? '' : `${fmtDur(d * MIN)}${d + (+val('#sAt').slice(0, 2) * 60 + +val('#sAt').slice(3)) > 1440 ? ' · ends the next day' : ''}`; };
  ['#sAt', '#sEnd'].forEach(q => v.querySelector(q).addEventListener('input', len)); len();
  v.querySelectorAll('[data-cg]').forEach(b => b.addEventListener('click', () => { cg = b.dataset.cg; v.querySelectorAll('[data-cg]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  v.querySelectorAll('[data-wd]').forEach(b => b.addEventListener('click', () => {
    const d = +b.dataset.wd; days = days.includes(d) ? days.filter(x => x !== d) : [...days, d];
    b.setAttribute('aria-pressed', String(days.includes(d))); v.querySelector('#untilBox').hidden = !days.length;
  }));
  v.querySelectorAll('[data-scope]').forEach(b => b.addEventListener('click', () => { scope = b.dataset.scope; v.querySelectorAll('[data-scope]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  v.querySelector('#sSave').addEventListener('click', () => {
    const at = val('#sAt'), dur = durFrom(at, val('#sEnd')), day = val('#sDay');
    const values = { cg, at, dur, days: [...days].sort(), until: days.length ? val('#sUntil') || null : null, note: val('#sNote').trim() };
    const next = { id: s ? s.id : ctx.store.newId(), type: 'shift', start: s ? s.start : ctx.now(), from: day, skip: s ? s.skip || [] : [], series: s ? s.series || null : null, ...values };
    if (err(shiftProblem(next))) return;
    if (!s) return ctx.save(() => ctx.store.add(next), `Shift added · ${cgName(cg)} ${at}`, () => ctx.store.remove(next.id));
    if (!rep) return ctx.save(() => ctx.store.put(next), 'Shift changed', () => ctx.store.put(s));
    if (scope === 'one') {
      const r = editOne(s, occ.day, { ...values, days: [], until: null, start: ctx.now() }, ctx.store.newId());
      r.one.from = day;
      if (err(shiftProblem(r.one))) return;
      return ctx.save(() => ctx.store.swap([r.series, r.one], []), `Changed only ${short(occ.day)}`, () => ctx.store.swap([s], [r.one.id]));
    }
    const r = editFuture(s, occ.day, { ...values, from: day }, ctx.store.newId());
    if (r.next) r.next.from = day > occ.day ? day : occ.day;
    if (err(shiftProblem(r.next || r.old))) return;
    ctx.save(() => ctx.store.swap(r.next ? [r.old, r.next] : [r.old], []), 'Shift changed from ' + short(occ.day), () => ctx.store.swap([s], r.next ? [r.next.id] : []));
  });
  const del = v.querySelector('#sDel');
  if (del) del.addEventListener('click', () => {
    if (!rep) return ctx.save(() => ctx.store.remove(s.id), 'Shift deleted', () => ctx.store.add(s));
    if (scope === 'one') { const n = skipOne(s, occ.day); return ctx.save(() => ctx.store.put(n), `Cancelled only ${short(occ.day)}`, () => ctx.store.put(s)); }
    const n = endFrom(s, occ.day);
    ctx.save(() => (n ? ctx.store.put(n) : ctx.store.remove(s.id)), `Cancelled from ${short(occ.day)} on · earlier days kept`, () => ctx.store.put(s));
  });
}

// ---- handover sheet ----
// h = an existing handover to correct (keeps the old values in its audit list), or null to record one.
export function openHandover(ctx, h) {
  const now = ctx.now(), all = ctx.store.all(), cur = onDuty(all, now);
  let to = h ? h.to : null;
  const sm = handoverSummary(all, now), c = checklist(all, dayKey(now));
  const side = all.find(e => e.type === 'side' && e.day === dayKey(now));
  const line = (t, x) => `<div class="si"><span>${t}</span><span class="v">${x}</span></div>`;
  const summary = `<div class="lab">Since the last handover · as logged</div><div class="set small">
    ${line('Last feed', sm.feed ? `${dayWord(sm.feed.start, now) === 'Today' ? '' : 'Yesterday '}${fmtTime(sm.feed.start)} · ${sm.feed.ml} ml` : 'Not logged')}
    ${line('Sleep', sm.sleeping ? `Asleep since ${fmtTime(sm.sleep.start)}` : sm.sleep ? `Last woke ${fmtTime(sm.sleep.end)}` : 'Not logged')}
    ${line('Last diaper', sm.diaper ? `${fmtTime(sm.diaper.start)} · ${cap(sm.diaper.kind)}` : 'Not logged')}
    ${line('Last spit-up', sm.spitup ? `${fmtTime(sm.spitup.start)} · ${cap(sm.spitup.size)}` : 'Not logged')}
    ${c.items.length ? line('Vitamins today', `${c.done}/${c.items.length} logged`) : ''}
    ${line('Pick up from', side ? `${cap(side.side)} side` : 'Not confirmed today')}</div>`;
  const v = sheet(`<div class="sh"><div><h2>${h ? 'Correct handover' : 'Hand over'}</h2><p class="sub2">${h ? `Recorded on ${actor(h.by)}` : cur ? `On duty now: ${esc(cgName(cur.to))}` : 'No one confirmed yet'}</p></div><button data-close>Cancel</button></div>
    <div class="lab">Who is on duty from now?</div><div class="seg cgseg">${CG_IDS.map(id => `<button class="chip" data-cg="${id}" aria-pressed="${to === id}">${sw(id)}${CG[id].name}</button>`).join('')}</div>
    <div data-when></div>
    <div class="lab">Handover note <small>optional</small></div><input type="text" id="hNote" maxlength="200" value="${esc(h ? h.note : '')}" placeholder="e.g. last bottle was half finished" autocomplete="off">
    ${h ? '' : summary}
    ${h && h.fix && h.fix.length ? `<div class="lab">Earlier versions</div><div class="set small">${h.fix.map(f => line(`${fmtTime(f.at)} ${fmtDate(f.at).slice(0, 5)} · ${actor(f.by)}`, `was ${esc(cgName(f.to))} at ${fmtTime(f.start)}`)).join('')}</div>` : ''}
    <p class="err" id="err" hidden></p>
    <button class="save" id="hSave">${h ? 'Save correction' : 'Confirm handover'}</button>
    ${h ? '<button class="del" id="hDel">Delete (recorded by mistake)</button>' : ''}
    <p class="hint left">Only this button records who is on duty. It does not change who logged feeds, sleeps or diapers.</p>`, 'k-fam');
  const err = errBox(v);
  const p = picker(v.querySelector('[data-when]'), { label: 'Time', now, initial: h ? h.start : now, onChange: () => err('') });
  v.querySelectorAll('[data-cg]').forEach(b => b.addEventListener('click', () => { to = b.dataset.cg; err(''); v.querySelectorAll('[data-cg]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  v.querySelector('#hSave').addEventListener('click', () => {
    if (!to) return err('Choose who is on duty.');
    const t = p.isNow() ? ctx.now() : p.get();
    if (err(timeProblem(t, ctx.now()))) return;
    const note = v.querySelector('#hNote').value.trim();
    v.querySelector('#hSave').disabled = true;
    if (h) {
      const sy = ctx.store.syncState();
      const n = correctHandover(h, t, to, note, sy ? sy.who : '', ctx.now());
      return ctx.save(() => ctx.store.put(n), `Handover corrected · ${cgName(to)} ${fmtTime(t)}`, () => ctx.store.put(h));
    }
    const e = handoverEntry(ctx.store.newId(), ctx.store.all(), t, to, note, ctx.now());
    ctx.save(() => ctx.store.add(e), `${cgName(to)} is on duty · ${fmtTime(t)}`, () => ctx.store.remove(e.id), m => { err(m); v.querySelector('#hSave').disabled = false; });
  });
  const del = v.querySelector('#hDel');
  if (del) del.addEventListener('click', () => ctx.save(() => ctx.store.remove(h.id), 'Handover deleted', () => ctx.store.add(h)));
}

export { closeSheet };
