// ================================================================
// すする学習：画面の切りかえ・設定
// ================================================================
const App = {
  init() {
    $('#ver').textContent = 'v' + STUDY_VERSION;
    $$('#nav button').forEach(b => b.onclick = () => this.go(b.dataset.tab));
    this.go(lsGet('study_tab', 'timer'));
    Settings.init(); Timer.init(); Audio_.init(); Records.init(); Plans.init(); Coach.init();
    Timer.renderSubjects();
  },
  go(tab) {
    $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    $$('.tab').forEach(t => t.hidden = t.id !== 'tab-' + tab);
    lsSet('study_tab', tab);
    if (tab === 'records') Records.render();
    if (tab === 'plan') Plans.render();
  },
};

const Settings = {
  init() {
    Store.onChange(() => this.render());
    window.addEventListener('study-auth', () => this.render());
    this.render();
  },
  render() {
    const s = Store.settings, p = s.pomo, box = $('#settingsBox'); if (!box) return;
    box.innerHTML = `
      <section><h3>🍅 ポモドーロ</h3>
        <div class="grid2">
          <label>集中（分）<input type="number" min="1" data-k="pomo.work" value="${p.work}"></label>
          <label>休けい（分）<input type="number" min="1" data-k="pomo.short" value="${p.short}"></label>
          <label>1セットの周回<input type="number" min="1" data-k="pomo.rounds" value="${p.rounds}"></label>
          <label>セットのあとの長い休けい（分）<input type="number" min="1" data-k="pomo.long" value="${p.long}"></label>
        </div>
        <label class="check"><input type="checkbox" data-k="pomo.anki" ${p.anki !== false ? 'checked' : ''}> 1セット終わるたびに、すするankiの週間プランの続きをする</label>
      </section>
      <section><h3>🎧 リスニング</h3>
        <div class="grid2">
          <label>とばす秒数<input type="number" min="1" data-k="skipSec" value="${s.skipSec}"></label>
          <label>A-B のあとの間（秒・シャドーイング用。0 でなし）<input type="number" min="0" data-k="shadowGap" value="${s.shadowGap}"></label>
          <label>聞いた時間を入れる科目<select data-k="audioSubject">${s.subjects.map(x => `<option ${x === (s.audioSubject || '英語') ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
        </div>
        <p class="muted small">1分以上聞いたら、聞いた時間を自動で記録に入れます。</p>
      </section>
      <section><h3>📚 科目</h3>
        <div class="chips">${s.subjects.map((x, i) => `<span class="chip">${esc(x)} <button data-del="${i}">×</button></span>`).join('')}<button class="chip add" id="subAdd">＋ 足す</button></div>
      </section>
      <section><h3>🔗 ほかの端末とそろえる</h3>
        <label class="check"><input type="checkbox" data-k="liveSync" ${s.liveSync ? 'checked' : ''}> タイマー・ストップウォッチを、同じアカウントのほかの端末とそろえる</label>
        <p class="muted small">${S.user ? 'ログイン中：' + esc(S.user.displayName || S.user.email || '') : (window.InApp && InApp.on ? 'ログインすると使えます（下の「📲 アプリ」から）。' : 'すするankiでログインすると使えます。')}</p>
        <div class="admin-only"><h4>🔊 AIY スピーカー</h4>
          <p class="muted small">スピーカーは、このタイマーと同じ文書（susuru_study/${S.user ? esc(S.user.uid) : '{uid}'}/live/timer）を見て、同じ時計を出したり、声で始める・止めることができます。スピーカー側の作り方は、リポジトリの docs/study-aiy-sync.md にあります。</p>
          <p class="muted small">いまの状態：<code id="liveDump"></code></p>
        </div>
      </section>
      ${window.InApp && InApp.on ? InApp.settingsHtml() : ''}
      <section><h3>ℹ️ この アプリ</h3><p class="muted small">すする学習 v${STUDY_VERSION}。音声は共有・公開されません（この端末の中、または自分のアカウントの中だけ）。</p></section>`;
    $$('[data-k]', box).forEach(el => el.onchange = () => {
      const path = el.dataset.k.split('.'); let o = Store.settings; while (path.length > 1) o = o[path.shift()];
      o[path[0]] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
      Store.saveSettings();
      if (el.dataset.k === 'liveSync') Timer.connect();
      Timer.render();
    });
    $$('[data-del]', box).forEach(b => b.onclick = () => { if (s.subjects.length <= 1) return; s.subjects.splice(Number(b.dataset.del), 1); Store.saveSettings(); Timer.renderSubjects(); });
    $('#subAdd').onclick = () => { const n = (prompt('科目の名前') || '').trim(); if (n && !s.subjects.includes(n)) { s.subjects.push(n); Store.saveSettings(); Timer.renderSubjects(); } };
    if (window.InApp && InApp.on) InApp.bindSettings(box);
    const dump = $('#liveDump'); if (dump) { const st = Timer.state; dump.textContent = `${st.mode}/${st.status}/${st.phase} rev${st.rev} by ${st.by || '-'}`; }
  },
};

document.addEventListener('DOMContentLoaded', () => App.init());
