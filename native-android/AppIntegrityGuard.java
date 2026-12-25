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

    private static String toHexSha256(byte[] certBytes) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(certBytes);
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format(Locale.US, "%02X", b & 0xFF));
            }
            return sb.toString();
        } catch (Exception ignored) {
            return "";
        }
    }

    private static java.util.List<String> readAllSigningCertSha256(Context context) {
        java.util.List<String> hashes = new java.util.ArrayList<>();
        Context safeCtx = context.getApplicationContext() != null ? context.getApplicationContext() : context;
        PackageManager pm = safeCtx.getPackageManager();
        String pkg = safeCtx.getPackageName();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                if (info != null && info.signingInfo != null) {
                    Signature[] contentSigs = info.signingInfo.getApkContentsSigners();
                    if (contentSigs != null) {
                        for (Signature s : contentSigs) {
                            String h = toHexSha256(s.toByteArray());
                            if (!h.isEmpty() && !hashes.contains(h)) {
                                hashes.add(h);
                            }
                        }
                    }
                    Signature[] historySigs = info.signingInfo.getSigningCertificateHistory();
                    if (historySigs != null) {
                        for (Signature s : historySigs) {
                            String h = toHexSha256(s.toByteArray());
                            if (!h.isEmpty() && !hashes.contains(h)) {
                                hashes.add(h);
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
                // Fall through to legacy GET_SIGNATURES
            }
        }

        if (hashes.isEmpty()) {
            try {
                @SuppressWarnings("deprecation")
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                if (info != null && info.signatures != null) {
                    for (Signature s : info.signatures) {
                        String h = toHexSha256(s.toByteArray());
                        if (!h.isEmpty() && !hashes.contains(h)) {
                            hashes.add(h);
                        }
                    }
                }
            } catch (Exception ignored) {
                // Handled by caller
            }
        }
        return hashes;
    }

    private static boolean isInsideClonerEnvironment(Context context) {
        try {
            Context safeCtx = context.getApplicationContext() != null ? context.getApplicationContext() : context;
            String path = safeCtx.getFilesDir().getAbsolutePath().toLowerCase(Locale.US);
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
        Context safeCtx = context.getApplicationContext() != null ? context.getApplicationContext() : context;
        String pkg = safeCtx.getPackageName() != null ? safeCtx.getPackageName() : "";
        java.util.List<String> actualSigs = readAllSigningCertSha256(safeCtx);
        String primarySig = actualSigs.isEmpty() ? "" : actualSigs.get(0);

        if (!EXPECTED_PACKAGE.equals(pkg)) {
            return new Result(
                    false,
                    "Pacote não autorizado. Este aplicativo só funciona com a identidade oficial.",
                    pkg,
                    primarySig
            );
        }

        String expectedSig = normalizeHex(BuildConfig.EXPECTED_CERT_SHA256);
        if (expectedSig.length() == 64 && expectedSig.matches("^[0-9A-F]{64}$")) {
            boolean matched = false;
            for (String candidate : actualSigs) {
                if (constantTimeEquals(expectedSig, normalizeHex(candidate))) {
                    matched = true;
                    primarySig = candidate;
                    break;
                }
            }
            if (!matched) {
                return new Result(
                        false,
                        "Assinatura do aplicativo inválida ou modificada.",
                        pkg,
                        primarySig
                );
            }
        }

        if (isInsideClonerEnvironment(safeCtx)) {
            return new Result(
                    false,
                    "Execução bloqueada em aplicativo clonador ou espaço virtual.",
                    pkg,
                    primarySig
            );
        }

        if (hasRuntimeHookLibrary()) {
            return new Result(
                    false,
                    "Ambiente de modificação em tempo de execução detectado.",
                    pkg,
                    primarySig
            );
        }

        if (BuildConfig.STRICT_INTEGRITY) {
            boolean flagDebuggable = (safeCtx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            if (flagDebuggable || Debug.isDebuggerConnected() || Debug.waitingForDebugger()) {
                return new Result(
                        false,
                        "Modo de depuração não permitido nesta versão oficial.",
                        pkg,
                        primarySig
                );
            }
        }

        return new Result(true, "", pkg, primarySig);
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
