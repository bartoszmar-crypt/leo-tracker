// Data store. Reads come from an in-memory copy; every write is one IndexedDB transaction that first reads what is
// saved now, and the copy changes only after the transaction is on disk. So "Saved here" is never shown too early,
// and two windows, a double tap or an incoming sync page cannot overwrite each other with an old copy.
//
// Schema 1: "entries" (keyPath id), "meta" (settings, sync state, ...).
// Schema 2 (1.10): "files" (photos, PDFs, audio: { type, data }, key = file id). Never synced.
// Schema 3 (1.18): "outbox" (one row per change waiting to be sent), "tombs" (deletions, also without sync),
//   "quar" (incoming records this version cannot read), "alts" (the other version of a record edited on two phones),
//   "snaps" (sealed copy made before a restore). The upgrade only adds; the old meta values stay where they were.
import { merge, SETTINGS_ID, SHARED, sameContent } from './sync-core.js';
import { stampZone } from './zone.js';
export { SETTINGS_ID };
export const DB_NAME = 'leo-tracker';
export const SCHEMA = 3;
export const QUAR_MAX = 1000;

const req = r => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const done = tx => new Promise((ok, fail) => { tx.oncomplete = () => ok(); tx.onerror = () => fail(tx.error); tx.onabort = () => fail(tx.error || new Error('The write was stopped.')); });

function upgrade(db, tx, from) {
  const has = n => db.objectStoreNames.contains(n);
  if (!has('entries')) db.createObjectStore('entries', { keyPath: 'id' });
  if (!has('meta')) db.createObjectStore('meta');
  if (!has('files')) db.createObjectStore('files');
  if (from >= 3) return;
  const out = db.createObjectStore('outbox', { keyPath: 'n', autoIncrement: true });
  const tombs = db.createObjectStore('tombs', { keyPath: 'id' });
  db.createObjectStore('quar', { keyPath: 'n', autoIncrement: true });
  db.createObjectStore('alts', { keyPath: 'id' });
  db.createObjectStore('snaps');
  if (!from) return;
  // 1.17 kept the whole queue and all deletions as two values in "meta". Copy them; do not remove them.
  const meta = tx.objectStore('meta');
  meta.get('outbox').onsuccess = e => (e.target.result || []).forEach(id => out.add({ id, at: Date.now() }));
  meta.get('tombs').onsuccess = e => Object.entries(e.target.result || {}).forEach(([id, upd]) => tombs.put({ id, upd, by: '' }));
  meta.put({ from, at: Date.now() }, 'migrated3');
}

function openDb() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB_NAME, SCHEMA);
    r.onupgradeneeded = e => upgrade(r.result, r.transaction, e.oldVersion);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error && r.error.name === 'VersionError'
      ? new Error('This phone\'s data was saved by a newer Leo. Close Leo and open it again to load the newer version. Your data is safe.') : r.error);
    r.onblocked = () => fail(new Error('Leo is open in another window. Close that window and open Leo again.'));
  });
}

const DEFAULTS = { intervalMin: null, lastBackup: null, birthDate: null, sex: null, zone: null };

// Thrown when the record on disk is not the one the parent was looking at.
export class ChangedError extends Error { constructor(msg) { super(msg); this.name = 'ChangedError'; } }
const CHANGED = 'This entry was changed or deleted meanwhile. Open it again to see the current version.';

export async function idbStore() {
  let db = null, entries = [], settings = { ...DEFAULTS }, sync = null, tombs = {}, out = [], alts = [], quar = [], restore = null, legacy = null, dev = '', lastSave = null, stale = false;
  let seq = 0, queue = Promise.resolve();
  const listeners = new Set();
  const changed = () => listeners.forEach(f => f());
  const chan = typeof BroadcastChannel === 'function' ? new BroadcastChannel('leo-store') : null;

  async function connect() {
    db = await openDb();
    db.onversionchange = () => { db.close(); stale = true; changed(); };
    db.onclose = () => { db = null; };
  }
  async function load() {
    const t = db.transaction(['entries', 'meta', 'outbox', 'tombs', 'quar', 'alts'], 'readonly'), m = t.objectStore('meta');
    const [es, set, sy, ob, tb, qu, al, re, le] = await Promise.all([
      req(t.objectStore('entries').getAll()), req(m.get('settings')), req(m.get('sync')), req(t.objectStore('outbox').getAll()),
      req(t.objectStore('tombs').getAll()), req(t.objectStore('quar').getAll()), req(t.objectStore('alts').getAll()), req(m.get('lastRestore')), req(m.get('beforeRestore')),
    ]);
    entries = es; settings = { ...DEFAULTS, ...(set || {}) }; sync = sy || null; out = ob; quar = qu; alts = al; restore = re || null; legacy = le || null;
    tombs = Object.fromEntries(tb.map(x => [x.id, x.upd]));
  }
  await connect();
  await load();
  {
    const t = db.transaction(['meta'], 'readonly');
    dev = (await req(t.objectStore('meta').get('deviceId'))) || '';
    if (!dev) {
      dev = [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, '0')).join('');
      const w = db.transaction(['meta'], 'readwrite'); w.objectStore('meta').put(dev, 'deviceId'); await done(w);
    }
  }
  if (chan) chan.onmessage = () => { queue = queue.then(async () => { if (db) { await load(); changed(); } }).catch(err => console.error(err)); };

  const who = () => (sync ? sync.who : '');
  const ALL = ['entries', 'meta', 'outbox', 'tombs', 'quar', 'alts'];
  // Writes run one after another. fn reads and writes inside the transaction and returns { result, after }:
  // `after` updates the in-memory copy and runs only when the transaction has completed.
  function commit(fn, stores = ALL, quiet = false) {
    const job = async () => {
      if (stale) throw new Error('A newer Leo is open in another window. Close and reopen this one.');
      let tx;
      try { if (!db) await connect(); tx = db.transaction(stores, 'readwrite', { durability: 'strict' }); }
      catch (err) { if (err && err.name === 'InvalidStateError') { await connect(); tx = db.transaction(stores, 'readwrite', { durability: 'strict' }); } else throw err; }
      const end = done(tx);
      end.catch(() => {});
      let r;
      try { r = await fn(tx, n => tx.objectStore(n)); }
      catch (err) { try { tx.abort(); } catch { /* already ended */ } throw err; }
      try { await end; } catch (err) {
        if (err && err.name === 'QuotaExceededError') throw new Error('This phone is out of storage space. Free some space and try again.');
        throw err || new Error('The write did not finish.');
      }
      if (r && r.after) r.after();
      if (!quiet) { if (chan) chan.postMessage(1); changed(); }
      return r ? r.result : undefined;
    };
    const p = queue.then(job, job);
    queue = p.catch(() => {});
    return p;
  }
  const setMem = (puts, dels) => {
    const gone = new Set([...dels, ...puts.map(e => e.id)]);
    entries = [...entries.filter(x => !gone.has(x.id)), ...puts];
  };
  const add1 = async (st, row) => { row.n = await req(st('outbox').add(row)); return row; };

  // One local change = data + deletion mark + queue rows, in one transaction.
  // Returns a token for undo(): what each record was before, and which version this change made.
  function change({ put = [], del = [], files = [], dropFiles = [], fresh = false }) {
    return commit(async (tx, st) => {
      const cs = [], puts = [], rows = [], nt = {}, now = Date.now();
      for (const e0 of put) {
        const cur = (await req(st('entries').get(e0.id))) || null, tomb = await req(st('tombs').get(e0.id));
        if (fresh && cur) throw new ChangedError('This is already saved.');
        if (!fresh && e0.upd !== undefined && (!cur || cur.upd !== e0.upd)) throw new ChangedError(CHANGED);
        const upd = Math.max(now, ((cur && cur.upd) || 0) + 1, ((tomb && tomb.upd) || 0) + 1);
        const moved = !cur || cur.start !== e0.start;
        const e = { ...e0, ...(moved ? stampZone(e0.start) : {}), upd, by: e0.by || (cur && cur.by) || who() };
        if (cur && who() && who() !== e.by) e.ed = who(); else if (cur) delete e.ed;
        st('entries').put(e); puts.push(e);
        if (sync) rows.push(await add1(st, { id: e.id, upd, at: now, base: Math.max((cur && cur.upd) || 0, (tomb && tomb.upd) || 0) }));
        cs.push({ id: e.id, before: cur, upd });
      }
      for (const id of del) {
        const cur = (await req(st('entries').get(id))) || null;
        if (!cur) continue;
        const upd = Math.max(now, (cur.upd || 0) + 1);
        st('entries').delete(id); st('tombs').put({ id, upd, by: who() }); nt[id] = upd;
        if (sync) rows.push(await add1(st, { id, upd, at: now, base: cur.upd || 0 }));
        cs.push({ id, before: cur, upd, del: true });
      }
      for (const f of files) st('files').put({ type: f.type, data: f.data }, f.id);
      for (const id of dropFiles) st('files').delete(id);
      return { result: { changes: cs }, after: () => { setMem(puts, cs.filter(c => c.del).map(c => c.id)); tombs = { ...tombs, ...nt }; out = [...out, ...rows]; lastSave = Date.now(); } };
    }, files.length || dropFiles.length ? [...ALL, 'files'] : ALL);
  }

  // Puts back what `list` changed. strict: all or nothing (Undo after a tap). Otherwise records changed later are left alone.
  async function reverse(st, list, strict) {
    const puts = [], dels = [], rows = [], nt = {}, now = Date.now();
    let kept = 0;
    for (const c of [...list].reverse()) {
      const cur = (await req(st('entries').get(c.id))) || null, tomb = await req(st('tombs').get(c.id));
      const same = c.del ? !cur && tomb && tomb.upd === c.upd : cur && cur.upd === c.upd;
      if (!same) { if (strict) throw new ChangedError('Not undone: this entry was changed again meanwhile. Check it in History.'); kept++; continue; }
      const upd = Math.max(now, c.upd + 1);
      if (c.before) { const e = { ...c.before, upd }; st('entries').put(e); puts.push(e); }
      else { st('entries').delete(c.id); st('tombs').put({ id: c.id, upd, by: who() }); nt[c.id] = upd; dels.push(c.id); }
      if (sync) rows.push(await add1(st, { id: c.id, upd, at: now, base: c.upd }));
    }
    return { kept, after: () => { setMem(puts, dels); tombs = { ...tombs, ...nt }; out = [...out, ...rows]; lastSave = Date.now(); } };
  }

  // Incoming records -> disk. `recs` are opened records (see sync-core.js). Reads the current versions inside the transaction.
  async function takeIn(st, recs, bad, from) {
    const ids = [...new Set(recs.map(r => r.rec && r.rec.id).filter(x => typeof x === 'string'))];
    const curs = (await Promise.all(ids.map(id => req(st('entries').get(id))))).filter(Boolean);
    const tb = Object.fromEntries((await Promise.all(ids.map(id => req(st('tombs').get(id))))).filter(Boolean).map(x => [x.id, x.upd]));
    const set = { ...DEFAULTS, ...((await req(st('meta').get('settings'))) || {}) };
    // Unsent local changes: record id -> the version the parent was looking at. `base` is missing on rows queued by joining.
    const base = new Map();
    for (const r of await req(st('outbox').getAll())) if (r.base !== undefined && !base.has(r.id)) base.set(r.id, r.base);
    const queued = new Set((await req(st('outbox').getAll())).map(r => r.id));
    const m = merge({ entries: curs, tombs: tb, settings: set }, recs.map(r => r.rec));
    const before = new Map(curs.map(e => [e.id, e])), other = [], rows = [], now = Date.now();
    // The same record changed on two phones before they met: one version is shown, the other is kept for review.
    // A deletion on one phone wins over a change made at the same time on the other; the change is kept for review too.
    const aside = (rid, alt, why) => other.push({ id: `${rid}~${alt.upd}`, rid, at: now, alt, why });
    const redel = async (id, upd) => { m.del.push({ id, upd, by: who() }); rows.push(await add1(st, { id, upd, at: now })); };
    for (const e of [...m.put]) {
      if (!base.has(e.id)) continue;
      const b = before.get(e.id);
      if (b) { if (!sameContent(b, e)) aside(e.id, b, 'edit'); }
      else if (tb[e.id] && e.upd > base.get(e.id)) { m.put.splice(m.put.indexOf(e), 1); aside(e.id, e, 'deleted'); await redel(e.id, e.upd + 1); }
    }
    for (const d of [...m.del]) { const b = before.get(d.id); if (base.has(d.id) && b) aside(d.id, b, 'deleted'); }
    for (const r of m.lost) {
      const b = before.get(r.id);
      if (base.has(r.id) && r.upd > base.get(r.id)) {
        if (r.del) { if (b) { aside(r.id, b, 'deleted'); await redel(r.id, b.upd + 1); } }
        else if (!(b && sameContent(b, r))) aside(r.id, r, b ? 'edit' : 'deleted');
      } else if (!queued.has(r.id)) rows.push(await add1(st, { id: r.id, at: now })); // the server holds an older version: send ours again
    }
    m.put.forEach(e => st('entries').put(e));
    m.del.forEach(d => { st('entries').delete(d.id); st('tombs').put({ id: d.id, upd: d.upd, by: d.by || '' }); });
    other.forEach(o => st('alts').put(o));
    const ns = m.settings ? { ...set, ...m.settings } : null;
    if (ns) st('meta').put(ns, 'settings');
    const q = [...bad, ...m.unread.map(i => ({ seq: recs[i].seq, rec: recs[i].rec, why: 'unknown' }))];
    if (quar.length + q.length > QUAR_MAX) throw new Error('Too many shared records cannot be read by this version. Update Leo on this phone.');
    const nq = [];
    for (const x of q) { if (quar.some(y => y.room === from && y.seq === x.seq)) continue; const row = { ...x, room: from, at: Date.now() }; row.n = await req(st('quar').add(row)); nq.push(row); }
    const oid = new Set(other.map(o => o.id));
    return () => {
      setMem(m.put, m.del.map(d => d.id));
      tombs = { ...tombs, ...Object.fromEntries(m.del.map(d => [d.id, d.upd])) };
      if (ns) settings = ns;
      quar = [...quar, ...nq]; out = [...out, ...rows]; alts = [...alts.filter(a => !oid.has(a.id)), ...other];
    };
  }

  const files = mode => { if (!db) throw new Error('Storage is closed. Open Leo again.'); return db.transaction(['files'], mode).objectStore('files'); };

  return {
    persistent: true,
    readOnly: false,
    all: () => entries,
    get: id => entries.find(e => e.id === id) || null,
    newId: () => Date.now().toString(36) + '-' + (seq++).toString(36) + Math.random().toString(36).slice(2, 6),
    deviceId: () => dev,
    lastSave: () => lastSave,
    add: e => change({ put: [e], fresh: true }),
    put: e => change({ put: [e] }),
    remove: id => change({ del: [id] }),
    swap: (put, del) => change({ put, del }),
    // Several changes, with files, in one transaction: { put, del, files: [{id,type,data}], dropFiles: [ids] }.
    batch: c => change(c),
    undo: token => commit(async (tx, st) => { const r = await reverse(st, token.changes, true); return { after: r.after }; }),
    // ---- files (doctor documents), this phone only; read only when a screen asks for one ----
    putFiles: list => commit(async (tx, st) => { for (const f of list) st('files').put({ type: f.type, data: f.data }, f.id); }, ['files']),
    async getFile(id) { return (await req(files('readonly').get(id))) || null; },
    removeFiles: ids => commit(async (tx, st) => { for (const id of ids) st('files').delete(id); }, ['files']),
    // Files whose id starts with prefix (recording chunks), in id order: [{ id, type, bytes }].
    async fileInfo(prefix) {
      const st = files('readonly'), range = IDBKeyRange.bound(prefix, prefix + '\uffff');
      const [keys, vals] = await Promise.all([req(st.getAllKeys(range)), req(st.getAll(range))]);
      return keys.map((id, i) => ({ id, type: vals[i].type, bytes: vals[i].data.byteLength }));
    },
    async getFiles(prefix) {
      const st = files('readonly'), range = IDBKeyRange.bound(prefix, prefix + '\uffff');
      const [keys, vals] = await Promise.all([req(st.getAllKeys(range)), req(st.getAll(range))]);
      return keys.map((id, i) => ({ id, type: vals[i].type, data: vals[i].data }));
    },
    // One file at a time, so a phone full of recordings is never read into memory at once.
    async fileKeys() { return req(files('readonly').getAllKeys()); },
    async fileTotals() {
      let n = 0, bytes = 0;
      await new Promise((ok, fail) => { const c = files('readonly').openCursor(); c.onerror = () => fail(c.error); c.onsuccess = () => { const k = c.result; if (!k) return ok(); n++; bytes += k.value.data.byteLength; k.continue(); }; });
      return { n, bytes };
    },
    settings: () => settings,
    setSettings: p => commit(async (tx, st) => {
      const cur = { ...DEFAULTS, ...((await req(st('meta').get('settings'))) || {}) }, shared = SHARED.some(k => k in p);
      const upd = Math.max(Date.now(), (cur.upd || 0) + 1);
      const next = { ...cur, ...p, ...(shared ? { upd, by: who() } : {}) };
      st('meta').put(next, 'settings');
      const row = shared && sync ? await add1(st, { id: SETTINGS_ID, upd, at: Date.now() }) : null;
      return { after: () => { settings = next; if (row) out = [...out, row]; lastSave = Date.now(); } };
    }),
    // ---- sync support ----
    onChange: f => listeners.add(f),
    syncState: () => sync,
    outbox: () => [...new Set(out.filter(r => !r.blocked).map(r => r.id))],
    outboxRows: () => out,
    blocked: () => out.filter(r => r.blocked),
    tombs: () => tombs,
    quarantine: () => quar,
    // The queue rows that were sent. A change made while they were on the way has its own row and stays.
    markSent: ns => commit(async (tx, st) => { const s = new Set(ns); s.forEach(n => st('outbox').delete(n)); return { after: () => { out = out.filter(r => !s.has(r.n)); } }; }),
    // Records the server cannot take (too big): they stay here, are listed, and stop nothing else.
    block: (ns, why) => commit(async (tx, st) => {
      const s = new Set(ns), next = out.map(r => (s.has(r.n) ? { ...r, blocked: why } : r));
      next.filter(r => s.has(r.n)).forEach(r => st('outbox').put(r));
      return { after: () => { out = next; } };
    }),
    // One page from the server: records, unreadable ones and the cursor, all or nothing, and only for the room we are in now.
    pullPage: ({ room, recs, bad, last }) => commit(async (tx, st) => {
      const s = await req(st('meta').get('sync'));
      if (!s || s.room !== room) throw new Error('This phone changed its shared log meanwhile.');
      const after = await takeIn(st, recs, bad, room), ns = { ...s, cursor: last, lastPull: Date.now() };
      st('meta').put(ns, 'sync');
      return { after: () => { after(); sync = ns; } };
    }),
    // The server was asked and had nothing new.
    touchPull: at => commit(async (tx, st) => { const s = await req(st('meta').get('sync')); if (!s) return null; const ns = { ...s, lastPull: at }; st('meta').put(ns, 'sync'); return { after: () => { sync = ns; } }; }, ['meta'], true),
    // Join or change the shared log. Everything already on this phone stays and is queued for the shared log;
    // recs are the shared records, downloaded and opened before this call.
    connect: (s, { recs = [], bad = [], sent = null, big = [] } = {}) => commit(async (tx, st) => {
      const after = await takeIn(st, recs, bad, s.room);
      const have = await req(st('entries').getAllKeys()), dead = await req(st('tombs').getAllKeys());
      const old = await req(st('outbox').getAll()), rows = [];
      // sent: queue rows up to this number are already in the new room (new key); otherwise queue everything.
      if (sent !== null) { old.filter(r => r.n <= sent).forEach(r => st('outbox').delete(r.n)); rows.push(...old.filter(r => r.n > sent)); for (const id of big) rows.push(await add1(st, { id, at: Date.now(), blocked: 'big' })); }
      else { st('outbox').clear(); for (const id of [...have, ...dead, SETTINGS_ID]) rows.push(await add1(st, { id, at: Date.now() })); }
      st('meta').put(s, 'sync');
      return { after: () => { after(); sync = s; out = rows; } };
    }),
    disconnect: () => commit(async (tx, st) => { st('meta').delete('sync'); st('outbox').clear(); return { after: () => { sync = null; out = []; } }; }),
    // Records set aside earlier are tried again (after an update). open(row) returns the record or null.
    async replay(open) {
      if (!quar.length) return 0;
      const recs = [];
      for (const q of quar) { const rec = q.rec || (await open(q)); if (rec) recs.push({ rec, n: q.n }); }
      if (!recs.length) return 0;
      return commit(async (tx, st) => {
        const before = quar, readable = recs.filter(r => merge({ entries: [], tombs: {}, settings: {} }, [r.rec]).unread.length === 0);
        if (!readable.length) return { result: 0 };
        const after = await takeIn(st, readable, [], '');
        const s = new Set(readable.map(r => r.n)); s.forEach(n => st('quar').delete(n));
        return { result: s.size, after: () => { after(); quar = before.filter(q => !s.has(q.n)); } };
      });
    },
    // ---- two versions of one record ----
    alts: () => alts,
    // useOther: the version that was set aside becomes the current one. Otherwise the current one stays.
    settle: (id, useOther) => commit(async (tx, st) => {
      const a = await req(st('alts').get(id)); if (!a) return null;
      st('alts').delete(id);
      const rid = a.rid, drop = () => { alts = alts.filter(x => x.id !== id); };
      if (!useOther) return { after: drop };
      const cur = await req(st('entries').get(rid)), tomb = await req(st('tombs').get(rid));
      const upd = Math.max(Date.now(), ((cur && cur.upd) || 0) + 1, ((tomb && tomb.upd) || 0) + 1), e = { ...a.alt, upd };
      st('entries').put(e);
      const row = sync ? await add1(st, { id: rid, upd, at: Date.now() }) : null;
      return { after: () => { drop(); setMem([e], []); if (row) out = [...out, row]; } };
    }),
    // ---- restore ----
    lastRestore: () => restore,
    legacySnapshot: () => legacy,
    // plan (restore-calc.js) = { put, files, settings }. Adds and changes; never deletes. `sealed` is the checked copy of the data before it.
    applyRestore: ({ put, files: fs, settings: p, unread = [] }, sealed, label) => commit(async (tx, st) => {
      const cs = [], puts = [], rows = [], now = Date.now(), newFiles = [];
      const cur0 = { ...DEFAULTS, ...((await req(st('meta').get('settings'))) || {}) };
      for (const e0 of put) {
        const cur = (await req(st('entries').get(e0.entry.id))) || null, tomb = await req(st('tombs').get(e0.entry.id));
        if ((cur ? cur.upd || 0 : -1) !== (e0.seen ?? -1)) throw new ChangedError('New entries arrived while you were looking. Check the preview again.');
        const upd = Math.max(now, ((cur && cur.upd) || 0) + 1, ((tomb && tomb.upd) || 0) + 1);
        const e = { ...e0.entry, upd };
        st('entries').put(e); puts.push(e); cs.push({ id: e.id, before: cur, upd });
        if (sync) rows.push(await add1(st, { id: e.id, upd, at: now, base: Math.max((cur && cur.upd) || 0, (tomb && tomb.upd) || 0) }));
      }
      for (const f of fs) { if (await req(st('files').getKey(f.id))) continue; st('files').put({ type: f.type, data: f.data }, f.id); newFiles.push(f.id); }
      const nq = [];
      for (const rec of unread) { const row = { rec, why: 'unknown', room: 'backup', at: now }; row.n = await req(st('quar').add(row)); nq.push(row); }
      const shared = Object.keys(p).length > 0, ns = shared ? { ...cur0, ...p, upd: Math.max(now, (cur0.upd || 0) + 1), by: who() } : cur0;
      if (shared) { st('meta').put(ns, 'settings'); if (sync) rows.push(await add1(st, { id: SETTINGS_ID, upd: ns.upd, at: now })); }
      const rec = { at: now, label, changes: cs, files: newFiles, quar: nq.map(q => q.n), settings: shared ? { before: Object.fromEntries(Object.keys(p).map(k => [k, cur0[k] ?? null])), upd: ns.upd } : null };
      st('meta').put(rec, 'lastRestore'); st('snaps').put(sealed, 'beforeRestore');
      return { result: { added: cs.filter(c => !c.before).length, changed: cs.filter(c => c.before).length, files: newFiles.length }, after: () => { setMem(puts, []); settings = ns; out = [...out, ...rows]; restore = rec; quar = [...quar, ...nq]; } };
    }, [...ALL, 'files', 'snaps']),
    // Takes back only what the restore did. Anything logged or edited later stays.
    undoRestore: () => commit(async (tx, st) => {
      const r = await req(st('meta').get('lastRestore')); if (!r) throw new Error('There is no restore to undo.');
      const back = await reverse(st, r.changes, false);
      r.files.forEach(id => st('files').delete(id)); (r.quar || []).forEach(n => st('quar').delete(n));
      let ns = null, row = null;
      const cur = { ...DEFAULTS, ...((await req(st('meta').get('settings'))) || {}) };
      if (r.settings && cur.upd === r.settings.upd) {
        ns = { ...cur, ...r.settings.before, upd: Math.max(Date.now(), cur.upd + 1), by: who() };
        st('meta').put(ns, 'settings'); if (sync) row = await add1(st, { id: SETTINGS_ID, upd: ns.upd, at: Date.now() });
      }
      st('meta').delete('lastRestore');
      return { result: { kept: back.kept }, after: () => { back.after(); if (ns) settings = ns; if (row) out = [...out, row]; restore = null; quar = quar.filter(q => !(r.quar || []).includes(q.n)); } };
    }, [...ALL, 'files']),
    async readSnap() { return (await req(db.transaction(['snaps'], 'readonly').objectStore('snaps').get('beforeRestore'))) || null; },
    // A key that lives only in this phone's storage and cannot be read out (used for the copy made before a restore).
    async localKey() {
      const k = await req(db.transaction(['meta'], 'readonly').objectStore('meta').get('snapKey'));
      if (k) return k;
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await commit(async (tx, st) => { st('meta').put(key, 'snapKey'); }, ['meta']);
      return key;
    },
    // Used when a new version is about to start: resolves when nothing is being written.
    idle: () => queue,
  };
}

// Read-only store for previewing a backup file. Nothing is written anywhere and nothing is synced.
export function previewStore(entries, settings) {
  const no = async () => { throw new Error('Read-only preview'); };
  const none = async () => [];
  return {
    persistent: false, readOnly: true,
    all: () => entries, get: id => entries.find(e => e.id === id) || null, newId: () => '', deviceId: () => '', lastSave: () => null,
    add: no, put: no, remove: no, swap: no, batch: no, undo: no, setSettings: no, applyRestore: no, undoRestore: no, settle: no,
    putFiles: no, removeFiles: no, getFile: async () => null, fileInfo: none, getFiles: none, fileKeys: none, fileTotals: async () => ({ n: 0, bytes: 0 }),
    onChange: () => {}, syncState: () => null, outbox: () => [], outboxRows: () => [], blocked: () => [], tombs: () => ({}), quarantine: () => [], alts: () => [],
    settings: () => ({ ...DEFAULTS, ...settings }), lastRestore: () => null, legacySnapshot: () => null, idle: async () => {},
  };
}
