// Sync with the other phone through the sync server. Everything is locked (encrypted) here before it leaves.
// Key: 32 random bytes made on the phone that creates the code. From it (HKDF-SHA256) come:
//   room id + write token (the server needs these to store/return blobs), an AES-GCM key and an HMAC key
//   (record ids are hashed, so the server cannot link records to entry ids). The AES/HMAC keys are stored
//   non-extractable: this page can use them but cannot read them out.
// Pairing: the 32 bytes are locked with one word (PBKDF2) and left on the server for 5 minutes, once, 5 tries.
// 1.14: any number of devices share one key. The 32 bytes are kept on this device (sync state `k`) so a
// connected device can add another one (browser, Home Screen app, a second phone) without a new key.
// Devices connected before 1.14 have no `k`: adding a device from them makes a new key once.
import { merge, outgoing } from './sync-core.js';
import { SETTINGS_ID } from './store.js';
import { SYNC_URL } from './config.js';
import { WORDS } from './words.js';

// Created on first use, so this file can be loaded by the Mac test runner (no Web Crypto there).
const te = { encode: x => new TextEncoder().encode(x) }, td = { decode: x => new TextDecoder().decode(x) };
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const S = new Proxy({}, { get: (_, k) => crypto.subtle[k].bind(crypto.subtle) });
const POLL_MS = 5000, BATCH = 200;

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
  const r = await fetch(SYNC_URL + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'omit' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Server error ' + r.status); e.status = r.status; e.data = data; throw e; }
  return data;
}

// ---- engine ----
export function createSync(store) {
  const state = { busy: false, lastOk: null, error: null, pendingSince: null };
  let timer = null, again = false;
  const listeners = new Set();
  const emit = () => listeners.forEach(f => f());

  async function push(s) {
    const recs = outgoing(store.outbox(), store.all(), store.tombs(), store.settings(), s.who);
    for (let i = 0; i < recs.length; i += BATCH) {
      const part = recs.slice(i, i + BATCH);
      const ops = await Promise.all(part.map(async r => ({ rid: await rid(s.ridKey, r.id), blob: await seal(s.encKey, r) })));
      await call('POST', `/r/${s.room}/ops`, { s, body: { ops } });
      await store.markSent(part);
    }
  }
  async function pull(s) {
    for (;;) {
      const cur = store.syncState();
      const page = await call('GET', `/r/${s.room}/ops?after=${cur.cursor || 0}`, { s });
      const recs = [];
      for (const o of page.ops) { try { recs.push(await open(s.encKey, o.blob)); } catch { recs.push(null); } }
      const m = merge({ entries: store.all(), tombs: store.tombs(), settings: store.settings() }, recs);
      await store.applyRemote(m);
      await store.setCursor(page.last);
      if (!page.more) break;
    }
  }

  async function tick() {
    const s = store.syncState();
    if (!s || !SYNC_URL) return;
    if (state.busy) { again = true; return; }
    state.busy = true;
    try {
      await push(s);
      await pull(s);
      state.lastOk = Date.now(); state.error = null;
    } catch (e) {
      state.error = e.status === 403 ? 'This phone is no longer connected (new code made on the other phone?).' : 'No connection to the sync server.';
    } finally {
      state.busy = false;
      state.pendingSince = store.outbox().length ? (state.pendingSince || Date.now()) : null;
      emit();
      if (again) { again = false; setTimeout(tick, 0); }
    }
  }
  function start() {
    clearInterval(timer);
    timer = setInterval(() => { if (!document.hidden) tick(); }, POLL_MS);
    tick();
  }
  store.onChange(() => { if (store.syncState()) setTimeout(tick, 300); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  return {
    state, onUpdate: f => listeners.add(f), tick, start,
    // This phone's data becomes the shared start. Returns { word, expires }.
    async createCode(who) {
      const old = store.syncState();
      if (old) await call('DELETE', `/r/${old.room}`, { s: old }).catch(() => {}); // old key stops working
      const raw = crypto.getRandomValues(new Uint8Array(32));
      const s = await deriveKeys(raw, who);
      await store.setSync(s, { sendAll: true });
      await push(s); // creates the room
      const word = randomWord(), slot = await slotOf(word);
      const blob = await seal(await wordKey(word, slot), { k: b64(raw) });
      raw.fill(0);
      await call('POST', '/pair', { s, body: { slot, blob }, headers: { 'x-room': s.room } });
      start();
      return { word, expires: Date.now() + 5 * 60 * 1000 };
    },
    // Add one more device to the same shared log: same key, nothing changes for devices already connected.
    // Throws { code: 'nokey' } on a device connected before 1.14 (it never kept the key).
    canInvite: () => { const s = store.syncState(); return !!(s && s.k); },
    async invite() {
      const s = store.syncState();
      if (!s || !s.k) { const e = new Error('This device cannot add others yet.'); e.code = 'nokey'; throw e; }
      await push(s); // make sure the room exists and holds this device's latest entries
      const word = randomWord(), slot = await slotOf(word);
      const blob = await seal(await wordKey(word, slot), { k: s.k });
      await call('POST', '/pair', { s, body: { slot, blob }, headers: { 'x-room': s.room } });
      return { word, expires: Date.now() + 5 * 60 * 1000 };
    },
    // New device. keep = false: its data is replaced by the shared data.
    // keep = true: its entries are added to the shared log (entry ids are unique, so nothing is doubled).
    async join(wordIn, who, keep = false) {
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
      await store.setSync(s, keep ? { sendAll: true } : { wipe: true });
      await pull(s);
      start();
    },
    async disconnect() { clearInterval(timer); await store.setSync(null); state.lastOk = null; state.error = null; emit(); },
  };
}
