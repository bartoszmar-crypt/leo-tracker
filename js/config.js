// The ONLY outside addresses the app may talk to.
// 1. Bart's own sync server (Cloudflare Worker). It receives only data locked on the phone (see sync.js). Empty = sync is off.
// When this changes, the connect-src line in index.html must list the same address (checked by tests/privacy.test.js).
export const SYNC_URL = 'https://leo-sync.bartoszmar.workers.dev';
// 2. AI help for doctor documents (OpenAI). Used only by ai.js, only when the parent has turned AI help on, added
// their own key on this phone, and tapped "Send and summarise". Empty = AI help is not available.
export const AI_URL = 'https://api.openai.com/v1';
export const AI_MODEL = 'gpt-6.2-sol';
