// ================================================================
// ★【0.03.14】アプリ化（PWA）と通知
//  ・サービスワーカーを登録して、ホーム画面に追加（インストール）できるようにする
//  ・通知：学習の催促（決めた時刻までにその日まだ解いていなければ）、アップデートのお知らせ
//    1) プッシュ通知（Firebase Cloud Messaging）… アプリを閉じていても届く。送るのは GitHub Actions（tools/push-notify.js）
//    2) バックグラウンドでの確認（Periodic Background Sync）… 対応している Android の Chrome などで、ブラウザが決めた間隔で確認
//    3) アプリを開いている（裏に回っている）間 … 時刻になったら知らせる
// ================================================================
const NOTIFY_PREFS_KEY = 'susuru_anki_notify_prefs';
const PUSH_COL = 'susuru_anki_push';
const PUSH_META_DOC = 'susuru_anki_meta/push';
const FCM_VAPID_KEY = ''; // 空なら Firebase の既定の鍵を使う（Firebase コンソールで作った鍵を使う場合はここに入れる）
const APK_URL = 'apk/susuruanki.apk';

let _swReg = null;
let _deferredInstall = null;
let _pushState = { token: null, serverAlive: null, error: '' };
let _periodicOk = null;

function getNotifyPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(NOTIFY_PREFS_KEY) || '{}') || {}; } catch (e) {}
  return { reminder: !!p.reminder, time: /^\d{1,2}:\d{2}$/.test(p.time || '') ? p.time : '20:00', updates: p.updates !== false, friends: p.friends !== false, taunt: p.taunt !== false, chat: p.chat !== false, every: [1, 2, 3, 4, 6, 12, 24].includes(Number(p.every)) ? Number(p.every) : 1 };
}
function saveNotifyPrefs(p) {
  try { localStorage.setItem(NOTIFY_PREFS_KEY, JSON.stringify(p)); } catch (e) {}
  if (typeof notifyKvSet === 'function') notifyKvSet('prefs', p);
  syncPushDoc();
}

function isStandaloneApp() {
  return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true || document.referrer.startsWith('android-app://');
}
function isIOSDevice() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isAndroidDevice() { return /Android/i.test(navigator.userAgent); }

// 苦手・しっかりのカードの枚数（通知の文に使う）
function weakCardCount() {
  try { return db.filter(q => !isGraduated(q) && q.level <= 0 && ((q.correct || 0) + (q.incorrect || 0)) > 0).length; } catch (e) { return 0; }
}

// ---------------- サービスワーカー ----------------
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      _swReg = reg;
      afterServiceWorkerReady();
    }).catch(e => console.warn('サービスワーカーを登録できませんでした:', e));
  });
}
// ★【0.04.10】アプリを開いたら、もう古い通知（今の版までのアップデート・催促・課題・煽り）を消す（溜まらないように）
// ★【0.04.27】Android アプリ（WebView）にはブラウザの通知が無いので、アプリの通知（Firebase のプッシュ）を使う
function nativePushApp() { return typeof isAndroidApp === 'function' && isAndroidApp(); }
function nativePushOk() { try { return nativePushApp() && !!window.SusuruApp.pushSupported && window.SusuruApp.pushSupported(); } catch (e) { return false; } }
// 通知の許可：'granted' / 'denied' / 'default' / 'unsupported'
function notifPerm() {
  if (nativePushApp()) { if (!nativePushOk()) return 'unsupported'; try { return window.SusuruApp.notifPermission(); } catch (e) { return 'default'; } }
  return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
}
function nativeAsk(fn, cbName, ms) {
  return new Promise(res => { const t = setTimeout(() => { window[cbName] = null; res(null); }, ms); window[cbName] = (...a) => { clearTimeout(t); window[cbName] = null; res(a); }; try { fn(); } catch (e) { clearTimeout(t); res(null); } });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && nativePushApp()) { renderNotifySettings(); if (notifPerm() === 'granted' && currentUser && !_pushState.token) ensurePush(); } });

function clearOldNotifications() {
  try { const sw = navigator.serviceWorker && navigator.serviceWorker.controller; if (sw) sw.postMessage({ type: 'clearOld', version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : '' }); } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') clearOldNotifications(); });
async function afterServiceWorkerReady() {
  clearOldNotifications();
  if (typeof notifyKvSet !== 'function') return;
  // 今開いているバージョンは「知らせ済み」にする（バックグラウンドで同じバージョンを知らせないように）
  if (typeof APP_VERSION !== 'undefined') { notifyKvSet('lastSeenVersion', APP_VERSION); notifyKvSet('notifiedVersion', APP_VERSION); }
  notifyKvSet('prefs', getNotifyPrefs());
  notifyKvSet('weakCount', weakCardCount());
  try { const ls = localStorage.getItem('susuru_anki_last_study'); if (ls) notifyKvSet('lastStudyDate', ls); } catch (e) {}
  if (notifPerm() === 'granted') {
    await ensurePeriodicSync();
    if (currentUser) ensurePush();
  }
  renderNotifySettings();
}

// ---------------- インストール ----------------
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); _deferredInstall = e; renderNotifySettings(); });
window.addEventListener('appinstalled', () => { _deferredInstall = null; renderNotifySettings(); });
async function installApp() {
  if (_deferredInstall) {
    _deferredInstall.prompt();
    try { await _deferredInstall.userChoice; } catch (e) {}
    _deferredInstall = null;
    renderNotifySettings();
    return;
  }
  if (isIOSDevice()) alert('iPhone・iPad では：\nSafari の下にある共有ボタン（□に↑）→「ホーム画面に追加」を押してください。\n（通知を受け取るには、ホーム画面に追加したアプリから開いて通知をオンにします）');
  else alert('ブラウザのメニュー（︙）から「アプリをインストール」または「ホーム画面に追加」を選んでください。');
}

// ---------------- 通知の許可 ----------------
async function enableNotifications() {
  if (nativePushApp()) {
    if (!nativePushOk()) return alert(window.SusuruApp.pushSupported ? '通知の準備がまだできていません（次のアプリの更新で使えるようになります）。' : 'このアプリは古いので、通知を使えません。設定の「アプリを更新」から、アプリを新しくしてください。');
    if (notifPerm() !== 'granted') {
      const r = await nativeAsk(() => window.SusuruApp.requestNotifPermission(), '__susuruNotifPerm', 120000);
      if (!r || r[0] !== 'granted') { renderNotifySettings(); return alert('通知が許可されていません。開いた「通知」の設定で、すするanki の通知をオンにしてから、もう一度押してください。'); }
    }
    let firstTime = false; try { firstTime = !localStorage.getItem(NOTIFY_PREFS_KEY); } catch (e) {}
    const p = getNotifyPrefs();
    if (firstTime || (!p.reminder && !p.updates)) { p.reminder = true; p.updates = true; }
    saveNotifyPrefs(p);
    await ensurePush();
    renderNotifySettings();
    sendTestNotification(true);
    return;
  }
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
    if (isIOSDevice() && !isStandaloneApp()) return alert('iPhone・iPad で通知を受け取るには、先に Safari の共有ボタン →「ホーム画面に追加」でアプリにして、ホーム画面のアイコンから開いてください（iOS 16.4 以降）。');
    return alert('このブラウザは通知に対応していません。');
  }
  let perm = Notification.permission;
  if (perm !== 'granted') perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    renderNotifySettings();
    return alert('通知が許可されませんでした。ブラウザ（または端末）の設定で、このサイトの通知を許可してください。');
  }
  let firstTime = false; try { firstTime = !localStorage.getItem(NOTIFY_PREFS_KEY); } catch (e) {}
  const p = getNotifyPrefs();
  if (firstTime || (!p.reminder && !p.updates)) { p.reminder = true; p.updates = true; }
  saveNotifyPrefs(p);
  await ensurePeriodicSync();
  await ensurePush();
  renderNotifySettings();
  sendTestNotification(true);
}

async function ensurePeriodicSync() {
  _periodicOk = false;
  if (nativePushApp()) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!('periodicSync' in reg)) return false;
    try { const st = await navigator.permissions.query({ name: 'periodic-background-sync' }); if (st.state !== 'granted') return false; } catch (e) {}
    await reg.periodicSync.register('susuru-check', { minInterval: 60 * 60 * 1000 });
    _periodicOk = true;
    return true;
  } catch (e) { return false; }
}

// プッシュ通知の宛先（トークン）を登録する
async function ensurePush() {
  _pushState.error = '';
  try {
    if (nativePushApp()) {
      // Android アプリ：アプリが Firebase のプッシュの宛先（トークン）を作る
      if (!currentUser || notifPerm() !== 'granted') return false;
      const r = await nativeAsk(() => window.SusuruApp.pushGetToken(), '__susuruPushToken', 30000);
      if (!r || !r[0]) { _pushState.error = 'プッシュ通知を登録できませんでした（' + ((r && r[1]) || '時間切れ') + '）'; return false; }
      _pushState.token = r[0];
      try { localStorage.setItem('susuru_anki_push_token', r[0]); localStorage.setItem('susuru_anki_push_uid', currentUser.uid); } catch (e) {}
      await syncPushDoc(true);
      await checkPushServer();
      return true;
    }
    if (!currentUser || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    if (!firebase.messaging || !(await firebase.messaging.isSupported())) { _pushState.error = 'この端末・ブラウザはプッシュ通知に対応していません'; return false; }
    const reg = await navigator.serviceWorker.ready;
    const opts = { serviceWorkerRegistration: reg };
    if (FCM_VAPID_KEY) opts.vapidKey = FCM_VAPID_KEY;
    const token = await firebase.messaging().getToken(opts);
    if (!token) return false;
    _pushState.token = token;
    try { localStorage.setItem('susuru_anki_push_token', token); localStorage.setItem('susuru_anki_push_uid', currentUser.uid); } catch (e) {}
    await syncPushDoc(true);
    await checkPushServer();
    return true;
  } catch (e) {
    console.warn('プッシュ通知の登録に失敗:', e);
    _pushState.error = 'プッシュ通知を登録できませんでした（' + (e.code || e.message || '') + '）';
    return false;
  } finally { renderNotifySettings(); }
}

// 送信側（GitHub Actions）が動いているか：最後に動いた時刻が新しければ、催促・お知らせはプッシュに任せる
async function checkPushServer() {
  try {
    const snap = await firestore.doc(PUSH_META_DOC).get();
    const last = snap.exists ? (snap.data().lastRunAt || 0) : 0;
    _pushState.serverAlive = !!last && Date.now() - last < 3 * 60 * 60 * 1000;
  } catch (e) { _pushState.serverAlive = false; }
  if (typeof notifyKvSet === 'function') notifyKvSet('pushActive', !!(_pushState.token && _pushState.serverAlive));
  renderNotifySettings();
}

// 設定・最後に学習した日などをクラウドの通知用ドキュメントに書く（送信側が読む）
let _pushDocTimer = null;
function syncPushDoc(immediate) {
  clearTimeout(_pushDocTimer);
  const run = async () => {
    const token = _pushState.token || (() => { try { return localStorage.getItem('susuru_anki_push_token'); } catch (e) { return null; } })();
    if (!currentUser || !token) return;
    const p = getNotifyPrefs();
    let lastStudy = null; try { lastStudy = localStorage.getItem('susuru_anki_last_study'); } catch (e) {}
    const body = {
      uid: currentUser.uid, reminder: p.reminder, time: p.time, updates: p.updates, friends: p.friends, taunt: p.taunt, chat: p.chat, every: p.every,
      tzOffset: new Date().getTimezoneOffset(), weakCount: weakCardCount(), updatedAt: Date.now(),
      tokens: { [token]: Object.assign({ at: Date.now(), ua: nativePushApp() ? 'android-native' : (isAndroidDevice() ? 'android' : isIOSDevice() ? 'ios' : 'other') + (isStandaloneApp() ? '-app' : '') }, nativePushApp() && window.SusuruApp.studiedPushOk ? { sp1: 1 } : {}) } // ★【0.04.79】sp1：「今日解いた」の見えない知らせを受け取れるアプリ
    };
    if (lastStudy) body.lastStudyDate = lastStudy;
    try { await firestore.collection(PUSH_COL).doc(currentUser.uid).set(body, { merge: true }); }
    catch (e) { console.warn('通知設定の保存に失敗:', e); _pushState.error = '通知の設定をクラウドに保存できませんでした（Firestore のルールを確認してください）'; renderNotifySettings(); }
  };
  if (immediate) return run();
  _pushDocTimer = setTimeout(run, 1500);
}

// ログアウトの前に、この端末への通知を止める
async function removePushTokenBeforeLogout() {
  try {
    const token = localStorage.getItem('susuru_anki_push_token');
    if (currentUser && token) await firestore.collection(PUSH_COL).doc(currentUser.uid).update(new firebase.firestore.FieldPath('tokens', token), firebase.firestore.FieldValue.delete());
  } catch (e) {}
  try { localStorage.removeItem('susuru_anki_push_token'); } catch (e) {}
  if (nativePushOk()) { try { window.SusuruApp.pushDeleteToken(); } catch (e) {} }
  _pushState.token = null;
  if (typeof notifyKvSet === 'function') notifyKvSet('pushActive', false);
}

// ログインしたら（auth.js から呼ぶ）
function onNotifyAuthReady() {
  if (notifPerm() === 'granted' && (nativePushApp() || 'serviceWorker' in navigator)) ensurePush();
  else renderNotifySettings();
}

// 解いたら呼ぶ（quiz.js の recordDailyLog から）：今日は学習済み
let _lastMarkedStudy = null;
// ★【0.04.79】今日はじめて解いたら、どの端末からでも（通知を使っていない端末からも）「今日解いた」を置く（susuru_anki_push/{uid} の lastStudyDate・sp）。
//  送信側（tools/push-notify.js の sendStudiedPings）が、Android のアプリに見えない知らせを送り、そちらのアラームを止める
let _studiedPinged = '';
function alarmStudiedPing() {
  if (typeof currentUser === 'undefined' || !currentUser) return;
  const today = localDateStr(); if (_studiedPinged === today) return; _studiedPinged = today;
  try { localStorage.setItem('susuru_anki_last_study', today); } catch (e) {}
  firestore.collection(PUSH_COL).doc(currentUser.uid).set({ uid: currentUser.uid, lastStudyDate: today, sp: true, spAt: Date.now(), tzOffset: new Date().getTimezoneOffset() }, { merge: true }).catch(() => { _studiedPinged = ''; });
}
function notifyMarkStudied() {
  const today = localDateStr();
  if (_lastMarkedStudy === today) return;
  _lastMarkedStudy = today;
  try { localStorage.setItem('susuru_anki_last_study', today); } catch (e) {}
  if (typeof notifyKvSet === 'function') { notifyKvSet('lastStudyDate', today); notifyKvSet('weakCount', weakCardCount()); }
  syncPushDoc();
}

// 通知を出す（サービスワーカー経由。無ければ Notification で）
async function showLocalNotification(title, body, tag, kind, url) {
  if (nativePushApp()) { try { if (nativePushOk()) window.SusuruApp.showNotification(title, body || '', tag || 'susuru', kind || '', url || './'); } catch (e) {} return; }
  try {
    const reg = _swReg || (navigator.serviceWorker && await navigator.serviceWorker.ready);
    if (reg && reg.showNotification) return reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', tag: tag || 'susuru', lang: 'ja', data: { url: './' } });
  } catch (e) {}
  try { new Notification(title, { body, icon: 'icons/icon-192.png', tag }); } catch (e) {}
}
function sendTestNotification(silentIfDenied) {
  if (notifPerm() !== 'granted') { if (!silentIfDenied) alert('先に「🔔 通知をオンにする」を押してください。'); return; }
  showLocalNotification('🔔 すするanki', '通知はこのように届きます。', 'test');
}

// アプリを開いている（裏に回っている）間：時刻になったら催促する
setInterval(async () => {
  const p = getNotifyPrefs();
  if (!p.reminder || notifPerm() !== 'granted') return;
  if (document.visibilityState === 'visible') return;
  if (_pushState.token && _pushState.serverAlive) return;
  const today = localDateStr();
  const [h, m] = p.time.split(':').map(Number);
  const now = new Date();
  if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
  let last = null; try { last = localStorage.getItem('susuru_anki_last_study'); } catch (e) {}
  const reminded = typeof notifyKvGet === 'function' ? await notifyKvGet('lastRemindDate') : null;
  if (last === today || reminded === today) return;
  if (typeof notifyKvSet === 'function') notifyKvSet('lastRemindDate', today);
  const weak = weakCardCount();
  showLocalNotification('📚 今日の学習がまだです', weak ? `苦手なカードが ${weak} 枚あります。1問だけでも解いてみませんか？` : '1問だけでも解いてみませんか？', 'reminder');
}, 60 * 1000);

// ---------------- 設定画面 ----------------
function onNotifyPrefChange() {
  const p = getNotifyPrefs();
  const r = document.getElementById('chkNotifyReminder'), t = document.getElementById('txtNotifyTime'), u = document.getElementById('chkNotifyUpdates');
  if (r) p.reminder = r.checked;
  if (t && /^\d{1,2}:\d{2}$/.test(t.value)) p.time = t.value;
  if (u) p.updates = u.checked;
  const f = document.getElementById('chkNotifyFriends'); if (f) p.friends = f.checked;
  const tn = document.getElementById('chkNotifyTaunt'); if (tn) p.taunt = tn.checked;
  const ch = document.getElementById('chkNotifyChat'); if (ch) p.chat = ch.checked;
  const ev = document.getElementById('selNotifyEvery'); if (ev) p.every = Number(ev.value) || 1;
  saveNotifyPrefs(p);
  if ((p.reminder || p.updates || p.friends || p.chat) && notifPerm() === 'default') enableNotifications();
  renderNotifySettings();
}

// ★【0.04.80】SideStore のソース（sidestore.json）を足すボタン。足しておくと、新しい .ipa が出たときに SideStore に「更新」が出る
function sideStoreSourceURL() { return 'https://susuruchachi.github.io/-anki0.02.03.000-0-c/sidestore.json'; }
function sideStoreSourceHTML() {
  const u = sideStoreSourceURL();
  return `<div class="hint-small" style="margin-top:6px;">📦 SideStore のソース：足しておくと、新しいアプリが出たときに SideStore の「My Apps」に「更新」が出て、ボタン1つで入れ替えられます（足すのははじめの1回だけ）</div>`
    + `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;"><a class="btn btn-secondary" href="sidestore://source?url=${encodeURIComponent(u)}">📦 SideStore にソースを足す</a>`
    + `<button class="btn btn-secondary" onclick="copySideStoreSource()">📋 ソースの URL をコピー</button></div>`
    + `<div class="hint-small" style="margin-top:4px;">ボタンで開かないときは、URL をコピーして SideStore の「Sources」→「＋」に貼ってください：<br><code style="word-break:break-all;">${escapeHtml(u)}</code></div>`;
}
async function copySideStoreSource() {
  const u = sideStoreSourceURL();
  try { await navigator.clipboard.writeText(u); alert('📋 ソースの URL をコピーしました。SideStore の「Sources」→「＋」に貼ってください'); }
  catch (e) { alert('⚠️ コピーできませんでした。下の URL を長押ししてコピーしてください\n' + u); }
}

function renderNotifySettings() {
  const box = document.getElementById('notifySettings');
  if (!box) return;
  const p = getNotifyPrefs();
  const perm = notifPerm();
  const standalone = isStandaloneApp();
  let installHTML;
  if (standalone || nativePushApp()) installHTML = '<div class="hint-small">✅ アプリとして使っています</div>';
  else if (_deferredInstall) installHTML = '<button class="btn btn-accent" onclick="installApp()">📲 アプリとしてインストール（ホーム画面に追加）</button>';
  else if (isIOSDevice()) installHTML = '<div class="hint-small">📲 アプリにするには：Safari の共有ボタン（□に↑）→「ホーム画面に追加」</div>';
  else installHTML = '<button class="btn btn-secondary" onclick="installApp()">📲 アプリとしてインストールする方法</button>';
  const apkHTML = ''; // ★【0.03.25】APK のボタンは、設定画面にいつも出す（index.html）
  // ★【0.04.45】iPad・iPhone：自分用の iOS アプリ（SideStore で入れる）
  const ipaV = typeof IOS_APP_VERSION !== 'undefined' ? IOS_APP_VERSION : '0.00.00', ipaOk = ipaV !== '0.00.00';
  if (typeof isIOSApp === 'function' && isIOSApp()) {
    const cur = iosAppVersion(), newer = ipaOk && cur && typeof appVersionCode === 'function' && appVersionCode(ipaV) > appVersionCode(cur);
    installHTML += `<div class="hint-small" style="margin-top:6px;">🍎 iOS アプリ ${escapeHtml(cur || '')}${newer ? `　<b>新しいアプリ（${escapeHtml(ipaV)}）があります</b>：SideStore の「My Apps」の「更新」から入れ直してください（データはそのまま。ソースを足していないときは、<a href="apk/susuruanki-ios.ipa?v=${escapeHtml(ipaV)}" download>.ipa をダウンロード</a> して SideStore で）` : ''}</div>` + sideStoreSourceHTML();
  } else if (isIOSDevice() && ipaOk && typeof ADMIN_UID !== 'undefined' && currentUser && currentUser.uid === ADMIN_UID) { // 管理者（自分）だけ
    installHTML += `<details style="margin-top:8px;"><summary class="hint-small" style="cursor:pointer;">🍎 iOS アプリ（${escapeHtml(ipaV)}・SideStore で入れる自分用）</summary><div class="hint-small" style="margin-top:4px;">アラーム（連続記録・予定）が使えるアプリです。SideStore を入れた iPad で、<a href="apk/susuruanki-ios.ipa?v=${escapeHtml(ipaV)}" download>.ipa をダウンロード</a> →「ファイル」で開いて SideStore で入れます。アプリの中では、メールアドレスでログインします（Google のログインはできません）。データは同じアカウントで同期します。</div>${sideStoreSourceHTML()}</details>`;
  }
  let permHTML;
  if (perm === 'granted') permHTML = '<div class="hint-small" style="color:var(--success);">✅ 通知は許可されています</div>';
  else if (perm === 'denied' && nativePushApp()) permHTML = '<div class="hint-small" style="color:var(--danger);">🚫 通知がオフになっています。</div><button class="btn" style="margin-top:6px;" onclick="enableNotifications()">🔔 通知をオンにする（設定を開く）</button>';
  else if (perm === 'denied') permHTML = '<div class="hint-small" style="color:var(--danger);">🚫 通知がブロックされています。ブラウザ（端末）の設定で、このサイトの通知を許可してください。</div>';
  else if (typeof isIOSApp === 'function' && isIOSApp()) permHTML = '<div class="hint-small">iPad のアプリでは、プッシュ通知（催促・フレンドのお知らせ）は届きません。ほしいときは、ホーム画面に追加したウェブ版も残しておくと、そちらに届きます。下の「⏰ アラーム」は使えます。</div>';
  else if (perm === 'unsupported' && nativePushApp()) permHTML = `<div class="hint-small">${window.SusuruApp.pushSupported ? '通知の準備がまだできていません（次のアプリの更新で使えるようになります）。' : 'このアプリは古いので、通知を使えません。設定の「アプリを更新」から、アプリを新しくしてください。'}</div>`;
  else if (perm === 'unsupported') permHTML = `<div class="hint-small">${isIOSDevice() && !standalone ? 'iPhone・iPad では、ホーム画面に追加したアプリから開くと通知をオンにできます（iOS 16.4 以降）。' : 'このブラウザは通知に対応していません。'}</div>`;
  else permHTML = '<button class="btn" onclick="enableNotifications()">🔔 通知をオンにする</button>';
  let how;
  if (_pushState.token && _pushState.serverAlive) how = '📡 プッシュ通知：有効（アプリを閉じていても届きます）';
  else if (_pushState.token) how = '📡 プッシュ通知：この端末は登録済み（送信側がまだ動いていないため、アプリを開いている間とバックグラウンド確認で知らせます）';
  else if (perm === 'granted' && !currentUser) how = '📡 プッシュ通知：ログインすると、アプリを閉じていても届くようになります';
  else if (_pushState.error) how = '📡 ' + _pushState.error;
  else how = '';
 const bg = nativePushApp() ? '' : _periodicOk ? '🔄 バックグラウンド確認：有効' : (perm === 'granted' ? '🔄 バックグラウンド確認：この端末では使えません（ホーム画面に追加した Android の Chrome などで使えます）' : '');
  box.innerHTML = `
    ${installHTML}${apkHTML}
    <div style="margin-top:12px;">${permHTML}</div>
    <label class="toggle-pill" style="margin-top:10px; display:flex; align-items:center; gap:8px;"><input type="checkbox" id="chkNotifyReminder" ${p.reminder ? 'checked' : ''} onchange="onNotifyPrefChange()">📚 学習の催促（その日まだ解いていなければ）</label>
    <div class="form-row" style="margin-top:6px; align-items:center;">
      <span class="hint-small" style="white-space:nowrap;">⏰ 時刻</span>
      <input type="time" id="txtNotifyTime" class="form-control" value="${p.time}" onchange="onNotifyPrefChange()" style="max-width:140px;">
    </div>
    <div class="form-row" style="margin-top:6px; align-items:center;">
      <span class="hint-small" style="white-space:nowrap;">🔁 催促・課題・煽りの間隔</span>
      <select id="selNotifyEvery" class="form-control" onchange="onNotifyPrefChange()" style="max-width:160px;">${[[1, '1時間ごと'], [2, '2時間ごと'], [3, '3時間ごと'], [4, '4時間ごと'], [6, '6時間ごと'], [12, '12時間ごと'], [24, '1日1回']].map(([v, l]) => `<option value="${v}" ${p.every === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    <div class="hint-small">上の時刻から、この間隔で知らせます（その日のうちだけ。終わった課題・学習した日は知らせません）</div>
    <label class="toggle-pill" style="margin-top:8px; display:flex; align-items:center; gap:8px;"><input type="checkbox" id="chkNotifyUpdates" ${p.updates ? 'checked' : ''} onchange="onNotifyPrefChange()">🆕 アップデートのお知らせ</label>
    <label class="toggle-pill" style="margin-top:8px; display:flex; align-items:center; gap:8px;"><input type="checkbox" id="chkNotifyFriends" ${p.friends ? 'checked' : ''} onchange="onNotifyPrefChange()">🤝 フレンド申請・承認のお知らせ</label>
    <label class="toggle-pill" style="margin-top:8px; display:flex; align-items:center; gap:8px;"><input type="checkbox" id="chkNotifyChat" ${p.chat ? 'checked' : ''} onchange="onNotifyPrefChange()">💬 チャット・応援スタンプが届いたとき（内容も出します）</label>
    <label class="toggle-pill" style="margin-top:8px; display:flex; align-items:center; gap:8px;"><input type="checkbox" id="chkNotifyTaunt" ${p.taunt ? 'checked' : ''} onchange="onNotifyPrefChange()">🔥 フレンドの頑張りのお知らせ（フレンドのほうが進んでいたら、通知の時刻から4時間ごとに夜まであおります）</label>
    <div class="hint-small" style="margin-top:8px; line-height:1.6;">${[how, bg].filter(Boolean).join('<br>')}</div>
    ${perm === 'granted' ? '<button class="btn btn-secondary" style="margin-top:8px;" onclick="sendTestNotification()">🔔 テスト通知を送る</button>' : ''}
    ${typeof alarmSettingsHTML === 'function' ? alarmSettingsHTML() : ''}
  `;
}

// ================================================================
// ★【0.03.31】アップデートの確認（アプリを開いている間）
// 新しいバージョンが公開されたら、画面の上に「再読み込みしますか？」を出す。
// アプリを裏に回しているときは通知でも知らせる（同じバージョンは1回だけ）
// ================================================================
const UPDATE_CHECK_MS = 3 * 60 * 1000;
let _updateFound = null, _updateDismissed = null, _updateTimer = null;
function versionNewer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y; }
  return false;
}
async function checkForAppUpdate() {
  if (typeof APP_VERSION === 'undefined' || navigator.onLine === false) return;
  try {
    const res = await fetch('./version-info.js?t=' + Date.now(), { cache: 'no-store' }), txt = await res.text();
    const v = (txt.match(/APP_VERSION\s*=\s*["']([^"']+)["']/) || [])[1];
    if (!v || !versionNewer(v, APP_VERSION)) return;
    if (_updateFound && _updateFound.version === v) { showUpdateBar(); if (_updateFound.ready) maybeAutoUpdate(); else pollUpdateReady(); return; }
    const lm = Date.parse(res.headers.get('last-modified') || '') || 0;
    let title = '';
    try { const rn = await (await fetch('./release-notes.js?t=' + Date.now(), { cache: 'no-store' })).text(); const m = rn.match(new RegExp(`version:\\s*'${v.replace(/\./g, '\\.')}'[\\s\\S]*?title:\\s*'([^']*)'`)); if (m) title = m[1]; } catch (e) {}
    _updateFound = { version: v, title, lm, ready: false };
    showUpdateBar();
    pollUpdateReady();
    // 裏にいるときは通知でも（プッシュ通知・バックグラウンド確認と同じバージョンを二重に出さない）
    const notified = typeof notifyKvGet === 'function' ? await notifyKvGet('notifiedVersion') : null;
    if (notified !== v && document.visibilityState !== 'visible' && getNotifyPrefs().updates && notifPerm() === 'granted') {
      if (typeof notifyKvSet === 'function') notifyKvSet('notifiedVersion', v);
      showLocalNotification(`🆕 すするanki v${v} が出ました`, (title ? title + '。' : '') + '開いて「再読み込み」すると新しいバージョンになります', 'update');
    }
  } catch (e) { /* オフラインなど */ }
}
// ★【0.04.67】GitHub Pages の配信（CDN）は、URL の「?…」を見ずに、ファイルを1つずつ最大10分おぼえている（cache-control: max-age=600）。
//  そのため、新しいバージョンが出てすぐは、version-info.js だけ新しくて、ほかのファイル（index.html・〇〇.js）がまだ古いことがあり、
//  ?upd を付けて読み込み直しても古いまま →「まだ届いていません」が続いていた。
//  公開したときに、どのファイルも「最後に変わった時刻」（Last-Modified）がそろうので、アプリのファイルが全部 version-info.js と
//  同じころの時刻になってから（＝配信に新しいものが行き渡ってから）読み込み直す。行き渡るまでは「準備中」と出して、自動で待つ
function updateFileList() {
  const set = new Set(['./', './index.html', './sw.js', './version-info.js', './release-notes.js']);
  document.querySelectorAll('script[src]').forEach(sc => { try { const u = new URL(sc.getAttribute('src'), location.href); if (u.origin === location.origin) set.add(u.pathname); } catch (e) {} });
  return [...set];
}
async function updateFileStamp(f) {
  try { const r = await fetch(f, { method: 'HEAD', cache: 'no-store' }); if (!r.ok) return -1; return Date.parse(r.headers.get('last-modified') || '') || 0; }
  catch (e) { return -1; }
}
let _updatePollTimer = null;
async function pollUpdateReady() {
  clearTimeout(_updatePollTimer);
  const f = _updateFound; if (!f || f.ready) return;
  let ready = false;
  if (!f.lm || Date.now() > f.lm + 12 * 60000) ready = true; // 時刻が分からない・公開から12分たった（どの配信も新しくなっている）
  else {
    const st = await Promise.all(updateFileList().map(updateFileStamp));
    ready = st.every(t => t === 0 || (t > 0 && t >= f.lm - 120000));
  }
  if (_updateFound !== f) return;
  if (ready) {
    f.ready = true; showUpdateBar();
    if (f.want) applyAppUpdate(); else maybeAutoUpdate();
  } else { showUpdateBar(); _updatePollTimer = setTimeout(pollUpdateReady, 20000); }
}
function showUpdateBar() {
  if (!_updateFound || _updateDismissed === _updateFound.version) return;
  let bar = document.getElementById('updateBar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'updateBar'; bar.className = 'update-bar'; document.body.appendChild(bar); }
  const busy = document.body.classList.contains('in-quiz') || (typeof _drillActive !== 'undefined' && _drillActive);
  if (!_updateFound.ready) {
    const mins = _updateFound.lm ? Math.max(1, Math.ceil((_updateFound.lm + 11 * 60000 - Date.now()) / 60000)) : 0;
    bar.innerHTML = `<div style="flex:1; min-width:0;"><b>🆕 新しいバージョン v${escapeHtml(_updateFound.version)} を準備しています</b>
        <div class="hint-small">配信に新しいファイルが行き渡るのを待っています${mins ? `（長くてもあと${mins}分ほど）` : ''}。準備ができたら${_updateFound.want ? '自動で読み込み直します' : 'お知らせします（遊んでいないときは自動で新しくなります）'}。</div></div>
      <div style="display:flex; gap:6px; flex-shrink:0;">${_updateFound.want ? '' : '<button class="btn btn-primary" style="width:auto; padding:6px 12px;" onclick="applyAppUpdate()">準備できたら更新</button>'}<button class="btn btn-secondary" style="width:auto; padding:6px 10px;" onclick="dismissUpdateBar()">あとで</button></div>`;
    bar.style.display = 'flex';
    return;
  }
  bar.innerHTML = `<div style="flex:1; min-width:0;"><b>🆕 新しいバージョン v${escapeHtml(_updateFound.version)} があります</b>
      <div class="hint-small">${_updateFound.title ? escapeHtml(_updateFound.title) + '。' : ''}再読み込みすると新しくなります（クイズ・対戦・暗記テストが終わってホームなどに戻ると、自動で新しくなります）${busy ? '（クイズ中の問題は最初からになります。暗記テストの途中経過は保存されます）' : ''}</div></div>
    <div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-primary" style="width:auto; padding:6px 12px;" onclick="applyAppUpdate()">🔄 再読み込み</button><button class="btn btn-secondary" style="width:auto; padding:6px 10px;" onclick="dismissUpdateBar()">あとで</button></div>`;
  bar.style.display = 'flex';
}
// ★【0.04.10】更新が来たら、遊んでいないとき（ホーム・フォルダー・設定・暗記テストの最初の画面など）に自動で読み込み直す。
//  クイズ・対戦・暗記テストの問題・聞き流しの再生中・ダイアログを開いている・文字を入力している間は決して読み込み直さない
const AUTO_UPDATE_PAGES = ['pgHome', 'pgQuiz', 'pgShop', 'pgDrill', 'pgListen', 'pgStats', 'pgTree', 'pgBox', 'pgUpdates', 'pgFriends', 'pgPublicCategories', 'pgCompareStats', 'pgBackup', 'pgMatchHistory', 'pgTutorial'];
let _autoUpdating = false;
function appIdleForUpdate(ignoreVisible) { // ★【0.04.24】ignoreVisible：裏に回るときに（Android アプリの自動更新）
  if (document.body.classList.contains('in-quiz') || window.currentOnlineMatch) return false;
  const act = document.querySelector('.screen.active'), id = act ? act.id : '';
  if (!AUTO_UPDATE_PAGES.includes(id)) return false;
  if (id === 'pgDrill' && typeof _drillActive !== 'undefined' && _drillActive) return false;
  if (typeof _ls !== 'undefined' && _ls && _ls.playing) return false;
  const sm = document.getElementById('sideMenu'); if (sm && sm.classList.contains('open')) return false;
  if ([...document.querySelectorAll('[id$="Overlay"], .ctx-overlay')].some(el => el.id !== 'menuOverlay' && getComputedStyle(el).display !== 'none')) return false;
  const ae = document.activeElement; if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.type !== 'checkbox' && ae.type !== 'button') return false;
  return !!ignoreVisible || document.visibilityState === 'visible';
}
function maybeAutoUpdate() {
  if (!_updateFound || !_updateFound.ready || _autoUpdating || !appIdleForUpdate()) return;
  _autoUpdating = true;
  if (typeof showAppToast === 'function') showAppToast(`🆕 新しいバージョン v${_updateFound.version} に更新します…`);
  setTimeout(() => { if (appIdleForUpdate()) applyAppUpdate(); else _autoUpdating = false; }, 1500);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(maybeAutoUpdate, 800); });
function dismissUpdateBar() { if (_updateFound) _updateDismissed = _updateFound.version; const bar = document.getElementById('updateBar'); if (bar) bar.style.display = 'none'; }
async function applyAppUpdate() {
  // ★【0.04.67】配信に行き渡る前なら、行き渡ってから（「準備できたら更新」）
  if (_updateFound && !_updateFound.ready) { _updateFound.want = true; showUpdateBar(); pollUpdateReady(); return; }
  try { if (typeof drillSave === 'function' && typeof _drillActive !== 'undefined' && _drillActive) drillSave(); } catch (e) {}
  try { if (typeof flushPendingSaves === 'function') flushPendingSaves(); } catch (e) {}
  const bar = document.getElementById('updateBar'); if (bar) bar.innerHTML = '<div style="flex:1;"><b>🔄 新しいバージョンを読み込んでいます…</b></div>';
  // ★【0.03.60】新しいサービスワーカーに切り替わるのを待ってから読み込み直す（途中で読み込み直すと、古いファイルと新しいファイルが混ざることがあった）
  let reloaded = false;
  // アップデートで読み込み直したときは、週間プランの課題を自動で開かない（いた画面に戻る）
  try { localStorage.setItem('susuru_anki_plan_autoopen', String(Date.now())); } catch (e) {}
  // ★【0.04.28】URL に ?upd=新しいバージョン を付けて開き直す（サービスワーカーが、GitHub の配信に残っている古いファイルを避けて取りに行く）
  const target = _updateFound && _updateFound.version;
  const go = () => {
    if (reloaded) return; reloaded = true; if (document.body) document.body.classList.remove('in-quiz');
    if (!target) return location.reload();
    try { const n = Number(sessionStorage.getItem('susuru_upd_try') || 0); sessionStorage.setItem('susuru_upd_try', String(n + 1)); } catch (e) {}
    const u = new URL(location.href); u.searchParams.set('upd', target); location.replace(u.href);
  };
  try {
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('controllerchange', go, { once: true });
    if (_swReg) {
      await _swReg.update();
      const w = _swReg.installing || _swReg.waiting;
      if (w) { w.addEventListener('statechange', () => { if (w.state === 'activated') setTimeout(go, 200); }); setTimeout(go, 5000); return; }
    }
  } catch (e) {}
  setTimeout(go, 300);
}
// ★【0.04.28】開き直したあと：URL の ?upd を消す。まだ古いままなら、少し待ってもう一度（3回まで）
(function afterUpdateReload() {
  let want = ''; try { want = new URL(location.href).searchParams.get('upd') || ''; } catch (e) {}
  if (!want) { try { sessionStorage.removeItem('susuru_upd_try'); } catch (e) {} return; }
  window.addEventListener('load', () => {
    const u = new URL(location.href); u.searchParams.delete('upd'); history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    let n = 0; try { n = Number(sessionStorage.getItem('susuru_upd_try') || 0); } catch (e) {}
    if (typeof APP_VERSION !== 'undefined' && versionNewer(want, APP_VERSION) && n < 3) {
      if (typeof showAppToast === 'function') showAppToast(`🔄 新しいバージョン v${want} の配信を待っています。行き渡ったら自動で読み込み直します…`);
      try { sessionStorage.setItem('susuru_upd_try', String(n + 1)); } catch (e) {}
      // ★【0.04.67】やみくもに20秒後ではなく、ファイルが全部新しくなるのを待ってから
      setTimeout(async () => { await checkForAppUpdate(); if (_updateFound) { _updateFound.want = true; pollUpdateReady(); } }, 1500);
    } else { try { sessionStorage.removeItem('susuru_upd_try'); } catch (e) {} }
  });
})();
function startUpdateWatch() {
  clearInterval(_updateTimer);
  _updateTimer = setInterval(checkForAppUpdate, UPDATE_CHECK_MS);
  setTimeout(checkForAppUpdate, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkForAppUpdate(); showUpdateBar(); } });
  window.addEventListener('online', checkForAppUpdate);
}
startUpdateWatch();
