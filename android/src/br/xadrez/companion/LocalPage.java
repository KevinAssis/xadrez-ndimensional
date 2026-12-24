package br.xadrez.companion;

import android.content.Context;
import android.graphics.Color;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

final class LocalPage {
    static final String ORIGIN = "https://companion.xadrez.invalid";
    private static final Set<String> ASSETS = new java.util.HashSet<>(java.util.Arrays.asList(
        "ui.html", "monitor.html", "ui.js", "monitor.js", "bot.worker.js", "ponder.worker.js", "app.css",
        "stockfish/stockfish-18-lite-single.js", "stockfish/stockfish-18-lite-single.wasm"));
    private static final ExecutorService NETWORK = Executors.newFixedThreadPool(3);
    final WebView view;
    private final Context context;
    private final String origin;

    LocalPage(Context context, Object bridge, boolean monitor) {
        this.context = context;
        origin = monitor ? ORIGIN.replace("https:", "http:") : ORIGIN;
        if ((context.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        view = new WebView(context);
        view.setBackgroundColor(Color.rgb(247, 248, 245));
        WebSettings options = view.getSettings();
        options.setJavaScriptEnabled(true);
        if (!monitor) view.setWebChromeClient(new android.webkit.WebChromeClient());
        options.setAllowFileAccess(false);
        options.setAllowContentAccess(false);
        // A página fixa se comunica com HTTPS, ou com WebSocket HTTP do emulador.
        options.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest req) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView web, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (url.startsWith(origin + "/")) {
                    String asset = url.substring(origin.length() + 1);
                    if (ASSETS.contains(asset)) {
                        String mime = asset.endsWith(".html") ? "text/html" :
                            asset.endsWith(".css") ? "text/css" :
                            asset.endsWith(".wasm") ? "application/wasm" : "application/javascript";
                        try {
                            String source = asset.startsWith("stockfish/") ? "game/" + asset : asset;
                            return new WebResourceResponse(mime, "UTF-8", context.getAssets().open(source));
                        } catch (Exception ignored) { }
                    }
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    java.util.Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        view.addJavascriptInterface(bridge, "Android");
        view.addJavascriptInterface(new NetworkBridge(), "Network");
    }

    void show(String file) { view.loadUrl(origin + "/" + file); }

    static String origin(String source) throws Exception {
        URI uri = new URI(source);
        String host = uri.getHost();
        String scheme = uri.getScheme();
        if (host == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null ||
            !(uri.getRawPath().isEmpty() || "/".equals(uri.getRawPath())) ||
            !("https".equals(scheme) || "http".equals(scheme))) {
            throw new IllegalArgumentException("Use o endereço HTTP ou HTTPS do servidor.");
        }
        return scheme + "://" + uri.getRawAuthority();
    }

    static final class Response {
        final int status;
        final String body;
        Response(int status, String body) { this.status = status; this.body = body; }
    }

    static Response request(Context context, String base, String path, String token, String body) throws Exception {
        base = origin(base);
        JSONObject configuration = new JSONObject(Vault.read(context));
        String host = URI.create(base).getHost();
        boolean local = "127.0.0.1".equals(host) || "localhost".equals(host) || "10.0.2.2".equals(host);
        if (!base.equals(configuration.optString("server")) ||
            (base.startsWith("http:") && !local && !base.equals(configuration.optString("approvedHttp")))) {
            return new Response(403, "{\"error\":\"Confirme o endereço em Servidor antes de conectar.\"}");
        }
        JSONObject bots = configuration.optJSONObject("bots");
        boolean botRoute = bots != null && bots.optBoolean("enabled") && !token.isEmpty() &&
            (body.isEmpty() ? path.matches("/api/games/[a-zA-Z0-9_-]+") :
                path.matches("/api/games/[a-zA-Z0-9_-]+/move") && new JSONObject(body).has("botJobId"));
        boolean inviteRoute = "/api/invitations".equals(path) && body.isEmpty() && !token.isEmpty();
        if (!botRoute && !inviteRoute && !path.matches("/api/(auth/login|companion/turns)")) {
            throw new IllegalArgumentException("Rota inválida.");
        }
        HttpURLConnection connection = (HttpURLConnection) new URI(base + path).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (!body.isEmpty()) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                try (java.io.OutputStream output = connection.getOutputStream()) {
                    output.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = connection.getResponseCode();
            try (InputStream input = status < 400 ? connection.getInputStream() : connection.getErrorStream()) {
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                if (input != null) {
                    byte[] bytes = new byte[4096];
                    int count;
                    while ((count = input.read(bytes)) != -1) buffer.write(bytes, 0, count);
                }
                return new Response(status, new String(buffer.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally {
            connection.disconnect();
        }
    }

    private final class NetworkBridge {
        @JavascriptInterface public void request(int id, String base, String path, String token, String body) {
            NETWORK.execute(() -> {
                Response response;
                try { response = LocalPage.request(context, base, path, token, body); }
                catch (Exception error) {
                    response = new Response(0, "{\"error\":\"Falha na conexão com o servidor.\"}");
                }
                String js = "window.reply(" + id + "," + response.status + "," + JSONObject.quote(response.body) + ")";
                new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> view.evaluateJavascript(js, null));
            });
        }
    }
}
