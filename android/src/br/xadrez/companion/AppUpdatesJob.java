package br.xadrez.companion;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import java.util.concurrent.Future;

public final class AppUpdatesJob extends JobService {
    private static final int ID = 151;
    private static final String CHANNEL = "atualizacao-interface";
    private Future<?> task;
    private JobParameters running;

    static void schedule(Context context) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler.getPendingJob(ID) != null) return;
        scheduler.schedule(new JobInfo.Builder(ID, new ComponentName(context, AppUpdatesJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .setPeriodic(12 * 60 * 60_000L)
            .build());
    }

    @Override public boolean onStartJob(JobParameters params) {
        running = params;
        task = GameWebUpdate.NETWORK.submit(() -> {
            try {
                String server = MainActivity.approvedServer(this);
                GameWebUpdate.checkInBackground(this, server);
                ApkUpdate.check(this, server);
            } catch (Exception ignored) {
                // A configuração pode ainda não ter um servidor aprovado.
            } finally {
                new Handler(getMainLooper()).post(() -> {
                    if (running == params) {
                        running = null;
                        task = null;
                        jobFinished(params, false);
                    }
                });
            }
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (running == params) {
            running = null;
            task.cancel(true);
            task = null;
        }
        return true;
    }

    static void notifyWeb(Context context, String server, boolean available) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        try {
            if (!server.equals(MainActivity.approvedServer(context))) return;
        } catch (Exception ignored) {
            return;
        }
        if (!available) {
            manager.cancel(CHANNEL, ID);
            return;
        }
        manager.createNotificationChannel(new NotificationChannel(
            CHANNEL, "Atualizações da interface", NotificationManager.IMPORTANCE_DEFAULT));
        if (!manager.areNotificationsEnabled()) return;
        PendingIntent open = PendingIntent.getActivity(context, ID,
            new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        manager.notify(CHANNEL, ID, new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Nova interface disponível")
            .setContentText("Abra o jogo para atualizar a interface.")
            .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true).build());
    }
}
