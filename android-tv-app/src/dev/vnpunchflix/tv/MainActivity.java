package dev.vnpunchflix.tv;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {

    private static final String TV_HOME_URL = "https://vnpunchflix-cinema.pages.dev/tv";
    private static final String WEB_FULL_URL = "https://vnpunchflix-cinema.pages.dev/";

    private FrameLayout rootContainer;
    private WebView webView;
    private LinearLayout splashOverlay;
    private LinearLayout offlineOverlay;
    private FrameLayout fullscreenContainer;
    private View customVideoView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private long lastBackPressMs = 0L;
    private boolean showingFullWeb = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep Smart TV display awake during movie playback
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterImmersiveMode();

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(Color.parseColor("#06070c"));
        setContentView(rootContainer);

        setupWebView();
        setupSplashOverlay();
        setupOfflineOverlay();

        fullscreenContainer = new FrameLayout(this);
        fullscreenContainer.setBackgroundColor(Color.BLACK);
        fullscreenContainer.setVisibility(View.GONE);
        rootContainer.addView(fullscreenContainer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webView.loadUrl(TV_HOME_URL);
    }

    private void enterImmersiveMode() {
        try {
            View decor = getWindow().getDecorView();
            decor.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            );
        } catch (Throwable ignored) {}
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enterImmersiveMode();
        }
    }

    private void setupWebView() {
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#06070c"));
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.requestFocus();

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        String defaultUa = s.getUserAgentString();
        s.setUserAgentString((defaultUa != null ? defaultUa : "") + " VNPunchFlixTV/1.0 AndroidTV");

        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cm.setAcceptThirdPartyCookies(webView, true);
            }
        } catch (Throwable ignored) {}

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url == null) return false;
                if (url.startsWith("https://vnpunchflix") || url.startsWith("http://vnpunchflix")) {
                    return false;
                }
                // Keep playback/app inside the TV WebView cleanly
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (splashOverlay != null) splashOverlay.setVisibility(View.GONE);
                if (offlineOverlay != null) offlineOverlay.setVisibility(View.GONE);
                webView.requestFocus();
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                if (failingUrl != null && (failingUrl.equals(TV_HOME_URL) || failingUrl.equals(WEB_FULL_URL))) {
                    showOfflineScreen();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && request != null && request.isForMainFrame()) {
                    showOfflineScreen();
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customVideoView != null) {
                    if (callback != null) callback.onCustomViewHidden();
                    return;
                }
                customVideoView = view;
                customViewCallback = callback;
                fullscreenContainer.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                fullscreenContainer.setVisibility(View.VISIBLE);
                webView.setVisibility(View.GONE);
                enterImmersiveMode();
            }

            @Override
            public void onHideCustomView() {
                exitCustomFullscreen();
            }
        });

        rootContainer.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void exitCustomFullscreen() {
        if (customVideoView == null) return;
        fullscreenContainer.removeView(customVideoView);
        customVideoView = null;
        fullscreenContainer.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        if (customViewCallback != null) {
            try { customViewCallback.onCustomViewHidden(); } catch (Throwable ignored) {}
            customViewCallback = null;
        }
        webView.requestFocus();
        enterImmersiveMode();
    }

    private void setupSplashOverlay() {
        splashOverlay = new LinearLayout(this);
        splashOverlay.setOrientation(LinearLayout.VERTICAL);
        splashOverlay.setGravity(Gravity.CENTER);
        splashOverlay.setBackgroundColor(Color.parseColor("#06070c"));

        TextView brand = new TextView(this);
        brand.setText("VNPUNCHFLIX TV");
        brand.setTextColor(Color.parseColor("#e50914"));
        brand.setTextSize(34f);
        brand.setGravity(Gravity.CENTER);

        TextView sub = new TextView(this);
        sub.setText("Đang khởi động rạp phim 4K Full HD cho Smart TV...");
        sub.setTextColor(Color.parseColor("#a1a1aa"));
        sub.setTextSize(15f);
        sub.setPadding(0, 18, 0, 32);
        sub.setGravity(Gravity.CENTER);

        ProgressBar bar = new ProgressBar(this);
        splashOverlay.addView(brand);
        splashOverlay.addView(sub);
        splashOverlay.addView(bar);

        rootContainer.addView(splashOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void setupOfflineOverlay() {
        offlineOverlay = new LinearLayout(this);
        offlineOverlay.setOrientation(LinearLayout.VERTICAL);
        offlineOverlay.setGravity(Gravity.CENTER);
        offlineOverlay.setBackgroundColor(Color.parseColor("#06070c"));
        offlineOverlay.setVisibility(View.GONE);
        offlineOverlay.setPadding(48, 48, 48, 48);

        TextView msg = new TextView(this);
        msg.setText("Không thể kết nối mạng WiFi / Internet\nVui lòng kiểm tra WiFi trên TV rồi bấm Thử Lại");
        msg.setTextColor(Color.WHITE);
        msg.setTextSize(20f);
        msg.setGravity(Gravity.CENTER);
        msg.setPadding(0, 0, 0, 28);

        Button retryBtn = new Button(this);
        retryBtn.setText("🔄 THỬ KẾT NỐI LẠI");
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setBackgroundColor(Color.parseColor("#e50914"));
        retryBtn.setPadding(42, 20, 42, 20);
        retryBtn.setFocusable(true);
        retryBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                offlineOverlay.setVisibility(View.GONE);
                splashOverlay.setVisibility(View.VISIBLE);
                webView.loadUrl(showingFullWeb ? WEB_FULL_URL : TV_HOME_URL);
            }
        });

        offlineOverlay.addView(msg);
        offlineOverlay.addView(retryBtn);
        rootContainer.addView(offlineOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void showOfflineScreen() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (splashOverlay != null) splashOverlay.setVisibility(View.GONE);
                if (offlineOverlay != null) {
                    offlineOverlay.setVisibility(View.VISIBLE);
                    offlineOverlay.requestFocus();
                }
            }
        });
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Media keys on Smart TV / Bluetooth Remotes
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY || keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) {
            webView.evaluateJavascript("if(typeof handleTvRemoteCmd==='function'){handleTvRemoteCmd('toggle_play');}", null);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
            webView.evaluateJavascript("if(typeof handleTvRemoteCmd==='function'){handleTvRemoteCmd('seek_rel', 15);}", null);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) {
            webView.evaluateJavascript("if(typeof handleTvRemoteCmd==='function'){handleTvRemoteCmd('seek_rel', -15);}", null);
            return true;
        }
        // MENU / INFO button switches smoothly between TV 10-Foot Mode and Full Web Catalog
        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_INFO) {
            showingFullWeb = !showingFullWeb;
            Toast.makeText(this, showingFullWeb ? "🌐 Chuyển sang Web Phim Đầy Đủ" : "📺 Chuyển về Giao Diện Smart TV", Toast.LENGTH_SHORT).show();
            webView.loadUrl(showingFullWeb ? WEB_FULL_URL : TV_HOME_URL);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            handleTvBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    private void handleTvBack() {
        if (customVideoView != null) {
            exitCustomFullscreen();
            return;
        }
        webView.evaluateJavascript(
                "(function(){ return (typeof window.__vnpfTvBack==='function' && window.__vnpfTvBack()) ? '1' : '0'; })()",
                new ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if ("\"1\"".equals(value) || "1".equals(value)) {
                            return;
                        }
                        if (webView.canGoBack()) {
                            webView.goBack();
                            return;
                        }
                        long now = System.currentTimeMillis();
                        if (now - lastBackPressMs < 2200) {
                            finish();
                        } else {
                            lastBackPressMs = now;
                            Toast.makeText(MainActivity.this, "Bấm BACK lần nữa để thoát VNPunchFlix TV", Toast.LENGTH_SHORT).show();
                        }
                    }
                }
        );
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        enterImmersiveMode();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
