// "Check together" screen: overlapping sleeps, the same vitamin reported twice, and one record changed on two phones.
import { fmtDate, fmtTime, fmtDur, weekday, cap, weeSizeOf } from './calc.js';
import { issues } from './review-calc.js';
import { NAME } from './sync-core.js';
import { esc, roBanner, bindRo, backBtn } from './views.js';

export const reviewList = (ctx, now) => (ctx.preview ? [] : issues(ctx.store.all(), ctx.store.alts(), now));
const by = e => (NAME[e.by] ? `Logged by ${NAME[e.by]}${e.ed && e.ed !== e.by ? `, changed by ${NAME[e.ed]}` : ''}` : 'Author unknown');
const when = t => `${weekday(t).slice(0, 3)} ${fmtDate(t).slice(0, 5)} ${fmtTime(t)}`;

// One line that says what a record is, for any type.
export function describe(e, now) {
  switch (e.type) {
    case 'sleep': return `${when(e.start)} to ${e.end == null ? 'now, still running' : fmtTime(e.end)} · ${fmtDur((e.end ?? now) - e.start)}`;
    case 'feed': return `Feed ${when(e.start)} · ${e.ml} ml ${e.milk}`;
    case 'diaper': return `Diaper ${when(e.start)} · ${weeSizeOf(e) ? weeSizeOf(e) + ' ' : ''}${e.kind}`;
    case 'spitup': return `Spit-up ${when(e.start)} · ${e.size}`;
    case 'vit': return `${e.name} · logged as given ${when(e.start)}`;
    case 'side': return `Changing side ${e.day.split('-').reverse().join('/')} · ${e.side}`;
    case 'measure': return `Measurement ${when(e.start)}${e.weightG ? ` · ${e.weightG} g` : ''}${e.lengthCm ? ` · ${e.lengthCm} cm` : ''}${e.headCm ? ` · head ${e.headCm} cm` : ''}`;
    case 'visit': return `Visit ${when(e.start)} · ${e.title}`;
    case 'vitcfg': return `Vitamin item · ${e.name}`;
    case 'actdef': return `Activity · ${e.name}`;
    default: return `${cap(e.type)} ${when(e.start)}${e.name ? ` · ${e.name}` : ''}`;
  }
}
const card = (e, now, extra = '') => `<div class="cand"><b>${esc(describe(e, now))}</b><small>${esc(by(e))}${e.note ? ` · ${esc(e.note)}` : ''}</small>${extra}</div>`;

export function renderReview(el, ctx, now) {
  const list = reviewList(ctx, now);
  const body = list.map((i, n) => {
    if (i.kind === 'sleep') return `<section class="box rvw"><h2>These sleeps overlap</h2><p class="hint left">The day total counts shared minutes once until you check.</p>
      ${i.entries.map(e => card(e, now, `<div class="row2b"><button class="btn" data-edit="${esc(e.id)}">Correct times</button><button class="btn" data-del="${esc(e.id)}">Remove this one</button></div>`)).join('')}
      <button class="btn" data-both="${n}">Keep all as they are</button></section>`;
    if (i.kind === 'vit') return `<section class="box rvw"><h2>${esc(i.entries[0].name)}: ${i.entries.length} reports for ${i.entries[0].day.split('-').reverse().join('/')}</h2>
      <p class="hint left">Two people logged it. Leo cannot know if it was given once or more. Talk to each other, then choose.</p>
      ${i.entries.map(e => card(e, now, `<button class="btn" data-del="${esc(e.id)}">Logged by mistake · remove</button>`)).join('')}
      <button class="btn" data-both="${n}">Both reports are right</button></section>`;
    const gone = !i.current;
    return `<section class="box rvw"><h2>${i.alt.why === 'deleted' ? 'Deleted on one phone, changed on the other' : 'Changed on two phones'}</h2>
      <h3>In the log now</h3>${gone ? '<div class="cand"><b>Deleted</b></div>' : card(i.current, now)}
      <h3>The other version</h3>${card(i.alt.alt, now)}
      <div class="row2b"><button class="btn pri" data-keep="${esc(i.alt.id)}">${gone ? 'Keep it deleted' : 'Keep what is in the log'}</button><button class="btn" data-use="${esc(i.alt.id)}">${gone ? 'Bring it back' : 'Use the other version'}</button></div></section>`;
  }).join('');
  el.innerHTML = `${roBanner(ctx)}${backBtn(ctx, 'review')}<h1>Check together</h1>
  <p class="date">${list.length ? `${list.length} ${list.length === 1 ? 'thing' : 'things'} logged differently on two phones` : 'Nothing to check'}</p>
  ${body || '<div class="empty">Both phones agree.</div>'}
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;
  bindRo(el, ctx);
  const st = ctx.store, on = (s, f) => el.querySelectorAll(s).forEach(b => b.addEventListener('click', () => { b.disabled = true; f(b); }));
  on('[data-edit]', b => { b.disabled = false; ctx.openEdit(b.dataset.edit); });
  on('[data-del]', b => ctx.save(() => st.remove(b.dataset.del), 'Removed', true));
  on('[data-both]', b => ctx.save(() => st.batch({ put: list[+b.dataset.both].entries.map(e => ({ ...e, rv: true })) }), 'Kept as logged', true));
  on('[data-keep]', b => ctx.save(() => st.settle(b.dataset.keep, false), 'Kept'));
  on('[data-use]', b => ctx.save(() => st.settle(b.dataset.use, true), 'The other version is in the log'));
}
