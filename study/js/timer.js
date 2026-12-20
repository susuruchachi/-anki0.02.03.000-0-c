// ================================================================
// すする学習：⏱ ストップウォッチ・タイマー・ポモドーロ
//  ・計測の「いまの状態」は1つの文書（Firestore susuru_study/{uid}/live/timer）にまとめる。
//    ほかの端末・AIY スピーカーが同じ文書を見て、同じ時計を出す（仕組みは docs/study-aiy-sync.md）
//  ・ログインしていない・「そろえる」をオフにしたときは、この端末の localStorage だけで動く
//  ・時間は「経過0にあたるサーバーの時刻（anchor）」で持つ。1秒ごとに書き込まないので、何台で見ても文書の書き込みは操作したときだけ
//  ・★【1.7.0】📂 途中のセッション：いまの計測を「置いておいて」、別の計測を始められる。置いたものは止めた（paused）まま
//    susuru_study/{uid}/live/sessions の items.{runId} に入る（ログインしていなければ localStorage）。「▶ 戻す」で、いまの計測と入れかえる
//  ・★【1.7.0】📝 過去問モード（mode: "exam"）：タイマーと同じ動きで、本番の時刻（exam.start。例：本当は10時でも 9:00）から進むアナログ時計を出す。
//    文字盤の数字（exam.face）は arabic・roman・none から、始めるたびにランダム
//  ・★【1.8.0】🏁 ラップ（ストップウォッチ）：laps に [{ at: 押したときの経過ms, name }]、いま計っているラップの名前は lapName。
//    名前は計っている途中でも直せて、ほかの端末にもそろう。記録には laps: [{ ms: そのラップの長さ, name }]（最後のラップまで。合計＝記録の ms）
// ================================================================
const IDLE = () => ({ v: 1, runId: '', mode: 'stopwatch', status: 'idle', subject: '', memo: '', anchor: 0, elapsed: 0, duration: 0, phase: 'work', round: 1, pomo: null, exam: null, laps: [], lapName: '', segStart: 0, rev: 0, by: '' });
const EXAM_FACES = ['arabic', 'roman', 'none'];
function sessionsRef() { return userRef().collection('live').doc('sessions'); }
const isActive = st => st.status === 'running' || st.status === 'paused';

const Timer = {
  state: lsGet('study_timer', IDLE()),
  parked: lsGet('study_parked', {}),
  live: false, unsub: null, unsubP: null, lastWriteLocal: 0, finishing: false,
  ui: { mode: lsGet('study_timer_mode', 'stopwatch'), face: EXAM_FACES[Math.floor(Math.random() * 3)] },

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
    if (this.unsubP) { this.unsubP(); this.unsubP = null; }
    this.live = !!(S.user && Store.settings.liveSync);
    this.renderLiveBadge();
    if (!this.live) return;
    // 📂 途中のセッション：この端末だけで置いていたもの（local）は、クラウドに乗せる
    this.unsubP = sessionsRef().onSnapshot(snap => {
      const items = (snap.exists && snap.data().items) || {};
      const up = {};
      Object.entries(this.parked).forEach(([k, v]) => { if (v && v.local && !items[k]) { const c = Object.assign({}, v); delete c.local; up[k] = c; } });
      if (Object.keys(up).length) sessionsRef().set({ items: up, at: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(e => console.warn(e));
      this.parked = Object.assign({}, items, up); lsSet('study_parked', this.parked); this.renderParked();
    }, e => console.warn('sessions', e));
    this.unsub = liveRef().onSnapshot({ includeMetadataChanges: false }, snap => {
      const d = snap.exists ? snap.data() : null;
      if (d && d.at && d.by === S.deviceId && this.lastWriteLocal) {
        // 自分の書き込みに付いたサーバーの時刻から、時計のずれを求める（通信の時間の分だけ少しずれるが、1秒より小さい）
        const off = d.at.toMillis() - this.lastWriteLocal; if (Math.abs(off) < 10 * 60000) S.serverOffset = off; this.lastWriteLocal = 0;
      }
      if (d) {
        // 手元が計測中で、クラウドが何もしていない（ログイン前に始めた）ときは、手元の計測をクラウドに乗せる
        if (d.status === 'idle' && this.state.status !== 'idle' && this.state.local) { this.carryUp(); return; }
        // 自分の書き込みがまだ届いていないあいだは、古い文書で画面を戻さない
        if (this.pendingWrites && (d.rev || 0) < (this.optRev || 0)) return;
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
    // ★【1.7.0】押したらすぐ、この端末の時計を動かす（クラウドへの書き込みは後から追いつく）。
    //  前はトランザクションが返ってくるまで何も変わらず、電波が悪いとなかなか始まらなかった
    const opt = fn(JSON.parse(JSON.stringify(this.state)));
    if (opt) {
      opt.rev = (this.state.rev || 0) + 1; opt.by = S.deviceId; delete opt.local;
      this.state = opt; this.optRev = opt.rev; this.pendingWrites = (this.pendingWrites || 0) + 1;
      lsSet('study_timer', opt); if (opt.mode && opt.status !== 'idle') this.ui.mode = opt.mode; this.render();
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
      this.live = false; this.renderLiveBadge('error');
      if (opt) { this.state.local = true; lsSet('study_timer', this.state); return opt; } // もう動かしてあるので、そのまま
      return this.apply(fn);
    } finally { if (opt) this.pendingWrites = Math.max(0, this.pendingWrites - 1); }
    // ほかの端末が先に押していた（トランザクションが何もしなかった）：クラウドのほうに合わせる（購読が届けるが、念のため読み直す）
    if (opt && !result) liveRef().get().then(snap => { if (!this.pendingWrites) { const d = snap.exists ? snap.data() : null; const { at, ...rest } = d || {}; this.state = Object.assign(IDLE(), rest); lsSet('study_timer', this.state); this.render(); } }).catch(() => {});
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
        duration: mode === 'timer' ? Math.round((Number($('#tMinutes').value) || set.timerMin) * 60000) : mode === 'pomodoro' ? pomo.work * 60000
          : mode === 'exam' ? Math.round((Number($('#tExamMin').value) || set.examMin || 60) * 60000) : 0,
        phase: 'work', round: 1, pomo: mode === 'pomodoro' ? pomo : null,
        exam: mode === 'exam' ? { start: $('#tExamStart').value || set.examStart || '09:00', face: this.ui.face } : null,
      });
    }).then(r => { if (r && mode === 'exam') this.ui.face = EXAM_FACES[Math.floor(Math.random() * 3)]; return r; }); // 次の試験は、また別の文字盤
  },

  toggle() {
    const st = this.state;
    if (st.mode === 'pomodoro' && st.phase === 'anki' && st.status !== 'idle') return;
    if (st.status === 'idle') return this.start();
    if (st.status === 'running') return this.pause();
    if (st.status === 'paused') return this.resume();
    if (st.status === 'done') return $('#tDone').click();
  },

  // ---------- 📂 途中のセッション ----------
  // いまの計測を置いておく（id なし）／置いておいたもの（id）をいまの計測にする（いまの計測があれば、それを置いておく）
  async swap(id) {
    const now = nowServer();
    const parkOf = st => { const c = Object.assign({}, st, { status: 'paused', elapsed: st.status === 'running' ? Math.max(0, now - st.anchor) : (st.elapsed || 0), anchor: 0, parkedAt: now }); delete c.local; delete c.rev; delete c.by; delete c.at; return c; };
    const fromItem = (it, cur) => { const n = Object.assign(IDLE(), it); delete n.parkedAt; delete n.local; n.rev = (cur.rev || 0) + 1; n.by = S.deviceId; return n; };
    if (!this.live) {
      const cur = this.state, items = Object.assign({}, this.parked);
      if (id && !items[id]) return;
      if (!isActive(cur) && !id) return;
      if (isActive(cur)) items[cur.runId] = Object.assign(parkOf(cur), { local: true });
      let next = Object.assign(IDLE(), { mode: cur.mode, subject: cur.subject, rev: (cur.rev || 0) + 1, by: S.deviceId });
      if (id) { next = fromItem(items[id], cur); delete items[id]; }
      next.local = true;
      this.parked = items; lsSet('study_parked', items);
      this.state = next; lsSet('study_timer', next);
      if (next.mode && next.status !== 'idle') this.ui.mode = next.mode;
      this.render(); this.renderParked(); return;
    }
    try {
      await fs.runTransaction(async tx => {
        const ls = await tx.get(liveRef()), ss = await tx.get(sessionsRef());
        const cur = ls.exists ? Object.assign(IDLE(), ls.data()) : IDLE(); delete cur.at;
        const items = (ss.exists && ss.data().items) || {};
        if (id && !items[id]) return;
        if (!isActive(cur) && !id) return;
        const upd = {};
        if (isActive(cur)) upd[cur.runId] = parkOf(cur);
        let next = Object.assign(IDLE(), { mode: cur.mode, subject: cur.subject, rev: (cur.rev || 0) + 1, by: S.deviceId });
        if (id) { next = fromItem(items[id], cur); upd[id] = firebase.firestore.FieldValue.delete(); }
        this.lastWriteLocal = Date.now();
        tx.set(liveRef(), Object.assign({}, next, { at: firebase.firestore.FieldValue.serverTimestamp() }));
        tx.set(sessionsRef(), { items: upd, at: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
      });
    } catch (e) { console.warn(e); toast('⚠️ 入れかえられませんでした（' + (e.code || e.message) + '）'); }
  },
  park() { return this.swap(null).then(() => toast('📂 置いておきました。下の「途中のセッション」から戻せます')); },
  // 置いておいたものを終わらせる（save：1分以上の集中なら記録に入れる）
  async discard(id, save) {
    const it = this.parked[id]; if (!it) return;
    const el = it.duration ? Math.min(it.duration, it.elapsed || 0) : (it.elapsed || 0);
    const rec = save && it.phase === 'work' && el >= 60000 ? sessionOf(it, el, it.parkedAt || nowServer()) : null;
    if (this.live) await sessionsRef().set({ items: { [id]: firebase.firestore.FieldValue.delete() } }, { merge: true }).catch(e => toast('⚠️ ' + (e.code || e.message)));
    else { delete this.parked[id]; lsSet('study_parked', this.parked); this.renderParked(); }
    if (rec) { Store.upsert(rec); askWhatDid(rec); } else if (save) toast('1分未満なので、記録には入れませんでした');
  },
  renderParked() {
    const box = $('#tParked'); if (!box) return;
    const list = Object.entries(this.parked || {}).filter(([, v]) => v).sort((a, b) => (b[1].parkedAt || 0) - (a[1].parkedAt || 0));
    box.hidden = !list.length;
    if (!list.length) { box.innerHTML = ''; return; }
    const icon = { stopwatch: '⏱', timer: '⏲', pomodoro: '🍅', exam: '📝' };
    box.innerHTML = `<h4>📂 途中のセッション（${list.length}）</h4>` + list.map(([k, v]) => {
      const el = v.elapsed || 0, left = v.duration ? Math.max(0, v.duration - el) : 0;
      const what = v.mode === 'pomodoro' ? `${v.phase === 'work' ? '集中' : v.phase === 'anki' ? 'すするanki' : '休けい'} ${v.round}周目・` : v.mode === 'exam' && v.exam ? `本番 ${v.exam.start}〜・` : '';
      const t = v.mode === 'stopwatch' || v.phase === 'anki' ? `${fmtClock(el, el >= 3600000)} 計った` : `残り ${fmtClock(left, left >= 3600000)}`;
      const d = new Date(v.parkedAt || 0);
      return `<div class="p-row" data-id="${esc(k)}"><div class="grow"><div>${icon[v.mode] || '⏱'} ${esc(v.subject || '')} <small class="muted">${what}${t}</small></div>
        <div class="sub">${v.memo ? '✏️ ' + esc(v.memo) + ' · ' : ''}${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad(d.getMinutes())} に置いた</div></div>
        <button class="primary p-go">▶ 戻す</button><button class="p-end">⋯</button></div>`;
    }).join('');
    $$('.p-row', box).forEach(r => {
      const id = r.dataset.id;
      $('.p-go', r).onclick = () => this.swap(id);
      $('.p-end', r).onclick = () => {
        const v = this.parked[id] || {};
        const w = $('#dialog');
        w.innerHTML = `<div class="dialog-box"><h3>📂 ${esc(v.subject || '')} のセッション</h3><p class="muted small">${v.memo ? '✏️ ' + esc(v.memo) : ''}</p>
          <div class="btns" style="flex-direction:column;align-items:stretch"><button class="primary" id="peSave">⏹ 終わって記録</button><button class="danger" id="peDrop">✕ 記録せずに消す</button><button id="peCancel">やめる</button></div></div>`;
        w.hidden = false;
        $('#peCancel').onclick = () => { w.hidden = true; };
        $('#peSave').onclick = () => { w.hidden = true; this.discard(id, true); };
        $('#peDrop').onclick = () => { w.hidden = true; this.discard(id, false); };
      };
    });
  },
  // 🏁 ラップ：ここまでを1つのラップにして、次のラップを計りはじめる（ストップウォッチだけ）
  lap() {
    const now = nowServer();
    return this.apply(st => {
      if (st.mode !== 'stopwatch' || !isActive(st)) return null;
      const el = Math.round(st.status === 'running' ? now - st.anchor : (st.elapsed || 0)), L = st.laps || [];
      if (el <= (L.length ? L[L.length - 1].at : 0)) return null; // 長さ0のラップは作らない（止めたまま2回押したとき）
      return Object.assign(st, { laps: L.concat([{ at: el, name: (st.lapName || '').trim() }]), lapName: '' });
    });
  },
  // ラップの名前を直す（i がラップの数と同じなら、いま計っているラップ）
  lapRename(i, name) {
    name = String(name || '').trim();
    return this.apply(st => {
      if (!isActive(st)) return null;
      const L = (st.laps || []).map(l => Object.assign({}, l));
      if (i >= L.length) return (st.lapName || '') === name ? null : Object.assign(st, { lapName: name });
      if (!L[i] || (L[i].name || '') === name) return null;
      L[i].name = name; return Object.assign(st, { laps: L });
    });
  },
  renderLaps() {
    const box = $('#tLaps'); if (!box) return;
    const st = this.state, L = (st.mode === 'stopwatch' && isActive(st) && st.laps) || [];
    box.hidden = !L.length;
    const sig = (L.length ? st.runId : '') + '|' + JSON.stringify(L) + '|' + (st.lapName || '');
    if (sig === this.lapSig) return;
    if (box.contains(document.activeElement)) return; // 名前を打っているあいだは作り直さない（打ち終わったら作り直す）
    this.lapSig = sig;
    if (!L.length) { box.innerHTML = ''; return; }
    fillLapList();
    const row = (i, name, lt, tt, now) => `<div class="lap-row${now ? ' now' : ''}"><span class="no">${i + 1}</span><input data-i="${i}" value="${esc(name || '')}" placeholder="ラップ${i + 1}の名前" list="tLapList" enterkeyhint="done"><span class="lt"${now ? ' id="tLapNow"' : ''}>${lt}</span><span class="tt">${tt}</span></div>`;
    let h = row(L.length, st.lapName, fmtClock(this.elapsed() - L[L.length - 1].at), '', true);
    for (let i = L.length - 1; i >= 0; i--) h += row(i, L[i].name, fmtClock(L[i].at - (i ? L[i - 1].at : 0)), fmtClock(L[i].at), false);
    box.innerHTML = h;
    $$('input', box).forEach(inp => {
      inp.onchange = () => this.lapRename(Number(inp.dataset.i), inp.value);
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); };
      inp.onblur = () => setTimeout(() => this.renderLaps(), 0);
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
        if (st.mode !== 'pomodoro') return Object.assign(IDLE(), { mode: st.mode, subject: st.subject, status: 'done', runId: st.runId, duration: st.duration, elapsed: st.duration, exam: st.exam || null });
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
    if (snap0 && !skip) { chime(); toast(snap0.mode === 'exam' ? '📝 試験時間おわり！' : snap0.mode !== 'pomodoro' ? '⏰ 時間です' : snap0.phase === 'work' ? (this.state.phase === 'anki' ? '🎉 1セット終わり！すするankiの週間プランの続きをしよう' : '🍅 おつかれさま！休けいです') : '🍅 休けいおわり。次の集中をはじめよう', 5000); }
    if (snap0 && skip && snap0.phase === 'anki' && rec) toast(`📒 すするanki ${fmtDur(rec.ms)} を記録しました`);
  },

  tick() {
    const st = this.state;
    if (st.status === 'running' && st.duration && this.elapsed() >= st.duration) this.finishPhase();
    this.renderClock();
  },

  // ---------- 画面 ----------
  bind() {
    $$('#tModes button').forEach(b => b.onclick = () => { if (this.state.status !== 'idle' && this.state.status !== 'done') return toast('いまの計測をやめるか、「📂 置いておいて、別に始める」を押してから切りかえてください'); this.ui.mode = b.dataset.mode; lsSet('study_timer_mode', this.ui.mode); this.render(); });
    $('#tStart').onclick = () => this.start();
    $('#tPause').onclick = () => this.pause();
    $('#tResume').onclick = () => this.resume();
    $('#tStop').onclick = () => this.stop(true);
    $('#tReset').onclick = () => { if (confirm('記録に入れずにやめますか？')) this.stop(false); };
    $('#tSkip').onclick = () => this.skipPhase();
    $('#tPark').onclick = () => this.park();
    $('#tLap').onclick = () => this.lap();
    // ★【1.7.0】丸（時計）をタップ：はじめる・一時停止・つづける・OK
    $('#tRing').onclick = () => this.toggle();
    $('#tAnalog').onclick = () => this.toggle();
    // 📝 過去問の設定（この端末と、ほかの端末の設定にも覚える）
    const set = Store.settings;
    $('#tExamStart').value = set.examStart || '09:00'; $('#tExamMin').value = set.examMin || 60; $('#tExamLeft').checked = set.examLeft !== false;
    $('#tExamStart').onchange = () => { set.examStart = $('#tExamStart').value || '09:00'; Store.saveSettings(); this.renderClock(); };
    $('#tExamMin').onchange = () => { set.examMin = Number($('#tExamMin').value) || 60; Store.saveSettings(); this.renderClock(); };
    $('#tExamLeft').onchange = () => { set.examLeft = $('#tExamLeft').checked; Store.saveSettings(); this.renderClock(); };
    $$('#tExamPresets button').forEach(b => b.onclick = () => { $('#tExamMin').value = b.dataset.min; set.examMin = Number(b.dataset.min); Store.saveSettings(); this.renderClock(); });
    $('#tExamFull').onclick = () => document.body.classList.toggle('exam-full');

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
    const show0 = (id, on) => { $(id).hidden = !on; };
    const st = this.state, mode = (st.status === 'idle') ? this.ui.mode : st.mode;
    $$('#tModes button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    $('#tTimerOpts').hidden = mode !== 'timer' || st.status !== 'idle';
    $('#tExamOpts').hidden = mode !== 'exam' || st.status !== 'idle';
    $('#tAnalogWrap').hidden = mode !== 'exam'; $('#tRing').hidden = mode === 'exam';
    if (mode !== 'exam') document.body.classList.remove('exam-full');
    show0('#tPark', isActive(st));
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
    show('#tLap', st.mode === 'stopwatch' && isActive(st));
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
    this.renderClock(); this.renderLiveBadge(); this.renderParked(); this.renderLaps();
  },
  renderClock() {
    const st = this.state, c = $('#tClock'); if (!c) return;
    const counting = (st.mode === 'timer' || st.mode === 'pomodoro' || st.mode === 'exam') && st.status !== 'idle' && st.phase !== 'anki';
    const examMin = Number($('#tExamMin').value) || Store.settings.examMin || 60;
    const ms = st.status === 'idle' ? (this.ui.mode === 'timer' ? (Number($('#tMinutes').value) || Store.settings.timerMin) * 60000 : this.ui.mode === 'pomodoro' ? Store.settings.pomo.work * 60000 : this.ui.mode === 'exam' ? examMin * 60000 : 0)
      : counting ? this.remaining() : this.elapsed();
    if ((st.status === 'idle' ? this.ui.mode : st.mode) === 'exam') {
      const idle = st.status === 'idle', ex = idle || !st.exam ? { start: $('#tExamStart').value || '09:00', face: this.ui.face } : st.exam;
      const [h, m] = String(ex.start || '09:00').split(':').map(Number), base = ((h || 0) * 60 + (m || 0)) * 60000;
      const dur = idle ? examMin * 60000 : (st.duration || 0), el = idle ? 0 : Math.min(dur || Infinity, this.elapsed());
      drawAnalog($('#tAnalog'), base + el, ex.face);
      const endT = base + dur, hm = t => `${Math.floor(t / 3600000) % 24}:${pad(Math.floor(t / 60000) % 60)}`;
      $('#tExamInfo').textContent = `本番 ${hm(base)}〜${hm(endT)}（${Math.round(dur / 60000)}分）` + (Store.settings.examLeft !== false && !idle ? `・残り ${fmtClock(ms, ms >= 3600000)}` : '') + (st.status === 'paused' ? '・⏸ 一時停止中' : '');
    }
    c.textContent = fmtClock(ms, ms >= 3600000);
    const ln = $('#tLapNow'), L = st.laps || [];
    if (ln && L.length) ln.textContent = fmtClock(this.elapsed() - L[L.length - 1].at);
    c.className = 'clock ' + st.status + (st.phase !== 'work' ? ' rest' : '');
    const ring = $('#tRing');
    if (ring) { const r = counting && st.duration ? 1 - this.remaining() / st.duration : st.status === 'idle' ? 0 : (this.elapsed() % 60000) / 60000; ring.style.setProperty('--p', (r * 100).toFixed(2)); }
    document.title = st.status === 'running' ? `${fmtClock(ms)} · すする学習` : 'すする学習';
  },
};

function sessionOf(st, el, now) {
  const kind = st.mode;
  const tag = kind === 'pomodoro' ? `🍅 ${st.round}回目` : kind === 'exam' ? `📝 本番 ${(st.exam && st.exam.start) || ''}〜・${Math.round((st.duration || 0) / 60000)}分` : '';
  const rec = { id: `t_${st.runId}_${st.round || 1}`, start: st.segStart || (now - el), end: now, ms: Math.round(el), kind, subject: st.subject || '', tag, note: st.memo || '' };
  const laps = lapsOf(st, el); if (laps) rec.laps = laps;
  return rec;
}
// 🏁 記録に入れるラップ：押したところで区切った長さ。最後（押してから終わりまで）も1つのラップ。ラップを押していなければ null
function lapsOf(st, el) {
  const L = (st.laps || []).filter(l => l.at < el); if (!L.length) return null;
  let prev = 0; const out = L.map(l => { const r = { ms: Math.round(l.at - prev), name: l.name || '' }; prev = l.at; return r; });
  out.push({ ms: Math.round(el - prev), name: (st.lapName || '').trim() });
  return out;
}
// ラップの名前の候補（これまでの記録から）
function fillLapList() {
  const dl = $('#tLapList'); if (!dl) return;
  const out = []; Store.list().forEach(x => (x.laps || []).forEach(l => { if (l.name && !out.includes(l.name) && out.length < 12) out.push(l.name); }));
  dl.innerHTML = out.map(n => `<option value="${esc(n)}">`).join('');
}
// 記録の画面で、ラップの名前を直す欄
function lapEditHTML(laps) {
  if (!laps || !laps.length) return '';
  let tot = 0;
  return `<div class="dlg-laps"><p class="small muted">🏁 ラップ（なんのラップか書けます）</p>` + laps.map((l, i) => { tot += l.ms || 0;
    return `<div class="lap-row"><span class="no">${i + 1}</span><input data-lap="${i}" value="${esc(l.name || '')}" placeholder="ラップ${i + 1}" list="tLapList"><span class="lt">${fmtClock(l.ms, l.ms >= 3600000)}</span><span class="tt">${fmtClock(tot, tot >= 3600000)}</span></div>`; }).join('') + '</div>';
}
function lapEditRead(laps) { return laps && laps.length ? laps.map((l, i) => { const inp = $(`#dialog [data-lap="${i}"]`); return Object.assign({}, l, { name: inp ? inp.value.trim() : (l.name || '') }); }) : undefined; }

// 📝 過去問のアナログ時計：t は「本番の時刻」（その日の0時からのミリ秒）。face：arabic（1〜12）・roman（I〜XII）・none（数字なし）。分の目盛りはいつも出す
const ROMAN = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
function drawAnalog(svg, t, face) {
  if (!svg) return;
  if (svg.dataset.face !== face) {
    svg.dataset.face = face;
    let h = '<circle class="face" r="104"/>';
    for (let i = 0; i < 60; i++) {
      const a = i * Math.PI / 30, big = i % 5 === 0, r1 = big ? 86 : 92, r2 = 99;
      h += `<line class="tick${big ? ' h' : ''}" x1="${(Math.sin(a) * r1).toFixed(2)}" y1="${(-Math.cos(a) * r1).toFixed(2)}" x2="${(Math.sin(a) * r2).toFixed(2)}" y2="${(-Math.cos(a) * r2).toFixed(2)}"/>`;
    }
    if (face !== 'none') for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, r = face === 'roman' ? 72 : 74;
      h += `<text class="num" x="${(Math.sin(a) * r).toFixed(2)}" y="${(-Math.cos(a) * r).toFixed(2)}"${face === 'roman' ? ` transform="rotate(${i * 30} ${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)})" style="font-size:13px"` : ''}>${face === 'roman' ? ROMAN[i] : (i || 12)}</text>`;
    }
    h += '<line class="hand h" stroke-width="6" x1="0" y1="10" x2="0" y2="-52"/><line class="hand m" stroke-width="3.6" x1="0" y1="12" x2="0" y2="-80"/><line class="hand s" x1="0" y1="18" x2="0" y2="-90"/><circle class="pin" r="4.5"/>';
    svg.innerHTML = h;
  }
  const sec = (t / 1000) % 60, min = (t / 60000) % 60, hr = (t / 3600000) % 12;
  svg.querySelector('.hand.h').setAttribute('transform', `rotate(${(hr * 30).toFixed(2)})`);
  svg.querySelector('.hand.m').setAttribute('transform', `rotate(${(min * 6).toFixed(2)})`);
  svg.querySelector('.hand.s').setAttribute('transform', `rotate(${(Math.floor(sec) * 6).toFixed(2)})`);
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
    ${lapEditHTML(rec.laps)}
    <div class="btns"><button id="wdLater">あとで</button><button class="primary" id="wdSave">保存</button></div></div>`;
  w.hidden = false; if (rec.laps) fillLapList();
  $$('#dialog [data-n]').forEach(b => b.onclick = () => { $('#wdText').value = b.dataset.n; });
  $('#wdLater').onclick = () => { w.hidden = true; };
  $('#wdSave').onclick = () => {
    const cur = Store.sessions[rec.id] || rec;
    const upd = { note: $('#wdText').value.trim() }, laps = lapEditRead(cur.laps);
    if (laps) upd.laps = laps;
    Store.upsert(Object.assign({}, cur, upd));
    w.hidden = true; toast('📒 保存しました');
  };
}
