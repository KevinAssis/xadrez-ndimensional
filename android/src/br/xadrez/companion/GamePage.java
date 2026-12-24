package br.xadrez.companion;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

final class GamePage {
    private final String origin;
    final WebView view;
    final String server;
    final GameWebUpdate updates;

    GamePage(Context context, String server, Object controls) {
        this.server = server;
        view = new WebView(context);
        updates = new GameWebUpdate(context, server, view::reload, this::apkChecked);
        view.setWebChromeClient(new WebChromeClient());
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.getSettings().setMediaPlaybackRequiresUserGesture(true);

        Uri upstream = Uri.parse(server);
        String host = upstream.getHost();
        origin = ("localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host))
            ? "http://localhost:38374" : "http://jogo.xadrez.invalid";
        String websocket = server.replaceFirst("^http", "ws");
        String csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data:; font-src 'self'; worker-src 'self'; "
            + "connect-src 'self' " + server + " " + websocket + "; form-action 'none'; base-uri 'none'";
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Security-Policy", csp);
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Cache-Control", "no-store");
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView web, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getEncodedPath();
                if (origin.equals(url.getScheme() + "://" + url.getEncodedAuthority()) && path != null
                    && path.matches("/[a-zA-Z0-9_./-]*") && !path.contains("..")) {
                    String asset = path.equals("/") ? "index.html" : path.substring(1);
                    if ((request.isForMainFrame() && !path.equals("/")) ||
                        asset.toUpperCase(Locale.ROOT).startsWith("META-INF/")) return missing();
                    String extension = asset.substring(asset.lastIndexOf('.') + 1);
                    String mime = extension.equals("js") ? "application/javascript" :
                        extension.equals("wasm") ? "application/wasm" :
                        android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
                    if (mime != null) {
                        try {
                            Map<String, String> assetHeaders = headers;
                            if (asset.equals("stockfish/stockfish-18-lite-single.js")) {
                                assetHeaders = new HashMap<>(headers);
                                assetHeaders.put("Content-Security-Policy",
                                    csp.replace("script-src 'self';", "script-src 'self' 'wasm-unsafe-eval';"));
                            }
                            return new WebResourceResponse(mime, "UTF-8", 200, "OK",
                                assetHeaders,
                                updates.open(asset));
                        } catch (IOException ignored) { }
                    }
                }
                // A API e o WebSocket seguem pela pilha Chromium; só servimos arquivos da
                // origem local aqui. A CSP limita os destinos de rede à instância escolhida.
                if (!request.isForMainFrame() && upstream.getScheme().equals(url.getScheme()) && upstream.getHost().equalsIgnoreCase(url.getHost())
                    && effectivePort(upstream) == effectivePort(url)
                    && path != null && path.startsWith("/api/")) return null;
                return missing();
            }
        });
        view.addJavascriptInterface(controls, "XadrezAndroid");
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private static int effectivePort(Uri uri) {
        return uri.getPort() >= 0 ? uri.getPort() : "https".equals(uri.getScheme()) ? 443 : 80;
    }

    void foreground(boolean active) {
        view.evaluateJavascript("window.dispatchEvent(new CustomEvent('xadrez-android-foreground',{detail:" +
            active + "}))", null);
    }

    void apkChecked() {
        view.evaluateJavascript("window.dispatchEvent(new Event('android-apk-update'))", null);
    }

    void show(String id) {
        Uri.Builder url = Uri.parse(origin + "/").buildUpon();
        if (id != null) url.appendQueryParameter("jogo", id);
        view.loadUrl(url.build().toString());
    }
}
