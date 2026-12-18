package br.xadrez.companion;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.concurrent.atomic.AtomicBoolean;

final class ApkUpdate {
    static final int INSTALL_PERMISSION = 3;
    private static final long CACHE_MS = 12 * 60 * 60_000L;
    private static final int MAX_BYTES = 100 * 1024 * 1024;
    private static final String RELEASES = "https://github.com/KevinAssis/xadrez-ndimensional/releases/download/";
    private static final AtomicBoolean INSTALLING = new AtomicBoolean();

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("apk-update", Context.MODE_PRIVATE);
    }

    static String available(Context context, String server) {
        String version = preferences(context).getString(server, "");
        return isNewer(context, version) ? version : "";
    }

    static void check(Context context, String server) {
        SharedPreferences prefs = preferences(context);
        long age = System.currentTimeMillis() - prefs.getLong("checked:" + server, 0);
        if (age >= 0 && age < CACHE_MS) return;
        try {
            refresh(context, server, false);
        } catch (Exception ignored) {
            // A verificação volta a ser tentada quando houver conexão.
        }
    }

    private static JSONObject refresh(Context context, String server, boolean force) throws Exception {
        HttpURLConnection connection = connect(new URL(server + "/api/android/apk" + (force ? "?atualizar=1" : "")));
        try (InputStream input = connection.getInputStream()) {
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            byte[] buffer = new byte[1024];
            for (int n; (n = input.read(buffer)) != -1;) {
                if (body.size() + n > 4096) throw new IOException("Resposta de versão inválida");
                body.write(buffer, 0, n);
            }
            String json = new String(body.toByteArray(), StandardCharsets.UTF_8).trim();
            JSONObject apk = json.equals("null") ? null : new JSONObject(json);
            String version = apk == null ? "" : apk.getString("version");
            if (apk != null && !validUrl(apk.getString("url"), version)) throw new IOException("Endereço do APK inválido");
            preferences(context).edit().putString(server, version)
                .putLong("checked:" + server, System.currentTimeMillis()).apply();
            return apk;
        } finally {
            connection.disconnect();
        }
    }

    private static boolean validUrl(String url, String version) {
        return version.matches("[0-9]{1,6}(\\.[0-9]{1,6}){2}")
            && url.startsWith(RELEASES)
            && url.substring(RELEASES.length()).matches("[a-zA-Z0-9._%+-]{1,100}/xadrez-android-v"
                + java.util.regex.Pattern.quote(version) + "\\.apk");
    }

    private static boolean isNewer(Context context, String candidate) {
        if (!candidate.matches("[0-9]{1,6}(\\.[0-9]{1,6}){2}")) return false;
        try {
            String[] current = installed(context).versionName.split("\\.");
            String[] latest = candidate.split("\\.");
            for (int i = 0; i < latest.length; i++) {
                int left = Integer.parseInt(latest[i]);
                int right = i < current.length ? Integer.parseInt(current[i]) : 0;
                if (left != right) return left > right;
            }
        } catch (PackageManager.NameNotFoundException | NumberFormatException ignored) { }
        return false;
    }

    static void install(Activity activity, String server, Runnable checked) {
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            try {
                activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())), INSTALL_PERMISSION);
            } catch (android.content.ActivityNotFoundException error) {
                message(activity, "Abra as configurações do Android e permita instalar apps desta fonte.");
            }
            return;
        }
        if (!INSTALLING.compareAndSet(false, true)) return;
        Context context = activity.getApplicationContext();
        message(activity, "Buscando o APK mais recente…");
        GameWebUpdate.NETWORK.execute(() -> {
            File pending = null;
            try {
                JSONObject apk = refresh(context, server, true);
                activity.runOnUiThread(checked);
                if (apk == null || !isNewer(context, apk.getString("version"))) {
                    activity.runOnUiThread(() -> message(activity, "O aplicativo já está atualizado."));
                    return;
                }
                File target = file(context);
                Files.createDirectories(target.getParentFile().toPath());
                pending = File.createTempFile("apk-", ".apk", target.getParentFile());
                download(new URL(apk.getString("url")), pending);
                verify(context, pending, apk.getString("version"));
                Files.move(pending.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                activity.runOnUiThread(() -> {
                    if (activity.isFinishing() || activity.isDestroyed()) return;
                    Uri uri = Uri.parse("content://" + context.getPackageName() + ".apk/atualizacao.apk");
                    try {
                        activity.startActivity(new Intent(Intent.ACTION_VIEW)
                            .setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } catch (android.content.ActivityNotFoundException error) {
                        message(activity, "O instalador de aplicativos do Android está indisponível.");
                    }
                });
            } catch (Exception error) {
                android.util.Log.w("ApkUpdate", "Falha ao baixar o APK", error);
                activity.runOnUiThread(() -> message(activity, "Não foi possível baixar a atualização do aplicativo."));
            } finally {
                if (pending != null) pending.delete();
                INSTALLING.set(false);
            }
        });
    }

    static File file(Context context) {
        return new File(context.getCacheDir(), "apk-update/atualizacao.apk");
    }

    private static void download(URL url, File file) throws IOException {
        for (int redirects = 0; redirects < 5; redirects++) {
            HttpURLConnection connection = connect(url);
            try {
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String next = connection.getHeaderField("Location");
                    if (next == null) throw new IOException("Redirecionamento do APK inválido");
                    url = new URL(url, next);
                    if (!url.getProtocol().equals("https") ||
                        !(url.getHost().equals("github.com") || url.getHost().equals("release-assets.githubusercontent.com")
                            || url.getHost().equals("objects.githubusercontent.com"))) {
                        throw new IOException("Redirecionamento do APK inválido");
                    }
                    continue;
                }
                if (status != 200 || connection.getContentLengthLong() > MAX_BYTES) {
                    throw new IOException("Download do APK indisponível");
                }
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(file)) {
                    byte[] buffer = new byte[8192];
                    long total = 0;
                    for (int n; (n = input.read(buffer)) != -1;) {
                        total += n;
                        if (total > MAX_BYTES) throw new IOException("APK excede o limite");
                        output.write(buffer, 0, n);
                    }
                }
                return;
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("Excesso de redirecionamentos no download do APK");
    }

    private static HttpURLConnection connect(URL url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setConnectTimeout(9_000);
        connection.setReadTimeout(15_000);
        return connection;
    }

    @SuppressWarnings("deprecation")
    private static void verify(Context context, File file, String version) throws Exception {
        PackageManager manager = context.getPackageManager();
        PackageInfo current = installed(context);
        PackageInfo next = manager.getPackageArchiveInfo(file.getPath(), 0);
        if (next == null || !current.packageName.equals(next.packageName) || !version.equals(next.versionName)
            || (Build.VERSION.SDK_INT >= 28 ? next.getLongVersionCode() <= current.getLongVersionCode()
                : next.versionCode <= current.versionCode)) {
            throw new IOException("Pacote Android incompatível");
        }
        // O instalador do Android valida a assinatura e sua compatibilidade com a instalação existente.
    }

    private static PackageInfo installed(Context context) throws PackageManager.NameNotFoundException {
        return context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
    }

    private static void message(Activity activity, String text) {
        Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }
}
