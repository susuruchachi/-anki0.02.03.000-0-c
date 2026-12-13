package io.github.susuruchachi.susuruanki;

// ★【0.04.89】アプリの中のブラウザ（BrowserActivity）の履歴。この端末の中だけに保存する（SharedPreferences）
//  ・k="look"：🔎 調べもの（look.js）から開いたもの。問題のカード（cid・cq=問題・cp=フォルダーの道すじ）と、調べた言葉（q）つき
//    → 履歴の画面では、問題のフォルダーと同じ形でフォルダー分けして、問題ごとに出す
//  ・k="link"：チャットなど、ほかの画面のリンクから開いたもの → 日付ごとに出す
//  ・開いたページから、さらにリンクでたどったページも、同じ種類（同じ問題）で残す
//  ・同じ問題（リンクは同じ日）の同じページは、1つにまとめる（新しい時刻にする）。全部で MAX 件まで

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

class BrowserHistory {
    private static final String PREF = "browser_history", KEY = "items";
    private static final int MAX = 3000;

    private static SharedPreferences prefs(Context c) { return c.getApplicationContext().getSharedPreferences(PREF, Context.MODE_PRIVATE); }

    static synchronized JSONArray load(Context c) {
        try { return new JSONArray(prefs(c).getString(KEY, "[]")); } catch (Exception e) { return new JSONArray(); }
    }
    private static void save(Context c, JSONArray a) { prefs(c).edit().putString(KEY, a.toString()).apply(); }

    private static String day(long t) { return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(t)); }

    private static boolean same(JSONObject a, JSONObject ctx, String url, long now) {
        if (!url.equals(a.optString("u"))) return false;
        String k = ctx.optString("k", "link");
        if (!k.equals(a.optString("k", "link"))) return false;
        if ("look".equals(k)) return ctx.optString("cid").equals(a.optString("cid"));
        return day(now).equals(day(a.optLong("at")));
    }

    // ページを開き終わったとき（ctx：この画面を開いたときの種類・問題。s：この画面の番号）
    static synchronized void record(Context c, JSONObject ctx, String session, String url, String title) {
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
        try {
            long now = System.currentTimeMillis();
            JSONArray a = load(c), out = new JSONArray();
            String oldTitle = "";
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null) continue;
                if (same(o, ctx, url, now)) { oldTitle = o.optString("t"); continue; }
                out.put(o);
            }
            JSONObject e = new JSONObject();
            e.put("id", Long.toString(now, 36) + Integer.toString((int) (Math.random() * 1296), 36));
            e.put("k", ctx.optString("k", "link"));
            e.put("u", url);
            e.put("t", title != null && !title.isEmpty() && !title.equals(url) ? title : oldTitle);
            e.put("at", now);
            e.put("s", session);
            if ("look".equals(ctx.optString("k"))) {
                e.put("cid", ctx.optString("cid"));
                e.put("cq", ctx.optString("cq"));
                e.put("q", ctx.optString("q"));
                JSONArray p = ctx.optJSONArray("cp");
                e.put("cp", p != null ? p : new JSONArray());
            }
            out.put(e);
            while (out.length() > MAX) out.remove(0);
            save(c, out);
        } catch (Exception ignored) {}
    }

    // 題名があとから分かったとき
    static synchronized void setTitle(Context c, String session, String url, String title) {
        if (url == null || title == null || title.isEmpty() || title.equals(url)) return;
        JSONArray a = load(c);
        for (int i = a.length() - 1; i >= 0; i--) {
            JSONObject o = a.optJSONObject(i);
            if (o != null && session.equals(o.optString("s")) && url.equals(o.optString("u"))) {
                if (title.equals(o.optString("t"))) return;
                try { o.put("t", title); } catch (Exception ignored) {}
                save(c, a);
                return;
            }
        }
    }

    static synchronized JSONObject find(Context c, String id) {
        JSONArray a = load(c);
        for (int i = 0; i < a.length(); i++) { JSONObject o = a.optJSONObject(i); if (o != null && id.equals(o.optString("id"))) return o; }
        return null;
    }

    // ids：カンマ区切り
    static synchronized void remove(Context c, String ids) {
        java.util.Set<String> set = new java.util.HashSet<>(java.util.Arrays.asList(ids.split(",")));
        JSONArray a = load(c), out = new JSONArray();
        for (int i = 0; i < a.length(); i++) { JSONObject o = a.optJSONObject(i); if (o != null && !set.contains(o.optString("id"))) out.put(o); }
        save(c, out);
    }

    // kind："look" か "link"。どちらでもなければ全部
    static synchronized void clear(Context c, String kind) {
        JSONArray a = load(c), out = new JSONArray();
        if ("look".equals(kind) || "link".equals(kind)) {
            for (int i = 0; i < a.length(); i++) { JSONObject o = a.optJSONObject(i); if (o != null && !kind.equals(o.optString("k", "link"))) out.put(o); }
        }
        save(c, out);
    }
}
