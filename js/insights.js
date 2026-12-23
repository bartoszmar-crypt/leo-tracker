// Insight cards (1.16) for the existing analytics screens: Feeding, Sleep, Diapers (stats.js) and Spit-up (spitup.js).
// Descriptive only: each card says its period, counts and what was left out. Never on Today. Numbers from insights-calc.js.
import { fmtDur, cap } from './calc.js';
import { doneRange, feedInsights, sleepInsights, spitInsights, diaperInsights, hourLabel, latLabel, MIN_DATES, MIN_RECS } from './insights-calc.js';

const card = (k, cat, title, value, text) => `<div class="ins k-${k}"><small>${cat}</small><b>${title}</b><div class="iv">${value}</div><p>${text}</p></div>`;
const low = (k, cat, title, what) => card(k, cat, title, '<span class="na">Not enough data</span>', `Needs at least ${MIN_DATES} dates with logs and ${MIN_RECS} ${what}.`);
const per = r => `${r.n} finished ${r.n === 1 ? 'day' : 'days'}`;
const pct = x => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 100))}%`;

// r = the screen's selected range { from, to }. Today is never included.
export function insightsHead(r, now) {
  const d = doneRange(r, now);
  return { d, head: d.n ? `<p class="cov">${per(d)} · today not included · days with nothing logged are unknown, not zero</p>` : '<p class="cov">Today has no finished day yet. Pick 7D or longer.</p>' };
}

export function feedCards(all, r, now) {
  const { d, head } = insightsHead(r, now);
  if (!d.n) return head;
  const f = feedInsights(all, d);
  const vol = !f.ok ? low('feed', 'Feeding', 'Average recorded volume', 'feeds')
    : card('feed', 'Feeding', 'Average recorded volume', `${Math.round(f.mean)} ml`, `Per recorded feed: ${f.feeds} feeds on ${f.dates} dates. ${f.change != null ? `Previous ${d.n} days: ${Math.round(f.prev.mean)} ml (${pct(f.change)}, ${f.prev.feeds} feeds).` : `Previous ${d.n} days: not enough data to compare (${f.prev.feeds} feeds on ${f.prev.dates} dates).`}`);
  const hrs = !f.ok ? '' : card('feed', 'Feeding', 'Most often logged hours', f.hours.map(h => hourLabel(h.h)).join(' · '), f.hours.map(h => `${hourLabel(h.h)}: ${h.c} of ${f.feeds} feeds (${Math.round(h.share * 100)}%)`).join('. ') + '. Times you logged, not a schedule.');
  return head + vol + hrs;
}

export function sleepCards(all, r, now) {
  const { d, head } = insightsHead(r, now);
  if (!d.n) return '';
  const s = sleepInsights(all, d, now);
  const lg = !s.ok ? low('sleep', 'Sleep', 'Longest sessions', 'finished sleeps')
    : card('sleep', 'Sleep', `Longest ${s.longest.n} sleeps started`, s.longest.hours.map(h => `${hourLabel(h.h).slice(0, 5)}`).join(' · '), `${s.longest.hours.map(h => `${h.c} started ${hourLabel(h.h)}`).join(', ')}. Longest one ${fmtDur(s.longest.ms)}. From ${s.sessions} finished sleeps on ${s.dates} dates.`);
  const gp = s.gaps.median == null ? '' : card('sleep', 'Sleep', 'Typical gap between logged sleeps', fmtDur(s.gaps.median), `Median of ${s.gaps.n} gaps. Time between logged sleeps is unlogged time; it does not prove Leo was awake. Gaps over 12 h are left out.`);
  return head + lg + gp;
}

export function diaperCards(all, r, now) {
  const { d, head } = insightsHead(r, now);
  if (!d.n) return head;
  const x = diaperInsights(all, d);
  if (!x.ok) return head + low('diaper', 'Diapers', 'Diaper changes', 'changes');
  const cnt = card('diaper', 'Diapers', 'Diaper changes', `${x.changes}`, `${x.wet} wet (wee or both) · ${x.dirty} dirty (poo or both), on ${x.dates} dates. “Both” is one change, counted once as wet and once as dirty.`);
  const sz = !x.modeOk ? card('diaper', 'Diapers', 'Wee size', '<span class="na">Not enough sizes given</span>', `${x.known} wet diapers with a size, ${x.unknown} without. Needs ${MIN_RECS} with a size on ${MIN_DATES} dates.`)
    : card('diaper', 'Diapers', x.mode.length > 1 ? 'Most common wee sizes (tie)' : 'Most common known wee size', x.mode.map(cap).join(' & '), `Small ${x.sizes.small} · Medium ${x.sizes.medium} · Big ${x.sizes.big} of ${x.known} with a size; ${x.unknown} not given (left out). A caregiver’s guess, not a volume.`);
  return head + cnt + sz;
}

export function spitCards(all, r, now) {
  const { d, head } = insightsHead(r, now);
  if (!d.n) return head;
  const s = spitInsights(all, d);
  const lat = !s.ok ? low('spit', 'Spit-up', 'Timing after feeding', 'spit-ups linked to a feed')
    : card('spit', 'Spit-up', 'Timing after the feed before', (() => { const top = s.bins.slice().sort((a, b) => b.c - a.c)[0]; return latLabel(top.bin); })(),
      `${s.bins.filter(b => b.c).map(b => `${latLabel(b.bin)}: ${b.c}`).join(' · ')}. ${s.linked} of ${s.spitups} spit-ups linked to a logged feed${s.unlinked ? `; ${s.unlinked} with no feed before were left out` : ''}.`);
  const bv = s.byVolume;
  const vol = !bv ? '' : !(bv.lo.ok && bv.hi.ok) ? card('spit', 'Spit-up', 'By feed volume', '<span class="na">Not enough data</span>', `Needs ${MIN_RECS} feeds on ${MIN_DATES} dates in each group (≤${Math.round(bv.mid)} ml: ${bv.lo.feeds}, more: ${bv.hi.feeds}).`)
    : card('spit', 'Spit-up', 'Feeds followed by a spit-up', `${Math.round(bv.lo.followed / bv.lo.feeds * 100)}% · ${Math.round(bv.hi.followed / bv.hi.feeds * 100)}%`,
      `Feeds of ${Math.round(bv.mid)} ml or less: ${bv.lo.followed} of ${bv.lo.feeds}. Larger feeds: ${bv.hi.followed} of ${bv.hi.feeds}. A spit-up before the next feed counts.${bv.open ? ' The last feed (no next feed yet) is left out.' : ''} Logged together, not a cause.`);
  return `<h2 class="gh2">Patterns</h2>${head}${lat}${vol}`;
}
