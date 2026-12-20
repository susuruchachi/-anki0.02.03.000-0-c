// ================================================================
// すする学習：📒 学習の記録（一覧・まとめ・手で足す・エクスポート・インポート）
// ================================================================
const KIND_LABEL = { stopwatch: '⏱ ストップウォッチ', timer: '⏲ タイマー', pomodoro: '🍅 ポモドーロ', audio: '🎧 リスニング', anki: '🧠 すするanki', exam: '📝 過去問', manual: '✍️ 手で記録' };

const Records = {
  range: 'week',
  init() {
    Store.onChange(() => this.render());
    $$('#rRange button').forEach(b => b.onclick = () => { this.range = b.dataset.r; this.render(); });
    $('#rAdd').onclick = () => this.edit(null);
    $('#rExportJson').onclick = () => this.exportJson();
    $('#rExportCsv').onclick = () => this.exportCsv();
    $('#rImport').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) this.importFile(f); };
    window.addEventListener('study-auth', () => this.pullReviews());
    this.render();
  },
  from() {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    if (this.range === 'week') d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    if (this.range === 'month') d.setDate(1);
    if (this.range === 'all') return 0;
    return d.getTime();
  },
  render() {
    const box = $('#rList'); if (!box) return;
    $$('#rRange button').forEach(b => b.classList.toggle('on', b.dataset.r === this.range));
    const all = Store.list(), from = this.from(), items = all.filter(s => s.start >= from);
    const total = items.reduce((a, s) => a + (s.ms || 0), 0);
    const today = all.filter(s => dayStr(s.start) === dayStr()).reduce((a, s) => a + (s.ms || 0), 0);
    const bySub = {}; items.forEach(s => { const k = s.subject || 'そのほか'; bySub[k] = (bySub[k] || 0) + (s.ms || 0); });
    const max = Math.max(1, ...Object.values(bySub));
    $('#rSummary').innerHTML = `<div class="stats"><div><b>${fmtDur(today)}</b><span>今日</span></div><div><b>${fmtDur(total)}</b><span>${{ day: '今日', week: '今週', month: '今月', all: 'これまで' }[this.range]}</span></div><div><b>${items.length}</b><span>回</span></div></div>`
      + Object.entries(bySub).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="bar-row"><span>${esc(k)}</span><div class="bar"><i style="width:${(v / max * 100).toFixed(1)}%"></i></div><span class="num">${fmtDur(v)}</span></div>`).join('')
      + this.weekChart(all) + (this.range === 'week' ? this.reviewHTML(all) : '');
    const rv = $('#rvText'); if (rv) rv.onchange = () => this.saveReview(rv.value);
    if (!items.length) { box.innerHTML = '<p class="muted">この期間の記録はまだありません。</p>'; return; }
    let last = '', html = '';
    items.forEach(s => {
      const d = dayStr(s.start);
      if (d !== last) { last = d; const dt = new Date(s.start); html += `<h4 class="day">${dt.getMonth() + 1}月${dt.getDate()}日（${'日月火水木金土'[dt.getDay()]}）</h4>`; }
      const t = new Date(s.start);
      html += `<div class="row rec" data-id="${s.id}"><div class="time">${pad(t.getHours())}:${pad(t.getMinutes())}</div>
        <div class="grow"><div class="name">${esc(s.subject || 'そのほか')} <span class="dur">${fmtDur(s.ms)}</span></div><div class="sub">${KIND_LABEL[s.kind] || ''}${s.tag ? ' · ' + esc(s.tag) : ''}</div>${s.note ? `<div class="did">✏️ ${esc(s.note)}</div>` : ''}${lapsLine(s.laps)}</div><button class="more">⋯</button></div>`;
    });
    box.innerHTML = html;
    $$('.row.rec', box).forEach(r => { $('.more', r).onclick = () => this.edit(Store.sessions[r.dataset.id]); });
  },
  // ---------- 📝 週の振り返り ----------
  weekKey(off = 0) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7 + off * 7); return dayStr(d.getTime()); },
  reviewHTML(all) {
    const k = this.weekKey(), kPrev = this.weekKey(-1), kNext = this.weekKey(1);
    const sum = (a, b) => all.filter(s => { const d = dayStr(s.start); return d >= a && d < b; }).reduce((x, s) => x + (s.ms || 0), 0);
    const now = sum(k, kNext), prev = sum(kPrev, k);
    // 目標を達成した日
    let met = 0, goalDays = 0, best = null;
    for (let i = 0; i < 7; i++) {
      const d = new Date(k + 'T12:00'); d.setDate(d.getDate() + i); const ds = dayStr(d.getTime()); if (ds > dayStr()) break;
      const g = Plans.goalsOn(ds), dn = Plans.doneOn(ds), tot = Object.values(dn).reduce((a, b) => a + b, 0);
      if (!best || tot > best.ms) best = { ds, ms: tot };
      const subs = Object.keys(g); if (!subs.length) continue; goalDays++;
      if (subs.every(x => (dn[x] || 0) >= g[x] * 60000)) met++;
    }
    const diff = now - prev, rv = lsGet('study_reviews', {})[k] || {};
    return `<div class="review"><h4>📝 今週の振り返り</h4>
      <p>先週より <b>${diff >= 0 ? '+' : '−'}${fmtDur(Math.abs(diff))}</b>（先週 ${fmtDur(prev)}）${goalDays ? `・目標を全部やれた日 <b>${met}/${goalDays}日</b>` : ''}${best && best.ms ? `・いちばんやった日 ${+best.ds.slice(5, 7)}/${+best.ds.slice(8)}（${fmtDur(best.ms)}）` : ''}</p>
      <textarea id="rvText" rows="3" placeholder="よかったこと・来週かえること">${esc(rv.text || '')}</textarea></div>`;
  },
  saveReview(text) {
    const k = this.weekKey(), all = lsGet('study_reviews', {}); all[k] = { text, at: Date.now() }; lsSet('study_reviews', all);
    if (S.user) userRef().collection('meta').doc('reviews').set({ items: { [k]: all[k] } }, { merge: true }).catch(e => console.warn(e));
    toast('📝 振り返りを保存しました');
  },
  async pullReviews() {
    if (!S.user) return;
    try { const d = await userRef().collection('meta').doc('reviews').get(); const r = (d.exists && d.data().items) || {}, l = lsGet('study_reviews', {});
      Object.entries(r).forEach(([k, v]) => { if (!l[k] || (v.at || 0) > (l[k].at || 0)) l[k] = v; }); lsSet('study_reviews', l); this.render(); } catch (e) { console.warn(e); }
  },
  // この7日間の棒グラフ
  weekChart(all) {
    const days = []; for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(dayStr(d.getTime())); }
    const sums = days.map(d => all.filter(s => dayStr(s.start) === d).reduce((a, s) => a + (s.ms || 0), 0));
    const mx = Math.max(60000, ...sums);
    return `<div class="week-chart">${days.map((d, i) => `<div class="col"><div class="colbar"><i style="height:${(sums[i] / mx * 100).toFixed(1)}%"></i></div><span>${'日月火水木金土'[new Date(d + 'T00:00').getDay()]}</span><small>${sums[i] ? Math.round(sums[i] / 60000) : ''}</small></div>`).join('')}</div>`;
  },
  edit(s) {
    const isNew = !s; s = s || { kind: 'manual', start: Date.now() - 30 * 60000, ms: 30 * 60000, subject: lsGet('study_last_subject', Store.settings.subjects[0]) };
    const st = new Date(s.start), local = new Date(st.getTime() - st.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const w = $('#dialog');
    w.innerHTML = `<div class="dialog-box"><h3>${isNew ? '✍️ 記録を足す' : '✏️ 記録を直す'}</h3>
      <label>科目<select id="eSub">${Store.settings.subjects.concat(Store.settings.subjects.includes(s.subject) || !s.subject ? [] : [s.subject]).map(x => `<option ${x === s.subject ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label>はじめた時刻<input type="datetime-local" id="eStart" value="${local}"></label>
      <label>時間（分）<input type="number" id="eMin" min="1" value="${Math.round(s.ms / 60000)}"></label>
      <label>何をした<textarea id="eNote" rows="2" placeholder="例：単語帳 p.30〜45">${esc(s.note || '')}</textarea></label>
      ${lapEditHTML(s.laps)}
      <div class="btns">${isNew ? '' : '<button class="danger" id="eDel">🗑️ 消す</button>'}<button id="eCancel">やめる</button><button class="primary" id="eSave">保存</button></div></div>`;
    w.hidden = false; if (s.laps) fillLapList();
    $('#eCancel').onclick = () => { w.hidden = true; };
    if (!isNew) $('#eDel').onclick = () => { if (confirm('この記録を消しますか？')) { Store.remove(s.id); w.hidden = true; } };
    $('#eSave').onclick = () => {
      const start = new Date($('#eStart').value).getTime(), ms = Math.max(1, Number($('#eMin').value) || 0) * 60000;
      if (!start) return toast('時刻を入れてください');
      const upd = { start, ms, end: start + ms, subject: $('#eSub').value, note: $('#eNote').value.trim() }, laps = lapEditRead(s.laps);
      if (laps) upd.laps = laps;
      Store.upsert(Object.assign({}, s, upd));
      w.hidden = true; toast('📒 保存しました');
    };
  },

  // ---------- エクスポート・インポート ----------
  download(name, text, type) {
    const blob = new Blob([text], { type });
    // Android アプリ・iOS アプリの中では、アプリの保存の仕組みを使う（すするanki と同じ SusuruApp.saveFile があれば）
    const app = (window.StudyApp && typeof StudyApp.saveFile === 'function') ? StudyApp : (window.SusuruApp && typeof SusuruApp.saveFile === 'function') ? SusuruApp : null;
    if (app) {
      const r = new FileReader(); r.onload = () => { try { app.saveFile(name, type, String(r.result).split(',')[1] || ''); } catch (e) { console.warn(e); } }; r.readAsDataURL(blob); return;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  },
  exportJson() {
    const data = { app: 'susuru-study', version: STUDY_VERSION, exportedAt: new Date().toISOString(), sessions: Object.values(Store.sessions), settings: Store.settings, plans: Object.values(Plans.items), reviews: lsGet('study_reviews', {}),
      audio: Audio_.list().map(({ id, name, folder, duration, pos, marks, size }) => ({ id, name, folder, duration, pos, marks, size })) };
    this.download(`susuru-study-${dayStr()}.json`, JSON.stringify(data, null, 1), 'application/json');
  },
  exportCsv() {
    const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lapsText = L => (L || []).map((l, i) => `${l.name || 'ラップ' + (i + 1)} ${fmtClock(l.ms, l.ms >= 3600000)}`).join(' / ');
    const rows = [['日付', 'はじめ', '分', '科目', '種類', '何をした', 'id', 'ラップ']].concat(Store.list().reverse().map(s => { const d = new Date(s.start); return [dayStr(s.start), `${pad(d.getHours())}:${pad(d.getMinutes())}`, Math.round(s.ms / 60000), s.subject, KIND_LABEL[s.kind] || s.kind, s.note || '', s.id, lapsText(s.laps)]; }));
    this.download(`susuru-study-${dayStr()}.csv`, '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
  },
  async importFile(f) {
    const text = await f.text();
    let arr = [];
    try {
      if (/^\s*[{[]/.test(text)) {
        const j = JSON.parse(text); arr = Array.isArray(j) ? j : (j.sessions || []);
        if (Array.isArray(j.plans)) j.plans.forEach(pl => { const cur = Plans.items[pl.id]; if (pl.id && (!cur || (pl.at || 0) > (cur.at || 0))) Plans.save(Object.assign({}, pl)); });
        if (j.reviews) { const l = lsGet('study_reviews', {}); Object.entries(j.reviews).forEach(([k, v]) => { if (!l[k] || (v.at || 0) > (l[k].at || 0)) l[k] = v; }); lsSet('study_reviews', l); }
        if (j.audio) j.audio.forEach(a => { const cur = Audio_.lib[a.id]; if (cur) Audio_.setMeta(a.id, { marks: a.marks || cur.marks, pos: a.pos ?? cur.pos }); });
      } else {
        // CSV：日付,はじめ,分,科目,種類,メモ（,id）
        const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).map(parseCsvLine);
        lines.slice(/日付/.test(lines[0][0]) ? 1 : 0).forEach(c => {
          const start = new Date(`${c[0]}T${c[1] || '00:00'}`).getTime(), ms = (Number(c[2]) || 0) * 60000; if (!start || !ms) return;
          const kind = Object.keys(KIND_LABEL).find(k => KIND_LABEL[k] === c[4]) || 'manual';
          arr.push({ id: c[6] || 'i' + uid8(), start, end: start + ms, ms, subject: c[3] || '', kind, note: c[5] || '', updatedAt: Date.now() });
        });
      }
    } catch (e) { return toast('⚠️ 読めませんでした：' + e.message); }
    arr.forEach(s => { s.updatedAt = Math.max(s.updatedAt || 0, 1); });
    const n = Store.mergeIn(arr);
    if (n) Store.push(arr.filter(s => Store.sessions[s.id] === s));
    toast(`📥 ${n}件 取り込みました（同じ記録は新しいほうを残します）`, 3500);
  },
};

// 一覧に出す、ラップの1行
function lapsLine(laps) {
  if (!laps || !laps.length) return '';
  return `<div class="laps-sum">🏁 ${laps.map((l, i) => `${esc(l.name || 'ラップ' + (i + 1))} ${fmtClock(l.ms, l.ms >= 3600000)}`).join(' · ')}</div>`;
}

function parseCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
