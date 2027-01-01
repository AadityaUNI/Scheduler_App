package com.local.studytracker;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * The always-there "Today" notification. It shows today's planned windows,
 * what's on now or next, and how much is logged.
 *
 * Since Android 14 the user can swipe away even an ongoing notification. When
 * that happens the delete intent brings it straight back (TodayReceiver). It is
 * also re-posted after a reboot and at every window start/end and at midnight,
 * so "Now" and the day stay current without opening the app.
 */
public final class TodayNotifier {

    static final String CHANNEL_ID = "today";
    static final int NOTIFICATION_ID = 1;
    static final String ACTION_REFRESH = "com.local.studytracker.REFRESH";
    static final String ACTION_DISMISSED = "com.local.studytracker.DISMISSED";

    private static final String PREFS = "today_notification";
    private static final String KEY_DAYS = "days";

    private TodayNotifier() {}

    static void saveDays(Context ctx, String daysJson) {
        prefs(ctx).edit().putString(KEY_DAYS, daysJson).apply();
    }

    /** Post (or update) the notification and schedule the next refresh. */
    static void refresh(Context ctx) {
        ensureChannel(ctx);
        JSONObject day = today(ctx);
        if (canPost(ctx)) {
            NotificationManagerCompat.from(ctx).notify(NOTIFICATION_ID, build(ctx, day));
        }
        scheduleNext(ctx, day);
    }

    // ---------- Content ----------

    private static Notification build(Context ctx, JSONObject day) {
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_today)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openApp(ctx))
            .setDeleteIntent(broadcast(ctx, ACTION_DISMISSED, 1));

        if (day == null) {
            b.setContentTitle("Study Tracker")
                .setContentText("Open the app to load your plan");
            return noClear(b.build());
        }

        JSONArray items = day.optJSONArray("items");
        int n = items == null ? 0 : items.length();
        if (n == 0) {
            b.setContentTitle("Nothing planned today")
                .setContentText("Tap to open Study Tracker");
            return noClear(b.build());
        }

        int now = minutesNow();
        JSONObject current = null;
        JSONObject next = null;
        NotificationCompat.InboxStyle inbox = new NotificationCompat.InboxStyle();
        for (int i = 0; i < n; i++) {
            JSONObject it = items.optJSONObject(i);
            if (it == null) continue;
            boolean done = it.optBoolean("done");
            int start = it.optInt("startMin");
            int end = it.optInt("endMin");
            boolean isNow = now >= start && now < end;
            if (isNow && current == null) current = it;
            if (!done && start > now && next == null) next = it;
            String mark = done ? "✓" : isNow ? "▶" : "○";
            inbox.addLine(mark + "  " + it.optString("name") + "  ·  " + it.optString("range") + "  ·  " + it.optString("hours"));
        }

        String title;
        if (current != null) {
            title = (current.optBoolean("done") ? "Logged · " : "Now · ") + current.optString("name");
        } else if (next != null) {
            title = "Next · " + next.optString("name") + " at " + next.optString("startLabel");
        } else {
            title = allDone(items) ? "All done for today" : "Today's plan is over";
        }
        String progress = day.optString("logged") + " of " + day.optString("planned") + " logged · " + day.optInt("pct") + "%";

        inbox.setBigContentTitle(title).setSummaryText(progress);
        b.setContentTitle(title)
            .setContentText(progress)
            .setStyle(inbox)
            .setProgress(100, day.optInt("pct"), false);
        return noClear(b.build());
    }

    // Survives "Clear all" on older Android versions too.
    private static Notification noClear(Notification n) {
        n.flags |= Notification.FLAG_NO_CLEAR | Notification.FLAG_ONGOING_EVENT;
        return n;
    }

    private static boolean allDone(JSONArray items) {
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it != null && !it.optBoolean("done")) return false;
        }
        return true;
    }

    // ---------- Scheduling ----------

    /** Wake up at the next window start/end today, or just after midnight. */
    private static void scheduleNext(Context ctx, JSONObject day) {
        int now = minutesNow();
        int nextMin = 24 * 60; // midnight
        JSONArray items = day == null ? null : day.optJSONArray("items");
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject it = items.optJSONObject(i);
                if (it == null) continue;
                int s = it.optInt("startMin");
                int e = it.optInt("endMin");
                if (s > now && s < nextMin) nextMin = s;
                if (e > now && e < nextMin) nextMin = e;
            }
        }
        Calendar c = Calendar.getInstance();
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 5);
        c.set(Calendar.MILLISECOND, 0);
        c.add(Calendar.MINUTE, nextMin);
        long at = c.getTimeInMillis();

        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = broadcast(ctx, ACTION_REFRESH, 2);
        boolean exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
        if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    }

    // ---------- Helpers ----------

    private static JSONObject today(Context ctx) {
        String json = prefs(ctx).getString(KEY_DAYS, null);
        if (json == null) return null;
        try {
            String key = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            return new JSONObject(json).optJSONObject(key);
        } catch (Exception e) {
            return null;
        }
    }

    private static int minutesNow() {
        Calendar c = Calendar.getInstance();
        return c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE);
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static boolean canPost(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    private static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Today's plan", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Keeps today's schedule in the notification bar");
        ch.setShowBadge(false);
        ch.enableVibration(false);
        ch.setSound(null, null);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    private static PendingIntent openApp(Context ctx) {
        Intent i = new Intent(ctx, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent broadcast(Context ctx, String action, int requestCode) {
        Intent i = new Intent(ctx, TodayReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(ctx, requestCode, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
