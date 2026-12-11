// Settings → "Sync devices": status rows and the sheets (add a device / new key / enter a code).
// 1.14: any number of devices (Bart's and Ali's phones, Safari and the Home Screen app) share one log.
import { fmtTime } from './calc.js';
import { esc } from './views.js';
import { sheet, closeSheet } from './sheets.js';
import { syncAvailable } from './sync.js';

const NAME = { B: 'Bart', A: 'Ali' };
const other = who => (who === 'A' ? 'Bart' : 'Ali');

export function syncRows(ctx, now) {
  if (!syncAvailable()) return `<div class="set"><div class="si"><span>Not set up yet<small>The sync server address is not in the app yet.</small></span></div></div>`;
  const s = ctx.store.syncState();
  if (!s) return `<div class="set">
    <div class="si"><span>Not connected<small>Entries stay on this phone only.</small></span></div>
    <button class="si" id="syCreate"><span class="accent">Create code for another device…<small>Use on the device that already has the data</small></span><span class="v">›</span></button>
    <button class="si" id="syJoin"><span class="accent">Enter code from another device…<small>You can keep this device's entries or replace them</small></span><span class="v">›</span></button>
  </div>
  <p class="hint left">On iPhone, Leo from the Home Screen and Leo in Safari or Chrome keep separate data. Connect them here with a code to see the same entries everywhere.</p>
  <p class="hint left">Entries are locked on the device before they leave it. The sync server cannot read them.</p>`;
  const st = ctx.sync.state, waiting = ctx.store.outbox().length;
  const head = st.error ? `<span>Not synced<small>${esc(st.error)}</small></span><span class="v bad">●</span>`
    : st.lastOk ? `<span>Synced<small>Checked ${fmtTime(st.lastOk)}${waiting ? ` · ${waiting} waiting` : ''} · this phone is ${NAME[s.who]}</small></span><span class="v ok">●</span>`
      : `<span>Connecting…<small>This phone is ${NAME[s.who]}</small></span><span class="v">○</span>`;
  return `<div class="set">
    <div class="si">${head}</div>
    <button class="si" id="syAdd"><span class="accent">Add another device…<small>Safari, the Home Screen app or another phone. Devices already connected stay connected.</small></span><span class="v">›</span></button>
    <button class="si" id="syCreate"><span class="accent">New key (lost phone)…<small>All other devices disconnect and need a new word.</small></span><span class="v">›</span></button>
    <button class="si" id="syOff"><span class="danger-t">Disconnect this phone…<small>Entries stay here, stop syncing</small></span><span class="v">›</span></button>
  </div>`;
}

export function bindSync(el, ctx) {
  const c = el.querySelector('#syCreate'), j = el.querySelector('#syJoin'), o = el.querySelector('#syOff'), a = el.querySelector('#syAdd');
  if (c) c.addEventListener('click', () => openCreate(ctx));
  if (a) a.addEventListener('click', () => openAdd(ctx));
  if (j) j.addEventListener('click', () => openJoin(ctx));
  if (o) o.addEventListener('click', () => confirmBox('Disconnect this device? Entries stay here; new entries will not reach the other devices.', 'Disconnect',
    () => ctx.save(() => ctx.sync.disconnect(), 'This phone is no longer syncing')));
}

const whoSeg = def => `<div class="lab">This phone is</div><div class="seg">${['B', 'A'].map(w =>
  `<button class="chip" data-who="${w}" aria-pressed="${w === def}">${NAME[w]}</button>`).join('')}</div>`;
function pickWho(v, def) {
  let who = def;
  v.querySelectorAll('[data-who]').forEach(b => b.addEventListener('click', () => {
    who = b.dataset.who; v.querySelectorAll('[data-who]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  }));
  return () => who;
}

function openCreate(ctx) {
  const s = ctx.store.syncState();
  const def = s ? s.who : 'B';
  const n = ctx.store.all().length;
  const v = sheet(`<div class="sh"><h2>${s ? 'New key' : 'Code for another device'}</h2><button data-close>Cancel</button></div>
    ${s ? '' : whoSeg(def)}
    <div id="cBody"><p class="hint left">${s ? 'A new key disconnects every other device (use it if a phone was lost). Each device you still use needs the new word, and its own entries can be kept.' : `This device's ${n} ${n === 1 ? 'entry becomes' : 'entries become'} the shared start. They are locked before they leave the device.`}</p>
    <p class="err" id="err" hidden></p>
    <button class="save k-sync" id="cGo">Make the word</button></div>`);
  const who = s ? () => def : pickWho(v, def);
  v.querySelector('#cGo').addEventListener('click', async () => {
    const btn = v.querySelector('#cGo'); btn.disabled = true; btn.textContent = 'Locking and sending…';
    try {
      showWord(v, await ctx.sync.createCode(who()));
      ctx.refresh();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Try again';
      const p = v.querySelector('#err'); p.textContent = 'Could not reach the sync server. Nothing was shared. ' + (e.message || ''); p.hidden = false;
    }
  });
}

function showWord(v, { word, expires }) {
  v.querySelector('#cBody').innerHTML = `<div class="lab">On the other device: Settings → Sync devices → Enter code. Type this word:</div>
    <div class="oneword">${esc(word)}</div><p class="hint" id="cd"></p>
    <p class="hint left">Type it in, don't send it. For one more device, make another word.</p><button class="save k-sync" data-close>Done</button>`;
  const cd = v.querySelector('#cd');
  const t = setInterval(() => {
    if (!cd.isConnected) return clearInterval(t);
    const left = Math.max(0, expires - Date.now());
    cd.innerHTML = left ? `Works once · expires in <b>${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}</b>` : 'Expired. Close and make a new word.';
  }, 500);
}

// Same key: devices already connected keep working.
function openAdd(ctx) {
  if (!ctx.sync.canInvite()) {
    const v = sheet(`<div class="sh"><h2>Add another device</h2><button data-close>Cancel</button></div>
      <div id="cBody"><p class="hint left">This device was connected with an older Leo, so it has to make a new key once. Every other device then types a new word (it can keep its own entries). After that, adding devices never disconnects anyone.</p>
      <p class="err" id="err" hidden></p>
      <button class="save k-sync" id="cGo">Make a new key and word</button></div>`);
    v.querySelector('#cGo').addEventListener('click', () => makeWord(v, () => ctx.sync.createCode(ctx.store.syncState().who), ctx));
    return;
  }
  const v = sheet(`<div class="sh"><h2>Add another device</h2><button data-close>Cancel</button></div>
    <div id="cBody"><p class="hint left">The new device joins the same shared log. Devices already connected are not affected.</p>
    <p class="err" id="err" hidden></p>
    <button class="save k-sync" id="cGo">Make the word</button></div>`);
  v.querySelector('#cGo').addEventListener('click', () => makeWord(v, () => ctx.sync.invite(), ctx));
}
async function makeWord(v, fn, ctx) {
  const btn = v.querySelector('#cGo'); btn.disabled = true; btn.textContent = 'Locking and sending…';
  try { showWord(v, await fn()); ctx.refresh(); } catch (e) {
    btn.disabled = false; btn.textContent = 'Try again';
    const p = v.querySelector('#err'); p.textContent = 'Could not reach the sync server. Nothing was shared. ' + (e.message || ''); p.hidden = false;
  }
}

function openJoin(ctx) {
  const n = ctx.store.all().length;
  const v = sheet(`<div class="sh"><h2>Enter code</h2><button data-close>Cancel</button></div>
    ${whoSeg('A')}
    <div class="lab">The word from the other phone</div>
    <input class="oneinput" id="jWord" aria-label="Code word" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go">
    ${n ? `<div class="lab">This device's ${n} ${n === 1 ? 'entry' : 'entries'}</div><div class="seg">
      <button class="chip" data-keep="1" aria-pressed="true">Add to shared log</button><button class="chip" data-keep="0" aria-pressed="false">Replace</button></div>
      <p class="hint left" id="keepHint">They are added to the shared log, so every device sees them.</p>`
    : '<p class="hint left">This device is empty. The shared entries will come in.</p>'}
    <p class="err" id="err" hidden></p>
    <button class="save k-sync" id="jGo">Connect</button>`);
  const who = pickWho(v, 'A');
  let keep = n > 0;
  v.querySelectorAll('[data-keep]').forEach(b => b.addEventListener('click', () => {
    keep = b.dataset.keep === '1';
    v.querySelectorAll('[data-keep]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    v.querySelector('#keepHint').textContent = keep ? 'They are added to the shared log, so every device sees them.' : 'They are removed from this device and replaced by the shared entries.';
  }));
  const go = async () => {
    const btn = v.querySelector('#jGo'), err = v.querySelector('#err');
    btn.disabled = true; btn.textContent = 'Connecting…'; err.hidden = true;
    try {
      await ctx.sync.join(v.querySelector('#jWord').value, who(), keep);
      const m = ctx.store.all().length;
      ctx.toast(`Connected · ${m} ${m === 1 ? 'entry' : 'entries'} on this device`);
      ctx.refresh();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Connect';
      err.textContent = e.message || 'Could not connect.'; err.hidden = false;
    }
  };
  v.querySelector('#jGo').addEventListener('click', () => (n && !keep ? confirmBox(`This device has ${n} entries. They will be replaced by the shared data. Make a backup first if you need them.`, 'Replace', go, true) : go()));
}

function confirmBox(text, yes, fn, keepSheet = false) {
  const layer = document.querySelector('#layer');
  const box = document.createElement('div');
  box.className = 'veil top';
  box.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true"><p>${esc(text)}</p>
    <div class="row2"><button id="cfNo">Keep</button><button class="danger" id="cfYes">${esc(yes)}</button></div></div>`;
  layer.appendChild(box);
  box.querySelector('#cfNo').addEventListener('click', () => (keepSheet ? box.remove() : closeSheet()));
  box.querySelector('#cfYes').addEventListener('click', () => { box.remove(); fn(); });
}
