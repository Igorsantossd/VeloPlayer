package com.veloplayer.app;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@UnstableApi
public class NativePlayerActivity extends AppCompatActivity {

    public static final String EXTRA_URL = "veloplayer_extra_url";
    public static final String EXTRA_TITLE = "veloplayer_extra_title";
    public static final String EXTRA_GROUP = "veloplayer_extra_group";
    public static final String EXTRA_COVER_FIT = "veloplayer_extra_cover_fit";
    public static final String EXTRA_EPG_NOW = "veloplayer_extra_epg_now";
    public static final String EXTRA_EPG_NOW_TIME = "veloplayer_extra_epg_now_time";
    public static final String EXTRA_EPG_NEXT = "veloplayer_extra_epg_next";
    public static final String EXTRA_EPG_NEXT_TIME = "veloplayer_extra_epg_next_time";
    public static final String EXTRA_EPG_PROGRESS = "veloplayer_extra_epg_progress";
    public static final String EXTRA_IS_LIVE = "veloplayer_extra_is_live";

    private static final int[] RESIZE_MODES = new int[] {
            AspectRatioFrameLayout.RESIZE_MODE_FILL,
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
            AspectRatioFrameLayout.RESIZE_MODE_FIT
    };
    private static final String[] RESIZE_LABELS = new String[] {
            "Preencher",
            "Zoom",
            "Ajustar"
    };

    private static final ExecutorService PROBE_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final String DEFAULT_USER_AGENT = "VeloPlayer/1.0 (Android; ExoPlayer)";

    private static class PlaybackAttempt {
        final String url;
        final boolean forceHls;
        final boolean forceTs;

        PlaybackAttempt(String url, boolean forceHls, boolean forceTs) {
            this.url = url;
            this.forceHls = forceHls;
            this.forceTs = forceTs;
        }

        String key() {
            return url + "|" + forceHls + "|" + forceTs;
        }
    }

    private ExoPlayer player;
    private PlayerView playerView;
    private LinearLayout topBar;
    private LinearLayout epgBottomBar;
    private LinearLayout loadingOverlay;
    private LinearLayout errorOverlay;
    private TextView errorMessageView;
    private TextView subtitleView;
    private TextView resolutionBadgeView;
    private Button resizeButton;
    private Button retryButton;

    private String streamUrl = "";
    private String streamTitle = "Reprodução";
    private String streamGroup = "";
    private String streamEpgNow = "";
    private String streamEpgNowTime = "";
    private String streamEpgNext = "";
    private String streamEpgNextTime = "";
    private int streamEpgProgress = 0;
    private boolean streamIsLive = false;
    private int resizeModeIndex = 0;
    private long savedPositionMs = 0L;

    private List<PlaybackAttempt> attempts = new ArrayList<>();
    private int currentAttemptIndex = 0;
    private int probeGeneration = 0;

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
        streamEpgNow = intent != null && intent.getStringExtra(EXTRA_EPG_NOW) != null
                ? intent.getStringExtra(EXTRA_EPG_NOW).trim()
                : "";
        streamEpgNowTime = intent != null && intent.getStringExtra(EXTRA_EPG_NOW_TIME) != null
                ? intent.getStringExtra(EXTRA_EPG_NOW_TIME).trim()
                : "";
        streamEpgNext = intent != null && intent.getStringExtra(EXTRA_EPG_NEXT) != null
                ? intent.getStringExtra(EXTRA_EPG_NEXT).trim()
                : "";
        streamEpgNextTime = intent != null && intent.getStringExtra(EXTRA_EPG_NEXT_TIME) != null
                ? intent.getStringExtra(EXTRA_EPG_NEXT_TIME).trim()
                : "";
        streamEpgProgress = intent != null
                ? Math.max(0, Math.min(100, intent.getIntExtra(EXTRA_EPG_PROGRESS, 0)))
                : 0;
        streamIsLive = intent != null && intent.getBooleanExtra(EXTRA_IS_LIVE, false);
        boolean initialCoverFit = intent == null || intent.getBooleanExtra(EXTRA_COVER_FIT, true);
        resizeModeIndex = initialCoverFit ? 0 : 2;

        attempts = buildAttempts(streamUrl);
        currentAttemptIndex = 0;

        buildLayout();
        enterImmersiveMode();

        if (!isValidHttpUrl(streamUrl)) {
            showError("Endereço inválido. Use apenas links HTTP ou HTTPS.");
        } else {
            // Start preparing immediately for fastest possible first frame
            initPlayer();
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

    private List<PlaybackAttempt> buildAttempts(String originalUrl) {
        List<PlaybackAttempt> list = new ArrayList<>();
        Set<String> seen = new HashSet<>();

        if (originalUrl == null || originalUrl.trim().isEmpty()) {
            return list;
        }
        String url = originalUrl.trim();
        String lower = url.toLowerCase();

        boolean looksHls = looksLikeHls(lower);
        boolean looksTs = lower.contains(".ts") || lower.contains("output=ts") || lower.contains("output=mpegts");

        if (looksHls) {
            addUnique(list, seen, new PlaybackAttempt(url, true, false));
            addUnique(list, seen, new PlaybackAttempt(url, false, false));
            String asTs = swapExtensionOrOutput(url, ".m3u8", ".ts", "m3u8", "ts");
            if (!asTs.equals(url)) {
                addUnique(list, seen, new PlaybackAttempt(asTs, false, true));
                addUnique(list, seen, new PlaybackAttempt(asTs, false, false));
            }
        } else if (looksTs) {
            addUnique(list, seen, new PlaybackAttempt(url, false, true));
            addUnique(list, seen, new PlaybackAttempt(url, false, false));
            addUnique(list, seen, new PlaybackAttempt(url, true, false));
            String asHls = swapExtensionOrOutput(url, ".ts", ".m3u8", "ts", "m3u8");
            if (!asHls.equals(url)) {
                addUnique(list, seen, new PlaybackAttempt(asHls, true, false));
            }
        } else {
            // Extensionless IPTV stream URLs (e.g. http://dns/user/pass/12345):
            // Try HLS manifest first, then raw progressive/MPEG-TS, then explicit .m3u8 / .ts
            addUnique(list, seen, new PlaybackAttempt(url, true, false));
            addUnique(list, seen, new PlaybackAttempt(url, false, true));
            addUnique(list, seen, new PlaybackAttempt(url, false, false));
            if (isNumericStreamPath(url)) {
                addUnique(list, seen, new PlaybackAttempt(url + ".m3u8", true, false));
                addUnique(list, seen, new PlaybackAttempt(url + ".ts", false, true));
            }
        }

        return list;
    }

    private void addUnique(List<PlaybackAttempt> list, Set<String> seen, PlaybackAttempt attempt) {
        if (attempt.url != null && isValidHttpUrl(attempt.url) && seen.add(attempt.key())) {
            list.add(attempt);
        }
    }

    private boolean isNumericStreamPath(String url) {
        if (url.contains("?") || url.contains("#")) {
            return false;
        }
        return url.matches(".*/\\d+$");
    }

    private String swapExtensionOrOutput(String url, String fromExt, String toExt, String fromOut, String toOut) {
        String updated = url;
        if (updated.toLowerCase().contains(fromExt)) {
            updated = updated.replaceAll("(?i)" + java.util.regex.Pattern.quote(fromExt) + "(\\?|$)", toExt + "$1");
        }
        if (updated.toLowerCase().contains("output=" + fromOut)) {
            updated = updated.replaceAll("(?i)output=" + java.util.regex.Pattern.quote(fromOut), "output=" + toOut);
        }
        return updated;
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
        playerView.setControllerShowTimeoutMs(3500);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER);
        playerView.setResizeMode(RESIZE_MODES[resizeModeIndex]);
        playerView.setControllerVisibilityListener(
                (PlayerView.ControllerVisibilityListener) visibility -> {
                    boolean showHud = errorOverlay == null || errorOverlay.getVisibility() != View.VISIBLE;
                    if (topBar != null && showHud) {
                        topBar.setVisibility(visibility);
                    }
                    if (epgBottomBar != null && showHud) {
                        epgBottomBar.setVisibility(visibility);
                    }
                    if (visibility == View.GONE) {
                        enterImmersiveMode();
                    }
                }
        );
        root.addView(playerView);

        // Sleek obsidian buffering overlay shown while locking onto stream
        loadingOverlay = new LinearLayout(this);
        loadingOverlay.setOrientation(LinearLayout.VERTICAL);
        loadingOverlay.setGravity(Gravity.CENTER);
        loadingOverlay.setBackgroundColor(Color.argb(145, 5, 8, 15));
        loadingOverlay.setClickable(false);
        loadingOverlay.setFocusable(false);
        loadingOverlay.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        spinner.getIndeterminateDrawable().setColorFilter(
                Color.rgb(56, 189, 248),
                android.graphics.PorterDuff.Mode.SRC_IN
        );
        LinearLayout.LayoutParams spinParams = new LinearLayout.LayoutParams(dp(42), dp(42));
        spinner.setLayoutParams(spinParams);
        loadingOverlay.addView(spinner);

        TextView loadingLabel = new TextView(this);
        loadingLabel.setText(streamTitle);
        loadingLabel.setTextColor(Color.WHITE);
        loadingLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        loadingLabel.setTypeface(Typeface.DEFAULT_BOLD);
        loadingLabel.setMaxLines(1);
        loadingLabel.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams loadLabelParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        loadLabelParams.setMargins(dp(24), dp(12), dp(24), 0);
        loadingLabel.setLayoutParams(loadLabelParams);
        loadingOverlay.addView(loadingLabel);

        TextView loadingSub = new TextView(this);
        loadingSub.setText("Conectando em tela cheia...");
        loadingSub.setTextColor(Color.rgb(125, 211, 252));
        loadingSub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        LinearLayout.LayoutParams loadSubParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        loadSubParams.setMargins(0, dp(4), 0, 0);
        loadingSub.setLayoutParams(loadSubParams);
        loadingOverlay.addView(loadingSub);
        root.addView(loadingOverlay);

        // Error overlay sits underneath topBar so title & header actions stay crisp and clickable
        errorOverlay = new LinearLayout(this);
        errorOverlay.setOrientation(LinearLayout.VERTICAL);
        errorOverlay.setGravity(Gravity.CENTER);
        errorOverlay.setBackgroundColor(Color.argb(232, 7, 9, 13));
        errorOverlay.setPadding(dp(24), dp(72), dp(24), dp(24));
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

        retryButton = makeActionButton("Tentar novamente", Color.rgb(217, 119, 6));
        retryButton.setOnClickListener(v -> restartFromFirstAttempt());
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        retryParams.setMarginEnd(dp(12));
        retryButton.setLayoutParams(retryParams);
        errorActions.addView(retryButton);

        Button exitBtn = makeActionButton("Voltar", Color.rgb(30, 38, 55));
        exitBtn.setOnClickListener(v -> finish());
        errorActions.addView(exitBtn);

        errorOverlay.addView(errorActions);
        root.addView(errorOverlay);

        // Top futuristic obsidian glass HUD bar
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(16), dp(14), dp(16), dp(18));
        GradientDrawable topGradient = new GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                new int[] { Color.argb(232, 5, 8, 15), Color.argb(140, 5, 8, 15), Color.argb(0, 5, 8, 15) }
        );
        topBar.setBackground(topGradient);
        FrameLayout.LayoutParams topBarParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
        );
        topBar.setLayoutParams(topBarParams);

        Button backBtn = makeActionButton("← Voltar", Color.argb(210, 12, 18, 32));
        backBtn.setOnClickListener(v -> finish());
        topBar.addView(backBtn);

        LinearLayout titleBox = new LinearLayout(this);
        titleBox.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams titleBoxParams = new LinearLayout.LayoutParams(
                0,
                LinearLayout.LayoutParams.WRAP_CONTENT,
                1f
        );
        titleBoxParams.setMargins(dp(14), 0, dp(14), 0);
        titleBox.setLayoutParams(titleBoxParams);

        LinearLayout titleRow = new LinearLayout(this);
        titleRow.setOrientation(LinearLayout.HORIZONTAL);
        titleRow.setGravity(Gravity.CENTER_VERTICAL);

        TextView titleView = new TextView(this);
        titleView.setText(streamTitle);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setMaxLines(1);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleRow.addView(titleView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
                0f
        ));

        resolutionBadgeView = new TextView(this);
        resolutionBadgeView.setTextColor(Color.rgb(56, 189, 248));
        resolutionBadgeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        resolutionBadgeView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        resolutionBadgeView.setVisibility(View.GONE);
        LinearLayout.LayoutParams resParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        resParams.setMarginStart(dp(10));
        resolutionBadgeView.setLayoutParams(resParams);
        titleRow.addView(resolutionBadgeView);

        titleBox.addView(titleRow);

        subtitleView = new TextView(this);
        String initialSubtitle = buildSubtitleText(null);
        subtitleView.setText(initialSubtitle);
        subtitleView.setTextColor(Color.rgb(148, 163, 184));
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        subtitleView.setMaxLines(1);
        subtitleView.setEllipsize(TextUtils.TruncateAt.END);
        if (initialSubtitle.isEmpty()) {
            subtitleView.setVisibility(View.GONE);
        }
        titleBox.addView(subtitleView);
        topBar.addView(titleBox);

        resizeButton = makeActionButton(RESIZE_LABELS[resizeModeIndex], Color.argb(210, 12, 18, 32));
        resizeButton.setOnClickListener(v -> cycleResizeMode());
        LinearLayout.LayoutParams resizeParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        resizeParams.setMarginEnd(dp(8));
        resizeButton.setLayoutParams(resizeParams);
        topBar.addView(resizeButton);

        Button reloadBtn = makeActionButton("↻", Color.argb(210, 12, 18, 32));
        reloadBtn.setOnClickListener(v -> restartFromFirstAttempt());
        topBar.addView(reloadBtn);

        root.addView(topBar);

        // Futuristic bottom EPG glass strip (shown above ExoPlayer's native transport bar when visible)
        if (!streamEpgNow.isEmpty() || !streamEpgNext.isEmpty()) {
            epgBottomBar = new LinearLayout(this);
            epgBottomBar.setOrientation(LinearLayout.VERTICAL);
            epgBottomBar.setPadding(dp(16), dp(10), dp(16), dp(10));
            epgBottomBar.setBackground(roundedBg(
                    Color.argb(220, 7, 11, 22),
                    12,
                    Color.argb(95, 56, 189, 248)
            ));
            FrameLayout.LayoutParams epgParams = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.BOTTOM
            );
            int marginBottom = streamIsLive ? dp(58) : dp(96);
            epgParams.setMargins(dp(18), 0, dp(18), marginBottom);
            epgBottomBar.setLayoutParams(epgParams);

            if (!streamEpgNow.isEmpty()) {
                LinearLayout nowRow = new LinearLayout(this);
                nowRow.setOrientation(LinearLayout.HORIZONTAL);
                nowRow.setGravity(Gravity.CENTER_VERTICAL);

                TextView nowText = new TextView(this);
                nowText.setText("Agora · " + streamEpgNow);
                nowText.setTextColor(Color.WHITE);
                nowText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
                nowText.setTypeface(Typeface.DEFAULT_BOLD);
                nowText.setMaxLines(1);
                nowText.setEllipsize(TextUtils.TruncateAt.END);
                nowRow.addView(nowText, new LinearLayout.LayoutParams(
                        0,
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        1f
                ));

                if (!streamEpgNowTime.isEmpty()) {
                    TextView nowTimeView = new TextView(this);
                    nowTimeView.setText(streamEpgNowTime);
                    nowTimeView.setTextColor(Color.rgb(125, 211, 252));
                    nowTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
                    nowTimeView.setTypeface(Typeface.MONOSPACE);
                    LinearLayout.LayoutParams ntParams = new LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.WRAP_CONTENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                    );
                    ntParams.setMarginStart(dp(10));
                    nowTimeView.setLayoutParams(ntParams);
                    nowRow.addView(nowTimeView);
                }
                epgBottomBar.addView(nowRow);

                // Sleek cyan EPG progress bar (weighted fill for consistent rendering across Android TV/phones)
                LinearLayout.LayoutParams barRowParams = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        dp(3)
                );
                barRowParams.setMargins(0, dp(6), 0, 0);
                View fill = new View(this);
                fill.setBackground(roundedBg(Color.rgb(56, 189, 248), 3, Color.TRANSPARENT));
                LinearLayout progressLine = new LinearLayout(this);
                progressLine.setOrientation(LinearLayout.HORIZONTAL);
                progressLine.setBackground(roundedBg(Color.argb(55, 255, 255, 255), 3, Color.TRANSPARENT));
                progressLine.setLayoutParams(barRowParams);
                progressLine.setWeightSum(100f);
                progressLine.addView(fill, new LinearLayout.LayoutParams(
                        0,
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        Math.max(2f, (float) streamEpgProgress)
                ));
                View rest = new View(this);
                progressLine.addView(rest, new LinearLayout.LayoutParams(
                        0,
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        Math.max(0f, 100f - Math.max(2f, (float) streamEpgProgress))
                ));
                epgBottomBar.addView(progressLine);
            }

            if (!streamEpgNext.isEmpty()) {
                TextView nextView = new TextView(this);
                String nextPrefix = streamEpgNextTime.isEmpty() ? "A seguir · " : "A seguir (" + streamEpgNextTime + ") · ";
                nextView.setText(nextPrefix + streamEpgNext);
                nextView.setTextColor(Color.rgb(148, 163, 184));
                nextView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
                nextView.setMaxLines(1);
                nextView.setEllipsize(TextUtils.TruncateAt.END);
                LinearLayout.LayoutParams nextParams = new LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                );
                nextParams.setMargins(0, dp(5), 0, 0);
                nextView.setLayoutParams(nextParams);
                epgBottomBar.addView(nextView);
            }

            root.addView(epgBottomBar);
        }

        // Keep controls safely inside camera cutouts, notches, and TV overscan edges
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets safe = insets.getInsets(
                    WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.systemBars()
            );
            int baseH = dp(16);
            int baseV = dp(14);
            if (topBar != null) {
                topBar.setPadding(
                        baseH + safe.left,
                        baseV + safe.top,
                        baseH + safe.right,
                        dp(18)
                );
            }
            if (epgBottomBar != null) {
                FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) epgBottomBar.getLayoutParams();
                int marginBottom = streamIsLive ? dp(58) : dp(96);
                lp.setMargins(dp(18) + safe.left, 0, dp(18) + safe.right, marginBottom + safe.bottom);
                epgBottomBar.setLayoutParams(lp);
            }
            if (errorOverlay != null) {
                errorOverlay.setPadding(
                        dp(24) + safe.left,
                        dp(72) + safe.top,
                        dp(24) + safe.right,
                        dp(24) + safe.bottom
                );
            }
            return insets;
        });

        setContentView(root);
    }

    private void restartFromFirstAttempt() {
        probeGeneration++;
        currentAttemptIndex = 0;
        savedPositionMs = 0L;
        hideError();
        if (player == null) {
            initPlayer();
        } else {
            prepareCurrentAttempt();
        }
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
                roundedBg(bgColor, 10, Color.rgb(56, 189, 248))
        );
        states.addState(
                new int[] { android.R.attr.state_pressed },
                roundedBg(bgColor, 10, Color.argb(220, 125, 211, 252))
        );
        states.addState(
                new int[] {},
                roundedBg(bgColor, 10, Color.argb(75, 148, 163, 184))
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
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

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enterImmersiveMode();
        }
    }

    private void initPlayer() {
        if (!isValidHttpUrl(streamUrl) || player != null) {
            return;
        }

        Map<String, String> defaultHeaders = new HashMap<>();
        defaultHeaders.put("Accept", "*/*");

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(6000)
                .setReadTimeoutMs(10000)
                .setUserAgent(DEFAULT_USER_AGENT)
                .setDefaultRequestProperties(defaultHeaders);

        // Ultra-fast startup buffer profile: first frame in ~500ms while keeping smooth playback
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(8000, 25000, 500, 1200)
                .setPrioritizeTimeOverSizeThresholds(true)
                .setBackBuffer(2000, false)
                .build();

        // Faster live TS lock while preserving non-IDR keyframe support for 4K/HEVC streams
        DefaultExtractorsFactory extractorsFactory = new DefaultExtractorsFactory()
                .setConstantBitrateSeekingEnabled(true)
                .setTsExtractorFlags(
                        DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                                | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
                )
                .setTsExtractorTimestampSearchBytes(112800 * 4);

        DefaultMediaSourceFactory mediaSourceFactory =
                new DefaultMediaSourceFactory(httpFactory, extractorsFactory);

        // Prefer maximum available quality up to true 4K UHD (3840x2160) with HEVC/H.264 priority
        DefaultTrackSelector trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(
                trackSelector.buildUponParameters()
                        .setMaxVideoSize(3840, 2160)
                        .setPreferredVideoMimeTypes(MimeTypes.VIDEO_H265, MimeTypes.VIDEO_H264)
                        .setAllowVideoMixedMimeTypeAdaptiveness(true)
                        .setAllowVideoNonSeamlessAdaptiveness(true)
                        .setExceedVideoConstraintsIfNecessary(true)
                        .setForceHighestSupportedBitrate(true)
                        .build()
        );

        player = new ExoPlayer.Builder(this)
                .setLoadControl(loadControl)
                .setTrackSelector(trackSelector)
                .setMediaSourceFactory(mediaSourceFactory)
                .setVideoScalingMode(C.VIDEO_SCALING_MODE_SCALE_TO_FIT)
                .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_BUFFERING) {
                    if (loadingOverlay != null && (errorOverlay == null || errorOverlay.getVisibility() != View.VISIBLE)) {
                        loadingOverlay.setVisibility(View.VISIBLE);
                    }
                } else if (playbackState == Player.STATE_READY) {
                    probeGeneration++;
                    hideError();
                    if (loadingOverlay != null) {
                        loadingOverlay.setVisibility(View.GONE);
                    }
                } else if (playbackState == Player.STATE_ENDED || playbackState == Player.STATE_IDLE) {
                    if (loadingOverlay != null) {
                        loadingOverlay.setVisibility(View.GONE);
                    }
                }
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                if (videoSize.width <= 0 || videoSize.height <= 0) {
                    return;
                }
                String tier;
                if (videoSize.height >= 2000 || videoSize.width >= 3600) {
                    tier = "4K";
                } else if (videoSize.height >= 1000 || videoSize.width >= 1800) {
                    tier = "FHD";
                } else if (videoSize.height >= 700 || videoSize.width >= 1200) {
                    tier = "HD";
                } else {
                    tier = "SD";
                }
                if (resolutionBadgeView != null) {
                    resolutionBadgeView.setText(tier);
                    resolutionBadgeView.setVisibility(View.VISIBLE);
                }
                if (subtitleView != null) {
                    String resLabel = videoSize.width + "×" + videoSize.height;
                    subtitleView.setText(buildSubtitleText(resLabel));
                    subtitleView.setVisibility(View.VISIBLE);
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (shouldRetryNextAttempt(error) && currentAttemptIndex + 1 < attempts.size()) {
                    currentAttemptIndex++;
                    prepareCurrentAttempt();
                    return;
                }
                String fallbackMsg = mapPlaybackError(error);
                showError(fallbackMsg);

                // Run a fast background probe to surface exact server response when container/manifest fails
                if (isParsingError(error.errorCode)) {
                    final int gen = ++probeGeneration;
                    final String target = streamUrl;
                    probeStreamDiagnostics(target, gen, fallbackMsg);
                }
            }
        });

        playerView.setPlayer(player);
        prepareCurrentAttempt();
    }

    private boolean isParsingError(int code) {
        return code == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED
                || code == PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED
                || code == PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED
                || code == PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED;
    }

    private boolean shouldRetryNextAttempt(PlaybackException error) {
        int code = error.errorCode;
        return isParsingError(code)
                || code == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS
                || code == PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND
                || code == PlaybackException.ERROR_CODE_IO_UNSPECIFIED;
    }

    private boolean looksLikeHls(String urlLower) {
        return urlLower.contains(".m3u8")
                || urlLower.contains("type=m3u8")
                || urlLower.contains("output=m3u8");
    }

    private void prepareCurrentAttempt() {
        if (player == null || attempts.isEmpty()) {
            return;
        }
        int idx = Math.max(0, Math.min(currentAttemptIndex, attempts.size() - 1));
        PlaybackAttempt attempt = attempts.get(idx);

        MediaItem.Builder builder = new MediaItem.Builder()
                .setUri(Uri.parse(attempt.url))
                .setLiveConfiguration(
                        new MediaItem.LiveConfiguration.Builder()
                                .setMaxPlaybackSpeed(1.02f)
                                .build()
                );
        if (attempt.forceHls) {
            builder.setMimeType(MimeTypes.APPLICATION_M3U8);
        } else if (attempt.forceTs) {
            builder.setMimeType(MimeTypes.VIDEO_MP2T);
        }

        player.setMediaItem(builder.build());
        if (savedPositionMs > 0L) {
            player.seekTo(savedPositionMs);
        }
        player.setPlayWhenReady(true);
        player.prepare();
    }

    private String buildSubtitleText(String resLabel) {
        String grp = streamGroup != null ? streamGroup.trim() : "";
        if (!grp.isEmpty() && resLabel != null && !resLabel.isEmpty()) {
            return grp + " · " + resLabel;
        }
        if (!grp.isEmpty()) {
            return grp;
        }
        return resLabel != null ? resLabel : "";
    }

    private void probeStreamDiagnostics(String startUrl, int expectedGen, String fallbackMsg) {
        PROBE_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String current = startUrl;
                int status = 0;
                for (int hop = 0; hop <= 6; hop++) {
                    if (!isValidHttpUrl(current)) {
                        return;
                    }
                    URL url = new URL(current);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(5000);
                    conn.setReadTimeout(6000);
                    conn.setRequestProperty("User-Agent", DEFAULT_USER_AGENT);
                    conn.setRequestProperty("Accept", "*/*");
                    conn.setRequestProperty("Connection", "close");

                    status = conn.getResponseCode();
                    if (status == HttpURLConnection.HTTP_MOVED_PERM
                            || status == HttpURLConnection.HTTP_MOVED_TEMP
                            || status == HttpURLConnection.HTTP_SEE_OTHER
                            || status == 307
                            || status == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (location == null || location.trim().isEmpty()) {
                            break;
                        }
                        current = new URL(url, location.trim()).toString();
                        continue;
                    }
                    break;
                }

                if (conn == null) {
                    return;
                }

                String contentType = conn.getContentType() != null ? conn.getContentType().toLowerCase() : "";
                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                byte[] sample = readSampleBytes(stream, 240);
                String textSample = new String(sample, StandardCharsets.UTF_8)
                        .replaceAll("[\\r\\n\\t]+", " ")
                        .replaceAll("\\s+", " ")
                        .trim();

                String diagnosis = null;
                if (status >= 400) {
                    diagnosis = "O servidor recusou este canal (HTTP " + status + ").";
                } else if (sample.length == 0) {
                    diagnosis = "O servidor respondeu vazio (HTTP " + status + "). O canal pode estar offline ou sem conexões livres.";
                } else if (contentType.contains("text/html")
                        || textSample.toLowerCase().contains("<html")
                        || textSample.toLowerCase().contains("<!doctype")) {
                    diagnosis = "O servidor devolveu uma página HTML em vez de vídeo (Content-Type: "
                            + (contentType.isEmpty() ? "html" : contentType)
                            + "). Verifique se o servidor bloqueia o app/IP ou se a conta está sem conexões livres.";
                } else if (contentType.contains("application/json")
                        || (textSample.startsWith("{") && textSample.endsWith("}"))) {
                    diagnosis = "O servidor respondeu com erro em vez de vídeo: " + truncate(textSample, 140);
                } else if (contentType.contains("text/plain") && isMostlyPrintable(sample)) {
                    diagnosis = "O servidor enviou texto em vez de vídeo: \"" + truncate(textSample, 140) + "\"";
                }

                if (diagnosis != null) {
                    final String msg = diagnosis;
                    runOnUiThread(() -> {
                        if (expectedGen == probeGeneration
                                && !isFinishing()
                                && !isDestroyed()
                                && errorOverlay != null
                                && errorOverlay.getVisibility() == View.VISIBLE) {
                            errorMessageView.setText(msg);
                        }
                    });
                }
            } catch (Exception ignored) {
                // Keep fallback message already displayed
                runOnUiThread(() -> {
                    if (expectedGen == probeGeneration
                            && !isFinishing()
                            && !isDestroyed()
                            && errorMessageView != null
                            && errorMessageView.getText().length() == 0) {
                        errorMessageView.setText(fallbackMsg);
                    }
                });
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private byte[] readSampleBytes(InputStream in, int maxBytes) throws Exception {
        if (in == null) {
            return new byte[0];
        }
        try (InputStream input = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[Math.min(maxBytes, 256)];
            int total = 0;
            int read;
            while (total < maxBytes && (read = input.read(buf, 0, Math.min(buf.length, maxBytes - total))) != -1) {
                out.write(buf, 0, read);
                total += read;
            }
            return out.toByteArray();
        }
    }

    private boolean isMostlyPrintable(byte[] bytes) {
        if (bytes.length == 0) return false;
        int printable = 0;
        for (byte b : bytes) {
            int c = b & 0xFF;
            if (c == 9 || c == 10 || c == 13 || (c >= 32 && c <= 126) || c >= 192) {
                printable++;
            }
        }
        return printable >= (bytes.length * 0.85);
    }

    private String truncate(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max) + "...";
    }

    private String mapPlaybackError(PlaybackException error) {
        Throwable cause = error.getCause();
        String detail = cause != null && cause.getMessage() != null ? " (" + cause.getMessage() + ")" : "";
        switch (error.errorCode) {
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED:
            case PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT:
                return "Falha de conexão com o servidor. Verifique sua internet ou se o canal está online." + detail;
            case PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS:
                return "O servidor recusou o acesso ou o link expirou." + detail;
            case PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED:
                return "O servidor não entregou um vídeo HLS/MPEG-TS válido para este canal (verificando resposta do servidor...)";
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
        if (loadingOverlay != null) {
            loadingOverlay.setVisibility(View.GONE);
        }
        if (errorMessageView != null) {
            errorMessageView.setText(message);
        }
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.VISIBLE);
        }
        if (topBar != null) {
            topBar.setVisibility(View.VISIBLE);
        }
        if (epgBottomBar != null) {
            epgBottomBar.setVisibility(View.GONE);
        }
        if (retryButton != null) {
            retryButton.requestFocus();
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            finish();
            return true;
        }
        if (errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE) {
            return super.onKeyDown(keyCode, event);
        }
        if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_ENTER
                || keyCode == KeyEvent.KEYCODE_MENU
                || keyCode == KeyEvent.KEYCODE_DPAD_UP
                || keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
            if (playerView != null && !playerView.isControllerFullyVisible()) {
                playerView.showController();
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    private void hideError() {
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
    }

    private void releasePlayer() {
        probeGeneration++;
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
