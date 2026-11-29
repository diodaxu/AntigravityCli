package com.antigravity.mobile;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Shared notification helper & deduplication store across MainActivity (WebView) and KeepAliveService (background).
 */
public final class NotificationHelper {
    public static final String PREFS_NAME = "ag_mobile_prefs";
    public static final String TASK_CHANNEL_ID = "ag_task_done_v2";
    public static final String KEY_APP_IN_FOREGROUND = "is_app_in_foreground";
    private static final String KEY_NOTIFIED_IDS = "ag_notified_run_ids";

    public static volatile boolean isInForeground = false;
    public static volatile String activeHostId = "";
    public static volatile String activeConvId = "";

    private static final Object LOCK = new Object();
    private static final AtomicInteger NEXT_REQ_CODE = new AtomicInteger(10000);
    private static LinkedHashSet<String> notifiedCache = null;

    private NotificationHelper() {}

    /**
     * Tracks whether MainActivity is currently visible in the foreground,
     * mirroring the state to both a volatile flag and SharedPreferences.
     */
    public static void setAppInForeground(Context ctx, boolean inForeground) {
        isInForeground = inForeground;
        if (ctx == null) return;
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            sp.edit().putBoolean(KEY_APP_IN_FOREGROUND, inForeground).apply();
        } catch (Exception ignored) {}
    }

    /**
     * Returns true when MainActivity is active in the foreground of this process.
     */
    public static boolean isAppInForeground(Context ctx) {
        return isInForeground;
    }

    public static void ensureTaskChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel ch = new NotificationChannel(
                    TASK_CHANNEL_ID,
                    "对话完成提醒",
                    NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("当电脑端 Antigravity 对话执行完成或出错时推送通知");
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 220, 110, 220});
            ch.enableLights(true);
            ch.setShowBadge(true);
            Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            if (soundUri != null) {
                AudioAttributes aa = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                ch.setSound(soundUri, aa);
            }
            nm.createNotificationChannel(ch);
        }
    }

    public static boolean hasNotificationPermission(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !nm.areNotificationsEnabled()) {
            return false;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            return ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private static void ensureCacheLoaded(Context ctx) {
        if (notifiedCache != null) return;
        notifiedCache = new LinkedHashSet<>();
        try {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String raw = sp.getString(KEY_NOTIFIED_IDS, "");
            if (raw != null && !raw.isEmpty()) {
                for (String part : raw.split(",")) {
                    if (!part.isEmpty()) notifiedCache.add(part);
                }
            }
        } catch (Exception ignored) {}
    }

    private static void persistCache(Context ctx) {
        try {
            if (notifiedCache == null) return;
            while (notifiedCache.size() > 45) {
                String first = notifiedCache.iterator().next();
                notifiedCache.remove(first);
            }
            List<String> list = new ArrayList<>(notifiedCache);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < list.size(); i++) {
                if (i > 0) sb.append(',');
                sb.append(list.get(i));
            }
            SharedPreferences sp = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            sp.edit().putString(KEY_NOTIFIED_IDS, sb.toString()).apply();
        } catch (Exception ignored) {}
    }

    public static boolean isRunNotified(Context ctx, String runId) {
        if (runId == null || runId.isEmpty()) return false;
        synchronized (LOCK) {
            ensureCacheLoaded(ctx);
            return notifiedCache.contains(runId);
        }
    }

    public static void markRunNotified(Context ctx, String runId) {
        if (runId == null || runId.isEmpty()) return;
        synchronized (LOCK) {
            ensureCacheLoaded(ctx);
            if (notifiedCache.add(runId)) {
                persistCache(ctx);
            }
        }
    }

    public static boolean showTaskDoneNotification(
            Context ctx,
            String runId,
            String convId,
            String title,
            String body,
            boolean force
    ) {
        return showTaskDoneNotification(ctx, runId, "", convId, title, body, force);
    }

    public static boolean showTaskDoneNotification(
            Context ctx,
            String runId,
            String hostId,
            String convId,
            String title,
            String body,
            boolean force
    ) {
        try {
            ensureTaskChannel(ctx);
            if (!hasNotificationPermission(ctx)) {
                return false;
            }
            String safeHostId = hostId != null ? hostId.trim() : "";
            String safeConvId = convId != null ? convId.trim() : "";
            String safeRunId = runId != null ? runId.trim() : "";
            String dedupKey = (!safeHostId.isEmpty() && !safeRunId.isEmpty() && !safeRunId.startsWith(safeHostId + ":"))
                    ? (safeHostId + ":" + safeRunId)
                    : safeRunId;

            if (!force && !safeRunId.isEmpty()) {
                synchronized (LOCK) {
                    ensureCacheLoaded(ctx);
                    if (notifiedCache.contains(safeRunId) || (!dedupKey.isEmpty() && notifiedCache.contains(dedupKey))) {
                        return false;
                    }
                    notifiedCache.add(dedupKey);
                    if (!safeRunId.equals(dedupKey)) {
                        notifiedCache.add(safeRunId);
                    }
                    persistCache(ctx);
                }
            }

            Intent intent = new Intent(ctx, MainActivity.class);
            intent.setAction("com.antigravity.mobile.OPEN_CONV");
            intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
            if (!safeHostId.isEmpty()) {
                intent.putExtra("open_host_id", safeHostId);
            }
            if (!safeConvId.isEmpty()) {
                intent.putExtra("open_conv_id", safeConvId);
            }
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                piFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            int reqCode = NEXT_REQ_CODE.getAndIncrement() & 0x7fffffff;
            PendingIntent pi = PendingIntent.getActivity(ctx, reqCode, intent, piFlags);

            String safeTitle = (title != null && !title.isEmpty()) ? title : "Antigravity · 对话完成";
            String safeBody = (body != null && !body.isEmpty()) ? body : "电脑端已执行完毕，点击查看结果";

            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(ctx, TASK_CHANNEL_ID)
                    : new Notification.Builder(ctx);

            b.setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new Notification.BigTextStyle().bigText(safeBody))
                    .setSmallIcon(R.drawable.ic_stat_notify)
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .setCategory(Notification.CATEGORY_MESSAGE)
                    .setShowWhen(true)
                    .setWhen(System.currentTimeMillis());

            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                b.setPriority(Notification.PRIORITY_HIGH);
                b.setDefaults(Notification.DEFAULT_ALL);
            }

            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                int notifId = !dedupKey.isEmpty()
                        ? (2000 + ((dedupKey.hashCode() & 0x7fffffff) % 50000))
                        : (2000 + (reqCode % 50000));
                nm.notify(notifId, b.build());
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }
}
