// Spit-up: quick sheet (two taps: button, then size) and the Spit-up screen with stats for Today / 7 / 14 / 30 days.
// Sizes are the parent's rough guess. Counts only; the app does not judge them.
import { D } from './zone.js';
import { MIN, fmtTime, fmtDur, SIZES, cap } from './calc.js';
import { spitupStats, pct } from './spitup-calc.js';
import { roBanner, bindRo, backBtn } from './views.js';
import { spitCards } from './insights.js';
import { sheet, spRef, errBox, at, quickWhen, quickCommit, whenFold } from './sheets.js';

const DAY_MS = 24 * 60 * MIN;
let period = 1;
// Opened from Trends or Today: the period chosen there, when this screen has it.
export const showSpitup = p => { if ([1, 7, 14, 30].includes(p)) period = p; };
let ro = null;
const pad = n => String(n).padStart(2, '0');

// Three dots, filled up to the size: a picture of "how much", not a grade.
const dots = s => `<svg viewBox="0 0 34 20" aria-hidden="true">${[0, 1, 2].map(i => `<circle cx="${7 + i * 10}" cy="10" r="${i <= SIZES.indexOf(s) ? 4.5 : 3}" class="${i <= SIZES.indexOf(s) ? 'dfull' : 'dempty'}"/>`).join('')}</svg>`;

// One tap: Small / Medium / Large saves at once. The feed before it is looked up from the time (never stored).
export function openSpitup(ctx) {
  const now = ctx.now();
  const v = sheet(`<div class="sh"><div><h2>Spit-up</h2><p class="sub2">Estimated amount</p></div><button data-close>Cancel</button></div>
    <div class="sgrid">${SIZES.map(s => `<button data-size="${s}" aria-label="${cap(s)}. Saves at once">${dots(s)}${cap(s)}<small>${{ small: 'a little', medium: 'some', large: 'a lot' }[s]}</small></button>`).join('')}</div>
    <p class="err" id="err" hidden></p>
    <p class="hint">Tap once to log. No Save button. Your rough guess, no ml needed.</p>
    <div class="fref" id="spRef">${spRef(ctx.store.all(), now)}</div>
    ${whenFold('<div class="lab">Note (optional)</div><input type="text" id="note" maxlength="200" placeholder="e.g. after burping" autocomplete="off">')}`, 'k-spit instant');
  const p = quickWhen(v, now, q => {
    errBox(v)('');
    if (q) v.querySelector('#spRef').innerHTML = spRef(ctx.store.all(), q.isNow() ? now : q.get());
  });
  v.querySelector('.whenx summary .wl').innerHTML = 'Time · <b>Now</b> · note';
  quickCommit(ctx, v, '[data-size]', b => ({ id: ctx.store.newId(), type: 'spitup', start: p.isNow() ? ctx.now() : p.get(), size: b.dataset.size, note: v.querySelector('#note').value.trim() }),
    e => `Spit-up logged · ${e.size} · ${at(e.start, ctx.now())}`);
}

export function renderSpitup(el, ctx, now) {
  const all = ctx.store.all();
  const st = spitupStats(all, period, now);
  const P = [[1, 'Today'], [7, '7 days'], [14, '14 days'], [30, '30 days']];
  const share = n => (st.count ? `${pct(n, st.count)}%` : '–');
  const fp = pct(st.followed, st.feeds);
  const avg = st.avg.toFixed(1).replace(/\.0$/, '');
  el.innerHTML = `${roBanner(ctx)}
  ${backBtn(ctx, 'spitup')}
  <h1>Spit-up</h1>
  <div class="pseg" role="group" aria-label="Period">${P.map(([d, t]) => `<button data-p="${d}" aria-pressed="${period === d}">${t}</button>`).join('')}</div>
  <div class="tiles">
    <div class="tile"><div class="t">Episodes</div><div class="n">${st.count}</div><div class="d">${period === 1 ? 'today so far' : `in ${period} days`}</div></div>
    ${period === 1
      ? `<div class="tile"><div class="t">Last one</div><div class="n">${st.last ? fmtTime(st.last.start) : '–'}</div><div class="d">${st.last ? cap(st.last.size) : 'none today'}</div></div>`
      : `<div class="tile"><div class="t">Per day</div><div class="n">${avg}</div><div class="d">average${st.span < period ? ` over ${st.span} ${st.span === 1 ? 'day' : 'days'} with entries` : ''}</div></div>`}
    <div class="tile"><div class="t">Feeds followed by spit-up</div><div class="n">${fp == null ? '–' : fp + '%'}</div><div class="d">${st.followed} of ${st.feeds} ${st.feeds === 1 ? 'feed' : 'feeds'}, before the next feed</div></div>
    <div class="tile"><div class="t">Feed to spit-up</div><div class="n">${st.avgGap == null ? '–' : fmtDur(st.avgGap, true)}</div><div class="d">average time after a feed</div></div>
  </div>
  <div class="box"><h3>By size</h3>
    <svg class="dist" aria-hidden="true">${(() => { let x = 0; return SIZES.map((z, i) => { const w = st.count ? st.by[z] / st.count * 100 : 0; const r = `<rect x="${x}%" y="0" width="${w}%" height="100%" class="z${i + 1}"/>`; x += w; return r; }).join(''); })()}</svg>
    <div class="leg">${SIZES.map((z, i) => `<div><i class="z${i + 1}"></i><span>${cap(z)}</span><b>${st.by[z]}</b><span>${share(st.by[z])}</span></div>`).join('')}</div></div>
  <div class="box"><h3>${period === 1 ? 'Today, hour by hour' : 'Episodes per day'}</h3><div class="sfig"><svg id="spSvg" role="img" aria-label="${period === 1 ? 'Feeds and spit-ups today by hour' : 'Spit-ups per day'}"></svg></div>
    <div class="legs">${period === 1 ? '<span><i class="lf"></i>Feed</span><span><i class="z3"></i>Spit-up</span>' : SIZES.map((z, i) => `<span><i class="z${i + 1}"></i>${cap(z)}</span>`).join('')}</div></div>
  ${spitCards(all, { from: D(D(now).getFullYear(), D(now).getMonth(), D(now).getDate() - (period === 1 ? 7 : period)).getTime(), to: now }, now)}
  <p class="foot">Counts of what you logged. They are recalculated after every change.${period === 1 ? ' Patterns use the last 7 finished days.' : ' Patterns use finished days only (today left out).'}</p>
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;
  el.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { period = Number(b.dataset.p); renderSpitup(el, ctx, now); }));
  bindRo(el, ctx);
  const svg = el.querySelector('#spSvg');
  const draw = () => drawChart(svg, st, now);
  if (ro) ro.disconnect();
  ro = new ResizeObserver(draw); ro.observe(svg);
  draw();
}

function drawChart(svg, st, now) {
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W || !H) return;
  const L = 24, R = 6, T = 8, B = 22, iw = W - L - R, ih = H - T - B;
  let g = '';
  if (period === 1) {
    const a = st.days[0].start, x = t => L + (t - a) / DAY_MS * iw, mid = T + ih / 2;
    g += `<line x1="${L}" x2="${L + iw}" y1="${mid}" y2="${mid}" class="gl"/>`;
    for (let h = 0; h <= 24; h += 6) g += `<line x1="${x(a + h * 60 * MIN)}" x2="${x(a + h * 60 * MIN)}" y1="${T}" y2="${T + ih}" class="gl dash"/><text x="${x(a + h * 60 * MIN)}" y="${H - 6}" text-anchor="${h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}">${pad(h)}:00</text>`;
    g += `<line x1="${x(now)}" x2="${x(now)}" y1="${T}" y2="${T + ih}" class="nowl"/>`;
    g += st.todayFeeds.map(t => `<rect x="${x(t) - 2}" y="${mid - 26}" width="4" height="22" rx="2" class="lfill"/>`).join('');
    g += st.todaySpitups.map(s => `<circle cx="${x(s.start)}" cy="${mid + 16}" r="${{ small: 5, medium: 7, large: 9 }[s.size]}" class="z3"/>`).join('');
  } else {
    const tot = d => SIZES.reduce((s, z) => s + d.by[z], 0);
    const mx = Math.max(3, ...st.days.map(tot)), y = v => T + ih - v / mx * ih;
    const stepY = mx > 12 ? 5 : mx > 6 ? 2 : 1;
    for (let v = 0; v <= mx; v += stepY) g += `<line x1="${L}" x2="${L + iw}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    const n = st.days.length, bw = iw / n, w = Math.max(2, bw * 0.62);
    const step = n > 14 ? (W < 360 ? 7 : 5) : n > 7 ? 2 : 1;
    st.days.forEach((d, i) => {
      const cx = L + bw * i + bw / 2;
      let v = 0;
      SIZES.forEach((z, k) => { const c = d.by[z]; if (c) g += `<rect x="${(cx - w / 2).toFixed(1)}" y="${y(v + c).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1, y(v) - y(v + c) - 1).toFixed(1)}" rx="1.5" class="z${k + 1}"/>`; v += c; });
      if ((n - 1 - i) % step === 0) g += `<text x="${i === n - 1 ? L + iw : cx}" y="${H - 6}" text-anchor="${i === n - 1 ? 'end' : 'middle'}">${i === n - 1 ? 'Today' : D(d.start).getDate()}</text>`;
    });
  }
  svg.innerHTML = g;
}

