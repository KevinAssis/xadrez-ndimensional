package br.xadrez.companion;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;

public final class MonitorSchedule extends BroadcastReceiver {
    private static final String BOUNDARY = "monitor.boundary";
    private static final LocalTime DEFAULT_START = LocalTime.MIDNIGHT;
    private static final LocalTime DEFAULT_END = LocalTime.of(6, 0);
    static volatile boolean accountAvailable;

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("monitor", Context.MODE_PRIVATE);
    }

    static boolean enabled(Context context) {
        return preferences(context).getBoolean("enabled", true);
    }

    static void setEnabled(Context context, boolean enabled) {
        preferences(context).edit().putBoolean("enabled", enabled).apply();
        reconcile(context, false);
        DailyJob.schedule(context, false);
    }

    static boolean canSchedule(Context context) {
        return Build.VERSION.SDK_INT < 31 || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static boolean nightEnabled(Context context) {
        return preferences(context).getBoolean("night", false);
    }

    static String nightStart(Context context) {
        return preferences(context).getString("nightStart", DEFAULT_START.toString());
    }

    static String nightEnd(Context context) {
        return preferences(context).getString("nightEnd", DEFAULT_END.toString());
    }

    static boolean saveNight(Context context, boolean enabled, String start, String end) {
        if (start == null || end == null || !start.matches("[0-9]{2}:[0-9]{2}") || !end.matches("[0-9]{2}:[0-9]{2}")) return false;
        try {
            LocalTime from = LocalTime.parse(start);
            LocalTime until = LocalTime.parse(end);
            if (enabled && from.equals(until)) return false;
        } catch (java.time.DateTimeException invalid) {
            return false;
        }
        preferences(context).edit().putBoolean("night", enabled)
            .putString("nightStart", start).putString("nightEnd", end).apply();
        return true;
    }

    static boolean hasAccount(Context context) {
        try {
            String server = MainActivity.approvedServer(context);
            org.json.JSONObject config = new org.json.JSONObject(Vault.read(context));
            org.json.JSONObject player = config.optJSONObject("player");
            return server.equals(config.optString("server")) && player != null && !player.optString("token").isEmpty();
        } catch (Exception unavailable) {
            return false;
        }
    }

    private static LocalTime pauseStart(Context context) { return LocalTime.parse(nightStart(context)); }
    private static LocalTime pauseEnd(Context context) { return LocalTime.parse(nightEnd(context)); }

    static ZonedDateTime pauseEndsAt(Context context, ZonedDateTime now) {
        if (!nightEnabled(context) || !canSchedule(context)) return null;
        return pauseEndsAt(pauseStart(context), pauseEnd(context), now);
    }

    static ZonedDateTime pauseEndsAt(LocalTime start, LocalTime end, ZonedDateTime now) {
        LocalDate day = now.toLocalDate();
        if (now.isBefore(day.atTime(start).atZone(now.getZone()))) day = day.minusDays(1);
        LocalDate endDay = end.isBefore(start) ? day.plusDays(1) : day;
        ZonedDateTime until = endDay.atTime(end).atZone(now.getZone());
        return now.isBefore(until) ? until : null;
    }

    private static void scheduleBoundary(Context context, boolean active, ZonedDateTime now, ZonedDateTime pausedUntil) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0,
            new Intent(context, MonitorSchedule.class).setAction(BOUNDARY), PendingIntent.FLAG_IMMUTABLE);
        if (!active || !nightEnabled(context) || !canSchedule(context)) {
            alarms.cancel(alarm);
            return;
        }
        LocalTime start = pauseStart(context);
        ZonedDateTime next = pausedUntil;
        if (next == null) {
            next = now.toLocalDate().atTime(start).atZone(now.getZone());
            if (!next.isAfter(now)) next = now.toLocalDate().plusDays(1).atTime(start).atZone(now.getZone());
        }
        try {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.toInstant().toEpochMilli(), alarm);
        } catch (SecurityException denied) {
            // A permissão pode ser revogada entre a leitura e o agendamento.
            alarms.cancel(alarm);
        }
    }

    static void reconcile(Context context, boolean reload) {
        accountAvailable = hasAccount(context);
        boolean active = enabled(context) && accountAvailable;
        ZonedDateTime now = ZonedDateTime.now();
        ZonedDateTime pausedUntil = active ? pauseEndsAt(context, now) : null;
        scheduleBoundary(context, active, now, pausedUntil);
        Intent service = new Intent(context, MonitorService.class);
        if (!active || pausedUntil != null) {
            context.stopService(service);
        } else if (MonitorService.instance == null) {
            try {
                context.startForegroundService(service);
            } catch (IllegalStateException | SecurityException unavailable) {
                android.util.Log.w("MonitorSchedule", "O Android adiou o início do monitoramento.", unavailable);
            }
        } else if (reload) {
            MonitorService.reload();
        }
    }

    @Override public void onReceive(Context context, Intent intent) {
        reconcile(context, false);
        DailyJob.schedule(context, false);
    }
}
