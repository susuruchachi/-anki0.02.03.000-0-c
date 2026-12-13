// ================================================================
// ★【0.04.82】🔎 調べもの
// クイズ・暗記テストで解いている画面の「🔎」で、下から開くサブ画面。
//  ・自分のカードから探す：打った言葉を問題・答え・メモに含むカードを、答えつきで出す（「この単語、あの単語に似てる…意味なんだっけ」をすぐ見る）。
//    今の問題のカードは出さない（答えが見えてしまうので）
//  ・ネットで調べる：Google・Google 画像・英和（Weblio）・国語（Weblio）。Android のアプリでは、今あるアプリの中のブラウザ
//    （BrowserActivity。SusuruApp.openInApp）で開く。閉じるとこの画面に戻る。ほかはブラウザの新しいタブ（iOS のアプリは Safari）
//  ・【0.04.89】Android のアプリ（0.04.89〜）では、開いたページを問題ごとに履歴に残す（SusuruApp.openInAppLook。問題のフォルダーの道すじつき）。
//    アプリの中のブラウザの「🕘 履歴」で、問題のフォルダーと同じ形で見られる
//  ・メモ：今の問題のカードごとに書ける（lookMemos。端末間で同期）。次にそのカードが出たときにも出る。「📌 カードのメモに足す」で、
//    カードのメモ（解説）の最後に足せる（自分のカード・編集できる共有カードだけ）
//  ・最近のメモ：ほかのカードに書いたメモを新しい順に。押すと、そのカードの問題で探す
//  ・開いている間は、クイズの制限時間を止める（lookPausedMs）。対戦中は出さない
// ================================================================
let _lookOpen = false, _lookCard = null, _lookPauses = [], _lookSaveT = null;

// 開いている（調べている）間の時間を、時刻 t より後の分だけ足す（クイズの制限時間から引く）
function lookPausedMs(t) {
  const now = Date.now();
  return _lookPauses.reduce((a, p) => { const s = Math.max(p.s, t), e = p.e || now; return a + Math.max(0, e - s); }, 0);
}
function lookIsOpen() { return _lookOpen; }

// 今の問題のカード（クイズ・暗記テスト）
function lookCurrentCard() {
  const act = document.querySelector('.screen.active');
  const id = act && act.id;
  if (id === 'pgQuizPlayer' && typeof quizPool !== 'undefined' && quizPool[quizIndex]) return quizPool[quizIndex];
  if (id === 'pgDrill' && typeof dcur !== 'undefined' && dcur) return dcur.it ? dcur.it.card : dcur.ck ? dcur.ck.card : null;
  return null;
}
function lookPlain(s) {
  let t = String(s == null ? '' : s);
  if (typeof richStripBlocks === 'function' && typeof hasRichBlock === 'function' && hasRichBlock(t)) t = richStripBlocks(t);
  return t.replace(/~~|\+\+/g, '').replace(/\s+/g, ' ').trim();
}
const lookAttr = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function lookWordOf(card) { return card ? lookPlain(card.question).slice(0, 80) : ''; }
function lookOriginalCard(card) { return card && card.id ? (db.find(q => q.id === card.id) || card) : card; }

function lookOpen() {
  if (window.currentOnlineMatch) return;
  if (!document.getElementById('lookSheet')) {
    const el = document.createElement('div');
    el.id = 'lookSheet'; el.className = 'look-overlay';
    el.innerHTML = `<div class="look-sheet" onclick="event.stopPropagation()">
      <div class="look-head"><b>🔎 調べもの</b><button class="chip" onclick="lookClose()">✕ 閉じる</button></div>
      <div class="look-body">
        <div class="look-row"><input id="lookQ" class="form-control" type="search" placeholder="調べたい言葉" oninput="lookRenderHits()" onkeydown="if(event.key==='Enter'){event.preventDefault();lookWeb('google');}"><button class="chip" id="lookUseQ" onclick="lookUseCurrent()"></button></div>
        <div class="look-web">
          <button class="chip" onclick="lookWeb('google')">🌐 Google</button>
          <button class="chip" onclick="lookWeb('image')">🖼️ 画像</button>
          <button class="chip" onclick="lookWeb('ej')">🔤 英和</button>
          <button class="chip" onclick="lookWeb('jp')">📕 国語</button>
        </div>
        <div class="section-label look-label">📚 自分のカードから</div>
        <div id="lookHits" class="look-hits"></div>
        <div class="section-label look-label">📝 メモ <span id="lookMemoFor" class="hint-small"></span></div>
        <textarea id="lookMemo" class="form-control look-memo" rows="4" placeholder="調べたこと・似ている単語など（この問題のカードに保存・端末間で同期）" oninput="lookMemoInput()"></textarea>
        <div class="look-row" style="justify-content:space-between;"><span id="lookMemoState" class="hint-small"></span><button class="chip" id="lookToNote" onclick="lookMemoToNote()">📌 カードのメモに足す</button></div>
        <details id="lookRecentBox"><summary class="hint-small" style="cursor:pointer;">🗂️ 最近のメモ</summary><div id="lookRecent" class="look-hits"></div></details>
      </div></div>`;
    el.addEventListener('click', lookClose);
    document.body.appendChild(el);
  }
  _lookCard = lookCurrentCard();
  _lookOpen = true;
  _lookPauses.push({ s: Date.now(), e: 0 });
  const w = lookWordOf(_lookCard);
  const use = document.getElementById('lookUseQ');
  use.style.display = w ? '' : 'none'; use.textContent = '↙ ' + (w.length > 14 ? w.slice(0, 14) + '…' : w);
  const q = document.getElementById('lookQ'); q.value = '';
  const m = _lookCard && _lookCard.id && lookMemos[_lookCard.id];
  document.getElementById('lookMemo').value = m && !m.deleted ? m.t || '' : '';
  document.getElementById('lookMemo').disabled = !(_lookCard && _lookCard.id);
  document.getElementById('lookMemoFor').textContent = w ? '（' + (w.length > 20 ? w.slice(0, 20) + '…' : w) + '）' : '';
  document.getElementById('lookMemoState').textContent = '';
  lookUpdateNoteBtn();
  lookRenderHits(); lookRenderRecent();
  document.getElementById('lookSheet').classList.add('show');
  setTimeout(() => { try { q.focus(); } catch (e) {} }, 50);
}
function lookClose() {
  if (!_lookOpen) return;
  lookMemoSaveNow();
  _lookOpen = false;
  const p = _lookPauses[_lookPauses.length - 1]; if (p && !p.e) p.e = Date.now();
  if (_lookPauses.length > 50) _lookPauses = _lookPauses.slice(-50);
  const el = document.getElementById('lookSheet'); if (el) el.classList.remove('show');
  lookSyncBtns();
}
function lookUseCurrent() {
  const q = document.getElementById('lookQ'); q.value = lookWordOf(_lookCard); lookRenderHits();
}

// ---------------- ネットで調べる（今あるアプリの中のブラウザで開く） ----------------
function lookWeb(kind) {
  const q = (document.getElementById('lookQ').value || '').trim() || lookWordOf(_lookCard);
  if (!q) return;
  const e = encodeURIComponent(q);
  const url = kind === 'image' ? 'https://www.google.com/search?tbm=isch&q=' + e
    : kind === 'ej' ? 'https://ejje.weblio.jp/content/' + e
    : kind === 'jp' ? 'https://www.weblio.jp/content/' + e
    : 'https://www.google.com/search?q=' + e;
  if (typeof isAndroidApp === 'function' && isAndroidApp()) {
    if (window.SusuruApp.openInAppLook) { try { window.SusuruApp.openInAppLook(url, JSON.stringify(lookHistoryCtx(q))); return; } catch (err) {} }
    if (window.SusuruApp.openInApp) { try { window.SusuruApp.openInApp(url); return; } catch (err) {} }
  }
  window.open(url, '_blank', 'noopener');
}
// ★【0.04.89】履歴に残す、今の問題のカードの情報（フォルダーの道すじは、いちばん上のフォルダーから）
function lookCategoryPath(cat) {
  const path = [];
  let cur = cat || '', g = 0;
  while (cur && g++ < 50 && !path.includes(cur)) { path.unshift(cur); cur = typeof getCategoryParentName === 'function' ? getCategoryParentName(cur) : null; }
  return path.length ? path : ['未分類'];
}
function lookHistoryCtx(q) {
  const c = lookOriginalCard(_lookCard);
  if (!c) return { k: 'look', cid: 'q:' + q, cq: q, cp: ['（問題なし）'], q };
  return { k: 'look', cid: c.id || ('q:' + lookWordOf(c)), cq: lookWordOf(c), cp: lookCategoryPath(c.category), q };
}

// ---------------- 自分のカードから探す ----------------
function lookRenderHits() {
  const box = document.getElementById('lookHits'); if (!box) return;
  const raw = (document.getElementById('lookQ').value || '').trim();
  const q = raw.toLowerCase();
  if (!q) { box.innerHTML = '<div class="hint-small">言葉を打つと、問題・答え・メモにその言葉があるカードを出します（今の問題のカードは出しません）</div>'; return; }
  const curId = _lookCard && _lookCard.id;
  const hits = [];
  for (const c of db) {
    if (!c || c.id === curId) continue;
    const qs = lookPlain(c.question).toLowerCase();
    let score = qs === q ? 0 : qs.startsWith(q) ? 1 : qs.includes(q) ? 2 : -1;
    if (score < 0) { const as = lookPlain(c.answer).toLowerCase(); if (as.includes(q)) score = 3; else if (lookPlain(c.note).toLowerCase().includes(q)) score = 4; }
    if (score >= 0) { hits.push([score, c]); if (hits.length > 400) break; }
  }
  hits.sort((a, b) => a[0] - b[0]);
  if (!hits.length) { box.innerHTML = '<div class="hint-small">自分のカードには見つかりませんでした。上のボタンでネットで調べられます</div>'; return; }
  box.innerHTML = hits.slice(0, 12).map(([, c]) => `<div class="look-hit"><div class="look-hit-q">${escapeHtml(lookPlain(c.question).slice(0, 60))}<span class="hint-small">　${escapeHtml(c.category || '')}</span></div><div class="look-hit-a">${escapeHtml(lookPlain(c.answer).slice(0, 120))}</div>${c.note ? `<div class="hint-small look-hit-n">${escapeHtml(lookPlain(c.note).slice(0, 100))}</div>` : ''}</div>`).join('')
    + (hits.length > 12 ? `<div class="hint-small">ほか ${hits.length - 12} 枚</div>` : '');
}

// ---------------- メモ ----------------
function lookMemoInput() {
  document.getElementById('lookMemoState').textContent = '…';
  clearTimeout(_lookSaveT); _lookSaveT = setTimeout(lookMemoSaveNow, 800);
}
function lookMemoSaveNow() {
  clearTimeout(_lookSaveT); _lookSaveT = null;
  const ta = document.getElementById('lookMemo');
  if (!ta || !_lookCard || !_lookCard.id) return;
  const t = ta.value.replace(/\s+$/, '');
  const cur = lookMemos[_lookCard.id];
  if ((cur && !cur.deleted ? cur.t || '' : '') === t) { document.getElementById('lookMemoState').textContent = t ? '✅ 保存済み' : ''; return; }
  lookMemos[_lookCard.id] = t ? { t, w: lookWordOf(_lookCard), at: Date.now() } : { deleted: true, at: Date.now() };
  saveData();
  document.getElementById('lookMemoState').textContent = t ? '✅ 保存しました' : '';
  lookSyncBtns();
}
function lookCanEditCard(c) {
  if (!c || !c.id || !db.some(q => q.id === c.id)) return false;
  if (!c.sharedDocId) return true;
  return typeof getSharedAccess === 'function' && !!getSharedAccess(c.sharedDocId).canEdit;
}
function lookUpdateNoteBtn() {
  const b = document.getElementById('lookToNote'); if (b) b.style.display = lookCanEditCard(lookOriginalCard(_lookCard)) ? '' : 'none';
}
function lookMemoToNote() {
  const c = lookOriginalCard(_lookCard);
  const t = (document.getElementById('lookMemo').value || '').trim();
  if (!t || !lookCanEditCard(c)) return;
  if (String(c.note || '').includes(t)) { document.getElementById('lookMemoState').textContent = 'もうカードのメモに入っています'; return; }
  c.note = (c.note ? String(c.note).replace(/\s+$/, '') + '\n' : '') + t;
  touchCard(c);
  if (_lookCard !== c) _lookCard.note = c.note;
  saveData();
  if (c.sharedDocId && typeof updateCardInSharedDoc === 'function') updateCardInSharedDoc(c.sharedDocId, c, 'edit');
  document.getElementById('lookMemoState').textContent = '📌 カードのメモに足しました';
}
function lookRenderRecent() {
  const box = document.getElementById('lookRecent'); if (!box) return;
  const curId = _lookCard && _lookCard.id;
  const list = Object.entries(lookMemos).filter(([k, v]) => v && !v.deleted && v.t && k !== curId).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 30);
  document.getElementById('lookRecentBox').style.display = list.length ? '' : 'none';
  box.innerHTML = list.map(([k, v]) => `<div class="look-hit" data-w="${lookAttr(v.w || '')}" onclick="lookSearchWord(this.dataset.w)"><div class="look-hit-q">${escapeHtml(v.w || '')}</div><div class="hint-small look-hit-n">${escapeHtml(v.t.slice(0, 140))}</div></div>`).join('');
}
function lookSearchWord(w) { const q = document.getElementById('lookQ'); q.value = w; lookRenderHits(); try { document.getElementById('lookHits').scrollIntoView({ block: 'nearest' }); } catch (e) {} }

// 🔎 ボタンに、今の問題のカードにメモがあれば印を付ける（問題が変わるたびに呼ぶ）
function lookSyncBtns() {
  const c = lookCurrentCard();
  const has = !!(c && c.id && lookMemos[c.id] && !lookMemos[c.id].deleted && lookMemos[c.id].t);
  document.querySelectorAll('.look-btn').forEach(b => { b.textContent = has ? '🔎📝' : '🔎'; b.style.display = window.currentOnlineMatch ? 'none' : ''; });
}
