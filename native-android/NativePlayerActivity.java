package com.veloplayer.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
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
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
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

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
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
    public static final String EXTRA_EPG_SCHEDULE_JSON = "veloplayer_extra_epg_schedule_json";
    public static final String EXTRA_IS_LIVE = "veloplayer_extra_is_live";
    public static final String EXTRA_PRESENCE_COMMIT_URL = "veloplayer_extra_presence_commit_url";
    public static final String EXTRA_PRESENCE_DOC_NAME = "veloplayer_extra_presence_doc_name";
    public static final String EXTRA_PRESENCE_SESSION_START_MS = "veloplayer_extra_presence_session_start_ms";
    public static final String EXTRA_BACKUP_URLS_JSON = "veloplayer_extra_backup_urls_json";
    public static final String EXTRA_START_POSITION_MS = "veloplayer_extra_start_position_ms";
    public static final String EXTRA_ERROR_LOG_COMMIT_URL = "veloplayer_extra_error_log_commit_url";
    public static final String EXTRA_ERROR_LOG_DOC_NAME = "veloplayer_extra_error_log_doc_name";
    public static final String EXTRA_ERROR_LOG_FIELDS_JSON = "veloplayer_extra_error_log_fields_json";
    public static final String EXTRA_PROGRESS_COMMIT_URL = "veloplayer_extra_progress_commit_url";
    public static final String EXTRA_PROGRESS_DOC_NAME = "veloplayer_extra_progress_doc_name";
    public static final String EXTRA_PROGRESS_META_JSON = "veloplayer_extra_progress_meta_json";
    private static final String PROGRESS_PREFS_NAME = "veloplayer_progress";
    private static final long PRESENCE_INTERVAL_MS = 45000L;
    private static final long EPG_TICK_INTERVAL_MS = 5000L;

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
    private DefaultTrackSelector trackSelector;
    private PlayerView playerView;
    private LinearLayout topBar;
    private LinearLayout bottomHudContainer;
    private LinearLayout epgBottomBar;
    private LinearLayout epgNowRow;
    private TextView epgNowTitleView;
    private TextView epgNowTimeView;
    private LinearLayout epgProgressLine;
    private View epgProgressFillView;
    private View epgProgressRestView;
    private TextView epgNextView;
    private LinearLayout loadingOverlay;
    private LinearLayout errorOverlay;
    private TextView errorMessageView;
    private TextView subtitleView;
    private TextView resolutionBadgeView;
    private TextView volumeLabelView;
    private TextView vodTimeView;
    private Button playPauseButton;
    private Button muteButton;
    private Button tracksButton;
    private Button resizeButton;
    private Button retryButton;

    private AudioManager audioManager;
    private boolean isMutedState = false;
    private int volumeBeforeMute = -1;
    private boolean hudVisible = true;
    private final Handler hudHandler = new Handler(Looper.getMainLooper());
    private final Runnable hideHudRunnable = this::hideHud;
    private final Runnable progressTickRunnable = new Runnable() {
        @Override
        public void run() {
            updateVodTimeLabel();
            if (hudVisible && !streamIsLive && player != null && !isFinishing() && !isDestroyed()) {
                hudHandler.postDelayed(this, 1000);
            }
        }
    };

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

    private static class EpgSlot {
        final String title;
        final long startMs;
        final long stopMs;

        EpgSlot(String title, long startMs, long stopMs) {
            this.title = title;
            this.startMs = startMs;
            this.stopMs = stopMs;
        }
    }

    private final List<EpgSlot> epgSchedule = new ArrayList<>();
    private final Runnable epgTickRunnable = new Runnable() {
        @Override
        public void run() {
            updateEpgDisplay();
            if (!epgSchedule.isEmpty() && !isFinishing() && !isDestroyed()) {
                hudHandler.postDelayed(this, EPG_TICK_INTERVAL_MS);
            }
        }
    };

    private String presenceCommitUrl = "";
    private String presenceDocName = "";
    private long presenceSessionStartMs = 0L;
    private String backupUrlsJson = "";
    private long initialStartPositionMs = 0L;
    private boolean initialSeekApplied = false;
    private String errorLogCommitUrl = "";
    private String errorLogDocName = "";
    private String errorLogFieldsJson = "";
    private boolean errorLogSent = false;
    private String progressCommitUrl = "";
    private String progressDocName = "";
    private String progressMetaJson = "";
    private static final ExecutorService PRESENCE_EXECUTOR = Executors.newSingleThreadExecutor();
    private final Runnable presenceTickRunnable = new Runnable() {
        @Override
        public void run() {
            sendNativePresenceHeartbeat();
            if (!isFinishing() && !isDestroyed()) {
                hudHandler.postDelayed(this, PRESENCE_INTERVAL_MS);
            }
        }
    };

    private List<PlaybackAttempt> attempts = new ArrayList<>();
    private int currentAttemptIndex = 0;
    private int probeGeneration = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (!AppIntegrityGuard.enforce(this)) {
            return;
        }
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
        String rawScheduleJson = intent != null ? intent.getStringExtra(EXTRA_EPG_SCHEDULE_JSON) : null;
        parseEpgScheduleJson(rawScheduleJson);
        streamIsLive = intent != null && intent.getBooleanExtra(EXTRA_IS_LIVE, false);
        presenceCommitUrl = intent != null && intent.getStringExtra(EXTRA_PRESENCE_COMMIT_URL) != null
                ? intent.getStringExtra(EXTRA_PRESENCE_COMMIT_URL).trim()
                : "";
        presenceDocName = intent != null && intent.getStringExtra(EXTRA_PRESENCE_DOC_NAME) != null
                ? intent.getStringExtra(EXTRA_PRESENCE_DOC_NAME).trim()
                : "";
        presenceSessionStartMs = intent != null
                ? intent.getLongExtra(EXTRA_PRESENCE_SESSION_START_MS, 0L)
                : 0L;
        if (presenceSessionStartMs <= 0L) {
            presenceSessionStartMs = System.currentTimeMillis();
        }
        backupUrlsJson = intent != null && intent.getStringExtra(EXTRA_BACKUP_URLS_JSON) != null
                ? intent.getStringExtra(EXTRA_BACKUP_URLS_JSON).trim()
                : "";
        initialStartPositionMs = intent != null
                ? Math.max(0L, intent.getLongExtra(EXTRA_START_POSITION_MS, 0L))
                : 0L;
        savedPositionMs = (!streamIsLive && initialStartPositionMs > 5000L) ? initialStartPositionMs : 0L;
        errorLogCommitUrl = intent != null && intent.getStringExtra(EXTRA_ERROR_LOG_COMMIT_URL) != null
                ? intent.getStringExtra(EXTRA_ERROR_LOG_COMMIT_URL).trim()
                : "";
        errorLogDocName = intent != null && intent.getStringExtra(EXTRA_ERROR_LOG_DOC_NAME) != null
                ? intent.getStringExtra(EXTRA_ERROR_LOG_DOC_NAME).trim()
                : "";
        errorLogFieldsJson = intent != null && intent.getStringExtra(EXTRA_ERROR_LOG_FIELDS_JSON) != null
                ? intent.getStringExtra(EXTRA_ERROR_LOG_FIELDS_JSON).trim()
                : "";
        progressCommitUrl = intent != null && intent.getStringExtra(EXTRA_PROGRESS_COMMIT_URL) != null
                ? intent.getStringExtra(EXTRA_PROGRESS_COMMIT_URL).trim()
                : "";
        progressDocName = intent != null && intent.getStringExtra(EXTRA_PROGRESS_DOC_NAME) != null
                ? intent.getStringExtra(EXTRA_PROGRESS_DOC_NAME).trim()
                : "";
        progressMetaJson = intent != null && intent.getStringExtra(EXTRA_PROGRESS_META_JSON) != null
                ? intent.getStringExtra(EXTRA_PROGRESS_META_JSON).trim()
                : "";
        boolean initialCoverFit = intent == null || intent.getBooleanExtra(EXTRA_COVER_FIT, true);
        resizeModeIndex = initialCoverFit ? 0 : 2;

        attempts = buildAttemptsWithBackups(streamUrl, backupUrlsJson);
        currentAttemptIndex = 0;

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);

        buildLayout();
        enterImmersiveMode();
        updateVolumeDisplay();
        showHud();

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

    private List<PlaybackAttempt> buildAttemptsWithBackups(String primaryUrl, String rawBackupJson) {
        List<PlaybackAttempt> combined = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (PlaybackAttempt a : buildAttempts(primaryUrl)) {
            addUnique(combined, seen, a);
        }
        if (rawBackupJson != null && !rawBackupJson.trim().isEmpty()) {
            try {
                JSONArray arr = new JSONArray(rawBackupJson);
                int max = Math.min(arr.length(), 6);
                for (int i = 0; i < max; i++) {
                    String backup = arr.optString(i, "").trim();
                    if (!isValidHttpUrl(backup)) continue;
                    for (PlaybackAttempt a : buildAttempts(backup)) {
                        addUnique(combined, seen, a);
                    }
                }
            } catch (Exception ignored) {
                // Keep primary URL attempts when backup JSON is malformed
            }
        }
        return combined;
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
        // Disable legacy Media3 default controller & white seek/loading bar completely
        playerView.setUseController(false);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER);
        playerView.setResizeMode(RESIZE_MODES[resizeModeIndex]);
        playerView.setOnClickListener(v -> toggleHud());
        root.addView(playerView);

        // Sleek obsidian buffering overlay shown while locking onto stream (no horizontal progress bar)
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
        if (spinner.getIndeterminateDrawable() != null) {
            spinner.getIndeterminateDrawable().setColorFilter(
                    Color.rgb(56, 189, 248),
                    android.graphics.PorterDuff.Mode.SRC_IN
            );
        }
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

        tracksButton = makeActionButton("Faixas", Color.argb(210, 12, 18, 32));
        tracksButton.setOnClickListener(v -> showTracksDialog());
        LinearLayout.LayoutParams tracksParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tracksParams.setMarginEnd(dp(8));
        tracksButton.setLayoutParams(tracksParams);
        topBar.addView(tracksButton);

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

        // Bottom futuristic container: optional EPG strip + sleek obsidian control dock (replaces legacy Media3 bar)
        bottomHudContainer = new LinearLayout(this);
        bottomHudContainer.setOrientation(LinearLayout.VERTICAL);
        bottomHudContainer.setPadding(dp(16), dp(22), dp(16), dp(16));
        GradientDrawable bottomGradient = new GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                new int[] { Color.argb(238, 4, 7, 14), Color.argb(165, 4, 7, 14), Color.argb(0, 4, 7, 14) }
        );
        bottomHudContainer.setBackground(bottomGradient);
        FrameLayout.LayoutParams bottomContainerParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
        );
        bottomHudContainer.setLayoutParams(bottomContainerParams);

        if (!streamEpgNow.isEmpty() || !streamEpgNext.isEmpty() || !epgSchedule.isEmpty()) {
            epgBottomBar = new LinearLayout(this);
            epgBottomBar.setOrientation(LinearLayout.VERTICAL);
            epgBottomBar.setPadding(dp(16), dp(10), dp(16), dp(10));
            epgBottomBar.setBackground(roundedBg(
                    Color.argb(220, 7, 11, 22),
                    12,
                    Color.argb(95, 56, 189, 248)
            ));
            LinearLayout.LayoutParams epgParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            );
            epgParams.setMargins(0, 0, 0, dp(10));
            epgBottomBar.setLayoutParams(epgParams);

            epgNowRow = new LinearLayout(this);
            epgNowRow.setOrientation(LinearLayout.HORIZONTAL);
            epgNowRow.setGravity(Gravity.CENTER_VERTICAL);

            epgNowTitleView = new TextView(this);
            epgNowTitleView.setTextColor(Color.WHITE);
            epgNowTitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            epgNowTitleView.setTypeface(Typeface.DEFAULT_BOLD);
            epgNowTitleView.setMaxLines(1);
            epgNowTitleView.setEllipsize(TextUtils.TruncateAt.END);
            epgNowRow.addView(epgNowTitleView, new LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f
            ));

            epgNowTimeView = new TextView(this);
            epgNowTimeView.setTextColor(Color.rgb(125, 211, 252));
            epgNowTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            epgNowTimeView.setTypeface(Typeface.MONOSPACE);
            LinearLayout.LayoutParams ntParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            );
            ntParams.setMarginStart(dp(10));
            epgNowTimeView.setLayoutParams(ntParams);
            epgNowRow.addView(epgNowTimeView);
            epgBottomBar.addView(epgNowRow);

            // Sleek cyan EPG progress bar (updated live by epgTickRunnable)
            LinearLayout.LayoutParams barRowParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    dp(3)
            );
            barRowParams.setMargins(0, dp(6), 0, 0);
            epgProgressFillView = new View(this);
            epgProgressFillView.setBackground(roundedBg(Color.rgb(56, 189, 248), 3, Color.TRANSPARENT));
            epgProgressLine = new LinearLayout(this);
            epgProgressLine.setOrientation(LinearLayout.HORIZONTAL);
            epgProgressLine.setBackground(roundedBg(Color.argb(55, 255, 255, 255), 3, Color.TRANSPARENT));
            epgProgressLine.setLayoutParams(barRowParams);
            epgProgressLine.setWeightSum(100f);
            epgProgressLine.addView(epgProgressFillView, new LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    Math.max(2f, (float) streamEpgProgress)
            ));
            epgProgressRestView = new View(this);
            epgProgressLine.addView(epgProgressRestView, new LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    Math.max(0f, 100f - Math.max(2f, (float) streamEpgProgress))
            ));
            epgBottomBar.addView(epgProgressLine);

            epgNextView = new TextView(this);
            epgNextView.setTextColor(Color.rgb(148, 163, 184));
            epgNextView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            epgNextView.setMaxLines(1);
            epgNextView.setEllipsize(TextUtils.TruncateAt.END);
            LinearLayout.LayoutParams nextParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            );
            nextParams.setMargins(0, dp(5), 0, 0);
            epgNextView.setLayoutParams(nextParams);
            epgBottomBar.addView(epgNextView);

            bottomHudContainer.addView(epgBottomBar);
            updateEpgDisplay();
        }

        // Sleek futuristic control dock: Play/Pause + Volume − / % / + + Mute (+ optional VOD seek −10s / +10s)
        LinearLayout controlDock = new LinearLayout(this);
        controlDock.setOrientation(LinearLayout.HORIZONTAL);
        controlDock.setGravity(Gravity.CENTER_VERTICAL);
        controlDock.setPadding(dp(12), dp(8), dp(12), dp(8));
        controlDock.setBackground(roundedBg(
                Color.argb(228, 9, 15, 29),
                14,
                Color.argb(90, 56, 189, 248)
        ));
        controlDock.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        playPauseButton = makeActionButton("⏸", Color.rgb(14, 165, 233));
        playPauseButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        playPauseButton.setPadding(0, 0, 0, 0);
        playPauseButton.setGravity(Gravity.CENTER);
        playPauseButton.setOnClickListener(v -> {
            togglePlayPause();
            scheduleHudHide();
        });
        LinearLayout.LayoutParams ppParams = new LinearLayout.LayoutParams(dp(50), dp(44));
        ppParams.setMarginEnd(dp(10));
        playPauseButton.setLayoutParams(ppParams);
        controlDock.addView(playPauseButton);

        Button volDownBtn = makeActionButton("−", Color.argb(215, 16, 24, 42));
        volDownBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        volDownBtn.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        volDownBtn.setPadding(0, 0, 0, 0);
        volDownBtn.setGravity(Gravity.CENTER);
        volDownBtn.setOnClickListener(v -> {
            adjustVolume(-1);
            scheduleHudHide();
        });
        LinearLayout.LayoutParams vdParams = new LinearLayout.LayoutParams(dp(48), dp(44));
        vdParams.setMarginEnd(dp(6));
        volDownBtn.setLayoutParams(vdParams);
        controlDock.addView(volDownBtn);

        volumeLabelView = new TextView(this);
        volumeLabelView.setText("—%");
        volumeLabelView.setTextColor(Color.rgb(125, 211, 252));
        volumeLabelView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        volumeLabelView.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        volumeLabelView.setGravity(Gravity.CENTER);
        volumeLabelView.setMinWidth(dp(44));
        LinearLayout.LayoutParams vlParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        vlParams.setMarginEnd(dp(6));
        volumeLabelView.setLayoutParams(vlParams);
        controlDock.addView(volumeLabelView);

        Button volUpBtn = makeActionButton("+", Color.argb(215, 16, 24, 42));
        volUpBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        volUpBtn.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
        volUpBtn.setPadding(0, 0, 0, 0);
        volUpBtn.setGravity(Gravity.CENTER);
        volUpBtn.setOnClickListener(v -> {
            adjustVolume(1);
            scheduleHudHide();
        });
        LinearLayout.LayoutParams vuParams = new LinearLayout.LayoutParams(dp(48), dp(44));
        vuParams.setMarginEnd(dp(8));
        volUpBtn.setLayoutParams(vuParams);
        controlDock.addView(volUpBtn);

        muteButton = makeActionButton("Som", Color.argb(215, 16, 24, 42));
        muteButton.setOnClickListener(v -> {
            toggleMute();
            scheduleHudHide();
        });
        LinearLayout.LayoutParams muteParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                dp(44)
        );
        muteParams.setMarginEnd(dp(8));
        muteButton.setLayoutParams(muteParams);
        controlDock.addView(muteButton);

        // Flexible spacer pushing right status/VOD buttons cleanly to the far edge
        View spacer = new View(this);
        controlDock.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        if (!streamIsLive) {
            Button back10Btn = makeActionButton("−10s", Color.argb(215, 16, 24, 42));
            back10Btn.setOnClickListener(v -> {
                seekByMs(-10000L);
                scheduleHudHide();
            });
            LinearLayout.LayoutParams b10Params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    dp(44)
            );
            b10Params.setMarginEnd(dp(6));
            back10Btn.setLayoutParams(b10Params);
            controlDock.addView(back10Btn);

            Button fwd10Btn = makeActionButton("+10s", Color.argb(215, 16, 24, 42));
            fwd10Btn.setOnClickListener(v -> {
                seekByMs(10000L);
                scheduleHudHide();
            });
            LinearLayout.LayoutParams f10Params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    dp(44)
            );
            f10Params.setMarginEnd(dp(10));
            fwd10Btn.setLayoutParams(f10Params);
            controlDock.addView(fwd10Btn);

            vodTimeView = new TextView(this);
            vodTimeView.setText("00:00");
            vodTimeView.setTextColor(Color.rgb(203, 213, 225));
            vodTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            vodTimeView.setTypeface(Typeface.MONOSPACE);
            vodTimeView.setMaxLines(1);
            controlDock.addView(vodTimeView);
        } else {
            TextView liveBadge = new TextView(this);
            liveBadge.setText("AO VIVO");
            liveBadge.setTextColor(Color.rgb(56, 189, 248));
            liveBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            liveBadge.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
            liveBadge.setPadding(dp(8), 0, dp(4), 0);
            controlDock.addView(liveBadge);
        }

        bottomHudContainer.addView(controlDock);
        root.addView(bottomHudContainer);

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
            if (bottomHudContainer != null) {
                bottomHudContainer.setPadding(
                        baseH + safe.left,
                        dp(22),
                        baseH + safe.right,
                        baseV + safe.bottom
                );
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

    private void showHud() {
        hudVisible = true;
        if (topBar != null) {
            topBar.setVisibility(View.VISIBLE);
        }
        if (bottomHudContainer != null && (errorOverlay == null || errorOverlay.getVisibility() != View.VISIBLE)) {
            bottomHudContainer.setVisibility(View.VISIBLE);
        }
        updateVolumeDisplay();
        updateVodTimeLabel();
        updateEpgDisplay();
        hudHandler.removeCallbacks(progressTickRunnable);
        if (!streamIsLive) {
            hudHandler.postDelayed(progressTickRunnable, 1000);
        }
        scheduleHudHide();
    }

    private void hideHud() {
        if (errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE) {
            return;
        }
        if (player != null && !player.isPlaying()) {
            return;
        }
        hudVisible = false;
        hudHandler.removeCallbacks(progressTickRunnable);
        if (topBar != null) {
            topBar.setVisibility(View.GONE);
        }
        if (bottomHudContainer != null) {
            bottomHudContainer.setVisibility(View.GONE);
        }
        enterImmersiveMode();
    }

    private void toggleHud() {
        if (errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE) {
            return;
        }
        if (hudVisible) {
            hideHud();
        } else {
            showHud();
        }
    }

    private void scheduleHudHide() {
        hudHandler.removeCallbacks(hideHudRunnable);
        if (player == null || player.isPlaying()) {
            hudHandler.postDelayed(hideHudRunnable, 3600);
        }
    }

    private void togglePlayPause() {
        if (player == null) return;
        if (player.isPlaying()) {
            player.pause();
            if (playPauseButton != null) {
                playPauseButton.setText("▶");
            }
            hudHandler.removeCallbacks(hideHudRunnable);
        } else {
            player.play();
            if (playPauseButton != null) {
                playPauseButton.setText("⏸");
            }
            scheduleHudHide();
        }
    }

    private void adjustVolume(int direction) {
        if (audioManager == null) return;
        int current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        int next = Math.max(0, Math.min(max, current + direction));
        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, next, 0);
        isMutedState = (next == 0);
        updateVolumeDisplay();
    }

    private void toggleMute() {
        if (audioManager == null) return;
        int current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        if (!isMutedState && current > 0) {
            volumeBeforeMute = current;
            audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0);
            isMutedState = true;
        } else {
            int restore = volumeBeforeMute > 0 ? volumeBeforeMute : Math.max(1, Math.round(max * 0.5f));
            audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, Math.min(max, restore), 0);
            isMutedState = false;
        }
        updateVolumeDisplay();
    }

    private void updateVolumeDisplay() {
        if (audioManager == null) return;
        int current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        int pct = Math.round((current * 100f) / max);
        isMutedState = (current == 0);
        if (volumeLabelView != null) {
            volumeLabelView.setText(pct + "%");
        }
        if (muteButton != null) {
            muteButton.setText(isMutedState ? "Mudo" : "Som");
        }
    }

    private void seekByMs(long deltaMs) {
        if (player == null || player.isCurrentMediaItemLive()) return;
        long duration = player.getDuration();
        long target = Math.max(0L, player.getCurrentPosition() + deltaMs);
        if (duration > 0) {
            target = Math.min(duration, target);
        }
        player.seekTo(target);
        updateVodTimeLabel();
    }

    private void updateVodTimeLabel() {
        if (vodTimeView == null || player == null || streamIsLive) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        long dur = player.getDuration();
        if (dur > 0) {
            vodTimeView.setText(formatDurationMs(pos) + " / " + formatDurationMs(dur));
        } else {
            vodTimeView.setText(formatDurationMs(pos));
        }
    }

    private String formatDurationMs(long ms) {
        long totalSec = Math.max(0L, ms / 1000L);
        long hours = totalSec / 3600L;
        long minutes = (totalSec % 3600L) / 60L;
        long seconds = totalSec % 60L;
        if (hours > 0) {
            return String.format(java.util.Locale.US, "%d:%02d:%02d", hours, minutes, seconds);
        }
        return String.format(java.util.Locale.US, "%02d:%02d", minutes, seconds);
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

    private void showTracksDialog() {
        if (player == null || trackSelector == null || isFinishing() || isDestroyed()) {
            return;
        }
        hudHandler.removeCallbacks(hideHudRunnable);
        final String[] options = new String[] { "Áudio", "Legendas", "Qualidade de vídeo" };
        new AlertDialog.Builder(this)
                .setTitle("Faixas e qualidade")
                .setItems(options, (dialog, which) -> {
                    if (which == 0) {
                        showTrackTypePicker(C.TRACK_TYPE_AUDIO, "Áudio", false);
                    } else if (which == 1) {
                        showTrackTypePicker(C.TRACK_TYPE_TEXT, "Legendas", true);
                    } else {
                        showVideoQualityPicker();
                    }
                })
                .setOnDismissListener(d -> scheduleHudHide())
                .show();
    }

    private void showTrackTypePicker(final int trackType, String dialogTitle, boolean allowDisable) {
        if (player == null || trackSelector == null || isFinishing() || isDestroyed()) {
            return;
        }
        Tracks currentTracks = player.getCurrentTracks();
        final List<String> labels = new ArrayList<>();
        final List<TrackSelectionOverride> overrides = new ArrayList<>();

        labels.add(allowDisable ? "Desativar legendas" : "Padrão automático");
        overrides.add(null);

        int autoIndex = 1;
        for (Tracks.Group group : currentTracks.getGroups()) {
            if (group.getType() != trackType || !group.isSupported()) {
                continue;
            }
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                Format fmt = group.getTrackFormat(i);
                String desc = buildTrackLabel(fmt, trackType, autoIndex++);
                labels.add(desc);
                overrides.add(new TrackSelectionOverride(group.getMediaTrackGroup(), i));
            }
        }

        new AlertDialog.Builder(this)
                .setTitle(dialogTitle)
                .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                    if (trackSelector == null) return;
                    DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
                    if (which == 0) {
                        builder.clearOverridesOfType(trackType);
                        builder.setTrackTypeDisabled(trackType, allowDisable);
                    } else {
                        TrackSelectionOverride selected = overrides.get(which);
                        if (selected != null) {
                            builder.setTrackTypeDisabled(trackType, false);
                            builder.clearOverridesOfType(trackType);
                            builder.addOverride(selected);
                        }
                    }
                    trackSelector.setParameters(builder.build());
                })
                .setNegativeButton("Fechar", null)
                .show();
    }

    private String buildTrackLabel(Format fmt, int trackType, int index) {
        StringBuilder sb = new StringBuilder();
        if (fmt.label != null && !fmt.label.trim().isEmpty()) {
            sb.append(fmt.label.trim());
        } else if (fmt.language != null && !fmt.language.trim().isEmpty() && !"und".equalsIgnoreCase(fmt.language)) {
            sb.append(fmt.language.trim().toUpperCase(Locale.US));
        } else {
            sb.append((trackType == C.TRACK_TYPE_AUDIO ? "Áudio " : "Legenda ") + index);
        }
        if (trackType == C.TRACK_TYPE_AUDIO && fmt.channelCount > 0) {
            sb.append(fmt.channelCount >= 6 ? " · 5.1" : " · " + fmt.channelCount + "ch");
        }
        return sb.toString();
    }

    private void showVideoQualityPicker() {
        if (player == null || trackSelector == null || isFinishing() || isDestroyed()) {
            return;
        }
        Tracks currentTracks = player.getCurrentTracks();
        final List<String> labels = new ArrayList<>();
        final List<Integer> maxHeights = new ArrayList<>();
        final Set<Integer> seenHeights = new HashSet<>();

        labels.add("Automática (recomendada)");
        maxHeights.add(0);

        List<Integer> foundHeights = new ArrayList<>();
        for (Tracks.Group group : currentTracks.getGroups()) {
            if (group.getType() != C.TRACK_TYPE_VIDEO || !group.isSupported()) {
                continue;
            }
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                int h = group.getTrackFormat(i).height;
                if (h >= 240 && seenHeights.add(h)) {
                    foundHeights.add(h);
                }
            }
        }
        java.util.Collections.sort(foundHeights, java.util.Collections.reverseOrder());
        for (int h : foundHeights) {
            String tier = h >= 2000 ? " (4K)" : h >= 1000 ? " (FHD)" : h >= 700 ? " (HD)" : " (SD)";
            labels.add(h + "p" + tier);
            maxHeights.add(h);
        }

        new AlertDialog.Builder(this)
                .setTitle("Qualidade de vídeo")
                .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                    if (trackSelector == null) return;
                    int selectedHeight = maxHeights.get(which);
                    DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
                    if (selectedHeight <= 0) {
                        builder.setMaxVideoSize(3840, 2160);
                    } else {
                        int maxW = Math.max(640, (selectedHeight * 16) / 9 + 64);
                        builder.setMaxVideoSize(maxW, selectedHeight);
                    }
                    trackSelector.setParameters(builder.build());
                })
                .setNegativeButton("Fechar", null)
                .show();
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
        defaultHeaders.put("Connection", "keep-alive");

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(4000)
                .setReadTimeoutMs(8000)
                .setUserAgent(DEFAULT_USER_AGENT)
                .setDefaultRequestProperties(defaultHeaders);

        // Instant-start buffer profile: first frame in ~250ms, fast rebuffer recovery, smooth playback
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(2500, 15000, 250, 600)
                .setPrioritizeTimeOverSizeThresholds(true)
                .setBackBuffer(1500, false)
                .build();

        // 4x faster live TS lock while preserving non-IDR keyframe support for 4K/HEVC streams
        DefaultExtractorsFactory extractorsFactory = new DefaultExtractorsFactory()
                .setConstantBitrateSeekingEnabled(true)
                .setTsExtractorFlags(
                        DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                                | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
                )
                .setTsExtractorTimestampSearchBytes(112800);

        DefaultMediaSourceFactory mediaSourceFactory =
                new DefaultMediaSourceFactory(httpFactory, extractorsFactory);

        // Fast-start ABR: opens immediately on fastest ready rendition and ramps up to true 4K UHD (3840x2160)
        trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(
                trackSelector.buildUponParameters()
                        .setMaxVideoSize(3840, 2160)
                        .setPreferredVideoMimeTypes(MimeTypes.VIDEO_H264, MimeTypes.VIDEO_H265)
                        .setAllowVideoMixedMimeTypeAdaptiveness(true)
                        .setAllowVideoNonSeamlessAdaptiveness(true)
                        .setExceedVideoConstraintsIfNecessary(true)
                        .setForceHighestSupportedBitrate(false)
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
                    if (!initialSeekApplied && !streamIsLive && initialStartPositionMs > 5000L && player != null) {
                        initialSeekApplied = true;
                        long dur = player.getDuration();
                        if (dur <= 0L || initialStartPositionMs < dur - 5000L) {
                            player.seekTo(initialStartPositionMs);
                        }
                    }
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
            public void onIsPlayingChanged(boolean isPlaying) {
                if (playPauseButton != null) {
                    playPauseButton.setText(isPlaying ? "⏸" : "▶");
                }
                if (isPlaying) {
                    if (hudVisible) {
                        scheduleHudHide();
                    }
                } else {
                    hudHandler.removeCallbacks(hideHudRunnable);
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
                sendNativePlaybackErrorLog(error.getErrorCodeName(), fallbackMsg);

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
        hudHandler.removeCallbacks(hideHudRunnable);
        hudHandler.removeCallbacks(progressTickRunnable);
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
        if (bottomHudContainer != null) {
            bottomHudContainer.setVisibility(View.GONE);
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
        if (keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
            adjustVolume(1);
            showHud();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) {
            adjustVolume(-1);
            showHud();
            return true;
        }
        if (errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE) {
            return super.onKeyDown(keyCode, event);
        }
        if (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || keyCode == KeyEvent.KEYCODE_SPACE) {
            togglePlayPause();
            showHud();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_ENTER
                || keyCode == KeyEvent.KEYCODE_MENU
                || keyCode == KeyEvent.KEYCODE_DPAD_UP
                || keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
            if (!hudVisible) {
                showHud();
                if (playPauseButton != null) {
                    playPauseButton.requestFocus();
                }
                return true;
            }
            scheduleHudHide();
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
        hudHandler.removeCallbacks(hideHudRunnable);
        hudHandler.removeCallbacks(progressTickRunnable);
        hudHandler.removeCallbacks(epgTickRunnable);
        if (player != null) {
            if (!streamIsLive && !player.isCurrentMediaItemLive()) {
                long pos = Math.max(0L, player.getCurrentPosition());
                long dur = Math.max(0L, player.getDuration());
                savedPositionMs = pos;
                persistVodProgressIfValid(pos, dur);
            } else {
                savedPositionMs = 0L;
            }
            if (playerView != null) {
                playerView.setPlayer(null);
            }
            player.release();
            player = null;
            trackSelector = null;
        }
    }

    private void persistVodProgressIfValid(long posMs, long durMs) {
        if (streamIsLive || durMs < 30000L || posMs < 10000L) {
            return;
        }
        try {
            SharedPreferences prefs = getSharedPreferences(PROGRESS_PREFS_NAME, MODE_PRIVATE);
            boolean completed = posMs >= (durMs * 95L) / 100L;
            if (completed) {
                prefs.edit().clear().apply();
                return;
            }
            prefs.edit()
                    .putBoolean("hasProgress", true)
                    .putString("url", streamUrl)
                    .putString("title", streamTitle)
                    .putLong("positionMs", posMs)
                    .putLong("durationMs", durMs)
                    .apply();
            sendNativeProgressCommit(posMs, durMs);
        } catch (Exception ignored) {
            // Non-fatal local progress cache
        }
    }

    private void sendNativeProgressCommit(long posMs, long durMs) {
        if (progressCommitUrl.isEmpty() || progressDocName.isEmpty() || progressMetaJson.isEmpty()) {
            return;
        }
        if (!progressCommitUrl.toLowerCase(Locale.US).startsWith("https://")) {
            return;
        }
        final String endpoint = progressCommitUrl;
        final String docName = progressDocName;
        final String metaRaw = progressMetaJson;
        final long posSec = Math.max(0L, Math.min(86400L, posMs / 1000L));
        final long durSec = Math.max(0L, Math.min(86400L, durMs / 1000L));
        final int pct = durSec > 0L ? (int) Math.max(0L, Math.min(100L, (posSec * 100L) / durSec)) : 0;

        PRESENCE_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                JSONObject meta = new JSONObject(metaRaw);
                String itemKey = truncate(meta.optString("itemKey", streamUrl).trim(), 300);
                String title = truncate(meta.optString("title", streamTitle).trim(), 140);
                String urlVal = truncate(meta.optString("url", meta.optString("streamUrl", streamUrl)).trim(), 600);
                String group = truncate(meta.optString("group", streamGroup).trim(), 80);
                String logo = truncate(meta.optString("logo", "").trim(), 500);
                String section = meta.optString("section", meta.optString("kind", "movies")).trim();
                if ("movie".equalsIgnoreCase(section)) {
                    section = "movies";
                }
                if (!"live".equals(section) && !"movies".equals(section) && !"series".equals(section)) {
                    section = "movies";
                }
                if (itemKey.isEmpty() || title.isEmpty() || !isValidHttpUrl(urlVal)) {
                    return;
                }

                JSONObject fields = new JSONObject();
                fields.put("itemKey", new JSONObject().put("stringValue", itemKey));
                fields.put("title", new JSONObject().put("stringValue", title));
                fields.put("url", new JSONObject().put("stringValue", urlVal));
                fields.put("group", new JSONObject().put("stringValue", group));
                fields.put("logo", new JSONObject().put("stringValue", logo));
                fields.put("section", new JSONObject().put("stringValue", section));
                fields.put("positionSec", new JSONObject().put("integerValue", String.valueOf(posSec)));
                fields.put("durationSec", new JSONObject().put("integerValue", String.valueOf(durSec)));
                fields.put("percent", new JSONObject().put("integerValue", String.valueOf(pct)));

                JSONObject update = new JSONObject();
                update.put("name", docName);
                update.put("fields", fields);

                JSONObject transform = new JSONObject();
                transform.put("fieldPath", "updatedAt");
                transform.put("setToServerValue", "REQUEST_TIME");

                JSONObject write = new JSONObject();
                write.put("update", update);
                write.put("updateTransforms", new JSONArray().put(transform));

                JSONObject body = new JSONObject();
                body.put("writes", new JSONArray().put(write));

                URL url = new URL(endpoint);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
                // Non-fatal background progress commit
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private void sendNativePlaybackErrorLog(String errorCode, String errorMessage) {
        if (errorLogSent || errorLogCommitUrl.isEmpty() || errorLogDocName.isEmpty() || errorLogFieldsJson.isEmpty()) {
            return;
        }
        if (!errorLogCommitUrl.toLowerCase(Locale.US).startsWith("https://")) {
            return;
        }
        errorLogSent = true;
        final String endpoint = errorLogCommitUrl;
        final String docName = errorLogDocName;
        final String fieldsRaw = errorLogFieldsJson;
        final String safeCode = truncate(errorCode != null ? errorCode.trim() : "PLAYBACK_ERROR", 64);
        final String safeMsg = truncate(errorMessage != null ? errorMessage.trim() : "Falha na reprodução", 240);
        final String deviceModel = truncate(
                ((Build.MANUFACTURER != null ? Build.MANUFACTURER + " " : "")
                        + (Build.MODEL != null ? Build.MODEL : "Android")).trim(),
                80
        );

        PRESENCE_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                JSONObject base = new JSONObject(fieldsRaw);
                String ownerId = base.optString("ownerId", "").trim();
                String macAddress = base.optString("macAddress", "").trim().toUpperCase(Locale.US);
                String channelTitle = truncate(base.optString("channelTitle", streamTitle).trim(), 140);
                String streamHost = truncate(base.optString("streamHost", "desconhecido").trim(), 160);
                String appVersion = truncate(base.optString("appVersion", "1.0.0").trim(), 32);
                if (ownerId.isEmpty() || macAddress.length() != 17) {
                    return;
                }

                JSONObject fields = new JSONObject();
                fields.put("ownerId", new JSONObject().put("stringValue", ownerId));
                fields.put("macAddress", new JSONObject().put("stringValue", macAddress));
                fields.put("channelTitle", new JSONObject().put("stringValue", channelTitle));
                fields.put("streamHost", new JSONObject().put("stringValue", streamHost));
                fields.put("errorCode", new JSONObject().put("stringValue", safeCode));
                fields.put("errorMessage", new JSONObject().put("stringValue", safeMsg));
                fields.put("platform", new JSONObject().put("stringValue", "android"));
                fields.put("appVersion", new JSONObject().put("stringValue", appVersion));
                fields.put("deviceModel", new JSONObject().put("stringValue", deviceModel));

                JSONObject update = new JSONObject();
                update.put("name", docName);
                update.put("fields", fields);

                JSONObject transform = new JSONObject();
                transform.put("fieldPath", "createdAt");
                transform.put("setToServerValue", "REQUEST_TIME");

                JSONObject write = new JSONObject();
                write.put("update", update);
                write.put("updateTransforms", new JSONArray().put(transform));

                JSONObject body = new JSONObject();
                body.put("writes", new JSONArray().put(write));

                URL url = new URL(endpoint);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
                // Non-fatal background error log
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private void parseEpgScheduleJson(String rawJson) {
        epgSchedule.clear();
        if (rawJson == null || rawJson.trim().isEmpty()) {
            return;
        }
        try {
            JSONArray arr = new JSONArray(rawJson);
            int max = Math.min(arr.length(), 12);
            for (int i = 0; i < max; i++) {
                JSONObject obj = arr.optJSONObject(i);
                if (obj == null) continue;
                String title = obj.optString("title", "").trim();
                long startMs = obj.optLong("startMs", 0L);
                long stopMs = obj.optLong("stopMs", 0L);
                if (!title.isEmpty() && startMs > 0L && stopMs > startMs) {
                    epgSchedule.add(new EpgSlot(title, startMs, stopMs));
                }
            }
        } catch (Exception ignored) {
            // Keep static EPG fallback strings if JSON is malformed
        }
    }

    private String formatClockHm(long ms) {
        SimpleDateFormat fmt = new SimpleDateFormat("HH:mm", Locale.getDefault());
        return fmt.format(new Date(ms));
    }

    private void updateEpgDisplay() {
        if (epgBottomBar == null) {
            return;
        }
        String nowTitle = streamEpgNow;
        String nowTime = streamEpgNowTime;
        String nextTitle = streamEpgNext;
        String nextTime = streamEpgNextTime;
        int progress = streamEpgProgress;

        if (!epgSchedule.isEmpty()) {
            long nowMs = System.currentTimeMillis();
            EpgSlot current = null;
            EpgSlot next = null;
            for (EpgSlot slot : epgSchedule) {
                if (slot.startMs <= nowMs && slot.stopMs > nowMs) {
                    current = slot;
                } else if (slot.startMs > nowMs && next == null) {
                    next = slot;
                }
            }
            nowTitle = current != null ? current.title : "";
            nowTime = current != null ? formatClockHm(current.startMs) + " – " + formatClockHm(current.stopMs) : "";
            nextTitle = next != null ? next.title : "";
            nextTime = next != null ? formatClockHm(next.startMs) : "";
            if (current != null) {
                long duration = Math.max(1L, current.stopMs - current.startMs);
                progress = (int) Math.max(0L, Math.min(100L, ((nowMs - current.startMs) * 100L) / duration));
            } else {
                progress = 0;
            }
        }

        boolean hasNow = !nowTitle.isEmpty();
        boolean hasNext = !nextTitle.isEmpty();
        if (!hasNow && !hasNext) {
            epgBottomBar.setVisibility(View.GONE);
            return;
        }
        epgBottomBar.setVisibility(View.VISIBLE);

        if (epgNowRow != null && epgNowTitleView != null && epgNowTimeView != null) {
            epgNowRow.setVisibility(hasNow ? View.VISIBLE : View.GONE);
            if (hasNow) {
                epgNowTitleView.setText("Agora · " + nowTitle);
                if (!nowTime.isEmpty()) {
                    epgNowTimeView.setText(nowTime);
                    epgNowTimeView.setVisibility(View.VISIBLE);
                } else {
                    epgNowTimeView.setVisibility(View.GONE);
                }
            }
        }

        if (epgProgressLine != null && epgProgressFillView != null && epgProgressRestView != null) {
            epgProgressLine.setVisibility(hasNow ? View.VISIBLE : View.GONE);
            if (hasNow) {
                float fillWeight = Math.max(2f, Math.min(100f, (float) progress));
                float restWeight = Math.max(0f, 100f - fillWeight);
                LinearLayout.LayoutParams fp = (LinearLayout.LayoutParams) epgProgressFillView.getLayoutParams();
                LinearLayout.LayoutParams rp = (LinearLayout.LayoutParams) epgProgressRestView.getLayoutParams();
                if (fp != null && rp != null && (fp.weight != fillWeight || rp.weight != restWeight)) {
                    fp.weight = fillWeight;
                    rp.weight = restWeight;
                    epgProgressFillView.setLayoutParams(fp);
                    epgProgressRestView.setLayoutParams(rp);
                }
            }
        }

        if (epgNextView != null) {
            epgNextView.setVisibility(hasNext ? View.VISIBLE : View.GONE);
            if (hasNext) {
                String prefix = nextTime.isEmpty() ? "A seguir · " : "A seguir (" + nextTime + ") · ";
                epgNextView.setText(prefix + nextTitle);
            }
        }
    }

    private void startEpgTickLoop() {
        hudHandler.removeCallbacks(epgTickRunnable);
        if (!epgSchedule.isEmpty()) {
            hudHandler.post(epgTickRunnable);
        }
    }

    private void stopEpgTickLoop() {
        hudHandler.removeCallbacks(epgTickRunnable);
    }

    private void startPresenceHeartbeatLoop() {
        hudHandler.removeCallbacks(presenceTickRunnable);
        if (presenceCommitUrl.isEmpty() || presenceDocName.isEmpty()) {
            return;
        }
        hudHandler.post(presenceTickRunnable);
    }

    private void stopPresenceHeartbeatLoop() {
        hudHandler.removeCallbacks(presenceTickRunnable);
    }

    private void sendNativePresenceHeartbeat() {
        if (presenceCommitUrl.isEmpty() || presenceDocName.isEmpty()) {
            return;
        }
        if (!presenceCommitUrl.toLowerCase(Locale.US).startsWith("https://")) {
            return;
        }
        final String endpoint = presenceCommitUrl;
        final String docName = presenceDocName;
        final long startedMs = Math.min(presenceSessionStartMs, System.currentTimeMillis());
        final long sessionMinutes = Math.max(0L, Math.min(10080L, (System.currentTimeMillis() - startedMs) / 60000L));
        final String activeChannel = streamTitle != null
                ? streamTitle.trim().substring(0, Math.min(streamTitle.trim().length(), 120))
                : "";

        PRESENCE_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            try {
                SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                iso.setTimeZone(TimeZone.getTimeZone("UTC"));
                String startedIso = iso.format(new Date(startedMs));

                JSONObject fields = new JSONObject();
                fields.put("sessionStartedAt", new JSONObject().put("timestampValue", startedIso));
                fields.put("sessionMinutes", new JSONObject().put("integerValue", String.valueOf(sessionMinutes)));
                fields.put("activeChannel", new JSONObject().put("stringValue", activeChannel));
                fields.put("appMode", new JSONObject().put("stringValue", "player"));

                JSONObject update = new JSONObject();
                update.put("name", docName);
                update.put("fields", fields);

                JSONObject transform = new JSONObject();
                transform.put("fieldPath", "lastSeenAt");
                transform.put("setToServerValue", "REQUEST_TIME");

                JSONObject write = new JSONObject();
                write.put("update", update);
                write.put("updateTransforms", new JSONArray().put(transform));

                JSONObject body = new JSONObject();
                body.put("writes", new JSONArray().put(write));

                URL url = new URL(endpoint);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                byte[] payloadBytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(payloadBytes);
                }
                conn.getResponseCode();
            } catch (Exception ignored) {
                // Non-fatal background heartbeat
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @Override
    protected void onStart() {
        super.onStart();
        initPlayer();
        startPresenceHeartbeatLoop();
        startEpgTickLoop();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!AppIntegrityGuard.enforce(this)) {
            return;
        }
        enterImmersiveMode();
        updateVolumeDisplay();
        if (player == null) {
            initPlayer();
        }
        startPresenceHeartbeatLoop();
        startEpgTickLoop();
    }

    @Override
    protected void onPause() {
        super.onPause();
        stopPresenceHeartbeatLoop();
        stopEpgTickLoop();
        hudHandler.removeCallbacks(hideHudRunnable);
        hudHandler.removeCallbacks(progressTickRunnable);
        if (player != null) {
            if (!streamIsLive && !player.isCurrentMediaItemLive()) {
                persistVodProgressIfValid(
                        Math.max(0L, player.getCurrentPosition()),
                        Math.max(0L, player.getDuration())
                );
            }
            player.pause();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        stopPresenceHeartbeatLoop();
        stopEpgTickLoop();
        releasePlayer();
    }

    @Override
    protected void onDestroy() {
        stopPresenceHeartbeatLoop();
        stopEpgTickLoop();
        releasePlayer();
        super.onDestroy();
    }
}
