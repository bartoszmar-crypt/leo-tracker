// Today: since the last feed, the three estimates, sleep, the four totals of the day, then shortcuts and the last three entries.
import { dayBounds, fmtDate, fmtTime, fmtDur, weekday, feedStats, sleepStats, diaperStats, currentSleep, feedPlan, dayTag, backupDue } from './calc.js';
import { ageText } from './growth-calc.js';
import { spitupDay } from './spitup-calc.js';
import { freshOf } from './fresh.js';
import { reviewList } from './review.js';
import { copyAt } from './recover.js';
import { NAME } from './sync-core.js';
import { dayKey, checklist, vitState, sideFor } from './care-calc.js';
import { runs, dailyCare } from './activity-calc.js';
import { nextVisit, whenText } from './medical-calc.js';
import { recent, lastMeasure } from './list-calc.js';
import { listRow, bindRows } from './history.js';
import { icon } from './icons.js';
import { esc, roBanner, bindRo, DISC } from './views.js';

// The three estimated feeds: last feed + the parent's own interval. Only an estimate; nothing here says when Leo should eat.
export function estimates(fp, iv, now, twoVersions = false) {
  const head = `<div class="esth"><b>Estimated feeds</b>${iv ? `<span>Your interval: ${iv % 60 ? fmtDur(iv * 60000, true) : iv / 60 + ' h'}</span>` : ''}</div>`;
  if (twoVersions) return `<div class="est">${head}<p>The last feed has two versions, so there is no estimate yet.</p><button class="lnk" data-go="review">Check together ›</button></div>`;
  if (fp.state === 'nofeed') return `<div class="est">${head}<p>No feed logged yet</p></div>`;
  if (fp.state === 'unset') return `<div class="est">${head}<button class="lnk" data-go="settings">Set your interval (optional)</button></div>`;
  const p = fp.passed, pd = p == null ? '' : dayTag(p, now);
  return `<div class="est">${head}
    <ol class="est3">${fp.times.map((t, i) => `<li${i ? '' : ' class="first"'}><b>~${fmtTime(t)}</b><small>${[dayTag(t, now), !i && fp.exact ? 'now (estimate)' : ''].filter(Boolean).join(' · ') || (i ? 'Then' : 'Nearest')}</small></li>`).join('')}</ol>
    ${p == null ? '' : `<p>Earlier estimate passed at ${fmtTime(p)}${pd ? ` ${pd === 'Yesterday' ? 'yesterday' : pd}` : ''}</p>`}</div>`;
}

// Optional blocks a parent can hide in Settings (this phone only). The last feed, estimates, sleep and totals always stay.
export const BLOCKS = [['growth', 'Growth'], ['care', 'Daily care'], ['visit', 'Next appointment'], ['recent', 'Recent entries']];
export const hiddenBlocks = () => { try { return (localStorage.getItem('leo-today-hide') || '').split(',').filter(Boolean); } catch { return []; } };
export function setBlock(id, on) { try { localStorage.setItem('leo-today-hide', [...hiddenBlocks().filter(x => x !== id), ...(on ? [] : [id])].join(',')); return true; } catch { return false; } }

// One line for Daily care, or '' when nothing is set up.
export function careLine(all, now, fresh) {
  const c = checklist(all, dayKey(now)), s = sideFor(all, now), run = runs(all)[0], d = dailyCare(all, dayKey(now)), out = [];
  const st = c.items.map(x => vitState(x, fresh));
  if (st.includes('conflict')) out.push('Conflicting vitamin logs');
  else if (st.includes('uncertain')) out.push('Shared status uncertain');
  else if (c.items.length === 1) out.push(`${c.items[0].item.name} ${c.items[0].log ? `logged ${fmtTime(c.items[0].log.start)}` : 'not logged'}`);
  else if (c.items.length) out.push(`${c.done} of ${c.items.length} vitamins logged`);
  if (s.side) out.push(`${s.side === 'left' ? 'Left' : 'Right'} side${s.confirmed ? '' : ' suggested'}`);
  if (run) out.push('Timer running'); else if (d.planned) out.push(`${d.done} of ${d.planned} activities`);
  return out.join(' · ');
}

export function renderToday(el, ctx, now) {
  const { store } = ctx, all = store.all(), st = store.settings(), b = dayBounds(now), hide = hiddenBlocks();
  const f = feedStats(all, b), s = sleepStats(all, b, now), d = diaperStats(all, b), sp = spitupDay(all, b);
  const fp = feedPlan(all, st.intervalMin, now), last = fp.last, fr = freshOf(ctx, now), open = reviewList(ctx, now), chk = open.length, bk = backupDue(copyAt(st), now);
  const chev = '<span class="chev" aria-hidden="true">›</span>';
  const notices = ctx.preview ? '' : [
    chk ? `<button class="banner act" data-go="review"><span>${chk} ${chk === 1 ? 'thing' : 'things'} logged differently on two phones</span><b>Check ›</b></button>` : '',
    fr.ok ? '' : `<button class="banner act" data-go="recover"><span>${esc(fr.text)}</span><b>Open ›</b></button>`,
    all.length && bk.due ? `<button class="banner act quiet" data-go="recover"><span>${bk.days == null ? 'No confirmed backup copy yet' : `Last backup copy ${bk.days} days ago`}</span><b>Back up ›</b></button>` : '',
  ].join('');
  const hero = last
    ? `<div class="big">${fmtDur(now - last.start)}</div><p class="lastf"><b>${dayTag(last.start, now) ? dayTag(last.start, now) + ' ' : ''}${fmtTime(last.start)}</b> · ${last.ml} ml ${esc(last.milk)}${NAME[last.by] ? ` · ${NAME[last.by]}` : ''}</p>`
    : '<div class="big">–</div><p class="lastf">No feed logged yet</p>';

  const sleeping = currentSleep(all);
  const woke = sleeping ? null : all.filter(e => e.type === 'sleep' && e.end != null && e.end <= now).reduce((m, e) => (!m || e.end > m.end ? e : m), null);
  const sl = sleeping ? ['sleep', 'Leo is asleep', `Since ${dayTag(sleeping.start, now) ? dayTag(sleeping.start, now).toLowerCase() + ' ' : ''}${fmtTime(sleeping.start)}`, fmtDur(now - sleeping.start, true)]
    : woke ? ['sun', 'Leo is awake', `Since ${dayTag(woke.end, now) ? dayTag(woke.end, now).toLowerCase() + ' ' : ''}${fmtTime(woke.end)}`, fmtDur(now - woke.end, true)] : ['sun', 'No sleep logged', 'Tap Sleep below when Leo falls asleep', '–'];
  const tile = (cat, k, t, n, sub, label) => `<button class="c ${k}" data-go="${cat === 'spitup' ? 'spitup' : 'stats'}"${cat === 'spitup' ? '' : ` data-cat="${cat}"`} aria-label="${label}. Open details"><span class="t">${icon(k === 'k-spit' ? 'spit' : cat)}<span>${t}</span>${chev}</span><span class="n">${n}</span><span class="d">${sub}</span></button>`;

  const nv = nextVisit(all, now), m = lastMeasure(all), care = careLine(all, now, fr.ok);
  const link = (go, ic, t, sub, extra = '') => `<button class="si" data-go="${go}"${extra}><span class="hrow">${icon(ic)}<span>${t}<small>${sub}</small></span></span><span class="v">›</span></button>`;
  const links = [
    hide.includes('growth') ? '' : link('growth', 'growth', 'Growth', m ? `${m.text} · ${m.date}` : 'No measurement yet'),
    hide.includes('care') || !care ? '' : link('care', 'pill', 'Daily care', esc(care)),
    hide.includes('visit') || !nv ? '' : link('medical', 'calendar', esc(nv.title), `Next appointment · ${weekday(nv.start).slice(0, 3)} ${fmtDate(nv.start).slice(0, 5)} ${fmtTime(nv.start)} · ${whenText(nv.start, now)}`, ` data-visit="${esc(nv.id)}"`),
  ].join('');
  const rec = hide.includes('recent') ? [] : recent(all, now, dayBounds);

  el.innerHTML = `${roBanner(ctx)}
  <div class="top"><h1>Leo today</h1><button class="gear" data-go="settings" aria-label="Settings">${icon('settings')}</button></div>
  <p class="date">${weekday(now)} ${fmtDate(now)} · ${fmtTime(now)}${st.birthDate ? ` · ${esc(ageText(st.birthDate, now))}` : ''}</p>
  ${ctx.preview ? '' : fr.ok ? `<p class="fresh">${esc(fr.text)}</p>` : ''}
  ${notices}
  <div class="hero k-feed"><h2 class="lbl">${icon('feed')}Since last feed</h2>${hero}${estimates(fp, st.intervalMin, now, !!last && open.some(i => i.kind === 'alt' && i.alt.rid === last.id))}</div>
  <div class="sleepnow">${icon(sl[0])}<span class="tx"><b>${sl[1]}</b><small>${sl[2]}</small></span><span class="dur2">${sl[3]}</span></div>
  <div class="cards" role="group" aria-label="Logged today">
    ${tile('feed', 'k-feed', 'Feeding', `${f.ml} ml`, `${f.count} logged ${f.count === 1 ? 'feed' : 'feeds'}`, `Feeding today: ${f.ml} ml, ${f.count} logged ${f.count === 1 ? 'feed' : 'feeds'}`)}
    ${tile('sleep', 'k-sleep', 'Sleep', s.count ? fmtDur(s.total, true) : '–', s.conflict ? 'Provisional: sleeps overlap' : s.count ? 'Recorded today' : 'Nothing logged today', `Sleep recorded today: ${s.count ? fmtDur(s.total) : 'nothing logged'}`)}
    ${tile('diaper', 'k-diaper', 'Diapers', `${d.wee} · ${d.poo}`, 'wee · poo, logged today', `Diapers logged today: ${d.wee} wee, ${d.poo} poo`)}
    ${tile('spitup', 'k-spit', 'Spit-ups', String(sp.count), sp.count ? `S ${sp.by.small} · M ${sp.by.medium} · L ${sp.by.large}` : 'None logged today', `Spit-ups logged today: ${sp.count}${sp.count ? `, small ${sp.by.small}, medium ${sp.by.medium}, large ${sp.by.large}` : ''}`)}
  </div>
  ${links ? `<div class="set">${links}</div>` : ''}
  ${rec.length ? `<div class="ghead"><h2>Recent</h2><button data-go="history">History ›</button></div><div class="hlist">${rec.map(r => listRow(r, { ro: !!store.readOnly, day: dayTag(r.time, now) })).join('')}</div>` : ''}
  ${DISC}`;
  bindRo(el, ctx);
  bindRows(el, ctx);
}
