// Backup screens: Export (with optional passphrase), Restore, read-only Preview.
import { fmtDate, fmtTime } from './calc.js';
import { buildPlain, encrypt, readBackup, parseOuter, fileName, b64, unb64 } from './backup.js';
import { fmtBytes } from './ai-calc.js';
import { previewStore } from './store.js';
import { sheet, closeSheet } from './sheets.js';

const showErr = (v, msg) => { const p = v.querySelector('#err'); p.textContent = msg; p.hidden = !msg; };
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const summary = r => `${pl(r.counts.total, 'entry').replace('entrys', 'entries')}: ${pl(r.counts.feed, 'feed')}, ${pl(r.counts.sleep, 'sleep')}, ${pl(r.counts.diaper, 'diaper')}${r.counts.spitup ? `, ${pl(r.counts.spitup, 'spit-up')}` : ''}${r.counts.measure ? `, ${pl(r.counts.measure, 'measurement')}` : ''}${r.counts.visit ? `, ${pl(r.counts.visit, 'visit')}` : ''}${r.counts.side + r.counts.vitcfg + r.counts.vit ? `, ${r.counts.side + r.counts.vitcfg + r.counts.vit} daily care` : ''}${r.counts.files ? `, ${r.counts.files} ${r.counts.files === 1 ? 'file' : 'files'} (photos, PDFs, audio)` : ''}.`;

export async function openExport(ctx) {
  let stored = [];
  try { stored = await ctx.store.allFiles(); } catch (err) { console.error(err); }
  const size = stored.reduce((a, f) => a + f.data.byteLength, 0);
  const v = sheet(`<div class="sh"><h2>Export backup</h2><button data-close>Cancel</button></div>
    <label class="si sw-row"><span>Encrypt with a passphrase<small>Recommended. A lost passphrase cannot be recovered.</small></span><input type="checkbox" class="switch" id="enc" checked></label>
    ${stored.length ? `<label class="si sw-row"><span>Include photos, PDFs and audio<small>${stored.length} ${stored.length === 1 ? 'file' : 'files'} · ${fmtBytes(size)}. Off = text only (smaller file).</small></span><input type="checkbox" class="switch" id="incF"></label>` : ''}
    <div id="passBox"><div class="lab">Passphrase (at least 8 characters)</div><input type="password" id="p1" autocomplete="new-password">
    <div class="lab">Repeat passphrase</div><input type="password" id="p2" autocomplete="new-password"></div>
    <p class="err" id="err" hidden></p>
    <button class="save" id="make">Create backup file</button>
    <div id="ready" hidden><p class="hint" id="readyMsg"></p><button class="save" id="share">Save or share file</button></div>
    <p class="hint">Save it to Files or AirDrop it to your Mac. Not to a shared chat.</p>`, 'k-diaper');
  const enc = v.querySelector('#enc');
  enc.addEventListener('change', () => { v.querySelector('#passBox').hidden = !enc.checked; });
  let file = null;

  v.querySelector('#make').addEventListener('click', async () => {
    showErr(v, '');
    const p1 = v.querySelector('#p1').value, p2 = v.querySelector('#p2').value;
    if (enc.checked && p1.length < 8) return showErr(v, 'The passphrase needs at least 8 characters.');
    if (enc.checked && p1 !== p2) return showErr(v, 'The two passphrases are different.');
    const btn = v.querySelector('#make');
    btn.disabled = true; btn.textContent = 'Creating…';
    try {
      const now = Date.now(), st = ctx.store;
      const inc = v.querySelector('#incF');
      const files = inc && inc.checked ? stored.map(f => ({ id: f.id, type: f.type, b64: b64(f.data) })) : null;
      const plain = buildPlain(st.all(), st.settings(), now, files);
      const outer = enc.checked ? await encrypt(plain, p1) : plain;
      const text = JSON.stringify(outer);
      // Check the file before handing it over: read it back and compare the count.
      const back = await readBackup(text, p1);
      if (back.counts.total !== st.all().length || back.rejected || back.counts.files !== (files ? files.length : 0)) throw new Error('The check of the new file failed. Nothing was saved.');
      file = new File([text], fileName(now, enc.checked), { type: 'application/json' });
      v.querySelector('#p1').value = v.querySelector('#p2').value = '';
      btn.hidden = true;
      v.querySelector('#readyMsg').textContent = `File checked: ${summary(back)}${enc.checked ? ' Encrypted.' : ' Not encrypted.'}`;
      v.querySelector('#ready').hidden = false;
    } catch (err) {
      showErr(v, err.message || String(err));
      btn.disabled = false; btn.textContent = 'Create backup file';
    }
  });

  v.querySelector('#share').addEventListener('click', async () => {
    const mark = () => ctx.save(() => ctx.store.setSettings({ lastBackup: Date.now() }), `Backup saved · ${file.name}`);
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Leo backup' }); mark(); }
      catch (err) { if (err && err.name === 'AbortError') showErr(v, 'Cancelled. The backup was not saved.'); else download(file, mark); }
    } else download(file, mark);
  });
}

function download(file, mark) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  mark();
}

// Shared by Restore and Preview: pick file, ask passphrase if needed, validate.
function pickBackup(ctx, title, action, onReady) {
  const v = sheet(`<div class="sh"><h2>${title}</h2><button data-close>Cancel</button></div>
    <div class="lab">Backup file</div><input type="file" id="file" accept=".json,application/json">
    <div id="passBox" hidden><div class="lab">Passphrase</div><input type="password" id="pass" autocomplete="off"><button class="save" id="unlock">Unlock</button></div>
    <p class="err" id="err" hidden></p>
    <div id="sum" hidden><p id="sumText"></p><button class="save" id="go">${action}</button></div>`, 'k-feed');
  let text = '', result = null;
  const show = r => {
    result = r;
    v.querySelector('#passBox').hidden = true;
    v.querySelector('#sumText').textContent = `Backup from ${fmtDate(r.exportedAt)} ${fmtTime(r.exportedAt)}. ${summary(r)}`
      + (r.rejected ? ` ${r.rejected} damaged ${r.rejected === 1 ? 'entry was' : 'entries were'} skipped.` : '')
      + (title === 'Restore backup' ? ` This replaces the ${ctx.realStore.all().length} entries on this device. You can undo it in Settings.` : '');
    v.querySelector('#sum').hidden = false;
  };
  v.querySelector('#file').addEventListener('change', async e => {
    showErr(v, ''); v.querySelector('#sum').hidden = true; result = null;
    const f = e.target.files[0];
    if (!f) return;
    try {
      text = await f.text();
      const o = parseOuter(text);
      if (o.encrypted) { v.querySelector('#passBox').hidden = false; v.querySelector('#pass').focus(); }
      else show(await readBackup(text));
    } catch (err) { showErr(v, err.message || String(err)); }
  });
  v.querySelector('#unlock').addEventListener('click', async () => {
    showErr(v, '');
    const b = v.querySelector('#unlock');
    b.disabled = true; b.textContent = 'Unlocking…';
    try { show(await readBackup(text, v.querySelector('#pass').value)); }
    catch (err) { showErr(v, err.message || String(err)); }
    b.disabled = false; b.textContent = 'Unlock';
    v.querySelector('#pass').value = '';
  });
  v.querySelector('#go').addEventListener('click', () => { if (result) onReady(result); });
}

export function openRestore(ctx) {
  pickBackup(ctx, 'Restore backup', 'Replace data on this device', r =>
    ctx.save(async () => {
      await ctx.realStore.replaceAll(r.entries, r.settings);
      if (r.files.length) await ctx.realStore.putFiles(r.files.map(f => ({ id: f.id, type: f.type, data: unb64(f.b64).buffer })));
    }, `Restored ${r.counts.total} entries${r.counts.files ? ` and ${r.counts.files} files` : ''}`));
}

export function openPreview(ctx) {
  pickBackup(ctx, 'Preview backup', 'Open read-only', r => {
    closeSheet();
    ctx.startPreview(previewStore(r.entries, r.settings), `backup from ${fmtDate(r.exportedAt)}`);
  });
}
