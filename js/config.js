// The ONLY outside address the app may talk to: Bart's own sync server (Cloudflare Worker).
// It receives only data locked on the phone (see sync.js). Empty = sync is off and the app makes no outside calls.
// When this changes, the connect-src line in index.html must list the same address (checked by tests/privacy.test.js).
export const SYNC_URL = 'https://leo-sync.bartoszmar.workers.dev';
