package br.xadrez.companion;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;

public final class MainActivity extends Activity {
    private LocalPage page;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        page = new LocalPage(this, new Controls(), false);
        if (Build.VERSION.SDK_INT >= 35) {
            page.view.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        setContentView(page.view);
        page.show("ui.html");
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) DailyJob.schedule(this, false);
    }

    @Override protected void onDestroy() {
        if (page != null) {
            ((ViewGroup) page.view.getParent()).removeView(page.view);
            page.view.destroy();
        }
        super.onDestroy();
    }

    private final class Controls {
        @JavascriptInterface public String settings() {
            try { return Vault.read(MainActivity.this); }
            catch (Exception error) { return "{\"vaultError\":true}"; }
        }
        @JavascriptInterface public String save(String json) {
            try {
                Vault.save(MainActivity.this, json);
                runOnUiThread(() -> {
                    MonitorService.reload();
                    DailyJob.schedule(MainActivity.this, false);
                });
                return "";
            } catch (Exception error) { return "Falha ao salvar no armazenamento protegido."; }
        }
        @JavascriptInterface public String origin(String url) {
            try { return LocalPage.origin(url); }
            catch (Exception error) { return ""; }
        }
        @JavascriptInterface public boolean openSite(String base) {
            try {
                Intent browser = GameLink.browser(base, null);
                runOnUiThread(() -> {
                    try { startActivity(browser); }
                    catch (android.content.ActivityNotFoundException error) {
                        android.widget.Toast.makeText(MainActivity.this, "Nenhum navegador disponível.", android.widget.Toast.LENGTH_SHORT).show();
                    }
                });
                return true;
            } catch (Exception error) { return false; }
        }
        @JavascriptInterface public String state() { return MonitorService.status; }
        @JavascriptInterface public boolean running() { return MonitorService.instance != null; }
        @JavascriptInterface public boolean allowed() {
            return Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }
        @JavascriptInterface public void notifications() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && !allowed()) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
                } else {
                    startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                }
            });
        }
        @JavascriptInterface public void battery() {
            runOnUiThread(() -> startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        }
        @JavascriptInterface public void start(int minutes) {
            runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this)
                .setTitle("Executar em segundo plano?")
                .setMessage("O app acompanha os turnos e os relógios, mesmo com a tela apagada. Você pode parar pela notificação.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Iniciar", (dialog, which) -> {
                    if (Build.VERSION.SDK_INT >= 33 && !allowed()) {
                        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
                    }
                    startForegroundService(new Intent(MainActivity.this, MonitorService.class)
                        .putExtra("minutes", Math.max(1, Math.min(minutes, 1440))));
                }).show());
        }
        @JavascriptInterface public void stop() {
            runOnUiThread(() -> stopService(new Intent(MainActivity.this, MonitorService.class)));
        }
    }
}
