// ================================================================
// すする学習：💬 計画の相談相手（AI）
//  ・すするanki に登録した AI のキー（自分のキー：localStorage susuru_anki_ai_keys・Firestore susuru_anki_ai/{uid}、
//    家族のキー：susuru_anki_ai_family の members に自分がいるもの）を、そのまま使う。キーはここでは入力しない
//  ・相談するたびに、いまの目標・予定・この2週間の記録・すするankiの週間プラン・これからのテストを AI に渡す
//  ・AI が予定・目標を提案したときは、最後に ```json {"add":[…]} ``` を付けてもらい、「この案を入れる」で入れられる
//  ・会話は localStorage study_coach と susuru_study/{uid}/meta/coach（最新 40 件）
// ================================================================
const GEMINI_MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'];
const OR_MODELS = ['google/gemini-2.0-flash-exp:free', 'meta-llama/llama-3.3-70b-instruct:free', 'deepseek/deepseek-chat-v3-0324:free', 'qwen/qwen-2.5-72b-instruct:free'];

const Coach = {
  msgs: lsGet('study_coach', []), // [{ role: 'user'|'ai', text, at, model }]
  keys: { gemini: [], openrouter: [] },
  exams: [],
  busy: false,

  init() {
    $('#coachOpen').onclick = () => this.open();
    $('#coachClose').onclick = () => { $('#coach').hidden = true; };
    $('#coachSend').onclick = () => this.send();
    $('#coachInput').onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) this.send(); };
    $('#coachClear').onclick = () => { if (confirm('相談の記録を消しますか？')) { this.msgs = []; this.save(); this.render(); } };
    $$('#coachQuick button').forEach(b => b.onclick = () => { $('#coachInput').value = b.dataset.q; this.send(); });
    window.addEventListener('study-auth', () => this.loadCloud());
  },
  open() { $('#coach').hidden = false; this.render(); this.loadKeys(); setTimeout(() => $('#coachInput').focus(), 50); },
  save() {
    this.msgs = this.msgs.slice(-40); lsSet('study_coach', this.msgs);
    if (S.user) userRef().collection('meta').doc('coach').set({ msgs: this.msgs, at: Date.now() }).catch(e => console.warn(e));
  },
  async loadCloud() {
    if (!S.user) return;
    try { const d = await userRef().collection('meta').doc('coach').get(); const r = d.exists ? d.data().msgs || [] : [];
      const last = m => (m[m.length - 1] || {}).at || 0; if (last(r) > last(this.msgs)) { this.msgs = r; lsSet('study_coach', r); this.render(); } } catch (e) { console.warn(e); }
  },
  async loadKeys() {
    const parse = v => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\n,]+/)).map(k => String(k).replace(/\s/g, '')).filter(k => k.length >= 10))];
    const k = lsGet('susuru_anki_ai_keys', {}) || {};
    const out = { gemini: parse(k.gemini), openrouter: parse(k.openrouter) };
    if (S.user) {
      try { const d = await fs.collection('susuru_anki_ai').doc(S.user.uid).get(); const c = d.exists && d.data().keys; if (c) { parse(c.gemini).forEach(x => out.gemini.includes(x) || out.gemini.push(x)); parse(c.openrouter).forEach(x => out.openrouter.includes(x) || out.openrouter.push(x)); } } catch (e) {}
      try { const s = await fs.collection('susuru_anki_ai_family').where('members', 'array-contains', S.user.uid).get();
        s.docs.map(d => d.data()).filter(d => d.share !== false).forEach(f => { parse(f.keys && f.keys.gemini).forEach(x => out.gemini.includes(x) || out.gemini.push(x)); parse(f.keys && f.keys.openrouter).forEach(x => out.openrouter.includes(x) || out.openrouter.push(x)); }); } catch (e) {}
      // これからのテスト・期限（すするanki のカレンダー・航海日誌の予定）
      try { const d = await fs.collection('susuru_anki_cal').doc(S.user.uid).get(); const ev = (d.exists && d.data().events) || {}, today = dayStr(), lim = dayStr(Date.now() + 90 * 86400000);
        this.exams = Object.values(ev).filter(e => e && !e.deleted && e.date >= today && e.date <= lim && (['test', 'exam', 'deadline'].includes(e.type) || e.bigExam)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 15).map(e => `${e.date} ${e.title}${e.bigExam ? '（重要な試験）' : ''}`); } catch (e) {}
    }
    this.keys = out;
    $('#coachNoKey').hidden = !!(out.gemini.length + out.openrouter.length);
  },

  context() {
    const s = Store.settings, today = dayStr();
    const days = []; for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const ds = dayStr(d.getTime()); const by = Plans.doneOn(ds); const t = Object.entries(by).map(([k, v]) => `${k}${Math.round(v / 60000)}分`).join('・'); days.push(`${ds}(${DOW[d.getDay()]}) ${t || 'なし'}`); }
    const goals = Plans.list('goal').map(p => `${p.subject} ${p.minutes}分（${(p.days || []).length === 7 ? '毎日' : (p.days || []).map(x => DOW[x]).join('')}）`);
    const slots = Plans.list('slot').filter(p => p.repeat || p.date >= today).map(p => `${p.repeat ? '毎週' + (p.days || []).map(x => DOW[x]).join('') : p.date} ${p.start || ''} ${p.subject} ${p.minutes}分${p.note ? '（' + p.note + '）' : ''}`);
    const a = lsGet('susuru_anki_for_study', null);
    const anki = a ? (a.plans || []).flatMap(p => (p.tasks || []).map(t => `${t.title}：${t.done ? '終わり' : t.sub}`)) : [];
    const notes = Store.list().filter(x => x.note && x.start > Date.now() - 14 * 86400000).slice(0, 15).map(x => dayStr(x.start).slice(5) + ' ' + (x.subject || '') + '：' + x.note);
    const rv = lsGet('study_reviews', {}); const rvs = Object.entries(rv).sort().slice(-2).map(([k, v]) => `${k}の週：${v.text}`);
    return `今日：${today}（${DOW[new Date().getDay()]}）${new Date().getHours()}時
科目：${s.subjects.join('・')}
ポモドーロ：集中${s.pomo.work}分・休けい${s.pomo.short}分・${s.pomo.rounds}周で1セット${s.pomo.anki !== false ? '（セットごとにすするankiの週間プラン）' : ''}
いまの目標：${goals.join(' / ') || 'なし'}
いまの予定：${slots.join(' / ') || 'なし'}
この2週間の学習：
${days.join('\n')}
すするanki（暗記アプリ）の今週の課題：${anki.join(' / ') || 'わからない'}${a && a.streak ? `（連続${a.streak.cur}日）` : ''}
これからのテスト・期限：${this.exams.join(' / ') || 'わからない'}
${notes.length ? '最近やったこと：' + notes.join(' / ') + '\n' : ''}${rvs.length ? '最近の振り返り：' + rvs.join(' / ') : ''}`;
  },
  system() {
    return `あなたは「すする学習」というアプリの中の、勉強の計画の相談相手です。相手は自分で勉強を進めている学生です。
- やさしい日本語で、短く（だいたい300字まで）答える。箇条書きを使ってよい
- 下の「いまのようす」を見て、具体的に（科目・曜日・時刻・分で）提案する。無理のない量にする。できていることはほめる
- 予定や目標を入れる提案をするときだけ、答えの最後に次の形の JSON を1つ付ける（説明の文には JSON のことを書かない）：
\`\`\`json
{"add":[{"type":"goal","subject":"英語","minutes":60,"days":[1,2,3,4,5]},{"type":"slot","subject":"数学","minutes":45,"date":"YYYY-MM-DD","start":"19:00","repeat":false,"days":[],"note":"…"}]}
\`\`\`
  days は曜日の数（0=日,1=月…6=土）。repeat:true なら毎週 days の曜日（date はその日から）。subject は科目の一覧にあるものを使う
- 医療・お金など勉強と関係ないことは、ていねいにことわる

いまのようす：
${this.context()}`;
  },

  async send() {
    const inp = $('#coachInput'), q = inp.value.trim(); if (!q || this.busy) return;
    if (!(this.keys.gemini.length + this.keys.openrouter.length)) await this.loadKeys();
    if (!(this.keys.gemini.length + this.keys.openrouter.length)) return toast('すするankiの設定で AI のキーを入れてください');
    inp.value = ''; this.msgs.push({ role: 'user', text: q, at: Date.now() }); this.busy = true; this.render();
    try {
      const { text, model } = await this.ask(this.system(), this.msgs.slice(-12));
      this.msgs.push({ role: 'ai', text, at: Date.now(), model });
    } catch (e) { this.msgs.push({ role: 'ai', text: '⚠️ ' + e.message, at: Date.now(), err: true }); }
    this.busy = false; this.save(); this.render();
  },
  async ask(system, history) {
    const errs = [];
    for (const key of this.keys.gemini) for (const m of GEMINI_MODELS) {
      try {
        const body = { systemInstruction: { parts: [{ text: system }] }, contents: history.filter(x => !x.err).map(x => ({ role: x.role === 'user' ? 'user' : 'model', parts: [{ text: x.text }] })), generationConfig: { temperature: 0.6, maxOutputTokens: 1500 } };
        const r = await fetchT(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 30000);
        if (!r.ok) { errs.push(`Gemini ${m} ${r.status}`); if (r.status === 400 || r.status === 401 || r.status === 403) break; continue; }
        const d = await r.json(); const t = ((d.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
        if (t.trim()) return { text: t.trim(), model: 'Gemini ' + m };
      } catch (e) { errs.push(`Gemini ${m} ${e.message}`); }
    }
    // OpenRouter の無料モデル：すするanki が覚えている一覧（susuru_anki_or_models）があれば、その上位から
    const cached = (lsGet('susuru_anki_or_models', null) || {}).list || [];
    const orModels = [...new Set(cached.filter(Boolean).sort((a, b) => b.s - a.s).map(x => x.id).slice(0, 5).concat(OR_MODELS))].slice(0, 7);
    for (const key of this.keys.openrouter) for (const m of orModels) {
      try {
        const r = await fetchT('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'HTTP-Referer': location.origin, 'X-Title': 'susuru study' },
          body: JSON.stringify({ model: m, temperature: 0.6, max_tokens: 1500, messages: [{ role: 'system', content: system }].concat(history.filter(x => !x.err).map(x => ({ role: x.role === 'user' ? 'user' : 'assistant', content: x.text }))) }) }, 40000);
        if (!r.ok) { errs.push(`OpenRouter ${m} ${r.status}`); if (r.status === 401 || r.status === 402) break; continue; }
        const d = await r.json(); const t = d.choices?.[0]?.message?.content || '';
        if (String(t).trim()) return { text: String(t).trim(), model: 'OpenRouter ' + m.replace(/:free$/, '') };
      } catch (e) { errs.push(`OpenRouter ${m} ${e.message}`); }
    }
    console.warn(errs);
    throw new Error('AI につながりませんでした（回数の上限か、通信を確かめてください）');
  },

  // 答えの最後の ```json {"add":[…]} ``` を取り出す
  proposal(text) {
    const m = String(text).match(/```(?:json)?\s*(\{[\s\S]*?"add"[\s\S]*?\})\s*```\s*$/);
    if (!m) return null;
    try { const j = JSON.parse(m[1]); return Array.isArray(j.add) && j.add.length ? { items: j.add, body: text.slice(0, m.index).trim() } : null; } catch (e) { return null; }
  },
  applyProposal(i) {
    const p = this.proposal(this.msgs[i].text); if (!p) return;
    let n = 0;
    p.items.forEach(x => {
      const subject = String(x.subject || '').trim(); if (!subject) return;
      if (!Store.settings.subjects.includes(subject)) { Store.settings.subjects.push(subject); Store.saveSettings(); }
      const days = (Array.isArray(x.days) ? x.days : []).map(Number).filter(d => d >= 0 && d <= 6);
      if (x.type === 'goal') { if (!days.length) return; Plans.save({ type: 'goal', subject, minutes: Math.max(1, Number(x.minutes) || 30), days }); n++; }
      else if (x.type === 'slot') { const date = /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : dayStr(); if (x.repeat && !days.length) return;
        Plans.save({ type: 'slot', subject, minutes: Math.max(1, Number(x.minutes) || 30), date, start: /^\d{1,2}:\d{2}$/.test(x.start || '') ? x.start.padStart(5, '0') : '', repeat: !!x.repeat, days, note: String(x.note || '').slice(0, 100), cal: true, wasCal: true }); n++; }
    });
    this.msgs[i].applied = true; this.save(); this.render();
    toast(`📅 ${n}件 入れました（「予定」で直せます）`);
  },

  render() {
    const box = $('#coachLog'); if (!box) return;
    box.innerHTML = (this.msgs.length ? '' : '<p class="muted small">「今週の計画を立てて」「テストまでの計画」「最近サボりぎみ…」など、なんでも相談してください。いまの目標・予定・記録・すするankiの課題・これからのテストを見て答えます。</p>')
      + this.msgs.map((m, i) => {
        const p = m.role === 'ai' ? this.proposal(m.text) : null, body = p ? p.body : m.text;
        return `<div class="msg ${m.role}${m.err ? ' err' : ''}"><div class="bubble">${fmtMsg(body)}</div>${p ? `<div class="prop">${p.items.map(x => `<div>• ${x.type === 'goal' ? '🎯' : '📅'} ${esc(x.subject)} ${esc(x.minutes)}分 ${x.type === 'goal' || x.repeat ? ((x.days || []).length === 7 ? '毎日' : '毎週' + (x.days || []).map(d => DOW[d] || '').join('')) : esc(x.date || '')} ${esc(x.start || '')}</div>`).join('')}<button class="primary" data-apply="${i}" ${m.applied ? 'disabled' : ''}>${m.applied ? '✅ 入れました' : '📅 この案を入れる'}</button></div>` : ''}${m.model ? `<small class="muted">🤖 ${esc(m.model)}</small>` : ''}</div>`;
      }).join('') + (this.busy ? '<div class="msg ai"><div class="bubble">考えています…</div></div>' : '');
    $$('[data-apply]', box).forEach(b => b.onclick = () => this.applyProposal(Number(b.dataset.apply)));
    box.scrollTop = box.scrollHeight;
  },
};

function fmtMsg(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^[-*・] /gm, '• ').replace(/\n/g, '<br>'); }
function fetchT(url, opts, ms) { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); return fetch(url, Object.assign({}, opts, { signal: c.signal })).finally(() => clearTimeout(t)); }
