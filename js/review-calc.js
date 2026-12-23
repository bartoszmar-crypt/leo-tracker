// What needs the parents' eyes. Leo never picks a winner on its own: every version stays until a parent decides.
import { sleepConflicts } from './calc.js';
import { vitConflict } from './care-calc.js';

// { kind: 'sleep'|'vit'|'alt', key, entries | alt } newest first.
export function issues(entries, alts, now) {
  const out = [];
  for (const g of sleepConflicts(entries, now)) if (g.some(e => !e.rv)) out.push({ kind: 'sleep', key: 's-' + g[0].id, at: g[g.length - 1].start, entries: g });
  const vit = new Map();
  for (const e of entries) if (e.type === 'vit') { const k = e.item + '|' + e.day; vit.set(k, [...(vit.get(k) || []), e]); }
  for (const [k, logs] of vit) if (vitConflict(logs)) out.push({ kind: 'vit', key: 'v-' + k, at: Math.max(...logs.map(l => l.start)), entries: logs.sort((a, b) => a.start - b.start) });
  const byId = new Map(entries.map(e => [e.id, e]));
  for (const a of alts) out.push({ kind: 'alt', key: 'a-' + a.id, at: a.alt.start || a.at, alt: a, current: byId.get(a.rid) || null });
  return out.sort((a, b) => b.at - a.at);
}
// Ids of entries that take part in something to check (small mark in History).
export const flagged = list => new Set(list.flatMap(i => (i.kind === 'alt' ? [i.alt.rid] : i.entries.map(e => e.id))));
