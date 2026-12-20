# すする学習 ⇄ AIY スピーカー：タイマー・ストップウォッチの同期の設計

この文書は、すする学習（`study/`）のタイマー・ストップウォッチ・ポモドーロを、管理者の自作 AIY スピーカー（Raspberry Pi + Google AIY Voice Kit）とそろえるための約束ごとです。
2026-12-12 時点（すする学習 1.7.0・すするanki 0.04.88）で、**すする学習の側（ウェブ・iOS/Android アプリの中のページ）はこの約束どおりに作ってあります**。スピーカーは Google ログインでつないでいます（6章）。

**1.8.0 で増えたもの**（2026-12-20。スピーカーは対応しなくても壊れない。対応するなら「ラップ」と言ったら `lap`）：
- 🏁 **ラップ**（ストップウォッチだけ）：`laps`・`lapName`（2章）、操作 `lap`・`lapName`（4章）、記録の `laps`（5章）。スピーカーが `{**st, ...}` で書きかえるなら、知らなくてもそのまま残る

**1.7.0 で増えたもの**（スピーカーも対応してほしいもの）：
- 📝 **過去問モード**：`mode: "exam"` と `exam: {start, face}`（2章・4章）。タイマーと同じ動きで、本番の時刻（例：本当は10時でも 9:00）から進むアナログ時計を出す
- 📂 **途中のセッション**：いまの計測を「置いておいて」別に始められる。置いたものは新しい文書 `susuru_study/{uid}/live/sessions`（2章の2）。操作 `park`・`restore`・`discard`（4章）
- ウェブは押したらすぐ自分の画面を動かし、トランザクションは後から追いつく（スピーカーは今まで通りトランザクションで書けばよい）スピーカーを作るときは、この文書と `docs/aiy/` だけを見れば作れるように書いています。

- **Python の見本**：`docs/aiy/susuru_study_sync.py`（この文書の4章・5章をそのまま Python にしたもの。状態の変え方は Firebase なしの関数なので、そのままテストできる）
- **ほかの開発セッションに渡す依頼文**：`docs/aiy/README.md`

- ウェブ側の実装：`study/js/timer.js`（状態の変え方）、`study/js/core.js`（記録の書き方）
- Firestore のルール：`docs/firestore.rules` の `susuru_study`（本人だけ読み書き。2026-12-10 に公開済み）
- すする学習はどこから開いても同じウェブのページ（ブラウザ・すするanki のアプリの中・すする学習の Android アプリ・iOS のすするアプリ）。だから、そろえる相手は「ウェブ」1種類だと思ってよい
- すする学習の設定の「タイマー・ストップウォッチを、同じアカウントのほかの端末とそろえる」が**オフの端末**は、この文書を読み書きしない（その端末の中だけで動く）。オンに戻したとき、クラウドが `idle` なら、その端末の計測をクラウドに乗せる

---

## 1. 考え方

- **「いまの計測」は Firestore の文書1つ**：`susuru_study/{uid}/live/timer`
  - スマホ・iPad・パソコン・スピーカーは、みんなこの文書を見て（リアルタイムの購読）、同じ時計を出す
  - 操作（始める・止める…）をした端末だけが、この文書を書きかえる。**1秒ごとには書かない**
- **時刻は「経過0にあたるサーバーの時刻（anchor）」で持つ**
  - 動いているときの経過 = `いまのサーバー時刻 − anchor`
  - 止めているときの経過 = `elapsed`（止めたときに入れる）
  - だから、どの端末も自分で数えれば同じ数字になる（通信が切れても数えつづけられる）
- **書きかえはトランザクションで**：2台が同時に押しても、どちらか1つだけが通る。`rev` が1ずつ増える
- **記録（学習の記録）は、段階を終わらせた端末が1回だけ書く**。記録の ID は計測から決まる（`t_{runId}_{round}`）ので、もし2台が書いても同じ記録が上書きされるだけ

## 2. 文書の形：`susuru_study/{uid}/live/timer`

| 項目 | 型 | 意味 |
|---|---|---|
| `v` | number | 形の版。いまは `1` |
| `runId` | string | 1回の計測（「はじめる」を押してから、やめるまで）の ID。記録の ID に使う |
| `mode` | `"stopwatch"` / `"timer"` / `"pomodoro"` / `"exam"` | 種類。`exam`＝📝 過去問（1.7.0〜。動きはタイマーと同じ） |
| `status` | `"idle"` / `"running"` / `"paused"` / `"done"` | `idle`=何もしていない、`done`=タイマーが鳴り終わって「OK」待ち |
| `subject` | string | 科目（例：英語） |
| `memo` | string | 何をするか（例：英単語 p.30〜45）。記録の `note` に入る。無くてもよい。**計測の途中でも書きかえられる**（下の `memo` 操作） |
| `anchor` | number (ms) | `running` のとき、経過0にあたる**サーバー**の時刻（Unix ミリ秒） |
| `elapsed` | number (ms) | `paused` / `done` のときの経過 |
| `duration` | number (ms) | タイマー・ポモドーロの今の段階の長さ。ストップウォッチと `anki` の段階は `0`（自動では終わらない） |
| `phase` | `"work"` / `"short"` / `"long"` / `"anki"` | ポモドーロの段階（ほかの種類はいつも `work`） |
| `round` | number | ポモドーロの何周目か（1から。セットをまたいでも数えつづける） |
| `pomo` | `{work, short, long, rounds, anki}` または `null` | ポモドーロの設定（分）。始めたときのものを持つ。`rounds` 周で1セット。`anki` が `false` でなければ、セットのあとに `anki` の段階 |
| `exam` | `{start, face}` または `null` | 過去問のときだけ。`start`＝本番の開始時刻 `"HH:MM"`（例 `"09:00"`。実際の時刻ではなく、試験に合わせた仮の時刻）。`face`＝文字盤の数字 `"arabic"`（1〜12）/ `"roman"`（I〜XII）/ `"none"`（なし）。始めるたびにランダム。スピーカーは時計を出さなければ `face` は使わない |
| `segStart` | number (ms) | 今の段階を始めたサーバー時刻（記録の「はじめ」） |
| `laps` | `[{at, name}]` | 🏁 ストップウォッチのラップ（1.8.0〜）。`at`＝ラップを押したときの経過（ms。古い順）、`name`＝なんのラップか（空でもよい）。ほかの種類はいつも `[]`。無いときは `[]` と同じ |
| `lapName` | string | いま計っているラップ（最後に押してから今まで）の名前。`lap` を押すと、これがそのラップの `name` になって空に戻る |
| `rev` | number | 書きかえるたびに +1 |
| `by` | string | 最後に書いた端末。ウェブは `web-xxxx`、スピーカーは **`aiy-` で始める**（例 `aiy-living`） |
| `at` | timestamp | 書いたときのサーバー時刻（`serverTimestamp()`） |

文書が無いときは `status: "idle"` と同じ。

### 2の2. 📂 途中のセッション：`susuru_study/{uid}/live/sessions`（1.7.0〜）

```
{ items: { "{runId}": { …live/timer と同じ形…, status: "paused", anchor: 0, elapsed: 置いたときの経過, parkedAt: 置いたサーバー時刻 } }, at }
```

- 置いたものは**止めた（paused）まま**。`rev`・`by`・`at` は入れない
- 置く・戻すは、`live/timer` とこの文書の**2つを1つのトランザクションで**書く（`items` は merge、消すときは `DELETE_FIELD`）
- ウェブは計測の画面の下に「📂 途中のセッション」として出す（「▶ 戻す」「⋯」→「終わって記録」「記録せずに消す」）

### 表示のしかた

```
経過    = status == running ? (サーバー時刻 − anchor) : elapsed
残り    = duration − 経過              （timer・pomodoro の work/short/long）
出す数字 = mode が stopwatch か phase が anki → 経過、それ以外 → 残り
本番の時刻（exam） = exam.start ＋ min(経過, duration)    例：start 09:00、経過 17分 → 9:17
```

## 3. 時計のずれ（サーバー時刻）

端末の時計はずれていることがあるので、`サーバー時刻 = 端末の時刻 + offset` で計算する。

- **ウェブ**：自分が書いた文書が返ってきたとき、`at`（サーバーが入れた時刻）− 書いた瞬間の端末の時刻 を offset にする
- **スピーカー**：Raspberry Pi は NTP（`systemd-timesyncd`）で合わせてあれば offset = 0 でよい。気になるなら、ウェブと同じやり方で求める
- 1秒より小さいずれは気にしない

## 4. 状態の変わり方

```
           start                    pause
  idle ───────────▶ running ◀──────────────▶ paused
   ▲                  │  resume                │
   │ stop / reset     │ 時間になった（timer）    │ stop / reset
   │                  ▼                        │
   └──── OK ────── done                        │
   └───────────────────────────────────────────┘
```

ポモドーロ（`pomo.rounds = 4` のとき）：

```
work(1) → short → [paused] work(2) → short → [paused] work(3) → short → [paused] work(4)
  → anki（すするanki の週間プランの続き。[paused] で待つ → 「開く」で running → 「終わった」で次へ）
  → long → [paused] work(5) → …
```

- 休けい（short・long）が終わったら、次の `work` は **`paused`・経過0** で止まって待つ（「始める」で `resume`）
- `pomo.anki === false` なら anki の段階は飛ばして、すぐ `long`

### 操作ごとの書きかえ（トランザクションの中で、いまの文書 `st` から次の文書を作る）

`now` = サーバー時刻。各操作は、条件に合わないときは**何も書かない**（もう誰かが押した）。

| 操作 | 条件 | 次の文書 |
|---|---|---|
| `start(mode, subject, minutes)` | `status != running` | 新しい `runId`、`status=running`、`anchor=now`、`segStart=now`、`elapsed=0`、`phase=work`、`round=1`、`duration`＝timer は分×60000・pomodoro は `pomo.work`×60000・stopwatch は0 |
| `pause` | `status == running` | `status=paused`、`elapsed = now − anchor` |
| `resume` | `status == paused` | `status=running`、`anchor = now − elapsed`（`segStart` が0なら `now`） |
| `stop`（終わって記録） | `status != idle` | 経過が1分以上で `phase==work` なら**記録を書く**。文書は `idle`（`mode`・`subject` は残す） |
| `reset`（記録せずにやめる） | `status != idle` | `idle` |
| `finish`（時間になった） | `status==running` かつ `duration>0` かつ `now − anchor ≥ duration` | 下の表 |
| `skip`（次へ・anki を終わった） | `status != idle` | `finish` と同じ（時間の条件なし。経過は `min(duration, 今の経過)`） |
| `ok` | `status == done` | `idle`（`mode`・`subject` は残す） |
| `memo(text)` | `status != idle` かつ `memo` が変わる | `memo` だけ変える |
| `lap`（🏁 ラップ） | `mode == stopwatch`、`status` が running か paused、今の経過 ＞ 最後の `laps[].at` | `laps` の最後に `{at: 今の経過, name: lapName}` を足し、`lapName=""` |
| `lapName(i, text)` | `status` が running か paused | `i < laps.length` なら `laps[i].name`、`i == laps.length` なら `lapName` を変える（同じなら書かない） |
| `start("exam", subject, minutes, start)` | `status != running` | timer と同じ（`duration`＝分×60000）。`exam = {start: "09:00" など, face: ランダム}` |
| `park`（置いておいて、別に始める） | `status` が running か paused | `sessions.items[runId]` ＝ いまの文書を paused にしたもの（`elapsed`＝その時の経過、`anchor=0`、`parkedAt=now`）。`live/timer` は `idle`（`mode`・`subject` は残す） |
| `restore(id)`（▶ 戻す） | `sessions.items[id]` がある | いまが running/paused なら、それを `park` と同じく置く。`live/timer` ＝ `items[id]`（`parkedAt` を除く。paused のまま。「つづけて」で再開）。`items[id]` は消す |
| `discard(id, save)`（置いたものを終わらせる） | `items[id]` がある | `items[id]` を消す。`save` で `phase==work`・経過1分以上なら記録（`end`＝`parkedAt`） |
| `ankiGo`（すするanki を開く） | `phase == anki` | `status=running`、`anchor = now − elapsed`、`segStart` が0なら `now`。スピーカーからは「すするanki始めた」で呼ぶとよい（開くのはスマホで） |

`finish` / `skip` の次の文書：

| いま | 次 | 記録 |
|---|---|---|
| timer・exam | `idle` の形で `status=done`、`elapsed=duration`（`mode`・`subject`・`runId`・`duration`・`exam` は残す） | 1分以上なら書く（exam は `kind:"exam"`、`tag:"📝 本番 09:00〜・60分"`） |
| pomodoro `work`、`round % rounds != 0` | `short`、running、`anchor=now`、`duration=short分` | 書く |
| pomodoro `work`、`round % rounds == 0`、anki あり | `anki`、paused、`anchor=0`、`elapsed=0`、`segStart=0`、`duration=0` | 書く |
| pomodoro `work`、`round % rounds == 0`、anki なし | `long`、running | 書く |
| pomodoro `anki` | `long`、running | anki の経過が1分以上なら、`kind:"anki"` で書く（ID `t_{runId}_{round}_anki`） |
| pomodoro `short` / `long` | `work`、`round+1`、paused、`anchor=0`、`elapsed=0`、`segStart=0`、`duration=work分` | なし |

「書く」は、`phase == work` で経過が1分以上のときだけ（1分未満の集中は記録しない）。

**時間になったのを見つけるのは、見ている全員**（ウェブもスピーカーも）。みんなが `finish` を投げても、トランザクションの条件で最初の1台だけが通る。スピーカーは、ほかの端末が閉じていても鳴らせるので、**スピーカーが動いていれば、スピーカーが鳴らして段階を進める**のがいちばん確実。

## 5. 記録の書き方：`susuru_study/{uid}/logs/{YYYY-MM}`

1か月ごとの文書に、`items.{記録のID}` として入れる（`set(..., merge: true)`）。月は**はじめの時刻の、日本時間の月**。

```json
{
  "items": {
    "t_m4abc12_3": {
      "id": "t_m4abc12_3", "start": 1765340000000, "end": 1765341500000, "ms": 1500000,
      "kind": "pomodoro", "subject": "英語", "tag": "🍅 3回目", "note": "英単語 p.30〜45", "updatedAt": 1765341500123
    }
  },
  "month": "2026-12"
}
```

- `kind`：`stopwatch` / `timer` / `pomodoro` / `audio` / `anki` / `manual`
- ID：計測からの記録は `t_{runId}_{round}`（ストップウォッチ・タイマーは round=1）
- `tag`：ポモドーロは `🍅 {round}回目`、anki の段階は `📅 週間プラン（{n}セット目のあと）`、ほかは `""`
- `note`：そのときの `memo`（何をしたか）。ウェブは記録のあとに「何をしましたか？」と聞いて書きかえる（同じ ID を `updatedAt` を新しくして上書き）。スピーカーは `memo` をそのまま入れればよい
- `laps`（1.8.0〜、ストップウォッチでラップを押したときだけ）：`[{ms, name}]`。押したところで区切った各ラップの長さ。最後（最後に押してから終わりまで）も1つで、名前は `lapName`。合計は `ms` と同じ。ウェブは記録のあとにラップの名前も直せる
- anki の段階の記録は `kind:"anki"`、`subject:"すするanki"`、`note:""`
- `start`・`end` は日本時間でその日の学習時間に数えられる（航海日誌の「できた事日記」にも出る。航海日誌へはウェブが書くので、スピーカーは書かなくてよい）
- `updatedAt` は書いた端末のミリ秒。同じ ID なら新しいほうが勝つ
- 消すときは `del: true` を付けて上書き（本当には消さない）

## 6. スピーカー側の作り方（おすすめ）

### つなぎ方

**いま使っているのは Google ログイン**（2026-12-11、スピーカー側がこちらに決めた）。スピーカーは管理者と同じ Google アカウントで Firebase にログインし、
ふつうのユーザーとして読み書きする。Firestore のルール（`docs/firestore.rules` の `susuru_study/{userId}`：本人だけ読み書きできる）をそのまま通るので、
**ルールの変更は要らない**。気をつけること：

- 読み書きするのは、ログインした人の UID（= 管理者の UID）の `susuru_study/{uid}/…` だけ。ほかの UID はルールで断られる
- ログインのトークン（リフレッシュトークン）は Raspberry Pi の中だけに置く（`chmod 600`。**リポジトリには入れない**）。ID トークンは1時間で切れるので、リフレッシュトークンで取り直す
- ルールを通るので、ウェブと同じく `rev`・トランザクションの約束（上の「2.」〜「4.」）を守れば、ほかの端末とぶつからない
- ウェブのしくみ（ポモドーロの anki の段階など）が変わったら、この文書を先に直す。1.6.1 から、anki の段階で計っている途中の「🧠 すするankiをもう一度開く」は時計にさわらない（前は計った時間が0に戻っていた）

#### 別のやり方：Admin SDK（サービスアカウント）

最初に考えていたやり方。管理者だけが使うので簡単だが、ルールを通らない（何でも読み書きできる）ので、いまは使っていない。

1. Firebase コンソール →（すするanki のプロジェクト `susuruanki`）→ プロジェクトの設定 → サービスアカウント → 「新しい秘密鍵を生成」
2. その JSON を Raspberry Pi の `~/.config/susuru/sa.json` に置く（`chmod 600`。**リポジトリには入れない**）
3. `pip install firebase-admin`
4. 自分の UID（`gIAmjFfGLGWHyk6PZuP1q86mQ5x1`）の文書だけを読む・書くように、コードで決めうちにする

Admin SDK は Firestore のルールを通らない（何でも読み書きできる）ので、鍵は大事にしまうこと。
ルールを通したいときは、メールとパスワードのログイン（Identity Toolkit の REST）で ID トークンを取り、Firestore の REST API を使う方法もある（そのときは購読の代わりに数秒ごとの読み直しになる）。

### 動きのひな形（Python）

（下のひな形と見本は Admin SDK で書いてある。Google ログインのときは、`db` の作り方だけを、ログインした人のトークンで作る Firestore のクライアント（例：`google.oauth2.credentials.Credentials` を `google.cloud.firestore.Client(project="susuruanki", credentials=…)` に渡す）に替えれば、あとは同じ）

**全部入りの見本は `docs/aiy/susuru_study_sync.py`** にあります（`finish`・`stop`・記録の書き込み・読み上げる言葉まで）。下は考え方がわかる短い版です。

```python
import time, uuid, threading
import firebase_admin
from firebase_admin import credentials, firestore

UID = "gIAmjFfGLGWHyk6PZuP1q86mQ5x1"
DEVICE = "aiy-living"
firebase_admin.initialize_app(credentials.Certificate("/home/pi/.config/susuru/sa.json"))
db = firestore.client()
live = db.document(f"susuru_study/{UID}/live/timer")
state = {}

def now_ms():           # NTP で合っていれば、これがサーバー時刻
    return int(time.time() * 1000)

def elapsed(st):
    return now_ms() - st["anchor"] if st.get("status") == "running" else st.get("elapsed", 0)

def on_snap(docs, changes, read_time):
    global state
    state = docs[0].to_dict() if docs and docs[0].exists else {"status": "idle"}
live.on_snapshot(on_snap)

@firestore.transactional
def _apply(tx, fn):
    snap = live.get(transaction=tx)
    cur = snap.to_dict() if snap.exists else {"status": "idle", "rev": 0}
    nxt = fn(dict(cur))
    if nxt is None:
        return None
    nxt.update(rev=cur.get("rev", 0) + 1, by=DEVICE, at=firestore.SERVER_TIMESTAMP, v=1)
    tx.set(live, nxt)
    return nxt

def apply(fn):
    return _apply(db.transaction(), fn)

# 例：「ポモドーロをはじめて」
def start_pomodoro(subject="英語", pomo=None):
    pomo = pomo or {"work": 25, "short": 5, "long": 15, "rounds": 4, "anki": True}
    t = now_ms()
    return apply(lambda st: None if st.get("status") == "running" else dict(
        runId=uuid.uuid4().hex[:12], mode="pomodoro", status="running", subject=subject,
        anchor=t, elapsed=0, segStart=t, duration=pomo["work"] * 60000,
        phase="work", round=1, pomo=pomo))

def pause():
    t = now_ms()
    return apply(lambda st: None if st.get("status") != "running" else {**st, "status": "paused", "elapsed": t - st["anchor"]})

def resume():
    t = now_ms()
    return apply(lambda st: None if st.get("status") != "paused" else {**st, "status": "running", "anchor": t - st.get("elapsed", 0), "segStart": st.get("segStart") or t})

# 1秒ごとに：時間になったら finish（4章の表のとおり。記録も書く）、残りを読み上げ・LED に出す
def loop():
    while True:
        st = state
        if st.get("status") == "running" and st.get("duration") and elapsed(st) >= st["duration"]:
            finish()   # 4章の表のとおりに作る。通ったら音を鳴らす
        time.sleep(1)
```

`finish()`・`stop()`・記録の書き込みは、4章・5章の表をそのまま写せば作れます（ウェブの `Timer.finishPhase` / `Timer.stop` / `sessionOf` が同じことをしています）。

### 声の操作の例（AIY の Assistant / ローカルの音声認識で）

| 言うこと | すること |
|---|---|
| 「ポモドーロはじめて」「英語のポモドーロ」 | `start_pomodoro(subject)` |
| 「タイマー 30分」 | `start("timer", minutes=30)` |
| 「ストップウォッチ」 | `start("stopwatch")` |
| 「止めて」「ちょっと待って」 | `pause()` |
| 「つづけて」「再開」 | `resume()`（ポモドーロで次の集中を待っているときもこれ） |
| 「終わり」 | `stop()`（記録する） |
| 「あと何分？」 | 残りを読み上げ |
| 「すするanki 始めた」 | anki の段階で `anki_go()`（計りはじめる） |
| 「すするanki 終わった」 | anki の段階で `skip()` |
| 「やることは英単語」 | `set_memo("英単語")` |
| 「やめる」「記録しないで」 | `stop(save=False)` |
| 「9時からの過去問 60分」「過去問 50分」 | `exam(minutes=60, start="09:00")`（時刻を言わなければ設定の `examStart`、なければ 9:00） |
| 「いま何時？」（過去問のとき） | 本番の時刻（`exam_clock`）を読み上げ：「本番の時計で9時17分です」 |
| 「置いておいて」「別のを始める」 | `park()` |
| 「さっきのに戻して」「英語のに戻して」 | `restore(id)`（`parkedAt` が新しいもの、または科目が合うもの） |
| 「置いてあるのは？」 | `parked` の数と科目を読み上げ |

### スピーカーが鳴らすとき

- `work` が終わった：「おつかれさま。5分休けいです」
- 休けいが終わった：「休けいおわり。つづけてと言うと、次の集中を始めます」
- 1セット終わった（`anki` に入った）：「1セット終わりました。すするankiで週間プランの続きをしましょう」
- タイマー（`done`）：アラーム音
- 過去問（`exam` が `done`）：「試験時間おわりです。手を止めてください」。本番と同じように、終わる5分前に「あと5分です」と言うとよい
- 置いたセッションに戻った：「置いておいたセッションに戻しました。つづけてと言うと、再開します」

### 読むと便利なもの（スピーカーは読むだけ）

| 場所 | 中身 | 使いみち |
|---|---|---|
| `susuru_study/{uid}` の `settings` | `subjects`（科目の一覧）、`pomo`（`{work, short, long, rounds, anki?}` 分）、`timerMin`、`examStart`（過去問の本番の開始 `"HH:MM"`）、`examMin`（過去問の分） | 「英語のポモドーロ」の科目の聞き取り、ポモドーロ・タイマーの初期値。`pomo.anki` が無いときは「あり」 |
| `susuru_study/{uid}/meta/plans` の `items.{id}` | 目標 `{type:"goal", subject, minutes, days:[0-6]}`、予定 `{type:"slot", subject, minutes, date:"YYYY-MM-DD", start:"HH:MM", repeat, days, skip:[日付], note}`。`del:true` は消したもの | 「今日の予定は？」「今日あと何分？」 |
| `susuru_study/{uid}/meta/anki` | `{at, plans:[{id, root, week, tasks:[{key, title, sub, done, progress, locked, upcoming, optional, overdue}]}], streak:{cur, best, doneToday, total, todayCount}}`（すするanki が書く） | 「すするankiの残りは？」「連続何日？」 |
| `susuru_study/{uid}/logs/{YYYY-MM}` | 5章の記録 | 「今日は何分勉強した？」（日本時間のその日に `start` がある、`del` でないものの `ms` の合計） |

曜日の `days` は 0=日〜6=土（JavaScript の `getDay()` と同じ）。

## 7. ためすこと（スピーカーを作ったら）

1. スマホのすする学習でストップウォッチを始める → スピーカーが同じ経過を言える
2. スピーカーで「止めて」→ スマホの表示がすぐ止まる（`by` が `aiy-…` になっている）
3. スマホを閉じたまま、ポモドーロの `work` が終わる → スピーカーが鳴らし、`logs/{月}` に記録が1件だけ入る
4. スマホとスピーカーで同時に「一時停止」→ `rev` は1つだけ増える
5. ネットを切ったスピーカーが戻ったとき、古い状態で上書きしない（必ずトランザクションで読み直してから書く）
6. スピーカーで「何するの？」→「英単語」と答えて `memo` を変える → スマホの「✏️ 何をする？」が同じになる
7. 1セット終わって `anki` の段階になる → スマホで「すするankiで週間プランの続き」→ スピーカーで「すするanki終わった」→ 長い休けいになり、`kind:"anki"` の記録が1件入る
8. スピーカーで「過去問 60分」→ スマホにアナログ時計が出て、9:00 から進む。60分で鳴って、`kind:"exam"` の記録が1件入る
9. スマホでストップウォッチ中に「📂 置いておいて、別に始める」→ スピーカーの「置いてあるのは？」で1件。スピーカーで「さっきのに戻して」→ スマホが同じ経過の paused になる

## 8. これから変えるときの約束

- 文書の形を変えるときは `v` を上げて、古い `v` を読めるようにしておく
- 新しい項目を足すのはよい（知らない項目は、ほかの端末がそのまま残す。ウェブはトランザクションで文書を丸ごと作り直すので、**ウェブ側にも足すこと**）
