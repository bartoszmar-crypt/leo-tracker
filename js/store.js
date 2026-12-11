// Data store. Reads come from an in-memory copy; every write goes to IndexedDB first and
// only then changes the copy, so the screen never shows something that was not saved.
// Schema v1: object store "entries" (keyPath id) and "meta" (settings, schema version, pre-restore snapshot).
// Schema v2 (1.10): adds "files" (photos and PDFs of doctor documents: { type, data: ArrayBuffer }, key = file id).
// Files stay on this phone: they are never synced and go into a backup only when the parent ticks "Include files".
export const DB_NAME = 'leo-tracker';
export const SCHEMA = 2;

const req = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const done = tx => new Promise((ok, fail) => { tx.oncomplete = () => ok(); tx.onerror = () => fail(tx.error); tx.onabort = () => fail(tx.error || new Error('aborted')); });

function openDb() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB_NAME, SCHEMA);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
    r.onblocked = () => fail(new Error('Database is open in another window. Close it and try again.'));
  });
}

const DEFAULTS = { intervalMin: null, lastBackup: null, birthDate: null, sex: null };
const SHARED = ['intervalMin', 'birthDate', 'sex']; // settings that travel to the other phone
export const SETTINGS_ID = '__settings';

export async function idbStore() {
  const db = await openDb();
  const t = db.transaction(['entries', 'meta'], 'readonly');
  let entries = await req(t.objectStore('entries').getAll());
  let settings = { ...DEFAULTS, ...((await req(t.objectStore('meta').get('settings'))) || {}) };
  let snapshot = (await req(t.objectStore('meta').get('beforeRestore'))) || null;
  // Sync state (see sync.js): keys and cursor, ids waiting to be sent, and deletion times.
  let sync = (await req(t.objectStore('meta').get('sync'))) || null;
  let outbox = new Set((await req(t.objectStore('meta').get('outbox'))) || []);
  let tombs = (await req(t.objectStore('meta').get('tombs'))) || {};
  let seq = 0;
  const listeners = new Set();

  const write = async (stores, fn) => { const tx = db.transaction(stores, 'readwrite'); fn(tx); await done(tx); };
  // A local change: stamp it, and when syncing, remember to send it. Saved in the same transaction as the change.
  const who = () => (sync ? sync.who : '');
  const track = (tx, ids, nextTombs = tombs) => {
    if (!sync) return;
    const next = new Set(outbox); ids.forEach(id => next.add(id));
    tx.objectStore('meta').put([...next], 'outbox'); tx.objectStore('meta').put(nextTombs, 'tombs');
    return next;
  };
  const changed = () => listeners.forEach(f => f());

  return {
    persistent: true,
    readOnly: false,
    all: () => entries,
    get: id => entries.find(e => e.id === id) || null,
    newId: () => Date.now().toString(36) + '-' + (seq++).toString(36) + Math.random().toString(36).slice(2, 6),
    async add(e) {
      e = { ...e, upd: Date.now(), by: e.by || who() };
      let ob; await write(['entries', 'meta'], tx => { tx.objectStore('entries').put(e); ob = track(tx, [e.id]); });
      entries = [...entries.filter(x => x.id !== e.id), e]; if (ob) outbox = ob; changed();
    },
    async put(e) {
      e = { ...e, upd: Date.now(), by: e.by || who() };
      let ob; await write(['entries', 'meta'], tx => { tx.objectStore('entries').put(e); ob = track(tx, [e.id]); });
      entries = [...entries.filter(x => x.id !== e.id), e]; if (ob) outbox = ob; changed();
    },
    // Several changes in one transaction (1.16: stopping a timer writes the session and clears the timer together).
    async swap(puts, removeIds) {
      const ps = puts.map(e => ({ ...e, upd: Date.now(), by: e.by || who() }));
      const nt = sync ? { ...tombs, ...Object.fromEntries(removeIds.map(id => [id, Date.now()])) } : tombs;
      let ob; await write(['entries', 'meta'], tx => { const st = tx.objectStore('entries'); ps.forEach(e => st.put(e)); removeIds.forEach(id => st.delete(id)); ob = track(tx, [...ps.map(e => e.id), ...removeIds], nt); });
      const gone = new Set([...removeIds, ...ps.map(e => e.id)]);
      entries = [...entries.filter(x => !gone.has(x.id)), ...ps]; tombs = nt; if (ob) outbox = ob; changed();
    },
    async remove(id) {
      const nt = sync ? { ...tombs, [id]: Date.now() } : tombs;
      let ob; await write(['entries', 'meta'], tx => { tx.objectStore('entries').delete(id); ob = track(tx, [id], nt); });
      entries = entries.filter(x => x.id !== id); tombs = nt; if (ob) outbox = ob; changed();
    },
    // ---- files (doctor documents), this phone only ----
    async putFiles(list) { await write(['files'], tx => { for (const f of list) tx.objectStore('files').put({ type: f.type, data: f.data }, f.id); }); },
    async getFile(id) { const t = db.transaction(['files'], 'readonly'); return (await req(t.objectStore('files').get(id))) || null; },
    async removeFiles(ids) { await write(['files'], tx => { for (const id of ids) tx.objectStore('files').delete(id); }); },
    // Files whose id starts with prefix (recording chunks), in id order: [{ id, type, bytes }].
    async fileInfo(prefix) {
      const t = db.transaction(['files'], 'readonly'), st = t.objectStore('files');
      const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
      const [keys, vals] = await Promise.all([req(st.getAllKeys(range)), req(st.getAll(range))]);
      return keys.map((id, i) => ({ id, type: vals[i].type, bytes: vals[i].data.byteLength }));
    },
    async getFiles(prefix) {
      const t = db.transaction(['files'], 'readonly'), st = t.objectStore('files');
      const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
      const [keys, vals] = await Promise.all([req(st.getAllKeys(range)), req(st.getAll(range))]);
      return keys.map((id, i) => ({ id, type: vals[i].type, data: vals[i].data }));
    },
    async allFiles() {
      const t = db.transaction(['files'], 'readonly'), st = t.objectStore('files');
      const [keys, vals] = await Promise.all([req(st.getAllKeys()), req(st.getAll())]);
      return keys.map((id, i) => ({ id, type: vals[i].type, data: vals[i].data }));
    },
    settings: () => settings,
    async setSettings(p) {
      const shared = SHARED.some(k => k in p);
      const next = { ...settings, ...p, ...(shared && sync ? { upd: Date.now(), by: who() } : {}) };
      let ob; await write(['meta'], tx => { tx.objectStore('meta').put(next, 'settings'); if (shared) ob = track(tx, [SETTINGS_ID]); });
      settings = next; if (ob) outbox = ob; changed();
    },
    // ---- sync support ----
    onChange: f => listeners.add(f),
    syncState: () => sync,
    outbox: () => [...outbox],
    tombs: () => tombs,
    async setSync(s, { sendAll = false, wipe = false } = {}) {
      // sendAll: this phone's data becomes the shared starting point. wipe: start empty (the other phone's data comes in).
      const ob = sendAll ? new Set([...entries.map(e => e.id), SETTINGS_ID]) : new Set();
      await write(['entries', 'meta'], tx => {
        if (wipe) tx.objectStore('entries').clear();
        if (s) tx.objectStore('meta').put(s, 'sync'); else tx.objectStore('meta').delete('sync');
        tx.objectStore('meta').put([...ob], 'outbox'); tx.objectStore('meta').put({}, 'tombs');
      });
      sync = s; outbox = ob; tombs = {}; if (wipe) entries = []; changed();
    },
    async setCursor(cursor) { const s = { ...sync, cursor }; await write(['meta'], tx => tx.objectStore('meta').put(s, 'sync')); sync = s; },
    // Sent: drop ids from the outbox unless they changed again meanwhile.
    async markSent(sent) {
      const next = new Set(outbox);
      for (const r of sent) {
        const cur = r.id === SETTINGS_ID ? settings : r.del ? { upd: tombs[r.id] } : entries.find(e => e.id === r.id);
        if (!cur || cur.upd === r.upd || (r.del && !entries.some(e => e.id === r.id))) next.delete(r.id);
      }
      await write(['meta'], tx => tx.objectStore('meta').put([...next], 'outbox')); outbox = next;
    },
    // Changes from the other phone: written as they are, not sent back.
    async applyRemote({ put, del, settings: rs }) {
      if (!put.length && !del.length && !rs) return;
      const nt = { ...tombs }; del.forEach(d => { nt[d.id] = d.upd; });
      const ns = rs ? { ...settings, ...rs } : settings;
      await write(['entries', 'meta'], tx => {
        const st = tx.objectStore('entries');
        put.forEach(e => st.put(e)); del.forEach(d => st.delete(d.id));
        tx.objectStore('meta').put(nt, 'tombs'); if (rs) tx.objectStore('meta').put(ns, 'settings');
      });
      const gone = new Set([...del.map(d => d.id), ...put.map(e => e.id)]);
      entries = [...entries.filter(e => !gone.has(e.id)), ...put]; tombs = nt; settings = ns; changed();
    },
    snapshot: () => snapshot,
    // Replace all entries in one transaction. The current data is kept as "beforeRestore" so a restore can be undone.
    async replaceAll(newEntries, newSettings) {
      const now = Date.now();
      const keep = { at: now, entries, settings };
      const next = { ...settings, ...newSettings, lastBackup: settings.lastBackup, ...(sync ? { upd: now, by: who() } : {}) };
      if (sync) newEntries = newEntries.map(e => ({ ...e, upd: now, by: e.by || who() }));
      const nt = { ...tombs }; const ids = new Set(newEntries.map(e => e.id));
      if (sync) entries.forEach(e => { if (!ids.has(e.id)) nt[e.id] = now; });
      let ob;
      await write(['entries', 'meta'], tx => {
        const s = tx.objectStore('entries');
        s.clear();
        for (const e of newEntries) s.put(e);
        tx.objectStore('meta').put(keep, 'beforeRestore');
        tx.objectStore('meta').put(next, 'settings');
        ob = track(tx, [...ids, ...entries.filter(e => !ids.has(e.id)).map(e => e.id), SETTINGS_ID], nt);
      });
      entries = newEntries; settings = next; snapshot = keep; tombs = nt; if (ob) outbox = ob; changed();
    },
    async undoRestore() {
      if (!snapshot) return;
      const now = Date.now();
      const back = { ...snapshot };
      if (sync) { back.entries = back.entries.map(e => ({ ...e, upd: now })); back.settings = { ...back.settings, upd: now }; }
      const ids = new Set(back.entries.map(e => e.id));
      const nt = { ...tombs }; if (sync) entries.forEach(e => { if (!ids.has(e.id)) nt[e.id] = now; });
      let ob;
      await write(['entries', 'meta'], tx => {
        const s = tx.objectStore('entries');
        s.clear();
        for (const e of back.entries) s.put(e);
        tx.objectStore('meta').put(back.settings, 'settings');
        tx.objectStore('meta').delete('beforeRestore');
        ob = track(tx, [...ids, ...entries.filter(e => !ids.has(e.id)).map(e => e.id), SETTINGS_ID], nt);
      });
      entries = back.entries; settings = back.settings; snapshot = null; tombs = nt; if (ob) outbox = ob; changed();
    },
  };
}

// Read-only store for previewing a backup file (Mac). Nothing is written anywhere.
export function previewStore(entries, settings) {
  const no = async () => { throw new Error('Read-only preview'); };
  return {
    persistent: false, readOnly: true,
    all: () => entries, get: id => entries.find(e => e.id === id) || null, newId: () => '',
    add: no, put: no, remove: no, swap: no, setSettings: no, replaceAll: no, undoRestore: no,
    putFiles: no, removeFiles: no, getFile: async () => null, allFiles: async () => [], fileInfo: async () => [], getFiles: async () => [],
    onChange: () => {}, syncState: () => null, outbox: () => [], tombs: () => ({}),
    settings: () => ({ ...DEFAULTS, ...settings }), snapshot: () => null,
  };
}
