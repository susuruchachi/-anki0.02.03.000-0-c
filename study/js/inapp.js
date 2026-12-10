// ================================================================
// すする学習：アプリの中で使うもの・すするanki の週間プランをクラウドから（1.6.0 から）
//  ・すする学習の Android アプリ（susuru-obenri-tools の study-android/。window.StudyApp に googleSignInBrowser がある）の中：
//    すするanki のアプリとはデータの置き場所が別なので、ここでログインする（すするanki と同じアカウント）
//    Google：ブラウザで study/app-login.html を開いてログイン →「アプリに戻る」→ StudyApp.takeLogin で受け取って Firebase に入る
//    メールアドレス：すするanki で「メールアドレスとパスワードを追加」していれば、そのまま入れる
//    設定に「📲 アプリの更新」（いまの版・確認する・自動で更新する）
//  ・すするanki の週間プランと連続記録：すするanki が susuru_study/{uid}/meta/anki にも書く（plan.js の planPublishForStudy）。
//    この端末の localStorage（susuru_anki_for_study）より新しければ、それを使う（アプリ・ほかの端末でも見える）
// ================================================================
window.InApp = {
  on: !!(window.StudyApp && typeof StudyApp.googleSignInBrowser === 'function'),

  login() {
    dialog(`<h3>☁️ ログイン</h3>
      <p class="muted small">すするanki と同じアカウントでログインすると、記録・予定・音声がほかの端末とそろいます。</p>
      <button class="primary" id="liGoogle" style="width:100%;margin:6px 0 14px">Google でログイン（ブラウザが開きます）</button>
      <details><summary>📧 メールアドレスでログイン</summary>
        <label>メールアドレス<input id="liMail" type="email" autocomplete="username"></label>
        <label>パスワード<input id="liPass" type="password" autocomplete="current-password"></label>
        <p class="muted small">すするanki の設定の「📧 メールアドレスとパスワードを追加」で足したものです。</p>
      </details>`, null, () => {
        const m = ($('#liMail').value || '').trim(), pw = $('#liPass').value || '';
        if (!m || !pw) { toast('メールアドレスとパスワードを入れてください'); return false; }
        auth.signInWithEmailAndPassword(m, pw).then(() => toast('☁️ ログインしました'))
          .catch(e => toast('⚠️ ログインできませんでした（' + (e.code || e.message) + '）', 4000));
      });
    $('#dSave').textContent = 'メールでログイン';
    $('#liGoogle').onclick = () => {
      $('#dialog').hidden = true;
      try { StudyApp.googleSignInBrowser(); toast('ブラウザでログインして、「アプリに戻る」を押してください', 4000); } catch (e) { toast('⚠️ ブラウザを開けませんでした'); }
    };
  },

  // ブラウザでのログインから戻ってきたとき（アプリが __studyLoginArrived を呼ぶ）・開いたとき
  async take() {
    let v = ''; try { v = StudyApp.takeLogin() || ''; } catch (e) {}
    if (!v) return;
    let o; try { o = JSON.parse(v); } catch (e) { return; }
    if (o.error) { toast('⚠️ ' + o.error, 4000); return; }
    try {
      await auth.signInWithCredential(firebase.auth.GoogleAuthProvider.credential(o.idToken, o.accessToken || null));
      toast('☁️ ログインしました');
    } catch (e) { toast('⚠️ ログインできませんでした（' + (e.code || e.message) + '）', 4000); }
  },

  logout() {
    if (!confirm('ログアウトしますか？（この端末の中の記録はそのまま残ります）')) return;
    auth.signOut().then(() => toast('ログアウトしました'));
  },

  // 設定の「📲 アプリ」の欄
  settingsHtml() {
    let st = {}; try { st = JSON.parse(StudyApp.updateStatus() || '{}'); } catch (e) {}
    const at = st.checkedAt ? new Date(st.checkedAt) : null;
    const state = st.checking ? '新しい版を確かめています…' : st.installing ? '入れ替えています…'
      : st.ready ? `新しい版${st.latest ? '（' + esc(st.latest) + '）' : ''}があります${st.canSilent && st.auto ? '。アプリを閉じると、1分ほどで入れ替わります' : ''}`
      : at ? '最新です' : '';
    return `<section><h3>📲 アプリ</h3>
      <p class="muted small">${S.user ? 'ログイン中：' + esc(S.user.displayName || S.user.email || '') : 'ログインしていません（この端末の中だけで使っています）'}</p>
      <div class="btns" style="justify-content:flex-start">${S.user ? '<button id="iaOut">ログアウト</button>' : '<button class="primary" id="iaIn">☁️ ログイン</button>'}</div>
      <h4>アプリの更新</h4>
      <p class="muted small">いまの版：${esc(st.version || '')}${state ? '・' + state : ''}${at ? `（${at.getMonth() + 1}/${at.getDate()} ${at.getHours()}:${pad(at.getMinutes())} に確認）` : ''}${st.error ? '<br>⚠️ ' + esc(st.error) : ''}</p>
      <div class="btns" style="justify-content:flex-start"><button id="iaUp">${st.ready ? '⬆ 今すぐ更新する' : '🔄 更新を確認する'}</button></div>
      <label class="check"><input type="checkbox" id="iaAuto" ${st.auto !== false ? 'checked' : ''}> 自動で更新する（新しい版が出たら、閉じているあいだに入れ替える）</label>
      <p class="muted small">はじめの1回だけ、Android の「更新しますか？」の確認が出ます。そのあとは Android 12 以上なら、確認なしで入れ替わります。</p>
    </section>`;
  },
  bindSettings(box) {
    const b = id => $('#' + id, box);
    if (b('iaIn')) b('iaIn').onclick = () => this.login();
    if (b('iaOut')) b('iaOut').onclick = () => this.logout();
    if (b('iaUp')) b('iaUp').onclick = () => { try { StudyApp.checkUpdate(); } catch (e) {} setTimeout(() => Settings.render(), 4000); };
    if (b('iaAuto')) b('iaAuto').onchange = e => { try { StudyApp.setAutoUpdate(e.target.checked); } catch (x) {} };
  },
};
if (InApp.on) {
  window.__studyLoginArrived = () => InApp.take();
  document.addEventListener('DOMContentLoaded', () => InApp.take());
}

// ---------- すするanki の週間プラン・連続記録（クラウドの写し） ----------
const AnkiCloud = {
  async pull() {
    if (!S.user) return;
    try {
      const d = await fs.collection('susuru_study').doc(S.user.uid).collection('meta').doc('anki').get();
      const v = d.exists ? d.data() : null;
      if (!v || !v.at) return;
      const local = lsGet('susuru_anki_for_study', null);
      if (local && (local.at || 0) >= v.at) return;
      lsSet('susuru_anki_for_study', { at: v.at, plans: v.plans || [], streak: v.streak || null });
      if (typeof Plans !== 'undefined' && Plans.renderAnki) Plans.renderAnki();
    } catch (e) { console.warn('すするanki の週間プランを読めませんでした', e); }
  },
};
window.addEventListener('study-auth', () => AnkiCloud.pull());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') AnkiCloud.pull(); });
