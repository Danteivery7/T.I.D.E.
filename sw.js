const CACHE='tide-shell-v55';
const CORE=['/','/index.html','/styles.css','/themes.css','/insights.css','/mobile.css','/date-jump.css','/midnight-royal.css','/year-comparisons.css','/date-jump.js','/app.js','/voice-dictation.js','/engine.js','/engine-v2.js','/engine-v3.js','/engine-v4.js','/enhancements.js','/history-bootstrap.js','/migraine-fix.js','/tracker-upgrades.js','/shared-save.js','/year-rankings.js','/year-ranking-utils.js','gaming.js','gaming-data.js','game-release-rules.js','gaming-diary-sessions.js','gaming-live.js','gaming-view.js','gaming-ask.js','diary-insights.js','life-trackers.js','ask-intelligence.js','calendar-data.js','theme-engine.js','personal-calendar.js','favorite-days.js','health-activity.js','health-insights.js','sleep-coach.js','health-ui.js','finance-engine.js','finances-ui.js','storage.js','spotify.js','shortcut-resume-sync.js','icon.svg','manifest.webmanifest'].map(x=>x.startsWith('/')?x:`/${x}`);
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE.map(path=>new Request(path,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==location.origin)return;
  if(url.pathname.startsWith('/api/')){event.respondWith(fetch(event.request,{cache:'no-store'}));return;}
  event.respondWith(fetch(event.request,{cache:'no-store'}).then(response=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy));}
    return response;
  }).catch(async()=>await caches.match(event.request)||await caches.match('/index.html')));
});