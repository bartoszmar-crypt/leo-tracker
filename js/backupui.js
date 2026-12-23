// Backup screens: Export, Check a file, Restore (always with a list of changes first), read-only Preview.
import { fmtDate, fmtTime } from './calc.js';
import { buildPlain, addManifest, encrypt, readBackup, parseOuter, fileName, b64, unb64, MAX_TEXT } from './backup.js';
import { compare, plan } from './restore-calc.js';
import { fmtBytes } from './ai-calc.js';
import { previewStore } from './store.js';
import { sheet, closeSheet } from './sheets.js';
import { describe } from './review.js';
import { esc } from './views.js';

const showErr = (v, msg) => { const p = v.querySelector('#err'); p.textContent = msg; p.hidden = !msg; };
const pl = (n, w, many = w + 's') => `${n} ${n === 1 ? w : many}`;
const at = t => `${fmtDate(t)} ${fmtTime(t)}`;
const KINDS = [['feed', 'feed'], ['sleep', 'sleep'], ['diaper', 'diaper'], ['spitup', 'spit-up'], ['measure', 'measurement'], ['visit', 'visit']];
const summary = r => { const c = r.counts, care = c.side + c.vitcfg + c.vit + c.actdef + c.act + c.actrun + c.shift + c.handover;
  return `${pl(c.total, 'entry', 'entries')}: ${KINDS.filter(([k]) => c[k]).map(([k, w]) => pl(c[k], w)).join(', ') || 'none'}${care ? `, ${care} daily care` : ''}. ${c.files ? `${pl(c.files, 'photo, PDF or audio file', 'photos, PDFs and audio files')}.` : 'No photos, PDFs or audio.'}`; };
const leftOut = r => [
  r.problems.length ? `${pl(r.problems.length, 'row', 'rows')} could not be used: ${r.problems.slice(0, 5).map(p => `row ${p.row}${p.type ? ` (${p.type})` : ''}, ${p.why}`).join('; ')}${r.problems.length > 5 ? '…' : ''}.` : '',
  r.unread.length ? `${pl(r.unread.length, 'record')} from a newer version ${r.unread.length === 1 ? 'is' : 'are'} kept aside until Leo is updated.` : '',
  r.omitted.length ? `${pl(r.omitted.length, 'file')} (photos, PDFs, audio) ${r.omitted.length === 1 ? 'was' : 'were'} left out when this backup was made.` : '',
].filter(Boolean);

export async function openExport(ctx) {
  let tot = { n: 0, bytes: 0 };
  try { tot = await ctx.realStore.fileTotals(); } catch (err) { console.error(err); }
  const v = sheet(`<div class="sh"><h2>Export backup</h2><button data-close>Cancel</button></div>
    <label class="si sw-row"><span>Encrypt with a passphrase<small>Recommended. A lost passphrase cannot be recovered.</small></span><input type="checkbox" class="switch" id="enc" checked></label>
    ${tot.n ? `<label class="si sw-row"><span>Include photos, PDFs and audio<small>${pl(tot.n, 'file')} · ${fmtBytes(tot.bytes)}. They are only on this phone. Off = a smaller file without them.</small></span><input type="checkbox" class="switch" id="incF"></label>` : ''}
    <div id="passBox"><div class="lab">Passphrase (at least 8 characters)</div><input type="password" id="p1" autocomplete="new-password" aria-label="Passphrase">
    <div class="lab">Repeat passphrase</div><input type="password" id="p2" autocomplete="new-password" aria-label="Repeat passphrase"></div>
    <p class="err" id="err" role="alert" hidden></p>
    <button class="save" id="make">Create backup file</button>
    <div id="ready" hidden><p class="hint left" id="readyMsg"></p><button class="save" id="share">Save or share file</button></div>
    <div id="done" hidden><p class="hint left">The file was handed over. Leo cannot see where it went. Check that it is really there, for example on the Mac, then confirm.</p>
      <button class="save" id="seen">I can see it off this phone</button><button class="btn" data-close>Later</button></div>
    <p class="hint">Save it to Files or AirDrop it to your Mac. Not to a shared chat.</p>`, 'k-diaper');
  const enc = v.querySelector('#enc');
  enc.addEventListener('change', () => { v.querySelector('#passBox').hidden = !enc.checked; });
  let file = null, made = null;

  v.querySelector('#make').addEventListener('click', async () => {
    showErr(v, '');
    const p1 = v.querySelector('#p1').value, p2 = v.querySelector('#p2').value;
    if (enc.checked && p1.length < 8) return showErr(v, 'The passphrase needs at least 8 characters.');
    if (enc.checked && p1 !== p2) return showErr(v, 'The two passphrases are different.');
    const btn = v.querySelector('#make');
    btn.disabled = true; btn.textContent = 'Creating…';
    try {
      const now = Date.now(), st = ctx.realStore, inc = v.querySelector('#incF'), all = st.all();
      const files = [], omitted = [];
      for (const id of await st.fileKeys()) {
        if (!(inc && inc.checked)) { omitted.push(id); continue; }
        const f = await st.getFile(id); // one at a time
        files.push({ id, type: f.type, b64: b64(f.data) });
      }
      const plain = await addManifest(buildPlain(all, st.settings(), now, files, { tombs: st.tombs(), unread: st.quarantine().filter(q => q.rec).map(q => q.rec), omitted }));
      const text = JSON.stringify(enc.checked ? await encrypt(plain, p1) : plain);
      // Read the new file back before handing it over.
      const back = await readBackup(text, p1);
      if (back.counts.total !== all.length || back.problems.length || back.counts.files !== files.length) throw new Error('The check of the new file failed. No file was made.');
      file = new File([text], fileName(now, enc.checked), { type: 'application/json' });
      made = { at: now, total: all.length, files: files.length };
      v.querySelector('#p1').value = v.querySelector('#p2').value = '';
      btn.hidden = true;
      v.querySelector('#readyMsg').textContent = `File made and read back: ${summary(back)}${enc.checked ? ' Encrypted.' : ' Not encrypted.'}${omitted.length ? ` ${pl(omitted.length, 'file')} left out, only on this phone.` : ''}`;
      v.querySelector('#ready').hidden = false;
    } catch (err) {
      showErr(v, err.message || String(err));
      btn.disabled = false; btn.textContent = 'Create backup file';
    }
  });

  const handed = async () => {
    try { await ctx.realStore.setSettings({ backupPrepared: made }); } catch (err) { return showErr(v, err.message); }
    v.querySelector('#passBox').hidden = v.querySelector('#ready').hidden = true; v.querySelector('#done').hidden = false; v.querySelector('#seen').focus();
  };
  v.querySelector('#share').addEventListener('click', async () => {
    showErr(v, '');
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Leo backup' }); handed(); return; }
      catch (err) { if (err && err.name === 'AbortError') return showErr(v, 'Cancelled. The file was not saved.'); }
    }
    const url = URL.createObjectURL(file), a = document.createElement('a');
    a.href = url; a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    handed();
  });
  v.querySelector('#seen').addEventListener('click', () => ctx.save(() => ctx.realStore.setSettings({ backupConfirmed: Date.now(), lastBackup: Date.now() }), 'Copy off this phone confirmed'));
}

// Shared by Check, Restore and Preview: pick a file, ask for the passphrase, check everything. Nothing is written.
function pickBackup(title, onReady) {
  const v = sheet(`<div class="sh"><h2>${title}</h2><button data-close>Cancel</button></div>
    <div id="pick"><div class="lab">Backup file</div><input type="file" id="file" accept=".json,application/json" aria-label="Backup file">
    <div id="passBox" hidden><div class="lab">Passphrase</div><input type="password" id="pass" autocomplete="off" aria-label="Passphrase"><button class="save" id="unlock">Unlock</button></div></div>
    <p class="err" id="err" role="alert" hidden></p><div id="out"></div>`, 'k-feed');
  let text = '';
  const show = r => { v.querySelector('#passBox').hidden = true; onReady(r, v); };
  v.querySelector('#file').addEventListener('change', async e => {
    showErr(v, ''); v.querySelector('#out').innerHTML = ''; v.querySelector('#passBox').hidden = true;
    const f = e.target.files[0];
    if (!f) return;
    try {
      if (f.size > MAX_TEXT) throw new Error('This file is too big to be a Leo backup.');
      text = await f.text();
      if (parseOuter(text).encrypted) { v.querySelector('#passBox').hidden = false; v.querySelector('#pass').focus(); }
      else show(await readBackup(text));
    } catch (err) { showErr(v, err.message || String(err)); }
  });
  v.querySelector('#unlock').addEventListener('click', async () => {
    showErr(v, '');
    const b = v.querySelector('#unlock');
    b.disabled = true; b.textContent = 'Unlocking…';
    try { const r = await readBackup(text, v.querySelector('#pass').value); v.querySelector('#pass').value = ''; show(r); }
    catch (err) { showErr(v, err.message || String(err)); }
    b.disabled = false; b.textContent = 'Unlock';
  });
}
const head = r => `<p>Backup from <b>${at(r.exportedAt)}</b> (format ${r.format}${r.encrypted ? ', encrypted' : ''}). ${summary(r)}</p>${leftOut(r).map(x => `<div class="warnbox">${esc(x)}</div>`).join('')}`;

export function openCheck(ctx) {
  pickBackup('Check a backup file', async (r, v) => {
    const newest = r.entries.reduce((m, e) => (e.start <= r.exportedAt && (!m || e.start > m.start) ? e : m), null);
    v.querySelector('#out').innerHTML = `${head(r)}${newest ? `<p>Newest entry inside: ${esc(describe(newest, r.exportedAt))}</p>` : ''}
      <p class="hint left">The file opens and its contents match its own list${r.format < 11 ? ' (older format without checksums)' : ''}. Nothing on this phone was changed.</p><button class="save" data-close>Done</button>`;
    try { await ctx.realStore.setSettings({ backupVerified: { at: Date.now(), exportedAt: r.exportedAt, total: r.counts.total, files: r.counts.files } }); } catch (err) { console.error(err); }
  });
}

// A sealed copy of what is here, checked by opening it again, kept on this phone before a restore changes anything.
async function sealCopy(st) {
  const key = await st.localKey(), iv = crypto.getRandomValues(new Uint8Array(12)), s = st.syncState();
  const data = JSON.stringify({ at: Date.now(), entries: st.all(), settings: st.settings(), tombs: st.tombs(), waiting: st.outbox(), sync: s ? { cursor: s.cursor, lastPull: s.lastPull || null } : null, files: await st.fileKeys() });
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(data));
  if (new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)) !== data) throw new Error('The safety copy could not be checked.');
  return { at: Date.now(), iv, ct, entries: st.all().length };
}

export function openRestore(ctx) {
  const st = ctx.realStore;
  pickBackup('Restore from backup', async (r, v) => {
    const fileIds = new Set(await st.fileKeys());
    const diff = compare({ entries: st.all(), tombs: st.tombs(), settings: st.settings(), fileIds }, r);
    const now = Date.now(), use = new Set(), names = { intervalMin: 'feeding interval', birthDate: 'date of birth', sex: 'sex', zone: 'home time zone' };
    const line = (t, d, n) => `<div class="si"><span>${t}<small>${d}</small></span><span class="v">${n}</span></div>`;
    v.querySelector('#pick').hidden = true;
    v.querySelector('#out').innerHTML = `${head(r)}
      <h3>What will change</h3>
      <div class="set" id="diff">
        ${line('Added', 'In the file, not on this phone', diff.add.length)}
        ${line('Already here', 'Same in both, nothing to do', diff.same)}
        ${line('Only on this phone', 'Stay as they are', diff.onlyHere)}
        ${line('Different', 'This phone\'s version stays unless you tick the other one below', diff.differ.length)}
        ${line('Deleted here earlier', 'Stay deleted unless you tick the box below', diff.deletedHere.length)}
        ${line('Files added', `Photos, PDFs, audio${diff.filesHere ? ` · ${diff.filesHere} already here` : ''}${diff.filesMissing ? ` · ${diff.filesMissing} missing in the file` : ''}`, diff.files.length)}
        ${line('Deleted by this restore', 'A restore never deletes', 0)}
      </div>
      ${Object.keys(diff.fill).length ? `<p class="hint left">Settings filled in from the file: ${Object.keys(diff.fill).map(k => names[k]).join(', ')}.</p>` : ''}
      ${diff.settingsDiffer.length ? `<p class="hint left">Different in the file, kept as on this phone: ${diff.settingsDiffer.map(k => names[k]).join(', ')}.</p>` : ''}
      ${diff.differ.length ? `<h3>Different versions</h3>${diff.differ.slice(0, 50).map((x, i) => `<label class="gl"><input type="checkbox" data-use="${i}"><span>Use the file's version: <b>${esc(describe(x.file, now))}</b><small>Now: ${esc(describe(x.cur, now))}</small></span></label>`).join('')}${diff.differ.length > 50 ? `<p class="hint left">The other ${diff.differ.length - 50} keep this phone's version.</p>` : ''}` : ''}
      ${diff.deletedHere.length ? `<label class="gl"><input type="checkbox" id="revive"><span>Bring back the ${pl(diff.deletedHere.length, 'deleted entry', 'deleted entries')}</span></label>` : ''}
      ${st.syncState() ? '<div class="warnbox"><b>This phone shares its log.</b> Added entries also go to the other phone. Tell each other first.</div>' : ''}
      <button class="save" id="go">Restore</button><button class="btn" data-close>Cancel · change nothing</button>`;
    v.querySelectorAll('[data-use]').forEach(c => c.addEventListener('change', () => { const id = diff.differ[+c.dataset.use].id; if (c.checked) use.add(id); else use.delete(id); upd(); }));
    const rev = v.querySelector('#revive'), go = v.querySelector('#go');
    const make = () => plan(diff, { bringBack: !!(rev && rev.checked), useFile: use });
    const upd = () => { const p = make(); go.disabled = !(p.put.length || p.files.length || Object.keys(p.settings).length || p.unread.length); go.textContent = go.disabled ? 'Nothing to restore' : `Restore ${pl(p.put.length, 'entry', 'entries')}${p.files.length ? ` and ${pl(p.files.length, 'file')}` : ''}`; };
    if (rev) rev.addEventListener('change', upd);
    upd();
    go.addEventListener('click', async () => {
      go.disabled = true; go.textContent = 'Restoring…'; showErr(v, '');
      try {
        const p = make(), sealed = await sealCopy(st);
        const done = await st.applyRestore({ ...p, files: p.files.map(f => ({ id: f.id, type: f.type, data: unb64(f.b64).buffer })) }, sealed, `backup from ${at(r.exportedAt)}`);
        closeSheet(); ctx.toast(`Restored · ${pl(done.added, 'entry', 'entries')} added${done.changed ? `, ${done.changed} changed` : ''}${done.files ? `, ${pl(done.files, 'file')}` : ''}`); ctx.refresh();
      } catch (err) { showErr(v, `Nothing was changed. ${err.message || err}`); upd(); }
    });
  });
}

export function openPreview(ctx) {
  pickBackup('Look inside a backup', (r, v) => {
    v.querySelector('#out').innerHTML = `${head(r)}<button class="save" id="go">Open read-only</button>`;
    v.querySelector('#go').addEventListener('click', () => { closeSheet(); ctx.startPreview(previewStore(r.entries, r.settings), `backup from ${fmtDate(r.exportedAt)}`); });
  });
}
