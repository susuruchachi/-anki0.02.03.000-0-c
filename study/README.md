# すする学習（study/）

すするanki と同じサイト・同じ Firebase（susuruanki）で動く、学習の時間と音声のアプリ。

- 公開URL：https://susuruchachi.github.io/-anki0.02.03.000-0-c/study/
- 版：`js/core.js` の `STUDY_VERSION`（すするanki の APP_VERSION とは別）
- ファイル：`js/core.js`（Firebase・保存・記録の同期）／`js/audio.js`（音声）／`js/timer.js`（計測・ポモドーロ）／`js/records.js`（記録・エクスポート）／`js/app.js`（画面・設定）
- データ：Firestore `susuru_study/{uid}` 以下、本人だけ（`docs/firestore.rules`）
- AIY スピーカーとの同期：`docs/study-aiy-sync.md`（渡す資料と Python の見本は `docs/aiy/`）

## これからの段階

1. ✅ 音声・計測・記録・エクスポート（1.0.0）
2. ✅ 学習予定（科目と時間の予定）・航海日誌のカレンダーへ出す・すするankiの暗記の進み具合・週の振り返り（1.1.0）
3. ✅ 計画の相談相手（1.2.0）（すするanki に登録した AI のキー）
4. ✅ iOS のランチャー（1.3.0。Android はすするankiのアプリの中から開く）「すするアプリ」のタイル（バックグラウンド再生）・Android の入り口
