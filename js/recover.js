// "Sync & recovery": three different things, kept apart on purpose:
// what is saved on this phone, what the shared log has, and what could be brought back from a file kept elsewhere.
import { fmtDate, fmtTime, backupDue } from './calc.js';
import { fmtBytes } from './ai-calc.js';
import { syncRows, bindSync } from './syncui.js';
import { freshOf } from './fresh.js';
import { reviewList, describe } from './review.js';
import { esc, roBanner, bindRo, backBtn } from './views.js';
import { previewStore } from './store.js';

const at = t => `${fmtDate(t)} ${fmtTime(t)}`;
const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// The copy off this phone that counts for the 7-day reminder: the last one a parent confirmed (before 1.18: saved or shared).
export const copyAt = st => st.backupConfirmed || st.lastBackup || null;
let facts = null; // files and storage, read when the screen opens

export function renderRecover(el, ctx, now) {
  if (ctx.preview) { el.innerHTML = `${roBanner(ctx)}<h1>Sync &amp; recovery</h1><p class="hint">Hidden in a read-only preview.</p>`; bindRo(el, ctx); return; }
  const store = ctx.store, st = store.settings(), n = store.all().length, s = store.syncState(), fr = freshOf(ctx, now), chk = reviewList(ctx, now).length;
  const blocked = [...new Set(store.blocked().map(r => r.id))], quar = store.quarantine(), due = backupDue(copyAt(st), now);
  const prep = st.backupPrepared, conf = copyAt(st), ver = st.backupVerified, lr = store.lastRestore(), old = store.legacySnapshot();
  const needsConfirm = prep && prep.at > (st.backupConfirmed || 0);
  const row = (t, d, v = '', cls = '') => `<div class="si"><span>${t}<small>${d}</small></span>${v ? `<span class="v ${cls}">${v}</span>` : ''}</div>`;
  const btn = (id, t, d) => `<button class="si" id="${id}"><span class="accent">${t}<small>${d}</small></span><span class="v">›</span></button>`;
  el.innerHTML = `${backBtn(ctx, 'recover')}<h1>Sync &amp; recovery</h1>
  <h2 class="gh">Right now</h2>
  <div class="set">
    ${row('On this phone', `${pl(n, 'entry', 'entries')}${store.lastSave() ? ` · last saved ${at(store.lastSave())}` : ''}`, 'Saved')}
    ${row('Shared log', esc(fr.text), s ? (fr.ok ? 'Received' : 'May be old') : 'Off', s && !fr.ok ? 'warn-t' : '')}
    ${row('Copy off this phone', conf ? `Confirmed ${at(conf)}${due.due ? ' · more than 7 days ago' : ''}` : 'None yet. If this phone is lost, entries that are not in the shared log are lost too.', due.due ? 'Due' : 'OK', due.due ? 'warn-t' : '')}
    ${row('Recovery tried', ver ? `File from ${at(ver.exportedAt)} opened and checked ${at(ver.at)}: ${pl(ver.total, 'entry', 'entries')}, ${pl(ver.files, 'file', 'files')}` : 'No backup file has been opened and checked on this phone.', ver ? 'Checked' : 'Not yet')}
    ${chk ? `<button class="si" data-go="review"><span class="accent">Check together<small>${pl(chk, 'thing was', 'things were')} logged differently on two phones</small></span><span class="v">›</span></button>` : ''}
  </div>
  <p class="hint left">The shared log is not a backup: something deleted by mistake is deleted there too.</p>
  ${blocked.length ? `<div class="warnbox"><b>${pl(blocked.length, 'record is', 'records are')} too big to share.</b> They are safe on this phone and go into a backup. Everything else syncs normally.<ul class="bul">${blocked.slice(0, 5).map(id => { const e = store.get(id); return `<li>${esc(e ? describe(e, now) : 'Deleted record')}</li>`; }).join('')}</ul></div>` : ''}
  ${quar.length ? `<div class="warnbox"><b>Shared data incomplete: ${pl(quar.length, 'record', 'records')} cannot be read by this version.</b> Nothing was thrown away. Leo tries again after every update, so update Leo on both phones.</div>` : ''}
  ${st.oldRoom ? `<div class="warnbox"><b>The old key still works.</b> It could not be switched off when you made the new one.<button class="btn" id="retire">Switch the old key off now</button></div>` : ''}
  <h2 class="gh">Sync devices</h2>${syncRows(ctx, now)}
  <h2 class="gh">Backup and restore</h2>
  <div class="set">
    ${prep ? row('File prepared', `${at(prep.at)} · ${pl(prep.total, 'entry', 'entries')}, ${prep.files ? pl(prep.files, 'file', 'files') : 'no photos, PDFs or audio'}`) : ''}
    ${needsConfirm ? btn('bConfirm', 'I can see the file off this phone', 'Tap when it is on the Mac, in a cloud folder or on another device') : ''}
    ${btn('bExport', 'Export backup file…', 'Encrypted with your passphrase')}
    ${btn('bCheck', 'Check a backup file…', 'Opens it and counts what is inside. Changes nothing.')}
    ${btn('bRestore', 'Restore from backup file…', 'Shows first what would change. Adds to this phone, never deletes.')}
    ${btn('bPreview', 'Look inside a backup (read-only)', 'Open it like the app. Changes nothing, syncs nothing.')}
    ${lr ? btn('bUndoRestore', 'Undo last restore', `${at(lr.at)} · ${lr.changes.length} entries. Anything logged later stays.`) : ''}
    ${old ? btn('bOld', 'Look at the data from before an older restore', `${pl(old.entries.length, 'entry', 'entries')} from ${at(old.at)}, kept by the previous version. Read-only.`) : ''}
  </div>
  <h2 class="gh">This phone's storage</h2>
  <div class="set">
    ${row(`Storage: ${esc(ctx.storage)}`, '"Protected" means the system should not clear it on its own. It is still not a backup.')}
    ${facts ? row('Only on this phone', facts.files.n ? `${pl(facts.files.n, 'photo, PDF or audio file', 'photos, PDFs and audio files')} · ${fmtBytes(facts.files.bytes)}. Never synced; tick "Include" when you export.` : 'No photos, PDFs or audio.') : ''}
    ${facts && facts.quota ? row('Space used by Leo', `${fmtBytes(facts.usage)} of about ${fmtBytes(facts.quota)} the phone allows`) : ''}
  </div>
  <p class="disc">Private log only. Not a substitute for medical advice.</p>`;
  bindSync(el, ctx);
  const on = (q, f) => { const b = el.querySelector(q); if (b) b.addEventListener('click', f); };
  on('#bExport', ctx.openExport); on('#bCheck', ctx.openCheck); on('#bRestore', ctx.openRestore); on('#bPreview', ctx.openPreview);
  on('#bConfirm', () => ctx.save(() => store.setSettings({ backupConfirmed: Date.now() }), 'Copy confirmed'));
  on('#bUndoRestore', () => { let r = null; ctx.save(async () => { r = await store.undoRestore(); }, 'Restore undone').then(ok => { if (ok && r.kept) ctx.toast(`Restore undone · ${pl(r.kept, 'entry', 'entries')} changed since then stayed`); }); });
  on('#bOld', () => ctx.startPreview(previewStore(old.entries, old.settings), `data from ${at(old.at)}`));
  on('#retire', () => ctx.save(() => ctx.sync.retireOld(), 'The old key is off'));
}

// Called when the screen is opened; counting files needs a look at the disk.
export async function loadFacts(ctx) {
  try {
    const files = await ctx.realStore.fileTotals(), e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {};
    facts = { files, usage: e.usage || 0, quota: e.quota || 0 };
    ctx.refresh();
  } catch (err) { console.error(err); }
}
