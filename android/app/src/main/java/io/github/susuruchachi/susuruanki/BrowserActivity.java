package io.github.susuruchachi.susuruanki;

// ★【0.04.12】アプリの中のブラウザ：チャットなどのリンクを、Chrome に飛ばずにアプリの中で開く
// （Chrome に時間制限があっても見られるように）。上の帯：✕ 閉じる・ページの題名・🕘 履歴・↗ ほかのアプリで開く。戻るボタンで前のページ → 閉じる
// ★【0.04.89】開いたページを履歴に残す（BrowserHistory）。🕘 で履歴の画面（assets/browser-history.html）を上に重ねて出す
//  ・🔎 調べもの から開いたとき（EXTRA_CTX に問題のカードの情報）は「問題ごと」、それ以外（チャットのリンクなど）は「リンク」（日付ごと）
//  ・Android 15 から画面が状態バーの下まで広がるので、上の帯を状態バーの下にずらす（下はナビゲーションバー・キーボードの分あける）

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

public class BrowserActivity extends Activity {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_CTX = "ctx"; // ★【0.04.89】🔎 調べもの の問題のカード（JSON）。無ければ「リンク」
    private WebView web, hist;
    private TextView title, histBtn;
    private ProgressBar bar;
    private JSONObject ctx = new JSONObject();
    private String session;

    private static JSONObject parseCtx(String s) {
        try { return s == null || s.isEmpty() ? new JSONObject() : new JSONObject(s); } catch (Exception e) { return new JSONObject(); }
    }
    private static String newSession() { return Long.toString(System.currentTimeMillis(), 36) + Integer.toString((int) (Math.random() * 46656), 36); }

    private int dp(int v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    private TextView barButton(String text) {
        TextView b = new TextView(this);
        b.setText(text); b.setTextColor(Color.WHITE); b.setTextSize(16); b.setGravity(Gravity.CENTER);
        b.setPadding(dp(14), 0, dp(14), 0);
        b.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT));
        return b;
    }

    // ★【0.04.24】アプリの中のブラウザを見ているあいだは、自動更新しない
    @Override
    protected void onStart() { super.onStart(); ApkUpdater.onShown(this); }
    @Override
    protected void onStop() { super.onStop(); ApkUpdater.onHidden(this); }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#080C14"));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#080C14"));

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setBackgroundColor(Color.parseColor("#141B2B"));
        top.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)));
        TextView close = barButton("✕ 閉じる");
        close.setOnClickListener(v -> finish());
        title = new TextView(this);
        title.setTextColor(Color.parseColor("#E8EDF5")); title.setTextSize(13); title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END); title.setGravity(Gravity.CENTER_VERTICAL);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setLayoutParams(new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f));
        histBtn = barButton("🕘 履歴");
        histBtn.setTextSize(14);
        histBtn.setPadding(dp(10), 0, dp(10), 0);
        histBtn.setOnClickListener(v -> { if (hist.getVisibility() == View.VISIBLE) hideHistory(); else showHistory(); });
        TextView ext = barButton("↗");
        ext.setOnClickListener(v -> {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(web.getUrl()))); }
            catch (Exception e) { Toast.makeText(this, "開けるアプリがありません", Toast.LENGTH_SHORT).show(); }
        });
        top.addView(close); top.addView(title); top.addView(histBtn); top.addView(ext);

        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        bar.setMax(100);

        web = new WebView(this);
        web.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setSupportMultipleWindows(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String scheme = req.getUrl().getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) return false; // ふつうのページはこの中で開く
                // mailto: や アプリへのリンクなどは、端末のほかのアプリで
                try { startActivity(new Intent(Intent.ACTION_VIEW, req.getUrl())); } catch (Exception e) { Toast.makeText(BrowserActivity.this, "開けるアプリがありません", Toast.LENGTH_SHORT).show(); }
                return true;
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                String t = view.getTitle();
                if (t != null && !t.isEmpty()) title.setText(t);
                BrowserHistory.record(BrowserActivity.this, ctx, session, view.getUrl() != null ? view.getUrl() : url, t);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int p) { bar.setProgress(p); bar.setVisibility(p >= 100 ? View.GONE : View.VISIBLE); }
            @Override public void onReceivedTitle(WebView view, String t) {
                if (t == null) return;
                title.setText(t);
                BrowserHistory.setTitle(BrowserActivity.this, session, view.getUrl(), t);
            }
        });

        // ★【0.04.89】履歴の画面（ページの上に重ねる。ページはそのまま残る）
        hist = new WebView(this);
        hist.setBackgroundColor(Color.parseColor("#080C14"));
        hist.getSettings().setJavaScriptEnabled(true);
        hist.addJavascriptInterface(new HistBridge(), "BH");
        hist.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) { return true; } // 履歴の画面の中では、ほかのページへ行かない
        });
        hist.setWebChromeClient(new WebChromeClient()); // confirm() を出すため
        hist.setVisibility(View.GONE);
        FrameLayout body = new FrameLayout(this);
        body.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        web.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        hist.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        body.addView(web); body.addView(hist);

        root.addView(top); root.addView(bar); root.addView(body);
        // ★【0.04.89】状態バー・ナビゲーションバー・キーボードと重ならないように（Android 15 からは画面のはしまで広がるため）
        root.setOnApplyWindowInsetsListener((v, ins) -> {
            v.setPadding(ins.getSystemWindowInsetLeft(), ins.getSystemWindowInsetTop(), ins.getSystemWindowInsetRight(), ins.getSystemWindowInsetBottom());
            return ins.consumeSystemWindowInsets();
        });
        setContentView(root);

        String url = getIntent().getStringExtra(EXTRA_URL);
        if (url == null) { finish(); return; }
        if (savedInstanceState != null) {
            ctx = parseCtx(savedInstanceState.getString("hctx"));
            session = savedInstanceState.getString("hs");
        } else {
            ctx = parseCtx(getIntent().getStringExtra(EXTRA_CTX));
        }
        if (session == null) session = newSession();
        title.setText(url);
        if (savedInstanceState != null) web.restoreState(savedInstanceState); else web.loadUrl(url);
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
        out.putString("hctx", ctx.toString());
        out.putString("hs", session);
    }

    private void showHistory() {
        if (hist.getUrl() == null) hist.loadUrl("file:///android_asset/browser-history.html");
        else hist.evaluateJavascript("window.reset&&window.reset()", null);
        hist.setVisibility(View.VISIBLE);
        histBtn.setText("✕ 履歴");
    }
    private void hideHistory() {
        hist.setVisibility(View.GONE);
        histBtn.setText("🕘 履歴");
    }

    // 履歴の画面（browser-history.html）から呼ぶ
    private class HistBridge {
        @JavascriptInterface public String list() { return BrowserHistory.load(BrowserActivity.this).toString(); }
        @JavascriptInterface public String current() {
            // 今の画面の種類（履歴の画面を開いたとき、最初にどちらを見せるか）。問題ごとなら、その問題のカード
            return ctx.toString();
        }
        @JavascriptInterface public void remove(String ids) { if (ids != null) BrowserHistory.remove(BrowserActivity.this, ids); }
        @JavascriptInterface public void clear(String kind) { BrowserHistory.clear(BrowserActivity.this, kind); }
        @JavascriptInterface public void close() { runOnUiThread(BrowserActivity.this::hideHistory); }
        // 履歴のページを開く（その履歴と同じ種類・同じ問題として、続けて残す）
        @JavascriptInterface public void open(String id) {
            runOnUiThread(() -> {
                JSONObject e = id == null ? null : BrowserHistory.find(BrowserActivity.this, id);
                if (e == null) return;
                JSONObject c = new JSONObject();
                try {
                    c.put("k", e.optString("k", "link"));
                    if ("look".equals(e.optString("k"))) {
                        c.put("cid", e.optString("cid")); c.put("cq", e.optString("cq")); c.put("q", e.optString("q"));
                        c.put("cp", e.optJSONArray("cp") != null ? e.optJSONArray("cp") : new org.json.JSONArray());
                    }
                } catch (Exception ignored) {}
                ctx = c;
                session = newSession();
                hideHistory();
                title.setText(e.optString("t", e.optString("u")));
                web.loadUrl(e.optString("u"));
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (hist != null && hist.getVisibility() == View.VISIBLE) { hist.evaluateJavascript("window.back?window.back():false", r -> { if (!"true".equals(r)) hideHistory(); }); return; }
        if (web.canGoBack()) web.goBack(); else finish();
    }

    @Override protected void onDestroy() {
        if (web != null) { web.stopLoading(); web.destroy(); }
        if (hist != null) hist.destroy();
        super.onDestroy();
    }
}
