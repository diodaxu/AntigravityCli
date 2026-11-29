package com.antigravity.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Foreground Keep-Alive & Multi-Machine Background Task Completion Notifier.
 * Monitors ALL configured PCs concurrently via tiny /api/runs/status checks
 * with primary/fallback failover, offline exponential backoff, and screen-off power saving.
 */
public class KeepAliveService extends Service {
    public static final String CHANNEL_ID = "ag_keepalive";
    public static final int NOTIF_ID = 1001;

    private static final int CONNECT_TIMEOUT_MS = 2500;
    private static final int READ_TIMEOUT_MS = 3500;
    private static final long HOST_DEADLINE_MS = 8500L;
    private static final long FUTURE_TIMEOUT_MS = 9000L;
    private static final long POLL_WAKELOCK_TIMEOUT_MS = 12000L;

    private static final int RESULT_OFFLINE = -1;
    private static final int RESULT_AUTH_ERROR = -2;
    private static final int RESULT_RATE_LIMITED = -3;

    private volatile boolean running = false;
    private Thread watcherThread = null;
    private ExecutorService pollPool = null;
    private long watcherStartMs = 0L;
    private String lastStatusText = "";
    private final ConcurrentHashMap<String, Integer> hostFailCount = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> hostNextPollMs = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, String> hostLastGoodUrl = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, String> hostAuthFailedToken = new ConcurrentHashMap<>();

    private static final class HostEntry {
        final String id;
        final String label;
        final String url;
        final String fallbackUrl;
        final String lastGoodUrl;
        final String token;

        HostEntry(String id, String label, String url, String fallbackUrl, String lastGoodUrl, String token) {
            this.id = id;
            this.label = label;
            this.url = url;
            this.fallbackUrl = fallbackUrl;
            this.lastGoodUrl = lastGoodUrl;
            this.token = token;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationHelper.ensureTaskChannel(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "多机连接后台保活",
                    NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("保持与多台电脑端 Antigravity 的后台同步，确保锁屏或切换设备也能收到完成通知");
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildForegroundNotif(String subText) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        return builder
                .setContentTitle("Antigravity 多机遥控运行中")
                .setContentText(subText)
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
    }

    private void updateStatusText(String subText) {
        if (subText == null || subText.equals(lastStatusText)) return;
        lastStatusText = subText;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIF_ID, buildForegroundNotif(subText));
            }
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String initText = "已连接电脑，对话完成将自动推送通知";
        lastStatusText = initText;
        Notification notif = buildForegroundNotif(initText);

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_ID, notif);
        }

        startWatcherIfNeeded();
        return START_STICKY;
    }

    private synchronized void startWatcherIfNeeded() {
        if (running && watcherThread != null && watcherThread.isAlive()) return;
        running = true;
        watcherStartMs = System.currentTimeMillis();
        if (pollPool == null || pollPool.isShutdown()) {
            pollPool = Executors.newFixedThreadPool(4);
        }
        watcherThread = new Thread(this::watchLoop, "ag-fleet-notifier");
        watcherThread.setDaemon(true);
        watcherThread.start();
    }

    private boolean isScreenInteractive() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            return pm == null || pm.isInteractive();
        } catch (Exception e) {
            return true;
        }
    }

    private String hostKey(HostEntry h) {
        return (h.id != null && !h.id.isEmpty()) ? h.id : h.url;
    }

    private static String normalizeUrl(String raw) {
        if (raw == null) return "";
        String t = raw.trim();
        while (t.endsWith("/")) {
            t = t.substring(0, t.length() - 1);
        }
        return t;
    }

    private void stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                //noinspection deprecation
                stopForeground(true);
            }
        } catch (Exception ignored) {}
    }

    private List<HostEntry> loadConfiguredHosts(SharedPreferences sp) {
        List<HostEntry> list = new ArrayList<>();
        String raw = sp.getString("bg_hosts_json", "");
        if (raw != null && !raw.isEmpty()) {
            try {
                JSONArray arr = new JSONArray(raw);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    String u = normalizeUrl(o.optString("url", ""));
                    String tok = o.optString("token", "").trim();
                    if (u.isEmpty() || tok.isEmpty()) continue;
                    list.add(new HostEntry(
                            o.optString("id", "").trim(),
                            o.optString("label", "").trim(),
                            u,
                            normalizeUrl(o.optString("fallbackUrl", "")),
                            normalizeUrl(o.optString("lastGoodUrl", "")),
                            tok
                    ));
                }
            } catch (Exception ignored) {}
        }
        if (list.isEmpty()) {
            String hostUrl = normalizeUrl(sp.getString("bg_host_url", ""));
            String token = sp.getString("bg_host_token", "").trim();
            if (!hostUrl.isEmpty() && !token.isEmpty()) {
                list.add(new HostEntry("", "电脑", hostUrl, "", "", token));
            }
        }
        return list;
    }

    private void watchLoop() {
        while (running) {
            int sleepMs = 10000;
            try {
                SharedPreferences sp = getSharedPreferences(NotificationHelper.PREFS_NAME, MODE_PRIVATE);
                boolean notifyEnabled = sp.getBoolean("bg_notify_enabled", true);
                if (!notifyEnabled) {
                    running = false;
                    stopForegroundCompat();
                    stopSelf();
                    break;
                }

                boolean notifyInFg = sp.getBoolean("bg_notify_fg", false);
                List<HostEntry> hosts = loadConfiguredHosts(sp);

                if (hosts.isEmpty()) {
                    sleepMs = 10000;
                } else if (NotificationHelper.isAppInForeground(this)) {
                    // MainActivity is visible: WebSocket + JS watcher handle foreground notifications
                    sleepMs = 6000;
                } else {
                    int totalActive = 0;
                    int onlineHosts = 0;
                    int authErrorHosts = 0;
                    boolean multiple = hosts.size() > 1;
                    long nowMs = System.currentTimeMillis();

                    // Poll eligible hosts concurrently so 1 offline machine never blocks online ones
                    List<HostEntry> dueHosts = new ArrayList<>();
                    List<Future<Integer>> futures = new ArrayList<>();
                    for (HostEntry h : hosts) {
                        if (!running) break;
                        String key = hostKey(h);

                        String failedToken = hostAuthFailedToken.get(key);
                        if (failedToken != null) {
                            if (failedToken.equals(h.token)) {
                                authErrorHosts++;
                                continue;
                            }
                            // Token was updated by user: clear auth block and resume probing
                            hostAuthFailedToken.remove(key);
                            hostFailCount.remove(key);
                            hostNextPollMs.remove(key);
                        }

                        Long nextAllowed = hostNextPollMs.get(key);
                        if (nextAllowed != null && nowMs < nextAllowed) {
                            continue;
                        }
                        dueHosts.add(h);
                    }

                    if (!dueHosts.isEmpty()) {
                        PowerManager.WakeLock wl = null;
                        try {
                            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                            if (pm != null) {
                                wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Antigravity:KeepAlivePoll");
                                wl.setReferenceCounted(false);
                                wl.acquire(POLL_WAKELOCK_TIMEOUT_MS);
                            }
                        } catch (Exception ignored) {
                            wl = null;
                        }

                        try {
                            for (HostEntry h : dueHosts) {
                                if (!running || pollPool == null || pollPool.isShutdown()) break;
                                final HostEntry target = h;
                                futures.add(pollPool.submit(() -> pollHostWithFailover(target, notifyInFg, multiple)));
                            }

                            for (int i = 0; i < futures.size(); i++) {
                                HostEntry h = dueHosts.get(i);
                                String key = hostKey(h);
                                Future<Integer> f = futures.get(i);
                                int res = RESULT_OFFLINE;
                                try {
                                    res = f.get(FUTURE_TIMEOUT_MS, TimeUnit.MILLISECONDS);
                                } catch (Exception ignored) {
                                    f.cancel(true);
                                    res = RESULT_OFFLINE;
                                }
                                if (res >= 0) {
                                    hostFailCount.remove(key);
                                    hostNextPollMs.remove(key);
                                    hostAuthFailedToken.remove(key);
                                    onlineHosts++;
                                    totalActive += res;
                                } else if (res == RESULT_AUTH_ERROR) {
                                    // Stop retrying invalid credentials until user updates token
                                    hostAuthFailedToken.put(key, h.token);
                                    hostFailCount.remove(key);
                                    hostNextPollMs.remove(key);
                                    authErrorHosts++;
                                } else if (res == RESULT_RATE_LIMITED) {
                                    hostNextPollMs.put(key, System.currentTimeMillis() + 300_000L);
                                } else {
                                    int fails = hostFailCount.getOrDefault(key, 0) + 1;
                                    hostFailCount.put(key, fails);
                                    long backoffMs = fails == 1 ? 15000L : (fails == 2 ? 35000L : (fails == 3 ? 65000L : 120000L));
                                    hostNextPollMs.put(key, System.currentTimeMillis() + backoffMs);
                                }
                            }
                        } finally {
                            if (wl != null) {
                                try {
                                    if (wl.isHeld()) wl.release();
                                } catch (Exception ignored) {}
                            }
                        }
                    }

                    if (totalActive > 0) {
                        String msg = multiple
                                ? onlineHosts + " 台电脑在线 · 正执行 " + totalActive + " 个任务…"
                                : "电脑正在执行 " + totalActive + " 个对话任务，完成后将通知…";
                        updateStatusText(msg);
                        sleepMs = 3500;
                    } else if (authErrorHosts > 0 && onlineHosts == 0 && authErrorHosts >= hosts.size()) {
                        updateStatusText("配对码已失效，请打开 App 重新连接电脑");
                        sleepMs = 30000;
                    } else {
                        String msg = multiple
                                ? "已守护 " + hosts.size() + " 台电脑（" + onlineHosts + " 台在线）"
                                : "已连接电脑，对话完成将自动推送通知";
                        updateStatusText(msg);
                        boolean screenOn = isScreenInteractive();
                        sleepMs = screenOn ? 10000 : 22000;
                    }
                }
            } catch (Exception ignored) {
                sleepMs = 8000;
            }

            try {
                Thread.sleep(sleepMs);
            } catch (InterruptedException e) {
                if (!running) break;
            }
        }
    }

    private static void addUniqueUrl(List<String> list, String url) {
        if (url != null && !url.isEmpty() && !list.contains(url)) {
            list.add(url);
        }
    }

    private int pollHostWithFailover(HostEntry h, boolean notifyInFg, boolean showHostPrefix) {
        String key = hostKey(h);
        List<String> candidates = new ArrayList<>(3);
        addUniqueUrl(candidates, h.lastGoodUrl);
        addUniqueUrl(candidates, hostLastGoodUrl.get(key));
        addUniqueUrl(candidates, h.url);
        addUniqueUrl(candidates, h.fallbackUrl);

        long deadlineMs = System.currentTimeMillis() + HOST_DEADLINE_MS;
        for (int i = 0; i < candidates.size(); i++) {
            if (!running || Thread.currentThread().isInterrupted()) {
                return RESULT_OFFLINE;
            }
            String targetUrl = candidates.get(i);
            int ct = CONNECT_TIMEOUT_MS;
            int rt = READ_TIMEOUT_MS;
            if (i > 0) {
                long remaining = deadlineMs - System.currentTimeMillis();
                if (remaining < 1600L) {
                    return RESULT_OFFLINE;
                }
                ct = (int) Math.min(CONNECT_TIMEOUT_MS, Math.max(800L, remaining / 2L));
                rt = (int) Math.min(READ_TIMEOUT_MS, Math.max(800L, remaining - ct));
            }
            int res = pollSingleUrl(h, targetUrl, notifyInFg, showHostPrefix, ct, rt);
            if (res >= 0) {
                hostLastGoodUrl.put(key, targetUrl);
                return res;
            }
            if (res == RESULT_AUTH_ERROR || res == RESULT_RATE_LIMITED) {
                return res;
            }
        }
        return RESULT_OFFLINE;
    }

    private int pollSingleUrl(
            HostEntry h,
            String targetUrl,
            boolean notifyInFg,
            boolean showHostPrefix,
            int connectTimeoutMs,
            int readTimeoutMs
    ) {
        HttpURLConnection conn = null;
        try {
            String base = normalizeUrl(targetUrl);
            long since = Math.max(0L, watcherStartMs - 15000L);
            URL url = new URL(base + "/api/runs/status?since=" + since);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setUseCaches(false);
            conn.setRequestProperty("X-AG-Token", h.token);

            int code = conn.getResponseCode();
            if (code == 401 || code == 403) return RESULT_AUTH_ERROR;
            if (code == 429) return RESULT_RATE_LIMITED;
            if (code != 200) return RESULT_OFFLINE;

            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }

            JSONObject json = new JSONObject(sb.toString());
            JSONObject activeRuns = json.optJSONObject("activeRuns");
            int activeCount = activeRuns != null ? activeRuns.length() : 0;

            JSONArray completed = json.optJSONArray("recentCompleted");
            if (completed != null) {
                for (int i = 0; i < completed.length(); i++) {
                    JSONObject item = completed.optJSONObject(i);
                    if (item == null) continue;
                    boolean cancelled = item.optBoolean("cancelled", false);
                    if (cancelled) continue;
                    String runId = item.optString("runId", "");
                    String convId = item.optString("convId", "");
                    String title = item.optString("title", "对话完成");
                    String preview = item.optString("preview", "电脑端已执行完毕，点击查看结果");
                    if (runId.isEmpty()) continue;

                    String dedupKey = h.id.isEmpty() ? runId : (h.id + ":" + runId);
                    if (NotificationHelper.isRunNotified(this, dedupKey) || NotificationHelper.isRunNotified(this, runId)) {
                        continue;
                    }

                    boolean sameActiveFg = NotificationHelper.isInForeground
                            && !notifyInFg
                            && (h.id.isEmpty() || h.id.equals(NotificationHelper.activeHostId))
                            && convId.equals(NotificationHelper.activeConvId);
                    if (!sameActiveFg) {
                        String notifTitle = (showHostPrefix && h.label != null && !h.label.isEmpty())
                                ? "[" + h.label + "] " + title
                                : "Antigravity · " + title;
                        NotificationHelper.showTaskDoneNotification(
                                this,
                                dedupKey,
                                h.id,
                                convId,
                                notifTitle,
                                preview,
                                false
                        );
                    }
                }
            }
            return activeCount;
        } catch (Exception ignored) {
            return RESULT_OFFLINE;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (watcherThread != null) {
            watcherThread.interrupt();
            watcherThread = null;
        }
        if (pollPool != null) {
            pollPool.shutdownNow();
            pollPool = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
