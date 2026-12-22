package com.veloplayer.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    private static final int MAX_REDIRECTS = 6;
    private static final int MAX_RESPONSE_BYTES = 16 * 1024 * 1024; // 16 MB safety cap
    private static final ExecutorService IO_EXECUTOR = Executors.newCachedThreadPool();

    private boolean isValidHttpUrl(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return false;
        }
        Uri parsed = Uri.parse(raw.trim());
        String scheme = parsed.getScheme();
        String host = parsed.getHost();
        return scheme != null
                && ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                && host != null
                && !host.trim().isEmpty();
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", true);
        result.put("engine", "exoplayer-media3");
        call.resolve(result);
    }

    @PluginMethod
    public void fetchText(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (!isValidHttpUrl(rawUrl)) {
            call.reject("URL inválida. Use apenas links http:// ou https://.");
            return;
        }

        final String startUrl = rawUrl.trim();
        IO_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = startUrl;
                int statusCode = 0;

                for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                    if (!isValidHttpUrl(currentUrl)) {
                        call.reject("Redirecionamento para endereço inválido.");
                        return;
                    }
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "VeloPlayer/1.0 (Android; Native)");
                    conn.setRequestProperty("Accept", "*/*");
                    conn.setRequestProperty("Connection", "close");

                    statusCode = conn.getResponseCode();
                    if (statusCode == HttpURLConnection.HTTP_MOVED_PERM
                            || statusCode == HttpURLConnection.HTTP_MOVED_TEMP
                            || statusCode == HttpURLConnection.HTTP_SEE_OTHER
                            || statusCode == 307
                            || statusCode == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (location == null || location.trim().isEmpty()) {
                            break;
                        }
                        currentUrl = new URL(url, location.trim()).toString();
                        continue;
                    }
                    break;
                }

                if (conn == null) {
                    call.reject("Muitos redirecionamentos ao acessar a lista.");
                    return;
                }

                if (statusCode >= 400) {
                    String errBody = readStreamLimited(conn.getErrorStream(), 2048);
                    String detail = errBody.isEmpty() ? "" : " " + errBody.replaceAll("\\s+", " ").trim();
                    call.reject("Servidor retornou status " + statusCode + "." + detail);
                    return;
                }

                String body = readStreamLimited(conn.getInputStream(), MAX_RESPONSE_BYTES);
                JSObject result = new JSObject();
                result.put("status", statusCode);
                result.put("body", body);
                result.put("finalUrl", currentUrl);
                call.resolve(result);
            } catch (java.net.UnknownHostException ex) {
                call.reject("DNS não encontrado. Verifique o endereço do servidor.");
            } catch (java.net.SocketTimeoutException ex) {
                call.reject("Tempo esgotado ao conectar ao servidor da lista.");
            } catch (Exception ex) {
                call.reject("Erro ao baixar a lista: " + (ex.getMessage() != null ? ex.getMessage() : "falha de rede"));
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private String readStreamLimited(InputStream stream, int maxBytes) throws Exception {
        if (stream == null) {
            return "";
        }
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                int toWrite = Math.min(read, maxBytes - total);
                if (toWrite > 0) {
                    out.write(buffer, 0, toWrite);
                    total += toWrite;
                }
                if (total >= maxBytes) {
                    break;
                }
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    @PluginMethod
    public void play(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String title = call.getString("title", "Reprodução");
        String group = call.getString("group", "");
        boolean coverFit = !Boolean.FALSE.equals(call.getBoolean("coverFit", true));

        if (!isValidHttpUrl(rawUrl)) {
            call.reject("Apenas URLs HTTP ou HTTPS válidas podem ser abertas no player nativo.");
            return;
        }

        final String trimmedUrl = rawUrl.trim();
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível no momento.");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                Intent intent = new Intent(activity, NativePlayerActivity.class);
                intent.putExtra(NativePlayerActivity.EXTRA_URL, trimmedUrl);
                intent.putExtra(NativePlayerActivity.EXTRA_TITLE, title != null ? title : "Reprodução");
                intent.putExtra(NativePlayerActivity.EXTRA_GROUP, group != null ? group : "");
                intent.putExtra(NativePlayerActivity.EXTRA_COVER_FIT, coverFit);
                activity.startActivity(intent);

                JSObject result = new JSObject();
                result.put("launched", true);
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("Não foi possível abrir o player nativo: " + ex.getMessage());
            }
        });
    }
}
