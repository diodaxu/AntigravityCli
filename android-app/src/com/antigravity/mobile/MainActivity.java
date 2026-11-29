package com.antigravity.mobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentProvider;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Matrix;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.media.ExifInterface;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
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
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

public class MainActivity extends Activity {
    private static final int REQ_FILE_PICK = 101;
    private static final int REQ_VOICE = 102;
    private static final int REQ_NOTIF_PERM = 103;
    private static final int REQ_UNKNOWN_SOURCES = 104;
    private static final int REQ_QR_SCAN = 105;
    private static final int REQ_APP_LOCK = 106;
    private static final int REQ_WRITE_STORAGE_SAVE = 107;
    private static final String PREFS_NAME = NotificationHelper.PREFS_NAME;
    private static final String PREF_APP_LOCK = "ag_mobile_app_lock_v1";
    private static final String[] OTA_FILES = {"index.html", "mobile.css", "mobile.js", "manifest.json", "icon.svg"};
    private static final String[] OTA_HASH_FILES = {"index.html", "mobile.css", "mobile.js"};
    private static final int SHARE_IMAGE_MAX_DIM = 2048;
    private static final int SHARE_FILE_MAX_BYTES = 2_500_000;
    private static final int IMAGE_FETCH_MAX_BYTES = 25 * 1024 * 1024;

    private FrameLayout rootLayout;
    private WebView webView;
    private LinearLayout lockOverlay;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean pageReady = false;
    private boolean usingOtaBundle = false;
    private boolean pendingApkInstall = false;
    private boolean appLocked = false;
    private boolean deferredWebLoad = false;
    private boolean lockPromptShowing = false;
    private boolean suppressNextLock = false;
    private long lastStoppedAtMs = 0;
    private long pendingResumeAwayMs = 0;
    private String pendingDeepLink = null;
    private String pendingConvId = null;
    private String pendingHostId = null;
    private String pendingQrText = null;
    private String pendingQrPurpose = null;
    private volatile String pendingShareJson = null;
    private long lastBackPressMs = 0;
    private final AtomicBoolean otaInFlight = new AtomicBoolean(false);
    private final AtomicBoolean apkDownloadInFlight = new AtomicBoolean(false);
    private String pendingSaveImgUrl = null;
    private String pendingSaveImgToken = null;
    private String pendingSaveImgFilename = null;

    /**
     * Zero-dependency ContentProvider exposing only cacheDir/shared_images/* for system ACTION_SEND image sharing.
     */
    public static class ShareFileProvider extends ContentProvider {
        public static final String AUTHORITY = "com.antigravity.mobile.shareprovider";
        public static final String SHARE_SUBDIR = "shared_images";

        public static Uri buildUri(String filename) {
            return new Uri.Builder()
                    .scheme("content")
                    .authority(AUTHORITY)
                    .appendPath(filename)
                    .build();
        }

        @Override
        public boolean onCreate() {
            return true;
        }

        private File resolveFile(Uri uri) {
            Context ctx = getContext();
            if (ctx == null || uri == null) return null;
            String seg = uri.getLastPathSegment();
            if (seg == null || seg.isEmpty() || seg.contains("..") || seg.contains("/") || seg.contains("\\")) {
                return null;
            }
            try {
                File dir = new File(ctx.getCacheDir(), SHARE_SUBDIR);
                File target = new File(dir, seg);
                String dirCanon = dir.getCanonicalPath();
                String fileCanon = target.getCanonicalPath();
                if (!fileCanon.startsWith(dirCanon + File.separator)) {
                    return null;
                }
                return target;
            } catch (Exception e) {
                return null;
            }
        }

        private static String guessMime(String name) {
            String lower = name != null ? name.toLowerCase(Locale.US) : "";
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (lower.endsWith(".webp")) return "image/webp";
            if (lower.endsWith(".gif")) return "image/gif";
            if (lower.endsWith(".bmp")) return "image/bmp";
            if (lower.endsWith(".svg")) return "image/svg+xml";
            if (lower.endsWith(".png")) return "image/png";
            return "image/*";
        }

        @Override
        public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
            File file = resolveFile(uri);
            if (file == null || !file.exists() || !file.isFile()) return null;

            String[] cols = (projection != null && projection.length > 0)
                    ? projection
                    : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};

            MatrixCursor cursor = new MatrixCursor(cols, 1);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) {
                    row[i] = file.getName();
                } else if (OpenableColumns.SIZE.equals(cols[i])) {
                    row[i] = file.length();
                } else if ("mime_type".equals(cols[i])) {
                    row[i] = guessMime(file.getName());
                } else {
                    row[i] = null;
                }
            }
            cursor.addRow(row);
            return cursor;
        }

        @Override
        public String getType(Uri uri) {
            File file = resolveFile(uri);
            return file != null ? guessMime(file.getName()) : "image/*";
        }

        @Override
        public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            if (mode != null && (mode.contains("w") || mode.contains("t"))) {
                throw new SecurityException("Read-only provider");
            }
            File file = resolveFile(uri);
            if (file == null || !file.exists() || !file.isFile()) {
                throw new FileNotFoundException("Shared image not found");
            }
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
        }

        @Override
        public Uri insert(Uri uri, ContentValues values) {
            throw new UnsupportedOperationException("Read-only provider");
        }

        @Override
        public int delete(Uri uri, String selection, String[] selectionArgs) {
            throw new UnsupportedOperationException("Read-only provider");
        }

        @Override
        public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
            throw new UnsupportedOperationException("Read-only provider");
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        NotificationHelper.setAppInForeground(this, false);
        installCrashRecorder();

        NotificationHelper.ensureTaskChannel(this);
        requestNotificationPermissionIfNeeded();

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#111622"));
        rootLayout.setFitsSystemWindows(true);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0b0e14"));
        rootLayout.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        setContentView(rootLayout);

        SharedPreferences initSp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        applySystemBarTheme("light".equals(initSp.getString("ag_mobile_theme_v1", "dark")));

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setAllowUniversalAccessFromFileURLs(true);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if ("file".equalsIgnoreCase(scheme)) {
                    return false;
                }
                if ("data".equalsIgnoreCase(scheme) || "javascript".equalsIgnoreCase(scheme)) {
                    // Never allow data: or javascript: links to navigate the main WebView away from the app
                    return true;
                }
                if ("antigravity".equalsIgnoreCase(scheme)) {
                    dispatchDeepLink(uri.toString());
                    return true;
                }
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {}
                    return true;
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (usingOtaBundle && request != null && request.isForMainFrame()) {
                    // Self-heal: if OTA bundle fails to load, revert cleanly to bundled APK assets
                    usingOtaBundle = false;
                    clearOtaDir();
                    view.loadUrl("file:///android_asset/index.html");
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                flushPendingEventsIfReady();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    boolean imageOnly = false;
                    if (params != null && params.getAcceptTypes() != null && params.getAcceptTypes().length == 1) {
                        String only = params.getAcceptTypes()[0];
                        if (only != null && only.trim().equalsIgnoreCase("image/*")) {
                            imageOnly = true;
                        }
                    }
                    intent.setType(imageOnly ? "image/*" : "*/*");
                    if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    suppressNextLock = true;
                    startActivityForResult(Intent.createChooser(intent, imageOnly ? "选择图片" : "选择图片或文件上传给电脑"), REQ_FILE_PICK);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        buildLockOverlay();
        boolean lockOnStart = isAppLockEnabledInternal();
        if (lockOnStart) {
            appLocked = true;
            deferredWebLoad = true;
            webView.setVisibility(View.INVISIBLE);
            if (lockOverlay != null) {
                lockOverlay.setVisibility(View.VISIBLE);
                lockOverlay.bringToFront();
            }
        }
        handleIncomingIntent(getIntent());
        if (lockOnStart) {
            showAppLockAndPrompt();
        } else {
            loadBestWebEntry();
        }
    }

    private void buildLockOverlay() {
        lockOverlay = new LinearLayout(this);
        lockOverlay.setOrientation(LinearLayout.VERTICAL);
        lockOverlay.setGravity(Gravity.CENTER);
        lockOverlay.setBackgroundColor(Color.parseColor("#0b0e14"));
        lockOverlay.setClickable(true);
        lockOverlay.setFocusable(true);
        lockOverlay.setVisibility(View.GONE);
        float d = getResources().getDisplayMetrics().density;
        int pad = (int) (28 * d);
        lockOverlay.setPadding(pad, pad, pad, pad);

        TextView icon = new TextView(this);
        icon.setText("🔒");
        icon.setTextSize(42);
        icon.setGravity(Gravity.CENTER);
        lockOverlay.addView(icon);

        TextView title = new TextView(this);
        title.setText("Antigravity 已锁定");
        title.setTextColor(Color.parseColor("#f8fafc"));
        title.setTextSize(20);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        tLp.topMargin = (int) (12 * d);
        lockOverlay.addView(title, tLp);

        TextView sub = new TextView(this);
        sub.setText("验证指纹、面容或锁屏密码后继续控制电脑");
        sub.setTextColor(Color.parseColor("#94a3b8"));
        sub.setTextSize(13.5f);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        sLp.topMargin = (int) (8 * d);
        lockOverlay.addView(sub, sLp);

        Button btn = new Button(this);
        btn.setText("解锁进入");
        btn.setTextColor(Color.WHITE);
        btn.setBackgroundColor(Color.parseColor("#6366f1"));
        btn.setAllCaps(false);
        btn.setPadding((int) (28 * d), (int) (10 * d), (int) (28 * d), (int) (10 * d));
        btn.setOnClickListener(v -> triggerSystemCredentialPrompt());
        LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        bLp.topMargin = (int) (24 * d);
        lockOverlay.addView(btn, bLp);

        rootLayout.addView(lockOverlay, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    private boolean isDeviceSecureInternal() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isDeviceSecure();
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isAppLockEnabledInternal() {
        try {
            SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            return "1".equals(sp.getString(PREF_APP_LOCK, "0")) && isDeviceSecureInternal();
        } catch (Exception e) {
            return false;
        }
    }

    private void showAppLockAndPrompt() {
        appLocked = true;
        if (webView != null) {
            webView.setVisibility(View.INVISIBLE);
        }
        if (lockOverlay != null) {
            lockOverlay.setVisibility(View.VISIBLE);
            lockOverlay.bringToFront();
        }
        triggerSystemCredentialPrompt();
    }

    private void onUnlockSucceeded() {
        appLocked = false;
        lockPromptShowing = false;
        lastStoppedAtMs = 0L;
        if (lockOverlay != null) lockOverlay.setVisibility(View.GONE);
        if (webView != null) webView.setVisibility(View.VISIBLE);
        if (deferredWebLoad) {
            deferredWebLoad = false;
            pendingResumeAwayMs = 0L;
            loadBestWebEntry();
        } else {
            flushPendingEventsIfReady();
        }
    }

    private void triggerSystemCredentialPrompt() {
        if (lockPromptShowing) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                BiometricManager bm = (BiometricManager) getSystemService(Context.BIOMETRIC_SERVICE);
                int authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG
                        | BiometricManager.Authenticators.BIOMETRIC_WEAK
                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
                if (bm != null && bm.canAuthenticate(authenticators) == BiometricManager.BIOMETRIC_SUCCESS) {
                    BiometricPrompt prompt = new BiometricPrompt.Builder(this)
                            .setTitle("解锁 Antigravity")
                            .setSubtitle("请验证指纹、面容或锁屏密码")
                            .setAllowedAuthenticators(authenticators)
                            .build();
                    lockPromptShowing = true;
                    prompt.authenticate(new CancellationSignal(), getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            runOnUiThread(() -> onUnlockSucceeded());
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence errString) {
                            runOnUiThread(() -> {
                                lockPromptShowing = false;
                                if (lockOverlay != null) lockOverlay.setVisibility(View.VISIBLE);
                                if (webView != null) webView.setVisibility(View.INVISIBLE);
                            });
                        }
                    });
                    return;
                }
            } catch (Throwable ignored) {
                lockPromptShowing = false;
            }
        }
        triggerKeyguardCredentialPrompt();
    }

    @SuppressWarnings("deprecation")
    private void triggerKeyguardCredentialPrompt() {
        if (lockPromptShowing) return;
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km == null || !km.isDeviceSecure()) {
                onUnlockSucceeded();
                return;
            }
            Intent authIntent = km.createConfirmDeviceCredentialIntent(
                    "解锁 Antigravity",
                    "请验证指纹、面容或锁屏密码"
            );
            if (authIntent != null) {
                lockPromptShowing = true;
                startActivityForResult(authIntent, REQ_APP_LOCK);
            } else {
                onUnlockSucceeded();
            }
        } catch (Exception e) {
            lockPromptShowing = false;
        }
    }

    private void installCrashRecorder() {
        try {
            final SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String prevCrash = sp.getString("last_native_crash", "");
            if (prevCrash != null && !prevCrash.isEmpty()) {
                sp.edit().remove("last_native_crash").apply();
                Toast.makeText(this, "上次异常诊断：" + prevCrash, Toast.LENGTH_LONG).show();
            }
            final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
            Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
                try {
                    StringBuilder sb = new StringBuilder();
                    sb.append(e.getClass().getSimpleName()).append(": ").append(e.getMessage());
                    StackTraceElement[] st = e.getStackTrace();
                    if (st != null && st.length > 0) {
                        sb.append(" @ ").append(st[0].getFileName()).append(":").append(st[0].getLineNumber());
                    }
                    StringBuilder full = new StringBuilder();
                    full.append("Time: ").append(new java.util.Date().toString()).append("\n");
                    full.append("Thread: ").append(t != null ? t.getName() : "unknown").append("\n");
                    full.append(e.toString()).append("\n");
                    if (st != null) {
                        for (int i = 0; i < Math.min(24, st.length); i++) {
                            full.append("  at ").append(st[i].toString()).append("\n");
                        }
                    }
                    String fullStr = full.toString();
                    sp.edit()
                            .putString("last_native_crash", sb.toString().substring(0, Math.min(220, sb.length())))
                            .putString("last_crash_log", fullStr.substring(0, Math.min(4000, fullStr.length())))
                            .commit();
                } catch (Throwable ignored) {}
                if (prev != null) prev.uncaughtException(t, e);
            });
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onResume() {
        super.onResume();
        NotificationHelper.setAppInForeground(this, true);
        long awayMs = lastStoppedAtMs > 0 ? Math.max(0L, System.currentTimeMillis() - lastStoppedAtMs) : 0L;
        lastStoppedAtMs = 0L;
        if (webView != null) {
            try {
                webView.onResume();
                webView.resumeTimers();
            } catch (Exception ignored) {}
        }
        if (suppressNextLock) {
            suppressNextLock = false;
            if (!appLocked) {
                if (lockOverlay != null) lockOverlay.setVisibility(View.GONE);
                if (webView != null) webView.setVisibility(View.VISIBLE);
            }
        } else if (isAppLockEnabledInternal()) {
            if (appLocked || awayMs > 5000) {
                if (awayMs > 0) pendingResumeAwayMs = awayMs;
                showAppLockAndPrompt();
            } else {
                if (lockOverlay != null) lockOverlay.setVisibility(View.GONE);
                if (webView != null) webView.setVisibility(View.VISIBLE);
            }
        } else {
            appLocked = false;
            if (lockOverlay != null) lockOverlay.setVisibility(View.GONE);
            if (webView != null) webView.setVisibility(View.VISIBLE);
            if (deferredWebLoad) {
                deferredWebLoad = false;
                loadBestWebEntry();
            }
        }
        if (pageReady && !appLocked && awayMs > 0) {
            pendingResumeAwayMs = 0L;
            evalJs("if (window.onAndroidResume) window.onAndroidResume(" + awayMs + ");");
        }
        if (pendingApkInstall) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                pendingApkInstall = false;
                launchApkInstaller();
            }
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        NotificationHelper.setAppInForeground(this, false);
        if (!lockPromptShowing) {
            lastStoppedAtMs = System.currentTimeMillis();
        }
        if (!suppressNextLock && !lockPromptShowing && isAppLockEnabledInternal()) {
            // Cover WebView immediately on backgrounding so Recents snapshots & resume never flash chats
            if (webView != null) webView.setVisibility(View.INVISIBLE);
            if (lockOverlay != null) {
                lockOverlay.setVisibility(View.VISIBLE);
                lockOverlay.bringToFront();
            }
        }
    }

    private void applySystemBarTheme(boolean isLight) {
        runOnUiThread(() -> {
            try {
                int barColor = Color.parseColor(isLight ? "#f1f5f9" : "#111622");
                int bgColor = Color.parseColor(isLight ? "#f8fafc" : "#0b0e14");
                if (rootLayout != null) rootLayout.setBackgroundColor(barColor);
                if (webView != null) webView.setBackgroundColor(bgColor);

                Window w = getWindow();
                if (w != null) {
                    w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    w.setStatusBarColor(barColor);
                    w.setNavigationBarColor(barColor);
                    if (Build.VERSION.SDK_INT >= 30) {
                        WindowInsetsController ctrl = w.getInsetsController();
                        if (ctrl != null) {
                            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                            ctrl.setSystemBarsAppearance(isLight ? mask : 0, mask);
                        }
                    } else {
                        View decor = w.getDecorView();
                        int flags = decor.getSystemUiVisibility();
                        if (isLight) {
                            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                            }
                        } else {
                            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                            }
                        }
                        decor.setSystemUiVisibility(flags);
                    }
                }
            } catch (Exception ignored) {}
        });
    }

    private static boolean hasValidOtaFiles(File dir) {
        if (dir == null || !dir.isDirectory()) return false;
        File idx = new File(dir, "index.html");
        File js = new File(dir, "mobile.js");
        File css = new File(dir, "mobile.css");
        return idx.exists() && idx.length() > 200
                && js.exists() && js.length() > 500
                && css.exists() && css.length() > 200;
    }

    private void loadBestWebEntry() {
        File otaDir = new File(getFilesDir(), "web_ota");
        File otaBackup = new File(getFilesDir(), "web_ota_bak");
        if (!hasValidOtaFiles(otaDir) && hasValidOtaFiles(otaBackup)) {
            deleteRecursive(otaDir);
            //noinspection ResultOfMethodCallIgnored
            otaBackup.renameTo(otaDir);
        }
        deleteRecursive(new File(getFilesDir(), "web_ota_tmp"));
        deleteRecursive(new File(getFilesDir(), "web_ota_staging"));
        if (hasValidOtaFiles(otaDir) && otaBackup.exists()) {
            deleteRecursive(otaBackup);
        }

        File otaIndex = new File(otaDir, "index.html");
        SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        int savedBaseApk = sp.getInt("ota_base_apk_code", -1);
        int curApkCode = getInstalledVersionCode();

        if (savedBaseApk == curApkCode && hasValidOtaFiles(otaDir)) {
            usingOtaBundle = true;
            webView.loadUrl("file://" + otaIndex.getAbsolutePath());
        } else {
            if (savedBaseApk != -1 && savedBaseApk != curApkCode) {
                clearOtaDir();
            }
            usingOtaBundle = false;
            webView.loadUrl("file:///android_asset/index.html");
        }
    }

    private void clearOtaDir() {
        try {
            deleteRecursive(new File(getFilesDir(), "web_ota"));
            deleteRecursive(new File(getFilesDir(), "web_ota_bak"));
            deleteRecursive(new File(getFilesDir(), "web_ota_tmp"));
            SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            sp.edit().remove("ota_web_hash").remove("ota_base_apk_code").apply();
        } catch (Exception ignored) {}
    }

    private void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private static String computeOtaHashHex16(File dir) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[8192];
        for (String name : OTA_HASH_FILES) {
            File f = new File(dir, name);
            if (!f.exists() || !f.isFile()) continue;
            try (InputStream fis = new BufferedInputStream(new FileInputStream(f))) {
                int n;
                while ((n = fis.read(buf)) > 0) {
                    md.update(buf, 0, n);
                }
            }
        }
        byte[] digest = md.digest();
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            hex.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return hex.substring(0, 16);
    }

    private int getInstalledVersionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return (int) pi.getLongVersionCode();
            }
            //noinspection deprecation
            return pi.versionCode;
        } catch (Exception e) {
            return 1;
        }
    }

    private String getInstalledVersionName() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : "1.0.0";
        } catch (Exception e) {
            return "1.0.0";
        }
    }

    private String readBundledWebHash() {
        try (InputStream is = getAssets().open("bundled-web-hash.txt");
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line = br.readLine();
            return line != null ? line.trim() : "";
        } catch (Exception e) {
            return "";
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            handleSharedContentIntent(intent);
            return;
        }
        Uri data = intent.getData();
        if (data != null && "antigravity".equalsIgnoreCase(data.getScheme())) {
            dispatchDeepLink(data.toString());
        }
        String convId = intent.getStringExtra("open_conv_id");
        String hostId = intent.getStringExtra("open_host_id");
        if ((convId != null && !convId.isEmpty()) || (hostId != null && !hostId.isEmpty())) {
            dispatchOpenConv(convId != null ? convId : "", hostId != null ? hostId : "");
        }
    }

    private static boolean isImageMimeOrName(String mime, String name) {
        if (mime != null && mime.toLowerCase(Locale.US).startsWith("image/")) {
            return true;
        }
        if (name != null) {
            String lower = name.toLowerCase(Locale.US);
            return lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                    || lower.endsWith(".webp") || lower.endsWith(".bmp") || lower.endsWith(".gif")
                    || lower.endsWith(".heic") || lower.endsWith(".heif");
        }
        return false;
    }

    private static String replaceExtensionWithJpg(String name) {
        if (name == null || name.trim().isEmpty()) {
            return "shared-" + System.currentTimeMillis() + ".jpg";
        }
        String clean = name.trim();
        int dot = clean.lastIndexOf('.');
        if (dot > 0 && dot >= clean.length() - 6) {
            return clean.substring(0, dot) + ".jpg";
        }
        return clean + ".jpg";
    }

    private byte[] readBoundedUriBytes(Uri uri, int maxBytes) {
        try (InputStream is = getContentResolver().openInputStream(uri)) {
            if (is == null) return null;
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            int total = 0;
            while ((n = is.read(buf)) > 0) {
                total += n;
                if (total > maxBytes) {
                    return null;
                }
                bos.write(buf, 0, n);
            }
            return total > 0 ? bos.toByteArray() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private Bitmap applyExifOrientationIfNeeded(Uri uri, Bitmap bmp) {
        if (bmp == null) return null;
        int orientation = ExifInterface.ORIENTATION_NORMAL;
        try (InputStream is = getContentResolver().openInputStream(uri)) {
            if (is != null) {
                ExifInterface exif = new ExifInterface(is);
                orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            }
        } catch (Throwable ignored) {
            return bmp;
        }
        Matrix m = new Matrix();
        switch (orientation) {
            case ExifInterface.ORIENTATION_ROTATE_90:
                m.postRotate(90f);
                break;
            case ExifInterface.ORIENTATION_ROTATE_180:
                m.postRotate(180f);
                break;
            case ExifInterface.ORIENTATION_ROTATE_270:
                m.postRotate(270f);
                break;
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                m.preScale(-1f, 1f);
                break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                m.preScale(1f, -1f);
                break;
            default:
                return bmp;
        }
        try {
            Bitmap rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
            if (rotated != bmp) bmp.recycle();
            return rotated;
        } catch (Throwable ignored) {
            return bmp;
        }
    }

    private byte[] decodeAndCompressSharedImage(Uri uri) {
        Bitmap bmp = null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                if (is == null) return null;
                BitmapFactory.decodeStream(is, null, bounds);
            }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                return null;
            }
            int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
            int sample = 1;
            while ((maxDim / sample) > SHARE_IMAGE_MAX_DIM) {
                sample *= 2;
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            try (InputStream is = getContentResolver().openInputStream(uri)) {
                if (is == null) return null;
                bmp = BitmapFactory.decodeStream(is, null, opts);
            }
            if (bmp == null) return null;

            bmp = applyExifOrientationIfNeeded(uri, bmp);

            int curW = bmp.getWidth();
            int curH = bmp.getHeight();
            int curMax = Math.max(curW, curH);
            if (curMax > SHARE_IMAGE_MAX_DIM) {
                float scale = (float) SHARE_IMAGE_MAX_DIM / (float) curMax;
                int targetW = Math.max(1, Math.round(curW * scale));
                int targetH = Math.max(1, Math.round(curH * scale));
                Bitmap scaled = Bitmap.createScaledBitmap(bmp, targetW, targetH, true);
                if (scaled != bmp) bmp.recycle();
                bmp = scaled;
            }

            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            int quality = 88;
            bmp.compress(Bitmap.CompressFormat.JPEG, quality, bos);
            while (bos.size() > SHARE_FILE_MAX_BYTES && quality > 40) {
                quality -= 12;
                bos.reset();
                bmp.compress(Bitmap.CompressFormat.JPEG, quality, bos);
            }
            while (bos.size() > SHARE_FILE_MAX_BYTES && Math.max(bmp.getWidth(), bmp.getHeight()) > 640) {
                int nw = Math.max(1, (int) (bmp.getWidth() * 0.75f));
                int nh = Math.max(1, (int) (bmp.getHeight() * 0.75f));
                Bitmap smaller = Bitmap.createScaledBitmap(bmp, nw, nh, true);
                if (smaller != bmp) bmp.recycle();
                bmp = smaller;
                bos.reset();
                bmp.compress(Bitmap.CompressFormat.JPEG, Math.max(45, quality), bos);
            }
            if (bos.size() == 0 || bos.size() > SHARE_FILE_MAX_BYTES) {
                return null;
            }
            return bos.toByteArray();
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (bmp != null && !bmp.isRecycled()) {
                bmp.recycle();
            }
        }
    }

    private void handleSharedContentIntent(Intent intent) {
        final String action = intent.getAction();
        final String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        final String extraText = intent.getStringExtra(Intent.EXTRA_TEXT);
        final String mimeType = intent.getType();
        final ArrayList<Uri> uris = new ArrayList<>();
        try {
            if (Intent.ACTION_SEND.equals(action)) {
                Uri single = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (single != null) uris.add(single);
            } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) {
                    for (Uri u : list) {
                        if (u != null && uris.size() < 6) uris.add(u);
                    }
                }
            }
        } catch (Exception ignored) {}

        new Thread(() -> {
            try {
                JSONObject root = new JSONObject();
                StringBuilder txt = new StringBuilder();
                if (subject != null && !subject.trim().isEmpty()) {
                    txt.append(subject.trim());
                }
                if (extraText != null && !extraText.trim().isEmpty()) {
                    if (txt.length() > 0 && !extraText.contains(subject != null ? subject.trim() : "")) {
                        txt.append("\n");
                    }
                    if (txt.length() == 0 || !txt.toString().equals(extraText.trim())) {
                        txt.append(extraText.trim());
                    }
                }
                root.put("text", txt.toString());

                JSONArray filesArr = new JSONArray();
                long cumulativeBytes = 0L;
                final long maxCumulativeBytes = 15L * 1024L * 1024L;
                for (Uri uri : uris) {
                    try {
                        String displayName = resolveSharedDisplayName(uri, mimeType);
                        String itemMime = getContentResolver().getType(uri);
                        if (itemMime == null || itemMime.isEmpty()) itemMime = mimeType;

                        byte[] rawBytes = null;
                        if (isImageMimeOrName(itemMime, displayName)) {
                            boolean isGif = "image/gif".equalsIgnoreCase(itemMime)
                                    || displayName.toLowerCase(Locale.US).endsWith(".gif");
                            if (isGif) {
                                rawBytes = readBoundedUriBytes(uri, SHARE_FILE_MAX_BYTES);
                            }
                            if (rawBytes == null) {
                                rawBytes = decodeAndCompressSharedImage(uri);
                                if (rawBytes != null) {
                                    displayName = replaceExtensionWithJpg(displayName);
                                }
                            }
                        } else {
                            rawBytes = readBoundedUriBytes(uri, SHARE_FILE_MAX_BYTES);
                        }
                        if (rawBytes == null || rawBytes.length == 0) continue;
                        if (cumulativeBytes + rawBytes.length > maxCumulativeBytes) break;
                        cumulativeBytes += rawBytes.length;

                        JSONObject fObj = new JSONObject();
                        fObj.put("name", displayName);
                        fObj.put("base64", Base64.encodeToString(rawBytes, Base64.NO_WRAP));
                        filesArr.put(fObj);
                    } catch (Exception ignored) {}
                }
                root.put("files", filesArr);
                if (txt.length() == 0 && filesArr.length() == 0) return;
                pendingShareJson = root.toString();
                if (pageReady && !appLocked && webView != null) {
                    notifyShareReady();
                }
            } catch (Exception ignored) {}
        }, "ag-share-ingest").start();
    }

    private String resolveSharedDisplayName(Uri uri, String fallbackMime) {
        String name = null;
        Cursor cursor = null;
        try {
            cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = cursor.getString(idx);
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) {
                try { cursor.close(); } catch (Exception ignored) {}
            }
        }
        if (name != null && !name.trim().isEmpty()) {
            return name.trim();
        }
        String mime = getContentResolver().getType(uri);
        if (mime == null || mime.isEmpty()) mime = fallbackMime;
        String ext = mime != null ? MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) : null;
        if (ext == null || ext.isEmpty()) ext = "bin";
        return "shared-" + System.currentTimeMillis() + "." + ext;
    }

    private boolean isLockPendingOrActive() {
        return appLocked || (!suppressNextLock
                && isAppLockEnabledInternal()
                && lastStoppedAtMs > 0
                && (System.currentTimeMillis() - lastStoppedAtMs) > 5000L);
    }

    private void flushPendingEventsIfReady() {
        if (!pageReady || isLockPendingOrActive() || webView == null) return;
        if (pendingDeepLink != null) {
            String dl = pendingDeepLink;
            pendingDeepLink = null;
            dispatchDeepLink(dl);
        }
        if (pendingConvId != null || pendingHostId != null) {
            String cid = pendingConvId != null ? pendingConvId : "";
            String hid = pendingHostId != null ? pendingHostId : "";
            pendingConvId = null;
            pendingHostId = null;
            dispatchOpenConv(cid, hid);
        }
        if (pendingQrText != null) {
            String q = pendingQrText;
            String p = pendingQrPurpose != null ? pendingQrPurpose : "pair";
            pendingQrText = null;
            pendingQrPurpose = null;
            dispatchQrResult(q, p);
        }
        if (pendingShareJson != null) {
            notifyShareReady();
        }
        if (pendingResumeAwayMs > 0) {
            long awayMs = pendingResumeAwayMs;
            pendingResumeAwayMs = 0L;
            evalJs("if (window.onAndroidResume) window.onAndroidResume(" + awayMs + ");");
        }
    }

    private void notifyShareReady() {
        if (!pageReady || isLockPendingOrActive() || webView == null) return;
        evalJs("if (window.onAndroidSharePayload && window.AndroidBridge && window.AndroidBridge.consumePendingShare) {"
                + "try { var _raw = window.AndroidBridge.consumePendingShare();"
                + "if (_raw) window.onAndroidSharePayload(JSON.parse(_raw)); } catch(e) {} }");
    }

    private void dispatchDeepLink(String uriStr) {
        if (!pageReady || isLockPendingOrActive() || webView == null) {
            pendingDeepLink = uriStr;
            return;
        }
        String jsArg = quoteJs(uriStr);
        runOnUiThread(() -> webView.evaluateJavascript(
                "if (window.onAndroidDeepLink) window.onAndroidDeepLink(" + jsArg + ");", null
        ));
    }

    private void dispatchOpenConv(String convId, String hostId) {
        if (!pageReady || isLockPendingOrActive() || webView == null) {
            pendingConvId = convId != null ? convId : "";
            pendingHostId = hostId != null ? hostId : "";
            return;
        }
        String jsConv = quoteJs(convId != null ? convId : "");
        String jsHost = quoteJs(hostId != null ? hostId : "");
        runOnUiThread(() -> webView.evaluateJavascript(
                "if (window.onAndroidOpenConv) window.onAndroidOpenConv(" + jsConv + ", " + jsHost + ");", null
        ));
    }

    private void dispatchQrResult(String qrText, String purpose) {
        if (!pageReady || isLockPendingOrActive() || webView == null) {
            pendingQrText = qrText;
            pendingQrPurpose = purpose;
            return;
        }
        evalJs("if (window.onAndroidQrResult) window.onAndroidQrResult(" + quoteJs(qrText) + ", " + quoteJs(purpose != null ? purpose : "pair") + ");");
    }

    private void evalJs(String script) {
        if (webView == null) return;
        runOnUiThread(() -> {
            try {
                webView.evaluateJavascript(script, null);
            } catch (Exception ignored) {}
        });
    }

    private String quoteJs(String raw) {
        return JSONObject.quote(raw != null ? raw : "");
    }

    private void launchApkInstaller() {
        runOnUiThread(() -> {
            try {
                File apk = new File(getCacheDir(), ApkFileProvider.APK_FILENAME);
                if (!apk.exists() || apk.length() < 1024) {
                    Toast.makeText(MainActivity.this, "更新包不存在，请重新点击更新", Toast.LENGTH_SHORT).show();
                    return;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                    pendingApkInstall = true;
                    Toast.makeText(MainActivity.this, "请开启“允许安装未知应用”，返回后将自动继续安装", Toast.LENGTH_LONG).show();
                    Intent permIntent = new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName())
                    );
                    suppressNextLock = true;
                    startActivityForResult(permIntent, REQ_UNKNOWN_SOURCES);
                    return;
                }
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(ApkFileProvider.CONTENT_URI, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(install);
            } catch (Exception e) {
                Toast.makeText(MainActivity.this, "调起系统安装器失败：" + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_PICK) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    int cnt = Math.min(clip.getItemCount(), 6);
                    ArrayList<Uri> uris = new ArrayList<>();
                    for (int i = 0; i < cnt; i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) uris.add(u);
                    }
                    if (!uris.isEmpty()) results = uris.toArray(new Uri[0]);
                } else {
                    Uri uri = data.getData();
                    if (uri != null) results = new Uri[]{uri};
                }
            }
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
        } else if (requestCode == REQ_VOICE && resultCode == RESULT_OK && data != null) {
            ArrayList<String> matches = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (matches != null && !matches.isEmpty()) {
                String spoken = matches.get(0);
                evalJs("if (window.onAndroidVoiceResult) window.onAndroidVoiceResult(" + quoteJs(spoken) + ");");
            }
        } else if (requestCode == REQ_UNKNOWN_SOURCES && pendingApkInstall) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                pendingApkInstall = false;
                launchApkInstaller();
            }
        } else if (requestCode == REQ_QR_SCAN && resultCode == RESULT_OK && data != null) {
            String qrText = data.getStringExtra(QrScanActivity.EXTRA_QR_RESULT);
            String purpose = data.getStringExtra(QrScanActivity.EXTRA_SCAN_PURPOSE);
            if (qrText != null && !qrText.isEmpty()) {
                dispatchQrResult(qrText, purpose != null ? purpose : "pair");
            }
        } else if (requestCode == REQ_APP_LOCK) {
            lockPromptShowing = false;
            if (resultCode == RESULT_OK) {
                onUnlockSucceeded();
            } else {
                appLocked = true;
                if (webView != null) webView.setVisibility(View.INVISIBLE);
                if (lockOverlay != null) lockOverlay.setVisibility(View.VISIBLE);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_WRITE_STORAGE_SAVE) {
            String url = pendingSaveImgUrl;
            String tok = pendingSaveImgToken;
            String fname = pendingSaveImgFilename;
            pendingSaveImgUrl = null;
            pendingSaveImgToken = null;
            pendingSaveImgFilename = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED && url != null) {
                performSaveImageToGallery(url, tok, fname);
            } else {
                notifyImageActionResult(false, "未授予存储权限，无法保存到相册");
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (appLocked) {
            finish();
            return;
        }
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){ return window.onAndroidBack ? window.onAndroidBack() : 'exit'; })()",
                value -> {
                    if (value != null && value.contains("handled")) {
                        return;
                    }
                    long now = System.currentTimeMillis();
                    if (now - lastBackPressMs < 1800) {
                        finish();
                    } else {
                        lastBackPressMs = now;
                        Toast.makeText(MainActivity.this, "再按一次返回退出 Antigravity", Toast.LENGTH_SHORT).show();
                    }
                }
        );
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERM);
            }
        }
    }

    @Override
    protected void onDestroy() {
        NotificationHelper.setAppInForeground(this, false);
        super.onDestroy();
    }

    private void notifyImageActionResult(boolean ok, String message) {
        evalJs("if (window.onAndroidImageActionResult) window.onAndroidImageActionResult("
                + (ok ? "true" : "false") + ", " + quoteJs(message) + ");");
    }

    private static String extractQueryToken(String urlStr) {
        if (urlStr == null || urlStr.isEmpty()) return "";
        try {
            Uri uri = Uri.parse(urlStr);
            String q = uri.getQueryParameter("token");
            return q != null ? q.trim() : "";
        } catch (Exception e) {
            return "";
        }
    }

    private String inferHostIdFromRunId(String runId) {
        if (runId == null || runId.isEmpty()) return "";
        int colon = runId.indexOf(':');
        if (colon <= 0) return "";
        String prefix = runId.substring(0, colon);
        try {
            SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = sp.getString("bg_hosts_json", "");
            if (raw != null && !raw.isEmpty()) {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o != null && prefix.equals(o.optString("id", ""))) {
                        return prefix;
                    }
                }
            }
        } catch (Exception ignored) {}
        return "";
    }

    private static final class ImagePayload {
        final byte[] data;
        final String mimeType;
        final String filename;

        ImagePayload(byte[] data, String mimeType, String filename) {
            this.data = data;
            this.mimeType = mimeType;
            this.filename = filename;
        }
    }

    private static String extensionForImageMime(String mime) {
        if (mime == null) return "png";
        String m = mime.toLowerCase(Locale.US);
        if (m.contains("jpeg") || m.contains("jpg")) return "jpg";
        if (m.contains("webp")) return "webp";
        if (m.contains("gif")) return "gif";
        if (m.contains("bmp")) return "bmp";
        if (m.contains("svg")) return "svg";
        return "png";
    }

    private static String mimeForImageExtension(String name) {
        if (name == null) return "";
        String lower = name.toLowerCase(Locale.US);
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".bmp")) return "image/bmp";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        return "";
    }

    private static String sanitizeImageFilename(String rawName, String mimeType) {
        String ext = extensionForImageMime(mimeType);
        String name = rawName != null ? rawName.trim() : "";
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        name = name.replaceAll("[^a-zA-Z0-9._\\-\\u4e00-\\u9fa5]", "_");
        while (name.startsWith(".")) {
            name = name.substring(1);
        }
        if (name.length() > 80) {
            name = name.substring(0, 80);
        }
        if (name.isEmpty()) {
            name = "antigravity_" + System.currentTimeMillis() + "." + ext;
        } else {
            String lower = name.toLowerCase(Locale.US);
            if (!(lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                    || lower.endsWith(".webp") || lower.endsWith(".gif")
                    || lower.endsWith(".bmp") || lower.endsWith(".svg"))) {
                name = name + "." + ext;
            }
        }
        return name;
    }

    private ImagePayload fetchOrDecodeImage(String srcUrl, String token, String filename) throws Exception {
        if (srcUrl == null || srcUrl.trim().isEmpty()) {
            throw new IllegalArgumentException("图片地址为空");
        }
        String src = srcUrl.trim();
        byte[] bytes;
        String mime = "";

        if (src.regionMatches(true, 0, "data:", 0, 5)) {
            int comma = src.indexOf(',');
            if (comma <= 5) throw new IllegalArgumentException("无效的图片 Data URL");
            String meta = src.substring(5, comma);
            String payload = src.substring(comma + 1);
            boolean isBase64 = false;
            for (String part : meta.split(";")) {
                String p = part.trim();
                if (p.equalsIgnoreCase("base64")) {
                    isBase64 = true;
                } else if (mime.isEmpty() && p.contains("/")) {
                    mime = p.toLowerCase(Locale.US);
                }
            }
            if (isBase64) {
                bytes = Base64.decode(payload, Base64.DEFAULT);
            } else {
                bytes = URLDecoder.decode(payload, "UTF-8").getBytes(StandardCharsets.UTF_8);
            }
        } else if (src.regionMatches(true, 0, "http://", 0, 7)
                || src.regionMatches(true, 0, "https://", 0, 8)) {
            HttpURLConnection conn = null;
            try {
                URL u = new URL(src);
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(true);
                conn.setUseCaches(false);
                String authToken = (token != null && !token.trim().isEmpty())
                        ? token.trim()
                        : extractQueryToken(src);
                if (!authToken.isEmpty()) {
                    conn.setRequestProperty("X-AG-Token", authToken);
                }
                int code = conn.getResponseCode();
                if (code != 200) {
                    throw new RuntimeException("下载图片失败 (HTTP " + code + ")");
                }
                String ct = conn.getContentType();
                if (ct != null) {
                    int semi = ct.indexOf(';');
                    mime = (semi > 0 ? ct.substring(0, semi) : ct).trim().toLowerCase(Locale.US);
                }
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                try (InputStream is = new BufferedInputStream(conn.getInputStream())) {
                    byte[] buf = new byte[16384];
                    int n;
                    int total = 0;
                    while ((n = is.read(buf)) > 0) {
                        total += n;
                        if (total > IMAGE_FETCH_MAX_BYTES) {
                            throw new RuntimeException("图片超过 25MB 限制");
                        }
                        bos.write(buf, 0, n);
                    }
                }
                bytes = bos.toByteArray();
            } finally {
                if (conn != null) conn.disconnect();
            }
        } else {
            throw new IllegalArgumentException("不支持的图片地址类型");
        }

        if (bytes == null || bytes.length == 0) {
            throw new RuntimeException("图片内容为空");
        }
        if (mime.isEmpty() || "application/octet-stream".equals(mime)) {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
            if (opts.outMimeType != null && !opts.outMimeType.isEmpty()) {
                mime = opts.outMimeType.toLowerCase(Locale.US);
            }
        }
        if (mime.isEmpty() || "application/octet-stream".equals(mime)) {
            mime = mimeForImageExtension(filename);
        }
        if (mime.isEmpty()) {
            mime = "image/png";
        }
        String safeName = sanitizeImageFilename(filename, mime);
        return new ImagePayload(bytes, mime, safeName);
    }

    private void performSaveImageToGallery(String srcUrl, String token, String filename) {
        new Thread(() -> {
            try {
                ImagePayload img = fetchOrDecodeImage(srcUrl, token, filename);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver cr = getContentResolver();
                    boolean isSvg = "image/svg+xml".equalsIgnoreCase(img.mimeType);
                    ContentValues cv = new ContentValues();
                    Uri collection;
                    if (isSvg) {
                        cv.put(MediaStore.Downloads.DISPLAY_NAME, img.filename);
                        cv.put(MediaStore.Downloads.MIME_TYPE, img.mimeType);
                        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Antigravity");
                        cv.put(MediaStore.Downloads.IS_PENDING, 1);
                        collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                    } else {
                        cv.put(MediaStore.Images.Media.DISPLAY_NAME, img.filename);
                        cv.put(MediaStore.Images.Media.MIME_TYPE, img.mimeType);
                        cv.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Antigravity");
                        cv.put(MediaStore.Images.Media.IS_PENDING, 1);
                        collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                    }
                    Uri itemUri = cr.insert(collection, cv);
                    if (itemUri == null) {
                        throw new RuntimeException("无法写入系统相册");
                    }
                    try (OutputStream os = cr.openOutputStream(itemUri)) {
                        if (os == null) throw new RuntimeException("无法打开相册输出流");
                        os.write(img.data);
                        os.flush();
                    } catch (Exception ex) {
                        try { cr.delete(itemUri, null, null); } catch (Exception ignored) {}
                        throw ex;
                    }
                    cv.clear();
                    cv.put(isSvg ? MediaStore.Downloads.IS_PENDING : MediaStore.Images.Media.IS_PENDING, 0);
                    cr.update(itemUri, cv, null, null);
                } else {
                    File picDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Antigravity");
                    if (!picDir.exists() && !picDir.mkdirs()) {
                        throw new RuntimeException("无法创建相册目录");
                    }
                    File outFile = new File(picDir, img.filename);
                    if (outFile.exists()) {
                        outFile = new File(picDir, (System.currentTimeMillis() % 100000L) + "_" + img.filename);
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(img.data);
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(
                            MainActivity.this,
                            new String[]{outFile.getAbsolutePath()},
                            new String[]{img.mimeType},
                            null
                    );
                }
                notifyImageActionResult(true, "已保存到相册：" + img.filename);
            } catch (Exception e) {
                notifyImageActionResult(false, "保存图片失败：" + e.getMessage());
            }
        }, "ag-save-img").start();
    }

    private void performShareImage(String srcUrl, String token, String filename) {
        new Thread(() -> {
            try {
                ImagePayload img = fetchOrDecodeImage(srcUrl, token, filename);
                File shareDir = new File(getCacheDir(), ShareFileProvider.SHARE_SUBDIR);
                if (!shareDir.exists() && !shareDir.mkdirs()) {
                    throw new RuntimeException("无法创建分享缓存目录");
                }
                long cutoff = System.currentTimeMillis() - 3600_000L;
                File[] oldFiles = shareDir.listFiles();
                if (oldFiles != null) {
                    for (File f : oldFiles) {
                        if (f.isFile() && f.lastModified() < cutoff) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }
                String shareName = "ag_" + (System.currentTimeMillis() % 1000000L) + "_" + img.filename;
                File outFile = new File(shareDir, shareName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(img.data);
                    fos.flush();
                }
                Uri contentUri = ShareFileProvider.buildUri(shareName);
                runOnUiThread(() -> {
                    try {
                        Intent share = new Intent(Intent.ACTION_SEND);
                        share.setType(img.mimeType);
                        share.putExtra(Intent.EXTRA_STREAM, contentUri);
                        share.setClipData(ClipData.newRawUri(img.filename, contentUri));
                        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(Intent.createChooser(share, "分享图片"));
                        notifyImageActionResult(true, "已调起系统分享");
                    } catch (Exception ex) {
                        notifyImageActionResult(false, "调起系统分享失败：" + ex.getMessage());
                    }
                });
            } catch (Exception e) {
                notifyImageActionResult(false, "分享图片失败：" + e.getMessage());
            }
        }, "ag-share-img").start();
    }

    private void startApkDownload(String downloadUrl, String explicitToken) {
        if (!apkDownloadInFlight.compareAndSet(false, true)) {
            evalJs("if (window.onAndroidUpdateProgress) window.onAndroidUpdateProgress(5, \"安装包已在下载中…\", false);");
            return;
        }
        new Thread(() -> {
            File tmpApk = new File(getCacheDir(), "update.apk.tmp");
            File finalApk = new File(getCacheDir(), ApkFileProvider.APK_FILENAME);
            HttpURLConnection conn = null;
            try {
                evalJs("if (window.onAndroidUpdateProgress) window.onAndroidUpdateProgress(2, \"正在连接电脑下载更新包…\", false);");
                URL u = new URL(downloadUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                conn.setInstanceFollowRedirects(true);
                conn.setUseCaches(false);
                String authToken = (explicitToken != null && !explicitToken.trim().isEmpty())
                        ? explicitToken.trim()
                        : extractQueryToken(downloadUrl);
                if (!authToken.isEmpty()) {
                    conn.setRequestProperty("X-AG-Token", authToken);
                }
                int code = conn.getResponseCode();
                if (code != 200) {
                    throw new RuntimeException("下载失败 (HTTP " + code + ")");
                }
                long total = conn.getContentLengthLong();
                long downloaded = 0;
                int lastPct = -1;
                try (InputStream is = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream fos = new FileOutputStream(tmpApk)) {
                    byte[] buf = new byte[16384];
                    int n;
                    boolean checkedMagic = false;
                    while ((n = is.read(buf)) > 0) {
                        if (!checkedMagic) {
                            checkedMagic = true;
                            if (n < 4 || buf[0] != 0x50 || buf[1] != 0x4B || buf[2] != 0x03 || buf[3] != 0x04) {
                                throw new RuntimeException("下载到的不是有效的 APK 安装包");
                            }
                        }
                        fos.write(buf, 0, n);
                        downloaded += n;
                        if (total > 0) {
                            int pct = (int) Math.min(99, (downloaded * 100L) / total);
                            if (pct != lastPct && (pct % 5 == 0 || pct >= 95)) {
                                lastPct = pct;
                                evalJs("if (window.onAndroidUpdateProgress) window.onAndroidUpdateProgress(" + pct + ", \"正在下载更新包 " + pct + "%\", false);");
                            }
                        }
                    }
                }
                if (downloaded < 4096 || (total > 0 && downloaded != total)) {
                    throw new RuntimeException("安装包不完整");
                }
                if (finalApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    finalApk.delete();
                }
                if (!tmpApk.renameTo(finalApk)) {
                    throw new RuntimeException("保存更新包失败");
                }
                evalJs("if (window.onAndroidUpdateProgress) window.onAndroidUpdateProgress(100, \"下载完成，正在调起安装器…\", false);");
                launchApkInstaller();
            } catch (Exception e) {
                if (tmpApk.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmpApk.delete();
                }
                evalJs("if (window.onAndroidUpdateProgress) window.onAndroidUpdateProgress(-1, " + quoteJs("更新失败：" + e.getMessage()) + ", true);");
            } finally {
                apkDownloadInFlight.set(false);
                if (conn != null) conn.disconnect();
            }
        }, "ag-apk-updater").start();
    }

    private class AndroidBridge {
        @JavascriptInterface
        public boolean isNativeApp() {
            return true;
        }

        @JavascriptInterface
        public void setSystemBarTheme(boolean isLight) {
            applySystemBarTheme(isLight);
        }

        @JavascriptInterface
        public int getAppVersionCode() {
            return getInstalledVersionCode();
        }

        @JavascriptInterface
        public String getAppVersionName() {
            return getInstalledVersionName();
        }

        @JavascriptInterface
        public String getCrashLog() {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                return sp.getString("last_crash_log", "");
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearCrashLog() {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                sp.edit().remove("last_crash_log").remove("last_native_crash").apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public String getInstalledWebHash() {
            SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            int savedBase = sp.getInt("ota_base_apk_code", -1);
            if (savedBase == getInstalledVersionCode()) {
                String otaHash = sp.getString("ota_web_hash", "");
                if (otaHash != null && !otaHash.isEmpty()) return otaHash;
            }
            return readBundledWebHash();
        }

        @JavascriptInterface
        public void applyWebOta(String baseUrl, String token, String targetHash) {
            if (!otaInFlight.compareAndSet(false, true)) {
                evalJs("if (window.onAndroidOtaResult) window.onAndroidOtaResult(false, " + quoteJs(targetHash) + ", \"热更新正在进行中\");");
                return;
            }
            new Thread(() -> {
                File staging = new File(getFilesDir(), "web_ota_tmp");
                File target = new File(getFilesDir(), "web_ota");
                File backup = new File(getFilesDir(), "web_ota_bak");
                try {
                    String cleanBase = baseUrl != null ? baseUrl.trim().replaceAll("/+$", "") : "";
                    if (cleanBase.isEmpty()) throw new IllegalArgumentException("地址为空");
                    String expectedHash = targetHash != null ? targetHash.trim().toLowerCase(Locale.US) : "";

                    deleteRecursive(staging);
                    //noinspection ResultOfMethodCallIgnored
                    staging.mkdirs();

                    for (String name : OTA_FILES) {
                        URL u = new URL(cleanBase + "/" + name);
                        HttpURLConnection conn = (HttpURLConnection) u.openConnection();
                        conn.setConnectTimeout(10000);
                        conn.setReadTimeout(15000);
                        conn.setInstanceFollowRedirects(true);
                        conn.setUseCaches(false);
                        conn.setRequestProperty("Cache-Control", "no-cache");
                        if (token != null && !token.isEmpty()) {
                            conn.setRequestProperty("X-AG-Token", token);
                        }
                        int code = conn.getResponseCode();
                        if (code != 200) {
                            conn.disconnect();
                            throw new RuntimeException("下载 " + name + " 失败 (HTTP " + code + ")");
                        }
                        long expectedLen = conn.getContentLengthLong();
                        long bytesRead = 0L;
                        File outFile = new File(staging, name);
                        try (InputStream is = new BufferedInputStream(conn.getInputStream());
                             FileOutputStream fos = new FileOutputStream(outFile)) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = is.read(buf)) > 0) {
                                fos.write(buf, 0, n);
                                bytesRead += n;
                            }
                        } finally {
                            conn.disconnect();
                        }
                        if (expectedLen > 0 && bytesRead != expectedLen) {
                            throw new RuntimeException("下载 " + name + " 不完整");
                        }
                    }

                    if (!hasValidOtaFiles(staging)) {
                        throw new RuntimeException("热更新文件校验不完整");
                    }

                    String actualHash = computeOtaHashHex16(staging);
                    if (expectedHash.isEmpty() || !actualHash.equals(expectedHash)) {
                        throw new RuntimeException("热更新 SHA-256 校验失败 (预期 " + expectedHash + "，实际 " + actualHash + ")");
                    }

                    // Atomic swap via backup directory with automatic rollback on rename failure
                    deleteRecursive(backup);
                    boolean hadExisting = target.exists();
                    if (hadExisting && !target.renameTo(backup)) {
                        throw new RuntimeException("备份旧版热更新目录失败");
                    }
                    if (!staging.renameTo(target)) {
                        if (hadExisting && backup.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            backup.renameTo(target);
                        }
                        throw new RuntimeException("热更新目录切换失败");
                    }
                    deleteRecursive(backup);

                    SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                    sp.edit()
                            .putString("ota_web_hash", actualHash)
                            .putInt("ota_base_apk_code", getInstalledVersionCode())
                            .apply();

                    evalJs("if (window.onAndroidOtaResult) window.onAndroidOtaResult(true, " + quoteJs(actualHash) + ", \"\");");
                } catch (Exception e) {
                    deleteRecursive(staging);
                    evalJs("if (window.onAndroidOtaResult) window.onAndroidOtaResult(false, " + quoteJs(targetHash) + ", " + quoteJs(e.getMessage()) + ");");
                } finally {
                    otaInFlight.set(false);
                }
            }, "ag-web-ota").start();
        }

        @JavascriptInterface
        public void reloadApp() {
            runOnUiThread(() -> {
                pageReady = false;
                loadBestWebEntry();
            });
        }

        @JavascriptInterface
        public void downloadAndInstallApk(String downloadUrl) {
            startApkDownload(downloadUrl, "");
        }

        @JavascriptInterface
        public void downloadAndInstallApk(String downloadUrl, String token) {
            startApkDownload(downloadUrl, token);
        }

        @JavascriptInterface
        public void vibrate(long ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                long dur = Math.max(10, Math.min(300, ms));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    //noinspection deprecation
                    v.vibrate(dur);
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            return NotificationHelper.hasNotificationPermission(MainActivity.this);
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> requestNotificationPermissionIfNeeded());
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        i.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                        i.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    } else {
                        i.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        i.setData(Uri.parse("package:" + getPackageName()));
                    }
                    startActivity(i);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void showNotification(String title, String body, String convId, String hostId) {
            NotificationHelper.showTaskDoneNotification(
                    MainActivity.this,
                    "",
                    hostId != null ? hostId : "",
                    convId != null ? convId : "",
                    title,
                    body,
                    true
            );
        }

        @JavascriptInterface
        public boolean notifyWithIdForHost(String runId, String title, String body, String convId, String hostId, boolean force) {
            return NotificationHelper.showTaskDoneNotification(
                    MainActivity.this,
                    runId,
                    hostId != null ? hostId : "",
                    convId != null ? convId : "",
                    title,
                    body,
                    force
            );
        }

        @JavascriptInterface
        public boolean notifyWithId(String runId, String title, String body, String convId, boolean force) {
            String hostId = inferHostIdFromRunId(runId);
            return NotificationHelper.showTaskDoneNotification(MainActivity.this, runId, hostId, convId, title, body, force);
        }

        @JavascriptInterface
        public void notify(String title, String body, String convId) {
            NotificationHelper.showTaskDoneNotification(MainActivity.this, "", "", convId, title, body, true);
        }

        @JavascriptInterface
        public void markRunNotified(String runId) {
            NotificationHelper.markRunNotified(MainActivity.this, runId);
        }

        @JavascriptInterface
        public void syncBackgroundConfig(String hostUrl, String token, boolean notifyEnabled, boolean notifyInFg, String activeConvId) {
            try {
                NotificationHelper.activeConvId = activeConvId != null ? activeConvId : "";
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                sp.edit()
                        .putString("bg_host_url", hostUrl != null ? hostUrl : "")
                        .putString("bg_host_token", token != null ? token : "")
                        .putBoolean("bg_notify_enabled", notifyEnabled)
                        .putBoolean("bg_notify_fg", notifyInFg)
                        .apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void syncBackgroundHosts(String hostsJson, String activeHostId) {
            try {
                NotificationHelper.activeHostId = activeHostId != null ? activeHostId : "";
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                sp.edit().putString("bg_hosts_json", hostsJson != null ? hostsJson : "[]").apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void saveImageToGallery(String srcUrl, String token, String filename) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                    && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> {
                    pendingSaveImgUrl = srcUrl;
                    pendingSaveImgToken = token;
                    pendingSaveImgFilename = filename;
                    requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_WRITE_STORAGE_SAVE);
                });
                return;
            }
            performSaveImageToGallery(srcUrl, token, filename);
        }

        @JavascriptInterface
        public void shareImage(String srcUrl, String token, String filename) {
            performShareImage(srcUrl, token, filename);
        }

        @JavascriptInterface
        public void startQrScan(String purpose) {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(MainActivity.this, QrScanActivity.class);
                    i.putExtra(QrScanActivity.EXTRA_SCAN_PURPOSE, purpose != null ? purpose : "pair");
                    suppressNextLock = true;
                    startActivityForResult(i, REQ_QR_SCAN);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "启动扫码失败：" + e.getMessage(), Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void startVoiceInput() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.CHINA.toLanguageTag());
                    i.putExtra(RecognizerIntent.EXTRA_PROMPT, "说出要发给电脑的指令…");
                    suppressNextLock = true;
                    startActivityForResult(i, REQ_VOICE);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "当前手机未安装系统语音识别服务", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setKeepAlive(boolean enabled) {
            runOnUiThread(() -> {
                try {
                    Intent svc = new Intent(MainActivity.this, KeepAliveService.class);
                    if (enabled) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            startForegroundService(svc);
                        } else {
                            startService(svc);
                        }
                    } else {
                        stopService(svc);
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void copyToClipboard(String text) {
            runOnUiThread(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) {
                        cm.setPrimaryClip(ClipData.newPlainText("Antigravity", text != null ? text : ""));
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void savePref(String key, String value) {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                sp.edit().putString(key, value != null ? value : "").apply();
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public String loadPref(String key) {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                return sp.getString(key, "");
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String consumePendingShare() {
            String out = pendingShareJson;
            pendingShareJson = null;
            return out != null ? out : "";
        }

        @JavascriptInterface
        public boolean isDeviceSecure() {
            return isDeviceSecureInternal();
        }

        @JavascriptInterface
        public boolean getAppLockEnabled() {
            return isAppLockEnabledInternal();
        }

        @JavascriptInterface
        public void setAppLockEnabled(boolean enabled) {
            try {
                SharedPreferences sp = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                sp.edit().putString(PREF_APP_LOCK, enabled ? "1" : "0").apply();
                if (!enabled) {
                    runOnUiThread(() -> {
                        appLocked = false;
                        if (lockOverlay != null) lockOverlay.setVisibility(View.GONE);
                        if (webView != null) webView.setVisibility(View.VISIBLE);
                    });
                }
            } catch (Exception ignored) {}
        }
    }
}
