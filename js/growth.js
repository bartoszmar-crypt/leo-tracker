// Growth & Percentiles: one chart at a time (Weight / Length / Head) with WHO curves when sex and date of birth are set,
// the list of measurements with percentiles, and the add/edit sheet. Numbers only: no judging words or colours.
import { fmtDate } from './calc.js';
import { KEYS, fmtKey, checkMeasure, measures, change, changeText, ageText, series, dVal, dayFromInput, ageDays, percentile, pctText, curve, PZ } from './growth-calc.js';
import { esc, roBanner, bindRo, backBtn } from './views.js';
import { sheet, confirmDelete } from './sheets.js';

const LABEL = { weightG: 'Weight', lengthCm: 'Length', headCm: 'Head' };
const SHORT = { weightG: '', lengthCm: 'L ', headCm: 'Head ' };
let metric = 'weightG';
let ro = null;
let range = null; // chosen age range in days; null = smallest one holding the latest measurement
let tip = null; // id of the point whose tooltip is open
const RANGES = [['0–3 mo', 91], ['0–6 mo', 183], ['0–12 mo', 365], ['0–24 mo', 730]];


export function renderGrowth(el, ctx, now) {
  const all = ctx.store.all();
  const st = ctx.store.settings();
  const birth = st.birthDate ?? null, sex = st.sex ?? null;
  const who = birth != null && sex != null;
  const ms = measures(all);
  const ro_ = ctx.store.readOnly;
  const pc = (k, m) => (who ? pctText(percentile(k, m[k], sex, birth, m.start)) : '');
  const sub = birth != null ? `Leo is ${ageText(birth, now)} · born ${fmtDate(birth)}` : '<button class="lnk" data-go="settings">Add date of birth in Settings</button> to see age';
  const rows = ms.slice().reverse().map(m => {
    const vals = KEYS.filter(k => m[k] != null).map(k => {
      const c = changeText(k, change(all, m, k)), p = pc(k, m);
      return `<span class="nw">${SHORT[k]}${fmtKey(k, m[k])}</span>${p ? ` <span class="pc">· ${p}</span>` : ''}${c ? ` <span class="ch">${c}</span>` : ''}`;
    }).join('<br>');
    return `<button class="grow-row" data-mid="${esc(m.id)}"><span class="d">${fmtDate(m.start).slice(0, 5)}<small>${esc(ageText(birth, m.start) || fmtDate(m.start).slice(6))}</small></span><span class="v">${vals}${m.note ? `<small>${esc(m.note)}</small>` : ''}</span><span class="chev">${ro_ ? '' : '›'}</span></button>`;
  }).join('');
  const pts = series(all, metric, birth);
  const lastX = pts.length ? pts[pts.length - 1].x : birth != null ? ageDays(birth, now) : 0;
  const auto = (RANGES.find(r => lastX <= r[1]) || RANGES[RANGES.length - 1])[1];
  const xMax = range || auto;
  el.innerHTML = `${roBanner(ctx)}
  ${backBtn(ctx, 'growth')}
  <div class="top"><h1>Growth &amp; Percentiles</h1>${ro_ ? '' : '<button class="add" id="gAdd">+ Add</button>'}</div>
  <p class="date">${sub}</p>
  ${who ? '' : `<p class="gnote">To see WHO percentiles, set Leo's ${sex == null ? 'sex' : 'date of birth'} in <button class="lnk" data-go="settings">Settings</button>.</p>`}
  <div class="gseg">${KEYS.map(k => `<button data-m="${k}" aria-pressed="${k === metric}">${LABEL[k]}<small>for age · ${k === 'weightG' ? 'kg' : 'cm'}</small></button>`).join('')}</div>
  <div class="gchart">${summary(all, pts, birth, sex, who)}
    <div class="grange" role="group" aria-label="Age range">${RANGES.map(([t, d]) => `<button data-r="${d}" aria-pressed="${d === xMax}">${t}</button>`).join('')}</div>
    <div class="gfig"><svg id="gSvg" role="img" aria-label="Chart of Leo's ${LABEL[metric].toLowerCase()}${who ? ' with WHO percentile curves' : ''}"></svg></div>
    ${who ? '<p class="glegend"><span class="lk-leo">Leo</span><span class="lk-who">WHO P3 · P15 · P50 · P85 · P97</span></p>' : ''}
  </div>
  <h2 class="gh2">Measurements</h2>
  ${rows ? `<div class="glist">${rows}</div>` : '<div class="empty">No measurements yet. Tap + Add. Birth weight and length can be added with the date of birth.</div>'}
  <p class="disc">WHO Child Growth Standards. Private log only. Not a substitute for medical advice.</p>`;

  const svg = el.querySelector('#gSvg');
  const draw = () => drawChart(svg, all, pts, birth, who ? sex : null, xMax);
  if (ro) ro.disconnect();
  ro = new ResizeObserver(draw); ro.observe(svg);
  draw();
  svg.addEventListener('click', e => { const h = e.target.closest('[data-pid]'); tip = h && h.dataset.pid !== tip ? h.dataset.pid : null; draw(); });
  svg.addEventListener('keydown', e => { const h = e.target.closest('[data-pid]'); if (h && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tip = h.dataset.pid; draw(); } });
  el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { metric = b.dataset.m; tip = null; renderGrowth(el, ctx, now); }));
  el.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => { range = +b.dataset.r; tip = null; renderGrowth(el, ctx, now); }));
  bindRo(el, ctx);
  if (!ro_) {
    el.querySelector('#gAdd').addEventListener('click', () => openMeasure(ctx));
    el.querySelectorAll('[data-mid]').forEach(b => b.addEventListener('click', () => openMeasure(ctx, b.dataset.mid)));
  }
}

const big = (k, v) => (k === 'weightG' ? (v / 1000).toFixed(2).replace('.', ',') + ' kg' : fmtKey(k, v));

// Card above the chart: latest value of this indicator, its WHO percentile, the previous one, change, date and age.
function summary(all, pts, birth, sex, who) {
  if (!pts.length) return '';
  const last = all.find(e => e.id === pts[pts.length - 1].id), prev = pts.length > 1 ? all.find(e => e.id === pts[pts.length - 2].id) : null;
  const c = changeText(metric, change(all, last, metric)).replace(/ in /, ' · in ');
  const p = e => (e ? pctText(percentile(metric, e[metric], sex, birth, e.start)) : '');
  const row = (t, v) => (v ? `<div><dt>${t}</dt><dd>${v}</dd></div>` : '');
  return `<div class="gsum"><b>${big(metric, last[metric])}</b><dl>${who ? row('Percentile now', p(last)) + row('Previous', p(prev)) : ''}${row('Change', c)}${row('Measured', fmtDate(last.start))}${row('Age', ageText(birth, last.start))}</dl></div>`;
}

const STEPS = { weightG: [250, 500, 1000, 2000], lengthCm: [1, 2, 5, 10], headCm: [1, 2, 5] };
const MO = 30.4375;

function drawChart(svg, all, allPts, birth, sex, xMax) {
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W || !H) return;
  const pts = allPts.filter(p => p.x >= 0 && p.x <= xMax);
  // WHO curves, sampled every few days, only up to 730 days.
  const end = Math.min(xMax, 730), every = Math.max(1, Math.floor(end / 120));
  const curves = sex ? Object.entries(PZ).map(([p, z]) => {
    const c = []; for (let d = 0; d <= end; d += every) c.push([d, curve(metric, sex, d, z)]);
    if (c[c.length - 1][0] !== end) c.push([end, curve(metric, sex, end, z)]);
    return { p: +p, c };
  }) : [];
  const ys = [...pts.map(p => p.y), ...curves.flatMap(k => k.c.map(q => q[1]))];
  if (!ys.length) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">No ${LABEL[metric].toLowerCase()} yet</text>`; return; }
  const L = 44, R = sex ? 34 : 12, T = 10, B = 24;
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const step = STEPS[metric].find(s => (hi - lo) / s <= 6) || STEPS[metric][STEPS[metric].length - 1];
  const y0 = Math.floor((lo - step / 4) / step) * step, y1 = Math.ceil((hi + step / 4) / step) * step;
  const X = v => L + v / xMax * (W - L - R), Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const f = n => n.toFixed(1);
  let g = '';
  for (let v = y0; v <= y1 + 1e-9; v += step) {
    const lab = metric === 'weightG' ? String(v / 1000).replace('.', ',') : String(v);
    g += `<line x1="${L}" x2="${W - R}" y1="${f(Y(v))}" y2="${f(Y(v))}" class="ggrid"/><text x="${L - 6}" y="${f(Y(v) + 4)}" text-anchor="end">${lab}</text>`;
  }
  // Month labels: the smallest step that leaves at least 50 px between labels (fits 320 px phones).
  const mo = xMax / MO, tick = [1, 2, 3, 6, 12].find(t => (W - L - R) / (mo / t) >= 50) || 12;
  for (let m = 0; m <= mo + 0.05; m += tick) g += `<text x="${f(X(m * MO))}" y="${H - 6}" text-anchor="${m === 0 ? 'start' : X(m * MO) > W - R - 14 ? 'end' : 'middle'}">${m === 0 ? (birth != null ? 'birth' : 'start') : m + ' mo'}</text>`;
  // Curve labels at the right end, nudged apart so they never overlap.
  let lastY = -Infinity;
  const labs = curves.slice().reverse().map(k => { lastY = Math.max(Y(k.c[k.c.length - 1][1]) + 4, lastY + 11); return `<text x="${f(X(end) + 4)}" y="${f(lastY)}" class="gplab">P${k.p}</text>`; });
  g += curves.map(k => `<path d="${k.c.map((q, i) => `${i ? 'L' : 'M'}${f(X(q[0]))},${f(Y(q[1]))}`).join('')}" class="${k.p === 50 ? 'gp50' : 'gpct'}"/>`).join('') + labs.join('');
  if (pts.length) {
    g += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${f(X(p.x))},${f(Y(p.y))}`).join('')}" class="gline"/>`;
    const lastId = allPts[allPts.length - 1].id;
    g += pts.map(p => `<circle cx="${f(X(p.x))}" cy="${f(Y(p.y))}" r="${p.id === lastId ? 7 : 5}" class="${p.id === lastId ? 'gdot' : 'gdot o'}"/>`).join('');
    // Invisible 40 px tap targets over every point.
    g += pts.map(p => `<circle cx="${f(X(p.x))}" cy="${f(Y(p.y))}" r="20" class="ghit" data-pid="${esc(p.id)}" tabindex="0" role="button" aria-label="${esc(fmtKey(metric, p.y) + ', ' + fmtDate(p.t))}"/>`).join('');
  }
  const tp = tip && pts.find(p => p.id === tip);
  if (tp) {
    const e = all.find(x => x.id === tp.id), pct = pctText(percentile(metric, tp.y, sex, birth, tp.t));
    const l1 = fmtKey(metric, tp.y) + (pct ? ` · WHO ${pct}` : ''), l2 = fmtDate(tp.t) + (ageText(birth, e.start) ? ' · ' + ageText(birth, e.start) : '');
    const w = Math.max(l1.length, l2.length) * 7 + 20, h = 44;
    const x = Math.min(Math.max(X(tp.x) - w / 2, 2), W - w - 2), y = Y(tp.y) - h - 12 < 2 ? Y(tp.y) + 12 : Y(tp.y) - h - 12;
    g += `<g class="gtip" pointer-events="none"><rect x="${f(x)}" y="${f(y)}" width="${w}" height="${h}" rx="8"/><text x="${f(x + 10)}" y="${f(y + 18)}" class="t1">${esc(l1)}</text><text x="${f(x + 10)}" y="${f(y + 35)}">${esc(l2)}</text></g>`;
  }
  svg.innerHTML = g;
}

export function openMeasure(ctx, id = null) {
  const e = id ? ctx.store.get(id) : null;
  if (ctx.store.readOnly || (id && !e)) return;
  const all = ctx.store.all();
  const last = measures(all).slice(-1)[0];
  const lastTxt = last ? KEYS.filter(k => last[k] != null).map(k => fmtKey(k, last[k])).join(' · ') + ` (${fmtDate(last.start).slice(0, 5)})` : '';
  const num = (k, mode) => `<div class="unit"><input id="m_${k}" inputmode="${mode}" autocomplete="off" placeholder="${LABEL[k]}" aria-label="${LABEL[k]} in ${k === 'weightG' ? 'grams' : 'cm'}" value="${e && e[k] != null ? String(e[k]).replace('.', ',') : ''}"><span>${k === 'weightG' ? 'g' : 'cm'}</span></div>`;
  const v = sheet(`<div class="sh"><h2>${e ? 'Edit measurement' : 'New measurement'}</h2><button data-close>Cancel</button></div>
    <div class="lab">Date</div><input type="date" id="mDate" value="${dVal(e ? e.start : ctx.now())}">
    <div class="lab">Fill in what you measured</div>
    <div class="three">${num('weightG', 'numeric')}${num('lengthCm', 'decimal')}${num('headCm', 'decimal')}</div>
    ${!e && lastTxt ? `<p class="hint left">Last: ${esc(lastTxt)}</p>` : ''}
    <div class="lab">Note (optional)</div><input type="text" id="mNote" maxlength="200" autocomplete="off" placeholder="e.g. check-up, home scale" value="${esc(e ? e.note : '')}">
    <p class="err" id="err" hidden></p>
    <button class="save" id="mSave">${e ? 'Save changes' : 'Save'}</button>
    ${e ? '<button class="del" id="mDel">Delete measurement…</button>' : ''}`, 'k-grow');
  const err = m => { const p = v.querySelector('#err'); p.textContent = m; p.hidden = false; };

  v.querySelector('#mSave').addEventListener('click', () => {
    const day = dayFromInput(v.querySelector('#mDate').value);
    if (day == null) return err('Please choose a date.');
    if (day > ctx.now() + 12 * 3600e3) return err('The date is in the future.');
    const chk = checkMeasure(Object.fromEntries(KEYS.map(k => [k, v.querySelector('#m_' + k).value])));
    if (chk.error) return err(chk.error);
    const next = { id: e ? e.id : ctx.store.newId(), type: 'measure', start: day, ...chk.values, note: v.querySelector('#mNote').value.trim() };
    const what = KEYS.filter(k => next[k] != null).map(k => fmtKey(k, next[k])).join(' · ');
    if (e) ctx.save(() => ctx.store.put(next), 'Changes saved', () => ctx.store.put(e));
    else ctx.save(() => ctx.store.add(next), `Measurement saved · ${what}`, () => ctx.store.remove(next.id));
  });
  const del = v.querySelector('#mDel');
  if (del) del.addEventListener('click', () => confirmDelete(ctx, e));
}
