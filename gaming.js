import {gaming,pullGaming} from './gaming-data.js';
import {autoRefreshGaming} from './gaming-live.js';
import {decorateGamingReviews,wireGamingView} from './gaming-view.js';
// Register period navigation before account refresh so a quick switch from
// Today/Calendar retains the exact selected T.I.D.E. month.
wireGamingView();
await pullGaming();
decorateGamingReviews();
autoRefreshGaming();
// Keep the dashboard current while open and retry failed source reads.
setInterval(()=>{if(document.visibilityState==='visible')autoRefreshGaming();},60_000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')autoRefreshGaming();});
window.addEventListener('online',()=>autoRefreshGaming());
window.__tideGaming={get state(){return gaming();}};
