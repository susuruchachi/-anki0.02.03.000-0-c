// ================================================================
// ★【0.03.24】📝 暗記テスト（AI）
// 単語帳を「グループ（フォルダー）ごとに、全部の意味を答える → 間違えたらその場で言い直し →
// グループの最後に、そのグループで間違えた単語の復習と Check!（Review Test）→ 全部〇になるまで周回」で仕上げるテスト。
// 試作の「鉄壁 暗記テスト」（テキストを貼って使う HTML）を、すするanki のカード・フォルダー・AI 呼び出しで動くようにしたもの。
//  ・グループ＝カードが入っているフォルダー（選んだフォルダーの下を、ツリーの順に）
//  ・単語＝ふつうのカード（例文・自己申告は出さない）
//  ・Check!＝選択肢つきのテストのカード（Review Test フォルダーなど。上のフォルダーのグループの最後に出す）
//  ・意味：答えの品詞タグ（(他動詞) など）と、全角スペース・読点で並べた訳。ほぼ同じ意味の訳は AI がまとめる（どれか1つ答えればよい）
//  ・成績：各周の1回目の答えだけを、いつものレベルに反映する（言い直し・復習の分は数えない）
// ================================================================
const DRILL_KEY = 'susuru_anki_drill';
let DG = [], DS = {}, DQ = [], dcur = null, dst = {}, dlock = false, DI = {}, DCK = {}, DP = {};
let DH = [], dView = null; // ★【0.03.64】解いた問題の解説の履歴と、見返している位置（null は今の問題）
const dE = s => markHTML(escapeHtml(String(s == null ? '' : s))); // ★【0.03.97】~~取り消し線~~・++下線++ も表示
const dShuffle = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(x => x[1]);
const dOrd = s => s.it ? s.it.o : s.ck.o;
const dKey = s => s.it ? s.it.id : 'c:' + s.ck.key;

// ---------------- カードからグループを作る ----------------
function drillIsWordCard(q) {
  return !q.kind && !(Array.isArray(q.choices) && q.choices.length) && !!String(q.question || '').trim() && drillTextOf(q.answer).trim() !== '';
}
// ★【0.04.38】問題・答えに漢文の図・構造式があるカードも出す。答えは図の外の文字で書いて判定し、読み上げも図の外の文字だけ
//  （図だけの答えは文字で書けないので、今まで通り出さない）。図は問題の中・答えの下に描く
function drillHasRich(t) { return typeof hasRichBlock === 'function' && hasRichBlock(t); }
function drillTextOf(t) { return drillHasRich(t) ? richStripBlocks(t) : String(t == null ? '' : t); }
function drillWordHTML(it) { const q = it && it.card ? it.card.question : ''; return drillHasRich(q) ? richTextHTML(q) : dE(it ? it.w : ''); }
function drillFigHTML(card) { return card && drillHasRich(card.answer) ? richBlocksHTML(card.answer) : ''; }
// 熟語・チャンク（communicate with A など）か。★【0.03.47】元の試作と同じく、暗記テストにも出す（週間プランのチャンツにも入る）
function drillIsPhraseCard(q) {
  const w = String(q.question || '').trim();
  if (/^[\x00-\x7F’]+$/.test(w) && /\s/.test(w)) return true; // 英語の2語以上
  const st = parseStructuredAnswer(q.answer);
  return !!(st && st.every(s => /熟語|成句|チャンク|句動詞|^句$/.test(s.label)));
}
function drillIsCheckCard(q) { return q.kind === 'test' || (Array.isArray(q.choices) && q.choices.length >= 2 && q.kind !== 'cloze'); }
function drillBuild(cat) {
  const order = getSortedCategoriesForMenu();
  const inScope = cat ? new Set(getAllSubcategories(cat)) : null;
  const cats = order.filter(c => !inScope || inScope.has(c));
  const byCat = {};
  db.forEach(q => { (byCat[q.category] = byCat[q.category] || []).push(q); });
  DG = []; let o = 0;
  const groupOf = {};
  // ★【0.03.30】「上のフォルダーから出題するときは出さない」フォルダーの単語は出さない（選んだフォルダーそのものは出す）。
  //  Check!（選択肢つきのテスト）は、グループの最後の確認として、そのフォルダーからも出す
  const skipped = c => { for (let x = c; x && x !== cat; x = getCategoryParent(x)) { if (isCatSkipped(x)) return true; } return false; };
  cats.forEach(c => {
    const cards = sortCardsByNumber((byCat[c] || []).slice());
    const words = skipped(c) ? [] : cards.filter(drillIsWordCard), checks = cards.filter(drillIsCheckCard);
    let g = null;
    if (words.length) { g = { name: c, items: [], checks: [], intro: (byCat[c] || []).filter(q => q.kind === 'intro').map(q => String(q.answer || '').trim())[0] || '' }; DG.push(g); }
    else if (checks.length) {
      // テストだけのフォルダー（Review Test など）は、上のフォルダーのグループの最後に出す
      let p = getCategoryParent(c);
      while (p && !groupOf[p] && (!inScope || inScope.has(p))) p = getCategoryParent(p);
      g = p && groupOf[p] ? groupOf[p] : null;
      if (!g) { g = { name: c, items: [], checks: [] }; DG.push(g); }
    }
    if (!g) return;
    groupOf[c] = g;
    // ★【0.04.00】「名　進歩　自　進歩する」のような品詞1文字の答えは、はじめから (名詞)進歩/(自動詞)… の形にしておく（AI への指示・表示も同じ形に）
    words.forEach(q => { const a = drillTextOf(q.answer), w = drillTextOf(q.question) || (typeof richTextToSpeech === 'function' ? richTextToSpeech(q.question) : q.question); g.items.push({ id: q.id, w, m: (typeof posAbbrevAnswer === 'function' && posAbbrevAnswer(a)) || a, card: q, o: o++ }); });
    checks.forEach(q => g.checks.push(q));
  });
  DI = {}; DCK = {};
  DG.forEach((g, gi) => {
    const last = g.items.length ? g.items[g.items.length - 1].o : o;
    g.chk = g.checks.map((q, i) => ({ key: q.id, q: q.question, ans: q.answer, choices: Array.isArray(q.choices) ? q.choices : null, card: q, o: last + 0.5 + i / 1000 }));
    g.items.forEach(x => { DI[x.id] = x; x.gi = gi; });
    g.chk.forEach(c => { DCK[c.key] = c; c.gi = gi; });
  });
}

// ---------------- 意味・品詞 ----------------
function drillSegs(it) { return parseStructuredAnswer(it.m) || [{ label: '', text: it.m }]; }
function drillPos(label) {
  const l = String(label || '');
  if (/自動詞/.test(l)) return '自'; if (/他動詞/.test(l)) return '他'; if (/名詞/.test(l)) return '名';
  if (/形容詞/.test(l)) return '形'; if (/副詞/.test(l)) return '副'; if (/熟語|成句|句/.test(l)) return '句';
  if (/動詞/.test(l)) return '動'; return '';
}
function drillAttr(it) { return [...new Set(drillSegs(it).map(s => (String(s.label).match(/自動詞|他動詞/) || [''])[0]).filter(Boolean))].join('・'); }
function drillIsVerb(it) { return /自動詞|他動詞/.test(drillAttr(it)) && !drillSegs(it).some(s => /句動詞/.test(s.label)); }
// 答えを「覚える意味」に分ける：{ p: 品詞, t: 訳（ほぼ同じ意味の言い換えは「，」でつなぐ）, c: 品詞のまとまりの番号 }
function drillSenses(it) {
  const out = [];
  drillSegs(it).forEach((seg, c) => {
    const p = drillPos(seg.label);
    const ch = String(seg.text).replace(/\s*[（(]\s*[=＝↔][^)）]*[)）]/g, '').trim();
    const parts = /[①②③④⑤⑥]/.test(ch) ? ch.split(/[①②③④⑤⑥]/) : drillSplitTop(ch, '；;'); // ★【0.03.69】カッコの中の「；」では分けない
    // ★【0.03.47】元の試作と同じく、①②・；で分けた1つの意味の中に並べた訳は「，」でつないでおき、AI がまとめる（drillGroupSenses）
    // ★【0.03.69】「、」で区切った部分が長い（説明の文。「…が続き、かつ…」など）ときは、区切らずに1つの意味にする
    parts.forEach(x => { x = x.trim(); if (!x) return; let ws = splitAnswerMeanings(x); if (ws.some(w => normalizeStructuredToken(w).length > 15)) ws = splitAnswerMeanings(x.replace(/、/g, '\u0002')).map(w => w.replace(/\u0002/g, '、')); out.push({ p, t: (ws.length ? ws : [x]).join('，'), c }); });
  });
  return out;
}
function drillSplitTop(s, seps) {
  const out = []; let cur = '', d = 0;
  for (const ch of String(s)) { if ('（(「［['.includes(ch)) d++; else if ('）)」］]'.includes(ch)) d = Math.max(0, d - 1); if (d === 0 && seps.includes(ch)) { out.push(cur); cur = ''; continue; } cur += ch; }
  out.push(cur); return out;
}
function drillGetSn(it) { return DP[it.id] || (DP[it.id] = drillGroupSenses(it)); }
// 「，」でつないだ訳を、ニュアンスの違う意味ごとに AI に分けてもらう（元の試作と同じ指示。結果は端末に保存して使い回す）。
//  AI が使えないときは、並べた訳をそれぞれ別の意味として全部答える
const DRILL_SENSE_CACHE = 'susuru_anki_drill_senses_v3';
function drillLoadSenseCache() { try { return JSON.parse(localStorage.getItem(DRILL_SENSE_CACHE) || '{}') || {}; } catch (e) { return {}; } }
function drillSplitAll(b) { return b.flatMap(x => String(x.t).split('，').map(t => ({ p: x.p, c: x.c, t }))); }
// クイズからも使う（暗記テストをしていないときは、この画面だけのまとめ）
const _drillSpQuiz = {};
function drillSpMap() { return DS && DS.sp ? DS.sp : _drillSpQuiz; }
// ★【0.04.70】AI が意味を分けるときに、訳の字を変えたり（称賛 → 賞賛）、落としたり、足したりしていないか。
//  変わっていると、単語帳どおりに答えても単語帳の訳と同じだと分からず、AI の採点に回って×になることがあった
function drillWordsKey(list) { return list.flatMap(t => String(t).split(/[，,]/)).map(w => w.trim()).filter(Boolean).sort().join('|'); }
async function drillGroupSenses(it) {
  if (drillSpMap()[it.id]) return drillSpMap()[it.id];
  const cache = drillLoadSenseCache(), c = cache[it.id];
  const b = drillSenses(it), cm = b.filter(x => /[，,]/.test(x.t));
  // 前の版で「名」「自」を意味の1つとして保存したまとめ・訳の字が単語帳と違うまとめは使わない
  if (c && c.a === it.m && Array.isArray(c.s) && !c.s.some(x => /^(名|他|自|形|副|前|接|動|代|助|句)$/.test(String(x.t || '').trim()))
    && drillWordsKey(c.s.map(x => x.t)) === drillWordsKey(b.map(x => x.t))) return (drillSpMap()[it.id] = c.s);
  if (!cm.length) return (drillSpMap()[it.id] = b);
  if (!drillAiOk()) return (drillSpMap()[it.id] = drillSplitAll(b));
  try {
    const r = await drillAi(`日本語訳の分類。各行の「，」で区切られた訳について、日本語としてニュアンスが異なり別の意味として覚えるべきものは別グループに、ほぼ同義の言い換えは同じグループにする。迷う場合は同じグループにする。\n${cm.map((x, i) => `${i}: ${x.t}`).join('\n')}\nJSONのみ。行ごとのグループ配列を並べる。例：{"r":[[["社交的な"],["愛想のいい"]],[["親しい","親密な"]]]}`);
    let k = 0; const out = [];
    b.forEach(x => {
      if (!cm.includes(x)) { out.push(x); return; }
      const gr = r.r && r.r[k++];
      // 分けた訳の字が、もとの訳とそっくり同じときだけ使う（違えば、分けずにそのまま）
      if (Array.isArray(gr) && gr.length && gr.every(Array.isArray) && drillWordsKey(gr.map(g => g.join('，'))) === drillWordsKey([x.t])) gr.forEach(g => out.push({ p: x.p, c: x.c, t: g.join('，') }));
      else out.push(x);
    });
    drillSpMap()[it.id] = out;
    cache[it.id] = { a: it.m, s: out }; const ks = Object.keys(cache); if (ks.length > 3000) delete cache[ks[0]];
    try { localStorage.setItem(DRILL_SENSE_CACHE, JSON.stringify(cache)); } catch (e) {}
    return out;
  } catch (e) { delete DP[it.id]; return drillSplitAll(b); }
}
// ★【0.03.27】もう答えた意味の言い換え・語形の違い（「意思疎通」のあとの「意思疎通すること」など）か
try { localStorage.removeItem('susuru_anki_drill_senses_v2'); } catch (e) {} // 前の版の AI のまとめ（指示が違う）
const DRILL_ENDINGS_RE = /(すること|させること|されること|すること|させる|される|すること|こと|する|的な|的|な|の|に|だ|である)$/;
function drillStem(w) { let n = normalizeStructuredToken(w); for (let i = 0; i < 2; i++) n = n.replace(DRILL_ENDINGS_RE, ''); return n; }
function drillIsRepeat(v, sn, cv) {
  if (!cv.length) return false;
  const done = cv.flatMap(i => String(sn[i].t).split(/[，,]/)).map(drillStem).filter(w => w.length >= 2);
  const rest = sn.map((x, i) => cv.includes(i) ? [] : String(x.t).split(/[，,]/)).flat().map(drillStem).filter(Boolean);
  const parts = String(v).split(/[、,，\s\u3000・／/]+/).map(drillStem).filter(Boolean);
  if (!parts.length) return false;
  return parts.every(p => !rest.includes(p) && done.some(d => p === d || p.includes(d) || (p.length >= 2 && d.includes(p))));
}
// AI を使わずに分かる答え（単語帳の訳と同じ言葉だけ）。答えた言葉が全部どれかの意味に当たれば、その意味の番号
function drillLocalHits(v, sn) {
  const r = drillPartHits(v, sn);
  return r && !r.unknown.length ? r.hits : null;
}
// ★【0.03.43】答えを区切った語句ごとに、単語帳の訳と同じものはその意味の番号に（hits）、それ以外は unknown に分ける。
//  単語帳の訳と同じ言葉は AI に回さず、必ず〇にする（AI が取り違えて「単語帳に無い」「意味が違う」にすることがあったため）
function drillPartHits(v, sn) {
  const whole = normalizeStructuredToken(v);
  const parts = String(v).split(/[、,，\s　・／/]+/).filter(p => normalizeStructuredToken(p) !== '');
  if (!parts.length) return null;
  // ★【0.03.72】「仮定／婉曲」のように「／」で並べた訳は、どれか1つでもその意味に当たる（クイズと同じ）
  const forms = sn.map(x => new Set([...String(x.t).split(/[，,]/).flatMap(w => [w, ...(/／/.test(w) ? w.split('／') : [])]).flatMap(w => structuredTokenForms(w)), ...structuredTokenForms(String(x.t).replace(/[，,]/g, '、'))]));
  const wi = forms.findIndex(f => f.has(whole)); // 区切りを含む訳（「現在の伝聞、婉曲」など）をそのまま書いたとき
  if (wi >= 0) return { hits: [wi], unknown: [] };
  const hits = [], unknown = [];
  const find = p => { const n = normalizeStructuredToken(p); const i = forms.findIndex(f => f.has(n)); return i >= 0 ? [i] : drillSplitJoined(n, forms); };
  // ★【0.03.69】まず「、」・空白で区切ったまとまりで探し（「体言・連体形に下接し」のように「・」「／」を含む訳があるため）、無ければ「・」「／」でも分ける
  for (const big of String(v).split(/[、,，\s　]+/).filter(p => normalizeStructuredToken(p) !== '')) {
    let is = find(big);
    if (!is) {
      const small = big.split(/[・／/]+/).filter(p => normalizeStructuredToken(p) !== '');
      if (small.length > 1) { const rs = small.map(find); if (rs.every(Boolean)) is = rs.flat(); else { small.forEach((p, k) => { if (rs[k]) rs[k].forEach(x => { if (!hits.includes(x)) hits.push(x); }); else unknown.push(p); }); continue; } }
    }
    if (!is) { unknown.push(big); continue; }
    is.forEach(k => { if (!hits.includes(k)) hits.push(k); });
  }
  return { hits, unknown };
}
// ★【0.03.40】区切らずに続けて書いた答え（「完了存続」）を、単語帳の訳の並びに分ける。分けられなければ null
function drillSplitJoined(n, forms) {
  const all = []; forms.forEach((f, i) => f.forEach(w => { if (w.length >= 2) all.push([w, i]); }));
  const memo = new Map();
  const go = s => {
    if (!s) return [];
    if (memo.has(s)) return memo.get(s);
    let r = null;
    for (const [w, i] of all) { if (s.startsWith(w)) { const rest = go(s.slice(w.length)); if (rest) { r = [i, ...rest]; break; } } }
    memo.set(s, r); return r;
  };
  const r = go(n);
  return r && r.length > 1 ? r : null;
}

// ---------------- AI ----------------
function drillAiOk() { return typeof aiAvailable === 'function' && aiAvailable() && navigator.onLine !== false; }
async function drillAi(p) {
  const t0 = Date.now();
  const text = await aiRequest('あなたは英単語・暗記テストの採点と出題の係です。指示どおりに、JSONだけを出力します。', [{ text: p }], { json: true, maxTokens: 700, timeout: 15000, totalTimeout: 30000 });
  if (dst) { const m = aiModelSince(t0); if (m) dst.aiModels = [...new Set([...(dst.aiModels || []), m])]; } // ★【0.03.79】この問題で答えたモデル
  return parseAiJson(text);
}
function drillBusy() { dlock = true; const a = document.getElementById('drillApp'); if (a) a.insertAdjacentHTML('beforeend', '<p class="hint-small drill-busy">🤖 AI処理中…</p>'); }
function drillErr(e) { dlock = false; drillDraw(); document.getElementById('drillApp').insertAdjacentHTML('beforeend', `<p class="drill-ng">エラー：${dE(e.message || '通信失敗')}。もう一度押してください。</p>`); }

// ---------------- 始める・続きから ----------------
// ★【0.03.29】出題範囲は暗記タブで選ぶ（ホームの出題範囲とは別。初めはホームの範囲）
const DRILL_CAT_KEY = 'susuru_anki_drill_cat';
function drillScopeCategory() {
  try { const c = localStorage.getItem(DRILL_CAT_KEY); if (c !== null) return c === '' || categories.includes(c) ? c : ''; } catch (e) {}
  const p = (selectedScopePath && selectedScopePath.length ? selectedScopePath : lastQuizScopePath) || [];
  const c = p.length && p[0] !== 'all' ? p[p.length - 1] : '';
  return categories.includes(c) ? c : '';
}
function drillSetCategory(c) { try { localStorage.setItem(DRILL_CAT_KEY, c || ''); } catch (e) {} if (!_drillActive) drillHome(); }
// ★【0.03.29】途中経過はフォルダーごとに保存する { フォルダー名（すべては ''）: 状態 }
// ★【0.03.73】途中経過は storage.js の drillProgress に持ち、アカウントで同期する（前はこの端末の localStorage だけ）
function drillLoadAll() {
  // 前の版の保存（この端末だけ）を一度だけ移す
  try {
    let legacy = JSON.parse(localStorage.getItem(DRILL_KEY + '_v2') || 'null');
    const old = JSON.parse(localStorage.getItem(DRILL_KEY) || 'null'); if (old) { legacy = legacy || {}; if (!legacy[old.cat || '']) legacy[old.cat || ''] = old; }
    if (legacy) {
      Object.entries(legacy).forEach(([k, v]) => { if (v && (!drillProgress[k] || (drillProgress[k].at || 0) < (v.at || 0))) drillProgress[k] = Object.assign({ dev: DEVICE_ID }, v); });
      localStorage.removeItem(DRILL_KEY + '_v2'); localStorage.removeItem(DRILL_KEY);
      try { saveData(); } catch (e) {}
    }
  } catch (e) {}
  const all = {};
  Object.entries(drillProgress || {}).forEach(([k, v]) => { if (v && !v.deleted) all[k] = v; });
  return all;
}
function drillStoreAll(all) {
  const now = Date.now();
  Object.keys(drillProgress || {}).forEach(k => { if (!all[k] && drillProgress[k] && !drillProgress[k].deleted) drillProgress[k] = { deleted: true, at: now, dev: DEVICE_ID }; });
  Object.entries(all).forEach(([k, v]) => { drillProgress[k] = v; });
  try { saveData(); } catch (e) {}
}
// ★【0.03.27】暗記テストは専用のタブ。ほかの画面に行っても（一時離脱）、タブに戻るとその問題から続く
let _drillActive = false;
function openDrill() { openPage('pgDrill'); }
function drillOnOpen() { if (_drillActive && dcur) drillDraw(); else drillHome(); if (typeof renderRace === 'function') renderRace(); }
function drillSetActive(on) {
  _drillActive = on;
  document.querySelectorAll('.drill-active-dot').forEach(el => { el.style.display = on ? 'inline-flex' : 'none'; });
  const pw = document.getElementById('drillPlanWrap'); if (pw) pw.style.display = on ? 'none' : ''; // 解いている間はプランを隠す
}
function drillLookCard() { return dcur ? (dcur.it ? dcur.it.card : dcur.ck ? dcur.ck.card : null) : null; } // ★【0.04.82】
function drillPause() { if (dlock) return; drillSave(); openPage('pgHome'); }
function drillHome() {
  dlock = false; drillSetActive(false);
  const all = drillLoadAll();
  const cat = drillScopeCategory();
  const d = all[cat] || null;
  drillBuild(cat);
  const words = DG.reduce((n, g) => n + g.items.length, 0), checks = DG.reduce((n, g) => n + g.chk.length, 0);
  const left = x => (x.Q || []).filter(y => y.t === 'q' || y.t === 'c').length;
  const others = Object.keys(all).filter(k => k !== cat && (k === '' || categories.includes(k)));
  const A = document.getElementById('drillApp');
  // ★【0.03.49】画面を整理：出題範囲（フォルダーのツリーから選ぶ）→ 開始 → 途中経過 → そのほか。説明はたたむ
  A.innerHTML = `<div class="card drill-main"><div class="setting-box-title">🧠 暗記テスト</div>
      <label class="section-label" style="font-weight:500;">🎯 出題範囲</label>
      ${folderPickButtonHTML(cat, 'すべてのフォルダー', 'drillPickScope()', `グループ ${DG.length} ・ 単語 ${words}語 ・ Check! ${checks}問`)}
      ${d ? `<div class="drill-saved"><b>▶️ 途中経過があります</b><div class="hint-small">${d.r}周目 ・ 残り${left(d)}問</div><div class="drill-btns"><button class="btn btn-primary" onclick="drillResume(${jsArg(cat)})">続きから</button><button class="btn btn-secondary" onclick="drillDiscard(${jsArg(cat)})">途中経過を消す</button></div></div>` : ''}
      <button class="btn btn-start" style="margin-top:10px;" onclick="drillStart()" ${words + checks ? '' : 'disabled'}>🚀 ${d ? '最初から始める' : '開始'}</button>
      ${drillAiOk() ? '' : '<div class="drill-warn">⚠️ AI が使えないため、単語帳の訳と同じ言葉だけを正解にします（設定 → 🤖 AI でキーを入れると、言い換えの判定・4択・解説・質問が使えます）</div>'}
      ${others.length ? `<div class="hint-small" style="margin-top:10px;">ほかのフォルダーの途中経過：</div><div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:4px;">${others.map(k => `<button class="chip" onclick="drillSetCategory(${jsArg(k)})">📁 ${dE(k || 'すべて')}（${all[k].r}周目・残り${left(all[k])}）</button>`).join('')}</div>` : ''}
      <div class="drill-sub"><button class="chip" onclick="openCardMode()">🃏 カードモード（めくって覚える）</button> <button class="chip" onclick="vtOpen()">📄 テキストから問題を作る</button></div>
      <details class="drill-howto"><summary>ℹ️ 暗記テストの進み方</summary>
        <div class="hint-small">・グループ（フォルダー）ごとに、単語の<b>全部の意味</b>を答えます（言い換えても意味が変わらない訳は、どれか1つで OK。「完了、存続」「完了存続」のようにまとめて答えても OK）<br>・動詞は、自動詞か他動詞かも聞きます<br>・間違えたら、その場でもう一度出ます。グループの最後に、そのグループで間違えた単語と Check!（Review Test）<br>・1周目で間違えた問題を2周目で…と、全部〇になるまで続けます。2周目はグループの切れ目に導入の文<br>・正解・不正解の回数は、暗記テストだけで数えます（いつものレベル・成績とは別）</div>
      </details>
    </div>`;
}
function drillPickScope() {
  openFolderPicker({ title: '🎯 暗記テストの出題範囲', current: drillScopeCategory(), allLabel: '📚 すべてのフォルダー',
    hint: 'フォルダーを選ぶと、その下のフォルダーもグループとして順に出題します',
    onPick: c => drillSetCategory(c) });
}
function drillDiscard(cat) {
  if (!confirm('このフォルダーの途中経過を消しますか？')) return;
  const all = drillLoadAll(); delete all[cat]; drillStoreAll(all); drillHome();
}
// ★【0.03.44】ネットにつながっていないときは、始める前に確かめる（そのまま続ける／4択で先週・1か月前の範囲の復習）
function drillOfflineGate(go) {
  if (navigator.onLine !== false || !(typeof aiAvailable === 'function' && aiAvailable())) return go();
  const opts = [];
  if (typeof planList === 'function') planList().forEach(p => {
    planUse(p); const i = planWeekIndex(), prev = planWeekFolder(i - 1), month = planWeekFolder(i - 4);
    if (prev) { const cs = planSundayCards(prev); if (cs.length) opts.push({ label: `🔁 4択で先週の範囲（${prev}）を復習（${cs.length}問）`, cards: cs }); }
    if (month) { const cs = planMonthlyCards(month); if (cs.length) opts.push({ label: `🗓️ 4択で1か月前の範囲（${month}）を復習（${cs.length}問）`, cards: cs }); }
  });
  const here = DG.flatMap(g => g.items.map(x => x.card));
  if (here.length) opts.push({ label: `🎯 4択でこの範囲をクイズ（${here.length}問）`, cards: here });
  window._drillOffline = { go, opts };
  drillSetActive(false);
  document.getElementById('drillApp').innerHTML = `<div class="card drill-offline"><div class="setting-box-title">📡 ネットにつながっていません</div>
    <p>ネット接続がないか不安定です。このまま続けると、<b>単語帳の訳と同じ答えだけが正解</b>になり、言い換えの判定・4択・解説・質問も使えません。</p>
    <div class="drill-btns" style="flex-direction:column;"><button class="btn btn-primary" onclick="drillOfflineGo(-1)">このまま続ける</button>
    ${opts.map((o, k) => `<button class="btn btn-secondary" onclick="drillOfflineGo(${k})">${dE(o.label)}</button>`).join('')}
    <button class="btn btn-secondary" onclick="drillHome()">やめる</button></div>
    <div class="hint-small" style="margin-top:6px;">ネットにつながったらお知らせします。</div></div>`;
}
function drillOfflineGo(k) {
  const o = window._drillOffline; window._drillOffline = null; if (!o) return drillHome();
  if (k < 0) return o.go();
  if (typeof planStartQuiz === 'function') planStartQuiz(o.opts[k].cards, false, 'choice');
}
// ネットが切れた・つながったときのお知らせ（暗記テストを解いているとき・暗記タブを開いているとき）
function drillNetNotice(on) {
  const onDrill = _drillActive || ((document.querySelector('.screen.active') || {}).id === 'pgDrill');
  if (!onDrill || !(typeof aiAvailable === 'function' && aiAvailable())) return;
  const msg = on ? '🌐 ネットにつながりました。AI の判定・質問が使えます' : '📡 ネットが切れました。単語帳の訳と同じ答えだけが正解になります';
  if (typeof showAppToast === 'function') showAppToast(msg);
  if (on && document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted' && navigator.serviceWorker) navigator.serviceWorker.ready.then(r => r.showNotification('すするanki', { body: msg, tag: 'net' })).catch(() => {});
  if (on && !_drillActive && document.querySelector('.drill-offline')) drillHome();
}
window.addEventListener('online', () => drillNetNotice(true));
window.addEventListener('offline', () => drillNetNotice(false));
function drillStart() { drillOfflineGate(drillStartNow); }
function drillStartNow() {
  if (!DG.length) return alert('この範囲に単語のカードがありません。');
  const cat = drillScopeCategory();
  const all = drillLoadAll();
  if (all[cat] && !confirm('このフォルダーの途中経過を消して、最初から始めますか？')) return;
  DS = { savedAt: Date.now(), cat, r: 1, gi: 0, miss: new Map(), gm: [], rv: false, hdr: null, ct: {}, sp: {}, rec: {} };
  DQ = []; DH = []; dView = null; drillHistStore(); drillSetActive(true); drillPop();
}
function drillSer(s) { return s.t === 'askN' || s.t === 'loopend' ? { t: s.t } : s.t === 'q' ? { t: 'q', id: s.it.id, retry: s.retry } : s.t === 'c' ? { t: 'c', key: s.ck.key, retry: s.retry } : s.t === 'msg' ? { t: 'msg', h: s.h } : { t: s.t, g: DG.indexOf(s.g) }; }
function drillDe(o) {
  if (o.t === 'q') return DI[o.id] ? { t: 'q', it: DI[o.id], retry: o.retry } : null;
  if (o.t === 'c') return DCK[o.key] ? { t: 'c', ck: DCK[o.key], retry: o.retry } : null;
  if (o.t === 'msg') return o;
  if (o.t === 'askN' || o.t === 'loopend') return { t: o.t };
  return DG[o.g] ? { t: o.t, g: DG[o.g] } : null;
}
function drillSave() {
  if (!DS || DS.r === undefined) return;
  // ★【0.03.73】ほかの端末でこのフォルダーが先に進んでいたら、そちらに切り替えるか聞く（黙って上書きしない）
  const key = DS.cat || '', other = (drillProgress || {})[key];
  if (other && !other.deleted && other.dev && other.dev !== DEVICE_ID && (other.at || 0) > (DS.savedAt || 0) && !DS.askedOther) {
    DS.askedOther = true;
    if (confirm('このフォルダーの暗記テストは、ほかの端末で先に進んでいます。\n\nOK：ほかの端末の続きにする\nキャンセル：この端末の続きのまま（ほかの端末の分は上書き）')) { setTimeout(() => drillResumeNow(key), 0); return; }
  }
  const all = drillLoadAll();
  DS.savedAt = Date.now();
  all[key] = { cat: DS.cat, r: DS.r, gi: DS.gi, rv: DS.rv, gm: DS.gm.map(x => x.id), miss: [...DS.miss.values()].map(drillSer), ct: DS.ct, rec: DS.rec, hard: DS.hard || {}, N: DS.N, st: (DS.stock || []).map(drillSer), il: !!DS.inLoop, fin: !!DS.final, rest: (DS.rest || []).map(drillSer), mx: DS.mx || 0, rt: DS.rt || 0, Q: [dst.ph === 9 ? null : dcur, ...DQ].filter(Boolean).map(drillSer), hg: DS.hdr ? DG.indexOf(DS.hdr) : -1, at: DS.savedAt, dev: DEVICE_ID };
  drillStoreAll(all);
  drillProgSync(false);
}
function drillResume(cat) { drillBuild(cat && categories.includes(cat) ? cat : ''); drillOfflineGate(() => drillResumeNow(cat)); }
function drillResumeNow(cat) {
  try {
    const d = drillLoadAll()[cat || ''];
    if (!d) return drillHome();
    drillBuild(d.cat && categories.includes(d.cat) ? d.cat : '');
    DS = { savedAt: d.at || 0, cat: d.cat || '', r: d.r, gi: d.gi, rv: d.rv, miss: new Map(), gm: (d.gm || []).map(i => DI[i]).filter(Boolean), hdr: d.hg >= 0 ? DG[d.hg] : null, ct: d.ct || {}, sp: {}, rec: d.rec || {}, hard: d.hard || {}, N: d.N, stock: (d.st || []).map(drillDe).filter(Boolean), inLoop: !!d.il, final: !!d.fin, rest: (d.rest || []).map(drillDe).filter(Boolean), mx: d.mx || 0, rt: d.rt || 0 };
    (d.miss || []).map(drillDe).filter(Boolean).forEach(x => DS.miss.set(dKey(x), x));
    DQ = (d.Q || []).map(drillDe).filter(Boolean); DH = drillHistLoad(DS.cat); dView = null;
    drillSetActive(true); drillPop();
  } catch (e) { alert('保存データを読み込めませんでした'); drillHome(); }
}

// ---------------- 出題の順番 ----------------
// ★【0.03.97】2周目以降：この周で初めてまちがえた問題（ストック）が N 問たまったら、新しい出題を止めて、その N 問を全問〇まで復習する
function drillStockLoop() {
  const L = DS.stock || []; DS.stock = []; DS.inLoop = true;
  DQ.unshift({ t: 'msg', h: `【復習ループ】間違えた問題が${L.length}問溜まりました。この${L.length}問を全問正解になるまで復習します。` }, ...L.map(x => x.it ? { t: 'q', it: x.it } : { t: 'c', ck: x.ck }), { t: 'loopend' });
}
function drillSetN() {
  const el = document.getElementById('drillNInput'); const n = Math.max(0, Math.min(99, parseInt(el && el.value, 10) || 0));
  DS.N = n; try { localStorage.setItem(DRILL_N_KEY, String(n)); } catch (e) {}
  drillPop();
}
function drillStockOn() { return DS.r >= 2 && !DS.final && DS.N > 0; }
function drillPop() {
  if (drillStockOn() && !DS.inLoop && (DS.stock || []).length >= DS.N && !(DQ[0] && DQ[0].retry)) drillStockLoop();
  if (!DQ.length) return drillRefill();
  dcur = DQ.shift(); dst = { ans: [], ph: 0 };
  if (dcur.t === 'intro') { DS.hdr = dcur.g; return drillPop(); }
  if (dcur.t === 'loopend') { DS.inLoop = false; return drillPop(); }
  if (dcur.t === 'askN') { drillSave(); return drillDraw(); }
  if (dcur.t === 'gend') {
    // グループの最後：このグループで間違えた単語の復習 → Check!
    const g = dcur.g; DS.rv = true; DS.gi++;
    DQ = [...DS.gm.map(it => ({ t: 'q', it })), ...g.chk.map(ck => ({ t: 'c', ck }))]; DS.gm = [];
    return drillPop();
  }
  if (dcur.t === 'gread') { dst.ph = 'gq'; drillSave(); return drillGread(); }
  if (dcur.t === 'c' && dcur.ck.choices) dst.op = dShuffle(dcur.ck.choices.slice());
  [dcur, ...DQ].filter(x => x.t === 'q').slice(0, 2).forEach(x => drillGetSn(x.it)); // 次の単語の意味のまとめを先に
  drillSave(); drillDraw();
  if (typeof ttsSetShareCard === 'function') ttsSetShareCard(dcur.it ? dcur.it.card : dcur.ck ? dcur.ck.card : null);
  if (drillTtsOn()) { drillSpeakQ(); if (typeof ttsPrefetch === 'function' && (dcur.it || dcur.ck)) ttsPrefetch([drillAText(dcur)]); }
}
function drillRefill() {
  // 周の最後に残ったストックは、N 問未満でも全問〇まで復習してから周を終える
  if (DS.r > 1 && !DS.final && (DS.stock || []).length) { drillStockLoop(); return drillPop(); }
  if (DS.r > 1 || DS.gi >= DG.length) return drillEndRound();
  const g = DG[DS.gi]; DS.rv = false;
  DQ = [{ t: 'intro', g }, ...g.items.map(it => ({ t: 'q', it })), { t: 'gend', g }];
  drillPop();
}
// 周回で残った問題のカードを「苦手」（Lv0）・「しっかり」（Lv-1）にする（意味ごとの成績も）。今より良い評価のときだけ下げる
function drillMarkHard(list, round) {
  const target = round >= 6 ? -1 : round >= 3 ? 0 : null;
  if (target === null) return 0;
  DS.hard = DS.hard || {};
  let n = 0;
  list.forEach(x => {
    const card = x.it ? x.it.card : x.ck ? x.ck.card : null; if (!card) return;
    const m = db.find(q => q.id === card.id); if (!m) return;
    if (DS.hard[m.id] !== undefined && DS.hard[m.id] <= target) return; // もうその評価にした
    const lower = t => { if (!t) return false; if (t.level === -1 && target === 0) return false; if (target === -1) { if (t.level === -1) return false; t.level = -1; t.shikkariStreak = 0; } else { if (t.level <= 0 && !(isGraduated(t))) { if ((t.correct || 0) + (t.incorrect || 0) > 0) return false; } t.level = 0; } t.level5Correct = 0; t.streak = 0; t.incorrect = Math.max(1, t.incorrect || 0); return true; };
    let ch = lower(m);
    if (m.senses && typeof m.senses === 'object') Object.values(m.senses).forEach(sn => { if (lower(sn)) ch = true; });
    DS.hard[m.id] = target;
    if (ch) { touchStats(m); n++; }
  });
  if (n) { try { saveData(); } catch (e) {} }
  return n;
}
// ★【0.03.93】周の終わりに、その周で答えた問題のランクを決める
//  1周目に一発で正解：得意に入りやすい「普通」（Lv2。もっと上ならそのまま）
//  1周目はまちがえたが2周目で正解：「普通」（Lv1。得意・卒業だったものも普通にする）
function drillRateRound(round) {
  if (round > 2) return 0;
  const missIds = new Set([...DS.miss.values()].map(x => (x.it ? x.it.card : x.ck.card).id));
  const ids = Object.keys(DS.rec || {}).filter(k => k.startsWith(round + ':')).map(k => k.slice(String(round).length + 1)).filter(id => !missIds.has(id));
  let n = 0;
  const set = (t, lv) => {
    if (!t) return false;
    if (round === 1) { if (t.level >= 2 || isGraduated(t)) return false; t.level = 2; t.shikkariStreak = 0; t.wrongStreak = 0; return true; }
    if (t.level === 1 || (t.level === 2 && !isGraduated(t))) return false;
    t.level = 1; t.level5Correct = 0; t.shikkariStreak = 0; t.wrongStreak = 0; return true;
  };
  ids.forEach(id => {
    const m = db.find(q => q.id === id); if (!m) return;
    if (DS.hard && DS.hard[id] !== undefined) return;
    let ch = set(m);
    if (m.senses && typeof m.senses === 'object') Object.values(m.senses).forEach(sn => { if (set(sn)) ch = true; });
    if (ch) { touchStats(m); n++; }
  });
  if (n) { try { saveData(); } catch (e) {} }
  return n;
}
// ================================================================
// ★【0.04.08】暗記テストの進み具合をフレンドに見せる（成績共有がオンのとき）
//  susuru_anki_category_scores に mode:'drillprog' で、フォルダーごとに1つ（何周目・何番まで・どのグループ・残り・合格）
// ================================================================
let _dpTimer = null, _dpLast = '';
function drillProgDocId(uid, cat) { return 'drillprog_' + uid + '_' + String(cat || 'all').replace(/[\/\s.#$\[\]]+/g, '_').slice(0, 80); }
function drillProgSync(passed, restN) {
  if (!DS || DS.r === undefined) return;
  const signed = typeof currentUser !== 'undefined' && !!currentUser;
  if (!(signed && typeof raceShareOn === 'function' && raceShareOn()) && typeof isAndroidApp !== 'function') return;
  const items = DG.flatMap(g => g.items), nos = items.map(x => Number(x.card.no)).filter(n => n > 0);
  const n = typeof drillLeftCounts === 'function' && !passed ? drillLeftCounts() : { all: 0, gi: DS.gi };
  const g = DG[Math.max(0, Math.min(DG.length - 1, n.gi >= 0 ? n.gi : DS.gi))];
  const doc = {
    mode: 'drillprog', uid: signed ? currentUser.uid : '', name: signed ? (currentUser.displayName || 'Anonymous') : '', cat: DS.cat || 'すべて',
    r: DS.r, final: !!DS.final, passed: !!passed, rest: passed ? (restN || 0) : 0,
    from: nos.length ? cardNoText(Math.min(...nos)) : '', to: DS.r === 1 ? (DS.mx ? cardNoText(DS.mx) : '') : (nos.length ? cardNoText(Math.max(...nos)) : ''),
    last: nos.length ? cardNoText(Math.max(...nos)) : '', gi: g ? DG.indexOf(g) + 1 : 0, groups: DG.length, group: g ? g.name : '',
    words: items.length, left: n.all || 0, rt: DS.rt || 0, date: getTodayStr(), updatedAt: Date.now()
  };
  // ★【0.04.19】大きいウィジェットに「暗記テストの進み具合」を出すため、この端末にも残す
  try { localStorage.setItem('susuru_widget_drill', JSON.stringify(doc)); } catch (e) {}
  if (!(signed && typeof raceShareOn === 'function' && raceShareOn())) return;
  const key = JSON.stringify(Object.assign({}, doc, { updatedAt: 0 }));
  if (key === _dpLast) return;
  clearTimeout(_dpTimer);
  _dpTimer = setTimeout(() => { _dpLast = key; firestore.collection('susuru_anki_category_scores').doc(drillProgDocId(currentUser.uid, doc.cat)).set(doc).catch(() => { _dpLast = ''; }); }, passed ? 0 : 4000);
}
// 進み具合の文（自分・フレンドの表示に使う）
function drillProgText(d) {
  if (!d) return '';
  if (d.passed) return `✅ 合格（${d.r}周${d.rest ? `・まだ覚えられていない ${d.rest}問` : ''}）`;
  if (d.r === 1) return `1周目・${d.to ? `No.${d.from}〜${d.to} まで` : 'はじめたところ'}${d.last ? `（全体 No.${d.from}〜${d.last}）` : ''}${d.groups > 1 ? `・グループ ${d.gi}/${d.groups}` : ''}`;
  return `${d.r}周目${d.final ? '（最終ループ）' : ''}・残り ${d.left}${d.rt ? `/${d.rt}` : ''}問`;
}
const DRILL_FINAL_MAX = 21, DRILL_N_KEY = 'susuru_anki_drill_n';
// 合格（rest：まだ覚えられていない問題）
function drillPass(rest) {
  const A = document.getElementById('drillApp');
  drillProgSync(true, rest.length);
  { const all = drillLoadAll(); delete all[DS.cat || '']; drillStoreAll(all); }
  drillSetActive(false);
  DH = []; drillHistStore();
  if (typeof planOnDrillPassed === 'function') planOnDrillPassed(DS.cat); // ★【0.03.27】週間プランの「単語」達成
  const row = x => x.it ? `<li>${showsCardNo(x.it.card) ? `No.${dE(cardNoText(x.it.card.no))} ` : ''}<b>${dE(x.it.w)}</b>：${dE(String(x.it.m).replace(/\([^()]*\)/g, ' ').replace(/\//g, '／').trim())}</li>` : `<li>Check!：${dE(x.ck.q)} → <b>${dE(x.ck.ans)}</b></li>`;
  A.innerHTML = `<div class="card"><b>🎉 ${rest.length ? `${DS.r}周目の最終ループを終えました` : `${DS.r}周目で全問〇になりました`}</b><p>【合格】おめでとうございます。</p>
    ${rest.length ? `<div class="drill-rest"><b>【まだ覚えられていない単語】</b>（${rest.length}問）<ul>${rest.map(row).join('')}</ul></div>` : ''}
    <button class="btn btn-secondary" onclick="drillHome()">戻る</button></div>`;
}
function drillEndRound() {
  drillRateRound(DS.r);
  const L = [...DS.miss.values()].sort((a, b) => dOrd(a) - dOrd(b));
  const A = document.getElementById('drillApp');
  // ★【0.03.97】最終ループ（★★の問題をその場で〇になるまで）を終えたら合格。最終ループで出さなかった問題は「まだ覚えられていない単語」に
  if (DS.final) return drillPass(DS.rest || []);
  if (!L.length) return drillPass([]);
  // ★【0.03.97】3周目以降の周の終わりに、残りが21問以下なら最終ループ（★★の問題だけ）
  if (DS.r >= 3 && L.length <= DRILL_FINAL_MAX) {
    drillMarkHard(L, DS.r + 1);
    const two = L.filter(x => x.it && (Number(x.it.card.stars) || 0) >= 2);
    DS.rest = L.filter(x => !two.includes(x));
    if (!two.length) return drillPass(DS.rest);
    DS.r++; DS.final = true; DS.miss = new Map(); DS.stock = []; DS.inLoop = false; DS.rt = two.length;
    DQ = [{ t: 'msg', h: `【最終ループ】残りの間違いが${DRILL_FINAL_MAX}問以下（${L.length}問）になりました。星2つの問題（${two.length}問）を全問正解になるまで復習します。` }, ...two.map(x => ({ t: 'q', it: x.it }))];
    return drillPop();
  }
  const p = DS.r; DS.r++; DS.miss = new Map(); DS.rt = L.length;
  // ★【0.03.92】何周しても間違える問題は、いつもの成績（ランク）にも出す：3周目にも出る問題は「苦手」、5周してもまだ間違える（6周目に出る）問題は「しっかり」
  const marked = drillMarkHard(L, DS.r);
  // ★【0.03.44】2周目は、グループの切れ目ごとに導入の文（AI があればその文からの4択 → 読む）
  const seq = []; let lastG = -1;
  L.forEach(s => {
    const gi = s.it ? s.it.gi : s.ck.gi;
    if (DS.r === 2 && gi !== lastG && DG[gi] && DG[gi].intro) seq.push({ t: 'gread', g: DG[gi] });
    lastG = gi;
    seq.push(s.it ? { t: 'q', it: s.it } : { t: 'c', ck: s.ck });
  });
  if (DS.r === 2 && DS.N === undefined) seq.unshift({ t: 'askN' }); // ★【0.03.97】2周目のはじめに、何問たまったら復習ループに入るか聞く
  DQ = [{ t: 'msg', h: `【${DS.r}周目開始】${p}周目で間違えた${L.length}問の復習に入ります。${marked ? ` （${DS.r >= 6 ? '5周しても覚えられなかった' : '3周目まで残った'}${marked}問を「${DS.r >= 6 ? '🧱 しっかり' : '⚠️ 苦手'}」にしました）` : ''}` }, ...seq];
  drillPop();
}

// ---------------- 導入の文（2周目のグループの切れ目） ----------------
async function drillGread() {
  const g = dcur.g; DS.giq = DS.giq || {};
  if (!drillAiOk()) { dst.ph = 'gr'; return drillDraw(); }
  drillDraw();
  if (!DS.giq[g.name]) {
    try {
      const r = await drillAi(`次の文章（単語帳のグループのはじめの「導入の文」）の内容を確かめる、やさしい4択問題を1問作る。文章に書いてあることだけで答えられ、正解がはっきり1つのもの。問題文・選択肢は日本語で短く。\n文章:\n${g.intro.slice(0, 2500)}\nJSONのみ：{"q":"","options":["","","",""],"answer":0}`);
      if (r && r.q && Array.isArray(r.options) && r.options.length >= 3 && r.options[r.answer] !== undefined) DS.giq[g.name] = { q: String(r.q), options: r.options.map(String), answer: Number(r.answer) };
    } catch (e) {}
  }
  if (dcur.t !== 'gread' || dcur.g !== g) return;
  dst.giq = DS.giq[g.name] || null;
  if (!dst.giq) dst.ph = 'gr';
  drillDraw();
}
function drillGiPick(i) { if (dst.ph !== 'gq' || !dst.giq) return; dst.gpick = i; dst.ph = 'gr'; drillSave(); drillDraw(); }

// ---------------- 読み上げ ----------------
// ★【0.03.28】問題（単語・Check! の問題文）は出たときに、答えは結果の画面で読み上げる。🔊 でもう一度
function drillTtsOn() { try { return localStorage.getItem('susuru_anki_drill_tts') !== 'off'; } catch (e) { return true; } }
function drillToggleTts() { try { localStorage.setItem('susuru_anki_drill_tts', drillTtsOn() ? 'off' : 'on'); } catch (e) {} if (!drillTtsOn()) { if (typeof ttsStopAll === 'function') ttsStopAll(); else if ('speechSynthesis' in window) speechSynthesis.cancel(); } drillDraw(); }
function drillQText(c) { return c.it ? c.it.w : c.ck.q; }
function drillAText(c) {
  if (c.ck) return c.ck.ans;
  const seg = parseStructuredAnswer(c.it.m);
  return seg ? seg.map(x => x.text).join('\n') : c.it.m; // ★【0.04.01】意味ごとに行を分ける（クイズの意味ごとの問題と同じ声を使い回す）
}
function drillSpeakQ() { if (dcur && (dcur.it || dcur.ck) && typeof speakText === 'function') speakText(typeof spoilerSafeSpeech === 'function' ? spoilerSafeSpeech(drillQText(dcur)) : drillQText(dcur)); } // ★【0.03.65】アクセント問題はネタバレしないように
function drillSpeakA() { if (dView !== null && DH[dView]) { if (typeof speakText === 'function') speakText(DH[dView].a); return; } if (dcur && (dcur.it || dcur.ck) && typeof speakText === 'function') speakText(drillAText(dcur)); }

// ---------------- 画面 ----------------
// ★【0.03.67】残りの問題数：今のグループと、周回しているフォルダー全体（1周目は、まだ始めていないグループの単語・Check! も足す）
function drillLeftCounts() {
  const isQ = x => x && (x.t === 'q' || x.t === 'c');
  const cur = isQ(dcur) && dst.ph !== 9 ? 1 : 0;
  let group = DQ.filter(isQ).length + cur;
  let rest = 0, gi = -1;
  if (DS.r === 1) {
    const inGroup = DQ.some(x => x.t === 'gend'); // グループの単語の途中（まだ gend の前）なら今のグループは DS.gi
    gi = inGroup ? DS.gi : DS.gi - 1;
    // グループの最後に出る、間違えた単語の復習と Check! も今のグループの残りに数える
    if (inGroup && DG[gi]) group += DG[gi].chk.length + DS.gm.length;
    for (let k = Math.max(gi + 1, 0); k < DG.length; k++) rest += DG[k].items.length + DG[k].chk.length;
  }
  return { group, all: group + rest, gi };
}
function drillLeftText() {
  const n = drillLeftCounts();
  if (DS.r > 1 || DG.length <= 1) return `${DS.r}周目${DS.final ? '（最終ループ）' : ''} ・ 残り<b>${n.all}</b>問${DS.inLoop ? ' ・ 🔁 復習ループ中' : drillStockOn() ? ` ・ ストック ${(DS.stock || []).length}/${DS.N}` : ''}`;
  const g = DG[n.gi];
  return `${DS.r}周目 ・ 📁 ${g ? `${dE(g.name)}（${n.gi + 1}/${DG.length}）` : 'グループ'} 残り<b>${n.group}</b>問 ・ 🔁 全体 残り<b>${n.all}</b>問`;
}
// ★【0.03.68】解説の履歴はフォルダーごとにこの端末に保存（一時離脱・再読み込みのあとも戻れる）
const DRILL_HIST_KEY = 'susuru_anki_drill_hist', DRILL_HIST_MAX = 60;
function drillHistLoad(cat) { try { const o = JSON.parse(localStorage.getItem(DRILL_HIST_KEY) || '{}') || {}; return Array.isArray(o[cat || '']) ? o[cat || ''] : []; } catch (e) { return []; } }
function drillHistStore() {
  if (!DS || DS.cat === undefined) return;
  try { const o = JSON.parse(localStorage.getItem(DRILL_HIST_KEY) || '{}') || {}; if (DH.length) o[DS.cat || ''] = DH; else delete o[DS.cat || '']; localStorage.setItem(DRILL_HIST_KEY, JSON.stringify(o)); } catch (e) {}
}
function drillHistGo(i) { if (i >= 0 && i <= drillHistLimit()) { dView = i; drillDraw(); const a = document.getElementById('drillApp'); if (a) a.scrollIntoView({ block: 'start' }); } }
// ★【0.03.64】前の問題の解説を見返す。進めるのは、もう解いた問題の解説まで（その先は今の問題に戻る）
function drillHistLimit() { return DH.length - 1 - (dst.ph === 9 ? 1 : 0); }
function drillHistBack() {
  if (dlock) return;
  const lim = drillHistLimit();
  if (dView === null) { if (lim < 0) return; const i = document.getElementById('drillInput'); dst.draft = i ? i.value : ''; dView = lim; }
  else if (dView > 0) dView--;
  drillDraw();
}
function drillHistFwd() { if (dView === null) return; if (dView < drillHistLimit()) dView++; else dView = null; drillDraw(); }
function drillHistClose() { dView = null; drillDraw(); }
function drillHistHTML() {
  const lim = drillHistLimit(), h = DH[dView];
  return `<div class="drill-hist-badge">📜 前の解説を見ています（${dView + 1} / ${lim + 1}問目）</div>${h.html}${h.cid ? drillQaReadOnlyHTML(h.cid) : ''}
    <div class="drill-hist-nav"><button class="btn btn-secondary" style="flex:1;" onclick="drillHistBack()" ${dView > 0 ? '' : 'disabled'}>◀ 前の解説</button>
    ${dView < lim ? '<button class="btn btn-secondary" style="flex:1;" onclick="drillHistFwd()">次の解説 ▶</button>' : ''}
    <button class="btn btn-primary" style="flex:1;" onclick="drillHistClose()">↩ 今の問題に戻る</button></div>
    <details class="drill-hist-list"${dst.histOpen ? ' open' : ''} ontoggle="dst.histOpen = this.open"><summary>📋 解いた問題の一覧から選ぶ（${lim + 1}問）</summary>
      ${DH.slice(0, lim + 1).map((x, i) => ({ x, i })).reverse().map(({ x, i }) => `<button type="button" class="drill-hist-item${i === dView ? ' cur' : ''}" onclick="drillHistGo(${i})"><span class="${x.ok ? 'drill-ok' : 'drill-ng'}">${x.ok ? '〇' : '×'}</span>${x.no ? `<span class="card-no">No.${dE(x.no)}</span>` : ''}<span class="drill-hist-w">${dE(String(x.w || '').slice(0, 60))}</span></button>`).join('')}
    </details>`;
}
// ★【0.03.97】導入の文（うしろの「🗺️ 図（…）」は表にする：1行目が「A→B→C」、続く行が「名前：x → y → z」なら表）
function drillIntroHTML(text) {
  const parts = String(text || '').split(/\n(?=🗺️ 図)/);
  return parts.map((p, i) => {
    if (i === 0 && !p.startsWith('🗺️ 図')) return dE(p.trim()).replace(/\n/g, '<br>');
    return `<div class="drill-fig">${figHTML(p)}</div>`;
  }).join('');
}
function drillDraw() {
  if (dView !== null && !DH[dView]) dView = null;
  if (DS.hdr) { dst.h = `<div class="card drill-group"><b>📁 ${dE(DS.hdr.name)}</b><div class="hint-small">${DS.hdr.items.length}語${DS.hdr.chk.length ? ` ・ Check! ${DS.hdr.chk.length}問` : ''}</div>${DS.hdr.intro && DS.r === 1 ? `<div class="drill-intro hint-small">📖 ${drillIntroHTML(DS.hdr.intro)}</div>` : ''}</div>`; DS.hdr = null; }
  const c = dcur; let b = '';
  const W = it => `${showsCardNo(it.card) ? `<div class="card-no drill-no">No.${dE(cardNoText(it.card.no))}</div>` : ''}<div class="drill-word">${drillWordHTML(it)} <button class="chip" style="vertical-align:middle;" onclick="drillSpeakQ()" title="読み上げる">🔊</button></div>`;
  if (dView !== null) b = drillHistHTML();
  else if (c.t === 'gread') {
    const q = dst.giq, intro = `<div class="drill-intro">${drillIntroHTML(c.g.intro)}</div>`;
    if (dst.ph === 'gq' && !q) b = `<div class="card"><b>📖 ${dE(c.g.name)}：導入の文</b><p class="hint-small">🤖 導入の文から問題を作っています…</p></div>`;
    else if (dst.ph === 'gq') b = `<div class="card"><div class="hint-small">📖 ${dE(c.g.name)}：導入の文から</div><p class="drill-q">${dE(q.q)}</p>${q.options.map((o, i) => `<button class="btn btn-secondary drill-opt" onclick="drillGiPick(${i})">${'①②③④⑤'[i] || ''} ${dE(o)}</button>`).join('')}</div>`;
    else b = `<div class="card">${q && dst.gpick !== undefined ? `<p>【判定】 <b class="${dst.gpick === q.answer ? 'drill-ok' : 'drill-ng'}">${dst.gpick === q.answer ? '〇' : '×'}</b> 正解：${dE(q.options[q.answer])}</p>` : ''}<b>📖 ${dE(c.g.name)}：導入の文を読みましょう</b>${intro}<button class="btn btn-primary" style="margin-top:8px;" onclick="drillPop()">読んだ → 次</button></div>`;
  }
  else if (c.t === 'askN') { let d = 7; try { const v = parseInt(localStorage.getItem(DRILL_N_KEY), 10); if (v >= 0) d = v; } catch (e) {}
    b = `<div class="card"><b>🔁 復習ループ</b><p>間違いが何問たまったら復習ループに入りますか？（数字で入力。0 にすると復習ループなし）</p><input id="drillNInput" type="number" min="0" max="99" inputmode="numeric" class="form-control" value="${d}" onkeydown="if(event.key==='Enter'&&!event.isComposing)drillSetN()"><div class="drill-btns"><button class="btn btn-primary" onclick="drillSetN()">決定</button></div></div>`; }
  else if (c.t === 'msg') b = `<div class="card">${dE(c.h)}<br><button class="btn btn-primary" style="margin-top:8px;" onclick="drillPop()">次</button></div>`;
  else if (dst.ph === 9) b = dst.res + drillQaHTML();
  else if (c.t === 'c' && c.ck.choices) b = `<div class="card"><div class="hint-small">Check!${c.retry ? ' ・ 再出題' : ''}</div><p class="drill-q">${dE(c.ck.q)} <button class="chip" onclick="drillSpeakQ()">🔊</button></p>${dst.op.map((o, i) => `<button class="btn btn-secondary drill-opt" onclick="drillPick(${i})">${'①②③④⑤⑥'[i] || ''} ${dE(o)}</button>`).join('')}<button class="btn btn-secondary drill-opt" onclick="drillDk()">わからない</button></div>`;
  else if (c.t === 'c' || dst.ph === 0) {
    const q = c.t === 'c';
    b = `<div class="card">${q ? `<div class="hint-small">Check!${c.retry ? ' ・ 再出題' : ''}</div><p class="drill-q">${dE(c.ck.q)} <button class="chip" onclick="drillSpeakQ()">🔊</button></p>${/^\d/.test(c.ck.ans) ? '<div class="hint-small">番号で答えてください（複数なら「1,2」のように）</div>' : ''}`
      : `${W(c.it)}<div class="hint-small">${c.retry ? '再出題 ・ ' : ''}<span class="card-stars">${starsText(c.it.card.stars)}</span></div><p>${dst.msg ? dE(dst.msg) : drillAskText(c.it, dst.ans.length > 0)}</p>${dst.cv && dst.cv.length && dst.sn ? `<div class="hint-small">⭕ ${dst.cv.map(i => dE(String(dst.sn[i].t).split('，')[0])).join('、')}　（あと${dst.sn.length - dst.cv.length}つ）</div>` : ''}`}
      <input id="drillInput" class="form-control" autocomplete="off" onkeydown="if(event.key==='Enter'&&!event.isComposing)drillSubmit()">
      <div class="drill-btns"><button class="btn btn-primary" onclick="drillSubmit()">回答</button><button class="btn btn-secondary" onclick="drillDk()">わからない</button></div></div>`;
  }
  else if (dst.ph === 3) { const x = dst.vk[dst.vi]; b = `<div class="card">${W(c.it)}<p>「${dE(x.t.join('，'))}」の意味のとき、自動詞？他動詞？</p><button class="btn btn-secondary drill-opt" onclick="drillAt2(1)">① 自動詞</button><button class="btn btn-secondary drill-opt" onclick="drillAt2(2)">② 他動詞</button></div>`; }
  else if (dst.ph === 1) b = `<div class="card">${W(c.it)}<p>この動詞は次のどれですか？${dst.extra && dst.extra.length ? '<br><b>単語帳に載っている意味についての質問です。</b>' : ''}</p><button class="btn btn-secondary drill-opt" onclick="drillAt(1)">① 自動詞</button><button class="btn btn-secondary drill-opt" onclick="drillAt(2)">② 他動詞</button><button class="btn btn-secondary drill-opt" onclick="drillAt(3)">③ 自動詞・他動詞の両方</button></div>`;
  else if (dst.ph === 2) b = `<div class="card">${W(c.it)}<p>【${dE(dst.z.k)}】この単語の${dE(dst.z.k)}として正しいものを選んでください。</p>${dst.op.map((o, i) => `<button class="btn btn-secondary drill-opt" onclick="drillCh(${i})">${'①②③④'[i]} ${dE(o)}</button>`).join('')}</div>`;
  const A = document.getElementById('drillApp');
  A.innerHTML = `<div class="drill-top"><span class="hint-small">${drillLeftText()}</span><span style="display:flex; gap:6px;">${dView === null && drillHistLimit() >= 0 ? '<button class="chip" onclick="drillHistBack()" title="前の問題の解説に戻る">◀ 前の解説</button>' : ''}<button class="chip" onclick="drillToggleTts()" title="読み上げのオン・オフ">${drillTtsOn() ? '🔊' : '🔇'}</button><button class="chip look-btn" onclick="lookOpen()" title="🔎 調べもの（ネット・自分のカード・メモ）">${typeof lookMemos === 'object' && drillLookCard() && lookMemos[drillLookCard().id] && !lookMemos[drillLookCard().id].deleted && lookMemos[drillLookCard().id].t ? '🔎📝' : '🔎'}</button><button class="chip ink-btn" onclick="inkToggle()" title="✍️ 手書きノート（画面の下半分に書ける）">✍️</button><button class="chip" onclick="drillPause()">⏸ 一時離脱</button><button class="chip" onclick="drillQuit()">🏁 やめる</button></span></div>${dst.h || ''}${b}`;
  if (typeof hydrateRich === 'function') { try { hydrateRich(A); } catch (e) {} } // ★【0.04.38】構造式・長い漢文の段組み
  const i = document.getElementById('drillInput') || document.getElementById('drillQaInput');
  if (i && i.id === 'drillInput' && dst.draft) { i.value = dst.draft; dst.draft = ''; }
  if (i && !(typeof inkIsOpen === 'function' && inkIsOpen() && window.matchMedia && matchMedia('(pointer: coarse)').matches)) i.focus(); // ★【0.04.90】手書きノートを開いている間は、キーボードを出さない
  if (typeof inkOnQuestion === 'function') inkOnQuestion(); // ★【0.04.90】✍️ 手書きノート
}
function drillQuit() { drillSave(); drillHome(); }

// ★【0.03.70】問いかけの文：英語なら「和訳は？」、かなだけの語（古文単語など）は「意味は？」、文法の項目などは「答えは？」
function drillAskText(it, more) {
  const w = String(it.w || '').trim();
  const kind = /^[\x00-\x7F’]+$/.test(w) ? 'en' : /^[\u3040-\u309f\u30a0-\u30ffー・]+$/.test(w) ? 'word' : 'other';
  if (!more) return kind === 'en' ? '和訳は？' : kind === 'word' ? '意味は？' : '答えは？';
  return kind === 'en' ? '他にどのような意味（訳）がありますか？' : kind === 'word' ? '他にどのような意味がありますか？' : '他にも答えることがあります。続けて答えてください。';
}
// ---------------- 単語：和訳 ----------------
function drillSubmit() {
  if (dlock) return;
  const el = document.getElementById('drillInput'); const v = el ? el.value.trim() : ''; if (!v) return;
  if (/^(わから(な|ん)い|分から(な|ん)い|不明|知らない|しらない|パス|pass)$/i.test(v)) return drillDk();
  (dst.given = dst.given || []).push(v); // ★【0.03.88】自分の答えを結果に出す
  if (dcur.t === 'c') return drillChk(v);
  dst.ans.push(v); return drillJudge(v);
}
// ★【0.04.05】意味の答えの採点（暗記テストとクイズの記述で共通）。st = { cv: 答えた意味の番号, at: 言い換えの回数, mn: 自他の言及, extra, alt }
//  返す値：{ status: 'repeat'（もう答えた意味）| 'wrong'（×。tip が理由）| 'more'（ほかの意味も聞く。msg）| 'done'（全部の意味がそろった）}
async function drillJudgeCore(it, sn, st, v) {
  st.cv = st.cv || []; st.at = st.at || {}; st.mn = st.mn || '';
    const local = drillLocalHits(v, sn);
    // もう答えた意味だけをくり返したとき（言い換え・語形の違いを含む）は、×にせずに聞き直す
    if ((local && st.cv.length && local.every(i => st.cv.includes(i))) || (!local && drillIsRepeat(v, sn, st.cv))) {
      return { status: 'repeat' };
    }
    let r;
    const ph = local ? null : drillPartHits(v, sn); // 一部だけ単語帳の訳と同じとき
    const known = ph ? ph.hits.filter(i => !st.cv.includes(i)) : [];
    const ask = ph && ph.unknown.length ? ph.unknown.join('、') : v;
    if (local) r = { hit: local.map(i => ({ i, exact: true })), extra: [], wrong: false, form: false, mention: 'none' };
    else if (!drillAiOk()) r = { hit: [], extra: [], wrong: true, form: false, mention: 'none' };
    else {
      const en = /^[\x00-\x7F’]+$/.test(it.w);
      const rem = sn.map((x, i) => st.cv.includes(i) || known.includes(i) ? '' : `${i}: ${x.p} ${x.t}`).filter(Boolean).join('\n');
      const done = sn.filter((x, i) => st.cv.includes(i) || known.includes(i)).map(x => x.t).join('、') || 'なし';
      r = await drillAi(`${en ? '英単語' : '語句（古文・漢文などを含む）'}「${it.w}」の${en ? '和訳' : '意味'}テストの採点。\n【未回答の正解の意味（番号: 品詞 訳）】\n${rem || 'なし'}\n【回答済みの意味】${done}\n【生徒の最新の回答】「${ask}」${en ? '' : '\n※英単語ではないので、品詞形の判定はしない（form は常に false）。単語帳の訳と同じ言葉は必ず hit（exact=true）にする。'}\n規則:\n- hit: 未回答リストの意味に当たる語句。{i:番号, exact:真偽}。exact=true は、単語帳の訳と同じ語（送り仮名・括弧・「〜」の違いは可）、またはほぼ同義で日本語のニュアンスが変わらない言い換え。exact=false は、意味は合うが単語帳の訳とニュアンスの違う別の言葉（例：単語帳が「社会の」で生徒が「社交的な」）。\n- 品詞形：名=名詞の形（社会、同情 など）、自/他/動=動詞形（〜する、〜を…する、〜に耐える）、形=「〜な」「〜い」「〜の」「〜的な」、副=「〜に」「〜く」「〜と」。意味が合っていても形がズレていれば form=true（hitに入れない）。\n- extra: 回答のうち、リストにも回答済みにも無いが、その英単語の辞書的に正しい意味（品詞は問わない。例：他動詞の「社会化する」）の語句の配列。\n- 厳しく判定する：hit は、未回答リストのその番号の意味そのものを答えているときだけ。回答済みの意味の言い換え・語形を変えたもの（例：回答済み「意思疎通」に対して「意思疎通すること」「意思を通じ合うこと」）を、未回答の別の意味（例：「通信」）に当てはめてはいけない。そういう回答は hit にも extra にも入れず repeat=true にする。迷ったら hit にしない。\n- repeat: 回答が、回答済みの意味をくり返しただけ（言い換え・語形の違いを含む）か。\n- wrong: 上のどれにも当たらない誤った語句が含まれるか。\n- mention: 生徒が自動詞・他動詞に言及したか（none / ji / ta）。\nJSONのみ：{"hit":[{"i":0,"exact":true}],"extra":[],"repeat":false,"wrong":false,"form":false,"mention":"none"}`);
    }
    if (known.length) { r.hit = [...known.map(i => ({ i, exact: true })), ...(Array.isArray(r.hit) ? r.hit : []).filter(h => !known.includes(+h.i))]; r.repeat = false; }
    if (r.repeat && !(Array.isArray(r.hit) && r.hit.length)) return { status: 'repeat' };
    if (r.mention === 'ji' || r.mention === 'ta') { const a = drillAttr(it), j = /自動詞/.test(a), t = /他動詞/.test(a), ex = j && t ? 3 : j ? 1 : 2; st.mn = (r.mention === 'ji' ? 1 : 2) === ex ? 'ok' : 'bad'; }
    const hs = (Array.isArray(r.hit) ? r.hit : []).filter(h => sn[+h.i] && !st.cv.includes(+h.i));
    hs.forEach(h => { const i = +h.i; if (h.exact) { if (!st.cv.includes(i)) st.cv.push(i); } else { st.at[i] = (st.at[i] || 0) + 1; (st.alt = st.alt || []).push({ i, said: ask }); } });
    // 「単語帳に載っていない意味」から、実は単語帳の訳と同じ言葉を除く（AI が取り違えることがあるため）
    if (Array.isArray(r.extra)) r.extra = r.extra.filter(x => String(x || '').trim() && !drillLocalHits(x, sn));
    if (r.extra && r.extra.length) st.extra = [...new Set((st.extra || []).concat(r.extra))];
    const ex = !!(st.extra && st.extra.length), many = Object.values(st.at).some(n => n >= 3);
    const none = !hs.length && !(r.extra && r.extra.length);
    if (r.form || r.wrong || many || none || (st.mn === 'bad' && !ex)) {
      // ★【0.04.31】form：意味は合っていて、品詞（語尾）の形だけがちがう（カードモードでは「もう一度」にする）
      return { status: 'wrong', form: !!r.form && !r.wrong && !many && !none, tip: r.form ? '品詞（語尾）の形が合っていません。' : r.wrong ? (drillAiOk() ? '意味が違います。' : '単語帳の訳と違います（AI が使えないため、言い換えは判定できません）。') : none ? '他の意味を答えられませんでした。' : many ? '単語帳の訳を思い出せませんでした。' : '自動詞・他動詞の言及が違います。' };
    }
    if (st.cv.length < sn.length) {
      return { status: 'more', hs, msg: hs.some(h => !h.exact) ? '意味は合っています。単語帳に載っている訳で答えてください。' : ex && !hs.length ? '辞書的には正しい意味ですが、単語帳には載っていません。単語帳に載っている意味を答えてください。' : '' };
    }
    return { status: 'done', ex };
}
async function drillJudge(v) {
  const it = dcur.it; dst.cv = dst.cv || []; dst.mn = dst.mn || ''; dst.at = dst.at || {}; dst.msg = '';
  drillBusy();
  try {
    dst.sn = dst.sn || await drillGetSn(it);
    const res = await drillJudgeCore(it, dst.sn, dst, v);
    dlock = false;
    if ((res.status === 'repeat' || res.status === 'more') && typeof sfxPlay === 'function') sfxPlay('retry'); // ★【0.04.71】聞き直す：ブッブッ
    if (res.status === 'repeat') { dst.ans.pop(); dst.msg = 'その意味はもう答えました。他の意味を答えてください。'; dst.ph = 0; drillDraw(); return; }
    if (res.status === 'wrong') { dst.tip = res.tip; return drillFin(false); }
    if (res.status === 'more') { dst.msg = res.msg; dst.ph = 0; drillDraw(); return; }
    const ex = res.ex;
    // ★【0.03.47】元の試作と同じく、動詞は「自動詞？他動詞？両方？」→（両方なら）意味ごとに自動詞か他動詞か
    if (drillIsVerb(it) && !(dst.mn === 'ok' && !ex)) { dst.ph = 1; drillDraw(); return; }
    drillQuiz();
  } catch (e) { dst.ans.pop(); drillErr(e); }
}
// 意味は合うが単語帳の訳と違う言葉で答えたとき、そのニュアンスの違いを解説（似た単語があれば、その単語にも注意を残す）
async function drillExpl(it) {
  const seen = {}, al = dst.alt.filter(a => !seen[a.i] && (seen[a.i] = 1));
  const cands = DG[it.gi].items.filter(x => x !== it).map(x => `${x.id}: ${x.w} ${x.m}`).join('\n');
  return Promise.all(al.map(async a => {
    const r = await drillAi(`英単語「${it.w}」の単語帳の訳は「${dst.sn[a.i].t}」。生徒は「${a.said}」と答えた（意味は合っている）。\n同じグループの語:\n${cands}\n次をJSONで出力:\nexp: 単語帳の訳と生徒の言葉のニュアンスの違いを日本語で60字以内で解説。英単語・語名は絶対に書かない。\nlike: 生徒の言葉が単語帳の訳に近い、上記の語のid（なければnull）。\ndiff: ${it.w} とその語の違いを日本語で80字以内で簡潔に（英単語はこの2語のみ使用可）。likeがnullなら空文字。\n{"exp":"","like":null,"diff":""}`);
    if (r.like && DI[r.like] && r.diff) { const t = `【${it.w} との違い】${r.diff}`, l = DS.ct[r.like] = DS.ct[r.like] || []; if (!l.includes(t)) l.push(t); }
    return { said: a.said, exp: r.exp || '' };
  }));
}
function drillDk() {
  if (dlock) return;
  (dst.given = dst.given || []).push('（わからない）');
  if (dcur.t === 'c') drillFin(false, dcur.ck.ans, '');
  else { dst.tip = '「わからない」のため×です。'; drillFin(false); }
}

// ---------------- Check!（Review Test） ----------------
function drillPick(i) { if (dlock) return; (dst.given = dst.given || []).push(dst.op[i]); drillFin(isAnswerCorrect(dst.op[i], dcur.ck.ans), dcur.ck.ans, ''); }
// ★【0.04.05】Check! の答えを AI を使わずに比べる（クイズの記述でも使う）。{ decided: 〇×がもう決まったか, ok }
//  空白・「、」「,」「／」などで区切って並べた答えは、順番を問わない（日本語は空白も区切り。英語は語句の中の空白は区切りにしない）
function drillCheckLocal(v, ans) {
  const n = x => String(x).toLowerCase().replace(/[\s.．。、,，\/／・]/g, '');
  const sp = (x, jp) => String(x).normalize('NFKC').toLowerCase().split(jp ? /[\s、,，\/・]+/ : /\s*[、,，\/]\s*/).map(s => s.replace(/[.．。]+$/, '').trim()).filter(Boolean).sort().join('|');
  if (/^\d\.?(\s*[\/,、\s]\s*\d\.?)*$/.test(ans)) return { decided: true, ok: (String(v).match(/\d/g) || []).sort().join('') === (String(ans).match(/\d/g) || []).sort().join('') };
  if (/^[A-Za-z0-9.,、\s\/'’-]+$/.test(ans)) return { decided: true, ok: sp(v) === sp(ans) || sp(v, true) === sp(ans, true) && !/\s/.test(String(ans).trim()) };
  if (sp(v, true) === sp(ans, true) || n(v) === n(ans) || sp(v) === sp(ans) || isAnswerCorrect(v, ans)) return { decided: true, ok: true };
  return { decided: false, ok: false };
}
async function drillChk(v) {
  const k = dcur.ck, lc = drillCheckLocal(v, k.ans);
  if (lc.decided) return drillFin(lc.ok, k.ans, '');
  if (!drillAiOk()) return drillFin(false, k.ans, '');
  drillBusy();
  try { const r = await drillAi(`問題:${k.q}\n正解:${k.ans}\n生徒の答え:${v}\n正解の中の（ ）は、省略してよい語か言い換え（「根本的（劇的）な変化」なら「根本的な変化」「劇的な変化」どちらも ok）。意味が同じなら ok。順序の違い・表記の軽微な違いは許容。JSONのみ：{"v":"ok|x"}`); dlock = false; drillFin(r.v === 'ok', k.ans, ''); }
  catch (e) { drillErr(e); }
}

// ---------------- 自動詞・他動詞 ----------------
function drillAt(n) {
  if (dlock) return;
  (dst.given = dst.given || []).push('自他：' + ['', '自動詞', '他動詞', '自動詞・他動詞の両方'][n]);
  const a = drillAttr(dcur.it), j = /自動詞/.test(a), t = /他動詞/.test(a), ex = j && t ? 3 : j ? 1 : 2;
  if (n !== ex) { dst.tip = '自動詞・他動詞の属性が違います。'; return drillFin(false); }
  const m = new Map();
  dst.sn.forEach(x => { if (x.p === '自' || x.p === '他') { const o = m.get(x.c) || { p: x.p, t: [] }; o.t.push(x.t); m.set(x.c, o); } });
  dst.vk = [...m.values()];
  if (ex === 3 && new Set(dst.vk.map(x => x.p)).size > 1) { dst.vi = 0; dst.ph = 3; drillDraw(); } else drillQuiz();
}
function drillAt2(n) {
  if (dlock) return;
  const x = dst.vk[dst.vi];
  (dst.given = dst.given || []).push(`「${x.t.join('，')}」：${n === 1 ? '自動詞' : '他動詞'}`);
  if (n !== (x.p === '自' ? 1 : 2)) { dst.tip = `「${x.t.join('，')}」の意味のときは${x.p}動詞です。`; return drillFin(false); }
  dst.vi++; dst.vi < dst.vk.length ? drillDraw() : drillQuiz();
}

// ---------------- 対義語・類義語・ニュアンスの4択 ----------------
// メモ・答えの「↔ 単語」「= 単語」から（語源の「rive = river」や、例として並べた「regular ↔ irregular」は使わない）
// ★【0.03.44】記号の左にある語句（その行の、句読点・カッコのあとから。「X (= Y)」の形なら X）
function drillRelLeft(src, idx) {
  let s = src.slice(0, idx).split('\n').pop().replace(/\s+$/, '');
  if (/[(（]$/.test(s)) s = s.slice(0, -1);
  const l = s.replace(/「[^」]*」/g, '').replace(/^.*[。、；;（(／/:：]/, '').trim();
  return /[A-Za-z]/.test(l) ? l : ''; // 訳（日本語）の中の「（＝treasure）」は見出し語についてのもの
}
const drillSameWord = (a, w) => String(a).trim().toLowerCase() === String(w).trim().toLowerCase();
function drillArrowWords(src, w) {
  const out = []; const re = /[↔⇔]\s*([A-Za-z][A-Za-z \-'.]*[A-Za-z])/g; let m;
  while ((m = re.exec(src))) {
    const left = drillRelLeft(src, m.index), right = m[1].trim();
    // 「normal ↔ abnormal」「↔ abnormal」は normal の対義語。「abnormal ↔ normal」なら左が対義語（abnormal は normal で終わるが別の語）
    if (drillSameWord(right, w)) { const l = (left.match(/([A-Za-z][A-Za-z\-']*)$/) || [])[1]; if (l && !drillSameWord(l, w)) out.push(l); }
    else if (!left || drillSameWord(left, w)) out.push(right);
  }
  return [...new Set(out)];
}
// 類義語：「= 単語」が、その見出し語そのものについてのもの（「by accident (= accidentally)」は by accident の言い換えなので使わない）。
//  見出し語の派生語（accident と accidentally など）は類義語にしない
function drillSynWords(src, w) {
  const out = []; const re = /[=＝≒]\s*([A-Za-z][A-Za-z ,\-']*[A-Za-z])/g; let m;
  const lw = String(w).toLowerCase(), stem = lw.slice(0, Math.max(4, lw.length - 2));
  while ((m = re.exec(src))) {
    const left = drillRelLeft(src, m.index);
    if (left && !drillSameWord(left, w)) continue;
    m[1].split(',').map(x => x.trim()).filter(Boolean).forEach(s => {
      const ls = s.toLowerCase();
      if (ls === lw || ls.startsWith(stem) || lw.startsWith(ls.slice(0, Math.max(4, ls.length - 2)))) return;
      if (!out.includes(s)) out.push(s);
    });
  }
  return out;
}
// メモの文から、問題に使える「特徴」の部分だけを取り出す（参照・導入の印、見出し語を含む文は除く）
function drillNuanceText(s, w) {
  let t = String(s || '').trim();
  t = t.replace(/[（(][^（）()]*(参照|例文|導入|→\s*p\.)[^（）()]*[)）]/g, '');
  t = t.replace(/[（(]?導入より[)）]?[^。]*。?/g, '');
  const lw = String(w || '').toLowerCase();
  t = t.split(/(?<=。)/).filter(x => x.trim() && !(lw && x.toLowerCase().includes(lw))).join('');
  return t.replace(/^★\s*/, '').replace(/[。\s]+$/, '').trim();
}
function drillRelQs(it) {
  const z = [], note = String(it.card.note || ''), src = it.m + '\n' + note;
  const ants = drillArrowWords(src, it.w);
  const ants2 = ants.filter(a => !drillSameWord(a, it.w));
  if (ants2.length) z.push({ k: '対義語', a: ants2[0], all: ants2.join(', ') });
  // ★【0.03.46】元の試作と同じく、補足（メモの1行目）に「比べ・より・に対し・否定的」があればニュアンスの4択
  // ★【0.03.54】「（導入より）…」「（下の例文を参照）」などの書き写しの印は除いてから判断する（「導入より」の「より」で出ていた）
  const n1 = drillNuanceText(note.split('\n')[0], it.w);
  if (n1 && n1.length <= 120 && /比べ|より|に対し|否定的|ニュアンス/.test(n1)) z.push({ k: 'ニュアンス・特徴', a: n1, src: n1 });
  const sy = drillSynWords(src, it.w);
  if (sy.length) z.push({ k: '類義語', a: sy[0], all: sy.join(', ') });
  return z;
}
function drillQuiz() { dst.z0 = drillRelQs(dcur.it); dst.qi = 0; drillNq(); }
// ★【0.03.97】AI が使えないときの4択：不正解は、この範囲のほかの単語（同じグループを先に）や、ほかの単語のニュアンスの説明から選ぶ
function drillLocalWrong(z, it) {
  const nz = x => String(x || '').toLowerCase().replace(/[\s　。、,，.・]/g, '');
  const ok = new Set([z.a, ...String(z.all || '').split(/[,、]/)].map(nz).filter(Boolean));
  const lw = String(it.w).toLowerCase(), hide = t => String(t || '').replace(new RegExp(lw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'この語').trim();
  const pool = [];
  const all = DG.flatMap((g, gi) => g.items.map(x => ({ x, near: gi === it.gi ? 0 : Math.abs(gi - it.gi) })));
  dShuffle(all).sort((a, b) => a.near - b.near).forEach(({ x }) => {
    if (x === it) return;
    if (z.k === 'ニュアンス・特徴') {
      const t = drillNuanceText(String(x.card.note || '').split('\n')[0], x.w);
      if (t && t.length <= 120) pool.push(hide(String(t).replace(new RegExp(String(x.w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'この語')));
    } else if (/^[A-Za-z][A-Za-z \-']*$/.test(x.w) && !drillSameWord(x.w, it.w) && String(x.w).toLowerCase().slice(0, 5) !== lw.slice(0, 5)) pool.push(String(x.w).trim()); // 派生語（conserve と conservation など）は紛らわしいので使わない
  });
  const wrong = [];
  pool.forEach(w => { const n = nz(w); if (n && !ok.has(n) && !wrong.some(y => nz(y) === n) && wrong.length < 3) wrong.push(w); });
  return wrong;
}
async function drillNq() {
  if (dst.qi >= dst.z0.length) return drillFin(true);
  const z = dst.z0[dst.qi], it = dcur.it;
  if (!drillAiOk()) {
    if (z.k === 'ニュアンス・特徴') { const lw = String(it.w).toLowerCase(); z.a = String(z.a).replace(new RegExp(lw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'この語').trim(); }
    const wrong = drillLocalWrong(z, it);
    if (wrong.length < 2) { dst.qi++; return drillNq(); }
    dst.z = z; dst.op = dShuffle([z.a, ...wrong]); dst.ci = dst.op.indexOf(z.a); dst.ph = 2; return drillDraw();
  }
  drillBusy();
  try {
    const nu = z.k === 'ニュアンス・特徴';
    // ★【0.03.54】ニュアンスの問題は、正解の文も AI が書き直す（単語帳の文をそのまま使うと、長さ・言い回し・単語名で答えが分かってしまうため）
    const r = await drillAi(nu
      ? `英単語「${it.w}」（${it.m}）の使い方・ニュアンスを問う4択問題を作れ。単語帳の説明：「${z.src}」\n- right：この説明の要点を、20〜35字の1文で言い直した正解の選択肢。\n- wrong：同じ文体・同じくらいの長さで、紛らわしいが明確に誤りの選択肢を3つ（逆の意味、似た単語の特徴など）。\n- どの選択肢にも、英単語・見出し語・「例文」「導入」「参照」「単語帳」という言葉を書かない。4つの長さをそろえる。\nJSONのみ：{"right":"","wrong":["","",""]}`
      : `英単語「${it.w}」（${it.m}）の「${z.k}」を問う4択問題の不正解選択肢を3つ作れ。正解:「${z.a}」${z.all ? `（${z.all}はいずれも正解なので不正解に含めない）` : ''}。紛らわしいが明確に誤りのもの（類義語と対義語の入れ替え、似た単語の特徴、逆の意味など）で、正解と同じ形式・同程度の長さにする。JSONのみ：{"wrong":["","",""]}`);
    const lw = String(it.w).toLowerCase(), hide = s => String(s || '').replace(new RegExp(lw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'この語').trim();
    if (nu) { const rt = hide(r.right); if (rt && rt.length >= 6) z.a = rt; else z.a = hide(z.a); r.wrong = (r.wrong || []).map(hide); }
    // 正解（と、正解として認めるもの）と同じ選択肢・重なった選択肢は除く
    const nz = x => String(x || '').toLowerCase().replace(/[\s　。、,，.・]/g, '');
    const ok = new Set([z.a, ...String(z.all || '').split(/[,、]/)].map(nz).filter(Boolean));
    const wrong = [];
    (Array.isArray(r.wrong) ? r.wrong : []).forEach(w => { const n = nz(w); if (n && !ok.has(n) && !wrong.some(x => nz(x) === n)) wrong.push(String(w).trim()); });
    dlock = false;
    if (wrong.length < 2) { dst.qi++; return drillNq(); } // 選択肢が作れなかったら、この問題は飛ばす
    dst.z = z; dst.op = dShuffle([z.a, ...wrong.slice(0, 3)]); dst.ci = dst.op.indexOf(z.a); dst.ph = 2; drillDraw();
  } catch (e) {
    // AI がだめなら、単語帳の中から選択肢を作る
    dlock = false; const wrong = drillLocalWrong(z, it);
    if (wrong.length < 2) { dst.qi++; return drillNq(); }
    dst.z = z; dst.op = dShuffle([z.a, ...wrong]); dst.ci = dst.op.indexOf(z.a); dst.ph = 2; drillDraw();
  }
}
function drillCh(i) { if (dlock) return; (dst.given = dst.given || []).push(`${dst.z.k}：${dst.op[i]}`); i === dst.ci ? (dst.qi++, drillNq()) : drillFin(false, `${dst.z.k}：${dst.z.a}`); }

// ---------------- 結果 ----------------
// 各周の1回目の答えだけ、いつものレベルに反映する
// ★【0.03.29】正解・不正解の回数は、暗記テストだけで数える（いつものレベル・成績は動かさない）。各周の1回目の答えだけ
// card.drillStats = { c: 正解, w: 不正解, at: 最後に答えた時刻 }（カードの成績と一緒に同期する）
function drillRecord(card, ok) {
  const k = DS.r + ':' + card.id;
  if (DS.rec[k]) return; DS.rec[k] = 1;
  const m = db.find(q => q.id === card.id); if (!m) return;
  const st = Object.assign({ c: 0, w: 0 }, m.drillStats || {});
  if (ok) st.c++; else st.w++;
  st.at = Date.now();
  if (typeof raceCountDrill === 'function') raceCountDrill(st, ok); // ★【0.03.42】今週の正解数（プランバトル）
  m.drillStats = st;
  touchStats(m); saveData();
  // 学習した記録（ヒートマップ・催促）には入れる。ランキング・フレンドとの比較は暗記テストの分として別に数える
  if (typeof recordDailyLog === 'function') recordDailyLog(ok, { drill: true });
  if (typeof recordCategoryScore === 'function') recordCategoryScore(m.category, ok, 'drill');
  if (typeof raceSync === 'function') raceSync();
}
async function drillFin(ok, ans, tip) {
  if (dst.fl) return; dst.fl = 1;
  if (typeof sfxPlay === 'function') sfxPlay(ok ? 'ok' : 'ng'); // ★【0.04.71】🔔 効果音
  const c = dcur, k = dKey(c);
  drillRecord(c.it ? c.it.card : c.ck.card, ok);
  if (DS.r === 1 && c.it && Number(c.it.card.no) > (DS.mx || 0)) DS.mx = Number(c.it.card.no); // ★【0.04.08】1周目に、どの番号まで進んだか
  if (!ok) {
    if (!DS.miss.has(k)) { DS.miss.set(k, c); if (DS.r === 1 && !DS.rv && c.it) DS.gm.push(c.it); if (drillStockOn() && !DS.inLoop && c.it) (DS.stock = DS.stock || []).push({ t: 'q', it: c.it }); }
    DQ.unshift(c.it ? { t: 'q', it: c.it, retry: true } : { t: 'c', ck: c.ck, retry: true });
  }
  if (c.it && dst.alt && dst.alt.length && drillAiOk()) { drillBusy(); try { dst.ex = await drillExpl(c.it); } catch (e) { dst.ex = []; } dlock = false; }
  let official;
  if (ans) official = dE(ans);
  else { const seg = parseStructuredAnswer(c.it.m); official = (seg ? formatStructuredAnswerHTML(seg) : dE(c.it.m)) + drillFigHTML(c.it.card); }
  const ns = [];
  if (tip !== undefined) { if (tip) ns.push(tip); }
  else { if (dst.tip) ns.push(dst.tip); if (c.it && c.it.card.note) ns.push(c.it.card.note); }
  if (dst.extra && dst.extra.length) ns.push(`「${dst.extra.join('」「')}」は辞書的には正しい意味ですが、単語帳には載っていません。`);
  (dst.ex || []).forEach(x => ns.push(`「${x.said}」について：${x.exp}`));
  ((c.it && DS.ct[c.it.id]) || []).forEach(t => ns.push(t));
  dst.ph = 9;
  if (drillTtsOn()) drillSpeakA();
  const core = `${c.it ? `<div class="drill-word">${drillWordHTML(c.it)}</div>` : `<p class="drill-q">${dE(c.ck.q)}</p>`}
    <p>【判定】 <b class="${ok ? 'drill-ok' : 'drill-ng'}">${ok ? '〇' : '×'}</b>${!ok ? '<span class="hint-small">（あとでもう一度出ます）</span>' : ''}${drillStatsText(c)}</p>
    ${dst.given && dst.given.length ? `<div class="drill-given">【あなたの答え】 ${dst.given.map(dE).join(' ／ ')}</div>` : ''}
    <div>【公式の答え】 <button class="chip" onclick="drillSpeakA()" title="答えを読み上げる">🔊</button> ${official}</div>
    ${ns.length ? `<p>【解説・注意点】<br>${ns.map(dE).join('<br>')}</p>` : ''}
    ${dst.aiModels && dst.aiModels.length ? `<div>${dst.aiModels.map(aiModelTag).join(' ')}</div>` : ''}`;
  // ★【0.03.64】解説の履歴（「◀ 前の解説」で見返す。最大100問）
  DH.push({ html: `<div class="card ${ok ? 'drill-ok-card' : 'drill-ng-card'}">${core}</div>`, a: drillAText(c), w: drillQText(c), ok: !!ok, cid: drillQaCardId(c), no: c.it && showsCardNo(c.it.card) ? cardNoText(c.it.card.no) : '' });
  if (DH.length > DRILL_HIST_MAX) DH.splice(0, DH.length - DRILL_HIST_MAX);
  drillHistStore();
  dView = null;
  dst.res = `<div class="card ${ok ? 'drill-ok-card' : 'drill-ng-card'}">${core}
    <div class="drill-btns"><button class="btn btn-primary" onclick="drillPop()">次</button>${drillTtsOn() && typeof ttsOpenFixDialog === 'function' ? '<button class="btn btn-secondary" onclick="ttsOpenFixDialog([spoilerSafeSpeech(drillQText(dcur)), drillAText(dcur)])">🗣️ 読み方</button>' : ''}${drillAiOk() ? `<button class="btn btn-secondary" onclick="drillQo()">💬 質問する${drillQaList(c).length ? `（前の質問 ${drillQaList(c).length}）` : ''}</button>` : (drillQaList(c).length ? `<button class="btn btn-secondary" onclick="drillQo()">💬 前の質問（${drillQaList(c).length}）</button>` : '')}</div></div>`;
  drillSave(); drillDraw();
}
function drillStatsText(c) {
  const m = db.find(q => q.id === (c.it ? c.it.card.id : c.ck.card.id));
  const st = m && m.drillStats;
  return st ? ` <span class="hint-small">（暗記テスト通算 〇${st.c} ×${st.w}）</span>` : '';
}
// AI に質問する
// ★【0.03.56】質問と答えは単語（カード）ごとにこの端末に保存し、次に同じ単語で質問したときも続きとして聞ける
const DRILL_QA_KEY = 'susuru_anki_drill_qa';
// ★【0.03.91】質問は drillQa（storage.js）に入れて端末間で同期する。前の版でこの端末にだけ保存していた質問は、いちど移す
function drillQaMigrate() {
  try {
    const old = JSON.parse(localStorage.getItem(DRILL_QA_KEY) || 'null'); if (!old) return;
    const add = {}; Object.entries(old).forEach(([id, l]) => { add[id] = (l || []).map((x, i) => Object.assign({}, x, { at: x.at || (1 + i) })); });
    drillQa = mergeDrillQa(drillQa, add); localStorage.removeItem(DRILL_QA_KEY); saveData();
  } catch (e) {}
}
function drillQaCardId(c) { return c ? (c.it ? c.it.card.id : c.ck ? c.ck.card.id : null) : null; }
function drillQaListById(id) { drillQaMigrate(); return id ? ((drillQa || {})[id] || []).filter(x => !x.del) : []; }
function drillQaList(c) { return drillQaListById(drillQaCardId(c)); }
function drillQaSave(c, item) {
  const id = drillQaCardId(c); if (!id) return;
  drillQa = mergeDrillQa(drillQa, { [id]: [Object.assign({}, item, { a: String(item.a || '').slice(0, 1500) })] });
  try { saveData(); } catch (e) {}
}
function drillQaDeleteAt(id, at) {
  if (!id || !confirm('この質問を消しますか？')) return;
  drillQa = mergeDrillQa(drillQa, { [id]: [{ at, del: true, dt: Date.now() }] });
  try { saveData(); } catch (e) {}
  if (_drillActive && dcur && (dcur.it || dcur.ck)) drillDraw();
}
function drillQaDelete(i) { const id = drillQaCardId(dcur), x = drillQaList(dcur)[i]; if (x) drillQaDeleteAt(id, x.at); }
// 前の解説を見返すときの質問（読むだけ）
// ================================================================
// ★【0.04.05】AI への質問を、クイズ（答えのあと）とカード一覧でも見る・続けて聞く（暗記テストと同じ drillQa を使う）
//  大きくなるので、たたんだ状態で出す（押すと開く）
// ================================================================
const _qaOpts = {};
function qaWrapId(prefix, id) { return 'qaWrap_' + prefix + '_' + String(id).replace(/[^A-Za-z0-9_-]/g, '_'); }
function qaPanelHTML(id, prefix, open) {
  const list = drillQaListById(id), ask = drillAiOk();
  if (!list.length && !ask) return '';
  const item = x => `<div class="card drill-qa"><div class="hint-small">Q：${dE(x.q)}${x.at > 1e9 ? `　<span style="opacity:.7">${new Date(x.at).toLocaleDateString('ja-JP')}</span>` : ''}<button class="chip" style="float:right; padding:2px 8px;" onclick="event.stopPropagation(); qaDelete(${jsArg(id)}, ${Number(x.at)}, ${jsArg(prefix)})" title="消す">🗑️</button></div>${linkifyHTML(dE(x.a)).replace(/\n/g, '<br>')}${x.model && typeof aiModelTag === 'function' ? `<div>${aiModelTag(x.model)}</div>` : ''}</div>`;
  return `<details class="qa-panel"${open ? ' open' : ''} onclick="event.stopPropagation()" ontoggle="if(this.open && typeof clearTimeout === 'function' && typeof autoNextTimeout !== 'undefined') clearTimeout(autoNextTimeout)"><summary>💬 AI への質問${list.length ? `（${list.length}件）` : '（まだありません）'}</summary>
    ${list.map(item).join('')}
    ${ask ? `<div class="qa-ask"><input id="${qaWrapId(prefix, id)}_in" class="form-control" placeholder="${list.length ? '続けて質問（前の質問の続きとして答えます）' : 'この問題について質問'}" onfocus="if(typeof autoNextTimeout !== 'undefined') clearTimeout(autoNextTimeout)" onkeydown="if(event.key==='Enter'&&!event.isComposing)qaAsk(${jsArg(id)}, ${jsArg(prefix)})">
      ${list.length ? `<label class="hint-small" style="display:flex; align-items:center; gap:6px; margin-top:6px;"><input type="checkbox" id="${qaWrapId(prefix, id)}_cont" checked>前の質問の続きとして聞く</label>` : ''}
      <button class="btn btn-primary" style="margin-top:6px;" onclick="qaAsk(${jsArg(id)}, ${jsArg(prefix)})">送信</button></div>` : ''}</details>`;
}
// 包んで出す（あとで中身だけ描き直せるように）
function qaPanelWrapHTML(id, prefix) { const h = qaPanelHTML(id, prefix, false); return h ? `<div id="${qaWrapId(prefix, id)}" class="qa-wrap">${h}</div>` : ''; }
function qaRedraw(id, prefix) { const el = document.getElementById(qaWrapId(prefix, id)); if (el) el.innerHTML = qaPanelHTML(id, prefix, true); }
function qaDelete(id, at, prefix) { drillQaDeleteAt(id, at); qaRedraw(id, prefix); }
async function qaAsk(id, prefix) {
  const wid = qaWrapId(prefix, id), inp = document.getElementById(wid + '_in'); const q = inp && inp.value.trim(); if (!q) return;
  const card = db.find(x => x.id === id); if (!card) return;
  const cont = document.getElementById(wid + '_cont');
  const hist = cont && !cont.checked ? [] : drillQaListById(id).slice(-6);
  const histText = hist.length ? `\nこれまでのやりとり（この続きとして答える）:\n${hist.map((x, i) => `Q${i + 1}:${x.q}\nA${i + 1}:${String(x.a).slice(0, 400)}`).join('\n')}\n` : '';
  const ctx = card.kind === 'test' ? `問題:${card.question}／正解:${card.answer}` : `単語・問題:${card.question}／答え:${card.answer}／補足:${card.note || ''}`;
  inp.disabled = true; const btn = inp.parentNode.querySelector('.btn'); if (btn) { btn.disabled = true; btn.textContent = '🤖 考えています…'; }
  try {
    const t0 = Date.now();
    const a = await aiRequest('あなたは暗記の家庭教師です。', [{ text: `${ctx}${histText}\n生徒の${hist.length ? '続けての' : ''}質問:${q}\n簡潔に（200字程度）日本語で答える。` }], { maxTokens: 600, timeout: 20000, totalTimeout: 30000 });
    drillQa = mergeDrillQa(drillQa, { [id]: [{ q, a: cleanAiHintText(String(a).replace(/\*\*|`/g, '')).slice(0, 1500), at: Date.now(), model: typeof aiModelSince === 'function' ? aiModelSince(t0) : '' }] });
    try { saveData(); } catch (e) {}
  } catch (e) { alert('⚠️ 質問できませんでした：' + (e.message || '通信失敗')); }
  qaRedraw(id, prefix);
}
function drillQaReadOnlyHTML(id) {
  const list = drillQaListById(id); if (!list.length) return '';
  return `<details class="card drill-qa-old" open><summary class="hint-small">💬 この問題でした質問（${list.length}件）</summary>${list.map(x => `<div class="card drill-qa"><div class="hint-small">Q：${dE(x.q)}${x.at > 1e9 ? `　<span style="opacity:.7">${new Date(x.at).toLocaleDateString('ja-JP')}</span>` : ''}</div>${linkifyHTML(dE(x.a)).replace(/\n/g, '<br>')}${x.model ? `<div>${aiModelTag(x.model)}</div>` : ''}</div>`).join('')}</details>`;
}
function drillQaHTML() {
  const list = drillQaList(dcur), n0 = dst.qaStart ?? list.length; // この画面より前の質問はたたむ
  const one = (x, i) => `<div class="card drill-qa"><div class="hint-small">Q：${dE(x.q)}${x.at > 1e9 ? `　<span style="opacity:.7">${new Date(x.at).toLocaleDateString('ja-JP')}</span>` : ''}<button class="chip" style="float:right; padding:2px 8px;" onclick="drillQaDelete(${i})" title="消す">🗑️</button></div>${linkifyHTML(dE(x.a)).replace(/\n/g, '<br>')}${x.model ? `<div>${aiModelTag(x.model)}</div>` : ''}</div>`;
  const old = list.slice(0, n0), cur = list.slice(n0);
  return (old.length ? `<details class="card drill-qa-old"${dst.qo || old.length <= 3 ? ' open' : ''}><summary class="hint-small">💬 この${dcur.it ? '単語' : '問題'}の前の質問（${old.length}件）</summary>${old.map((x, i) => one(x, i)).join('')}</details>` : '') +
    cur.map((x, i) => one(x, n0 + i)).join('') +
    (dst.qo && drillAiOk() ? `<div class="card"><input id="drillQaInput" class="form-control" placeholder="${list.length ? '続けて質問（前の質問の続きとして答えます）' : '質問を入力'}" onkeydown="if(event.key==='Enter'&&!event.isComposing)drillAsk()">
      ${list.length ? `<label class="hint-small" style="display:flex; align-items:center; gap:6px; margin-top:6px;"><input type="checkbox" id="drillQaCont" ${dst.qaNew ? '' : 'checked'} onchange="dst.qaNew = !this.checked">前の質問の続きとして聞く</label>` : ''}
      <button class="btn btn-primary" style="margin-top:6px;" onclick="drillAsk()">送信</button></div>` : '');
}
function drillQo() { if (dst.qaStart === undefined) dst.qaStart = drillQaList(dcur).length; dst.qo = !dst.qo; drillDraw(); }
async function drillAsk() {
  if (dlock) return;
  const q = (document.getElementById('drillQaInput') || {}).value; if (!q || !q.trim()) return;
  drillBusy();
  const c = dcur;
  const ctx = c.it ? `単語:${c.it.w}／意味:${c.it.m}／属性:${drillAttr(c.it)}／補足:${c.it.card.note || ''}` : `Check問題:${c.ck.q}／正解:${c.ck.ans}`;
  // 続きとして聞く：この語のこれまでの質問と答え（最近の6件）を一緒に送る
  const hist = dst.qaNew ? [] : drillQaList(c).slice(-6);
  const histText = hist.length ? `\nこれまでのやりとり（この続きとして答える）:\n${hist.map((x, i) => `Q${i + 1}:${x.q}\nA${i + 1}:${String(x.a).slice(0, 400)}`).join('\n')}\n` : '';
  try {
    const t0 = Date.now();
    const a = await aiRequest('あなたは英単語の家庭教師です。', [{ text: `${ctx}${histText}\n生徒の${hist.length ? '続けての' : ''}質問:${q.trim()}\n簡潔に（200字程度）日本語で答える。` }], { maxTokens: 600, timeout: 20000, totalTimeout: 30000 });
    if (dst.qaStart === undefined) dst.qaStart = drillQaList(c).length;
    drillQaSave(c, { q: q.trim(), a: cleanAiHintText(String(a).replace(/\*\*|`/g, '')), at: Date.now(), model: aiModelSince(t0) });
    dst.qo = true; dlock = false; drillDraw(); // 続けて質問できるように入力欄は開いたまま
  } catch (e) { drillErr(e); }
}
