package com.veloplayer.app;

import android.content.Intent;
import android.net.Uri;

import androidx.appcompat.app.AppCompatActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", true);
        result.put("engine", "exoplayer-media3");
        call.resolve(result);
    }

    @PluginMethod
    public void play(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String title = call.getString("title", "Reprodução");
        String group = call.getString("group", "");
        boolean coverFit = Boolean.TRUE.equals(call.getBoolean("coverFit", false));

        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("URL de reprodução não informada.");
            return;
        }

        String trimmedUrl = rawUrl.trim();
        Uri parsed = Uri.parse(trimmedUrl);
        String scheme = parsed.getScheme();
        String host = parsed.getHost();

        if (scheme == null
                || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))
                || host == null
                || host.trim().isEmpty()) {
            call.reject("Apenas URLs HTTP ou HTTPS válidas podem ser abertas no player nativo.");
            return;
        }

        AppCompatActivity activity = getActivity();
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
