// ================================================================
// すする学習：📅 学習予定・すするankiの進み具合・航海日誌との同期
//  ・目標（goal）：科目ごとに「この曜日は◯分」。その日の記録と比べて、どれだけできたかを出す
//  ・予定（slot）：日付（または毎週の曜日）・時刻・科目・分。「▶ はじめる」でその科目のタイマー
//  ・予定のうち「⚓ 航海日誌に出す」にしたものは、susuru_anki_cal/{uid} の events に study_{id} として書く
//    （すするanki のカレンダーと航海日誌が同じ文書を読む。形は calendar.js の calToShared と同じ）
//  ・毎日の学習時間を susuru_anki_cal/{uid} の study.{日付} に書く（航海日誌の「できた事日記」に出す）
//  ・データ：localStorage study_plans、クラウド susuru_study/{uid}/meta/plans の items.{id}（新しい at が勝つ）
// ================================================================
const DOW = ['日', '月', '火', '水', '木', '金', '土'];

const Plans = {
  items: lsGet('study_plans', {}),
  list(type) { return Object.values(this.items).filter(p => !p.del && (!type || p.type === type)); },
  ref() { return userRef().collection('meta').doc('plans'); },
  save(p) {
    p.at = Date.now(); if (!p.id) p.id = 'p' + uid8();
    this.items[p.id] = p; lsSet('study_plans', this.items);
    if (S.user) this.ref().set({ items: { [p.id]: p } }, { merge: true }).catch(e => console.warn(e));
    if (p.type === 'slot' && (p.cal || p.wasCal)) CalLink.pushSlot(p);
    this.render(); return p;
  },
  remove(id) { const p = this.items[id]; if (p) this.save(Object.assign({}, p, { del: true, wasCal: p.cal })); },
  async pull() {
    if (!S.user) return;
    try {
      const d = await this.ref().get(); const remote = (d.exists && d.data().items) || {};
      const up = {};
      Object.values(remote).forEach(r => { const l = this.items[r.id]; if (!l || (r.at || 0) > (l.at || 0)) this.items[r.id] = r; });
      Object.values(this.items).forEach(l => { const r = remote[l.id]; if (!r || (l.at || 0) > (r.at || 0)) up[l.id] = l; });
      lsSet('study_plans', this.items);
      if (Object.keys(up).length) await this.ref().set({ items: up }, { merge: true });
      this.render();
    } catch (e) { console.warn(e); }
  },

  // その日の予定（slot）
  slotsOn(ds) {
    const dow = new Date(ds + 'T12:00').getDay();
    return this.list('slot').filter(p => p.repeat ? (p.days || []).includes(dow) && ds >= (p.date || '') && !(p.skip || []).includes(ds) : p.date === ds)
      .sort((a, b) => (a.start || '99').localeCompare(b.start || '99'));
  },
  // その日の目標（科目ごとの分）
  goalsOn(ds) {
    const dow = new Date(ds + 'T12:00').getDay(), g = {};
    this.list('goal').forEach(p => { if ((p.days || []).includes(dow)) g[p.subject] = (g[p.subject] || 0) + (p.minutes || 0); });
    // 予定（slot）の分も、その日の目標に足す
    this.slotsOn(ds).forEach(p => { g[p.subject] = (g[p.subject] || 0) + (p.minutes || 0); });
    return g;
  },
  doneOn(ds) {
    const out = {}; Store.list().forEach(s => { if (dayStr(s.start) === ds) out[s.subject || 'そのほか'] = (out[s.subject || 'そのほか'] || 0) + (s.ms || 0); });
    return out;
  },

  init() {
    Store.onChange(() => { this.render(); CalLink.pushDaily(); });
    window.addEventListener('study-auth', () => { this.pull(); CalLink.pushDaily(true); });
    window.addEventListener('storage', e => { if (e.key === 'susuru_anki_for_study') this.renderAnki(); });
    window.addEventListener('focus', () => this.renderAnki());
    $('#plAddSlot').onclick = () => this.editSlot(null);
    $('#plAddGoal').onclick = () => this.editGoal(null);
    this.render();
  },

  render() {
    const box = $('#plToday'); if (!box) return;
    const today = dayStr();
    const goals = this.goalsOn(today), done = this.doneOn(today);
    const subs = Object.keys(goals);
    box.innerHTML = subs.length
      ? subs.map(k => { const g = goals[k] * 60000, d = done[k] || 0, r = Math.min(1, d / g);
        return `<div class="bar-row goal"><span>${esc(k)}</span><div class="bar"><i style="width:${(r * 100).toFixed(1)}%;${r >= 1 ? 'background:var(--success)' : ''}"></i></div><span class="num">${Math.round(d / 60000)}/${goals[k]}分${r >= 1 ? ' ✅' : ''}</span></div>`; }).join('')
      : '<p class="muted small">今日の目標はまだありません。「🎯 目標を足す」で、科目ごとに1日何分やるかを決められます。</p>';
    // 今日の予定
    const slots = this.slotsOn(today);
    $('#plSlots').innerHTML = slots.length ? slots.map(p => this.slotRow(p, today)).join('') : '<p class="muted small">今日の予定はありません。</p>';
    $$('#plSlots .row').forEach(r => {
      const p = this.items[r.dataset.id];
      $('.go', r).onclick = () => { App.go('timer'); Timer.ui.mode = 'timer'; $('#tSubject').value = p.subject; $('#tMinutes').value = p.minutes; Timer.render(); toast(`⏲ ${p.subject} ${p.minutes}分。「はじめる」でスタート`); };
      $('.more', r).onclick = () => this.editSlot(p);
    });
    // 今週
    const mon = new Date(); mon.setHours(12, 0, 0, 0); mon.setDate(mon.getDate() - (mon.getDay() + 6) % 7);
    let wk = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(mon); d.setDate(mon.getDate() + i); const ds = dayStr(d.getTime());
      const g = Object.values(this.goalsOn(ds)).reduce((a, b) => a + b, 0), dn = Object.values(this.doneOn(ds)).reduce((a, b) => a + b, 0) / 60000;
      const sl = this.slotsOn(ds);
      wk += `<div class="wk-day ${ds === today ? 'today' : ''}"><b>${DOW[d.getDay()]}<small>${d.getDate()}</small></b>
        <div class="wk-bar"><i style="height:${g ? Math.min(100, dn / g * 100) : (dn ? 100 : 0)}%;${g && dn >= g ? 'background:var(--success)' : ''}"></i></div>
        <small>${Math.round(dn)}${g ? '/' + g : ''}分</small>${sl.map(p => `<span class="wk-slot" title="${esc(p.subject)}">${esc(p.start || '')} ${esc(p.subject)}</span>`).join('')}</div>`;
    }
    $('#plWeek').innerHTML = wk;
    // 決めてあるもの
    const goalsL = this.list('goal'), slotsL = this.list('slot').sort((a, b) => (a.repeat ? 0 : 1) - (b.repeat ? 0 : 1) || (a.date || '').localeCompare(b.date || ''));
    $('#plAll').innerHTML = (goalsL.map(p => `<div class="row" data-id="${p.id}"><div class="grow"><div class="name">🎯 ${esc(p.subject)} ${p.minutes}分</div><div class="sub">${(p.days || []).length === 7 ? '毎日' : (p.days || []).map(x => DOW[x]).join('・')}</div></div><button class="more">⋯</button></div>`).join('')
      + slotsL.filter(p => p.repeat || p.date >= today).map(p => `<div class="row" data-id="${p.id}"><div class="grow"><div class="name">📅 ${esc(p.subject)} ${p.minutes}分 ${p.cal ? '⚓' : ''}</div><div class="sub">${p.repeat ? '毎週 ' + (p.days || []).map(x => DOW[x]).join('・') : esc(p.date)} ${esc(p.start || '')}${p.note ? ' · ' + esc(p.note) : ''}</div></div><button class="more">⋯</button></div>`).join(''))
      || '<p class="muted small">まだありません。</p>';
    $$('#plAll .row').forEach(r => { const p = this.items[r.dataset.id]; $('.more', r).onclick = () => p.type === 'goal' ? this.editGoal(p) : this.editSlot(p); });
    this.renderAnki();
  },
  slotRow(p, ds) {
    const done = (this.doneOn(ds)[p.subject] || 0) / 60000;
    return `<div class="row" data-id="${p.id}"><div class="time">${esc(p.start || '--:--')}</div><div class="grow"><div class="name">${esc(p.subject)} <span class="dur">${p.minutes}分</span> ${p.cal ? '⚓' : ''}</div><div class="sub">${p.note ? esc(p.note) + ' · ' : ''}今日の${esc(p.subject)} ${Math.round(done)}分</div></div><button class="go primary">▶</button><button class="more">⋯</button></div>`;
  },

  // ---------- すするanki ----------
  renderAnki() {
    const box = $('#plAnki'); if (!box) return;
    const a = lsGet('susuru_anki_for_study', null);
    if (!a) { box.innerHTML = '<p class="muted small">この端末ですするankiを開くと、週間プランの課題と連続記録がここに出ます。</p><button id="plAnkiGo">🧠 すするankiを開く</button>'; $('#plAnkiGo').onclick = () => openAnkiPlan(); return; }
    const st = a.streak || {};
    const tasks = (a.plans || []).flatMap(p => (p.tasks || []).map(t => Object.assign({ root: p.root, week: p.week }, t)));
    box.innerHTML = `<div class="anki-head">🔥 <b>${st.cur || 0}日連続</b>${st.doneToday ? `・今日 ${st.todayCount}問 ✅` : '・今日はまだ'}<small class="muted">（${new Date(a.at).getHours()}:${pad(new Date(a.at).getMinutes())} 時点）</small></div>`
      + (tasks.length ? tasks.map(t => `<div class="anki-task ${t.done ? 'done' : ''} ${t.locked || t.upcoming ? 'dim' : ''}"><div>${esc(t.title)}${t.overdue ? ' <span class="warn">期限すぎ</span>' : ''}</div><div class="bar"><i style="width:${Math.round((t.progress || 0) * 100)}%"></i></div><small class="muted">${esc(t.sub)}</small></div>`).join('') : '<p class="muted small">週間プランはありません。</p>')
      + `<button class="primary" id="plAnkiGo">🧠 週間プランの続きをする</button>`;
    $('#plAnkiGo').onclick = () => openAnkiPlan();
  },

  // ---------- 入力 ----------
  editGoal(p) {
    const isNew = !p; p = p || { type: 'goal', subject: Store.settings.subjects[0], minutes: 60, days: [0, 1, 2, 3, 4, 5, 6] };
    dialog(`<h3>${isNew ? '🎯 目標を足す' : '🎯 目標を直す'}</h3>
      <label>科目${subjectSelect('dSub', p.subject)}</label>
      <label>1日に何分<input type="number" id="dMin" min="1" value="${p.minutes}"></label>
      <label>曜日${dowPicker(p.days)}</label>`, isNew ? null : () => this.remove(p.id), () => {
      const days = dowValue(); if (!days.length) return toast('曜日を選んでください'), false;
      this.save(Object.assign({}, p, { subject: $('#dSub').value, minutes: Number($('#dMin').value) || 30, days }));
    });
  },
  editSlot(p) {
    const isNew = !p; p = p || { type: 'slot', subject: Store.settings.subjects[0], minutes: 60, date: dayStr(), start: '19:00', repeat: false, days: [new Date().getDay()], cal: true };
    dialog(`<h3>${isNew ? '📅 予定を足す' : '📅 予定を直す'}</h3>
      <label>科目${subjectSelect('dSub', p.subject)}</label>
      <div class="grid2"><label>何分<input type="number" id="dMin" min="1" value="${p.minutes}"></label><label>時刻<input type="time" id="dStart" value="${esc(p.start || '')}"></label></div>
      <label class="check"><input type="checkbox" id="dRep" ${p.repeat ? 'checked' : ''}> 毎週くり返す</label>
      <label id="dDateL">日付（くり返すときは、始める日）<input type="date" id="dDate" value="${esc(p.date || dayStr())}"></label>
      <label id="dDaysL">曜日${dowPicker(p.days)}</label>
      <label>メモ<input id="dNote" value="${esc(p.note || '')}" placeholder="例：英検の過去問 第2回"></label>
      <label class="check"><input type="checkbox" id="dCal" ${p.cal ? 'checked' : ''}> ⚓ 航海日誌・すするankiのカレンダーに出す</label>`, isNew ? null : () => this.remove(p.id), () => {
      const rep = $('#dRep').checked, days = dowValue();
      if (rep && !days.length) return toast('曜日を選んでください'), false;
      this.save(Object.assign({}, p, { subject: $('#dSub').value, minutes: Number($('#dMin').value) || 30, start: $('#dStart').value, repeat: rep, days, date: $('#dDate').value || dayStr(), note: $('#dNote').value.trim(), cal: $('#dCal').checked, wasCal: p.cal || $('#dCal').checked }));
    });
    const sync = () => { $('#dDaysL').hidden = !$('#dRep').checked; }; $('#dRep').onchange = sync; sync();
  },
};

function subjectSelect(id, cur) { const list = Store.settings.subjects.includes(cur) || !cur ? Store.settings.subjects : Store.settings.subjects.concat([cur]); return `<select id="${id}">${list.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`; }
function dowPicker(days = []) { return `<div class="dow">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}" ${days.includes(d) ? 'checked' : ''}><span>${DOW[d]}</span></label>`).join('')}</div>`; }
function dowValue() { return $$('#dialog .dow input:checked').map(x => Number(x.value)); }
// 入力の画面（onDel があれば「消す」、onSave が false を返したら閉じない）
function dialog(html, onDel, onSave) {
  const w = $('#dialog');
  w.innerHTML = `<div class="dialog-box">${html}<div class="btns">${onDel ? '<button class="danger" id="dDel">🗑️ 消す</button>' : ''}<button id="dCancel">やめる</button><button class="primary" id="dSave">保存</button></div></div>`;
  w.hidden = false;
  $('#dCancel').onclick = () => { w.hidden = true; };
  if (onDel) $('#dDel').onclick = () => { if (confirm('消しますか？')) { onDel(); w.hidden = true; } };
  $('#dSave').onclick = () => { if (onSave() !== false) w.hidden = true; };
}

// ---------- ⚓ 航海日誌・すするanki のカレンダー（susuru_anki_cal/{uid}） ----------
const CalLink = {
  ref() { return fs.collection('susuru_anki_cal').doc(S.user.uid); },
  toShared(p) {
    const end = p.start ? (() => { const [h, m] = p.start.split(':').map(Number); const t = h * 60 + m + (p.minutes || 0); return t < 24 * 60 ? `${pad(Math.floor(t / 60))}:${pad(t % 60)}` : '23:59'; })() : '';
    return { title: `📖 ${p.subject} ${p.minutes}分`, date: p.date || dayStr(), allDay: !p.start, startTime: p.start || '', endTime: end, location: '', notes: (p.note ? p.note + '\n' : '') + '（すする学習の予定）',
      recurrence: p.repeat ? { freq: 'weekly', interval: 1, daysOfWeek: (p.days || []).slice().sort(), endType: 'never', endDate: null, endCount: null } : null,
      excludedDates: p.skip || [], type: 'event', end: '', star: false, bigExam: false, at: Date.now() };
  },
  pushSlot(p) {
    if (!S.user) return;
    const ev = (!p.cal || p.del) ? { deleted: true, at: Date.now() } : this.toShared(p);
    this.ref().set({ events: { ['study_' + p.id]: ev }, updatedAt: Date.now() }, { merge: true }).catch(e => console.warn('航海日誌に書けませんでした', e));
  },
  // 毎日の学習時間（直近14日で変わった日だけ）を study.{日付} に書く。航海日誌の「できた事日記」が読む
  pushDaily(force) {
    clearTimeout(this._t);
    this._t = setTimeout(() => {
      if (!S.user) return;
      const sent = force ? {} : lsGet('study_cal_daily', {}), up = {};
      for (let i = 0; i < 14; i++) {
        const d = new Date(); d.setDate(d.getDate() - i); const ds = dayStr(d.getTime());
        const by = Plans.doneOn(ds), ms = Object.values(by).reduce((a, b) => a + b, 0);
        const v = { ms, subjects: by, at: Date.now() };
        if (!ms && !sent[ds]) continue;
        if (sent[ds] === ms) continue;
        up[ds] = v;
      }
      if (!Object.keys(up).length) return;
      // 日ごとに丸ごと置きかえる（科目が減った日も正しくなるように）
      this.ref().set({ study: up }, { mergeFields: Object.keys(up).map(k => new firebase.firestore.FieldPath('study', k)) }).then(() => {
        const s2 = lsGet('study_cal_daily', {}); Object.entries(up).forEach(([k, v]) => s2[k] = v.ms); lsSet('study_cal_daily', s2);
      }).catch(e => console.warn('航海日誌に学習時間を書けませんでした', e));
    }, force ? 3000 : 1500);
  },
};
