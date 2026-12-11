// ================================================================
// すする学習：⏱ ストップウォッチ・タイマー・ポモドーロ
//  ・計測の「いまの状態」は1つの文書（Firestore susuru_study/{uid}/live/timer）にまとめる。
//    ほかの端末・AIY スピーカーが同じ文書を見て、同じ時計を出す（仕組みは docs/study-aiy-sync.md）
//  ・ログインしていない・「そろえる」をオフにしたときは、この端末の localStorage だけで動く
//  ・時間は「経過0にあたるサーバーの時刻（anchor）」で持つ。1秒ごとに書き込まないので、何台で見ても文書の書き込みは操作したときだけ
// ================================================================
const IDLE = () => ({ v: 1, runId: '', mode: 'stopwatch', status: 'idle', subject: '', memo: '', anchor: 0, elapsed: 0, duration: 0, phase: 'work', round: 1, pomo: null, segStart: 0, rev: 0, by: '' });

const Timer = {
  state: lsGet('study_timer', IDLE()),
  live: false, unsub: null, lastWriteLocal: 0, finishing: false,
  ui: { mode: lsGet('study_timer_mode', 'stopwatch') },

  elapsed(st = this.state) { return st.status === 'running' ? Math.max(0, nowServer() - st.anchor) : (st.elapsed || 0); },
  remaining(st = this.state) { return Math.max(0, (st.duration || 0) - this.elapsed(st)); },

  init() {
    this.bind();
    setInterval(() => this.tick(), 250);
    window.addEventListener('study-auth', () => this.connect());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.tick(); });
    this.render();
  },

  // ---------- ほかの端末とそろえる ----------
  connect() {
    if (this.unsub) { this.unsub(); this.unsub = null; }
    this.live = !!(S.user && Store.settings.liveSync);
    this.renderLiveBadge();
    if (!this.live) return;
    this.unsub = liveRef().onSnapshot({ includeMetadataChanges: false }, snap => {
      const d = snap.exists ? snap.data() : null;
      if (d && d.at && d.by === S.deviceId && this.lastWriteLocal) {
        // 自分の書き込みに付いたサーバーの時刻から、時計のずれを求める（通信の時間の分だけ少しずれるが、1秒より小さい）
        const off = d.at.toMillis() - this.lastWriteLocal; if (Math.abs(off) < 10 * 60000) S.serverOffset = off; this.lastWriteLocal = 0;
      }
      if (d) {
        // 手元が計測中で、クラウドが何もしていない（ログイン前に始めた）ときは、手元の計測をクラウドに乗せる
        if (d.status === 'idle' && this.state.status !== 'idle' && this.state.local) { this.carryUp(); return; }
        const { at, ...rest } = d; this.state = Object.assign(IDLE(), rest); lsSet('study_timer', this.state);
      } else if (this.state.status !== 'idle' && this.state.local) { this.carryUp(); return; }
      if (this.state.mode && this.state.status !== 'idle') this.ui.mode = this.state.mode;
      this.render();
    }, e => { console.warn('live', e); this.live = false; this.renderLiveBadge(e.code === 'permission-denied' ? 'rules' : 'error'); });
  },

  // この端末だけで始めていた計測を、クラウドに乗せる（クラウドが何もしていないときだけ）
  carryUp() { const mine = Object.assign({}, this.state); this.apply(st => (st.status === 'idle' ? mine : null)); },
  // 状態を変える：fn(いまの状態) → 次の状態（null なら何もしない）。そろえているときはトランザクションで（2台が同時に押しても、どちらか1つだけが通る）
  async apply(fn) {
    if (!this.live) {
      const next = fn(JSON.parse(JSON.stringify(this.state)));
      if (!next) return null;
      next.rev = (this.state.rev || 0) + 1; next.by = S.deviceId; next.local = true; this.state = next; lsSet('study_timer', next); this.render(); return next;
    }
    let result = null;
    try {
      await fs.runTransaction(async tx => {
        const snap = await tx.get(liveRef());
        const cur = snap.exists ? Object.assign(IDLE(), snap.data()) : IDLE(); delete cur.at;
        const next = fn(JSON.parse(JSON.stringify(cur)));
        result = next;
        if (!next) return;
        delete next.local; next.rev = (cur.rev || 0) + 1; next.by = S.deviceId;
        this.lastWriteLocal = Date.now();
        tx.set(liveRef(), Object.assign({}, next, { at: firebase.firestore.FieldValue.serverTimestamp() }));
      });
    } catch (e) {
      console.warn(e); toast('⚠️ そろえられませんでした。この端末だけで続けます');
      this.live = false; this.renderLiveBadge('error'); return this.apply(fn);
    }
    return result;
  },

  // ---------- 操作 ----------
  start() {
    const mode = this.ui.mode, subject = $('#tSubject').value, set = Store.settings, now = nowServer();
    const pomo = Object.assign({}, set.pomo);
    return this.apply(st => {
      if (st.status === 'running') return null;
      return Object.assign(IDLE(), {
        runId: uid8(), mode, status: 'running', subject, memo: $('#tMemo').value.trim(), anchor: now, elapsed: 0, segStart: now,
        duration: mode === 'timer' ? Math.round((Number($('#tMinutes').value) || set.timerMin) * 60000) : mode === 'pomodoro' ? pomo.work * 60000 : 0,
        phase: 'work', round: 1, pomo: mode === 'pomodoro' ? pomo : null,
      });
    });
  },
  pause() { const now = nowServer(); return this.apply(st => st.status !== 'running' ? null : Object.assign(st, { status: 'paused', elapsed: now - st.anchor })); },
  resume() { const now = nowServer(); return this.apply(st => st.status !== 'paused' ? null : Object.assign(st, { status: 'running', anchor: now - (st.elapsed || 0), segStart: st.segStart || now })); },
  // やめる：ここまでの集中を記録に入れる（1分未満は入れない）
  async stop(save = true) {
    const now = nowServer(); let rec = null;
    await this.apply(st => {
      if (st.status === 'idle') return null;
      const el = st.status === 'running' ? now - st.anchor : st.elapsed;
      rec = (save && st.phase === 'work' && el >= 60000) ? sessionOf(st, el, now) : null;
      return Object.assign(IDLE(), { mode: st.mode, subject: st.subject });
    });
    if (rec) { Store.upsert(rec); askWhatDid(rec); }
    $('#tMemo').value = '';
  },
  // ポモドーロ：セットのあとの すするanki。押すと計りはじめて、すするanki の「週間プランの続き」を開く
  async ankiGo() {
    const now = nowServer();
    // ★【1.6.1】もう計っているとき（「もう一度開く」）は時計にさわらない（前は anchor を now − 0 に戻して、計った時間が0になっていた）
    await this.apply(st => st.phase !== 'anki' || st.status === 'running' ? null : Object.assign(st, { status: 'running', anchor: now - (st.elapsed || 0), segStart: st.segStart || now }));
    openAnkiPlan();
  },
  // ポモドーロ：いまの段階を飛ばす（anki の段階では「終わった」）
  skipPhase() { return this.finishPhase(true); },

  // 時間になった（タイマー・ポモドーロ）。どの端末が見つけても、記録と次の段階はトランザクションで1回だけ
  async finishPhase(skip = false) {
    if (this.finishing) return; this.finishing = true;
    const now = nowServer(); let rec = null, snap0 = null;
    try {
      await this.apply(st => {
        snap0 = null; rec = null;
        if (st.status === 'idle' || (!skip && (st.status !== 'running' || !st.duration || now - st.anchor < st.duration))) return null;
        const el = Math.min(st.duration || Infinity, st.status === 'running' ? now - st.anchor : (st.elapsed || 0));
        snap0 = { mode: st.mode, phase: st.phase };
        if (st.phase === 'work' && el >= 60000) rec = sessionOf(st, el, now);
        if (st.mode !== 'pomodoro') return Object.assign(IDLE(), { mode: st.mode, subject: st.subject, status: 'done', runId: st.runId, duration: st.duration, elapsed: st.duration });
        const p = st.pomo || Store.settings.pomo;
        if (st.phase === 'work') {
          const long = st.round % (p.rounds || 4) === 0;
          // ★ 1セット（rounds 回）終わったら、すするanki の週間プランの続きをする段階（anki）をはさむ。そのあと長い休けい
          if (long && p.anki !== false) return Object.assign(st, { phase: 'anki', status: 'paused', anchor: 0, elapsed: 0, segStart: 0, duration: 0 });
          return Object.assign(st, { phase: long ? 'long' : 'short', status: 'running', anchor: now, elapsed: 0, segStart: now, duration: (long ? p.long : p.short) * 60000 });
        }
        if (st.phase === 'anki') {
          if (el >= 60000) rec = { id: `t_${st.runId}_${st.round}_anki`, start: st.segStart || (now - el), end: now, ms: Math.round(el), kind: 'anki', subject: 'すするanki', tag: `📅 週間プラン（${Math.ceil(st.round / (p.rounds || 4))}セット目のあと）`, note: '' };
          return Object.assign(st, { phase: 'long', status: 'running', anchor: now, elapsed: 0, segStart: now, duration: p.long * 60000 });
        }
        // 休みが終わったら、次の集中は「始める」を押してから
        return Object.assign(st, { phase: 'work', round: st.round + 1, status: 'paused', anchor: 0, elapsed: 0, segStart: 0, duration: p.work * 60000 });
      });
    } finally { this.finishing = false; }
    if (rec) { Store.upsert(rec); if (rec.kind !== 'anki') askWhatDid(rec); }
    if (snap0 && !skip) { chime(); toast(snap0.mode !== 'pomodoro' ? '⏰ 時間です' : snap0.phase === 'work' ? (this.state.phase === 'anki' ? '🎉 1セット終わり！すするankiの週間プランの続きをしよう' : '🍅 おつかれさま！休けいです') : '🍅 休けいおわり。次の集中をはじめよう', 5000); }
    if (snap0 && skip && snap0.phase === 'anki' && rec) toast(`📒 すするanki ${fmtDur(rec.ms)} を記録しました`);
  },

  tick() {
    const st = this.state;
    if (st.status === 'running' && st.duration && this.elapsed() >= st.duration) this.finishPhase();
    this.renderClock();
  },

  // ---------- 画面 ----------
  bind() {
    $$('#tModes button').forEach(b => b.onclick = () => { if (this.state.status !== 'idle' && this.state.status !== 'done') return toast('いまの計測をやめてから切りかえてください'); this.ui.mode = b.dataset.mode; lsSet('study_timer_mode', this.ui.mode); this.render(); });
    $('#tStart').onclick = () => this.start();
    $('#tPause').onclick = () => this.pause();
    $('#tResume').onclick = () => this.resume();
    $('#tStop').onclick = () => this.stop(true);
    $('#tReset').onclick = () => { if (confirm('記録に入れずにやめますか？')) this.stop(false); };
    $('#tSkip').onclick = () => this.skipPhase();
    // 何をする？：計っている途中でも書きかえられる（ほかの端末にもそろえる）
    $('#tMemo').onchange = () => { const v = $('#tMemo').value.trim(); if (this.state.status !== 'idle' && this.state.status !== 'done') this.apply(st => st.status === 'idle' || st.memo === v ? null : Object.assign(st, { memo: v })); };
    $('#tAnkiGo').onclick = () => this.ankiGo();
    $('#tAnkiDone').onclick = () => this.finishPhase(true);
    $('#tDone').onclick = () => this.apply(st => st.status === 'done' ? Object.assign(IDLE(), { mode: st.mode, subject: st.subject }) : null);
    $$('#tPresets button').forEach(b => b.onclick = () => { $('#tMinutes').value = b.dataset.min; Store.settings.timerMin = Number(b.dataset.min); Store.saveSettings(); });
    Store.onChange(() => this.renderSubjects());
  },
  renderSubjects() {
    const sel = $('#tSubject'), cur = sel.value || this.state.subject || lsGet('study_last_subject', '');
    sel.innerHTML = Store.settings.subjects.map(s => `<option>${esc(s)}</option>`).join('') + '<option value="__new">＋ 科目を足す…</option>';
    if (cur && Store.settings.subjects.includes(cur)) sel.value = cur;
    sel.onchange = () => {
      if (sel.value === '__new') { const n = (prompt('科目の名前') || '').trim(); if (n && !Store.settings.subjects.includes(n)) { Store.settings.subjects.push(n); Store.saveSettings(); } sel.value = n || Store.settings.subjects[0]; }
      lsSet('study_last_subject', sel.value);
    };
  },
  renderLiveBadge(err) {
    const b = $('#liveBadge'); if (!b) return;
    b.textContent = err === 'rules' ? '⚠️ そろえられません（ルール未更新）' : err ? '⚠️ この端末だけ' : this.live ? '🔗 ほかの端末とそろえています' : '📱 この端末だけ';
  },
  render() {
    const st = this.state, mode = (st.status === 'idle') ? this.ui.mode : st.mode;
    $$('#tModes button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    $('#tTimerOpts').hidden = mode !== 'timer' || st.status !== 'idle';
    $('#tPomoInfo').hidden = mode !== 'pomodoro';
    $('#tSubject').disabled = st.status !== 'idle' && st.status !== 'done';
    if (st.subject && st.status !== 'idle') $('#tSubject').value = st.subject;
    if (st.status !== 'idle' && document.activeElement !== $('#tMemo')) $('#tMemo').value = st.memo || '';
    $('#tMemoList').innerHTML = recentNotes($('#tSubject').value).map(n => `<option value="${esc(n)}">`).join('');
    const show = (id, on) => { $(id).hidden = !on; };
    show('#tStart', st.status === 'idle');
    const anki = st.mode === 'pomodoro' && st.phase === 'anki';
    show('#tPause', st.status === 'running' && !anki);
    show('#tResume', st.status === 'paused' && !anki);
    show('#tStop', (st.status === 'running' || st.status === 'paused') && !anki);
    show('#tReset', st.status === 'running' || st.status === 'paused');
    show('#tSkip', st.mode === 'pomodoro' && (st.status === 'running' || st.status === 'paused') && !anki);
    show('#tAnki', anki);
    $('#tAnkiGo').textContent = st.status === 'running' ? '🧠 すするankiをもう一度開く' : '🧠 すするankiで週間プランの続き';
    $('#tAnkiDone').textContent = st.status === 'running' ? '✅ 終わった → 長い休けいへ' : 'やらずに長い休けいへ';
    show('#tDone', st.status === 'done');
    $('#tResume').textContent = st.mode === 'pomodoro' && st.phase === 'work' && !st.elapsed ? `▶ ${st.round}回目の集中をはじめる` : '▶ つづける';
    const p = st.pomo || Store.settings.pomo;
    $('#tPomoInfo').textContent = st.mode === 'pomodoro' && st.status !== 'idle'
      ? `${st.phase === 'work' ? '🍅 集中' : st.phase === 'anki' ? '🧠 すするanki' : st.phase === 'long' ? '☕ 長い休けい' : '☕ 休けい'} · ${Math.ceil(st.round / (p.rounds || 4))}セット目・${(st.round - 1) % (p.rounds || 4) + 1}/${p.rounds}周`
      : `🍅 集中 ${p.work}分 → 休けい ${p.short}分 を ${p.rounds}周で1セット → ${p.anki !== false ? 'すするankiの週間プラン → ' : ''}長い休けい ${p.long}分`;
    this.renderClock(); this.renderLiveBadge();
  },
  renderClock() {
    const st = this.state, c = $('#tClock'); if (!c) return;
    const counting = (st.mode === 'timer' || st.mode === 'pomodoro') && st.status !== 'idle' && st.phase !== 'anki';
    const ms = st.status === 'idle' ? (this.ui.mode === 'timer' ? (Number($('#tMinutes').value) || Store.settings.timerMin) * 60000 : this.ui.mode === 'pomodoro' ? Store.settings.pomo.work * 60000 : 0)
      : counting ? this.remaining() : this.elapsed();
    c.textContent = fmtClock(ms, ms >= 3600000);
    c.className = 'clock ' + st.status + (st.phase !== 'work' ? ' rest' : '');
    const ring = $('#tRing');
    if (ring) { const r = counting && st.duration ? 1 - this.remaining() / st.duration : st.status === 'idle' ? 0 : (this.elapsed() % 60000) / 60000; ring.style.setProperty('--p', (r * 100).toFixed(2)); }
    document.title = st.status === 'running' ? `${fmtClock(ms)} · すする学習` : 'すする学習';
  },
};

function sessionOf(st, el, now) {
  const kind = st.mode;
  return { id: `t_${st.runId}_${st.round || 1}`, start: st.segStart || (now - el), end: now, ms: Math.round(el), kind, subject: st.subject || '', tag: kind === 'pomodoro' ? `🍅 ${st.round}回目` : '', note: st.memo || '' };
}

let _ac = null;
function chime() {
  try {
    _ac = _ac || new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t, i) => {
      const o = _ac.createOscillator(), g = _ac.createGain(); o.frequency.value = i === 2 ? 1046 : 880;
      g.gain.setValueAtTime(0.0001, _ac.currentTime + t); g.gain.exponentialRampToValueAtTime(0.3, _ac.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, _ac.currentTime + t + 0.3);
      o.connect(g).connect(_ac.destination); o.start(_ac.currentTime + t); o.stop(_ac.currentTime + t + 0.32);
    });
  } catch (e) {}
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (e) {}
}

// すするanki の「週間プランの続き」を開く（?plantask=next。anki の plan.js が、残っている課題の最初を開く）
function openAnkiPlan() {
  const u = '../?plantask=next&from=study';
  if (window.StudyApp && StudyApp.openAnkiPlan) { try { StudyApp.openAnkiPlan(); return; } catch (e) {} } // iOS の「すするアプリ」の中：すするanki のタイルに切りかえる
  location.href = u;
}

// その科目で最近書いた「何をした」（新しい順・重ならないように）
function recentNotes(subject, n = 8) {
  const out = [];
  Store.list().forEach(x => { if ((!subject || x.subject === subject) && x.note && !out.includes(x.note) && out.length < n) out.push(x.note); });
  return out;
}
// 記録したあと：「何をしましたか？」（あとで「記録」の ⋯ からも書ける）
function askWhatDid(rec) {
  const w = $('#dialog');
  if (!w.hidden) { toast(`📒 ${rec.subject || '学習'} ${fmtDur(rec.ms)} を記録しました`); return; } // ほかの入力中はじゃましない
  const chips = recentNotes(rec.subject).filter(n => n !== rec.note);
  w.innerHTML = `<div class="dialog-box"><h3>📒 記録しました</h3>
    <p class="muted small">${esc(rec.subject || '学習')} ${fmtDur(rec.ms)}${rec.tag ? '・' + esc(rec.tag) : ''}</p>
    <label>何をしましたか？<textarea id="wdText" rows="3" placeholder="例：英単語 p.30〜45、過去問の大問2">${esc(rec.note || '')}</textarea></label>
    ${chips.length ? `<div class="chips">${chips.map(n => `<button class="chip" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
    <div class="btns"><button id="wdLater">あとで</button><button class="primary" id="wdSave">保存</button></div></div>`;
  w.hidden = false;
  $$('#dialog [data-n]').forEach(b => b.onclick = () => { $('#wdText').value = b.dataset.n; });
  $('#wdLater').onclick = () => { w.hidden = true; };
  $('#wdSave').onclick = () => {
    const cur = Store.sessions[rec.id] || rec;
    Store.upsert(Object.assign({}, cur, { note: $('#wdText').value.trim() }));
    w.hidden = true; toast('📒 保存しました');
  };
}
