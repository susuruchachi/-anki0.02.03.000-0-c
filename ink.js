// ================================================================
// ★【0.04.90】✍️ 手書きノート
// クイズ・暗記テストで解いている画面の「✍️」で、画面の下半分に手書きのノートを出す（上半分で問題を見ながら書ける）。
//  ・ペン：黒・赤・青・緑・黄、消しゴム、太さ（細・中・太）、↶ 戻す・↷ やり直す、🧹 全部消す
//  ・保存はえらべる：「💾 保存」を押したノートだけ、その問題（カード）ごとに保存する。1つの問題にノートをいくつでも作れる（＋）
//    保存しなかったノートは、アプリを開いている間だけ残る（同じ問題がまた出たら続きから書ける）
//    「自動保存」をオンにすると、問題が変わるとき・閉じるときに書いたノートを保存する
//  ・保存先はこの端末の中（IndexedDB susuru_anki_ink。手書きは大きいので、端末間の同期はしない）
//  ・iPad など：ペン（Apple Pencil など）で書くと「✏️ ペンだけ」になり、指では書かない（手のひらが触れても線が出ない）。✋ で指でも書けるように戻せる
//  ・問題が変わるとその問題のノートに切りかわる。開いたままにしておける（画面を変えたら閉じる）。対戦中は出さない
//  ・座標は紙の幅を1とした割合で持つ（端末・向きが変わっても同じ形で出る）
//  ・【0.04.91】2本指でつまむとズーム、2本指で動かすと移動、🔍％のボタンで元の大きさ。2本指で2回たたくと1つ取り消す（0.04.92〜）
//    ペンだけのときは、1本の指・手のひらでは何も起きない。ペンで書いている間の指は使わない
//  ・【0.04.91】カードの一覧からも開ける（長押しのメニューの「✍️ 手書きノート」、保存したノートがあるカードの「✍️ ノート N」）
// ================================================================
const INK_COLORS = [['#111111', '黒'], ['#e53935', '赤'], ['#1e66f5', '青'], ['#2e9d48', '緑'], ['#f2b600', '黄']];
const INK_WIDTHS = [[0.004, '細'], [0.007, '中'], [0.013, '太']];
const INK_PREF_KEY = 'susuru_anki_ink_pref';
const INK_COUNT_KEY = 'susuru_anki_ink_count';
let _inkOpen = false, _inkKey = '', _inkWord = '', _inkNotes = [], _inkIdx = 0, _inkPen = null, _inkRO = null, _inkW = 0;
const _inkDrafts = {}; // カードごとの、開いている間のノート { key: { notes, idx } }
let _inkPref = (() => { try { return Object.assign({ color: 0, width: 1, eraser: false, penOnly: false, auto: false, tall: false }, JSON.parse(localStorage.getItem(INK_PREF_KEY) || '{}')); } catch (e) { return { color: 0, width: 1, eraser: false, penOnly: false, auto: false, tall: false }; } })();
function inkSavePref() { try { localStorage.setItem(INK_PREF_KEY, JSON.stringify(_inkPref)); } catch (e) {} }
function inkIsOpen() { return _inkOpen; }

// ---------------- 保存先（この端末の IndexedDB） ----------------
let _inkDbP = null;
function inkDb() {
  if (_inkDbP) return _inkDbP;
  _inkDbP = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('no indexedDB'));
    const rq = indexedDB.open('susuru_anki_ink', 1);
    rq.onupgradeneeded = () => { const s = rq.result.createObjectStore('notes', { keyPath: 'id' }); s.createIndex('card', 'card'); };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  _inkDbP.catch(() => { _inkDbP = null; });
  return _inkDbP;
}
async function inkDbDo(mode, fn) {
  const d = await inkDb();
  return new Promise((res, rej) => { const tx = d.transaction('notes', mode); const r = fn(tx.objectStore('notes')); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); });
}
const inkLoadCard = key => inkDbDo('readonly', s => s.index('card').getAll(key)).then(a => (a || []).sort((x, y) => (x.made || x.at) - (y.made || y.at))).catch(() => []);
function inkCounts() { try { return JSON.parse(localStorage.getItem(INK_COUNT_KEY) || '{}') || {}; } catch (e) { return {}; } }
function inkSetCount(key, n) {
  const c = inkCounts(); if (n > 0) c[key] = n; else delete c[key]; try { localStorage.setItem(INK_COUNT_KEY, JSON.stringify(c)); } catch (e) {}
  document.querySelectorAll('.ink-card-chip').forEach(b => { if (b.dataset.id === key) { b.textContent = '✍️ ノート ' + (n || ''); b.style.display = n ? '' : 'none'; } });
}
// カードの一覧に出す「✍️ ノート」（保存したノートがあるカードだけ）
function inkCardChipHTML(id) {
  const n = inkCounts()[id] || 0;
  return `<button type="button" class="chip ink-card-chip" data-id="${String(id).replace(/[&"<>]/g, '')}" style="${n ? '' : 'display:none;'}padding:2px 8px; font-size:0.75rem;" onclick="event.stopPropagation(); inkOpenFor(this.dataset.id)" title="この問題の手書きノートを開く">✍️ ノート ${n || ''}</button>`;
}

// ---------------- 今の問題 ----------------
let _inkFixed = null; // カードの一覧から開いたときのカード
function inkCurrentCard() {
  if (_inkFixed) return _inkFixed;
  if (typeof lookCurrentCard === 'function') return lookCurrentCard();
  return null;
}
function inkKeyOf(card) {
  if (!card) return '';
  if (card.id) return String(card.id);
  const q = String(card.question || card.w || '').slice(0, 80);
  return q ? 'q:' + q : '';
}
function inkWordOf(card) { return card ? (typeof lookWordOf === 'function' ? lookWordOf(card) : String(card.question || '')).slice(0, 80) : ''; }
const inkNewNote = () => ({ id: 'ink_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), strokes: [], redo: [], saved: false, dirty: false, made: Date.now() });

// ---------------- 開く・閉じる ----------------
function inkBuild() {
  if (document.getElementById('inkPanel')) return;
  const el = document.createElement('div');
  el.id = 'inkPanel'; el.className = 'ink-panel';
  el.innerHTML = `<div class="ink-bar">
      <span class="ink-group">${INK_COLORS.map(([c, n], i) => `<button type="button" class="ink-color" data-i="${i}" style="--ink:${c}" title="${n}" onclick="inkPickColor(${i})"></button>`).join('')}
        <button type="button" class="chip ink-tool" id="inkEraser" onclick="inkPickEraser()" title="消しゴム">🧽</button>
        <button type="button" class="chip ink-tool" id="inkWidth" onclick="inkCycleWidth()" title="太さ"></button></span>
      <span class="ink-group">
        <button type="button" class="chip ink-tool" onclick="inkUndo()" title="戻す">↶</button>
        <button type="button" class="chip ink-tool" onclick="inkRedo()" title="やり直す">↷</button>
        <button type="button" class="chip ink-tool" onclick="inkClear()" title="このノートを全部消す">🧹</button>
        <button type="button" class="chip ink-tool" id="inkPenOnly" onclick="inkTogglePenOnly()"></button>
        <button type="button" class="chip ink-tool" id="inkZoom" onclick="inkResetView()" title="元の大きさに戻す" style="display:none"></button>
        <button type="button" class="chip ink-tool" onclick="inkToggleTall()" title="ノートの大きさ" id="inkTall"></button>
        <button type="button" class="chip ink-tool" onclick="inkClose()" title="閉じる">✕</button></span>
    </div>
    <div class="ink-bar ink-bar2">
      <span class="ink-group ink-tabs" id="inkTabs"></span>
      <span class="ink-group">
        <span class="hint-small" id="inkState"></span>
        <button type="button" class="chip" id="inkSaveBtn" onclick="inkSaveCurrent()">💾 保存</button>
        <button type="button" class="chip" id="inkDelBtn" onclick="inkDeleteCurrent()" title="保存したこのノートを消す">🗑</button>
        <label class="hint-small ink-auto"><input type="checkbox" id="inkAuto" onchange="inkSetAuto(this.checked)"> 自動保存</label></span>
    </div>
    <div class="ink-paper" id="inkPaper"><canvas id="inkCanvas"></canvas><div class="ink-for hint-small" id="inkFor"></div></div>`;
  document.body.appendChild(el);
  const cv = document.getElementById('inkCanvas');
  cv.addEventListener('pointerdown', inkDown);
  cv.addEventListener('pointermove', inkMove);
  cv.addEventListener('pointerup', inkUp);
  cv.addEventListener('pointercancel', inkUp);
  cv.addEventListener('pointerleave', e => { if (_inkPen && e.pointerType === 'mouse') inkUp(e); });
  // iOS：ペンで書いている間に画面が動かないように
  cv.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  cv.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  if (window.ResizeObserver) { _inkRO = new ResizeObserver(() => inkResize()); _inkRO.observe(document.getElementById('inkPaper')); }
  else window.addEventListener('resize', inkResize);
}
// カードの一覧（長押しのメニュー・「✍️ ノート」）から、そのカードのノートを開く
function inkOpenFor(id) {
  const c = (typeof db !== 'undefined' && db.find(q => q.id === id)) || null; if (!c) return;
  if (_inkOpen) inkClose();
  _inkFixed = c; inkOpen();
}
function inkToggle() { if (_inkOpen) inkClose(); else inkOpen(); }
function inkOpen() {
  if (window.currentOnlineMatch) return;
  inkBuild();
  _inkOpen = true;
  document.body.classList.add('ink-open');
  document.body.classList.toggle('ink-tall', !!_inkPref.tall);
  document.getElementById('inkPanel').classList.add('show');
  inkBlurInput();
  inkSwitchTo(inkCurrentCard(), true);
  inkSyncBtns();
  setTimeout(inkResize, 30);
}
function inkClose() {
  if (!_inkOpen) return;
  inkLeaveCard();
  _inkOpen = false; _inkPen = null; _inkFixed = null; _inkTouches.clear(); _inkGest = null; _inkLock = false;
  document.body.classList.remove('ink-open', 'ink-tall');
  const p = document.getElementById('inkPanel'); if (p) p.classList.remove('show');
  inkSyncBtns();
}
// スマホ・タブレットで入力欄が選ばれているとキーボードが出てノートが隠れるので、開いたとき・問題が変わったときは選ぶのをやめる
function inkBlurInput() {
  try { if (window.matchMedia && matchMedia('(pointer: coarse)').matches) { const a = document.activeElement; if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) setTimeout(() => { try { a.blur(); } catch (e) {} }, 60); } } catch (e) {}
}

// 問題が変わったら呼ぶ（クイズ・暗記テスト）。開いていれば、その問題のノートに切りかえる
function inkOnQuestion() {
  inkSyncBtns();
  if (!_inkOpen) return;
  if (window.currentOnlineMatch) { inkClose(); return; }
  const card = inkCurrentCard();
  if (inkKeyOf(card) === _inkKey) return;
  inkLeaveCard();
  inkSwitchTo(card, false);
  inkBlurInput();
}
// 今のカードを離れる：自動保存がオンなら書いたものを保存。保存しなかったものは、開いている間だけ取っておく
function inkLeaveCard() {
  if (!_inkKey) return;
  const dirty = _inkNotes.filter(n => n.dirty && n.strokes.length);
  if (_inkPref.auto) dirty.forEach(n => inkSaveNote(n));
  else if (dirty.length && typeof showAppToast === 'function') showAppToast('✍️ 保存していないノートは、アプリを開いている間だけ残ります（同じ問題でまた開けます）');
  _inkDrafts[_inkKey] = { notes: _inkNotes, idx: _inkIdx };
}
async function inkSwitchTo(card, opening) {
  const key = inkKeyOf(card);
  _inkKey = key; _inkWord = inkWordOf(card);
  _inkView = { s: 1, x: 0, y: 0 };
  document.getElementById('inkFor').textContent = key ? (_inkFixed ? '✍️ ' + _inkWord.slice(0, 40) : '') : '（この画面ではノートを保存できません）';
  const d = key && _inkDrafts[key];
  if (d) { _inkNotes = d.notes; _inkIdx = Math.min(d.idx, d.notes.length - 1); inkRenderAll(); return; }
  _inkNotes = [inkNewNote()]; _inkIdx = 0; inkRenderAll();
  if (!key) return;
  const saved = await inkLoadCard(key);
  if (_inkKey !== key) return; // 待っている間に問題が変わった
  const draft = _inkNotes[_inkNotes.length - 1];
  _inkNotes = saved.map(r => ({ id: r.id, strokes: r.strokes || [], redo: [], saved: true, dirty: false, made: r.made || r.at })).concat([draft]);
  inkSetCount(key, saved.length);
  // 新しい白紙を開いておく（前のノートは上の番号から見られる）
  _inkIdx = _inkNotes.length - 1;
  inkRenderAll(); inkSyncBtns();
}

// ---------------- 道具 ----------------
function inkPickColor(i) { _inkPref.color = i; _inkPref.eraser = false; inkSavePref(); inkRenderBar(); }
function inkPickEraser() { _inkPref.eraser = !_inkPref.eraser; inkSavePref(); inkRenderBar(); }
function inkCycleWidth() { _inkPref.width = (_inkPref.width + 1) % INK_WIDTHS.length; inkSavePref(); inkRenderBar(); }
function inkTogglePenOnly() { _inkPref.penOnly = !_inkPref.penOnly; inkSavePref(); inkRenderBar(); if (typeof showAppToast === 'function') showAppToast(_inkPref.penOnly ? '✏️ ペンだけで書きます（指では書きません）' : '✋ 指でも書けます'); }
function inkToggleTall() { _inkPref.tall = !_inkPref.tall; inkSavePref(); document.body.classList.toggle('ink-tall', _inkPref.tall); inkRenderBar(); setTimeout(inkResize, 30); }
function inkSetAuto(on) { _inkPref.auto = !!on; inkSavePref(); }
function inkCur() { return _inkNotes[_inkIdx]; }
function inkChanged(n) { n.dirty = true; inkRenderState(); }
function inkUndo() { const n = inkCur(); if (!n || !n.strokes.length) return; n.redo.push(n.strokes.pop()); inkChanged(n); inkRedraw(); }
function inkRedo() { const n = inkCur(); if (!n || !n.redo.length) return; n.strokes.push(n.redo.pop()); inkChanged(n); inkRedraw(); }
function inkClear() { const n = inkCur(); if (!n || !n.strokes.length) return; n.redo = n.strokes.slice().reverse(); n.strokes = []; inkChanged(n); inkRedraw(); }
function inkNew() { _inkNotes.push(inkNewNote()); _inkIdx = _inkNotes.length - 1; inkRenderAll(); }
function inkGo(i) { if (i < 0 || i >= _inkNotes.length) return; _inkIdx = i; inkRenderAll(); }

async function inkSaveNote(n) {
  if (!_inkKey && !n.card) return false;
  n.card = n.card || _inkKey;
  const rec = { id: n.id, card: n.card, w: n.w || _inkWord, strokes: n.strokes, made: n.made, at: Date.now() };
  try {
    if (!n.strokes.length) { if (n.saved) await inkDbDo('readwrite', s => s.delete(n.id)); n.saved = false; }
    else { await inkDbDo('readwrite', s => s.put(rec)); n.saved = true; }
    n.dirty = false;
    const all = await inkLoadCard(n.card); inkSetCount(n.card, all.length);
    return true;
  } catch (e) { if (typeof showAppToast === 'function') showAppToast('⚠️ ノートを保存できませんでした'); return false; }
}
async function inkSaveCurrent() {
  const n = inkCur(); if (!n) return;
  if (!_inkKey) return;
  if (!n.strokes.length && !n.saved) { inkRenderState('何も書いていません'); return; }
  if (await inkSaveNote(n)) { inkRenderAll(); inkSyncBtns(); }
}
async function inkDeleteCurrent() {
  const n = inkCur(); if (!n) return;
  if (n.saved) {
    if (!confirm('保存したこのノートを消しますか？')) return;
    try { await inkDbDo('readwrite', s => s.delete(n.id)); } catch (e) {}
    const all = await inkLoadCard(_inkKey); inkSetCount(_inkKey, all.length);
  } else if (n.strokes.length && !confirm('このノートを消しますか？')) return;
  _inkNotes.splice(_inkIdx, 1);
  if (!_inkNotes.length) _inkNotes.push(inkNewNote());
  _inkIdx = Math.min(_inkIdx, _inkNotes.length - 1);
  inkRenderAll(); inkSyncBtns();
}

// ---------------- 表示 ----------------
function inkRenderAll() { inkRenderBar(); inkRenderTabs(); inkRenderState(); inkRedraw(); }
function inkRenderBar() {
  document.querySelectorAll('#inkPanel .ink-color').forEach(b => b.classList.toggle('on', !_inkPref.eraser && +b.dataset.i === _inkPref.color));
  const e = document.getElementById('inkEraser'); if (e) e.classList.toggle('on', !!_inkPref.eraser);
  const w = document.getElementById('inkWidth'); if (w) w.textContent = '✒️' + INK_WIDTHS[_inkPref.width][1];
  const p = document.getElementById('inkPenOnly'); if (p) { p.textContent = _inkPref.penOnly ? '✏️ペンだけ' : '✋指でも'; p.title = _inkPref.penOnly ? 'いまはペンだけで書きます（押すと指でも書けるように）' : 'いまは指でも書けます（押すとペンだけに）'; p.classList.toggle('on', !!_inkPref.penOnly); }
  const t = document.getElementById('inkTall'); if (t) t.textContent = _inkPref.tall ? '⬇小さく' : '⬆大きく';
  const a = document.getElementById('inkAuto'); if (a) a.checked = !!_inkPref.auto;
}
function inkRenderTabs() {
  const box = document.getElementById('inkTabs'); if (!box) return;
  box.innerHTML = _inkNotes.map((n, i) => `<button type="button" class="chip ink-tab${i === _inkIdx ? ' on' : ''}" onclick="inkGo(${i})" title="${n.saved ? '保存したノート' : '保存していないノート'}">${n.saved ? '💾' : '📝'}${i + 1}${n.dirty && n.saved ? '*' : ''}</button>`).join('')
    + `<button type="button" class="chip ink-tab" onclick="inkNew()" title="この問題に新しいノートを作る">＋</button>`;
}
function inkRenderState(msg) {
  const n = inkCur(), st = document.getElementById('inkState'); if (!st || !n) return;
  st.textContent = msg || (!_inkKey ? '' : n.saved && !n.dirty ? '✅ 保存済み' : n.saved ? '● 変更を保存していません' : n.strokes.length ? '● 保存していません' : '');
  const sb = document.getElementById('inkSaveBtn'); if (sb) sb.style.display = _inkKey ? '' : 'none';
  const del = document.getElementById('inkDelBtn'); if (del) del.style.display = n.saved || n.strokes.length || _inkNotes.length > 1 ? '' : 'none';
  inkRenderTabsLite();
}
function inkRenderTabsLite() {
  document.querySelectorAll('#inkTabs .ink-tab').forEach((b, i) => { const n = _inkNotes[i]; if (n) b.textContent = (n.saved ? '💾' : '📝') + (i + 1) + (n.dirty && n.saved ? '*' : ''); });
}
// ✍️ ボタン：保存したノートがあれば数を出す
function inkSyncBtns() {
  const c = inkCurrentCard(), key = inkKeyOf(c), n = key ? (inkCounts()[key] || 0) : 0;
  document.querySelectorAll('.ink-btn').forEach(b => { b.textContent = n ? '✍️' + n : '✍️'; b.classList.toggle('on', _inkOpen); b.style.display = window.currentOnlineMatch ? 'none' : ''; });
}

// ---------------- 描く ----------------
function inkCtx() { const cv = document.getElementById('inkCanvas'); return cv ? cv.getContext('2d') : null; }
function inkResize() {
  const paper = document.getElementById('inkPaper'), cv = document.getElementById('inkCanvas'); if (!paper || !cv || !_inkOpen) return;
  const w = paper.clientWidth, h = paper.clientHeight; if (w < 10 || h < 10) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (cv.width === Math.round(w * dpr) && cv.height === Math.round(h * dpr)) return;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  _inkW = w;
  inkRedraw();
}
function inkStyle(ctx, s) {
  ctx.globalCompositeOperation = s.e ? 'destination-out' : 'source-over';
  ctx.strokeStyle = s.e ? '#000' : s.c; ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = Math.max(1, s.w * _inkW * (s.e ? 3 : 1));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
}
function inkDrawStroke(ctx, s) {
  const p = s.p, W = _inkW; if (!p || p.length < 2) return;
  inkStyle(ctx, s);
  if (p.length === 2) { ctx.beginPath(); ctx.arc(p[0] * W, p[1] * W, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); return; }
  ctx.beginPath(); ctx.moveTo(p[0] * W, p[1] * W);
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
    ctx.quadraticCurveTo(p[i] * W, p[i + 1] * W, mx * W, my * W);
  }
  ctx.lineTo(p[p.length - 2] * W, p[p.length - 1] * W);
  ctx.stroke();
}
// 見ている範囲（2本指でズーム・移動）：画面の点 = 紙の点 × s + (x, y)
let _inkView = { s: 1, x: 0, y: 0 }, _inkTouches = new Map(), _inkGest = null, _inkLock = false, _inkLastTap = 0, _inkRaf = 0;
function inkApplyView(ctx) { const cv = document.getElementById('inkCanvas'); const dpr = _inkW ? cv.width / _inkW : 1, v = _inkView; ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * v.x, dpr * v.y); }
function inkRedraw() {
  const cv = document.getElementById('inkCanvas'), ctx = inkCtx(); if (!cv || !ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, cv.width, cv.height);
  inkApplyView(ctx);
  const n = inkCur(); if (n) n.strokes.forEach(s => inkDrawStroke(ctx, s));
  if (_inkPen && _inkPen.s) inkDrawStroke(ctx, _inkPen.s);
  inkRenderZoom();
}
function inkRedrawSoon() { if (_inkRaf) return; _inkRaf = requestAnimationFrame(() => { _inkRaf = 0; inkRedraw(); }); }
function inkRenderZoom() {
  const b = document.getElementById('inkZoom'); if (!b) return;
  const v = _inkView, moved = Math.abs(v.s - 1) > 0.01 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1;
  b.style.display = moved ? '' : 'none'; b.textContent = '🔍' + Math.round(v.s * 100) + '%';
}
function inkResetView() { _inkView = { s: 1, x: 0, y: 0 }; inkRedraw(); }
function inkLocal(e) { const r = document.getElementById('inkCanvas').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function inkPointOf(ev) {
  const [lx, ly] = inkLocal(ev), v = _inkView;
  return [+(((lx - v.x) / v.s / _inkW).toFixed(5)), +(((ly - v.y) / v.s / _inkW).toFixed(5))];
}
// 2本指：つまむとズーム・動かすと移動
function inkGestStart() {
  const pts = [..._inkTouches.values()];
  const mid = pts.length > 1 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
  const dist = pts.length > 1 ? Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) : 0;
  _inkGest = { n: pts.length, mid, dist, v: Object.assign({}, _inkView), t: _inkGest && _inkGest.n === 2 && pts.length === 2 ? _inkGest.t : Date.now(), moved: _inkGest ? _inkGest.moved : false };
}
function inkGestMove() {
  const g = _inkGest; if (!g) return;
  const pts = [..._inkTouches.values()]; if (pts.length !== g.n) { inkGestStart(); return; }
  const mid = pts.length > 1 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
  let sc = g.v.s;
  if (pts.length > 1 && g.dist > 10) sc = Math.min(6, Math.max(0.4, g.v.s * Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) / g.dist));
  const px = (g.mid[0] - g.v.x) / g.v.s, py = (g.mid[1] - g.v.y) / g.v.s;
  _inkView = { s: sc, x: mid[0] - px * sc, y: mid[1] - py * sc };
  if (Math.hypot(mid[0] - g.mid[0], mid[1] - g.mid[1]) > 12 || Math.abs(sc / g.v.s - 1) > 0.06) g.moved = true;
  inkRedrawSoon();
}
function inkTouchDown(e) {
  if (_inkPen && !_inkPen.touch) return true; // ペンで書いている間の指・手のひらは使わない
  _inkTouches.set(e.pointerId, inkLocal(e));
  try { document.getElementById('inkCanvas').setPointerCapture(e.pointerId); } catch (err) {}
  if (_inkTouches.size >= 2) {
    // 2本目の指：書きかけの指の線は取り消して、ズーム・移動にする
    if (_inkPen && _inkPen.touch) { _inkPen = null; inkRedraw(); }
    _inkLock = true; _inkGest = null; inkGestStart();
    return true;
  }
  return !!_inkPref.penOnly; // ペンだけのときの1本指は何もしない（手のひらを置いても動かない）
}
function inkTouchUp(e) {
  if (!_inkTouches.has(e.pointerId)) return false;
  const was = _inkTouches.size;
  _inkTouches.delete(e.pointerId);
  const g = _inkGest;
  if (was === 2 && g && g.n === 2) {
    // 2本指で軽くたたいた → 2回続けたら、書いたものを1つ取り消す（【0.04.92】前は元の大きさに戻していた）
    if (!g.moved && Date.now() - g.t < 350) { const now = Date.now(); if (now - _inkLastTap < 500) { _inkLastTap = 0; inkUndo(); } else _inkLastTap = now; }
  }
  if (_inkTouches.size) { _inkGest = null; inkGestStart(); if (_inkGest) _inkGest.moved = true; }
  else { _inkGest = null; _inkLock = false; }
  return true;
}
function inkDown(e) {
  if (!_inkW) inkResize();
  if (e.pointerType === 'pen' && !_inkPref.penOnly) {
    // ペンを見つけたら、ペンだけで書くようにする（手のひらや指で線が出ないように）
    _inkPref.penOnly = true; inkSavePref(); inkRenderBar();
    if (typeof showAppToast === 'function') showAppToast('✏️ ペンを見つけたので、ペンだけで書くようにしました（指は動かす・2本指でズーム。「✏️ペンだけ」を押すと指でも書けます）');
  }
  if (e.pointerType === 'touch') { if (inkTouchDown(e)) { e.preventDefault(); return; } if (_inkLock) return; }
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (_inkPen) return;
  if (e.pointerType === 'pen' && _inkTouches.size) { _inkTouches.clear(); _inkGest = null; _inkLock = false; } // ペンを置いたら、触れている手のひらは忘れる
  const n = inkCur(); if (!n) return;
  e.preventDefault();
  try { document.getElementById('inkCanvas').setPointerCapture(e.pointerId); } catch (err) {}
  const s = { c: INK_COLORS[_inkPref.color][0], w: INK_WIDTHS[_inkPref.width][0] / _inkView.s, p: inkPointOf(e) };
  if (_inkPref.eraser) s.e = 1;
  _inkPen = { id: e.pointerId, s, n, touch: e.pointerType === 'touch' };
  const ctx = inkCtx(); if (ctx) { inkApplyView(ctx); inkDrawStroke(ctx, s); }
}
function inkMove(e) {
  if (e.pointerType === 'touch' && _inkTouches.has(e.pointerId)) {
    _inkTouches.set(e.pointerId, inkLocal(e));
    if (_inkLock) { e.preventDefault(); inkGestMove(); return; }
  }
  if (!_inkPen || e.pointerId !== _inkPen.id) return;
  e.preventDefault();
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  const list = evs && evs.length ? evs : [e];
  const p = _inkPen.s.p, ctx = inkCtx(); if (!ctx) return;
  const W = _inkW;
  inkApplyView(ctx); inkStyle(ctx, _inkPen.s);
  ctx.beginPath(); ctx.moveTo(p[p.length - 2] * W, p[p.length - 1] * W);
  list.forEach(ev => {
    const [x, y] = inkPointOf(ev);
    const lx = p[p.length - 2], ly = p[p.length - 1];
    if (Math.abs(x - lx) + Math.abs(y - ly) < 0.0015 / _inkView.s) return;
    p.push(x, y); ctx.lineTo(x * W, y * W);
  });
  ctx.stroke();
}
function inkUp(e) {
  if (e && e.pointerType === 'touch' && inkTouchUp(e) && !(_inkPen && e.pointerId === _inkPen.id)) return;
  if (!_inkPen || (e && e.pointerId !== _inkPen.id)) return;
  const { s, n } = _inkPen; _inkPen = null;
  n.strokes.push(s); n.redo = [];
  inkChanged(n);
  if (s.p.length > 4) inkRedraw(); // なめらかな線で描き直す
}
