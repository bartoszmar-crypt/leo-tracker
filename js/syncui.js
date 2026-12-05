// Settings → "Sync with Ali": status rows and the two sheets (make a code / enter a code).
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
    <button class="si" id="syCreate"><span class="accent">Create code for the other phone…<small>Use on the phone that already has the data</small></span><span class="v">›</span></button>
    <button class="si" id="syJoin"><span class="accent">Enter code from the other phone…<small>Use on a new phone. Its data will be replaced.</small></span><span class="v">›</span></button>
  </div>
  <p class="hint left">Entries are locked on the phone before they leave it. The sync server cannot read them.</p>`;
  const st = ctx.sync.state, waiting = ctx.store.outbox().length;
  const head = st.error ? `<span>Not synced<small>${esc(st.error)}</small></span><span class="v bad">●</span>`
    : st.lastOk ? `<span>Synced<small>Checked ${fmtTime(st.lastOk)}${waiting ? ` · ${waiting} waiting` : ''} · this phone is ${NAME[s.who]}</small></span><span class="v ok">●</span>`
      : `<span>Connecting…<small>This phone is ${NAME[s.who]}</small></span><span class="v">○</span>`;
  return `<div class="set">
    <div class="si">${head}</div>
    <button class="si" id="syCreate"><span class="accent">New code for ${other(s.who)}…<small>Also if a phone was lost: the old code stops working, ${other(s.who)} types the new word.</small></span><span class="v">›</span></button>
    <button class="si" id="syOff"><span class="danger-t">Disconnect this phone…<small>Entries stay here, stop syncing</small></span><span class="v">›</span></button>
  </div>`;
}

export function bindSync(el, ctx) {
  const c = el.querySelector('#syCreate'), j = el.querySelector('#syJoin'), o = el.querySelector('#syOff');
  if (c) c.addEventListener('click', () => openCreate(ctx));
  if (j) j.addEventListener('click', () => openJoin(ctx));
  if (o) o.addEventListener('click', () => confirmBox('Disconnect this phone? Entries stay here; new entries will not reach the other phone.', 'Disconnect',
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
  const v = sheet(`<div class="sh"><h2>Code for ${other(def)}</h2><button data-close>Cancel</button></div>
    ${s ? '' : whoSeg(def)}
    <div id="cBody"><p class="hint left">${s ? 'A new word also makes a new key. The old code and the other phone\'s connection stop working until the new word is typed there.' : `This phone's ${n} ${n === 1 ? 'entry becomes' : 'entries become'} the shared start. They are locked before they leave the phone.`}</p>
    <p class="err" id="err" hidden></p>
    <button class="save k-sync" id="cGo">Make the word</button></div>`);
  const who = s ? () => def : pickWho(v, def);
  v.querySelector('#cGo').addEventListener('click', async () => {
    const btn = v.querySelector('#cGo'); btn.disabled = true; btn.textContent = 'Locking and sending…';
    try {
      const { word, expires } = await ctx.sync.createCode(who());
      const name = other(who());
      v.querySelector('#cBody').innerHTML = `<div class="lab">On ${name}'s phone: Settings → Sync with Ali → Enter code. Type this word:</div>
        <div class="oneword">${esc(word)}</div><p class="hint" id="cd"></p>
        <p class="hint left">Type it in, don't send it.</p><button class="save k-sync" data-close>Done</button>`;
      const cd = v.querySelector('#cd');
      const t = setInterval(() => {
        if (!cd.isConnected) return clearInterval(t);
        const left = Math.max(0, expires - Date.now());
        cd.innerHTML = left ? `Works once · expires in <b>${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}</b>` : 'Expired. Close and make a new word.';
      }, 500);
      ctx.refresh();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Try again';
      const p = v.querySelector('#err'); p.textContent = 'Could not reach the sync server. Nothing was shared. ' + (e.message || ''); p.hidden = false;
    }
  });
}

function openJoin(ctx) {
  const n = ctx.store.all().length;
  const v = sheet(`<div class="sh"><h2>Enter code</h2><button data-close>Cancel</button></div>
    ${whoSeg('A')}
    <div class="lab">The word from the other phone</div>
    <input class="oneinput" id="jWord" aria-label="Code word" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="go">
    <p class="hint left">Leo's data from the other phone will replace what is on this phone (now: ${n} ${n === 1 ? 'entry' : 'entries'}).</p>
    <p class="err" id="err" hidden></p>
    <button class="save k-sync" id="jGo">Connect</button>`);
  const who = pickWho(v, 'A');
  const go = async () => {
    const btn = v.querySelector('#jGo'), err = v.querySelector('#err');
    btn.disabled = true; btn.textContent = 'Connecting…'; err.hidden = true;
    try {
      await ctx.sync.join(v.querySelector('#jWord').value, who());
      const m = ctx.store.all().length;
      ctx.toast(`Connected · ${m} ${m === 1 ? 'entry' : 'entries'} from the other phone`);
      ctx.refresh();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Connect';
      err.textContent = e.message || 'Could not connect.'; err.hidden = false;
    }
  };
  v.querySelector('#jGo').addEventListener('click', () => (n ? confirmBox(`This phone has ${n} entries. They will be replaced by the other phone's data. Make a backup first if you need them.`, 'Replace', go, true) : go()));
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
