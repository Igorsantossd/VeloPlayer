package com.veloplayer.app;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

@UnstableApi
public class NativePlayerActivity extends AppCompatActivity {

    public static final String EXTRA_URL = "veloplayer_extra_url";
    public static final String EXTRA_TITLE = "veloplayer_extra_title";
    public static final String EXTRA_GROUP = "veloplayer_extra_group";
    public static final String EXTRA_COVER_FIT = "veloplayer_extra_cover_fit";

    private static final int[] RESIZE_MODES = new int[] {
            AspectRatioFrameLayout.RESIZE_MODE_FIT,
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            AspectRatioFrameLayout.RESIZE_MODE_FILL
    };
    private static final String[] RESIZE_LABELS = new String[] {
            "Ajustar",
            "Zoom",
            "Preencher"
    };

    private ExoPlayer player;
    private PlayerView playerView;
    private LinearLayout topBar;
    private LinearLayout errorOverlay;
    private TextView errorMessageView;
    private Button resizeButton;

    private String streamUrl = "";
    private String streamTitle = "Reprodução";
    private String streamGroup = "";
    private int resizeModeIndex = 0;
    private boolean triedMimeFallback = false;
    private long savedPositionMs = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        Intent intent = getIntent();
        streamUrl = intent != null && intent.getStringExtra(EXTRA_URL) != null
                ? intent.getStringExtra(EXTRA_URL).trim()
                : "";
        streamTitle = intent != null && intent.getStringExtra(EXTRA_TITLE) != null
                ? intent.getStringExtra(EXTRA_TITLE)
                : "Reprodução";
        streamGroup = intent != null && intent.getStringExtra(EXTRA_GROUP) != null
                ? intent.getStringExtra(EXTRA_GROUP)
                : "";
        boolean initialCoverFit = intent != null && intent.getBooleanExtra(EXTRA_COVER_FIT, false);
        resizeModeIndex = initialCoverFit ? 1 : 0;

        buildLayout();
        enterImmersiveMode();

        if (!isValidHttpUrl(streamUrl)) {
            showError("Endereço inválido. Use apenas links HTTP ou HTTPS.");
        }
    }

    private boolean isValidHttpUrl(String value) {
        if (value == null || value.trim().isEmpty()) {
            return false;
        }
        Uri uri = Uri.parse(value.trim());
        String scheme = uri.getScheme();
        String host = uri.getHost();
        return scheme != null
                && ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                && host != null
                && !host.trim().isEmpty();
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }

    private GradientDrawable roundedBg(int color, int radiusDp, int strokeColor) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radiusDp));
        if (strokeColor != Color.TRANSPARENT) {
            drawable.setStroke(dp(1), strokeColor);
        }
        return drawable;
    }

    private void buildLayout() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        playerView = new PlayerView(this);
        playerView.setBackgroundColor(Color.BLACK);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        playerView.setUseController(true);
        playerView.setShowNextButton(false);
        playerView.setShowPreviousButton(false);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        playerView.setResizeMode(RESIZE_MODES[resizeModeIndex]);
        playerView.setControllerVisibilityListener(
                (PlayerView.ControllerVisibilityListener) visibility -> {
                    if (topBar != null && (errorOverlay == null || errorOverlay.getVisibility() != View.VISIBLE)) {
                        topBar.setVisibility(visibility);
                    }
                }
        );
        root.addView(playerView);

        // Top translucent bar with back button, stream title, resize toggle, reload
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(14), dp(12), dp(14), dp(12));
        GradientDrawable topGradient = new GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                new int[] { Color.argb(215, 7, 9, 13), Color.argb(0, 7, 9, 13) }
        );
        topBar.setBackground(topGradient);
        FrameLayout.LayoutParams topBarParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
        );
        topBar.setLayoutParams(topBarParams);

        Button backBtn = makeActionButton("← Voltar", Color.argb(180, 18, 22, 32));
        backBtn.setOnClickListener(v -> finish());
        topBar.addView(backBtn);

        LinearLayout titleBox = new LinearLayout(this);
        titleBox.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams titleBoxParams = new LinearLayout.LayoutParams(
                0,
                LinearLayout.LayoutParams.WRAP_CONTENT,
                1f
        );
        titleBoxParams.setMargins(dp(12), 0, dp(12), 0);
        titleBox.setLayoutParams(titleBoxParams);

        TextView titleView = new TextView(this);
        titleView.setText(streamTitle);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setMaxLines(1);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleBox.addView(titleView);

        if (streamGroup != null && !streamGroup.trim().isEmpty()) {
            TextView groupView = new TextView(this);
            groupView.setText(streamGroup);
            groupView.setTextColor(Color.rgb(180, 190, 205));
            groupView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            groupView.setMaxLines(1);
            groupView.setEllipsize(TextUtils.TruncateAt.END);
            titleBox.addView(groupView);
        }
        topBar.addView(titleBox);

        resizeButton = makeActionButton(RESIZE_LABELS[resizeModeIndex], Color.argb(180, 18, 22, 32));
        resizeButton.setOnClickListener(v -> cycleResizeMode());
        LinearLayout.LayoutParams resizeParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        resizeParams.setMarginEnd(dp(8));
        resizeButton.setLayoutParams(resizeParams);
        topBar.addView(resizeButton);

        Button reloadBtn = makeActionButton("↻", Color.argb(180, 18, 22, 32));
        reloadBtn.setOnClickListener(v -> {
            triedMimeFallback = false;
            savedPositionMs = 0L;
            hideError();
            prepareStream(true);
        });
        topBar.addView(reloadBtn);

        root.addView(topBar);

        // Error overlay
        errorOverlay = new LinearLayout(this);
        errorOverlay.setOrientation(LinearLayout.VERTICAL);
        errorOverlay.setGravity(Gravity.CENTER);
        errorOverlay.setBackgroundColor(Color.argb(230, 7, 9, 13));
        errorOverlay.setPadding(dp(24), dp(24), dp(24), dp(24));
        errorOverlay.setVisibility(View.GONE);
        errorOverlay.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        TextView errorTitle = new TextView(this);
        errorTitle.setText("Não foi possível reproduzir");
        errorTitle.setTextColor(Color.WHITE);
        errorTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        errorTitle.setTypeface(Typeface.DEFAULT_BOLD);
        errorTitle.setGravity(Gravity.CENTER);
        errorOverlay.addView(errorTitle);

        errorMessageView = new TextView(this);
        errorMessageView.setTextColor(Color.rgb(203, 213, 225));
        errorMessageView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        errorMessageView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams msgParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        msgParams.setMargins(0, dp(10), 0, dp(20));
        errorMessageView.setLayoutParams(msgParams);
        errorOverlay.addView(errorMessageView);

        LinearLayout errorActions = new LinearLayout(this);
        errorActions.setOrientation(LinearLayout.HORIZONTAL);
        errorActions.setGravity(Gravity.CENTER);

        Button retryBtn = makeActionButton("Tentar novamente", Color.rgb(217, 119, 6));
        retryBtn.setOnClickListener(v -> {
            triedMimeFallback = false;
            hideError();
            prepareStream(true);
        });
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        retryParams.setMarginEnd(dp(12));
        retryBtn.setLayoutParams(retryParams);
        errorActions.addView(retryBtn);

        Button exitBtn = makeActionButton("Voltar", Color.rgb(30, 38, 55));
        exitBtn.setOnClickListener(v -> finish());
        errorActions.addView(exitBtn);

        errorOverlay.addView(errorActions);
        root.addView(errorOverlay);

        // Keep controls safely inside camera cutouts, notches, and TV overscan edges
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets safe = insets.getInsets(
                    WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.systemBars()
            );
            int baseH = dp(14);
            int baseV = dp(12);
            if (topBar != null) {
                topBar.setPadding(
                        baseH + safe.left,
                        baseV + safe.top,
                        baseH + safe.right,
                        baseV
                );
            }
            if (errorOverlay != null) {
                errorOverlay.setPadding(
                        dp(24) + safe.left,
                        dp(24) + safe.top,
                        dp(24) + safe.right,
                        dp(24) + safe.bottom
                );
            }
            return insets;
        });

        setContentView(root);
    }

    private Button makeActionButton(String label, int bgColor) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        btn.setPadding(dp(14), dp(10), dp(14), dp(10));
        btn.setMinHeight(dp(44));
        btn.setMinimumHeight(dp(44));
        btn.setMinWidth(dp(44));
        btn.setMinimumWidth(dp(44));
        btn.setFocusable(true);
        btn.setFocusableInTouchMode(false);
        StateListDrawable states = new StateListDrawable();
        states.addState(
                new int[] { android.R.attr.state_focused },
                roundedBg(bgColor, 8, Color.WHITE)
        );
        states.addState(
                new int[] { android.R.attr.state_pressed },
                roundedBg(bgColor, 8, Color.argb(180, 255, 255, 255))
        );
        states.addState(
                new int[] {},
                roundedBg(bgColor, 8, Color.argb(65, 255, 255, 255))
        );
        btn.setBackground(states);
        return btn;
    }

    private void cycleResizeMode() {
        resizeModeIndex = (resizeModeIndex + 1) % RESIZE_MODES.length;
        if (playerView != null) {
            playerView.setResizeMode(RESIZE_MODES[resizeModeIndex]);
        }
        if (resizeButton != null) {
            resizeButton.setText(RESIZE_LABELS[resizeModeIndex]);
        }
    }

    private void enterImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    private void initPlayer() {
        if (!isValidHttpUrl(streamUrl) || player != null) {
            return;
        }

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(15000)
                .setReadTimeoutMs(20000)
                .setUserAgent("VeloPlayer/1.0 (Android; ExoPlayer)");

        DefaultMediaSourceFactory mediaSourceFactory = new DefaultMediaSourceFactory(httpFactory);

        player = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(mediaSourceFactory)
                .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_READY) {
                    hideError();
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (!triedMimeFallback && looksLikeHls(streamUrl)) {
                    triedMimeFallback = true;
                    prepareStream(false);
                    return;
                }
                showError(mapPlaybackError(error));
            }
        });

        playerView.setPlayer(player);
        prepareStream(looksLikeHls(streamUrl));
    }

    private boolean looksLikeHls(String url) {
        String lower = url.toLowerCase();
        return lower.contains(".m3u8") || lower.contains("type=m3u8") || lower.contains("output=m3u8");
    }

    private void prepareStream(boolean hintHls) {
        if (player == null) {
            return;
        }
        MediaItem.Builder builder = new MediaItem.Builder().setUri(Uri.parse(streamUrl));
        if (hintHls && looksLikeHls(streamUrl)) {
            builder.setMimeType(MimeTypes.APPLICATION_M3U8);
        }
        player.setMediaItem(builder.build());
        if (savedPositionMs > 0L) {
            player.seekTo(savedPositionMs);
        }
        player.setPlayWhenReady(true);
        player.prepare();
    }

    private String mapPlaybackError(PlaybackException error) {
        Throwable cause = error.getCause();
        String detail = cause != null && cause.getMessage() != null ? " (" + cause.getMessage() + ")" : "";
        switch (error.errorCode) {
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED:
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT:
                return "Falha de conexão com o servidor. Verifique sua internet ou se o link está online." + detail;
            case PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS:
                return "O servidor recusou o acesso ou o link expirou." + detail;
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED:
            case PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED:
                return "Formato de transmissão inválido ou não reconhecido pelo ExoPlayer." + detail;
            case PlaybackException.ERROR_CODE_DECODER_INIT_FAILED:
                return "Este aparelho não conseguiu iniciar o decodificador para este vídeo.";
            default:
                return "Erro ao abrir o fluxo no player nativo (" + error.getErrorCodeName() + ")." + detail;
        }
    }

    private void showError(String message) {
        if (errorMessageView != null) {
            errorMessageView.setText(message);
        }
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.VISIBLE);
        }
        if (topBar != null) {
            topBar.setVisibility(View.VISIBLE);
        }
    }

    private void hideError() {
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
    }

    private void releasePlayer() {
        if (player != null) {
            if (!player.isCurrentMediaItemLive()) {
                savedPositionMs = Math.max(0L, player.getCurrentPosition());
            } else {
                savedPositionMs = 0L;
            }
            if (playerView != null) {
                playerView.setPlayer(null);
            }
            player.release();
            player = null;
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        initPlayer();
    }

    @Override
    protected void onResume() {
        super.onResume();
        enterImmersiveMode();
        if (player == null) {
            initPlayer();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (player != null) {
            player.pause();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        releasePlayer();
    }

    @Override
    protected void onDestroy() {
        releasePlayer();
        super.onDestroy();
    }
}
