// ================================================================
// すする学習：土台（Firebase・端末の中の保存・クラウド同期・小さな道具）
//  ・すするanki と同じサイト（同じ Firebase プロジェクト susuruanki）なので、anki でログインしていればそのまま入れる
//  ・データは Firestore の susuru_study/{uid} 以下（本人だけ読み書きできる。docs/firestore.rules）
//  ・ログインしていなくても、この端末の中だけで使える
// ================================================================
const STUDY_VERSION = '1.8.0';
const ADMIN_UID = 'gIAmjFfGLGWHyk6PZuP1q86mQ5x1'; // すするanki の updates.js と同じ（AIY スピーカーの欄を出すのは管理者だけ）

const firebaseConfig = {
  apiKey: "AIzaSyAGoYBRoupEFHng_cXoiHmZf9eAlX8ZCHA", authDomain: "susuruanki.firebaseapp.com",
  projectId: "susuruanki", storageBucket: "susuruanki.firebasestorage.app",
  messagingSenderId: "926791749187", appId: "1:926791749187:web:2a96a39d61cbb4d3c7cef6"
};
if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const fs = firebase.firestore();
try { fs.settings({ experimentalAutoDetectLongPolling: true, merge: true }); } catch (e) {}

const S = {
  user: null,
  deviceId: (() => { let d = localStorage.getItem('study_device'); if (!d) { d = 'web-' + Math.random().toString(36).slice(2, 10); localStorage.setItem('study_device', d); } return d; })(),
  serverOffset: 0, // サーバーの時計 − この端末の時計（ms）。ライブのタイマーで使う
};

// ---------- 小さな道具 ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function uid8() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function pad(n) { return String(n).padStart(2, '0'); }
function dayStr(t = Date.now()) { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function monthStr(t = Date.now()) { return dayStr(t).slice(0, 7); }
function fmtClock(ms, withHours) {
  ms = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(ms / 3600), m = Math.floor(ms % 3600 / 60), s = ms % 60;
  return (h || withHours) ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
function fmtDur(ms) {
  const min = Math.round(ms / 60000); if (min < 60) return `${min}分`;
  return `${Math.floor(min / 60)}時間${min % 60 ? (min % 60) + '分' : ''}`;
}
function fmtSize(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(b / 1024)) + 'KB'; }
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
function nowServer() { return Date.now() + S.serverOffset; }
function lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

// ---------- 端末の中の保存（IndexedDB：音声の中身） ----------
const IDB = (() => {
  let p;
  function open() {
    if (p) return p;
    p = new Promise((res, rej) => {
      const r = indexedDB.open('susuru_study', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('audio'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return p;
  }
  async function tx(mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('audio', mode); const st = t.objectStore('audio'); const out = fn(st);
      t.oncomplete = () => res(out && 'result' in out ? out.result : undefined); t.onerror = () => rej(t.error);
    });
  }
  return {
    get: id => tx('readonly', st => st.get(id)),
    put: (id, blob) => tx('readwrite', st => st.put(blob, id)),
    del: id => tx('readwrite', st => st.delete(id)),
    keys: () => tx('readonly', st => st.getAllKeys()),
  };
})();

// ---------- Firestore の場所 ----------
function userRef() { return S.user ? fs.collection('susuru_study').doc(S.user.uid) : null; }
function logRef(month) { return userRef().collection('logs').doc(month); }
function audioRef(id) { return userRef().collection('audio').doc(id); }
function liveRef() { return userRef().collection('live').doc('timer'); }

// ---------- 学習の記録（sessions） ----------
// 1件：{ id, start, end, ms, kind: stopwatch|timer|pomodoro|audio|manual, subject, note, laps?: [{ms,name}], audioId, updatedAt, del }
// 端末：localStorage study_sessions（{id: 記録}）。クラウド：logs/{YYYY-MM} の items.{id}。新しい updatedAt が勝つ
const Store = {
  sessions: lsGet('study_sessions', {}),
  settings: Object.assign({
    subjects: ['英語', '数学', '国語', '理科', '社会', 'すするanki'],
    pomo: { work: 25, short: 5, long: 15, rounds: 4 },
    timerMin: 30, rate: 1, skipSec: 10, shadowGap: 0, liveSync: true,
  }, lsGet('study_settings', {})),
  listeners: new Set(),
  onChange(fn) { this.listeners.add(fn); },
  emit() { this.listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } }); },
  saveLocal() { lsSet('study_sessions', this.sessions); },
  saveSettings() { lsSet('study_settings', this.settings); if (S.user) userRef().set({ settings: this.settings, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(e => console.warn(e)); this.emit(); },
  list() { return Object.values(this.sessions).filter(s => !s.del).sort((a, b) => b.start - a.start); },
  upsert(s) {
    s.updatedAt = Date.now();
    if (!s.id) s.id = uid8();
    this.sessions[s.id] = s; this.saveLocal(); this.emit(); this.push([s]);
    return s;
  },
  remove(id) { const s = this.sessions[id]; if (!s) return; this.upsert(Object.assign({}, s, { del: true })); },
  // 取り込み・クラウドから来たもの：新しいほうを残す
  mergeIn(arr) {
    let n = 0;
    arr.forEach(s => { if (!s || !s.id || !s.start) return; const cur = this.sessions[s.id]; if (!cur || (s.updatedAt || 0) > (cur.updatedAt || 0)) { this.sessions[s.id] = s; n++; } });
    if (n) { this.saveLocal(); this.emit(); }
    return n;
  },
  async push(arr) {
    if (!S.user || !arr.length) return;
    const byMonth = {};
    arr.forEach(s => { (byMonth[monthStr(s.start)] = byMonth[monthStr(s.start)] || {})[s.id] = s; });
    try {
      await Promise.all(Object.entries(byMonth).map(([m, items]) => logRef(m).set({ items, month: m }, { merge: true })));
      lsSet('study_pending', []);
    } catch (e) {
      console.warn('記録をクラウドに送れませんでした', e);
      const pend = new Set(lsGet('study_pending', [])); arr.forEach(s => pend.add(s.id)); lsSet('study_pending', [...pend]);
    }
  },
  async pullAll() {
    if (!S.user) return;
    const ref = userRef();
    const [main, logs] = await Promise.all([ref.get(), ref.collection('logs').get()]);
    if (main.exists && main.data().settings) { this.settings = Object.assign(this.settings, main.data().settings); lsSet('study_settings', this.settings); }
    const all = []; logs.forEach(d => Object.values((d.data() || {}).items || {}).forEach(s => all.push(s)));
    this.mergeIn(all);
    // クラウドに無い・古い手元の記録（ログイン前に付けたものなど）を送る
    const cloud = {}; all.forEach(s => cloud[s.id] = s.updatedAt || 0);
    const pend = new Set(lsGet('study_pending', []));
    const up = Object.values(this.sessions).filter(s => pend.has(s.id) || !(s.id in cloud) || (s.updatedAt || 0) > cloud[s.id]);
    if (up.length) await this.push(up);
    this.emit();
  },
};

// ---------- ログイン（すするanki と同じアカウント） ----------
const authWaiters = [];
auth.onAuthStateChanged(async u => {
  S.user = u;
  const box = $('#loginState');
  // ★【1.6.0】すする学習の Android アプリの中では、ここでログイン（inapp.js）
  const inApp = window.InApp && InApp.on;
  if (box) box.innerHTML = u ? `☁️ ${esc(u.displayName || u.email || 'ログイン中')}` : inApp ? `<a href="#" class="link" id="inAppLogin">ログイン</a>すると、ほかの端末とそろいます` : `<a href="../" class="link">すするankiでログイン</a>すると、ほかの端末とそろいます`;
  const il = $('#inAppLogin'); if (il) il.onclick = e => { e.preventDefault(); InApp.login(); };
  document.body.classList.toggle('is-admin', !!u && u.uid === ADMIN_UID);
  document.body.classList.toggle('signed-in', !!u);
  if (u) {
    try { await Store.pullAll(); } catch (e) { console.warn(e); toast('⚠️ クラウドを読めませんでした（' + (e.code || e.message) + '）'); }
  }
  authWaiters.splice(0).forEach(f => f(u));
  window.dispatchEvent(new CustomEvent('study-auth', { detail: u }));
});
