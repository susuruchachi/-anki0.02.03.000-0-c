// ================================================================
// すする学習：🎧 リスニング音声（管理・再生）
//  ・音声の中身は、まずこの端末の中（IndexedDB）だけに置く
//  ・「☁️ アカウントに上げる」を押したものだけ、Firestore の susuru_study/{uid}/audio/{id}/chunks/{i} に分けて置く（本人だけ読める）
//    Firestore は1件 1MB までなので 700KB ずつ。共有・公開する仕組みは作らない
//  ・音声の一覧（名前・長さ・続きの位置・しおり）は localStorage study_audio と audio/{id} にそろえる
// ================================================================
const CHUNK = 700 * 1024;

const Audio_ = {
  lib: lsGet('study_audio', {}), // {id: {id,name,size,type,duration,folder,createdAt,updatedAt,cloud,chunks,pos,marks,del}}
  localIds: new Set(),
  cur: null, // 再生中の音声の id
  el: null,
  ab: { a: null, b: null },
  listen: null, // 聞いた時間の記録 { sessionId, start, ms, lastTick }
  saveLocal() { lsSet('study_audio', this.lib); },
  list() { return Object.values(this.lib).filter(a => !a.del).sort((x, y) => (x.folder || '').localeCompare(y.folder || '', 'ja') || (y.createdAt - x.createdAt)); },
  setMeta(id, patch, toCloud = true) {
    const m = Object.assign({}, this.lib[id] || { id }, patch, { updatedAt: Date.now() });
    this.lib[id] = m; this.saveLocal();
    if (toCloud && S.user && m.cloud) audioRef(id).set(m, { merge: true }).catch(e => console.warn(e));
    return m;
  },

  async init() {
    this.el = $('#audioEl');
    try { (await IDB.keys()).forEach(k => this.localIds.add(k)); } catch (e) { console.warn('IndexedDB', e); }
    this.bindPlayer();
    this.render();
    window.addEventListener('study-auth', () => this.pullCloud());
  },

  async pullCloud() {
    if (!S.user) return;
    try {
      const snap = await userRef().collection('audio').get();
      snap.forEach(d => { const c = d.data(); const cur = this.lib[d.id]; if (!cur || (c.updatedAt || 0) > (cur.updatedAt || 0)) this.lib[d.id] = c; });
      this.saveLocal(); this.render();
    } catch (e) { console.warn(e); }
  },

  // ---------- 追加 ----------
  async addFiles(files) {
    let n = 0;
    for (const f of files) {
      if (!/^audio\/|^video\/mp4/.test(f.type) && !/\.(mp3|m4a|aac|wav|ogg|opus|flac|mp4)$/i.test(f.name)) continue;
      const id = 'a' + uid8();
      const duration = await probeDuration(f).catch(() => 0);
      await IDB.put(id, f); this.localIds.add(id);
      this.setMeta(id, { name: f.name.replace(/\.[^.]+$/, ''), size: f.size, type: f.type || 'audio/mpeg', duration, folder: $('#audioFolderNew').value.trim() || '', createdAt: Date.now(), cloud: false, pos: 0, marks: [] }, false);
      n++;
    }
    this.render();
    toast(n ? `🎧 ${n}件 追加しました（この端末の中だけ）` : '音声ファイルがありませんでした');
  },

  // ---------- アカウントに上げる・端末に下ろす ----------
  async upload(id) {
    if (!S.user) return toast('すするankiでログインしてから使えます');
    const m = this.lib[id]; const blob = await IDB.get(id); if (!blob) return toast('この端末に音声がありません');
    const buf = new Uint8Array(await blob.arrayBuffer()); const n = Math.ceil(buf.length / CHUNK);
    const bar = this.progress(`☁️ 上げています：${m.name}`);
    try {
      for (let i = 0; i < n; i++) {
        await audioRef(id).collection('chunks').doc(String(i)).set({ i, n, d: firebase.firestore.Blob.fromUint8Array(buf.subarray(i * CHUNK, (i + 1) * CHUNK)) });
        bar((i + 1) / n);
      }
      const meta = this.setMeta(id, { cloud: true, chunks: n }, false);
      await audioRef(id).set(meta);
      toast('☁️ アカウントに上げました（自分だけが使えます）');
    } catch (e) {
      toast('⚠️ 上げられませんでした：' + (e.code === 'permission-denied' ? 'Firestore のルールを貼り直してください' : (e.code || e.message)), 5000);
    } finally { bar(null); this.render(); }
  },
  async download(id) {
    const m = this.lib[id]; if (!m || !m.cloud || !S.user) return null;
    const bar = this.progress(`⬇️ 読み込んでいます：${m.name}`);
    try {
      const parts = [];
      for (let i = 0; i < m.chunks; i++) {
        const d = await audioRef(id).collection('chunks').doc(String(i)).get();
        if (!d.exists) throw new Error('音声の一部が見つかりません（' + i + '）');
        parts.push(d.data().d.toUint8Array()); bar((i + 1) / m.chunks);
      }
      const blob = new Blob(parts, { type: m.type || 'audio/mpeg' });
      await IDB.put(id, blob); this.localIds.add(id);
      return blob;
    } finally { bar(null); this.render(); }
  },
  async removeLocal(id) { await IDB.del(id); this.localIds.delete(id); if (this.cur === id) this.stop(); this.render(); },
  async remove(id) {
    const m = this.lib[id]; if (!m) return;
    if (!confirm(`「${m.name}」を消しますか？` + (m.cloud ? '\n（アカウントに上げた分も消します）' : ''))) return;
    await this.removeLocal(id).catch(() => {});
    if (m.cloud && S.user) {
      try { for (let i = 0; i < (m.chunks || 0); i++) await audioRef(id).collection('chunks').doc(String(i)).delete(); } catch (e) { console.warn(e); }
    }
    this.setMeta(id, { del: true, chunks: 0 });
    if (m.cloud && S.user) audioRef(id).set({ id, del: true, updatedAt: Date.now() }).catch(() => {});
    this.render();
  },

  progress(label) {
    const w = $('#progress'); w.hidden = false; $('#progressLabel').textContent = label; $('#progressBar').style.width = '0%';
    return r => { if (r == null) { w.hidden = true; return; } $('#progressBar').style.width = Math.round(r * 100) + '%'; };
  },

  // ---------- 再生 ----------
  async play(id, at) {
    let blob = await IDB.get(id).catch(() => null);
    if (!blob) blob = await this.download(id).catch(e => { toast('⚠️ ' + e.message); return null; });
    if (!blob) return toast('この端末に音声がありません');
    this.flushListen();
    const m = this.lib[id];
    if (this.el.src) URL.revokeObjectURL(this.el.src);
    this.cur = id; this.ab = { a: null, b: null };
    this.el.src = URL.createObjectURL(blob);
    this.el.playbackRate = Store.settings.rate || 1;
    this.el.currentTime = at != null ? at : (m.pos && m.duration && m.pos < m.duration - 3 ? m.pos : 0);
    try { await this.el.play(); } catch (e) { console.warn(e); }
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: m.name, artist: 'すする学習', album: m.folder || 'リスニング' });
    $('#player').hidden = false;
    this.renderPlayer(); this.render();
  },
  stop() { this.flushListen(); this.el.pause(); this.cur = null; $('#player').hidden = true; },
  skip(sec) { this.el.currentTime = Math.max(0, Math.min((this.el.duration || 0) - 0.1, this.el.currentTime + sec)); },
  setAB() {
    const t = this.el.currentTime;
    if (this.ab.a == null) this.ab.a = t;
    else if (this.ab.b == null && t > this.ab.a) this.ab.b = t;
    else this.ab = { a: null, b: null };
    this.renderPlayer();
  },
  addMark() {
    if (!this.cur) return;
    const t = Math.floor(this.el.currentTime), note = prompt(`${fmtClock(t * 1000)} にしおりを付けます。メモ（空でも可）`, '');
    if (note === null) return;
    const m = this.lib[this.cur]; this.setMeta(this.cur, { marks: [...(m.marks || []), { t, note }].sort((a, b) => a.t - b.t) });
    this.renderPlayer();
  },

  // 聞いた時間：再生している間だけ数えて、止めたとき・切りかえたときに記録に入れる（1分未満は入れない）
  tickListen() {
    if (!this.cur || this.el.paused) { this.listen && (this.listen.lastTick = 0); return; }
    const now = Date.now();
    if (!this.listen || this.listen.audioId !== this.cur) { this.flushListen(); this.listen = { sessionId: 'l' + uid8(), audioId: this.cur, start: now, ms: 0, lastTick: now }; return; }
    if (this.listen.lastTick) this.listen.ms += Math.min(5000, now - this.listen.lastTick);
    this.listen.lastTick = now;
  },
  flushListen() {
    const L = this.listen; if (!L || L.ms < 60000) return;
    const m = this.lib[L.audioId] || {};
    Store.upsert({ id: L.sessionId, start: L.start, end: Date.now(), ms: L.ms, kind: 'audio', subject: Store.settings.audioSubject || '英語', tag: '🎧 ' + (m.name || ''), note: '', audioId: L.audioId });
    L.ms = 0; L.sessionId = 'l' + uid8(); L.start = Date.now();
  },

  bindPlayer() {
    const el = this.el;
    let lastSave = 0, gapUntil = 0;
    el.addEventListener('timeupdate', () => {
      const t = el.currentTime;
      // A-B リピート（シャドーイングの間：B まで来たら、決めた秒数だけ止めてから A に戻る）
      if (this.ab.a != null && this.ab.b != null && t >= this.ab.b && !gapUntil) {
        const gap = Number(Store.settings.shadowGap) || 0;
        if (gap > 0) { el.pause(); gapUntil = Date.now() + gap * 1000; setTimeout(() => { gapUntil = 0; el.currentTime = this.ab.a; el.play().catch(() => {}); }, gap * 1000); }
        else el.currentTime = this.ab.a;
      }
      if (this.cur && Date.now() - lastSave > 5000) { lastSave = Date.now(); this.setMeta(this.cur, { pos: t, duration: el.duration || this.lib[this.cur].duration }, false); }
      this.renderTime();
    });
    el.addEventListener('pause', () => { if (this.cur) this.setMeta(this.cur, { pos: el.currentTime }); if (!gapUntil) this.flushListen(); this.renderPlayer(); });
    // iOS アプリ（すするアプリ）・Android アプリ（すするanki）の中：流している間だけ、画面を消しても流れるようにしてもらう
    const iosAudio = on => {
      try { window.StudyApp && StudyApp.audioPlaying && StudyApp.audioPlaying(!!on, on && this.cur ? ((this.lib[this.cur] || {}).name || '') : ''); } catch (e) {} // iOS は1つ目だけ見る・Android のすする学習アプリは名前を通知に出す
      try { window.SusuruApp && SusuruApp.audioPlaying && SusuruApp.audioPlaying(!!on, on && this.cur ? ((this.lib[this.cur] || {}).name || '') : ''); } catch (e) {}
    };
    el.addEventListener('play', () => { iosAudio(true); this.renderPlayer(); });
    el.addEventListener('pause', () => iosAudio(false));
    el.addEventListener('ended', () => iosAudio(false));
    window.addEventListener('pagehide', () => iosAudio(false)); // ほかのページに移ったら、アプリの「流している」もやめる
    el.addEventListener('ended', () => { if (this.cur) this.setMeta(this.cur, { pos: 0 }); this.flushListen(); this.renderPlayer(); });
    setInterval(() => this.tickListen(), 1000);
    window.addEventListener('pagehide', () => this.flushListen());
    if ('mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      ms.setActionHandler('play', () => el.play());
      ms.setActionHandler('pause', () => el.pause());
      ms.setActionHandler('seekbackward', () => this.skip(-(Store.settings.skipSec || 10)));
      ms.setActionHandler('seekforward', () => this.skip(Store.settings.skipSec || 10));
    }
    $('#pPlay').onclick = () => el.paused ? el.play() : el.pause();
    $('#pBack').onclick = () => this.skip(-(Store.settings.skipSec || 10));
    $('#pFwd').onclick = () => this.skip(Store.settings.skipSec || 10);
    $('#pAB').onclick = () => this.setAB();
    $('#pMark').onclick = () => this.addMark();
    $('#pClose').onclick = () => this.stop();
    $('#pSeek').oninput = e => { el.currentTime = (Number(e.target.value) / 1000) * (el.duration || 0); };
    $('#pRate').onchange = e => { el.playbackRate = Number(e.target.value); Store.settings.rate = el.playbackRate; Store.saveSettings(); };
    $('#audioFile').onchange = e => { this.addFiles(Array.from(e.target.files || [])); e.target.value = ''; };
    $('#audioSearch').oninput = () => this.render();
  },

  renderTime() {
    const el = this.el, d = el.duration || 0;
    $('#pTime').textContent = `${fmtClock(el.currentTime * 1000)} / ${fmtClock(d * 1000)}`;
    if (d) $('#pSeek').value = Math.round(el.currentTime / d * 1000);
  },
  renderPlayer() {
    if (!this.cur) return;
    const m = this.lib[this.cur] || {};
    $('#pTitle').textContent = m.name || '';
    $('#pPlay').textContent = this.el.paused ? '▶' : '⏸';
    $('#pRate').value = String(this.el.playbackRate);
    const ab = this.ab;
    $('#pAB').textContent = ab.a == null ? 'A-B' : ab.b == null ? `A ${fmtClock(ab.a * 1000)}–?` : `🔁 ${fmtClock(ab.a * 1000)}–${fmtClock(ab.b * 1000)}`;
    $('#pAB').classList.toggle('on', ab.a != null);
    $('#pMarks').innerHTML = (m.marks || []).map((k, i) => `<button class="chip" data-t="${k.t}" data-i="${i}">🔖 ${fmtClock(k.t * 1000)} ${esc(k.note || '')}</button>`).join('');
    $$('#pMarks .chip').forEach(b => {
      b.onclick = () => { this.el.currentTime = Number(b.dataset.t); };
      b.oncontextmenu = e => { e.preventDefault(); if (confirm('このしおりを消しますか？')) { const mk = [...(m.marks || [])]; mk.splice(Number(b.dataset.i), 1); this.setMeta(this.cur, { marks: mk }); this.renderPlayer(); } };
    });
    this.renderTime();
  },

  render() {
    const box = $('#audioList'); if (!box) return;
    const q = ($('#audioSearch').value || '').trim().toLowerCase();
    const items = this.list().filter(a => !q || (a.name + ' ' + (a.folder || '')).toLowerCase().includes(q));
    if (!items.length) { box.innerHTML = '<p class="muted">まだ音声がありません。「＋ 音声を追加」から、ダウンロードしたリスニングの音声を入れてください。</p>'; return; }
    let lastFolder = null, html = '';
    items.forEach(a => {
      if ((a.folder || '') !== lastFolder) { lastFolder = a.folder || ''; html += `<h4 class="folder">📁 ${esc(lastFolder || 'フォルダなし')}</h4>`; }
      const local = this.localIds.has(a.id);
      const where = local && a.cloud ? '📱☁️' : local ? '📱 この端末だけ' : a.cloud ? '☁️ アカウント' : '⚠️ 中身なし';
      const prog = a.duration ? Math.min(100, Math.round((a.pos || 0) / a.duration * 100)) : 0;
      html += `<div class="row audio ${this.cur === a.id ? 'playing' : ''}" data-id="${a.id}">
        <button class="big play">${this.cur === a.id && !this.el.paused ? '⏸' : '▶'}</button>
        <div class="grow"><div class="name">${esc(a.name)}</div>
          <div class="sub">${a.duration ? fmtClock(a.duration * 1000) : ''} · ${fmtSize(a.size || 0)} · ${where}${(a.marks || []).length ? ' · 🔖' + a.marks.length : ''}</div>
          <div class="mini-bar"><i style="width:${prog}%"></i></div></div>
        <button class="more">⋯</button></div>`;
    });
    box.innerHTML = html;
    $$('.row.audio', box).forEach(r => {
      const id = r.dataset.id;
      $('.play', r).onclick = () => (this.cur === id ? (this.el.paused ? this.el.play() : this.el.pause()) : this.play(id));
      $('.more', r).onclick = () => this.menu(id);
    });
  },
  menu(id) {
    const a = this.lib[id], local = this.localIds.has(id);
    const acts = [
      ['✏️ 名前・フォルダを変える', () => { const n = prompt('名前', a.name); if (n == null) return; const f = prompt('フォルダ（空でなし）', a.folder || ''); this.setMeta(id, { name: n.trim() || a.name, folder: (f || '').trim() }); this.render(); }],
      ['⏮ 最初から再生', () => this.play(id, 0)],
    ];
    if (local && !a.cloud) acts.push(['☁️ アカウントに上げる（自分の端末どうしで使う）', () => this.upload(id)]);
    if (!local && a.cloud) acts.push(['⬇️ この端末に入れる', () => this.download(id)]);
    if (local && a.cloud) acts.push(['📱 この端末からだけ消す（アカウントには残す）', () => this.removeLocal(id)]);
    acts.push(['🗑️ 消す', () => this.remove(id)]);
    Sheet.open(a.name, acts);
  },
};

function probeDuration(file) {
  return new Promise((res, rej) => {
    const a = document.createElement('audio'); a.preload = 'metadata';
    const u = URL.createObjectURL(file);
    a.onloadedmetadata = () => { URL.revokeObjectURL(u); res(isFinite(a.duration) ? a.duration : 0); };
    a.onerror = () => { URL.revokeObjectURL(u); rej(new Error('長さを読めません')); };
    setTimeout(() => rej(new Error('timeout')), 8000);
    a.src = u;
  });
}

// 下から出るメニュー
const Sheet = {
  open(title, actions) {
    const w = $('#sheet');
    w.innerHTML = `<div class="sheet-box"><div class="sheet-title">${esc(title)}</div>${actions.map((a, i) => `<button data-i="${i}">${esc(a[0])}</button>`).join('')}<button class="cancel">やめる</button></div>`;
    w.hidden = false;
    $$('button[data-i]', w).forEach(b => b.onclick = () => { w.hidden = true; actions[Number(b.dataset.i)][1](); });
    $('.cancel', w).onclick = () => { w.hidden = true; };
    w.onclick = e => { if (e.target === w) w.hidden = true; };
  },
};
