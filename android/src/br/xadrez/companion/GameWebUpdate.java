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
    private static final String RELEASE = "android-web.release";
    private static final int MAX_PACKAGE = 24 * 1024 * 1024;
    private static final int MAX_UNPACKED = 80 * 1024 * 1024;
    private static final long CHECK_INTERVAL = 12 * 60 * 60_000L;
    static final ExecutorService NETWORK = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Context context;
    private final String server;
    private final File archive;
    private final Release bundled;
    private final Button button;
    private final TextView status;
    private final Runnable reload;
    private final Runnable apkChecked;
    private final Runnable periodic = this::check;
    final LinearLayout bar;
    private boolean visible;
    private boolean available;
    private volatile boolean useArchive;
    private boolean closed;
    private boolean installing;
    private boolean checking;

    GameWebUpdate(Context context, String server, Runnable reload, Runnable apkChecked) {
        this.context = context.getApplicationContext();
        this.server = server;
        this.reload = reload;
        this.apkChecked = apkChecked;
        archive = archive(this.context, server);
        bundled = bundled(this.context);
        useArchive = cachedIsNewer(archive, bundled);

        bar = new LinearLayout(context);
        bar.setVisibility(View.GONE);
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
        if (visible == value) return;
        visible = value;
        if (value && !installing) available = false;
        showAvailability();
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
            boolean update = checkAvailability(context, server, archive, bundled);
            ui.post(() -> {
                checking = false;
                if (!closed && !installing) {
                    available = update;
                    status.setText(update ? "Nova versão disponível" : "");
                    showAvailability();
                    schedule();
                }
            });
            ApkUpdate.check(context, server);
            ui.post(() -> { if (!closed) apkChecked.run(); });
        });
    }

    private void showAvailability() {
        bar.setVisibility(visible && (available || installing) ? View.VISIBLE : View.GONE);
    }

    static void checkInBackground(Context context, String server) {
        checkAvailability(context, server, archive(context, server), bundled(context));
    }

    private static boolean checkAvailability(Context context, String server, File archive, Release bundled) {
        boolean update = false;
        try {
            update = remoteRelease(server).newerThan(current(archive, bundled));
        } catch (IOException ignored) {
            // O próximo ciclo volta a consultar o servidor quando houver conexão.
        }
        AppUpdatesJob.notifyWeb(context, server, update);
        return update;
    }

    private void schedule() {
        ui.removeCallbacks(periodic);
        if (visible && !closed) ui.postDelayed(periodic, CHECK_INTERVAL);
    }

    private void refresh() {
        if (closed || installing || !available) return;
        installing = true;
        button.setEnabled(false);
        status.setText("Buscando a versão do servidor…");
        NETWORK.execute(() -> {
            String message;
            boolean success = false;
            boolean changed = false;
            try {
                Release latest = remoteRelease(server);
                if (latest.newerThan(current(archive, bundled))) {
                    install(latest);
                    useArchive = true;
                    changed = true;
                }
                AppUpdatesJob.notifyWeb(context, server, false);
                success = true;
                message = "";
            } catch (Exception error) {
                android.util.Log.w("GameWebUpdate", "Falha ao atualizar a interface", error);
                message = "Falha na atualização. A versão atual continua disponível.";
            }
            boolean loaded = success;
            boolean installed = changed;
            String result = message;
            ui.post(() -> {
                if (closed) return;
                installing = false;
                if (loaded) available = false;
                if (installed) reload.run();
                showAvailability();
                status.setText(result);
                button.setEnabled(true);
                schedule();
            });
        });
    }

    InputStream open(String file) throws IOException {
        if (!useArchive) return context.getAssets().open("game/" + file);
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

    private static File archive(Context context, String server) {
        File directory = new File(context.getFilesDir(), "game-web");
        return new File(directory, hex(digest().digest(server.getBytes(StandardCharsets.UTF_8))) + ".jar");
    }

    private static Release bundled(Context context) {
        try (InputStream input = context.getAssets().open("game/" + RELEASE)) {
            return Release.read(input);
        } catch (IOException error) {
            throw new IllegalStateException("Identificador da interface empacotada inválido", error);
        }
    }

    private static boolean cachedIsNewer(File archive, Release bundled) {
        return current(archive, bundled) != bundled;
    }

    private static Release current(File archive, Release bundled) {
        if (archive.isFile()) {
            try (ZipFile zip = new ZipFile(archive)) {
                ZipEntry entry = zip.getEntry(RELEASE);
                if (entry != null) {
                    try (InputStream input = zip.getInputStream(entry)) {
                        Release cached = Release.read(input);
                        if (cached.revision > bundled.revision) return cached;
                    }
                }
            } catch (IOException ignored) { }
        }
        return bundled;
    }

    private static Release remoteRelease(String server) throws IOException {
        HttpURLConnection connection = request(server, RELEASE);
        try (InputStream input = connection.getInputStream()) {
            return Release.read(input);
        } finally {
            connection.disconnect();
        }
    }

    private static final class Release {
        final long revision;
        final String hash;

        Release(long revision, String hash) {
            this.revision = revision;
            this.hash = hash;
        }

        boolean newerThan(Release current) {
            return revision > current.revision && !hash.equals(current.hash);
        }

        boolean matches(Release other) {
            return revision == other.revision && hash.equals(other.hash);
        }

        static Release read(InputStream input) throws IOException {
            byte[] bytes = new byte[96];
            int size = 0;
            while (size < bytes.length) {
                int read = input.read(bytes, size, bytes.length - size);
                if (read == -1) break;
                size += read;
            }
            String value = new String(bytes, 0, size, StandardCharsets.US_ASCII).trim();
            if (size == bytes.length || !value.matches("[1-9][0-9]{0,14} [a-f0-9]{64}")) {
                throw new IOException("Revisão da interface inválida");
            }
            int separator = value.indexOf(' ');
            return new Release(Long.parseLong(value.substring(0, separator)), value.substring(separator + 1));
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

    private static HttpURLConnection request(String server, String file) throws IOException {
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

    private void install(Release latest) throws Exception {
        Files.createDirectories(archive.getParentFile().toPath());
        File pending = File.createTempFile("frontend-", ".tmp", archive.getParentFile());
        try {
            HttpURLConnection connection = request(server, "android-web.jar?v=" + latest.hash);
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
    private void verify(File pending, Release latest) throws Exception {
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
            if (!files.contains("index.html") || !files.contains(VERSION) || !files.contains(RELEASE)) throw new IOException("Pacote web incompleto");
            try (InputStream input = jar.getInputStream(jar.getJarEntry(RELEASE))) {
                if (!latest.matches(Release.read(input))) throw new IOException("A revisão mudou durante a atualização");
            }
            try (InputStream input = jar.getInputStream(jar.getJarEntry(VERSION))) {
                if (!latest.hash.equals(version(input))) throw new IOException("O servidor mudou de versão durante a atualização");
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
