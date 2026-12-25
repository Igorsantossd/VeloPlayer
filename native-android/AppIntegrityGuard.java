package com.veloplayer.app;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.Debug;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.FileReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Runtime integrity and anti-repackaging guard for the official VeloPlayer client APK.
 * Blocks renamed packages, re-signed clones, virtual app cloners, runtime hooking tools,
 * and attached debuggers on strict release builds.
 */
public final class AppIntegrityGuard {

    private static final String EXPECTED_PACKAGE = "com.veloplayer.app";

    private static final String[] CLONER_PATH_MARKERS = new String[] {
            "com.lbe.parallel",
            "com.excelliance.dualaid",
            "com.ludashi.dualspace",
            "com.parallel.space",
            "io.va.exposed",
            "com.polestar.super.clone",
            "virtualapp"
    };

    private static final String[] HOOK_MARKERS = new String[] {
            "frida-agent",
            "frida-gadget",
            "xposedbridge",
            "libsubstrate.so"
    };

    private AppIntegrityGuard() {
    }

    public static final class Result {
        public final boolean valid;
        public final String reason;
        public final String packageName;
        public final String signatureSha256;

        Result(boolean valid, String reason, String packageName, String signatureSha256) {
            this.valid = valid;
            this.reason = reason;
            this.packageName = packageName;
            this.signatureSha256 = signatureSha256;
        }
    }

    private static String normalizeHex(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.replace(":", "").replace(" ", "").trim().toUpperCase(Locale.US);
    }

    private static String readSigningCertSha256(Context context) {
        try {
            PackageManager pm = context.getPackageManager();
            String pkg = context.getPackageName();
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? PackageManager.GET_SIGNING_CERTIFICATES
                    : PackageManager.GET_SIGNATURES;
            PackageInfo info = pm.getPackageInfo(pkg, flags);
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

    private static boolean isInsideClonerEnvironment(Context context) {
        try {
            String path = context.getFilesDir().getAbsolutePath().toLowerCase(Locale.US);
            for (String marker : CLONER_PATH_MARKERS) {
                if (path.contains(marker)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
            // Ignore filesystem restrictions
        }
        return false;
    }

    private static boolean hasRuntimeHookLibrary() {
        BufferedReader reader = null;
        try {
            reader = new BufferedReader(new FileReader("/proc/self/maps"));
            String line;
            while ((line = reader.readLine()) != null) {
                String lower = line.toLowerCase(Locale.US);
                for (String marker : HOOK_MARKERS) {
                    if (lower.contains(marker)) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {
            // Restricted SELinux environments may block /proc/self/maps reads
        } finally {
            if (reader != null) {
                try {
                    reader.close();
                } catch (Exception ignored) {
                    // Ignore close error
                }
            }
        }
        return false;
    }

    private static boolean constantTimeEquals(String a, String b) {
        byte[] aBytes = a.getBytes(StandardCharsets.UTF_8);
        byte[] bBytes = b.getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(aBytes, bBytes);
    }

    public static Result verify(Context context) {
        if (context == null) {
            return new Result(false, "Contexto inválido.", "", "");
        }
        String pkg = context.getPackageName() != null ? context.getPackageName() : "";
        String actualSig = readSigningCertSha256(context);

        if (!EXPECTED_PACKAGE.equals(pkg)) {
            return new Result(
                    false,
                    "Pacote não autorizado. Este aplicativo só funciona com a identidade oficial.",
                    pkg,
                    actualSig
            );
        }

        String expectedSig = normalizeHex(BuildConfig.EXPECTED_CERT_SHA256);
        if (!expectedSig.isEmpty()) {
            if (actualSig.isEmpty() || !constantTimeEquals(expectedSig, normalizeHex(actualSig))) {
                return new Result(
                        false,
                        "Assinatura do aplicativo inválida ou modificada.",
                        pkg,
                        actualSig
                );
            }
        }

        if (isInsideClonerEnvironment(context)) {
            return new Result(
                    false,
                    "Execução bloqueada em aplicativo clonador ou espaço virtual.",
                    pkg,
                    actualSig
            );
        }

        if (hasRuntimeHookLibrary()) {
            return new Result(
                    false,
                    "Ambiente de modificação em tempo de execução detectado.",
                    pkg,
                    actualSig
            );
        }

        if (BuildConfig.STRICT_INTEGRITY) {
            boolean flagDebuggable = (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            if (flagDebuggable || Debug.isDebuggerConnected() || Debug.waitingForDebugger()) {
                return new Result(
                        false,
                        "Modo de depuração não permitido nesta versão oficial.",
                        pkg,
                        actualSig
                );
            }
        }

        return new Result(true, "", pkg, actualSig);
    }

    public static boolean enforce(final Activity activity) {
        Result result = verify(activity);
        if (result.valid) {
            return true;
        }
        activity.runOnUiThread(() -> {
            try {
                Toast.makeText(activity, result.reason, Toast.LENGTH_LONG).show();
            } catch (Exception ignored) {
                // Ignore toast failure during teardown
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                activity.finishAndRemoveTask();
            } else {
                activity.finish();
            }
        });
        return false;
    }
}
