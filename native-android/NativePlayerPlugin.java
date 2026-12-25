package com.veloplayer.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;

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
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    private static final int MAX_REDIRECTS = 6;
    private static final int MAX_RESPONSE_BYTES = 16 * 1024 * 1024; // 16 MB safety cap for M3U
    private static final long MAX_APK_BYTES = 250L * 1024L * 1024L; // 250 MB safety cap for APK
    private static final String PENDING_APK_NAME = "veloplayer-update.apk";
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

    private File getPendingApkFile() {
        File baseCache = getContext().getExternalCacheDir();
        if (baseCache == null) {
            baseCache = getContext().getCacheDir();
        }
        File updatesDir = new File(baseCache, "updates");
        if (!updatesDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            updatesDir.mkdirs();
        }
        return new File(updatesDir, PENDING_APK_NAME);
    }

    private long getVersionCodeCompat(PackageInfo info) {
        if (info == null) {
            return 0L;
        }
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
    }

    private String getFirstSignatureSha256(PackageInfo info) {
        if (info == null) {
            return "";
        }
        try {
            Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
                sigs = info.signingInfo.hasMultipleSigners()
                        ? info.signingInfo.getApkContentsSigners()
                        : info.signingInfo.getSigningCertificateHistory();
            }
            if ((sigs == null || sigs.length == 0) && info.signatures != null) {
                sigs = info.signatures;
            }
            if (sigs == null || sigs.length == 0) {
                return "";
            }
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(sigs[0].toByteArray());
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format(Locale.US, "%02X", b & 0xFF));
            }
            return sb.toString();
        } catch (Exception ignored) {
            return "";
        }
    }

    private int getSignatureFlags() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        AppIntegrityGuard.Result integrity = AppIntegrityGuard.verify(getContext());
        JSObject result = new JSObject();
        result.put("available", integrity.valid);
        result.put("engine", "exoplayer-media3");
        call.resolve(result);
    }

    @PluginMethod
    public void verifyAppIntegrity(PluginCall call) {
        AppIntegrityGuard.Result integrity = AppIntegrityGuard.verify(getContext());
        JSObject result = new JSObject();
        result.put("valid", integrity.valid);
        result.put("reason", integrity.reason);
        result.put("packageName", integrity.packageName);
        result.put("signatureSha256", integrity.signatureSha256);
        call.resolve(result);
    }

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            String pkg = getContext().getPackageName();
            PackageInfo info = pm.getPackageInfo(pkg, getSignatureFlags());
            long versionCode = getVersionCodeCompat(info);
            String versionName = info.versionName != null ? info.versionName : "1.0.0";
            String signatureSha256 = getFirstSignatureSha256(info);
            JSObject result = new JSObject();
            result.put("versionCode", versionCode);
            result.put("versionName", versionName);
            result.put("packageName", pkg);
            result.put("signatureSha256", signatureSha256);
            call.resolve(result);
        } catch (Exception ex) {
            JSObject fallback = new JSObject();
            fallback.put("versionCode", 1);
            fallback.put("versionName", "1.0.0");
            fallback.put("packageName", getContext().getPackageName());
            call.resolve(fallback);
        }
    }

    private String formatMacBytes(byte[] macBytes) {
        if (macBytes == null || macBytes.length != 6) {
            return "";
        }
        boolean allZero = true;
        for (byte b : macBytes) {
            if (b != 0) {
                allZero = false;
                break;
            }
        }
        if (allZero) {
            return "";
        }
        String formatted = String.format(
                Locale.US,
                "%02X:%02X:%02X:%02X:%02X:%02X",
                macBytes[0] & 0xFF,
                macBytes[1] & 0xFF,
                macBytes[2] & 0xFF,
                macBytes[3] & 0xFF,
                macBytes[4] & 0xFF,
                macBytes[5] & 0xFF
        );
        // Reject Android 6+ privacy placeholder MAC
        if ("02:00:00:00:00:00".equals(formatted) || "FF:FF:FF:FF:FF:FF".equals(formatted)) {
            return "";
        }
        return formatted;
    }

    private String readRealHardwareMacAddress() {
        try {
            List<NetworkInterface> interfaces = Collections.list(NetworkInterface.getNetworkInterfaces());
            String[] preferred = new String[]{"wlan0", "eth0", "eth1"};
            for (String name : preferred) {
                for (NetworkInterface nif : interfaces) {
                    if (nif.getName() != null && nif.getName().equalsIgnoreCase(name)) {
                        String mac = formatMacBytes(nif.getHardwareAddress());
                        if (!mac.isEmpty()) {
                            return mac;
                        }
                    }
                }
            }
            for (NetworkInterface nif : interfaces) {
                if (nif.isLoopback() || nif.isVirtual()) {
                    continue;
                }
                String mac = formatMacBytes(nif.getHardwareAddress());
                if (!mac.isEmpty()) {
                    return mac;
                }
            }
        } catch (Exception ignored) {
            // Fall through to ANDROID_ID deterministic identity
        }
        return "";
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
            boolean hasValidAndroidId = !androidId.isEmpty() && !"9774d56d682e549c".equals(androidId);

            String hardwareMac = readRealHardwareMacAddress();
            String macAddress;
            String deviceKey;
            String source;

            MessageDigest digest = MessageDigest.getInstance("SHA-256");

            if (!hardwareMac.isEmpty()) {
                macAddress = hardwareMac;
                source = "hardware_mac";
                String seed = "veloplayer:hwkey:" + hardwareMac + ":" + (hasValidAndroidId ? androidId : Build.MODEL);
                byte[] keyHash = digest.digest(seed.getBytes(StandardCharsets.UTF_8));
                long keySeed = ((long) (keyHash[0] & 0xFF) << 24)
                        | ((long) (keyHash[1] & 0xFF) << 16)
                        | ((long) (keyHash[2] & 0xFF) << 8)
                        | ((long) (keyHash[3] & 0xFF));
                long numericKey = (keySeed & 0x7FFFFFFFL) % 900000L + 100000L;
                deviceKey = String.format(Locale.US, "%06d", numericKey);
            } else if (hasValidAndroidId) {
                // Deterministic SSAID hash preserving existing registered Android 10+ devices
                byte[] hash = digest.digest(("veloplayer:ssaid:" + androidId).getBytes(StandardCharsets.UTF_8));
                int b0 = (hash[0] & 0xFE) | 0x02;
                macAddress = String.format(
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
                deviceKey = String.format(Locale.US, "%06d", numericKey);
                source = "android_id";
            } else {
                JSObject unavailable = new JSObject();
                unavailable.put("available", false);
                call.resolve(unavailable);
                return;
            }

            String deviceModel = (Build.MANUFACTURER != null ? Build.MANUFACTURER + " " : "")
                    + (Build.MODEL != null ? Build.MODEL : "Android");
            JSObject result = new JSObject();
            result.put("available", true);
            result.put("macAddress", macAddress);
            result.put("deviceKey", deviceKey);
            result.put("source", source);
            result.put("osVersion", "Android " + (Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : ""));
            result.put("deviceModel", deviceModel.trim());
            result.put("persistent", true);
            call.resolve(result);
        } catch (Exception ex) {
            JSObject unavailable = new JSObject();
            unavailable.put("available", false);
            call.resolve(unavailable);
        }
    }

    private void launchApkInstaller(Activity activity, File readyApk, PluginCall call) {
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
                // Continue returning permission_required
            }
            JSObject result = new JSObject();
            result.put("status", "permission_required");
            call.resolve(result);
            return;
        }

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
    }

    private boolean copyFileToPublicDownloads(File sourceApk, String displayName) {
        if (sourceApk == null || !sourceApk.exists()) {
            return false;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, displayName);
                values.put(MediaStore.Downloads.MIME_TYPE, "application/vnd.android.package-archive");
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    return false;
                }
                try (InputStream in = new FileInputStream(sourceApk);
                     OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        return false;
                    }
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                }
                ContentValues doneValues = new ContentValues();
                doneValues.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, doneValues, null, null);
                return true;
            } else {
                File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (downloadsDir == null) {
                    return false;
                }
                if (!downloadsDir.exists() && !downloadsDir.mkdirs()) {
                    return false;
                }
                File dest = new File(downloadsDir, displayName);
                try (InputStream in = new FileInputStream(sourceApk);
                     FileOutputStream out = new FileOutputStream(dest)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                }
                return true;
            }
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod
    public void installPendingApk(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível no momento.");
            return;
        }
        File pending = getPendingApkFile();
        if (!pending.exists() || !isValidApkZipHeader(pending)) {
            call.reject("Nenhum APK baixado encontrado. Toque em Atualizar novamente.");
            return;
        }
        launchApkInstaller(activity, pending, call);
    }

    @PluginMethod
    public void uninstallAndReplaceApk(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível no momento.");
            return;
        }
        File pending = getPendingApkFile();
        if (!pending.exists() || !isValidApkZipHeader(pending)) {
            call.reject("Baixe a nova versão antes de fazer a atualização limpa.");
            return;
        }

        IO_EXECUTOR.execute(() -> {
            String displayName = "VeloPlayer-Atualizacao-" + System.currentTimeMillis() + ".apk";
            boolean saved = copyFileToPublicDownloads(pending, displayName);
            activity.runOnUiThread(() -> {
                try {
                    String pkg = getContext().getPackageName();
                    Intent deleteIntent = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg));
                    deleteIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(deleteIntent);

                    JSObject result = new JSObject();
                    result.put("status", "uninstall_launched");
                    result.put("savedInDownloads", saved);
                    result.put(
                            "message",
                            saved
                                    ? "APK salvo em Downloads (" + displayName + "). Confirme a desinstalação da versão antiga e depois toque no arquivo em Downloads para instalar sem conflito."
                                    : "Confirme a desinstalação da versão antiga e depois instale o novo APK pelo link de atualização sem conflito."
                    );
                    call.resolve(result);
                } catch (Exception ex) {
                    call.reject("Não foi possível abrir a desinstalação do Android: " + ex.getMessage());
                }
            });
        });
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        AppIntegrityGuard.Result integrity = AppIntegrityGuard.verify(getContext());
        if (!integrity.valid) {
            call.reject(integrity.reason);
            return;
        }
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

                outFile = getPendingApkFile();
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

                // Inspect package name, versionCode and signing certificate BEFORE launching Android installer
                // to prevent the confusing "package conflicts with an existing package" error.
                PackageManager pm = getContext().getPackageManager();
                String currentPkg = getContext().getPackageName();
                int sigFlags = getSignatureFlags();
                PackageInfo installedInfo = pm.getPackageInfo(currentPkg, sigFlags);
                PackageInfo archiveInfo = pm.getPackageArchiveInfo(outFile.getAbsolutePath(), sigFlags);

                if (archiveInfo != null && archiveInfo.packageName != null
                        && !archiveInfo.packageName.equals(currentPkg)) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                    call.reject("O APK baixado pertence a outro aplicativo (" + archiveInfo.packageName + ").");
                    return;
                }

                long installedCode = getVersionCodeCompat(installedInfo);
                long newCode = getVersionCodeCompat(archiveInfo);
                String newVersionName = (archiveInfo != null && archiveInfo.versionName != null)
                        ? archiveInfo.versionName
                        : "";
                String installedSig = getFirstSignatureSha256(installedInfo);
                String newSig = getFirstSignatureSha256(archiveInfo);

                if (!installedSig.isEmpty() && !newSig.isEmpty() && !installedSig.equals(newSig)) {
                    JSObject conflict = new JSObject();
                    conflict.put("status", "signature_conflict");
                    conflict.put("installedVersionCode", installedCode);
                    conflict.put("newVersionCode", newCode);
                    conflict.put("newVersionName", newVersionName);
                    conflict.put("message", "O novo APK usa uma assinatura diferente da versão instalada. Para evitar erro de conflito do Android, faça a atualização limpa (salvamos o novo APK em Downloads e abrimos a desinstalação da versão antiga).");
                    call.resolve(conflict);
                    return;
                }

                if (newCode > 0 && newCode < installedCode) {
                    JSObject downgrade = new JSObject();
                    downgrade.put("status", "version_downgrade");
                    downgrade.put("installedVersionCode", installedCode);
                    downgrade.put("newVersionCode", newCode);
                    downgrade.put("newVersionName", newVersionName);
                    downgrade.put("message", "A versão baixada (" + newCode + ") é anterior à instalada (" + installedCode + "). Para instalar sem erro de conflito, use a atualização limpa.");
                    call.resolve(downgrade);
                    return;
                }

                launchApkInstaller(activity, outFile, call);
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
        AppIntegrityGuard.Result integrity = AppIntegrityGuard.verify(getContext());
        if (!integrity.valid) {
            call.reject(integrity.reason);
            return;
        }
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
        AppIntegrityGuard.Result integrity = AppIntegrityGuard.verify(getContext());
        if (!integrity.valid) {
            call.reject(integrity.reason);
            return;
        }
        String rawUrl = call.getString("url", "");
        String title = call.getString("title", "Reprodução");
        String group = call.getString("group", "");
        String epgNow = call.getString("epgNow", "");
        String epgNowTime = call.getString("epgNowTime", "");
        String epgNext = call.getString("epgNext", "");
        String epgNextTime = call.getString("epgNextTime", "");
        int epgProgress = Math.max(0, Math.min(100, call.getInt("epgProgress", 0)));
        String rawEpgScheduleJson = call.getString("epgScheduleJson", "");
        final String epgScheduleJson = (rawEpgScheduleJson != null && rawEpgScheduleJson.length() <= 16384)
                ? rawEpgScheduleJson
                : "";
        boolean isLive = Boolean.TRUE.equals(call.getBoolean("isLive", false));
        boolean coverFit = !Boolean.FALSE.equals(call.getBoolean("coverFit", true));
        String presenceCommitUrl = call.getString("presenceCommitUrl", "");
        String presenceDocName = call.getString("presenceDocName", "");
        Double presenceStartedDouble = call.getDouble("presenceSessionStartedAtMs", 0.0);
        long presenceStartedMs = presenceStartedDouble != null && Double.isFinite(presenceStartedDouble)
                ? (long) presenceStartedDouble.doubleValue()
                : 0L;

        final String rawBackupUrlsJson = call.getString("backupUrlsJson", "");
        final String backupUrlsJson = (rawBackupUrlsJson != null && rawBackupUrlsJson.length() <= 4096)
                ? rawBackupUrlsJson
                : "";
        final Double startPosDouble = call.getDouble("startPositionMs", 0.0);
        final long startPositionMs = startPosDouble != null && Double.isFinite(startPosDouble)
                ? Math.max(0L, (long) startPosDouble.doubleValue())
                : 0L;
        final String rawErrorLogCommitUrl = call.getString("errorLogCommitUrl", "");
        final String errorLogCommitUrl = rawErrorLogCommitUrl != null ? rawErrorLogCommitUrl.trim() : "";
        final String rawErrorLogDocName = call.getString("errorLogDocName", "");
        final String errorLogDocName = rawErrorLogDocName != null ? rawErrorLogDocName.trim() : "";
        final String rawErrorLogFieldsJson = call.getString("errorLogFieldsJson", "");
        final String errorLogFieldsJson = (rawErrorLogFieldsJson != null && rawErrorLogFieldsJson.length() <= 4096)
                ? rawErrorLogFieldsJson
                : "";
        final String rawProgressCommitUrl = call.getString("progressCommitUrl", "");
        final String progressCommitUrl = rawProgressCommitUrl != null ? rawProgressCommitUrl.trim() : "";
        final String rawProgressDocName = call.getString("progressDocName", "");
        final String progressDocName = rawProgressDocName != null ? rawProgressDocName.trim() : "";
        final String rawProgressMetaJson = call.getString("progressMetaJson", "");
        final String progressMetaJson = (rawProgressMetaJson != null && rawProgressMetaJson.length() <= 4096)
                ? rawProgressMetaJson
                : "";

        if (!isValidHttpUrl(rawUrl)) {
            call.reject("Apenas URLs HTTP ou HTTPS válidas podem ser abertas no player nativo.");
            return;
        }

        final String trimmedUrl = rawUrl.trim();
        final String finalTitle = title != null ? title : "Reprodução";
        final String finalGroup = group != null ? group : "";
        final String finalEpgNow = epgNow != null ? epgNow : "";
        final String finalEpgNowTime = epgNowTime != null ? epgNowTime : "";
        final String finalEpgNext = epgNext != null ? epgNext : "";
        final String finalEpgNextTime = epgNextTime != null ? epgNextTime : "";
        final String finalPresenceCommitUrl = presenceCommitUrl != null ? presenceCommitUrl.trim() : "";
        final String finalPresenceDocName = presenceDocName != null ? presenceDocName.trim() : "";

        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Atividade Android indisponível no momento.");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                Intent intent = new Intent(activity, NativePlayerActivity.class);
                intent.putExtra(NativePlayerActivity.EXTRA_URL, trimmedUrl);
                intent.putExtra(NativePlayerActivity.EXTRA_TITLE, finalTitle);
                intent.putExtra(NativePlayerActivity.EXTRA_GROUP, finalGroup);
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NOW, finalEpgNow);
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NOW_TIME, finalEpgNowTime);
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NEXT, finalEpgNext);
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_NEXT_TIME, finalEpgNextTime);
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_PROGRESS, epgProgress);
                intent.putExtra(NativePlayerActivity.EXTRA_EPG_SCHEDULE_JSON, epgScheduleJson);
                intent.putExtra(NativePlayerActivity.EXTRA_IS_LIVE, isLive);
                intent.putExtra(NativePlayerActivity.EXTRA_COVER_FIT, coverFit);
                if (!finalPresenceCommitUrl.isEmpty() && !finalPresenceDocName.isEmpty()) {
                    intent.putExtra(NativePlayerActivity.EXTRA_PRESENCE_COMMIT_URL, finalPresenceCommitUrl);
                    intent.putExtra(NativePlayerActivity.EXTRA_PRESENCE_DOC_NAME, finalPresenceDocName);
                    intent.putExtra(NativePlayerActivity.EXTRA_PRESENCE_SESSION_START_MS, presenceStartedMs);
                }
                if (!backupUrlsJson.isEmpty()) {
                    intent.putExtra(NativePlayerActivity.EXTRA_BACKUP_URLS_JSON, backupUrlsJson);
                }
                if (startPositionMs > 0L) {
                    intent.putExtra(NativePlayerActivity.EXTRA_START_POSITION_MS, startPositionMs);
                }
                if (!errorLogCommitUrl.isEmpty() && !errorLogDocName.isEmpty() && !errorLogFieldsJson.isEmpty()) {
                    intent.putExtra(NativePlayerActivity.EXTRA_ERROR_LOG_COMMIT_URL, errorLogCommitUrl);
                    intent.putExtra(NativePlayerActivity.EXTRA_ERROR_LOG_DOC_NAME, errorLogDocName);
                    intent.putExtra(NativePlayerActivity.EXTRA_ERROR_LOG_FIELDS_JSON, errorLogFieldsJson);
                }
                if (!progressCommitUrl.isEmpty() && !progressDocName.isEmpty() && !progressMetaJson.isEmpty()) {
                    intent.putExtra(NativePlayerActivity.EXTRA_PROGRESS_COMMIT_URL, progressCommitUrl);
                    intent.putExtra(NativePlayerActivity.EXTRA_PROGRESS_DOC_NAME, progressDocName);
                    intent.putExtra(NativePlayerActivity.EXTRA_PROGRESS_META_JSON, progressMetaJson);
                }
                activity.startActivity(intent);

                JSObject result = new JSObject();
                result.put("launched", true);
                call.resolve(result);
            } catch (Exception ex) {
                call.reject("Não foi possível abrir o player nativo: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void consumeLastPlaybackProgress(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences("veloplayer_progress", Context.MODE_PRIVATE);
            boolean hasProgress = prefs.getBoolean("hasProgress", false);
            JSObject result = new JSObject();
            if (!hasProgress) {
                result.put("hasProgress", false);
                call.resolve(result);
                return;
            }
            String url = prefs.getString("url", "");
            String title = prefs.getString("title", "");
            long positionMs = prefs.getLong("positionMs", 0L);
            long durationMs = prefs.getLong("durationMs", 0L);
            prefs.edit().clear().apply();

            result.put("hasProgress", url != null && !url.isEmpty() && durationMs > 0L && positionMs > 0L);
            result.put("url", url != null ? url : "");
            result.put("title", title != null ? title : "");
            result.put("positionMs", positionMs);
            result.put("durationMs", durationMs);
            call.resolve(result);
        } catch (Exception ex) {
            JSObject fallback = new JSObject();
            fallback.put("hasProgress", false);
            call.resolve(fallback);
        }
    }
}
