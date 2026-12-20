# AIY スピーカー開発に渡すもの

すする学習のタイマー・ストップウォッチ・ポモドーロを、自作の AIY スピーカー（Raspberry Pi + Google AIY Voice Kit）とそろえるための資料です。
スピーカーを作る開発セッション（Claude など）には、下の「依頼文」をそのまま貼ってください。

| ファイル | 中身 |
|---|---|
| [`../study-aiy-sync.md`](../study-aiy-sync.md) | 同期の約束（文書の形・状態の変わり方・記録の書き方・ためすこと） |
| [`susuru_study_sync.py`](susuru_study_sync.py) | Python の見本。状態の変え方（Firebase なし）＋ Firestore でのつなぎ（Google ログインのクライアントを渡す）＋読み上げる言葉 |
| [`../firestore.rules`](../firestore.rules) | Firestore のルール（`susuru_study` は本人だけ。Google ログインならそのまま通る） |

2026-12-20 時点：すする学習 1.8.0（🏁 ストップウォッチのラップ `laps`・`lapName`・操作 `lap`）。1.7.0 で 📝 過去問モードと 📂 途中のセッションが増えた（設計書のはじめの「1.7.0 で増えたもの」）。ウェブの実装は `study/js/timer.js`・`study/js/core.js`。

---

## 依頼文（ここから下をコピー）

自作の AIY スピーカー（Raspberry Pi + Google AIY Voice Kit、Python）に、「すする学習」というウェブアプリのタイマー・ストップウォッチ・ポモドーロと同期する機能を作ってください。

**同期の約束（これがいちばん大事）**
- 設計書：https://github.com/susuruchachi/-anki0.02.03.000-0-c/blob/main/docs/study-aiy-sync.md
- Python の見本（そのまま使ってよい）：https://github.com/susuruchachi/-anki0.02.03.000-0-c/blob/main/docs/aiy/susuru_study_sync.py
- ウェブ側の実装（答え合わせ用）：https://github.com/susuruchachi/-anki0.02.03.000-0-c/blob/main/study/js/timer.js

**要点**
- Firebase プロジェクト `susuruanki` の Firestore、文書 `susuru_study/{uid}/live/timer` 1つが「いまの計測」。スマホ・パソコン・スピーカーはみんなこれを購読して同じ時計を出す
- 時刻は `anchor`（経過0にあたるサーバー時刻、Unix ミリ秒）で持つ。1秒ごとには書かない。書くのは操作したときだけ、必ずトランザクションで、`rev` を +1、`by` は `aiy-` で始める
- 時間になったら、見ている端末みんなが `finish` を投げるが、トランザクションの条件で1台だけ通る。スピーカーは常に動いているので、鳴らして段階を進める役をいちばん確実にこなせる
- 学習の記録は `susuru_study/{uid}/logs/{YYYY-MM}` の `items.{id}` に merge で書く（月は日本時間）。ID は `t_{runId}_{round}` なので二重には入らない
- ポモドーロは `pomo.rounds` 周で1セット。セットのあとに `anki`（すするankiの週間プランの続き。スマホでやる）の段階があり、終わったら長い休けい
- つなぎ方は Google ログイン（本人と同じアカウント。トークンは Pi の中だけ、chmod 600、リポジトリに入れない）。読み書きするのは UID `gIAmjFfGLGWHyk6PZuP1q86mQ5x1` の文書だけ（ルールもそうなっている）
- 📝 過去問モード：`mode:"exam"`、`exam:{start:"09:00", face}`。タイマーと同じ動きで、本番の時刻（仮の開始時刻＋経過）を読み上げられる
- 📂 途中のセッション：`live/sessions` の `items.{runId}` に置いておく（paused のまま）。置く・戻すは `live/timer` と2つを1つのトランザクションで
- 文書の形を変えたくなったら、スピーカーだけで変えずに相談してください（ウェブ側も直す必要がある。設計書の8章）

**作ってほしいこと**
1. 声で操作：はじめる（ストップウォッチ／タイマー◯分／「英語のポモドーロ」／「9時からの過去問60分」）、止めて、つづけて、終わり、記録しないでやめる、あと何分？、（過去問で）いま何時？、すするanki始めた／終わった、「やることは◯◯」、置いておいて／さっきのに戻して／置いてあるのは？
2. 段階が変わったら読み上げ・チャイム（ほかの端末で操作したときも）
3. 時間になったら鳴らして段階を進める・記録を書く
4. あれば：「今日は何分勉強した？」「今日の予定は？」（設計書6章の「読むと便利なもの」）
5. 設計書7章の「ためすこと」を通す
