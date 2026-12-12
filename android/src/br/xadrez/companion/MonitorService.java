package br.xadrez.companion;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.webkit.JavascriptInterface;

public final class MonitorService extends Service {
    static volatile MonitorService instance;
    static volatile String status = "Monitoramento parado";
    private static final int SERVICE_ID = 1;
    private static final String RUN_CHANNEL = "monitor";
    private static final String ALERT_CHANNEL = "turnos";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private LocalPage page;
    private PowerManager.WakeLock wake;
    private NotificationManager notifications;

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (page != null) page.view.evaluateJavascript("window.monitorTick?.()", null);
            handler.postDelayed(this, 1000);
        }
    };

    static void reload() {
        MonitorService current = instance;
        if (current != null && current.page != null) {
            current.page.view.evaluateJavascript("window.settingsChanged?.()", null);
        }
    }

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(RUN_CHANNEL, "Monitoramento de partidas", NotificationManager.IMPORTANCE_LOW));
        notifications.createNotificationChannel(new NotificationChannel(ALERT_CHANNEL, "Turnos e relógios", NotificationManager.IMPORTANCE_DEFAULT));
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || "stop".equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        long duration = Math.max(1, Math.min(intent.getIntExtra("minutes", 60), 1440)) * 60000L;
        status = "Conectando ao servidor…";
        startForeground(SERVICE_ID, serviceNotification(status));
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::stopSelf, duration);
        handler.post(tick);
        if (wake != null && wake.isHeld()) wake.release();
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Xadrez:monitor");
        wake.acquire(duration);
        if (page == null) {
            page = new LocalPage(this, new Monitor(), true);
            page.show("monitor.html");
        }
        return START_NOT_STICKY;
    }

    private PendingIntent openApp() {
        return PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification serviceNotification(String text) {
        PendingIntent stop = PendingIntent.getService(this, 0, new Intent(this, MonitorService.class).setAction("stop"),
            PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, RUN_CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_recent_history).setContentTitle("Xadrez em segundo plano")
            .setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
            .setContentIntent(openApp()).setOnlyAlertOnce(true).setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "Parar", stop).build()).build();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onDestroy() {
        instance = null;
        status = "Monitoramento parado";
        handler.removeCallbacksAndMessages(null);
        if (wake != null && wake.isHeld()) wake.release();
        if (page != null) page.view.destroy();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    private final class Monitor {
        @JavascriptInterface public String settings() {
            try { return Vault.read(MonitorService.this); }
            catch (Exception error) { return "{}"; }
        }
        @JavascriptInterface public String reminders() {
            return getSharedPreferences("reminders", MODE_PRIVATE).getString("state", "{}");
        }
        @JavascriptInterface public void saveReminders(String json) {
            getSharedPreferences("reminders", MODE_PRIVATE).edit().putString("state", json).apply();
        }
        @JavascriptInterface public void status(String text) {
            handler.post(() -> {
                if (instance != MonitorService.this) return;
                MonitorService.status = text;
                notifications.notify(SERVICE_ID, serviceNotification(text));
            });
        }
        @JavascriptInterface public boolean canNotify() {
            NotificationChannel channel = notifications.getNotificationChannel(ALERT_CHANNEL);
            return notifications.areNotificationsEnabled() && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        }
        @JavascriptInterface public void alert(String key, String title, String text, String server, String game) {
            handler.post(() -> {
                if (instance != MonitorService.this) return;
                PendingIntent open;
                try { open = GameLink.notification(MonitorService.this, server, game); }
                catch (Exception error) { open = openApp(); }
                notifications.notify(key, 2, new Notification.Builder(MonitorService.this, ALERT_CHANNEL)
                    .setAutoCancel(true).setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle(title).setContentText(text).setContentIntent(open).build());
            });
        }
        @JavascriptInterface public void cancelAlert(String key) {
            handler.post(() -> notifications.cancel(key, 2));
        }
    }
}
