"""すする学習 ⇄ AIY スピーカー：タイマー同期の見本（Python 3.9+）

docs/study-aiy-sync.md の約束を、そのまま Python にしたもの。
ウェブ側（study/js/timer.js の Timer.start / pause / resume / stop / finishPhase / sessionOf）と同じ動きをする。

- 前半「状態の変え方」は Firebase を使わない純粋な関数（いまの文書 → 次の文書・記録）。テストしやすいように分けてある
- 後半「Firestore とのつなぎ」は google-cloud-firestore のクライアント（db）を渡して使う。
  いまスピーカーは Google ログイン（本人と同じアカウント）でつないでいるので、そのクライアントを StudySync(db=…) に渡す。
  db を渡さないときは、前のやり方の firebase-admin（サービスアカウント）でつなぐ
- 1.7.0 から：📝 過去問モード（mode "exam"）と、📂 途中のセッション（live/sessions に置いておく・戻す）
- 使い方は一番下の if __name__ == "__main__" を見る

このファイルはリポジトリの docs/aiy/ に置いてある見本。スピーカーの本番のコードは、スピーカー側のリポジトリで育てる。
"""
from __future__ import annotations

import random
import string
import threading
import time
from datetime import datetime, timedelta, timezone

UID = "gIAmjFfGLGWHyk6PZuP1q86mQ5x1"          # 管理者（自分）の UID。この人の文書だけを読む・書く
DEVICE = "aiy-living"                          # by に入る名前。必ず "aiy-" で始める
SA_PATH = "/home/pi/.config/susuru/sa.json"    # サービスアカウントの鍵（リポジトリに入れない。chmod 600）
JST = timezone(timedelta(hours=9))
MIN = 60_000

DEFAULT_POMO = {"work": 25, "short": 5, "long": 15, "rounds": 4}   # ウェブの初期値（anki は書いていない＝あり）


# ================================================================
# 状態の変え方（Firebase なし）
#   どれも (次の文書 or None, 記録 or None) を返す。None は「条件に合わないので何も書かない」
#   now はサーバー時刻（Unix ミリ秒）
# ================================================================
EXAM_FACES = ("arabic", "roman", "none")       # 過去問の文字盤の数字。始めるたびにランダム（スピーカーは表示しなければ使わない）


def idle(**kw) -> dict:
    d = {"v": 1, "runId": "", "mode": "stopwatch", "status": "idle", "subject": "", "memo": "",
         "anchor": 0, "elapsed": 0, "duration": 0, "phase": "work", "round": 1, "pomo": None, "exam": None,
         "laps": [], "lapName": "", "segStart": 0, "rev": 0, "by": ""}
    d.update(kw)
    return d


def new_run_id(now: int) -> str:
    """ウェブの uid8() と同じ形（時刻の36進数 + ランダム6文字）"""
    digits = string.digits + string.ascii_lowercase
    n, s = now, ""
    while n:
        n, r = divmod(n, 36)
        s = digits[r] + s
    return s + "".join(random.choice(digits) for _ in range(6))


def elapsed(st: dict, now: int) -> int:
    return max(0, now - st.get("anchor", 0)) if st.get("status") == "running" else (st.get("elapsed") or 0)


def remaining(st: dict, now: int) -> int:
    return max(0, (st.get("duration") or 0) - elapsed(st, now))


def display_ms(st: dict, now: int) -> int:
    """画面・読み上げに出す数字：ストップウォッチと anki の段階は経過、それ以外は残り"""
    if st.get("status") == "idle":
        return 0
    if st.get("mode") == "stopwatch" or st.get("phase") == "anki":
        return elapsed(st, now)
    return remaining(st, now)


def session_of(st: dict, el: int, now: int) -> dict:
    """ウェブの sessionOf と同じ。記録（logs の items.{id}）の1件"""
    kind = st.get("mode")
    rnd = st.get("round") or 1
    if kind == "pomodoro":
        tag = f"🍅 {rnd}回目"
    elif kind == "exam":
        tag = f"📝 本番 {(st.get('exam') or {}).get('start', '')}〜・{round((st.get('duration') or 0) / MIN)}分"
    else:
        tag = ""
    rec = {"id": f"t_{st['runId']}_{rnd}", "start": st.get("segStart") or (now - el), "end": now, "ms": round(el),
           "kind": kind, "subject": st.get("subject") or "", "tag": tag, "note": st.get("memo") or ""}
    laps = laps_of(st, el)
    if laps:
        rec["laps"] = laps
    return rec


def laps_of(st: dict, el: int) -> list | None:
    """🏁 記録に入れるラップ（ウェブの lapsOf と同じ）。最後に押してから終わりまでも1つ。ラップを押していなければ None"""
    marks = [l for l in (st.get("laps") or []) if l.get("at", 0) < el]
    if not marks:
        return None
    out, prev = [], 0
    for l in marks:
        out.append({"ms": round(l["at"] - prev), "name": l.get("name") or ""})
        prev = l["at"]
    out.append({"ms": round(el - prev), "name": (st.get("lapName") or "").strip()})
    return out


def exam_clock(st: dict, now: int) -> tuple[int, int]:
    """過去問：いまの「本番の時刻」（時, 分）。本当は10時でも、exam.start が 9:00 なら 9:00 から進む"""
    ex = st.get("exam") or {}
    h, m = (int(x) for x in (ex.get("start") or "09:00").split(":"))
    dur = st.get("duration") or 0
    el = min(dur, elapsed(st, now)) if dur else elapsed(st, now)
    t = (h * 60 + m) * MIN + el
    return (t // (60 * MIN)) % 24, (t // MIN) % 60


def t_start(st, now, mode, subject="", minutes=None, pomo=None, memo="", timer_min=30, exam_start=None, exam_min=60):
    """mode: stopwatch / timer / pomodoro / exam。exam は minutes（なければ exam_min）分、exam_start（"09:00"）から進む時計
    いまの計測が running なら何もしない（新しく始めたいときは、先に park で置いておく）"""
    if st.get("status") == "running":
        return None, None
    pomo = dict(pomo or DEFAULT_POMO)
    duration = (round((minutes or timer_min) * MIN) if mode == "timer"
                else pomo["work"] * MIN if mode == "pomodoro"
                else round((minutes or exam_min) * MIN) if mode == "exam" else 0)
    exam = {"start": exam_start or "09:00", "face": random.choice(EXAM_FACES)} if mode == "exam" else None
    return idle(runId=new_run_id(now), mode=mode, status="running", subject=subject, memo=memo.strip(),
                anchor=now, elapsed=0, segStart=now, duration=duration, phase="work", round=1,
                pomo=pomo if mode == "pomodoro" else None, exam=exam), None


def t_pause(st, now):
    if st.get("status") != "running":
        return None, None
    return {**st, "status": "paused", "elapsed": now - st["anchor"]}, None


def t_resume(st, now):
    """「つづけて」。ポモドーロで次の集中を待っている（paused・経過0）ときもこれ"""
    if st.get("status") != "paused":
        return None, None
    return {**st, "status": "running", "anchor": now - (st.get("elapsed") or 0), "segStart": st.get("segStart") or now}, None


def t_anki_go(st, now):
    """ポモドーロの anki の段階で「すするankiを開く」：計りはじめる（ウェブの ankiGo）"""
    if st.get("phase") != "anki":
        return None, None
    return {**st, "status": "running", "anchor": now - (st.get("elapsed") or 0), "segStart": st.get("segStart") or now}, None


def t_memo(st, now, memo):
    """「何をする？」を計測の途中で書きかえる"""
    memo = memo.strip()
    if st.get("status") == "idle" or st.get("memo") == memo:
        return None, None
    return {**st, "memo": memo}, None


def t_lap(st, now):
    """🏁 ラップ（ストップウォッチだけ）：ここまでを1つのラップにする"""
    if st.get("mode") != "stopwatch" or not is_active(st):
        return None, None
    el = round(elapsed(st, now))
    laps = list(st.get("laps") or [])
    if el <= (laps[-1]["at"] if laps else 0):
        return None, None
    return {**st, "laps": laps + [{"at": el, "name": (st.get("lapName") or "").strip()}], "lapName": ""}, None


def t_lap_name(st, now, i, name):
    """ラップの名前を直す。i == len(laps) なら、いま計っているラップ（lapName）"""
    name = (name or "").strip()
    if not is_active(st):
        return None, None
    laps = [dict(l) for l in (st.get("laps") or [])]
    if i >= len(laps):
        return (None, None) if (st.get("lapName") or "") == name else ({**st, "lapName": name}, None)
    if (laps[i].get("name") or "") == name:
        return None, None
    laps[i]["name"] = name
    return {**st, "laps": laps}, None


def t_stop(st, now, save=True):
    """終わり（save=True で記録する）・やめる（save=False）。1分未満・休けい中は記録しない"""
    if st.get("status") == "idle":
        return None, None
    el = now - st["anchor"] if st.get("status") == "running" else (st.get("elapsed") or 0)
    rec = session_of(st, el, now) if (save and st.get("phase") == "work" and el >= MIN) else None
    return idle(mode=st.get("mode"), subject=st.get("subject")), rec


def t_ok(st, now):
    if st.get("status") != "done":
        return None, None
    return idle(mode=st.get("mode"), subject=st.get("subject")), None


def t_finish(st, now, skip=False):
    """時間になった（skip=False）・次へ／anki 終わった（skip=True）。ウェブの finishPhase と同じ"""
    if st.get("status") == "idle":
        return None, None
    if not skip and (st.get("status") != "running" or not st.get("duration") or now - st["anchor"] < st["duration"]):
        return None, None
    dur = st.get("duration") or float("inf")
    el = min(dur, now - st["anchor"] if st.get("status") == "running" else (st.get("elapsed") or 0))
    rec = session_of(st, el, now) if (st.get("phase") == "work" and el >= MIN) else None
    if st.get("mode") != "pomodoro":
        return idle(mode=st.get("mode"), subject=st.get("subject"), status="done", runId=st.get("runId"),
                    duration=st.get("duration"), elapsed=st.get("duration"), exam=st.get("exam")), rec
    p = st.get("pomo") or DEFAULT_POMO
    rounds = p.get("rounds") or 4
    phase = st.get("phase")
    if phase == "work":
        long_ = st["round"] % rounds == 0
        if long_ and p.get("anki") is not False:
            return {**st, "phase": "anki", "status": "paused", "anchor": 0, "elapsed": 0, "segStart": 0, "duration": 0}, rec
        return {**st, "phase": "long" if long_ else "short", "status": "running", "anchor": now, "elapsed": 0,
                "segStart": now, "duration": (p["long"] if long_ else p["short"]) * MIN}, rec
    if phase == "anki":
        if el >= MIN:
            sets = -(-st["round"] // rounds)
            rec = {"id": f"t_{st['runId']}_{st['round']}_anki", "start": st.get("segStart") or (now - el), "end": now,
                   "ms": round(el), "kind": "anki", "subject": "すするanki",
                   "tag": f"📅 週間プラン（{sets}セット目のあと）", "note": ""}
        return {**st, "phase": "long", "status": "running", "anchor": now, "elapsed": 0, "segStart": now,
                "duration": p["long"] * MIN}, rec
    # short / long が終わった → 次の集中は paused・経過0 で待つ
    return {**st, "phase": "work", "round": st["round"] + 1, "status": "paused", "anchor": 0, "elapsed": 0,
            "segStart": 0, "duration": p["work"] * MIN}, None


# ---- 📂 途中のセッション（live/sessions の items.{runId}）。ウェブの Timer.swap / discard と同じ ----
def is_active(st: dict) -> bool:
    return st.get("status") in ("running", "paused")


def park_of(st: dict, now: int) -> dict:
    """置いておく形：止めた（paused）ままにする。parkedAt を付ける"""
    el = max(0, now - st["anchor"]) if st.get("status") == "running" else (st.get("elapsed") or 0)
    c = {k: v for k, v in st.items() if k not in ("local", "rev", "by", "at")}
    c.update(status="paused", elapsed=el, anchor=0, parkedAt=now)
    return c


def t_swap(st: dict, items: dict, now: int, sid: str | None):
    """sid なし：いまの計測を置いておく（いまは idle に）。sid あり：置いておいたものを、いまの計測にする（いまの計測は置いておく）
    返り値：(次の live/timer or None, sessions の items に merge する差分（None は消す）)"""
    if sid and sid not in items:
        return None, None
    if not is_active(st) and not sid:
        return None, None
    upd = {}
    if is_active(st):
        upd[st["runId"]] = park_of(st, now)
    nxt = idle(mode=st.get("mode"), subject=st.get("subject"))
    if sid:
        nxt = idle(**{k: v for k, v in items[sid].items() if k != "parkedAt"})
        upd[sid] = None
    return nxt, upd


def parked_record(it: dict) -> dict | None:
    """置いておいたものを「終わって記録」：1分以上の集中なら記録（終わりは置いた時刻）"""
    el = min(it.get("duration") or float("inf"), it.get("elapsed") or 0)
    if it.get("phase") == "work" and el >= MIN:
        return session_of(it, el, it.get("parkedAt") or int(time.time() * 1000))
    return None


def month_of(ms: int) -> str:
    """記録を入れる月（はじめの時刻の日本時間の月）"""
    return datetime.fromtimestamp(ms / 1000, JST).strftime("%Y-%m")


# ================================================================
# Firestore とのつなぎ（google-cloud-firestore。db を渡す＝Google ログイン、渡さない＝firebase-admin）
# ================================================================
class StudySync:
    def __init__(self, db=None, sa_path=SA_PATH, uid=UID, device=DEVICE, on_change=None, on_parked=None):
        from google.cloud import firestore
        self.fs = firestore
        if db is None:
            import firebase_admin
            from firebase_admin import credentials, firestore as admin_fs
            if not firebase_admin._apps:
                firebase_admin.initialize_app(credentials.Certificate(sa_path))
            db = admin_fs.client()
        self.db = db
        self.uid, self.device = uid, device
        self.user = self.db.document(f"susuru_study/{uid}")
        self.live = self.user.collection("live").document("timer")
        self.sessions = self.user.collection("live").document("sessions")
        self.parked = {}            # 📂 途中のセッション（runId → 置いた文書）
        self.on_parked = on_parked  # on_parked(parked)：数が変わったら読み上げるなど
        self.state = idle()
        self.settings = {}
        self.offset = 0            # サーバー時刻 − Pi の時刻。NTP で合っていれば 0 のまま
        self._last_write = 0
        self.on_change = on_change  # on_change(old, new)：鳴らす・読み上げるのに使う
        self._load_settings()
        self.live.on_snapshot(self._on_snap)
        self.sessions.on_snapshot(self._on_parked)

    def now(self) -> int:
        return int(time.time() * 1000) + self.offset

    def _load_settings(self):
        snap = self.user.get()
        self.settings = (snap.to_dict() or {}).get("settings", {}) if snap.exists else {}

    @property
    def pomo(self):
        return {**DEFAULT_POMO, **(self.settings.get("pomo") or {})}

    @property
    def subjects(self):
        return self.settings.get("subjects") or ["英語", "数学", "国語", "理科", "社会", "すするanki"]

    def _on_snap(self, docs, changes, read_time):
        d = docs[0].to_dict() if docs and docs[0].exists else None
        if d and d.get("at") and d.get("by") == self.device and self._last_write:
            off = int(d["at"].timestamp() * 1000) - self._last_write
            if abs(off) < 10 * MIN:
                self.offset = off
            self._last_write = 0
        old = self.state
        new = idle(**{k: v for k, v in (d or {}).items() if k != "at"})
        self.state = new
        if self.on_change:
            try:
                self.on_change(old, new)
            except Exception as e:  # noqa: BLE001
                print("on_change:", e)

    def _on_parked(self, docs, changes, read_time):
        d = docs[0].to_dict() if docs and docs[0].exists else None
        self.parked = (d or {}).get("items") or {}
        if self.on_parked:
            try:
                self.on_parked(self.parked)
            except Exception as e:  # noqa: BLE001
                print("on_parked:", e)

    def apply(self, fn):
        """fn(いまの文書, now) → (次の文書 or None, 記録 or None)。トランザクションで1回だけ通る"""
        out = {}

        @self.fs.transactional
        def run(tx):
            snap = self.live.get(transaction=tx)
            cur = idle(**{k: v for k, v in (snap.to_dict() or {}).items() if k != "at"}) if snap.exists else idle()
            nxt, rec = fn(dict(cur), self.now())
            out["next"], out["rec"] = nxt, rec
            if nxt is None:
                return
            nxt = {k: v for k, v in nxt.items() if k != "local"}
            nxt.update(rev=(cur.get("rev") or 0) + 1, by=self.device, v=1, at=self.fs.SERVER_TIMESTAMP)
            self._last_write = int(time.time() * 1000)
            tx.set(self.live, nxt)

        run(self.db.transaction())
        if out.get("rec"):
            self.write_log(out["rec"])
        return out.get("next"), out.get("rec")

    def write_log(self, rec: dict):
        rec = {**rec, "updatedAt": int(time.time() * 1000)}
        m = month_of(rec["start"])
        self.user.collection("logs").document(m).set({"items": {rec["id"]: rec}, "month": m}, merge=True)

    # ---- 声の操作から呼ぶもの ----
    def start(self, mode, subject="", minutes=None, memo=""):
        return self.apply(lambda st, now: t_start(st, now, mode, subject, minutes, self.pomo, memo,
                                                  self.settings.get("timerMin") or 30))

    def exam(self, minutes=None, start="09:00", subject="", memo=""):
        """過去問：「9時からの過去問 60分」"""
        return self.apply(lambda st, now: t_start(st, now, "exam", subject, minutes, None, memo,
                                                  exam_start=start or self.settings.get("examStart") or "09:00",
                                                  exam_min=self.settings.get("examMin") or 60))

    def swap(self, sid=None):
        """📂 sid なし＝いまの計測を置いておく。sid あり＝置いておいたものに戻す（いまの計測は置いておく）。2つの文書を1つのトランザクションで"""
        out = {}

        @self.fs.transactional
        def run(tx):
            ls, ss = self.live.get(transaction=tx), self.sessions.get(transaction=tx)
            cur = idle(**{k: v for k, v in (ls.to_dict() or {}).items() if k != "at"}) if ls.exists else idle()
            items = ((ss.to_dict() or {}).get("items") or {}) if ss.exists else {}
            nxt, upd = t_swap(cur, items, self.now(), sid)
            out["next"] = nxt
            if nxt is None:
                return
            nxt = {k: v for k, v in nxt.items() if k != "local"}
            nxt.update(rev=(cur.get("rev") or 0) + 1, by=self.device, v=1, at=self.fs.SERVER_TIMESTAMP)
            self._last_write = int(time.time() * 1000)
            tx.set(self.live, nxt)
            tx.set(self.sessions, {"items": {k: (self.fs.DELETE_FIELD if v is None else v) for k, v in upd.items()},
                                   "at": self.fs.SERVER_TIMESTAMP}, merge=True)

        run(self.db.transaction())
        return out.get("next")

    def park(self):              return self.swap(None)
    def restore(self, sid):      return self.swap(sid)

    def discard(self, sid, save=True):
        """置いておいたものを終わらせる（save=True なら1分以上の集中を記録）"""
        it = self.parked.get(sid)
        if not it:
            return None
        rec = parked_record(it) if save else None
        self.sessions.set({"items": {sid: self.fs.DELETE_FIELD}}, merge=True)
        if rec:
            self.write_log(rec)
        return rec

    def pause(self):          return self.apply(t_pause)
    def resume(self):         return self.apply(t_resume)
    def anki_go(self):        return self.apply(t_anki_go)
    def stop(self, save=True): return self.apply(lambda st, now: t_stop(st, now, save))
    def ok(self):             return self.apply(t_ok)
    def skip(self):           return self.apply(lambda st, now: t_finish(st, now, skip=True))
    def set_memo(self, memo): return self.apply(lambda st, now: t_memo(st, now, memo))
    def lap(self):            return self.apply(t_lap)
    def lap_name(self, i, name): return self.apply(lambda st, now: t_lap_name(st, now, i, name))

    def tick(self):
        """1秒ごとに呼ぶ。時間になっていたら finish を投げる（ほかの端末と同時でも1台だけ通る）"""
        st = self.state
        if st.get("status") == "running" and st.get("duration") and elapsed(st, self.now()) >= st["duration"]:
            return self.apply(lambda s, now: t_finish(s, now))
        return None, None

    def loop(self, interval=1.0):
        while True:
            try:
                self.tick()
            except Exception as e:  # noqa: BLE001
                print("tick:", e)
            time.sleep(interval)


def speak_for(old: dict, new: dict) -> str | None:
    """文書が変わったときに、スピーカーが言うこと（なければ None）。鳴らすのはこれを見て"""
    if old.get("runId") != new.get("runId") and new.get("status") == "running":
        if new.get("mode") == "exam":
            ex = new.get("exam") or {}
            h, m = (int(x) for x in (ex.get("start") or "09:00").split(":"))
            return f"過去問を始めます。本番は{h}時{f'{m}分' if m else ''}から、{round((new.get('duration') or 0) / MIN)}分です"
        return {"stopwatch": "ストップウォッチを始めました", "timer": "タイマーを始めました",
                "pomodoro": "ポモドーロを始めます。集中しましょう"}.get(new.get("mode"))
    if new.get("status") == "done" and old.get("status") != "done":
        return "試験時間おわりです。手を止めてください" if new.get("mode") == "exam" else "時間です"
    if old.get("runId") and new.get("runId") != old.get("runId") and new.get("status") == "paused":
        return "置いておいたセッションに戻しました。つづけてと言うと、再開します"
    if new.get("mode") == "pomodoro" and old.get("phase") != new.get("phase") and old.get("runId") == new.get("runId"):
        p = new.get("pomo") or DEFAULT_POMO
        return {"short": f"おつかれさま。{p['short']}分休けいです",
                "long": f"{p['long']}分の長い休けいです",
                "anki": "1セット終わりました。すするankiで週間プランの続きをしましょう",
                "work": "休けいおわり。つづけてと言うと、次の集中を始めます"}.get(new.get("phase"))
    return None


if __name__ == "__main__":
    def on_change(old, new):
        msg = speak_for(old, new)
        if msg:
            print("🔊", msg, f"(by {new.get('by')})")   # ここを音声合成・チャイムに置きかえる

    s = StudySync(on_change=on_change)
    threading.Thread(target=s.loop, daemon=True).start()
    print("科目:", s.subjects, "ポモドーロ:", s.pomo)
    # 例：s.start("pomodoro", "英語") / s.pause() / s.resume() / s.stop()
    while True:
        st = s.state
        print(st.get("status"), st.get("mode"), st.get("phase"), round(display_ms(st, s.now()) / 1000), "秒")
        time.sleep(5)
