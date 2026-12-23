// Settings, and small helpers every screen uses. Built as HTML strings; any typed text goes through esc().
import { D, deviceZone, zoneText, validZone, setZone } from './zone.js';
import { sheet } from './sheets.js';
import { fmtDate, fmtDur, backupDue } from './calc.js';
import { dVal, dayFromInput, ageText } from './growth-calc.js';
import { freshOf } from './fresh.js';
import { reviewList } from './review.js';
import { copyAt } from './recover.js';
import { VERSION } from './version.js';
import { dayKey } from './care-calc.js';
import { savedKey } from './ai.js';
import { CG, CG_IDS, sw } from './caregivers.js';
import { BLOCKS, hiddenBlocks, setBlock } from './today.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const DISC = '<p class="disc">Private log only. Not a substitute for medical advice.</p>';
export const roBanner = ctx => (ctx.preview
  ? `<div class="banner ro"><span>Read-only preview · ${esc(ctx.preview)}</span><button id="roClose">Close</button></div>` : '');
// Back goes to the screen this one was opened from.
const NAMES = { today: 'Today', history: 'History', care: 'Care', trends: 'Trends', more: 'More', growth: 'Growth', stats: 'Details', spitup: 'Spit-up', vitamins: 'Vitamins', act: 'Activity', medical: 'Medical', settings: 'Settings', recover: 'Sync &amp; recovery', review: 'Check together', help: 'Help' };
export const backBtn = (ctx, id) => `<button class="back" data-go="${ctx.back(id)}" data-back>‹ ${NAMES[ctx.back(id)] || 'Back'}</button>`;
export const bindRo = (el, ctx) => { const b = el.querySelector('#roClose'); if (b) b.addEventListener('click', () => ctx.endPreview()); };

const familyRows = () => CG_IDS.map(id => `<div class="si"><span>${CG[id].name}<small>${id === 'A' || id === 'B' ? 'Same as the sync letter ' + id : 'Caregiver label'}</small></span>${sw(id)}</div>`).join('');

export function renderSettings(el, ctx, now) {
  if (ctx.preview) { el.innerHTML = `${roBanner(ctx)}${backBtn(ctx, 'settings')}<h1>Settings</h1><p class="hint">Settings are hidden in a read-only preview.</p>`; bindRo(el, ctx); return; }
  const st = ctx.store.settings();
  const iv = st.intervalMin;
  const bk = backupDue(copyAt(st), now), fr = freshOf(ctx, now), chk = reviewList(ctx, now).length;
  const th = globalThis.leoTheme ? globalThis.leoTheme.get() : 'warm';
  const cur = globalThis.leoTheme ? globalThis.leoTheme.current() : 'warm';
  const tcard = (v, name) => `<button data-theme-pick="${v}" aria-pressed="${th === v}" aria-label="${name}${th === v ? ', selected' : th === 'system' && cur === v ? ', in use now (follows the phone)' : ''}"><span class="tprev tp-${v}" aria-hidden="true"><i></i><i></i><i></i></span><b>${name}</b><small>${th === v ? 'Selected' : th === 'system' && cur === v ? 'In use now' : 'Select'}</small></button>`;
  el.innerHTML = `${backBtn(ctx, 'settings')}<h1>Settings</h1>
  <h3 class="gh">Appearance</h3>
  <div class="themes" role="group" aria-label="Appearance">${tcard('warm', 'Warm Dark')}${tcard('nordic', 'Nordic Calm')}</div>
  <div class="set mt8"><label class="si sw-row2"><span>Follow system appearance<small>Light when the phone is light, Warm Dark when it is dark. This phone only.</small></span>
    <input type="checkbox" class="switch" id="themeSys" ${th === 'system' ? 'checked' : ''}></label></div>
  <h3 class="gh">Sync &amp; recovery</h3>
  <div class="set"><button class="si" data-go="recover"><span class="accent">Sync, backup and restore<small>${esc(fr.text)} · ${bk.days == null ? 'no confirmed backup copy yet' : bk.due ? `backup copy ${bk.days} days old` : 'backup copy confirmed'}</small></span><span class="v">›</span></button>
    ${chk ? `<button class="si" data-go="review"><span class="accent">Check together<small>${chk} logged differently on two phones</small></span><span class="v">›</span></button>` : ''}</div>
  <h3 class="gh">Leo</h3>
  <div class="set"><label class="si"><span>Date of birth<small>${st.birthDate ? `Age ${ageText(st.birthDate, now)} · used in Growth` : 'Optional. Shows age in Growth.'}</small></span>
    <input type="date" class="dob" id="dob" value="${st.birthDate ? dVal(st.birthDate) : ''}" max="${dVal(now)}" aria-label="Leo's date of birth"></label>
    <div class="si"><span>Sex (for WHO charts)<small>${st.sex ? 'WHO percentiles in Growth' : 'Not set. Needed for WHO percentiles.'}</small></span>
    <span class="sexb" role="group" aria-label="Leo's sex">${[['boy', 'Boy'], ['girl', 'Girl']].map(([v, t]) => `<button data-sex="${v}" aria-pressed="${st.sex === v}">${t}</button>`).join('')}</span></div></div>
  <div class="set mt8"><button class="si" data-go="vitamins"><span class="accent">Vitamins<small>Daily checklist items you add</small></span><span class="v">›</span></button></div>
  <h3 class="gh">Family</h3>
  <div class="set">${familyRows()}</div>
  <h3 class="gh">Daily care</h3>
  <div class="set"><button class="si" data-go="care"><span class="accent">Configure activities<small>Bath, walk, tummy time, nasal suction and your own; schedules are optional</small></span><span class="v">›</span></button></div>
  <h3 class="gh">Feeding</h3>
  <div class="set"><div class="si"><span>Feeding interval<small>Used only for the three estimated feeds. No default.</small></span>
    <span class="step"><button class="sb" id="ivMinus" aria-label="Shorter" ${iv ? '' : 'disabled'}>−</button><span class="v" id="ivVal">${iv ? fmtDur(iv * 60000, true) : 'Not set'}</span><button class="sb" id="ivPlus" aria-label="Longer">+</button></span></div></div>
  <h3 class="gh">Shown on Today</h3>
  <div class="set">${BLOCKS.map(([id, t]) => `<label class="si sw-row2"><span>${t}</span><input type="checkbox" class="switch" data-block="${id}" ${hiddenBlocks().includes(id) ? '' : 'checked'}></label>`).join('')}</div>
  <p class="hint left">This phone only. The last feed, estimates, sleep and day totals are always shown.</p>
  <h3 class="gh">Leo's home time zone</h3>
  <div class="set"><label class="si"><span>Days are counted in<small>${st.zone ? 'Same for every phone, also when you travel.' : `Not confirmed yet. Until then each phone uses its own time (${esc(zoneText(deviceZone(), now))}).`}</small></span>
    <select class="sel zsel" id="zone" aria-label="Home time zone">${st.zone ? '' : '<option value="">Not confirmed</option>'}${zoneList(st.zone).map(z => `<option value="${esc(z)}"${z === st.zone ? ' selected' : ''}>${esc(z.replace(/_/g, ' '))}</option>`).join('')}</select></label></div>
  <h3 class="gh">AI assistance</h3>
  <div class="set"><button class="si" id="aiOpen"><span>Suspended<small>Nothing is sent to any AI service. Saved documents and summaries stay readable.${savedKey() ? ' An OpenAI key is still saved on this phone.' : ''}</small></span><span class="v">›</span></button></div>
  <h3 class="gh">About</h3>
  <div class="set">
    <div class="si"><span>Data stays on this device<small>No account, no tracking. Sync sends only locked data. Nothing else leaves the phone.</small></span></div>
    <div class="si"><span>Private log only. Not a substitute for medical advice.</span></div>
    <div class="si"><span>Version</span><span class="v">${VERSION}</span></div>
  </div>`;
  // Interval: + starts at 1 h, then 15-min steps up to 8 h; − below 1 h clears it.
  const setIv = v => ctx.save(() => ctx.store.setSettings({ intervalMin: v }), v ? `Feeding interval ${fmtDur(v * 60000, true)}` : 'Feeding interval cleared');
  el.querySelector('#ivPlus').addEventListener('click', () => setIv(iv ? Math.min(iv + 15, 480) : 60));
  el.querySelector('#ivMinus').addEventListener('click', () => setIv(iv > 60 ? iv - 15 : null));
  // Appearance: stored on this phone only; does not touch entries, sync or backups.
  const setTheme = v => { if (globalThis.leoTheme && globalThis.leoTheme.set(v)) renderSettings(el, ctx, now); else ctx.toast('Could not change the appearance on this browser.'); };
  el.querySelectorAll('[data-theme-pick]').forEach(b => b.addEventListener('click', () => setTheme(b.dataset.themePick)));
  el.querySelector('#themeSys').addEventListener('change', e => setTheme(e.target.checked ? 'system' : (globalThis.leoTheme ? globalThis.leoTheme.current() : 'warm')));
  el.querySelector('#dob').addEventListener('change', e => {
    const v = dayFromInput(e.target.value);
    if (v === (st.birthDate ?? null)) return;
    ctx.save(() => ctx.store.setSettings({ birthDate: v }), v ? `Date of birth ${fmtDate(v)}` : 'Date of birth cleared');
  });
  el.querySelectorAll('[data-sex]').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.sex !== st.sex) ctx.save(() => ctx.store.setSettings({ sex: b.dataset.sex }), `Sex set to ${b.textContent} · WHO charts on`);
  }));
  el.querySelectorAll('[data-block]').forEach(b => b.addEventListener('change', () => { if (!setBlock(b.dataset.block, b.checked)) ctx.toast('Could not save this choice on this browser.'); }));
  el.querySelector('#aiOpen').addEventListener('click', ctx.openAi);
  el.querySelector('#zone').addEventListener('change', e => confirmZone(ctx, e.target.value, now));
}

const zoneList = cur => {
  let all = []; try { all = Intl.supportedValuesOf('timeZone'); } catch { /* older browser */ }
  return [...new Set([deviceZone(), cur, ...all].filter(validZone))];
};
// Shows what the change does to past days before it is saved. Entries keep their real moment; only the day they are counted in can move.
function confirmZone(ctx, z, now) {
  if (!validZone(z)) return;
  const all = ctx.store.all(), was = ctx.store.settings().zone;
  const keys = zone => { setZone(zone); return all.map(e => dayKey(e.start)); };
  const a = keys(was), bd = ctx.store.settings().birthDate, c = bd ? D(bd) : null, b = keys(z);
  const birth = c ? { birthDate: D(c.getFullYear(), c.getMonth(), c.getDate()).getTime() } : {}; // the date of birth stays the same calendar date
  setZone(was);
  const moved = a.filter((k, i) => k !== b[i]).length;
  const v = sheet(`<div class="sh"><h2>Home time zone</h2><button data-close>Cancel</button></div>
    <p><b>${esc(zoneText(z, now))}</b> becomes the time zone for Leo's days on every connected phone.</p>
    <p>${moved ? `${moved} of ${all.length} past entries will be counted on a neighbouring day.` : `None of the ${all.length} past entries changes its day.`} The recorded moments stay as they are. Vitamin and changing-side days stay on the date they were logged for.</p>
    <button class="save k-sync" id="zOk">Use this time zone</button>`);
  v.querySelector('#zOk').addEventListener('click', () => ctx.save(() => ctx.store.setSettings({ zone: z, ...birth }), `Home time zone: ${z.split('/').pop().replace(/_/g, ' ')}`));
  v.addEventListener('click', () => { if (!v.isConnected) ctx.refresh(); });
}
