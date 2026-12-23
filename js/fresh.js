// How up to date is what this phone shows? Never says more than the phone knows:
// "received" is the last answer from the shared log, not proof that the other phone has sent everything.
import { fmtTime, fmtDate, dayBounds } from './calc.js';
export const STALE_MS = 10 * 60000;

// s = sync state or null, eng = { lastOk, error }, waiting = number of changes not sent yet.
export function freshness(s, eng, waiting, now) {
  if (!s) return { state: 'local', ok: true, text: 'Saved on this phone only' };
  const last = Math.max(s.lastPull || 0, (eng && eng.lastOk) || 0) || null;
  const at = last ? (last >= dayBounds(now).start ? fmtTime(last) : `${fmtDate(last).slice(0, 5)} ${fmtTime(last)}`) : null;
  const w = waiting ? ` · ${waiting} waiting to send` : '';
  if (last && now - last < STALE_MS && !(eng && eng.error)) return { state: 'fresh', ok: true, last, text: `Shared log received ${at}${w}` };
  return { state: 'stale', ok: false, last, text: `Saved here · shared log may be out of date${at ? ` (last received ${at})` : ''}${w}` };
}
export const freshOf = (ctx, now) => (ctx.preview ? { state: 'local', ok: true, text: '' }
  : freshness(ctx.store.syncState(), ctx.sync && ctx.sync.state, ctx.store.outbox().filter(id => id !== '__settings').length, now));
