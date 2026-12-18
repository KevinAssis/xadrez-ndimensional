package br.xadrez.companion;

import android.content.Context;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

final class GameWebUpdate {
    private static final String VERSION = "android-web.sha256";
    private static final int MAX_PACKAGE = 24 * 1024 * 1024;
    private static final int MAX_UNPACKED = 80 * 1024 * 1024;
    private static final long CHECK_INTERVAL = 60_000;
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Context context;
    private final String server;
    private final File archive;
    private final Button button;
    private final TextView status;
    private final Runnable reload;
    private final Runnable periodic = this::check;
    final LinearLayout bar;
    private boolean visible;
    private boolean closed;
    private boolean installing;
    private boolean checking;

    GameWebUpdate(Context context, String server, Runnable reload) {
        this.context = context.getApplicationContext();
        this.server = server;
        this.reload = reload;
        File directory = new File(context.getFilesDir(), "game-web");
        archive = new File(directory, hex(digest().digest(server.getBytes(StandardCharsets.UTF_8))) + ".jar");

        bar = new LinearLayout(context);
        bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        int margin = Math.round(8 * context.getResources().getDisplayMetrics().density);
        bar.setPadding(margin, 0, margin, 0);
        button = new Button(context);
        button.setText("Atualizar interface");
        button.setOnClickListener(v -> refresh());
        status = new TextView(context);
        status.setPadding(margin, 0, 0, 0);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        bar.addView(button);
        bar.addView(status, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
    }

    void visible(boolean value) {
        visible = value;
        bar.setVisibility(value ? View.VISIBLE : View.GONE);
        ui.removeCallbacks(periodic);
        if (value) check();
    }

    void close() {
        closed = true;
        visible(false);
    }

    private void check() {
        if (closed || !visible || checking || installing) return;
        checking = true;
        NETWORK.execute(() -> {
            String available = null;
            try {
                available = remoteVersion();
            } catch (Exception ignored) {
                // Uma consulta em segundo plano pode falhar quando o aparelho está desconectado.
            }
            boolean update = available != null && !available.equals(currentVersion());
            ui.post(() -> {
                checking = false;
                if (!closed && !installing) {
                    status.setText(update ? "Nova versão disponível" : "");
                    schedule();
                }
            });
        });
    }

    private void schedule() {
        ui.removeCallbacks(periodic);
        if (visible && !closed) ui.postDelayed(periodic, CHECK_INTERVAL);
    }

    private void refresh() {
        if (closed || installing) return;
        installing = true;
        button.setEnabled(false);
        status.setText("Buscando a versão do servidor…");
        NETWORK.execute(() -> {
            String message;
            boolean success = false;
            try {
                String latest = remoteVersion();
                if (!latest.equals(currentVersion())) install(latest);
                success = true;
                message = "Interface atualizada";
            } catch (Exception error) {
                android.util.Log.w("GameWebUpdate", "Falha ao atualizar a interface", error);
                message = "Falha na atualização. A versão atual continua disponível.";
            }
            boolean loaded = success;
            String result = message;
            ui.post(() -> {
                if (closed) return;
                installing = false;
                if (loaded) reload.run();
                status.setText(result);
                button.setEnabled(true);
                schedule();
            });
        });
    }

    InputStream open(String file) throws IOException {
        if (!archive.isFile()) return context.getAssets().open("game/" + file);
        ZipFile zip = new ZipFile(archive);
        ZipEntry entry = zip.getEntry(file);
        if (entry == null || entry.isDirectory()) {
            zip.close();
            throw new IOException("Recurso ausente");
        }
        try {
            return new FilterInputStream(zip.getInputStream(entry)) {
                @Override public void close() throws IOException {
                    try { super.close(); } finally { zip.close(); }
                }
            };
        } catch (IOException error) {
            zip.close();
            throw error;
        }
    }

    private String currentVersion() {
        try (InputStream input = open(VERSION)) {
            return version(input);
        } catch (IOException error) {
            return "";
        }
    }

    private String remoteVersion() throws IOException {
        HttpURLConnection connection = request(VERSION);
        try (InputStream input = connection.getInputStream()) {
            return version(input);
        } finally {
            connection.disconnect();
        }
    }

    private static String version(InputStream input) throws IOException {
        byte[] bytes = new byte[80];
        int size = 0;
        while (size < bytes.length) {
            int read = input.read(bytes, size, bytes.length - size);
            if (read == -1) break;
            size += read;
        }
        String version = new String(bytes, 0, size, StandardCharsets.US_ASCII).trim();
        if (size == bytes.length || !version.matches("[a-f0-9]{64}")) throw new IOException("Identificador inválido");
        return version;
    }

    private HttpURLConnection request(String file) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(server + "/" + file).openConnection();
        connection.setConnectTimeout(9000);
        connection.setReadTimeout(15000);
        connection.setUseCaches(false);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Cache-Control", "no-cache");
        try {
            if (connection.getResponseCode() != 200) throw new IOException("Interface não disponível no servidor");
            return connection;
        } catch (IOException error) {
            connection.disconnect();
            throw error;
        }
    }

    private void install(String latest) throws Exception {
        Files.createDirectories(archive.getParentFile().toPath());
        File pending = File.createTempFile("frontend-", ".tmp", archive.getParentFile());
        try {
            HttpURLConnection connection = request("android-web.jar?v=" + latest);
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(pending)) {
                byte[] buffer = new byte[8192];
                int total = 0;
                for (int n; (n = input.read(buffer)) != -1;) {
                    total += n;
                    if (total > MAX_PACKAGE) throw new IOException("Pacote web excede o limite");
                    output.write(buffer, 0, n);
                }
                output.getFD().sync();
            } finally {
                connection.disconnect();
            }
            verify(pending, latest);
            Files.move(pending.toPath(), archive.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(pending.toPath());
        }
    }

    @SuppressWarnings("deprecation")
    private void verify(File pending, String latest) throws Exception {
        PackageManager manager = context.getPackageManager();
        String pkg = context.getPackageName();
        Signature[] trusted = Build.VERSION.SDK_INT >= 28
            ? manager.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo.getApkContentsSigners()
            : manager.getPackageInfo(pkg, PackageManager.GET_SIGNATURES).signatures;
        Set<String> files = new HashSet<>();
        try (JarFile jar = new JarFile(pending, true)) {
            Enumeration<JarEntry> entries = jar.entries();
            byte[] buffer = new byte[8192];
            long unpacked = 0;
            int count = 0;
            while (entries.hasMoreElements()) {
                JarEntry entry = entries.nextElement();
                if (++count > 4000) throw new IOException("Pacote web tem arquivos demais");
                String name = entry.getName();
                if (entry.isDirectory() || name.startsWith("META-INF/")) continue;
                if (!name.matches("[a-zA-Z0-9_./@+-]+") || name.startsWith("/") ||
                    name.contains("..") || !files.add(name)) throw new IOException("Caminho inválido");
                try (InputStream input = jar.getInputStream(entry)) {
                    for (int n; (n = input.read(buffer)) != -1;) {
                        unpacked += n;
                        if (unpacked > MAX_UNPACKED) throw new IOException("Pacote web expandido excede o limite");
                    }
                }
                Certificate[] certificates = entry.getCertificates();
                if (certificates == null || certificates.length != trusted.length) {
                    throw new IOException("Arquivo sem assinatura do aplicativo");
                }
                for (Signature signer : trusted) {
                    boolean matches = false;
                    for (Certificate certificate : certificates) {
                        if (Arrays.equals(signer.toByteArray(), certificate.getEncoded())) matches = true;
                    }
                    if (!matches) throw new IOException("Assinatura da interface diferente da assinatura do aplicativo");
                }
            }
            if (!files.contains("index.html") || !files.contains(VERSION)) throw new IOException("Pacote web incompleto");
            try (InputStream input = jar.getInputStream(jar.getJarEntry(VERSION))) {
                if (!latest.equals(version(input))) throw new IOException("O servidor mudou de versão durante a atualização");
            }
        }
    }

    private static MessageDigest digest() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (java.security.NoSuchAlgorithmException error) { throw new IllegalStateException(error); }
    }

    private static String hex(byte[] digest) {
        StringBuilder text = new StringBuilder(digest.length * 2);
        for (byte b : digest) text.append(Character.forDigit((b >>> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        return text.toString();
    }
}
