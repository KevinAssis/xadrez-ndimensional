package br.xadrez.companion;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    static final String OPEN_MONITOR = "br.xadrez.companion.OPEN_MONITOR";
    private FrameLayout content;
    private LinearLayout layout;
    private LocalPage options;
    private GamePage game;
    private WebView visible;
    private boolean resumed;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        content = new FrameLayout(this);
        layout.addView(content, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        if (Build.VERSION.SDK_INT >= 35) {
            layout.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        setContentView(layout);
        AppUpdatesJob.schedule(this);
        openIntent(getIntent(), saved == null ? null : saved.getString("game"));
        if (saved != null && saved.getBoolean("options")) showOptions();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openIntent(intent, null);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("options", options != null && visible == options.view);
        if (game != null && game.view.getUrl() != null) {
            state.putString("game", Uri.parse(game.view.getUrl()).getQueryParameter("jogo"));
        }
    }

    private JSONObject settings() throws Exception {
        return new JSONObject(Vault.read(this));
    }

    private String server() throws Exception {
        return approvedServer(this);
    }

    static String approvedServer(android.content.Context context) throws Exception {
        JSONObject config = new JSONObject(Vault.read(context));
        String server = LocalPage.origin(config.optString("server"));
        String host = Uri.parse(server).getHost();
        if (server.startsWith("http:") && !("localhost".equals(host) || "127.0.0.1".equals(host)
            || "10.0.2.2".equals(host) || server.equals(config.optString("approvedHttp")))) {
            throw new IllegalStateException("Confirme o servidor HTTP.");
        }
        return server;
    }

    private void openIntent(Intent intent, String id) {
        if (OPEN_MONITOR.equals(intent.getAction())) {
            showOptions();
            setIntent(new Intent(this, MainActivity.class));
            return;
        }
        try {
            String server = server();
            Uri data = intent.getData();
            if (id == null && data != null && server.equals(data.getScheme() + "://" + data.getEncodedAuthority())) {
                id = data.getQueryParameter("jogo");
            }
            showGame(server, id != null && id.matches("[a-zA-Z0-9_-]+") ? id : null, data != null);
            if (data != null) setIntent(new Intent(this, MainActivity.class));
        } catch (Exception error) {
            showOptions();
        }
    }

    private void showGame(String server, String id, boolean reload) {
        if (game != null && !game.server.equals(server)) {
            destroyGame();
        }
        if (game == null) {
            game = new GamePage(this, server, new GameControls(server));
            layout.addView(game.updates.bar, 0);
            reveal(game.view);
            game.show(id);
        } else {
            reveal(game.view);
            if (reload) game.show(id);
        }
    }

    private void showOptions() {
        if (options == null) options = new LocalPage(this, new Controls(), false);
        reveal(options.view);
        options.show("ui.html");
    }

    private void reveal(WebView view) {
        if (visible == view) return;
        if (game != null) game.updates.visible(view == game.view);
        if (visible != null) {
            pauseVisible();
            visible.setVisibility(View.GONE);
        }
        if (view.getParent() == null) {
            content.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        view.setVisibility(View.VISIBLE);
        visible = view;
        resumeVisible();
    }

    private void destroyGame() {
        if (game == null) return;
        game.updates.close();
        layout.removeView(game.updates.bar);
        destroy(game.view);
        game = null;
    }

    private void destroy(WebView view) {
        if (visible == view) visible = null;
        content.removeView(view);
        view.destroy();
    }

    private void pauseVisible() {
        if (game != null && visible == game.view) game.foreground(false);
        if (visible != null) visible.onPause();
    }

    private void resumeVisible() {
        if (visible != null) visible.onResume();
        if (game != null && visible == game.view) game.foreground(true);
    }

    @Override protected void onPause() {
        pauseVisible();
        if (game != null) game.updates.visible(false);
        resumed = false;
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        // Deixe a WebView visível entrar na fila antes de iniciar a do monitor.
        content.post(() -> {
            if (!resumed) return;
            MonitorSchedule.reconcile(this, false);
            requestMonitorNotifications();
        });
        if (game != null) game.updates.visible(visible == game.view);
        resumeVisible();
    }

    @Override public void onBackPressed() {
        if (options != null && visible == options.view) {
            if (!returnToGame()) moveTaskToBack(true);
        } else if (game != null && visible == game.view) {
            WebView board = game.view;
            board.evaluateJavascript("window.dispatchEvent(new Event('xadrez-android-back',{cancelable:true}))",
                result -> { if (visible == board && !"false".equals(result)) moveTaskToBack(true); });
        } else {
            super.onBackPressed();
        }
    }

    private boolean returnToGame() {
        try {
            showGame(server(), null, false);
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    private void settingsChanged() {
        runOnUiThread(() -> {
            MonitorSchedule.reconcile(this, true);
            requestMonitorNotifications();
            DailyJob.schedule(this, false);
        });
    }

    private void requestMonitorNotifications() {
        if (!resumed || !MonitorSchedule.accountAvailable) return;
        android.content.SharedPreferences prefs = getSharedPreferences("monitor", MODE_PRIVATE);
        if (Build.VERSION.SDK_INT >= 33 && MonitorSchedule.enabled(this)
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            && !prefs.getBoolean("askedNotifications", false)) {
            prefs.edit().putBoolean("askedNotifications", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
        }
    }

    private final class GameControls {
        private final String server;
        GameControls(String server) { this.server = server; }

        @JavascriptInterface public String server() { return server; }
        @JavascriptInterface public boolean stockfishSupported() { return true; }
        @JavascriptInterface public String availableApk() { return ApkUpdate.available(MainActivity.this, server); }

        @JavascriptInterface public void installApk() {
            runOnUiThread(() -> {
                if (game != null && visible == game.view && server.equals(game.server)) installLatestApk();
            });
        }

        @JavascriptInterface public void openOptions() { runOnUiThread(MainActivity.this::showOptions); }

        @JavascriptInterface public String token() {
            synchronized (MainActivity.this) {
                try {
                    JSONObject config = settings();
                    JSONObject user = config.optJSONObject("player");
                    return user != null && server.equals(config.optString("server")) ? user.optString("token") : "";
                } catch (Exception error) {
                    return "";
                }
            }
        }

        @JavascriptInterface public boolean savePlayer(String id, String name, String token) {
            synchronized (MainActivity.this) {
                try {
                    JSONObject config = settings();
                    if (!server.equals(config.optString("server"))) return false;
                    JSONObject previous = config.optJSONObject("player");
                    JSONObject player = token.isEmpty() ? null :
                        new JSONObject().put("id", id).put("name", name).put("token", token);
                    config.put("player", player == null ? JSONObject.NULL : player);
                    Vault.save(MainActivity.this, config.toString());
                    if (previous != null && (player == null || !previous.optString("id").equals(id))) {
                        MonitorService.clearAlerts(MainActivity.this);
                    }
                    settingsChanged();
                    return true;
                } catch (Exception error) {
                    return false;
                }
            }
        }
    }

    private void installLatestApk() {
        GamePage page = game;
        ApkUpdate.install(this, page.server, () -> {
            if (page == game) page.apkChecked();
        });
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == ApkUpdate.INSTALL_PERMISSION && getPackageManager().canRequestPackageInstalls()
            && game != null && visible == game.view) installLatestApk();
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) DailyJob.schedule(this, false);
    }

    @Override protected void onDestroy() {
        if (options != null) destroy(options.view);
        destroyGame();
        super.onDestroy();
    }

    private final class Controls {
        @JavascriptInterface public String settings() {
            try { return Vault.read(MainActivity.this); }
            catch (Exception error) { return "{\"vaultError\":true}"; }
        }
        @JavascriptInterface public String save(String json) {
            synchronized (MainActivity.this) {
                try {
                    JSONObject previous = MainActivity.this.settings();
                    JSONObject next = new JSONObject(json);
                    boolean sameServer = previous.optString("server").equals(next.optString("server"));
                    next.put("player", sameServer ? previous.opt("player") : JSONObject.NULL);
                    Vault.save(MainActivity.this, next.toString());
                    if (!sameServer) {
                        MonitorService.clearAlerts(MainActivity.this);
                        runOnUiThread(() -> {
                            if (game != null && !game.server.equals(next.optString("server"))) destroyGame();
                        });
                    }
                    settingsChanged();
                    return "";
                } catch (Exception error) { return "Falha ao salvar no armazenamento protegido."; }
            }
        }
        @JavascriptInterface public String origin(String url) {
            try { return LocalPage.origin(url); }
            catch (Exception error) { return ""; }
        }
        @JavascriptInterface public boolean openGame() {
            try {
                server();
                runOnUiThread(MainActivity.this::returnToGame);
                return true;
            } catch (Exception error) {
                return false;
            }
        }
        @JavascriptInterface public String state() {
            if (!MonitorSchedule.enabled(MainActivity.this)) return "Monitoramento desativado";
            if (!MonitorSchedule.accountAvailable) return "O monitoramento inicia após o login";
            if (MonitorService.instance != null) return MonitorService.status;
            java.time.ZonedDateTime until = MonitorSchedule.pauseEndsAt(MainActivity.this, java.time.ZonedDateTime.now());
            if (until != null) return "Monitoramento pausado até " + until.format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"));
            return "Monitoramento aguardando início";
        }
        @JavascriptInterface public boolean monitorEnabled() { return MonitorSchedule.enabled(MainActivity.this); }
        @JavascriptInterface public boolean nightEnabled() { return MonitorSchedule.nightEnabled(MainActivity.this); }
        @JavascriptInterface public String nightStart() { return MonitorSchedule.nightStart(MainActivity.this); }
        @JavascriptInterface public String nightEnd() { return MonitorSchedule.nightEnd(MainActivity.this); }
        @JavascriptInterface public boolean canScheduleNight() { return MonitorSchedule.canSchedule(MainActivity.this); }
        @JavascriptInterface public boolean saveNight(boolean enabled, String start, String end) {
            if (!MonitorSchedule.saveNight(MainActivity.this, enabled, start, end)) return false;
            settingsChanged();
            return true;
        }
        @JavascriptInterface public void allowNightSchedule() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 31 && !MonitorSchedule.canSchedule(MainActivity.this)) {
                    startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                        Uri.parse("package:" + getPackageName())));
                }
            });
        }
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
        @JavascriptInterface public void start() {
            runOnUiThread(() -> {
                MonitorSchedule.setEnabled(MainActivity.this, true);
                requestMonitorNotifications();
            });
        }
        @JavascriptInterface public void stop() {
            runOnUiThread(() -> MonitorSchedule.setEnabled(MainActivity.this, false));
        }
    }
}
