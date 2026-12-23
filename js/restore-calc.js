// Restore: what a backup would change on this phone. Pure rules, tested in tests/restore.test.js.
// A backup is added to what is here. A record that is only here is never removed because an old file does not have it.
import { sameContent, SHARED } from './sync-core.js';

// local = { entries, tombs, settings, fileIds: Set }, backup = result of readBackup().
export function compare(local, backup) {
  const here = new Map(local.entries.map(e => [e.id, e])), inFile = new Set(backup.entries.map(e => e.id));
  const d = { add: [], differ: [], deletedHere: [], same: 0, onlyHere: 0, files: [], filesHere: 0, filesMissing: 0, fill: {}, settingsDiffer: [], unread: backup.unread || [], problems: backup.problems || [], omitted: (backup.omitted || []).length };
  for (const b of backup.entries) {
    const cur = here.get(b.id);
    if (cur) { if (sameContent(cur, b)) d.same++; else d.differ.push({ id: b.id, cur, file: b }); }
    else if (local.tombs[b.id]) d.deletedHere.push(b);
    else d.add.push(b);
  }
  d.onlyHere = local.entries.filter(e => !inFile.has(e.id)).length;
  const got = new Set(backup.files.map(f => f.id));
  for (const f of backup.files) if (local.fileIds.has(f.id)) d.filesHere++; else d.files.push(f);
  for (const e of [...d.add, ...d.deletedHere]) for (const id of fileIdsOf(e)) if (!got.has(id) && !local.fileIds.has(id)) d.filesMissing++;
  for (const k of SHARED) {
    const b = backup.settings[k] ?? null, c = local.settings[k] ?? null;
    if (b === null || b === c) continue;
    if (c === null) d.fill[k] = b; else d.settingsDiffer.push(k);
  }
  return d;
}

export const fileIdsOf = e => (e.type === 'visit' ? (e.docs || []).flatMap(x => (x.pages || []).map(p => p.fid)) : []);

// choice = { bringBack: bool, useFile: Set of ids }. `seen` is the version compared, so a later change stops the restore.
export function plan(diff, choice = {}) {
  const use = choice.useFile || new Set(), put = [];
  const strip = e => { const { upd, ...x } = e; return x; };
  for (const e of diff.add) put.push({ entry: strip(e), seen: -1 });
  if (choice.bringBack) for (const e of diff.deletedHere) put.push({ entry: strip(e), seen: -1 });
  for (const x of diff.differ) if (use.has(x.id)) put.push({ entry: strip(x.file), seen: x.cur.upd || 0 });
  return { put, files: diff.files, settings: diff.fill, unread: diff.unread };
}
