// Sync with the other phone through the sync server. Everything is locked (encrypted) here before it leaves.
// Key: 32 random bytes made on the phone that creates the code. From it (HKDF-SHA256) come:
//   room id + write token (the server needs these to store/return blobs), an AES-GCM key and an HMAC key
//   (record ids are hashed, so the server cannot link records to entry ids). The AES/HMAC keys are stored
//   non-extractable: this page can use them but cannot read them out.
// Pairing: the 32 bytes are locked with one word (PBKDF2) and left on the server for 5 minutes, once, 5 tries.
// 1.14: any number of devices share one key. The 32 bytes are kept on this device (sync state `k`) so a
// connected device can add another one (browser, Home Screen app, a second phone) without a new key.
// Devices connected before 1.14 have no `k`: adding a device from them makes a new key once.
// 1.18: receive first, then send (an old edit from a phone that was offline must not replace a newer one on the server);
// a record that is too big is set aside instead of stopping all others; a page and its cursor are saved together;
// joining and changing the key download and check everything before anything on this phone changes.
import { outgoing, SETTINGS_ID } from './sync-core.js';
import { SYNC_URL } from './config.js';
import { WORDS } from './words.js';

// Created on first use, so this file can be loaded by the Mac test runner (no Web Crypto there).
const te = { encode: x => new TextEncoder().encode(x) }, td = { decode: x => new TextDecoder().decode(x) };
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const S = new Proxy({}, { get: (_, k) => crypto.subtle[k].bind(crypto.subtle) });
const POLL_MS = 5000, BATCH = 100, BATCH_CHARS = 1000000, BLOB_MAX = 16384, WAIT_MS = 30000, BACKOFF_MAX = 5 * 60000;

export const syncAvailable = () => !!SYNC_URL;

async function deriveKeys(raw, who) {
  const base = await S.importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const p = info => ({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('leo-tracker-sync-v1'), info: te.encode(info) });
  return {
    who, cursor: 0, since: Date.now(), k: b64(raw),
    room: hex(await S.deriveBits(p('room'), base, 128)),
    token: hex(await S.deriveBits(p('write'), base, 256)),
    encKey: await S.deriveKey(p('enc'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    ridKey: await S.deriveKey(p('rid'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']),
  };
}

async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await S.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength); out.set(iv); out.set(new Uint8Array(ct), 12);
  return b64(out);
}
async function open(key, blob) {
  const b = unb64(blob);
  return JSON.parse(td.decode(await S.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12))));
}
const rid = async (k, id) => hex(await S.sign('HMAC', k, te.encode(id))).slice(0, 32);
const slotOf = async word => hex(await S.digest('SHA-256', te.encode('leo-pair:' + word)));
async function wordKey(word, slot) {
  const base = await S.importKey('raw', te.encode(word), 'PBKDF2', false, ['deriveKey']);
  return S.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(slot), iterations: 200000 }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const randomWord = () => { const r = new Uint32Array(1); crypto.getRandomValues(r); return WORDS[r[0] % WORDS.length]; };

async function call(method, path, { s, body, headers = {} } = {}) {
  const h = { ...headers };
  if (s) h.authorization = 'Bearer ' + s.token;
  if (body) h['content-type'] = 'application/json';
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), WAIT_MS);
  let r, data;
  try {
    r = await fetch(SYNC_URL + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit', signal: ctl.signal });
    data = await r.json().catch(() => ({}));
  } catch { const e = new Error('No connection to the sync server.'); e.offline = true; throw e; } finally { clearTimeout(t); }
  if (!r.ok) { const e = new Error(data.error || 'Server error ' + r.status); e.status = r.status; e.data = data; throw e; }
  return data;
}

// Seal records and send them in small groups. Returns { sent, big }: ids that arrived, ids that are too big for the server.
async function sendAll(s, recs, onSent = async () => {}, onBig = async () => {}) {
  const sent = [], big = [];
  let part = [], size = 0;
  const post = async list => {
    try { await call('POST', `/r/${s.room}/ops`, { s, body: { ops: list.map(x => x.op) } }); }
    catch (e) {
      if (e.status !== 400 && e.status !== 413) throw e;
      // The server refused the group: find the record it does not take, send the rest.
      if (list.length === 1) { big.push(list[0].id); await onBig(list[0].id); return; }
      const h = list.length >> 1; await post(list.slice(0, h)); await post(list.slice(h)); return;
    }
    for (const x of list) sent.push(x.id);
    await onSent(list.map(x => x.id));
  };
  for (const r of recs) {
    const op = { rid: await rid(s.ridKey, r.id), blob: await seal(s.encKey, r) };
    if (op.blob.length > BLOB_MAX) { big.push(r.id); await onBig(r.id); continue; }
    if (part.length >= BATCH || size + op.blob.length > BATCH_CHARS) { await post(part); part = []; size = 0; }
    part.push({ id: r.id, op }); size += op.blob.length;
  }
  if (part.length) await post(part);
  return { sent, big };
}

// One page: opened records, and those that could not be opened (kept, never skipped quietly).
async function page(s, after) {
  const p = await call('GET', `/r/${s.room}/ops?after=${after}`, { s });
  if (!Array.isArray(p.ops) || !Number.isInteger(p.last) || p.last < after) throw new Error('The sync server sent an answer Leo cannot read.');
  const recs = [], bad = [];
  for (const o of p.ops) {
    try { recs.push({ seq: o.seq, rec: await open(s.encKey, o.blob) }); } catch { bad.push({ seq: o.seq, blob: String(o.blob).slice(0, 65536), why: 'unreadable' }); }
  }
  return { recs, bad, last: p.last, more: !!p.more, count: p.ops.length };
}
async function download(s) {
  const all = { recs: [], bad: [], last: 0 };
  for (;;) {
    const p = await page(s, all.last);
    all.recs.push(...p.recs); all.bad.push(...p.bad);
    if (p.more && p.last <= all.last) throw new Error('The sync server sent an answer Leo cannot read.');
    all.last = p.last;
    if (!p.more) return all;
  }
}

// ---- engine ----
export function createSync(store) {
  const state = { busy: false, lastOk: null, error: null, fails: 0, next: 0 };
  let timer = null, again = false, lastTouch = 0;
  const listeners = new Set();
  const emit = () => listeners.forEach(f => f());

  async function push(s) {
    const rows = store.outboxRows(), ids = store.outbox();
    if (!ids.length) return;
    const recs = outgoing(ids, store.all(), store.tombs(), store.settings(), s.who), known = new Set(recs.map(r => r.id));
    const of = list => { const x = new Set(list); return rows.filter(r => x.has(r.id)).map(r => r.n); };
    const none = ids.filter(id => !known.has(id));
    if (none.length) await store.markSent(of(none));
    await sendAll(s, recs, async list => store.markSent(of(list)), async id => store.block(of([id]), 'big'));
  }
  async function pull(s) {
    for (;;) {
      const cur = store.syncState();
      if (!cur || cur.room !== s.room) return;
      const p = await page(s, cur.cursor || 0);
      if (p.count) await store.pullPage({ room: s.room, recs: p.recs, bad: p.bad, last: p.last });
      if (!p.more) break;
    }
    const now = Date.now();
    if (now - lastTouch > 60000) { lastTouch = now; await store.touchPull(now); }
  }

  async function work() {
    const s = store.syncState();
    if (!s || !SYNC_URL) return;
    let first = null;
    try { await pull(s); } catch (e) { if (e.offline || e.status) throw e; first = e; }
    await push(s);
    if (first) throw first;
  }
  async function tick(force = false) {
    if (!store.syncState() || !SYNC_URL) return;
    if (state.busy) { again = true; return; }
    if (!force && Date.now() < state.next) return;
    state.busy = true;
    try {
      // Two windows of Leo on one phone: only one talks to the server at a time.
      if (navigator.locks) await navigator.locks.request('leo-sync', work); else await work();
      state.lastOk = Date.now(); state.error = null; state.fails = 0; state.next = 0;
    } catch (e) {
      state.fails++;
      state.next = Date.now() + Math.min(BACKOFF_MAX, POLL_MS * 2 ** Math.min(state.fails - 1, 6));
      state.error = e.status === 403 ? 'This phone is no longer connected (new key made on another phone?). Entries stay here.'
        : e.offline ? 'No connection to the sync server.' : e.status ? 'The sync server has a problem. Leo tries again by itself.' : e.message;
    } finally {
      state.busy = false;
      emit();
      if (again) { again = false; setTimeout(tick, 0); }
    }
  }
  function start() {
    clearInterval(timer);
    timer = setInterval(() => { if (!document.hidden) tick(); }, POLL_MS);
    tick(true);
  }
  store.onChange(() => { if (store.syncState() && store.outbox().length && !state.busy) setTimeout(tick, 300); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(true); });
  globalThis.addEventListener('online', () => tick(true));

  // Everything here goes to a new room under a new key and is read back before this phone switches to it.
  async function moveTo(who) {
    const raw = crypto.getRandomValues(new Uint8Array(32)), s = await deriveKeys(raw, who);
    raw.fill(0);
    const rows = store.outboxRows(), upTo = rows.length ? Math.max(...rows.map(r => r.n)) : 0;
    const recs = outgoing([...store.all().map(e => e.id), ...Object.keys(store.tombs()), SETTINGS_ID], store.all(), store.tombs(), store.settings(), who);
    for (const q of store.quarantine()) if (q.rec && q.rec.id && !recs.some(r => r.id === q.rec.id)) recs.push(q.rec);
    const { sent, big } = await sendAll(s, recs);
    const back = await download(s), got = new Set(back.recs.map(r => r.rec.id));
    if (back.bad.length || sent.some(id => !got.has(id))) throw new Error('The copy on the server did not match. Nothing was changed.');
    return { s: { ...s, cursor: back.last, lastPull: Date.now() }, upTo, big };
  }
  async function offer(s) {
    const word = randomWord(), slot = await slotOf(word);
    const blob = await seal(await wordKey(word, slot), { k: s.k });
    await call('POST', '/pair', { s, body: { slot, blob }, headers: { 'x-room': s.room } });
    return { word, expires: Date.now() + 5 * 60 * 1000 };
  }
  const drop = s => call('DELETE', `/r/${s.room}`, { s });

  return {
    state, onUpdate: f => listeners.add(f), tick: () => tick(true), start,
    // First code, or a new key after a lost phone. The old room is removed last, when the new one is complete and in use.
    // Returns { word, expires, oldOff }: oldOff = false means the old key could not be switched off yet.
    async createCode(who) {
      const old = store.syncState();
      if (old) { await pull(old).catch(e => { if (e.offline) throw e; }); }
      const m = await moveTo(who);
      let w;
      try { w = await offer(m.s); } catch (e) { drop(m.s).catch(() => {}); throw e; }
      await store.connect(m.s, { sent: m.upTo, big: m.big });
      let oldOff = true;
      if (old) { try { await drop(old); } catch (e) { oldOff = e.status === 403; if (!oldOff) await store.setSettings({ oldRoom: { room: old.room, token: old.token } }); } }
      start();
      return { ...w, oldOff };
    },
    // An old key that could not be switched off when the new one was made.
    async retireOld() {
      const o = store.settings().oldRoom; if (!o) return true;
      try { await drop(o); } catch (e) { if (e.status !== 403) throw e; }
      await store.setSettings({ oldRoom: null }); return true;
    },
    // Add one more device to the same shared log: same key, nothing changes for devices already connected.
    // Throws { code: 'nokey' } on a device connected before 1.14 (it never kept the key).
    canInvite: () => { const s = store.syncState(); return !!(s && s.k); },
    async invite() {
      const s = store.syncState();
      if (!s || !s.k) { const e = new Error('This device cannot add others yet.'); e.code = 'nokey'; throw e; }
      await push(s); // the shared log holds this device's latest entries
      return offer(s);
    },
    // New device. The shared log is downloaded and opened first; then it is added to this phone in one step.
    // This phone's own entries stay and join the shared log (ids are unique, so nothing is doubled).
    async join(wordIn, who) {
      const word = String(wordIn || '').trim().toLowerCase();
      if (!WORDS.includes(word)) throw new Error('This is not one of the code words. Check the spelling.');
      const slot = await slotOf(word);
      let got;
      try { got = await call('GET', `/pair/${slot}`); } catch (e) {
        if (e.status === 404) throw new Error(e.data && e.data.triesLeft > 0 ? `Wrong or expired word. ${e.data.triesLeft} ${e.data.triesLeft === 1 ? 'try' : 'tries'} left.` : 'This code no longer works. Make a new word on the other phone.');
        throw new Error('No connection to the sync server. Try again.');
      }
      const raw = unb64((await open(await wordKey(word, slot), got.blob)).k);
      const s = await deriveKeys(raw, who);
      raw.fill(0);
      let all;
      try { all = await download(s); } catch { throw new Error('The connection broke while loading the shared log. Nothing on this phone was changed. Make a new word and try again.'); }
      await store.connect({ ...s, cursor: all.last, lastPull: Date.now() }, { recs: all.recs, bad: all.bad });
      start();
    },
    // Records set aside because this version could not read them: tried again at every start.
    replay: () => store.replay(async q => { const s = store.syncState(); if (!q.blob || !s || q.room !== s.room) return null; try { return await open(s.encKey, q.blob); } catch { return null; } }),
    async disconnect() { clearInterval(timer); await store.disconnect(); state.lastOk = null; state.error = null; emit(); },
  };
}
