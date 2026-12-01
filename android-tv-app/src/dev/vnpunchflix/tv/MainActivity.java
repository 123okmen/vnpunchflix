package dev.vnpunchflix.tv;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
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

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

public class MainActivity extends Activity {

    private static final int APP_VERSION_CODE = 2;
    private static final String APP_VERSION_NAME = "2.0.0";
    private static final int REQ_UNKNOWN_SOURCES = 2048;

    private static final String TV_HOME_URL = "https://vnpunchflix-cinema.pages.dev/tv?app=apk&v=" + APP_VERSION_NAME + "&vc=" + APP_VERSION_CODE;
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
    private volatile boolean isDownloadingUpdate = false;
    private File pendingInstallFile = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep Smart TV display awake during movie playback
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterImmersiveMode();

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(Color.parseColor("#07080f"));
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
        webView.setBackgroundColor(Color.parseColor("#07080f"));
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
        s.setUserAgentString((defaultUa != null ? defaultUa : "") + " VNPunchFlixTV/" + APP_VERSION_NAME + " AndroidTV");

        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cm.setAcceptThirdPartyCookies(webView, true);
            }
        } catch (Throwable ignored) {}

        // Expose secure native auto-updater & OTA bridge to TV UI
        webView.addJavascriptInterface(new NativeTvBridge(), "VNPFNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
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
                if (failingUrl != null && (failingUrl.startsWith("https://vnpunchflix-cinema.pages.dev/tv") || failingUrl.equals(WEB_FULL_URL))) {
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

    private class NativeTvBridge {

        @JavascriptInterface
        public String getAppInfo() {
            boolean canInstall = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    canInstall = getPackageManager().canRequestPackageInstalls();
                } catch (Throwable ignored) {}
            }
            return "{\"versionCode\":" + APP_VERSION_CODE
                    + ",\"versionName\":\"" + APP_VERSION_NAME + "\""
                    + ",\"packageName\":\"" + getPackageName() + "\""
                    + ",\"canInstall\":" + canInstall + "}";
        }

        @JavascriptInterface
        public void clearCacheAndReload() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.clearCache(true);
                        webView.loadUrl(TV_HOME_URL + "&ota=" + System.currentTimeMillis());
                    }
                }
            });
        }

        @JavascriptInterface
        public void startApkUpdate(final String apkUrl, final String expectedSha256, final String versionName) {
            if (isDownloadingUpdate) {
                notifyUpdateProgress(10, "Đang tải bản cập nhật, vui lòng đợi...");
                return;
            }
            if (!isTrustedUpdateUrl(apkUrl)) {
                notifyUpdateError("Nguồn tải cập nhật không hợp lệ!");
                return;
            }
            isDownloadingUpdate = true;
            new Thread(new Runnable() {
                @Override
                public void run() {
                    downloadVerifyAndInstallApk(apkUrl, expectedSha256, versionName);
                }
            }, "vnpf-apk-updater").start();
        }
    }

    private boolean isTrustedUpdateUrl(String url) {
        if (url == null) return false;
        return url.startsWith("https://vnpunchflix-cinema.pages.dev/")
                || url.startsWith("https://github.com/123okmen/vnpunchflix/releases/");
    }

    private void notifyUpdateProgress(final int pct, final String msg) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    String safeMsg = msg.replace("\\", "\\\\").replace("'", "\\'");
                    webView.evaluateJavascript(
                            "if(typeof window.__vnpfUpdateProgress==='function'){window.__vnpfUpdateProgress(" + pct + ",'" + safeMsg + "');}",
                            null
                    );
                }
            }
        });
    }

    private void notifyUpdateError(final String msg) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    String safeMsg = msg.replace("\\", "\\\\").replace("'", "\\'");
                    webView.evaluateJavascript(
                            "if(typeof window.__vnpfUpdateError==='function'){window.__vnpfUpdateError('" + safeMsg + "');}",
                            null
                    );
                }
            }
        });
    }

    private void downloadVerifyAndInstallApk(String apkUrl, String expectedSha256, String versionName) {
        HttpURLConnection conn = null;
        InputStream in = null;
        FileOutputStream out = null;
        try {
            notifyUpdateProgress(5, "Đang kết nối tải VNPunchFlix TV v" + (versionName != null ? versionName : "") + "...");
            URL currentUrl = new URL(apkUrl);
            int redirects = 0;
            while (redirects < 5) {
                conn = (HttpURLConnection) currentUrl.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "VNPunchFlixTV-Updater/" + APP_VERSION_NAME);
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null) throw new Exception("Chuyển hướng rỗng");
                    currentUrl = new URL(currentUrl, loc);
                    redirects++;
                    continue;
                }
                if (code != HttpURLConnection.HTTP_OK) {
                    throw new Exception("HTTP " + code);
                }
                break;
            }

            File targetDir = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N)
                    ? getCacheDir()
                    : (getExternalCacheDir() != null ? getExternalCacheDir() : getCacheDir());
            File outFile = new File(targetDir, ApkContentProvider.UPDATE_FILE_NAME);
            if (outFile.exists()) outFile.delete();

            int total = conn.getContentLength();
            in = new BufferedInputStream(conn.getInputStream());
            out = new FileOutputStream(outFile);
            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");

            byte[] buf = new byte[8192];
            long downloaded = 0;
            int read;
            int lastPct = 5;
            while ((read = in.read(buf)) != -1) {
                out.write(buf, 0, read);
                sha256.update(buf, 0, read);
                downloaded += read;
                if (total > 0) {
                    int pct = Math.min(95, Math.max(10, (int) ((downloaded * 90L) / total) + 5));
                    if (pct - lastPct >= 5) {
                        lastPct = pct;
                        notifyUpdateProgress(pct, "Đang tải bản mới... " + pct + "% (" + (downloaded / 1024) + " KB)");
                    }
                }
            }
            out.flush();

            if (downloaded < 4096) {
                throw new Exception("File tải về không đầy đủ");
            }

            if (expectedSha256 != null && expectedSha256.trim().length() == 64) {
                byte[] digest = sha256.digest();
                StringBuilder hex = new StringBuilder(64);
                for (byte b : digest) {
                    hex.append(String.format("%02x", b & 0xff));
                }
                if (!hex.toString().equalsIgnoreCase(expectedSha256.trim())) {
                    outFile.delete();
                    throw new Exception("Sai mã kiểm tra SHA-256, đã hủy để bảo vệ TV");
                }
            }

            notifyUpdateProgress(100, "Tải hoàn tất & xác thực an toàn! Đang mở trình cài đặt...");
            launchApkInstaller(outFile);
        } catch (Throwable t) {
            notifyUpdateError("Không thể tải cập nhật: " + (t.getMessage() != null ? t.getMessage() : "Lỗi mạng"));
        } finally {
            try { if (out != null) out.close(); } catch (Throwable ignored) {}
            try { if (in != null) in.close(); } catch (Throwable ignored) {}
            try { if (conn != null) conn.disconnect(); } catch (Throwable ignored) {}
            isDownloadingUpdate = false;
        }
    }

    private void launchApkInstaller(final File apkFile) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                        pendingInstallFile = apkFile;
                        Toast.makeText(
                                MainActivity.this,
                                "Bật 'Cho phép cài ứng dụng từ nguồn này' 1 lần duy nhất để VNPunchFlix TV tự cập nhật!",
                                Toast.LENGTH_LONG
                        ).show();
                        Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                        permIntent.setData(Uri.parse("package:" + getPackageName()));
                        startActivityForResult(permIntent, REQ_UNKNOWN_SOURCES);
                        return;
                    }
                    pendingInstallFile = null;
                    Intent installIntent;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        installIntent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
                        installIntent.setData(ApkContentProvider.UPDATE_URI);
                        installIntent.setFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    } else {
                        installIntent = new Intent(Intent.ACTION_VIEW);
                        installIntent.setDataAndType(Uri.fromFile(apkFile), "application/vnd.android.package-archive");
                        installIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    }
                    startActivity(installIntent);
                } catch (Throwable t) {
                    notifyUpdateError("Không thể mở trình cài đặt TV: " + t.getMessage());
                }
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_UNKNOWN_SOURCES && pendingInstallFile != null && pendingInstallFile.exists()) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                launchApkInstaller(pendingInstallFile);
            } else {
                notifyUpdateError("Bạn chưa bật quyền cài cập nhật cho VNPunchFlix TV.");
            }
        }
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
        splashOverlay.setBackgroundColor(Color.parseColor("#07080f"));

        TextView brand = new TextView(this);
        brand.setText("VNPUNCHFLIX TV");
        brand.setTextColor(Color.parseColor("#e50914"));
        brand.setTextSize(36f);
        brand.setGravity(Gravity.CENTER);

        TextView sub = new TextView(this);
        sub.setText("Phiên bản v" + APP_VERSION_NAME + " · Rạp Phim 4K & Tự Động Cập Nhật");
        sub.setTextColor(Color.parseColor("#a1a7bc"));
        sub.setTextSize(15f);
        sub.setPadding(0, 16, 0, 32);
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
        offlineOverlay.setBackgroundColor(Color.parseColor("#07080f"));
        offlineOverlay.setVisibility(View.GONE);
        offlineOverlay.setPadding(48, 48, 48, 48);

        TextView msg = new TextView(this);
        msg.setText("Không thể kết nối mạng WiFi / Internet\nVui lòng kiểm tra kết nối TV rồi bấm Thử Lại");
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
        if (keyCode == KeyEvent.KEYCODE_MEDIA_NEXT || keyCode == KeyEvent.KEYCODE_CHANNEL_UP) {
            webView.evaluateJavascript("if(typeof handleTvRemoteCmd==='function'){handleTvRemoteCmd('ep_next');}", null);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PREVIOUS || keyCode == KeyEvent.KEYCODE_CHANNEL_DOWN) {
            webView.evaluateJavascript("if(typeof handleTvRemoteCmd==='function'){handleTvRemoteCmd('ep_prev');}", null);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_SEARCH) {
            webView.evaluateJavascript("if(typeof openTvModal==='function'){openTvModal('search');}", null);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_SETTINGS || keyCode == KeyEvent.KEYCODE_INFO) {
            webView.evaluateJavascript("if(typeof window.__vnpfOpenSettings==='function'){window.__vnpfOpenSettings();}", null);
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            handleTvBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        handleTvBack();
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
        super.onPause();
        if (webView != null) webView.onPause();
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
