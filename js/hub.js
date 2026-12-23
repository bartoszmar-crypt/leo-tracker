// Trends (growth first, then what was logged), More, and Privacy & help.
import { dayBounds, fmtDate, fmtDur, fmtTime, weekday, backupDue } from './calc.js';
import { KEYS, fmtKey, measures, percentile, pctText } from './growth-calc.js';
import { analytics } from './stats-calc.js';
import { statsRange, setStatsPeriod, fmtVal } from './stats.js';
import { spitupIn } from './spitup-calc.js';
import { nextVisit, whenText } from './medical-calc.js';
import { freshOf } from './fresh.js';
import { reviewList } from './review.js';
import { copyAt } from './recover.js';
import { VERSION } from './version.js';
import { icon } from './icons.js';
import { esc, roBanner, bindRo, backBtn, DISC } from './views.js';

const PER = [[1, 'Today'], [7, '7D'], [14, '14D'], [30, '30D']], MOREP = [[90, '90D'], ['all', 'All']];
const LABEL = { weightG: 'Weight', lengthCm: 'Length', headCm: 'Head' };
let wide = false;

export function renderTrends(el, ctx, now) {
  const all = ctx.store.all(), st = ctx.store.settings(), ro = !!ctx.store.readOnly, ms = measures(all).reverse(), { period, range: r } = statsRange(all, now);
  if (MOREP.some(([v]) => v === period)) wide = true;
  const last = KEYS.map(k => ({ k, m: ms.find(x => x[k] != null) })).filter(x => x.m);
  const growth = last.length
    ? `<div class="gnow">${last.map(({ k, m }) => { const p = st.birthDate && st.sex ? pctText(percentile(k, m[k], st.sex, st.birthDate, m.start)) : ''; return `<div><small>${LABEL[k]}</small><b>${fmtKey(k, m[k])}</b><small>${p ? `WHO ${p}` : ''}</small><small>${fmtDate(m.start)}</small></div>`; }).join('')}</div>`
    : '<p class="vnone">No measurement yet.</p>';
  const per = a => (a.single ? (a.loggedDays ? 'so far today' : 'nothing logged today') : a.base ? `per day · ${a.base} finished ${a.base === 1 ? 'day' : 'days'} with entries` : 'no finished day with entries');
  const card = (cat, k, t, n, lines, go) => `<button class="c ${k}" ${go} aria-label="${t}: ${n}. ${lines.join('. ')}. Open details"><span class="t">${icon(k === 'k-spit' ? 'spit' : cat)}<span>${t}</span><span class="chev" aria-hidden="true">›</span></span><span class="n">${n}</span>${lines.map(x => `<span class="d">${x}</span>`).join('')}</button>`;
  const f = analytics(all, 'feed', r, now), s = analytics(all, 'sleep', r, now), d = analytics(all, 'diaper', r, now), sp = spitupIn(all, r.from, now);
  const n1 = v => (v == null ? '–' : fmtVal(v, 'count')), days = r.n === 1 ? 'today' : `${fmtDate(r.from).slice(0, 5)} – ${fmtDate(now).slice(0, 5)}`;
  el.innerHTML = `${roBanner(ctx)}<h1>Trends</h1><p class="date">What was logged, not a medical assessment</p>
  <div class="box k-grow gbox"><div class="vh"><h2>${icon('growth')}Growth</h2>${ro ? '' : '<button class="chip" id="tAdd">+ Add</button>'}</div>${growth}
    <button class="btn" data-go="growth">Charts and WHO curves ›</button></div>
  <h2 class="gh2">Logged activity</h2>
  <div class="pchips" role="group" aria-label="Period">${[...PER, ...(wide ? MOREP : [])].map(([v, t]) => `<button data-per="${v}" aria-pressed="${v === period}">${t}</button>`).join('')}${wide ? '' : '<button id="tMore" aria-expanded="false">More</button>'}</div>
  <p class="cov">${period === 'custom' ? 'Dates you chose in the details · ' : ''}${days}${r.n > 1 ? ' · today is not in the averages' : ''}. Leo counts what was logged. It cannot know if something was left out.</p>
  <div class="cards">
    ${card('feed', 'k-feed', 'Feeding', fmtVal(f.mlPerDay, 'ml'), [`${n1(f.feedsPerDay)} feeds`, per(f)], 'data-go="stats" data-cat="feed"')}
    ${card('sleep', 'k-sleep', 'Sleep', fmtVal(s.sleepPerDay, 'ms'), [`${n1(s.sessionsPerDay)} sleeps`, per(s)], 'data-go="stats" data-cat="sleep"')}
    ${card('diaper', 'k-diaper', 'Diapers', n1(d.perDay), [`wee ${n1(d.wetPerDay)} · poo ${n1(d.dirtyPerDay)}`, per(d)], 'data-go="stats" data-cat="diaper"')}
    ${card('spitup', 'k-spit', 'Spit-ups', String(sp.count), [r.n === 1 ? 'logged today' : `logged on ${sp.days} of ${r.n} days`, `S ${sp.by.small} · M ${sp.by.medium} · L ${sp.by.large}`], 'data-go="spitup"')}
  </div>${DISC}`;
  bindRo(el, ctx);
  el.querySelectorAll('[data-per]').forEach(b => b.addEventListener('click', () => { const v = b.dataset.per; setStatsPeriod(v === 'all' ? v : +v); ctx.refresh(); el.querySelector(`[data-per="${v}"]`).focus({ preventScroll: true }); }));
  const more = el.querySelector('#tMore'), add = el.querySelector('#tAdd');
  if (more) more.addEventListener('click', () => { wide = true; ctx.refresh(); el.querySelector('[data-per="90"]').focus({ preventScroll: true }); });
  if (add) add.addEventListener('click', () => ctx.openMeasure());
}

export function renderMore(el, ctx, now) {
  const all = ctx.store.all(), nv = nextVisit(all, now), pre = !!ctx.preview;
  const fr = freshOf(ctx, now), chk = reviewList(ctx, now).length, bk = backupDue(copyAt(ctx.store.settings()), now);
  const link = (go, ic, t, sub) => `<button class="si" data-go="${go}"><span class="hrow">${icon(ic)}<span>${t}<small>${sub}</small></span></span><span class="v">›</span></button>`;
  el.innerHTML = `${roBanner(ctx)}<h1>More</h1><p class="date">Your private log</p>
  <div class="set">
    ${link('medical', 'medical', 'Medical visits', nv ? `Next: ${esc(nv.title)}, ${weekday(nv.start).slice(0, 3)} ${fmtDate(nv.start).slice(0, 5)} ${fmtTime(nv.start)} · ${whenText(nv.start, now)}` : 'Appointments, questions, documents, notes')}
    ${link('growth', 'growth', 'Growth', 'Measurements and WHO curves')}
    ${pre ? '' : link('settings', 'settings', 'Settings', 'Appearance, feeding interval, time zone, what Today shows')}
    ${pre ? '' : link('recover', 'shield', 'Sync &amp; recovery', `${esc(fr.text)} · ${bk.days == null ? 'no confirmed backup copy yet' : bk.due ? `backup copy ${bk.days} days old` : 'backup copy confirmed'}`)}
    ${chk ? link('review', 'people', 'Check together', `${chk} logged differently on two phones`) : ''}
    ${link('help', 'list', 'Privacy &amp; help', 'Where the data is, how things work')}
  </div>
  <div class="box"><h3>AI assistance is suspended</h3><p class="foot">Nothing is sent to any AI service. Documents, recordings and summaries already saved in Medical stay readable.</p></div>
  <p class="foot">Leo, version ${VERSION}</p>${DISC}`;
  bindRo(el, ctx);
}

const HELP = [
  ['Where is the data?', 'On this phone. Sync sends entries only after locking them with a key that stays on your phones. Photos, PDFs and recordings never leave the phone unless you put them in a backup file. No account, no tracking, no advertising.'],
  ['What does "Shared log received" mean?', 'This phone got an answer from the shared log at that time. It does not prove that the other phone has already sent everything.'],
  ['Is the shared log a backup?', 'No. A mistake or a delete is shared too. Make an encrypted backup file in Sync & recovery and keep it off this phone.'],
  ['Two phones logged different things', 'Leo keeps both versions and never picks one by itself. Look under Check together and decide.'],
  ['What are the estimated feeds?', 'The last logged feed plus the interval you set, three times. Only arithmetic. It does not say when Leo should eat.'],
  ['"Not logged"', 'Nobody tapped it here. It does not mean that it did not happen, and it does not mean that it should.'],
  ['Changing side', 'Which side Leo is handled from when changing that day. It has nothing to do with feeding or with the position for sleep.'],
  ['WHO curves', 'WHO Child Growth Standards, 0 to 24 months, as plain numbers. They compare a measurement with a reference; they do not judge it.'],
  ['A phone is lost', 'On the phone you still have: Sync & recovery, New key (lost phone). The lost phone stops getting new entries. What is already on it stays there.'],
];
export function renderHelp(el, ctx) {
  el.innerHTML = `${backBtn(ctx, 'help')}<h1>Privacy &amp; help</h1><div class="helps">${HELP.map(([q, a]) => `<details class="hp"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>${DISC}`;
}
