// Offline: keeps the app's own files in a cache and serves them without the network.
// VERSION and SUMS are written by tools/stamp.sh. A file that does not match its checksum (half-published site, bad
// connection) stops the installation, and the version already on the phone keeps working. Never mixes two versions.
// Data never goes through here: entries live in IndexedDB on the phone.
const VERSION = 'leo-1.19-5';
const FILES = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'js/theme.js', 'js/icons.js', 'js/app.js', 'js/calc.js', 'js/zone.js', 'js/store.js', 'js/views.js', 'js/sheets.js', 'js/backup.js', 'js/backupui.js',
  'js/growth.js', 'js/growth-calc.js', 'js/who-lms.js', 'js/spitup.js', 'js/spitup-calc.js', 'js/stats.js', 'js/stats-calc.js', 'js/when.js', 'js/medical.js', 'js/medical-calc.js', 'js/docs.js', 'js/ai.js', 'js/ai-calc.js', 'js/rec.js', 'js/rec-calc.js', 'js/care.js', 'js/care-calc.js',
  'js/caregivers.js', 'js/activity.js', 'js/activity-calc.js', 'js/insights.js', 'js/insights-calc.js',
  'js/sync.js', 'js/sync-core.js', 'js/syncui.js', 'js/config.js', 'js/words.js',
  'js/version.js', 'js/list-calc.js', 'js/textsize.js', 'js/today.js', 'js/history.js', 'js/hub.js', 'js/fresh.js', 'js/review.js', 'js/review-calc.js', 'js/recover.js', 'js/restore-calc.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

const SUMS = { 'icons/icon-180.png': '27f0bf061d93d87b75f97757be4f85533465a0959c61d4937cca0b4c4687cbd8', 'icons/icon-192.png': 'a33c1696b9d23d5d85f470404b080ce62ed819312cdd25addc9e16df55fa01a0', 'icons/icon-512.png': 'ea4ad42b6c1025d9261bf54d9b3925a42838869564cd836bd1593bf058198ab4', 'index.html': 'a6ae7b664a46f252948253ae9c216ff9527c6c204d7b6d3eaa0b3bdb47c1d857', 'js/activity-calc.js': '8470a38665ddc00d7a26e4541f9421daebee4f996b5989db5fc303597d98fa53', 'js/activity.js': '20317c86eef15e34b894bb075f9f4d07d5716ff29760061e59cbb3d9db91afbf', 'js/ai-calc.js': '00c3c0fd28342eddfb6bcdb921e582ac2d6cc77e17dfd7e5fde0a7302ccb493b', 'js/ai.js': 'a61c1646ac4ceda6cc682144d4f7ad26f368cc3b05897c1209e575a9c2eded18', 'js/app.js': 'a0d2bc934aeb7e616cb5468909022becdda15abaf33fa6bb036c377f06794287', 'js/backup.js': 'd5e75428fdc2d9b43853a9eb600dcabeaafe5b0c58734afc9d7d856ce783be67', 'js/backupui.js': '28bdb940b4a496b78fb3937bfacd09db32eb39b80e3f344226629cc2de1a55ee', 'js/calc.js': '5b0bece2012c7d4de74b71848b56c56a8b74d08af4e4d2e40e618fdd220ccd9e', 'js/care-calc.js': 'a7bf724dd44d92183221ff49f6b32ef28787389330e2b64eeeda1da5f18fe488', 'js/care.js': 'd6f7b06cf73e5a7812b9cae6eadca21955efea3a3012a91cb081b360cb3574c0', 'js/caregivers.js': 'a1c7eecda8f58ddd883cdb05784178408a1d8f07ba73ebf2bd96d228c96d7fea', 'js/config.js': 'c6de60986cd8e0e6200e5fcd1077e9ab24c899f18689840204b661e1f0a3e53f', 'js/docs.js': 'c0c40f88f44b2ad30778e6dc104d26a2ba45e9382c2ed12dd81c1ca5c9091bc9', 'js/fresh.js': '2270c15ade92335304a2d82b681cf06c5808c4a1273f9aa8b24d53151f7637ff', 'js/growth-calc.js': '6dfb29996d07d21d843383caf15813fad0dcf8a7a18b93e43e1a759a680b4b37', 'js/growth.js': 'c508a4fbad3ae59465b6a4aa32d6a01d06c78945255d23434ea8b61e665f47a7', 'js/history.js': '77787a2b186a10ac86d2ca7e239ee6ad57a0fc8fd247d9e4254daf8f62986634', 'js/hub.js': '01225a9485de7d88697f0e4258cd0854559d99b7c38168ce77632bc33fdaf364', 'js/icons.js': '04af7e6f9e9ab406f07f0e5b5400efb946f3ab0ef5e338d0aeb6636b1fd50d80', 'js/insights-calc.js': '3c5c723d9f3d85524948be25de860a21bb0d53cb7195f4a3a1099481cbb36515', 'js/insights.js': '8b6505247b2474804312654831d95318f937f5622c142d6394fcb972cefa54ce', 'js/list-calc.js': 'e8e1a13d44e1d2dba8ec8b465fd913bfcc157d641225b0a96b1d4a5ef1d09fae', 'js/medical-calc.js': '147611558d9c35cca02be546f0aed3dfb8c1a90993a6c82e4b9a810b4ce8dee8', 'js/medical.js': '3798aab5f3809a90b5db15ee9afb9b3655912da3fe440d11d22ecdf829446861', 'js/rec-calc.js': 'af7c16ebe9789e5b0e45c2d9d25e316230645c0c0ae1b0cd17fffc0583b753b8', 'js/rec.js': '1104da7f164fb34895ab7d71ca8b4c83298aa066a8b859410e33178e9faab766', 'js/recover.js': '44d7c0068c080477abd3c587eb22b2da229e6ead3243a7ff87dbfd3a7139a406', 'js/restore-calc.js': 'edac4a00a4846b2eda7f52c444fa613a182365de3fc02b2b4a0edda37d88bec3', 'js/review-calc.js': '93d3ef4371b031971196445bec02658166d49688df5d1ddec6e9c3219e3ba70f', 'js/review.js': '2f7390ed1751825539e936699b1cdbbfcf83736d336544c5732f5feed9e590d5', 'js/sheets.js': 'd101ec6a3ae13a1fe2778f48bcf3187fd57627c2050033f322a642c1bff40f25', 'js/spitup-calc.js': '5db706a3f79f03d9477609201dbd4e30bd47743e04f3147f90bd7bb8679e40a6', 'js/spitup.js': 'e92eb00391da93a5cabdb223227649ad4a64bfe28ebbbbeb41f3493ff5e05159', 'js/stats-calc.js': 'a241071830438c887359cbc69ec2167d600a13b359fc9a2d10029aad617d11be', 'js/stats.js': 'e3df3c3f5a4f9845b2fb6774558f7eb333b8d17d806aaf5a046a90fdc15a8629', 'js/store.js': '48af630657d149e83ad129882c6b1dcafc500f87d8877499f8137c53c5a9d70f', 'js/sync-core.js': '3553f01027fc90377c8da899458ec9781c981561711cf498df06dd43a107a303', 'js/sync.js': '49a6b187defbbd13493a1fc12cfc61f6b0869f36474fd013771d5f7d96979046', 'js/syncui.js': '268e2be1f8752a76f0e5d87da9bbd35baf43e2a8eb8910e99bafcca3f9bc8ff5', 'js/textsize.js': '591fa8b5514daed79e83d884912c3adf15faf7b8d42a1f50974105640cdc2c4b', 'js/theme.js': '0a7e4107a4e06f03b8d49979e3513fe2a1fb203c8daf8bdb39b9fe9f001fb3dd', 'js/today.js': 'c587da0d5831358dac258c80fb2c8e450f2b14d28afdb5ec1cce34e883787d7b', 'js/version.js': '67c7780982faab5b8efe3a295f7f868ff507a31060a486ee05037780d44fe5cf', 'js/views.js': '26cc4e93bdb7b265cd2580a2a92b32f39df332bfb216f399a06929c94f61eaa9', 'js/when.js': 'dbe0410145cd35888d6e633b646a75159839478826f2cac873e3ff8ca54508c1', 'js/who-lms.js': '2cec4611260bca5498cba969cac5d16ecce4d358a58ce78cc25d984540df6e95', 'js/words.js': '1c9fadb54bf15b1aff7298d7658410e9fdeb72586d2497cf9da96ab4ab5e5a66', 'js/zone.js': 'd3633629d3a325515adf0993aa29959ee945217335025ae4f3845cf5d89b4eab', 'manifest.webmanifest': '7bf2f17b18e6f11b7278e72aeb64588a24ec35b928977ca6a89e6e88116595d4', 'style.css': 'd42e48dfed77d89cfeb6f4e148eb9a5a118c865bd057304c3991c51b57607a4f', };
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

async function fill() {
  const c = await caches.open(VERSION);
  for (const f of FILES) {
    const r = await fetch(f, { cache: 'reload' });
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    const body = await r.clone().arrayBuffer(), want = SUMS[f === './' ? 'index.html' : f];
    if (hex(await crypto.subtle.digest('SHA-256', body)) !== want) throw new Error(`${f} does not match this version`);
    await c.put(f, r);
  }
}
// Downloaded and checked, then it waits: the open app keeps its own files until the parent restarts it.
self.addEventListener('install', e => {
  e.waitUntil(fill().catch(async err => { await caches.delete(VERSION); throw err; }));
});
self.addEventListener('message', e => { if (e.data === 'start') self.skipWaiting(); });

// Only Leo's own older caches are removed.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('leo-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Only the app's own files. Anything else is not touched.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
