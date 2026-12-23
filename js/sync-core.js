// Pure sync rules (tested in tests/sync.test.js). No network, no crypto here.
// A record is one entry as it travels between phones: the entry itself plus `upd` (time of the change, ms)
// and `by` ('B' or 'A'); a deletion is { id, del: true, upd, by }. Leo's shared settings travel as one record.
import { cleanEntry } from './backup.js';
import { validZone } from './zone.js';

export const SETTINGS_ID = '__settings';
export const SHARED = ['intervalMin', 'birthDate', 'sex', 'zone']; // settings that travel to the other phone
// Same thing for the parent? (Who, when it was saved and where the phone was do not count.)
const META = new Set(['upd', 'by', 'ed', 'tz', 'off', 'rv', 'del']);
const canon = x => (Array.isArray(x) ? x.map(canon) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, canon(x[k])])) : x);
export const sameContent = (a, b) => { const f = e => JSON.stringify(canon(Object.fromEntries(Object.entries(e).filter(([k]) => !META.has(k))))); return f(a) === f(b); };
const SEXES = ['boy', 'girl'];
const isNum = x => typeof x === 'number' && Number.isFinite(x);

// Later change wins; exact ties are settled the same way on both phones.
export const newer = (a, b) => a.upd > b.upd || (a.upd === b.upd && String(a.by || '') > String(b.by || ''));

// Check a record that came from the other phone. Returns a clean record or null.
export function cleanRecord(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !isNum(r.upd)) return null;
  const by = r.by === 'A' || r.by === 'B' ? r.by : '';
  if (r.id === SETTINGS_ID) {
    const iv = isNum(r.intervalMin) && r.intervalMin > 0 ? r.intervalMin : null;
    const c = { id: SETTINGS_ID, upd: r.upd, by, intervalMin: iv, birthDate: isNum(r.birthDate) ? r.birthDate : null, sex: SEXES.includes(r.sex) ? r.sex : null };
    // A phone still on 1.17 does not know the time zone: its record must not clear it.
    if (validZone(r.zone)) c.zone = r.zone;
    return c;
  }
  if (r.del === true) return { id: r.id, del: true, upd: r.upd, by };
  const e = cleanEntry(r);
  return e ? { ...e, upd: r.upd, by } : null;
}

// What to change on this phone. local = { entries, tombs: {id: upd}, settings: {upd} }.
// Returns { put: [entries], del: [{id, upd, by}], settings: values|null, unread: [indexes this version cannot read],
//           lost: [records that were older than what is here] }.
export function merge(local, records) {
  const byId = new Map(local.entries.map(e => [e.id, e]));
  const out = { put: [], del: [], settings: null, unread: [], lost: [] };
  let sUpd = local.settings.upd || 0, sBy = local.settings.by || '';
  const seen = new Map();
  for (const [i, raw] of records.entries()) {
    const r = cleanRecord(raw);
    if (!r) { out.unread.push(i); continue; }
    if (r.id === SETTINGS_ID) {
      if (newer(r, { upd: sUpd, by: sBy })) { const { id, ...v } = r; out.settings = v; sUpd = r.upd; sBy = r.by; }
      continue;
    }
    const cur = seen.get(r.id) || byId.get(r.id);
    const tomb = local.tombs[r.id] || 0;
    const mine = cur && !cur.del ? { upd: Math.max(cur.upd || 0, tomb), by: cur.by } : { upd: Math.max(cur ? cur.upd : 0, tomb), by: cur ? cur.by : '' };
    if (!newer(r, mine)) { if (r.upd !== mine.upd) out.lost.push(r); continue; }
    seen.set(r.id, r);
  }
  for (const r of seen.values()) {
    if (r.del) { if (byId.has(r.id) || !local.tombs[r.id] || local.tombs[r.id] < r.upd) out.del.push({ id: r.id, upd: r.upd, by: r.by }); }
    else { const { del, ...e } = r; out.put.push(e); }
  }
  return out;
}

// Records to send for the ids waiting in the outbox.
export function outgoing(outbox, entries, tombs, settings, by) {
  const byId = new Map(entries.map(e => [e.id, e]));
  const recs = [];
  for (const id of outbox) {
    if (id === SETTINGS_ID) recs.push({ id, upd: settings.upd || 0, by: settings.by || by, intervalMin: settings.intervalMin ?? null, birthDate: settings.birthDate ?? null, sex: settings.sex ?? null, ...(settings.zone ? { zone: settings.zone } : {}) });
    else if (byId.has(id)) { const e = byId.get(id); recs.push({ ...e, upd: e.upd || 0, by: e.by || by }); }
    else if (tombs[id]) recs.push({ id, del: true, upd: tombs[id], by });
  }
  return recs;
}

export const NAME = { B: 'Bart', A: 'Ali' };

// Feeds the OTHER person logged in the last `mins` minutes, newest first (shown in the Feed sheet).
export function recentByOther(entries, who, now, mins = 15) {
  if (!who) return [];
  return entries.filter(e => e.type === 'feed' && e.by && e.by !== who && e.start <= now && now - e.start <= mins * 60000)
    .sort((a, b) => b.start - a.start);
}

// Entries (not settings) waiting to be sent.
export const waitingCount = outbox => outbox.filter(id => id !== SETTINGS_ID).length;
