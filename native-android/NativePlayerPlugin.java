package com.veloplayer.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    private static final int MAX_REDIRECTS = 6;
    private static final int MAX_RESPONSE_BYTES = 16 * 1024 * 1024; // 16 MB safety cap for M3U
    private static final long MAX_APK_BYTES = 250L * 1024L * 1024L; // 250 MB safety cap for APK
    private static final ExecutorService IO_EXECUTOR = Executors.newCachedThreadPool();

    private boolean isValidHttpsUrl(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return false;
        }
        Uri parsed = Uri.parse(raw.trim());
        String scheme = parsed.getScheme();
        String host = parsed.getHost();
        return scheme != null
                && "https".equalsIgnoreCase(scheme)
                && host != null
                && !host.trim().isEmpty();
    }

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
    public void getAppInfo(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            String pkg = getContext().getPackageName();
            PackageInfo info = pm.getPackageInfo(pkg, 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
            String versionName = info.versionName != null ? info.versionName : "1.0.0";
            JSObject result = new JSObject();
            result.put("versionCode", versionCode);
            result.put("versionName", versionName);
            call.resolve(result);
        } catch (Exception ex) {
            JSObject fallback = new JSObject();
            fallback.put("versionCode", 1);
            fallback.put("versionName", "1.0.0");
            call.resolve(fallback);
        }
    }

    @PluginMethod
    public void getDeviceIdentity(PluginCall call) {
        try {
            String androidId = Settings.Secure.getString(
                    getContext().getContentResolver(),
                    Settings.Secure.ANDROID_ID
            );
            if (androidId == null) {
                androidId = "";
            }
            androidId = androidId.trim().toLowerCase(Locale.US);

            // Guard against blank or legacy emulator sentinel values
            if (androidId.isEmpty() || "9774d56d682e549c".equals(androidId)) {
                JSObject unavailable = new JSObject();
                unavailable.put("available", false);
                call.resolve(unavailable);
                return;
            }

            // Deterministically hash ANDROID_ID (SSAID) into a unique, locally-administered MAC + 6-digit Key.
            // ANDROID_ID persists across uninstall/reinstall on Android 8+ when signed with the same keystore.
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(("veloplayer:ssaid:" + androidId).getBytes(StandardCharsets.UTF_8));

            int b0 = (hash[0] & 0xFE) | 0x02; // valid unicast, locally-administered MAC byte
            String macAddress = String.format(
                    Locale.US,
                    "%02X:%02X:%02X:%02X:%02X:%02X",
                    b0,
                    hash[1] & 0xFF,
                    hash[2] & 0xFF,
                    hash[3] & 0xFF,
                    hash[4] & 0xFF,
                    hash[5] & 0xFF
            );

            long keySeed = ((long) (hash[6] & 0xFF) << 24)
                    | ((long) (hash[7] & 0xFF) << 16)
                    | ((long) (hash[8] & 0xFF) << 8)
                    | ((long) (hash[9] & 0xFF));
            long numericKey = (keySeed & 0x7FFFFFFFL) % 900000L + 100000L;
            String deviceKey = String.format(Locale.US, "%06d", numericKey);

            JSObject result = new JSObject();
            result.put("available", true);
            result.put("macAddress", macAddress);
            result.put("deviceKey", deviceKey);
            result.put("source", "android_id");
            result.put("persistent", true);
            call.resolve(result);
        } catch (Exception ex) {
            JSObject unavailable = new JSObject();
            unavailable.put("available", false);
            call.resolve(unavailable);
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String rawUrl = call.getString("url", "");
        if (!isValidHttpsUrl(rawUrl)) {
            call.reject("Por segurança, o link do APK precisa começar com https://.");
            return;
        }

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível no momento.");
            return;
        }

        // Android 8+ requires explicit permission to install APKs from this app
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(permIntent);
            } catch (Exception ignored) {
                // If system settings screen isn't available, still tell UI what to do
            }
            JSObject result = new JSObject();
            result.put("status", "permission_required");
            call.resolve(result);
            return;
        }

        final String startUrl = rawUrl.trim();
        IO_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            File outFile = null;
            try {
                String currentUrl = startUrl;
                int statusCode = 0;

                for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                    if (!isValidHttpsUrl(currentUrl)) {
                        call.reject("O redirecionamento do download não usa HTTPS seguro.");
                        return;
                    }
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(45000);
                    conn.setRequestProperty("User-Agent", "VeloPlayer/1.0 (Android; Updater)");
                    conn.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*");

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
                    call.reject("Muitos redirecionamentos ao baixar o APK.");
                    return;
                }
                if (statusCode >= 400) {
                    call.reject("O servidor recusou o download do APK (HTTP " + statusCode + ").");
                    return;
                }

                long totalBytes = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                        ? conn.getContentLengthLong()
                        : conn.getContentLength();
                if (totalBytes > MAX_APK_BYTES) {
                    call.reject("O arquivo excede o limite seguro de 250 MB.");
                    return;
                }

                File baseCache = getContext().getExternalCacheDir();
                if (baseCache == null) {
                    baseCache = getContext().getCacheDir();
                }
                File updatesDir = new File(baseCache, "updates");
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    call.reject("Não foi possível criar pasta temporária para a atualização.");
                    return;
                }
                outFile = new File(updatesDir, "veloplayer-update.apk");
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }

                long downloaded = 0L;
                int lastPercent = -1;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(outFile)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        downloaded += read;
                        if (downloaded > MAX_APK_BYTES) {
                            throw new IllegalStateException("Arquivo excede o limite seguro de 250 MB.");
                        }
                        out.write(buffer, 0, read);
                        int pct = totalBytes > 0
                                ? (int) Math.min(100L, (downloaded * 100L) / totalBytes)
                                : -1;
                        if (pct != lastPercent && (pct == 100 || pct < 0 || pct >= lastPercent + 2)) {
                            lastPercent = pct;
                            JSObject progress = new JSObject();
                            progress.put("percent", pct);
                            progress.put("downloadedBytes", downloaded);
                            progress.put("totalBytes", Math.max(0L, totalBytes));
                            notifyListeners("apkDownloadProgress", progress);
                        }
                    }
                }

                if (!isValidApkZipHeader(outFile)) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                    call.reject("O link não entregou um arquivo .apk válido. Use um link direto de download.");
                    return;
                }

                final File readyApk = outFile;
                activity.runOnUiThread(() -> {
                    try {
                        String authority = getContext().getPackageName() + ".veloplayer_updates";
                        Uri apkUri = UpdateFileProvider.getUriForFile(getContext(), authority, readyApk);
                        Intent installIntent = new Intent(Intent.ACTION_VIEW);
                        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(installIntent);

                        JSObject result = new JSObject();
                        result.put("status", "installer_launched");
                        call.resolve(result);
                    } catch (Exception ex) {
                        call.reject("Não foi possível abrir o instalador do Android: " + ex.getMessage());
                    }
                });
            } catch (Exception ex) {
                if (outFile != null && outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }
                call.reject("Falha ao baixar atualização: " + (ex.getMessage() != null ? ex.getMessage() : "erro de rede"));
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private boolean isValidApkZipHeader(File file) {
        if (file == null || !file.exists() || file.length() < 4) {
            return false;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] magic = new byte[4];
            if (fis.read(magic) != 4) {
                return false;
            }
            return magic[0] == 'P' && magic[1] == 'K' && magic[2] == 0x03 && magic[3] == 0x04;
        } catch (Exception ignored) {
            return false;
        }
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
        String epgNow = call.getString("epgNow", "");
        String epgNowTime = call.getString("epgNowTime", "");
        String epgNext = call.getString("epgNext", "");
        String epgNextTime = call.getString("epgNextTime", "");
        int epgProgress = Math.max(0, Math.min(100, call.getInt("epgProgress", 0)));
        boolean isLive = Boolean.TRUE.equals(call.getBoolean("isLive", false));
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
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NOW, epgNow != null ? epgNow : "");
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NOW_TIME, epgNowTime != null ? epgNowTime : "");
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NEXT, epgNext != null ? epgNext : "");
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NEXT_TIME, epgNextTime != null ? epgNextTime : "");
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_PROGRESS, epgProgress);
                intent.putExtra(NativePlayerActivity.EXTRA_IS_LIVE, isLive);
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
