import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  BellRing,
  Calendar,
  CalendarClock,
  ChevronRight,
  Clapperboard,
  Film,
  Heart,
  Link2,
  Maximize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Tv,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  type LayoutTheme,
  type MediaSection,
  type PlaylistItem,
  type SavedPlaylist,
  type WorkspaceBranding,
} from '../types';
import {
  cacheParsedM3u,
  classifyPlaylistItem,
  extractXtreamCredentials,
  fetchAuthorizedM3uWithMeta,
  fetchXtreamCatalogEnrichment,
  fetchXtreamSeriesInfo,
  fetchXtreamVodInfo,
  getCachedM3uSync,
  parseM3uWithMeta,
  type XtreamSeriesInfo,
  type XtreamVodInfo,
} from '../lib/m3uParser';
import {
  fetchEpgFromCandidates,
  formatEpgTime,
  getChannelEpgNowNext,
  resolveEpgCandidateUrls,
  type EpgIndex,
} from '../lib/epgParser';
import { isNativeExoPlayerAvailable, playWithNativeExoPlayer } from '../lib/nativePlayer';
import { buildPresenceHeartbeatTarget } from '../lib/deviceSync';
import { formatIsoPtBr, isValidHttpUrl } from '../lib/validators';
import type { DeviceIdentity } from '../lib/deviceIdentity';
import { BrandLogo } from './BrandLogo';
import christianBackdropAsset from '../assets/images/christian_theme_backdrop_1798121775713.jpg';

interface MediaPlayerViewProps {
  branding: WorkspaceBranding;
  savedPlaylists: SavedPlaylist[];
  deviceIdentity?: DeviceIdentity;
  initialPlaylistUrl?: string | null;
  onConsumeInitialUrl?: () => void;
  reloadTrigger?: number;
  guestMode?: boolean;
  kioskMode?: boolean;
  expiresAt?: string;
  onRefreshPanel?: () => void;
  announcementsOpenTrigger?: number;
  sessionStartedAtMs?: number;
  onActiveChannelChange?: (title: string) => void;
}

const FAVORITES_STORAGE_KEY = 'veloplayer_fav_urls_v1';
const SEEN_ANNOUNCEMENT_KEY = 'veloplayer_seen_announcement_v1';
const INITIAL_VISIBLE_ITEMS = 120;

type ImportTab = 'url' | 'file' | 'manual';
type CatalogTab = MediaSection | 'favorites';
type ViewMode = 'hub' | 'catalog';

function formatClock(now: Date): string {
  return now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatDateLong(now: Date): string {
  return now.toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });
}

function getItemSection(item: PlaylistItem): MediaSection {
  return item.section ?? classifyPlaylistItem(item);
}

type StreamQualityTag = '4K' | 'FHD' | 'HD' | null;

function detectStreamQuality(name: string): StreamQualityTag {
  const upper = name.toUpperCase();
  if (/(^|[^A-Z0-9])(4K|UHD|2160P)([^A-Z0-9]|$)/.test(upper)) return '4K';
  if (/(^|[^A-Z0-9])(FHD|1080P|FULL\s?HD)([^A-Z0-9]|$)/.test(upper)) return 'FHD';
  if (/(^|[^A-Z0-9])(HD|720P)([^A-Z0-9]|$)/.test(upper)) return 'HD';
  return null;
}

function getInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9À-ÿ\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return (name.trim().slice(0, 2) || 'VP').toUpperCase();
}

function MediaArtwork({
  logo,
  name,
  isPoster,
  accentSoft,
  accentText,
  quality,
}: {
  logo?: string;
  name: string;
  isPoster: boolean;
  accentSoft: string;
  accentText: string;
  quality: StreamQualityTag;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logo]);

  const showImg = Boolean(logo && isValidHttpUrl(logo) && !failed);

  return (
    <div
      className={`relative w-full overflow-hidden flex items-center justify-center ${
        isPoster ? 'aspect-[2/3]' : 'aspect-[16/9]'
      }`}
      style={{
        background: `radial-gradient(circle at 22% 15%, ${accentSoft}, transparent 62%), linear-gradient(160deg, #111726 0%, #070A11 100%)`,
      }}
    >
      {/* Subtle architectural scanline/grid sheen for futuristic broadcast depth */}
      <div
        className="absolute inset-0 opacity-[0.06] pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.45) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
        aria-hidden="true"
      />
      <div
        className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#06090F] via-[#06090F]/25 to-transparent pointer-events-none"
        aria-hidden="true"
      />

      {showImg ? (
        <img
          src={logo}
          alt={name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`relative z-10 w-full h-full transition-transform duration-200 group-hover:scale-[1.04] ${
            isPoster ? 'object-cover' : 'object-contain p-2.5 sm:p-3'
          }`}
        />
      ) : (
        <div className="relative z-10 flex flex-col items-center justify-center gap-1 select-none px-2">
          <span
            className="font-display text-xl sm:text-2xl font-bold tracking-wider"
            style={{ color: '#E2E8F0' }}
          >
            {getInitials(name)}
          </span>
        </div>
      )}

      {quality && (
        <span
          className="absolute bottom-1.5 left-2 z-20 font-mono text-[10px] font-bold tracking-wider leading-none pointer-events-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
          style={{ color: quality === '4K' ? accentText : '#CBD5E1' }}
        >
          {quality}
        </span>
      )}
    </div>
  );
}

export function MediaPlayerView({
  branding,
  savedPlaylists,
  deviceIdentity,
  initialPlaylistUrl,
  onConsumeInitialUrl,
  reloadTrigger = 0,
  guestMode = false,
  kioskMode = false,
  expiresAt,
  onRefreshPanel,
  announcementsOpenTrigger = 0,
  sessionStartedAtMs,
  onActiveChannelChange,
}: MediaPlayerViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const layoutTheme: LayoutTheme = branding.layoutTheme ?? 'hub';
  const announcementTitle = (branding.announcementTitle ?? '').trim();
  const announcementBody = (branding.announcementBody ?? '').trim();
  const hasActiveAnnouncement = Boolean(
    branding.announcementActive && (announcementTitle || announcementBody),
  );
  const isChristianTheme = Boolean(branding.christianThemeEnabled);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerShellRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>(
    layoutTheme === 'hub' ? 'hub' : 'catalog',
  );
  const [announcementsOpen, setAnnouncementsOpen] = useState(false);
  const [epgGuideOpen, setEpgGuideOpen] = useState(false);
  const [epgSearch, setEpgSearch] = useState('');
  const [epgIndex, setEpgIndex] = useState<EpgIndex | null>(null);
  const [epgLoading, setEpgLoading] = useState(false);
  const [m3uHeaderEpgUrl, setM3uHeaderEpgUrl] = useState<string>('');
  const [activePlaylistUrl, setActivePlaylistUrl] = useState<string>('');
  const [clockNow, setClockNow] = useState(() => new Date());
  const [epgTickMs, setEpgTickMs] = useState(() => Date.now());
  const [only4k, setOnly4k] = useState(false);

  const [items, setItems] = useState<PlaylistItem[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CatalogTab>('live');
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('Todas');
  const [detailItem, setDetailItem] = useState<PlaylistItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailVodInfo, setDetailVodInfo] = useState<XtreamVodInfo | null>(null);
  const [detailSeriesInfo, setDetailSeriesInfo] = useState<XtreamSeriesInfo | null>(null);
  const [detailSeasonIdx, setDetailSeasonIdx] = useState(0);
  const xtreamEnrichRunRef = useRef<string>('');
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importTab, setImportTab] = useState<ImportTab>('url');
  const [urlInput, setUrlInput] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualGroup, setManualGroup] = useState('Geral');
  const [manualUrl, setManualUrl] = useState('');
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState('');

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volumePct, setVolumePct] = useState(100);
  const [buffering, setBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState('');
  const [coverFit, setCoverFit] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const hudTimerRef = useRef<number | null>(null);

  const nativePlayerAvailable = useMemo(() => isNativeExoPlayerAvailable(), []);
  const [nativeError, setNativeError] = useState('');
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_ITEMS);
  const lastKioskLoadKeyRef = useRef<string | null>(null);
  const lastAttemptRef = useRef<{ url: string; label?: string } | null>(null);

  const primarySavedPlaylist = savedPlaylists[0];
  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  const activeItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId],
  );

  useEffect(() => {
    onActiveChannelChange?.(activeItem?.name ?? '');
  }, [activeItem?.name, onActiveChannelChange]);

  const openInNativePlayer = async (item: PlaylistItem) => {
    setNativeError('');
    onActiveChannelChange?.(item.name);
    const isLive = getItemSection(item) === 'live';
    const epgInfo = isLive ? getChannelEpgNowNext(epgIndex, item, Date.now()) : null;
    const epgNowTime = epgInfo?.now
      ? `${formatEpgTime(epgInfo.now.startMs)} – ${formatEpgTime(epgInfo.now.stopMs)}`
      : '';
    const epgNextTime = epgInfo?.next ? formatEpgTime(epgInfo.next.startMs) : '';
    let presenceTarget: { commitUrl: string; docName: string } | null = null;
    if (deviceIdentity && kioskMode) {
      try {
        presenceTarget = await buildPresenceHeartbeatTarget(deviceIdentity);
      } catch {
        presenceTarget = null;
      }
    }
    const epgSchedule = isLive
      ? [...(epgInfo?.now ? [epgInfo.now] : []), ...(epgInfo?.upcoming ?? [])]
          .slice(0, 8)
          .map((prog) => ({
            title: prog.title.slice(0, 140),
            startMs: prog.startMs,
            stopMs: prog.stopMs,
          }))
      : [];
    const epgScheduleJson = epgSchedule.length > 0 ? JSON.stringify(epgSchedule) : '';
    try {
      await playWithNativeExoPlayer({
        url: item.url,
        title: item.name,
        group: item.group,
        coverFit: true,
        epgNow: epgInfo?.now?.title ?? '',
        epgNowTime,
        epgNext: epgInfo?.next?.title ?? '',
        epgNextTime,
        epgProgress: epgInfo?.progressPct ?? 0,
        epgScheduleJson,
        isLive,
        presenceCommitUrl: presenceTarget?.commitUrl,
        presenceDocName: presenceTarget?.docName,
        presenceSessionStartedAtMs: sessionStartedAtMs,
      });
    } catch (err) {
      setNativeError(
        err instanceof Error ? err.message : 'Não foi possível abrir o player nativo.',
      );
    }
  };

  const closeFullscreenPlayer = () => {
    setSelectedId(null);
    onActiveChannelChange?.('');
    if (document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen().catch(() => {});
    }
  };

  const bumpHudVisibility = () => {
    setHudVisible(true);
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    hudTimerRef.current = window.setTimeout(() => {
      setHudVisible(false);
    }, 3800);
  };

  useEffect(() => {
    if (!activeItem || nativePlayerAvailable) {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
      return;
    }
    bumpHudVisibility();
    // Attempt native browser fullscreen right away when opening content
    const shell = playerShellRef.current;
    if (shell?.requestFullscreen && !document.fullscreenElement) {
      void shell.requestFullscreen().catch(() => {
        // Fallback fixed inset-0 overlay remains active in restricted WebViews
      });
    }
    return () => {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
    };
  }, [activeItem, nativePlayerAvailable]);

  useEffect(() => {
    setBackdropFailed(false);
  }, [branding.backdropUrl]);

  // Auto-switch viewMode whenever admin updates layoutTheme remotely
  useEffect(() => {
    setViewMode(layoutTheme === 'hub' ? 'hub' : 'catalog');
  }, [layoutTheme]);

  // Keep clock and EPG progress bars live in real time
  useEffect(() => {
    const syncNow = () => {
      const now = new Date();
      setClockNow(now);
      setEpgTickMs(now.getTime());
    };
    const intervalMs = activeItem || epgGuideOpen ? 1000 : 5000;
    const id = window.setInterval(syncNow, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [activeItem, epgGuideOpen]);

  const loadEpgFeed = async (options?: {
    overrideHeaderEpg?: string;
    overridePlaylistUrl?: string;
    forceRefresh?: boolean;
  }) => {
    const candidates = resolveEpgCandidateUrls({
      adminEpgUrl: branding.epgUrl,
      m3uHeaderEpgUrl: options?.overrideHeaderEpg ?? m3uHeaderEpgUrl,
      playlistUrl: options?.overridePlaylistUrl ?? (activePlaylistUrl || primarySavedPlaylist?.url),
    });
    if (candidates.length === 0) {
      setEpgIndex(null);
      return;
    }
    setEpgLoading(true);
    try {
      const parsed = await fetchEpgFromCandidates(candidates, {
        forceRefresh: options?.forceRefresh,
      });
      setEpgIndex(parsed);
    } finally {
      setEpgLoading(false);
    }
  };

  useEffect(() => {
    if (items.length === 0) return;
    void loadEpgFeed();
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadEpgFeed({ forceRefresh: true });
      }
    }, 15 * 60 * 1000);
    return () => window.clearInterval(refreshTimer);
  }, [branding.epgUrl, m3uHeaderEpgUrl, activePlaylistUrl, items.length > 0]);

  // External trigger from top header "Avisos" button
  useEffect(() => {
    if (announcementsOpenTrigger > 0) {
      setAnnouncementsOpen(true);
    }
  }, [announcementsOpenTrigger]);

  // Show a newly published announcement once per unique message on the APK
  useEffect(() => {
    if (!kioskMode || !hasActiveAnnouncement) return;
    const signature = `${announcementTitle}::${announcementBody}`;
    try {
      const seen = localStorage.getItem(SEEN_ANNOUNCEMENT_KEY);
      if (seen !== signature) {
        localStorage.setItem(SEEN_ANNOUNCEMENT_KEY, signature);
        setAnnouncementsOpen(true);
      }
    } catch {
      // Ignore storage failures
    }
  }, [kioskMode, hasActiveAnnouncement, announcementTitle, announcementBody]);

  // D-pad / keyboard Back & Escape ergonomics for TV Box and desktop
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (epgGuideOpen) {
        event.preventDefault();
        setEpgGuideOpen(false);
      } else if (announcementsOpen) {
        event.preventDefault();
        setAnnouncementsOpen(false);
      } else if (isImportOpen) {
        event.preventDefault();
        setIsImportOpen(false);
      } else if (activeItem) {
        event.preventDefault();
        closeFullscreenPlayer();
      } else if (layoutTheme === 'hub' && viewMode === 'catalog') {
        event.preventDefault();
        setViewMode('hub');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [epgGuideOpen, announcementsOpen, isImportOpen, layoutTheme, viewMode, activeItem]);

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites.slice(0, 200)));
    } catch {
      // ignore
    }
  }, [favorites]);

  const pickBestInitialTab = (parsed: PlaylistItem[]): CatalogTab => {
    let liveCount = 0;
    let movieCount = 0;
    let seriesCount = 0;
    for (const item of parsed) {
      const s = getItemSection(item);
      if (s === 'live') liveCount++;
      else if (s === 'movies') movieCount++;
      else seriesCount++;
    }
    if (liveCount > 0) return 'live';
    if (movieCount > 0) return 'movies';
    if (seriesCount > 0) return 'series';
    return 'live';
  };

  const applyLoadedItems = (
    parsed: PlaylistItem[],
    label: string,
    headerEpg?: string,
    playlistUrl?: string,
  ) => {
    setItems(parsed);
    setSourceLabel(label);
    if (headerEpg !== undefined) setM3uHeaderEpgUrl(headerEpg);
    if (playlistUrl !== undefined) setActivePlaylistUrl(playlistUrl);
    setActiveTab(pickBestInitialTab(parsed));
    setSelectedGroup('Todas');
    setSearch('');
    setVisibleCount(INITIAL_VISIBLE_ITEMS);
    setSelectedId(null);
    setNativeError('');
    setIsImportOpen(false);
  };

  const loadFromUrl = async (
    targetUrl: string,
    label?: string,
    options?: { forceRefresh?: boolean },
  ) => {
    lastAttemptRef.current = { url: targetUrl, label };
    setImportError('');
    let fallbackHost = '';
    try {
      fallbackHost = new URL(targetUrl).hostname;
    } catch {
      fallbackHost = 'Lista';
    }
    const resolvedLabel = label || fallbackHost;

    const triggerXtreamEnrichment = (urlForXtream: string, epgFallback: string) => {
      if (!extractXtreamCredentials(urlForXtream)) return;
      if (xtreamEnrichRunRef.current === urlForXtream) return;
      xtreamEnrichRunRef.current = urlForXtream;
      void fetchXtreamCatalogEnrichment(urlForXtream)
        .then((enrichedItems) => {
          if (!enrichedItems || enrichedItems.length === 0) return;
          if (lastAttemptRef.current?.url !== urlForXtream) return;
          setItems(enrichedItems);
          cacheParsedM3u(urlForXtream, {
            items: enrichedItems,
            epgUrl: epgFallback || undefined,
          });
        })
        .catch(() => {
          // Keep fast M3U list if player_api.php is disabled on server
        });
    };

    // Instant paint from cache while network updates in background
    const cached = getCachedM3uSync(targetUrl);
    if (cached && cached.items.length > 0 && !options?.forceRefresh) {
      applyLoadedItems(cached.items, resolvedLabel, cached.epgUrl ?? '', targetUrl);
      setImportLoading(false);
      // Only enrich in background if cached list wasn't already Xtream-enriched
      if (!cached.items.some((it) => it.xtreamType)) {
        triggerXtreamEnrichment(targetUrl, cached.epgUrl ?? '');
      }
      return;
    }

    setImportLoading(true);
    try {
      const result = await fetchAuthorizedM3uWithMeta(targetUrl, {
        forceRefresh: options?.forceRefresh,
      });
      if (result.items.length === 0) {
        throw new Error('O servidor respondeu, mas nenhum canal válido foi encontrado.');
      }
      applyLoadedItems(result.items, resolvedLabel, result.epgUrl ?? '', targetUrl);
      if (!result.items.some((it) => it.xtreamType)) {
        triggerXtreamEnrichment(targetUrl, result.epgUrl ?? '');
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erro ao carregar playlist.';
      const isHttpsMixed =
        window.location.protocol === 'https:' && /^http:\/\//i.test(targetUrl.trim());
      setImportError(
        isHttpsMixed && !nativePlayerAvailable
          ? 'Link HTTP bloqueado pelo navegador em página HTTPS (Mixed Content). Use o APK atualizado ou importe o arquivo .m3u local.'
          : msg.includes('Failed to fetch')
            ? 'O servidor da lista bloqueou a leitura direta (CORS) ou está inacessível. Verifique o DNS/credenciais ou use o APK atualizado.'
            : msg,
      );
      if (!kioskMode) {
        setIsImportOpen(true);
      }
    } finally {
      setImportLoading(false);
    }
  };

  const handleRetryLoad = () => {
    const target =
      lastAttemptRef.current ??
      (primarySavedPlaylist?.url
        ? { url: primarySavedPlaylist.url, label: primarySavedPlaylist.name }
        : null);
    if (!target?.url) return;
    void loadFromUrl(target.url, target.label, { forceRefresh: true });
  };

  useEffect(() => {
    if (!kioskMode) return;
    const targetUrl = primarySavedPlaylist?.url?.trim();
    if (!targetUrl) return;
    const loadKey = `${targetUrl}|${reloadTrigger}`;
    if (lastKioskLoadKeyRef.current === loadKey) return;
    lastKioskLoadKeyRef.current = loadKey;
    void loadFromUrl(targetUrl, primarySavedPlaylist?.name || 'Lista liberada', {
      forceRefresh: reloadTrigger > 0,
    });
  }, [kioskMode, primarySavedPlaylist?.url, primarySavedPlaylist?.name, reloadTrigger]);

  useEffect(() => {
    if (initialPlaylistUrl) {
      setUrlInput(initialPlaylistUrl);
      void loadFromUrl(initialPlaylistUrl);
      onConsumeInitialUrl?.();
    }
  }, [initialPlaylistUrl]);

  // Browser HLS.js playback (web preview only — native APK uses ExoPlayer Activity directly)
  useEffect(() => {
    if (nativePlayerAvailable) {
      return;
    }

    const video = videoRef.current;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!video || !activeItem) {
      setIsPlaying(false);
      setBuffering(false);
      setPlaybackError('');
      return;
    }

    setPlaybackError('');
    setBuffering(true);
    const streamUrl = activeItem.url;
    const isMixedContent = window.location.protocol === 'https:' && /^http:\/\//i.test(streamUrl);
    const looksHls = /\.m3u8(\?|$)/i.test(streamUrl) || streamUrl.toLowerCase().includes('m3u8');

    const tryNativePlayback = () => {
      video.src = streamUrl;
      video.load();
      video
        .play()
        .then(() => {
          setBuffering(false);
          setIsPlaying(true);
        })
        .catch(() => {
          setBuffering(false);
          setIsPlaying(false);
          if (isMixedContent) {
            setPlaybackError(
              'Fluxo HTTP bloqueado dentro de página HTTPS (Mixed Content). No APK atualizado o suporte HTTP está liberado.',
            );
          }
        });
    };

    if (looksHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: typeof Worker !== 'undefined',
        lowLatencyMode: true,
        startLevel: 0,
        maxBufferLength: 6,
        maxMaxBufferLength: 18,
        maxBufferHole: 0.3,
        nudgeOffset: 0.1,
        backBufferLength: 4,
        startFragPrefetch: true,
        testBandwidth: false,
        abrEwmaDefaultEstimate: 800000,
        liveSyncDurationCount: 2,
        liveMaxLatencyDurationCount: 5,
        manifestLoadingTimeOut: 5000,
        levelLoadingTimeOut: 5000,
        fragLoadingTimeOut: 7000,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 2,
        fragLoadingMaxRetry: 3,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setBuffering(false);
        video
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          hls.destroy();
          hlsRef.current = null;
          if (video.canPlayType('application/vnd.apple.mpegurl')) {
            tryNativePlayback();
            return;
          }
          setBuffering(false);
          setIsPlaying(false);
          if (isMixedContent) {
            setPlaybackError(
              'Fluxo HTTP bloqueado em página HTTPS (Mixed Content). Use uma URL HTTPS ou abra no APK atualizado.',
            );
          } else if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setPlaybackError(
              'Falha de rede ou bloqueio CORS ao abrir este fluxo. Confirme se o servidor está online ou teste no APK.',
            );
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            setPlaybackError('Erro de decodificação de mídia. Tente recarregar o fluxo.');
          } else {
            setPlaybackError('Não foi possível reproduzir este fluxo.');
          }
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl') || !looksHls) {
      tryNativePlayback();
    } else {
      setBuffering(false);
      setPlaybackError('Seu navegador não oferece suporte nativo para este formato de stream.');
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeItem, reloadTick, nativePlayerAvailable]);

  // Count items per tab (Ao vivo / Filmes / Séries / Favoritos)
  const tabCounts = useMemo(() => {
    let live = 0;
    let movies = 0;
    let series = 0;
    let favs = 0;
    for (const item of items) {
      const section = getItemSection(item);
      if (section === 'live') live++;
      else if (section === 'movies') movies++;
      else series++;
      if (favoritesSet.has(item.url)) favs++;
    }
    return { live, movies, series, favorites: favs };
  }, [items, favoritesSet]);

  // Items in the active tab
  const tabItems = useMemo(() => {
    if (activeTab === 'favorites') {
      return items.filter((item) => favoritesSet.has(item.url));
    }
    return items.filter((item) => getItemSection(item) === activeTab);
  }, [items, activeTab, favoritesSet]);

  // Categories sidebar for the active tab with exact counts
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of tabItems) {
      const key = item.group || 'Geral';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
    return [{ name: 'Todas', count: tabItems.length }, ...sorted.map(([name, count]) => ({ name, count }))];
  }, [tabItems]);

  // Real 4K / UHD count in the active tab
  const fourKCount = useMemo(() => {
    let total = 0;
    for (const item of tabItems) {
      if (detectStreamQuality(item.name) === '4K') total++;
    }
    return total;
  }, [tabItems]);

  // Final filtered list
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tabItems.filter((item) => {
      if (selectedGroup !== 'Todas' && (item.group || 'Geral') !== selectedGroup) {
        return false;
      }
      if (only4k && detectStreamQuality(item.name) !== '4K') {
        return false;
      }
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || (item.group || '').toLowerCase().includes(q);
    });
  }, [tabItems, selectedGroup, search, only4k]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_ITEMS);
  }, [activeTab, selectedGroup, search, only4k]);

  const displayedItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );

  const handleSelectTab = (tab: CatalogTab) => {
    setActiveTab(tab);
    setSelectedGroup('Todas');
    setSearch('');
    setOnly4k(false);
  };

  const launchPlaybackNow = (item: PlaylistItem) => {
    setDetailItem(null);
    if (nativePlayerAvailable) {
      setSelectedId(null);
      void openInNativePlayer(item);
      return;
    }
    setSelectedId(item.id);
    setHudVisible(true);
  };

  const handleCardSelect = (item: PlaylistItem) => {
    const section = getItemSection(item);
    // Canais ao vivo abrem instantaneamente (zapping rápido)
    if (section === 'live') {
      launchPlaybackNow(item);
      return;
    }

    // Filmes e Séries abrem tela de Detalhes + Sinopse + Episódios
    setDetailItem(item);
    setDetailVodInfo(null);
    setDetailSeriesInfo(null);
    setDetailSeasonIdx(0);

    const listUrl = activePlaylistUrl || primarySavedPlaylist?.url || '';
    if (!listUrl || !extractXtreamCredentials(listUrl)) {
      setDetailLoading(false);
      return;
    }

    if (section === 'series' && item.seriesId) {
      setDetailLoading(true);
      void fetchXtreamSeriesInfo(listUrl, item.seriesId)
        .then((info) => {
          if (info) setDetailSeriesInfo(info);
        })
        .finally(() => setDetailLoading(false));
    } else if (section === 'movies' && item.streamId) {
      setDetailLoading(true);
      void fetchXtreamVodInfo(listUrl, item.streamId)
        .then((info) => {
          if (info) setDetailVodInfo(info);
        })
        .finally(() => setDetailLoading(false));
    } else {
      setDetailLoading(false);
    }
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImportError('');
    setImportLoading(true);
    try {
      const content = await file.text();
      const parsed = parseM3uWithMeta(content);
      if (parsed.items.length === 0) {
        setImportError('Nenhum link http/https válido foi encontrado neste arquivo.');
        return;
      }
      applyLoadedItems(parsed.items, file.name, parsed.epgUrl ?? '', '');
    } catch {
      setImportError('Não foi possível ler o arquivo selecionado.');
    } finally {
      setImportLoading(false);
    }
  };

  const handleAddManual = (e: React.FormEvent) => {
    e.preventDefault();
    setImportError('');
    const name = manualName.trim();
    const url = manualUrl.trim();
    if (!name) {
      setImportError('Informe um título para o fluxo.');
      return;
    }
    if (!isValidHttpUrl(url)) {
      setImportError('Informe uma URL válida começando com http:// ou https://');
      return;
    }
    const group = manualGroup.trim() || 'Manual';
    const newItem: PlaylistItem = {
      id: `manual_${Date.now().toString(36)}`,
      name,
      url,
      group,
      section: classifyPlaylistItem({ name, url, group }),
    };
    setItems((prev) => [newItem, ...prev]);
    setActiveTab(newItem.section ?? 'live');
    setSelectedGroup('Todas');
    setSelectedId(newItem.id);
    if (!sourceLabel) setSourceLabel('Entradas manuais');
    setManualName('');
    setManualUrl('');
    setIsImportOpen(false);
  };

  const isPosterTab = activeTab === 'movies' || activeTab === 'series';
  const canShowBackdropImg = Boolean(
    branding.backdropUrl && isValidHttpUrl(branding.backdropUrl) && !backdropFailed,
  );

  const tabMeta: { key: CatalogTab; label: string; count: number; icon: typeof Tv }[] = [
    { key: 'live', label: 'Ao vivo', count: tabCounts.live, icon: Tv },
    { key: 'movies', label: 'Filmes', count: tabCounts.movies, icon: Film },
    { key: 'series', label: 'Séries', count: tabCounts.series, icon: Clapperboard },
    { key: 'favorites', label: 'Favoritos', count: tabCounts.favorites, icon: Heart },
  ];

  const isCompactLayout = layoutTheme === 'compact';

  const liveChannels = useMemo(
    () => items.filter((item) => getItemSection(item) === 'live'),
    [items],
  );

  const epgGuideEntries = useMemo(() => {
    const q = epgSearch.trim().toLowerCase();
    const entries: { item: PlaylistItem; epg: NonNullable<ReturnType<typeof getChannelEpgNowNext>> }[] = [];
    for (const item of liveChannels) {
      if (q && !item.name.toLowerCase().includes(q) && !(item.group || '').toLowerCase().includes(q)) {
        continue;
      }
      const info = getChannelEpgNowNext(epgIndex, item, epgTickMs);
      if (info) {
        entries.push({ item, epg: info });
      }
      if (entries.length >= 120) break;
    }
    return entries;
  }, [liveChannels, epgIndex, epgTickMs, epgSearch]);

  const openHubSection = (tab: CatalogTab) => {
    handleSelectTab(tab);
    setViewMode('catalog');
  };

  const handleRefreshAction = () => {
    if (onRefreshPanel) {
      onRefreshPanel();
    } else if (primarySavedPlaylist?.url) {
      handleRetryLoad();
    } else if (!kioskMode) {
      setImportError('');
      setIsImportOpen(true);
    }
  };

  return (
    <div
      className={
        kioskMode
          ? 'flex-1 min-h-0 overflow-hidden flex flex-col gap-2'
          : 'space-y-4 sm:space-y-5'
      }
    >
      {!kioskMode && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <BrandLogo
                logoUrl={branding.logoUrl}
                appName={branding.appName}
                accentPrimary={accent.primary}
                size="md"
              />
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white truncate">
                {branding.appName}
              </h1>
            </div>
            <p className="text-sm text-slate-400 mt-1.5 max-w-2xl">
              {branding.tagline ||
                'Reprodutor de mídia vazio. Importe sua lista M3U/HLS própria ou autorizada para começar.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAnnouncementsOpen(true)}
              className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={hasActiveAnnouncement ? { borderColor: accent.border } : undefined}
            >
              <BellRing
                className="w-3.5 h-3.5"
                style={hasActiveAnnouncement ? { color: accent.text } : undefined}
              />
              Avisos
            </button>
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setItems([]);
                  setSelectedId(null);
                  setSourceLabel('');
                  setSelectedGroup('Todas');
                }}
                className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-300 border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpar lista
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setImportError('');
                setIsImportOpen(true);
              }}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Plus className="w-4 h-4" />
              Carregar lista M3U
            </button>
          </div>
        </div>
      )}

      {/* HUB HOME VIEW (Professional IBO-Revenda-style portal synced via layoutTheme === 'hub') */}
      {viewMode === 'hub' && layoutTheme === 'hub' ? (
        <div
          className="relative flex-1 min-h-[380px] rounded-2xl border border-[#232A3B] overflow-hidden p-4 sm:p-6 lg:p-8 flex flex-col justify-between gap-5"
          style={{
            background: `radial-gradient(circle at 18% 18%, ${accent.soft}, transparent 52%), radial-gradient(circle at 86% 85%, rgba(30,41,59,0.45), transparent 55%), #07090D`,
          }}
        >
          {isChristianTheme ? (
            <img
              src={christianBackdropAsset}
              alt="Fundo sereno do Tema Cristão"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-55 pointer-events-none"
            />
          ) : canShowBackdropImg ? (
            <img
              src={branding.backdropUrl}
              alt="Fundo personalizável do portal"
              referrerPolicy="no-referrer"
              onError={() => setBackdropFailed(true)}
              className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
            />
          ) : null}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: isChristianTheme
                ? 'linear-gradient(180deg, rgba(7,9,13,0.48) 0%, rgba(7,9,13,0.42) 48%, rgba(7,9,13,0.88) 100%), radial-gradient(circle at 80% 18%, rgba(251,191,36,0.16), transparent 55%)'
                : 'linear-gradient(180deg, rgba(7,9,13,0.55) 0%, rgba(7,9,13,0.45) 50%, rgba(7,9,13,0.85) 100%)',
            }}
          />

          {/* Portal Top Row: Brand + Live Clock & Date */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <BrandLogo
                logoUrl={branding.logoUrl}
                appName={branding.appName}
                accentPrimary={accent.primary}
                size="md"
              />
              <div className="min-w-0">
                <h2 className="font-display text-lg sm:text-2xl font-bold text-white tracking-tight truncate">
                  {branding.appName}
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 truncate max-w-md">
                  {importLoading
                    ? 'Sincronizando canais, filmes e séries...'
                    : items.length > 0
                      ? `${items.length} itens prontos para reprodução`
                      : importError
                        ? 'Falha ao baixar lista — toque em Atualizar'
                        : branding.tagline || 'Central de entretenimento'}
                </p>
              </div>
            </div>

            <div className="text-right shrink-0">
              <p className="font-mono text-2xl sm:text-3xl lg:text-4xl font-bold text-white tabular-nums leading-none">
                {formatClock(clockNow)}
              </p>
              <p className="text-xs text-slate-300 mt-1 capitalize">
                {formatDateLong(clockNow)}
                {expiresAt && (
                  <>
                    <span className="text-slate-500 mx-1.5" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-emerald-400 tabular-nums">
                      Ativo até {formatIsoPtBr(expiresAt)}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          {/* Active Announcement Strip */}
          {hasActiveAnnouncement && (
            <button
              type="button"
              onClick={() => setAnnouncementsOpen(true)}
              className="relative z-10 w-full text-left bg-[#121620]/90 hover:bg-[#171E2E] border rounded-xl px-4 py-3 flex items-center justify-between gap-3 cursor-pointer transition-colors"
              style={{ borderColor: accent.border }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: accent.soft }}
                >
                  <BellRing className="w-4 h-4" style={{ color: accent.text }} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-white truncate">
                    {announcementTitle || 'Aviso do administrador'}
                  </p>
                  {announcementBody && (
                    <p className="text-xs text-slate-300 truncate mt-0.5">{announcementBody}</p>
                  )}
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          )}

          {/* Error banner if automatic list download failed */}
          {kioskMode && importError && items.length === 0 && !importLoading && (
            <div className="relative z-10 bg-rose-950/55 border border-rose-500/40 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <p className="text-xs sm:text-sm text-rose-200">{importError}</p>
              </div>
              <button
                type="button"
                onClick={handleRetryLoad}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg cursor-pointer shrink-0"
                style={{ backgroundColor: accent.primary }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Tentar novamente
              </button>
            </div>
          )}

          {/* Main Tile Grid (TV Box & Mobile friendly large focus targets) */}
          <div className="relative z-10 grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
            <button
              type="button"
              onClick={() => openHubSection('live')}
              className="group min-h-[112px] sm:min-h-[136px] lg:min-h-[156px] rounded-2xl border bg-[#121620]/90 hover:bg-[#192030] p-4 sm:p-5 flex flex-col justify-between text-left cursor-pointer transition-all"
              style={{
                borderColor: accent.border,
                backgroundImage: `linear-gradient(135deg, ${accent.soft}, transparent 65%)`,
              }}
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span
                  className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: accent.primary }}
                >
                  <Tv className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                </span>
                {items.length > 0 && (
                  <span className="font-mono text-lg sm:text-2xl font-bold text-white tabular-nums">
                    {tabCounts.live}
                  </span>
                )}
              </div>
              <div>
                <p className="font-display text-base sm:text-xl font-bold text-white">Ao vivo</p>
                <p className="text-xs text-slate-300 mt-0.5">Canais e esportes em grade</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => openHubSection('movies')}
              className="group min-h-[112px] sm:min-h-[136px] lg:min-h-[156px] rounded-2xl border border-[#2A3347] hover:border-slate-400 bg-[#121620]/90 hover:bg-[#192030] p-4 sm:p-5 flex flex-col justify-between text-left cursor-pointer transition-all"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-sky-600/25 border border-sky-400/35 flex items-center justify-center shrink-0">
                  <Film className="w-5 h-5 sm:w-6 sm:h-6 text-sky-300" />
                </span>
                {items.length > 0 && (
                  <span className="font-mono text-lg sm:text-2xl font-bold text-white tabular-nums">
                    {tabCounts.movies}
                  </span>
                )}
              </div>
              <div>
                <p className="font-display text-base sm:text-xl font-bold text-white">Filmes</p>
                <p className="text-xs text-slate-400 mt-0.5">Catálogo com capas</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => openHubSection('series')}
              className="group min-h-[112px] sm:min-h-[136px] lg:min-h-[156px] rounded-2xl border border-[#2A3347] hover:border-slate-400 bg-[#121620]/90 hover:bg-[#192030] p-4 sm:p-5 flex flex-col justify-between text-left cursor-pointer transition-all"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-emerald-600/25 border border-emerald-400/35 flex items-center justify-center shrink-0">
                  <Clapperboard className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-300" />
                </span>
                {items.length > 0 && (
                  <span className="font-mono text-lg sm:text-2xl font-bold text-white tabular-nums">
                    {tabCounts.series}
                  </span>
                )}
              </div>
              <div>
                <p className="font-display text-base sm:text-xl font-bold text-white">Séries</p>
                <p className="text-xs text-slate-400 mt-0.5">Temporadas e episódios</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => openHubSection('favorites')}
              className="group min-h-[104px] sm:min-h-[124px] lg:min-h-[136px] rounded-2xl border border-[#2A3347] hover:border-slate-400 bg-[#121620]/85 hover:bg-[#192030] p-4 sm:p-5 flex flex-col justify-between text-left cursor-pointer transition-all"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="w-10 h-10 rounded-xl bg-rose-600/20 border border-rose-400/35 flex items-center justify-center shrink-0">
                  <Heart className="w-5 h-5 text-rose-300" />
                </span>
                <span className="font-mono text-base sm:text-xl font-bold text-white tabular-nums">
                  {tabCounts.favorites}
                </span>
              </div>
              <div>
                <p className="font-display text-sm sm:text-lg font-bold text-white">Favoritos</p>
                <p className="text-xs text-slate-400 mt-0.5">Acesso rápido</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setEpgGuideOpen(true)}
              className="group min-h-[104px] sm:min-h-[124px] lg:min-h-[136px] rounded-2xl border bg-[#121620]/85 hover:bg-[#192030] p-4 sm:p-5 flex flex-col justify-between text-left cursor-pointer transition-all"
              style={{
                borderColor: epgIndex ? 'rgba(56, 189, 248, 0.4)' : '#2A3347',
              }}
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
                  <CalendarClock className="w-5 h-5 text-cyan-300" />
                </span>
                {epgIndex && (
                  <span className="font-mono text-xs font-semibold text-cyan-300 tabular-nums">
                    {epgGuideEntries.length}
                  </span>
                )}
              </div>
              <div>
                <p className="font-display text-sm sm:text-lg font-bold text-white">Guia EPG</p>
                <p className="text-xs text-slate-400 mt-0.5 truncate">
                  {epgLoading
                    ? 'Sincronizando guia...'
                    : epgIndex
                      ? 'Programação ao vivo'
                      : 'Sem guia configurado'}
                </p>
              </div>
            </button>


            <button
              type="button"
              onClick={handleRefreshAction}
              disabled={importLoading}
              className="group min-h-[104px] sm:min-h-[124px] lg:min-h-[136px] rounded-2xl border border-[#2A3347] hover:border-slate-400 bg-[#121620]/85 hover:bg-[#192030] p-4 sm:p-5 flex flex-col justify-between text-left cursor-pointer transition-all disabled:opacity-60"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                  <RefreshCw
                    className={`w-5 h-5 text-slate-200 ${importLoading ? 'animate-spin' : ''}`}
                  />
                </span>
              </div>
              <div>
                <p className="font-display text-sm sm:text-lg font-bold text-white">
                  {importLoading ? 'Atualizando...' : 'Atualizar'}
                </p>
                <p className="text-xs text-slate-400 mt-0.5">Sincronizar lista e layout</p>
              </div>
            </button>
          </div>

          {/* Hub Bottom Bar */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-slate-300 pt-2 border-t border-white/10">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {deviceIdentity && (
                <span className="font-mono tabular-nums">
                  MAC {deviceIdentity.macAddress} · Chave {deviceIdentity.deviceKey}
                </span>
              )}
            </div>
            {branding.supportContact && (
              <span className="font-medium text-slate-200 truncate">
                Suporte: {branding.supportContact}
              </span>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Unified futuristic command toolbar: Back + Tabs + 4K filter + Search + Reload */}
          <div className="shrink-0 bg-[#0B0F19]/85 backdrop-blur-md border border-white/[0.08] rounded-xl px-2 py-1.5 flex items-center justify-between gap-2 overflow-x-auto">
            <div
              className="flex items-center gap-1 shrink-0"
              role="tablist"
              aria-label="Seções de mídia"
            >
              {layoutTheme === 'hub' && (
                <button
                  type="button"
                  onClick={() => setViewMode('hub')}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] rounded-lg whitespace-nowrap shrink-0 cursor-pointer mr-1 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Início</span>
                </button>
              )}

              {tabMeta.map(({ key, label, count, icon: Icon }) => {
                const active = activeTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleSelectTab(key)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                      active ? 'text-white' : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.05]'
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: accent.primary,
                            boxShadow: `0 0 18px ${accent.soft}`,
                          }
                        : undefined
                    }
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{label}</span>
                    {items.length > 0 && (
                      <span
                        className={`hidden md:inline text-[11px] font-mono tabular-nums ${
                          active ? 'text-white/85' : 'text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}

              {fourKCount > 0 && (
                <button
                  type="button"
                  onClick={() => setOnly4k((v) => !v)}
                  aria-pressed={only4k}
                  title="Filtrar transmissões em 4K / UHD"
                  className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-all ml-0.5 ${
                    only4k
                      ? 'text-white'
                      : 'text-slate-300 bg-white/[0.03] border-white/[0.1] hover:border-white/25'
                  }`}
                  style={
                    only4k
                      ? {
                          backgroundColor: accent.soft,
                          borderColor: accent.primary,
                          color: accent.text,
                        }
                      : undefined
                  }
                >
                  <span>4K</span>
                  <span className="text-[10px] opacity-80 tabular-nums">{fourKCount}</span>
                </button>
              )}

              {liveChannels.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEpgGuideOpen(true)}
                  title="Abrir guia de programação (EPG)"
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-all ml-0.5 text-cyan-200 bg-cyan-500/10 border-cyan-400/30 hover:bg-cyan-500/20"
                >
                  <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                  <span>EPG</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 min-w-[150px] sm:min-w-[200px] md:min-w-[260px] flex-1 max-w-xs ml-auto">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar canal, filme..."
                  className="w-full min-h-[36px] bg-[#06090F]/90 border border-white/[0.09] focus:border-white/30 rounded-lg pl-8 pr-2.5 py-1 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />
              </div>

              {kioskMode && primarySavedPlaylist?.url && (
                <button
                  type="button"
                  onClick={handleRetryLoad}
                  disabled={importLoading}
                  title="Recarregar lista"
                  aria-label="Recarregar lista"
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-200 bg-[#06090F]/90 border border-white/[0.09] hover:border-white/25 rounded-lg disabled:opacity-60 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${importLoading ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          </div>

          {/* Edge-to-edge futuristic split stage: Left Categories | Right Media Grid */}
          <div
            className={`flex flex-col sm:flex-row items-stretch rounded-xl border border-white/[0.08] bg-[#0A0E17]/75 overflow-hidden ${
              kioskMode ? 'flex-1 min-h-0' : 'sm:h-[680px]'
            }`}
          >
            {/* LEFT SIDE: Sleek hairline-separated Categories sidebar */}
            <aside
              className="flex flex-col shrink-0 sm:w-44 md:w-52 lg:w-60 border-b sm:border-b-0 sm:border-r border-white/[0.07] bg-[#070A12]/80 min-h-0"
              aria-label="Categorias"
            >
              <div className="hidden sm:flex items-center justify-between px-3 py-2 border-b border-white/[0.06] shrink-0">
                <h2 className="font-display text-[11px] font-semibold text-slate-300 tracking-wide">
                  Categorias
                </h2>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {Math.max(0, categories.length - 1)}
                </span>
              </div>

              <div className="flex sm:flex-col overflow-x-auto sm:overflow-x-hidden sm:overflow-y-auto p-1.5 gap-1 min-h-0">
                {categories.map((cat) => {
                  const active = selectedGroup === cat.name;
                  return (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => setSelectedGroup(cat.name)}
                      className={`min-h-[38px] sm:w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs rounded-lg whitespace-nowrap sm:whitespace-normal text-left shrink-0 cursor-pointer transition-colors border ${
                        active
                          ? 'text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border-transparent'
                      }`}
                      style={
                        active
                          ? {
                              background: `linear-gradient(90deg, ${accent.soft}, rgba(255,255,255,0.03))`,
                              borderColor: accent.border,
                            }
                          : undefined
                      }
                    >
                      <span className="truncate">{cat.name}</span>
                      <span
                        className={`text-[11px] font-mono tabular-nums shrink-0 ${
                          active ? 'font-semibold' : 'text-slate-500'
                        }`}
                        style={active ? { color: accent.text } : undefined}
                      >
                        {cat.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* RIGHT SIDE: Slim active stream bar + scrollable grid stage */}
            <section className="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col">
              {/* Show only a slim dismissible alert if launching the native player fails */}
              {nativePlayerAvailable && nativeError && (
                <div
                  className="shrink-0 px-3 py-2 border-b border-rose-500/30 bg-rose-950/60 flex items-center justify-between gap-2.5"
                  role="alert"
                >
                  <div className="min-w-0 flex items-center gap-2 text-xs text-rose-200">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span className="truncate">{nativeError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNativeError('')}
                    aria-label="Fechar aviso de erro"
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center text-rose-300 hover:text-white rounded-lg cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

          {activeItem && !nativePlayerAvailable && (() => {
            const activeIsLive = getItemSection(activeItem) === 'live';
            const activeEpg = activeIsLive ? getChannelEpgNowNext(epgIndex, activeItem, epgTickMs) : null;
            const activeQuality = detectStreamQuality(activeItem.name);
            const showChrome = hudVisible || !isPlaying || buffering || Boolean(playbackError);
            return (
              <div
                ref={playerShellRef}
                onMouseMove={bumpHudVisibility}
                onClick={() => {
                  if (hudVisible && isPlaying && !buffering && !playbackError) {
                    setHudVisible(false);
                  } else {
                    bumpHudVisibility();
                  }
                }}
                className="fixed inset-0 z-[60] w-screen h-[100dvh] bg-[#04060B] overflow-hidden select-none"
              >
                <video
                  ref={videoRef}
                  playsInline
                  preload="auto"
                  muted={isMuted}
                  onWaiting={() => setBuffering(true)}
                  onPlaying={() => {
                    setBuffering(false);
                    setIsPlaying(true);
                  }}
                  onPause={() => setIsPlaying(false)}
                  onError={() => {
                    if (!hlsRef.current) {
                      setBuffering(false);
                      setIsPlaying(false);
                      setPlaybackError(
                        'Não foi possível carregar este fluxo diretamente no navegador.',
                      );
                    }
                  }}
                  className={`w-full h-full bg-black ${coverFit ? 'object-cover' : 'object-contain'}`}
                />

                {/* Top futuristic obsidian glass HUD */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`fixed inset-x-0 top-0 z-20 pt-safe px-safe transition-opacity duration-200 ${
                    showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                  }`}
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(4,7,14,0.92) 0%, rgba(4,7,14,0.58) 65%, transparent 100%)',
                  }}
                >
                  <div className="px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={closeFullscreenPlayer}
                        aria-label="Fechar player"
                        className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#0B1221]/85 hover:bg-[#121D33] border border-cyan-400/25 hover:border-cyan-300/60 rounded-xl backdrop-blur-md cursor-pointer shrink-0 transition-colors"
                      >
                        <ArrowLeft className="w-4 h-4 text-cyan-300" />
                        <span>Voltar</span>
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                            {activeItem.name}
                          </h2>
                          {activeQuality && (
                            <span
                              className="font-mono text-[11px] font-bold tracking-wider shrink-0"
                              style={{ color: activeQuality === '4K' ? accent.text : '#38BDF8' }}
                            >
                              {activeQuality}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-300 truncate">
                          {activeItem.group}
                          {activeIsLive && (
                            <>
                              <span className="text-slate-500 mx-1.5" aria-hidden="true">·</span>
                              <span className="text-cyan-300 font-medium">Ao vivo</span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <span className="hidden sm:inline font-mono text-sm font-semibold text-slate-200 tabular-nums shrink-0">
                      {formatClock(clockNow)}
                    </span>
                  </div>
                </div>

                {/* Loading state */}
                {buffering && !playbackError && (
                  <div className="fixed inset-0 z-10 flex flex-col items-center justify-center bg-[#04060B]/55 pointer-events-none gap-2.5">
                    <RefreshCw className="w-9 h-9 text-cyan-300 animate-spin" />
                    <p className="text-sm font-semibold text-white">{activeItem.name}</p>
                    <p className="text-xs text-cyan-300/90">Conectando em tela cheia...</p>
                  </div>
                )}

                {/* Error state */}
                {playbackError && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="fixed inset-0 z-30 flex flex-col items-center justify-center bg-[#04060B]/92 p-6 text-center gap-3"
                  >
                    <AlertCircle className="w-9 h-9 text-rose-400" />
                    <p className="text-sm sm:text-base font-medium text-white max-w-md">
                      {playbackError}
                    </p>
                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setReloadTick((n) => n + 1)}
                        className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white rounded-xl cursor-pointer"
                        style={{ backgroundColor: accent.primary }}
                      >
                        <RefreshCw className="w-4 h-4" />
                        Tentar novamente
                      </button>
                      <button
                        type="button"
                        onClick={closeFullscreenPlayer}
                        className="min-h-[44px] px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-200 bg-white/10 hover:bg-white/15 rounded-xl cursor-pointer"
                      >
                        Voltar
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom futuristic EPG + transport glass HUD */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`fixed inset-x-0 bottom-0 z-20 pb-safe px-safe transition-opacity duration-200 ${
                    showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                  }`}
                  style={{
                    background:
                      'linear-gradient(0deg, rgba(4,7,14,0.95) 0%, rgba(4,7,14,0.68) 65%, transparent 100%)',
                  }}
                >
                  <div className="px-4 sm:px-6 pb-4 sm:pb-5 pt-6 space-y-3 max-w-6xl mx-auto">
                    {activeEpg && (activeEpg.now || activeEpg.next) && (
                      <div className="bg-[#070C17]/88 backdrop-blur-md border border-cyan-400/25 rounded-xl px-4 py-2.5 space-y-1.5">
                        {activeEpg.now && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-3 text-xs sm:text-sm">
                              <span className="font-semibold text-white truncate">
                                Agora · {activeEpg.now.title}
                              </span>
                              <span className="font-mono text-xs text-cyan-300 tabular-nums shrink-0">
                                {formatEpgTime(activeEpg.now.startMs)} – {formatEpgTime(activeEpg.now.stopMs)}
                              </span>
                            </div>
                            <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
                              <div
                                className="h-full rounded-full bg-cyan-400"
                                style={{ width: `${activeEpg.progressPct}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {activeEpg.next && (
                          <p className="text-xs text-slate-300 truncate tabular-nums">
                            <span className="font-mono text-slate-400 mr-1.5">
                              {formatEpgTime(activeEpg.next.startMs)}
                            </span>
                            A seguir · {activeEpg.next.title}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-3 bg-[#090F1E]/85 backdrop-blur-md border border-white/[0.1] rounded-xl px-3 py-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            const v = videoRef.current;
                            if (!v) return;
                            if (v.paused) {
                              v.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
                            } else {
                              v.pause();
                              setIsPlaying(false);
                            }
                            bumpHudVisibility();
                          }}
                          aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                          className="min-h-[44px] min-w-[44px] rounded-xl text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                          style={{ backgroundColor: accent.primary }}
                        >
                          {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const v = videoRef.current;
                            if (!v) return;
                            const next = Math.max(0, Math.round((v.volume - 0.1) * 10) / 10);
                            v.volume = next;
                            v.muted = next === 0;
                            setIsMuted(next === 0);
                            setVolumePct(Math.round(next * 100));
                            bumpHudVisibility();
                          }}
                          aria-label="Diminuir volume"
                          className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.1] hover:border-cyan-400/40 text-white font-mono text-lg font-bold flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          −
                        </button>
                        <span className="font-mono text-xs font-semibold text-cyan-300 tabular-nums min-w-[38px] text-center">
                          {isMuted ? 0 : volumePct}%
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const v = videoRef.current;
                            if (!v) return;
                            const next = Math.min(1, Math.round((v.volume + 0.1) * 10) / 10);
                            v.volume = next;
                            v.muted = false;
                            setIsMuted(false);
                            setVolumePct(Math.round(next * 100));
                            bumpHudVisibility();
                          }}
                          aria-label="Aumentar volume"
                          className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.1] hover:border-cyan-400/40 text-white font-mono text-lg font-bold flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const v = videoRef.current;
                            if (!v) return;
                            v.muted = !v.muted;
                            setIsMuted(v.muted);
                            bumpHudVisibility();
                          }}
                          aria-label={isMuted ? 'Ativar áudio' : 'Silenciar'}
                          className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                        </button>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {liveChannels.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (document.fullscreenElement && document.exitFullscreen) {
                                void document.exitFullscreen().catch(() => {});
                              }
                              setEpgGuideOpen(true);
                              bumpHudVisibility();
                            }}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-cyan-200 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <CalendarClock className="w-4 h-4" />
                            <span className="hidden sm:inline">EPG</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setCoverFit((v) => !v);
                            bumpHudVisibility();
                          }}
                          className="hidden sm:inline-flex min-h-[44px] items-center px-3.5 text-xs font-semibold text-slate-100 bg-white/[0.08] hover:bg-white/[0.15] rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {coverFit ? 'Ajustar' : 'Preencher'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReloadTick((n) => n + 1);
                            bumpHudVisibility();
                          }}
                          aria-label="Recarregar transmissão"
                          className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const el = playerShellRef.current;
                            if (!el) return;
                            if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
                            else if (el.requestFullscreen) void el.requestFullscreen().catch(() => {});
                            bumpHudVisibility();
                          }}
                          aria-label="Alternar tela cheia"
                          className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Maximize2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Grid container (flat hairline, zero nested card clutter) */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-3 py-1.5 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0 bg-[#080C14]/70">
              <div className="min-w-0 flex items-center gap-2 text-xs text-slate-400">
                <span className="font-semibold text-slate-100 truncate">
                  {selectedGroup === 'Todas'
                    ? activeTab === 'live'
                      ? 'Todos os canais'
                      : activeTab === 'movies'
                        ? 'Todos os filmes'
                        : activeTab === 'series'
                          ? 'Todas as séries'
                          : 'Seus favoritos'
                    : selectedGroup}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="font-mono tabular-nums whitespace-nowrap">
                  {filteredItems.length} {filteredItems.length === 1 ? 'item' : 'itens'}
                </span>
                {only4k && (
                  <>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span className="font-mono font-semibold" style={{ color: accent.text }}>
                      Filtro 4K
                    </span>
                  </>
                )}
              </div>
              <span className="hidden sm:inline text-[11px] font-mono text-slate-400 whitespace-nowrap shrink-0">
                {guestMode ? 'Modo local' : 'Prioridade 4K/UHD'}
              </span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 sm:p-3">
              {importLoading ? (
                <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center gap-2.5">
                  <RefreshCw className="w-6 h-6 animate-spin" style={{ color: accent.text }} />
                  <p className="text-sm font-semibold text-white">Baixando lista do servidor...</p>
                  <p className="text-xs text-slate-400 max-w-sm">
                    Separando canais ao vivo, filmes e séries automaticamente.
                  </p>
                </div>
              ) : items.length === 0 && kioskMode && importError ? (
                <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center gap-3 p-4">
                  <AlertCircle className="w-8 h-8 text-rose-400" />
                  <div>
                    <h3 className="font-display text-base font-semibold text-white">
                      Não foi possível carregar a lista
                    </h3>
                    <p className="text-xs text-rose-300 mt-1 max-w-md leading-relaxed" role="alert">
                      {importError}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRetryLoad}
                    className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                    style={{ backgroundColor: accent.primary }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Tentar novamente
                  </button>
                </div>
              ) : items.length === 0 ? (
                <div
                  className="relative h-full min-h-[260px] rounded-xl overflow-hidden flex items-center justify-center p-6 text-center"
                  style={{
                    background: `radial-gradient(circle at 25% 25%, ${accent.soft}, transparent 55%), #07090D`,
                  }}
                >
                  {canShowBackdropImg && (
                    <img
                      src={branding.backdropUrl}
                      alt="Fundo personalizável do reprodutor"
                      referrerPolicy="no-referrer"
                      onError={() => setBackdropFailed(true)}
                      className="absolute inset-0 w-full h-full object-cover opacity-40"
                    />
                  )}
                  <div className="relative z-10 max-w-md space-y-3.5">
                    <div className="flex justify-center">
                      <BrandLogo
                        logoUrl={branding.logoUrl}
                        appName={branding.appName}
                        accentPrimary={accent.primary}
                        size="md"
                      />
                    </div>
                    {kioskMode ? (
                      <>
                        <div>
                          <h3 className="font-display text-lg font-semibold text-white">
                            Lista pronta para carregar
                          </h3>
                          <p className="text-xs sm:text-sm text-slate-300 mt-1">
                            Toque abaixo para baixar os canais, filmes e séries liberados pelo
                            painel.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleRetryLoad}
                          className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                          style={{ backgroundColor: accent.primary }}
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Carregar lista
                        </button>
                      </>
                    ) : (
                      <>
                        <div>
                          <h3 className="font-display text-lg font-semibold text-white">
                            Nenhuma lista carregada
                          </h3>
                          <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
                            Importe um arquivo .m3u local, informe a URL de uma playlist autorizada
                            ou adicione um stream direto.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setImportTab('file');
                              setImportError('');
                              setIsImportOpen(true);
                            }}
                            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                            style={{ backgroundColor: accent.primary }}
                          >
                            <Upload className="w-3.5 h-3.5" />
                            Importar arquivo .m3u
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setImportTab('url');
                              setImportError('');
                              setIsImportOpen(true);
                            }}
                            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/20 rounded-lg cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            Informar URL
                          </button>
                        </div>
                        {savedPlaylists.length > 0 && (
                          <div className="text-left space-y-1.5 pt-3 border-t border-white/10">
                            <p className="text-xs font-medium text-slate-300">Playlists salvas</p>
                            {savedPlaylists.slice(0, 3).map((playlist) => (
                              <button
                                key={playlist.id}
                                type="button"
                                onClick={() => void loadFromUrl(playlist.url, playlist.name)}
                                className="w-full text-left px-3 py-2 rounded-lg bg-[#0B0E14]/90 border border-[#232A3B] hover:border-slate-500 cursor-pointer"
                              >
                                <p className="text-xs font-medium text-slate-100 truncate">
                                  {playlist.name}
                                </p>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ) : displayedItems.length === 0 ? (
                <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center gap-2 p-6">
                  <p className="text-sm text-slate-300">
                    {activeTab === 'favorites'
                      ? 'Nenhum item favoritado ainda. Toque no coração de um canal, filme ou série.'
                      : 'Nenhum item encontrado nesta seção ou busca.'}
                  </p>
                </div>
              ) : (
                <>
                  {isCompactLayout ? (
                    <div className="divide-y divide-[#1E2534] border border-[#232A3B] rounded-xl overflow-hidden bg-[#0B0E14]">
                      {displayedItems.map((item) => {
                        const isSelected = item.id === selectedId;
                        const isFav = favoritesSet.has(item.url);
                        const epgInfo =
                          getItemSection(item) === 'live'
                            ? getChannelEpgNowNext(epgIndex, item, epgTickMs)
                            : null;
                        return (
                          <div
                            key={item.id}
                            className={`flex items-center gap-2 pr-2 transition-colors ${
                              isSelected ? 'bg-[#171E2E]' : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleCardSelect(item)}
                              className="flex-1 min-w-0 min-h-[54px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                            >
                              <div className="min-w-0 flex items-center gap-3 flex-1">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{
                                    backgroundColor: isSelected ? accent.primary : 'rgba(148,163,184,0.35)',
                                  }}
                                  aria-hidden="true"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-medium text-slate-100 truncate">
                                    {item.name}
                                  </p>
                                  {epgInfo?.now ? (
                                    <div className="space-y-1 mt-0.5 min-w-0">
                                      <div className="flex items-center justify-between gap-2 text-xs">
                                        <span className="text-cyan-300 truncate">
                                          {epgInfo.now.title}
                                        </span>
                                        <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                                          {formatEpgTime(epgInfo.now.startMs)}–{formatEpgTime(epgInfo.now.stopMs)}
                                        </span>
                                      </div>
                                      <div className="h-[2px] w-full max-w-[300px] bg-white/10 overflow-hidden rounded-full">
                                        <div
                                          className="h-full bg-cyan-400"
                                          style={{ width: `${epgInfo.progressPct}%` }}
                                        />
                                      </div>
                                      {epgInfo.next && (
                                        <p className="text-[11px] text-slate-400 truncate tabular-nums">
                                          {formatEpgTime(epgInfo.next.startMs)} · {epgInfo.next.title}
                                        </p>
                                      )}
                                    </div>
                                  ) : (
                                    <p className="text-xs text-slate-500 truncate">{item.group}</p>
                                  )}
                                </div>
                              </div>
                              <Play
                                className="w-4 h-4 shrink-0"
                                style={{ color: isSelected ? accent.text : '#64748B' }}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFavorites((prev) =>
                                  prev.includes(item.url)
                                    ? prev.filter((x) => x !== item.url)
                                    : [...prev, item.url],
                                );
                              }}
                              aria-label={isFav ? 'Remover dos favoritos' : 'Favoritar'}
                              className={`min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg cursor-pointer shrink-0 ${
                                isFav ? 'text-rose-400' : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div
                      className={`grid gap-2 sm:gap-2.5 ${
                        isPosterTab
                          ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7'
                          : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6'
                      }`}
                    >
                      {displayedItems.map((item) => {
                        const isSelected = item.id === selectedId;
                        const isFav = favoritesSet.has(item.url);
                        const quality = detectStreamQuality(item.name);
                        const cardIsPoster =
                          isPosterTab ||
                          (activeTab === 'favorites' && getItemSection(item) !== 'live');
                        const epgInfo = !cardIsPoster
                          ? getChannelEpgNowNext(epgIndex, item, epgTickMs)
                          : null;
                        return (
                          <div
                            key={item.id}
                            className={`group relative rounded-xl border overflow-hidden transition-all duration-150 flex flex-col hover:-translate-y-0.5 ${
                              isSelected
                                ? 'bg-[#121A2B]'
                                : 'bg-[#090D16] border-white/[0.08] hover:border-cyan-400/35'
                            }`}
                            style={
                              isSelected
                                ? {
                                    borderColor: accent.primary,
                                    boxShadow: `0 0 22px ${accent.soft}`,
                                  }
                                : undefined
                            }
                          >
                            <button
                              type="button"
                              onClick={() => handleCardSelect(item)}
                              className="flex-1 flex flex-col text-left cursor-pointer focus-visible:outline-offset-[-2px]"
                            >
                              <MediaArtwork
                                logo={item.logo}
                                name={item.name}
                                isPoster={cardIsPoster}
                                accentSoft={accent.soft}
                                accentText={accent.text}
                                quality={quality}
                              />
                              <div className="px-2.5 py-2 flex-1 flex flex-col justify-between gap-1 min-w-0">
                                <p className="text-xs font-semibold text-slate-100 line-clamp-1 leading-snug">
                                  {item.name}
                                </p>
                                {epgInfo?.now ? (
                                  <div className="space-y-1 min-w-0">
                                    <p className="text-[11px] text-cyan-300 truncate leading-tight">
                                      {epgInfo.now.title}
                                    </p>
                                    <div className="h-[2px] w-full bg-white/10 overflow-hidden rounded-full">
                                      <div
                                        className="h-full bg-cyan-400"
                                        style={{ width: `${epgInfo.progressPct}%` }}
                                      />
                                    </div>
                                    <p className="text-[10px] font-mono text-slate-400 truncate tabular-nums">
                                      {formatEpgTime(epgInfo.now.startMs)}–{formatEpgTime(epgInfo.now.stopMs)}
                                      {epgInfo.next ? ` · ${epgInfo.next.title}` : ''}
                                    </p>
                                  </div>
                                ) : (
                                  <p className="text-[11px] text-slate-500 truncate">{item.group}</p>
                                )}
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFavorites((prev) =>
                                  prev.includes(item.url)
                                    ? prev.filter((x) => x !== item.url)
                                    : [...prev, item.url],
                                );
                              }}
                              aria-label={isFav ? 'Remover dos favoritos' : 'Favoritar'}
                              className={`absolute top-1.5 right-1.5 z-20 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-[#06090F]/75 hover:bg-[#06090F]/95 backdrop-blur-sm cursor-pointer ${
                                isFav ? 'text-rose-400' : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {filteredItems.length > displayedItems.length && (
                    <div className="pt-3.5">
                      <button
                        type="button"
                        onClick={() => setVisibleCount((prev) => prev + INITIAL_VISIBLE_ITEMS)}
                        className="w-full min-h-[42px] py-2 text-xs font-medium text-slate-200 bg-white/[0.04] border border-white/[0.1] hover:border-white/25 rounded-lg cursor-pointer tabular-nums"
                      >
                        Mostrar mais ({filteredItems.length - displayedItems.length} restantes)
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </section>
      </div>
        </>
      )}

      {/* Footer metadata (hidden inside APK kiosk catalog so cards never collide on short screens) */}
      {!kioskMode && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] sm:text-xs text-slate-400 px-1">
          <p className="max-w-2xl">
            {branding.disclaimerText ||
              'Este reprodutor não fornece conteúdo pré-instalado. Use apenas listas próprias ou autorizadas.'}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {deviceIdentity && (
              <span className="font-mono text-slate-300 tabular-nums break-all sm:break-normal">
                MAC {deviceIdentity.macAddress} · Chave {deviceIdentity.deviceKey}
              </span>
            )}
            {branding.supportContact && (
              <span className="font-medium text-slate-300 break-words">
                Suporte: {branding.supportContact}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Import Modal (Web Preview) */}
      {isImportOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#232A3B] shrink-0">
              <h2 className="font-display text-base font-semibold text-white">
                Carregar lista autorizada
              </h2>
              <button
                type="button"
                onClick={() => setIsImportOpen(false)}
                aria-label="Fechar"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-4 shrink-0">
              <div className="flex items-center gap-1 p-1 bg-[#0B0E14] rounded-lg border border-[#232A3B]">
                {(
                  [
                    ['url', 'URL M3U/HLS'],
                    ['file', 'Arquivo local'],
                    ['manual', 'Fluxo único'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setImportTab(key);
                      setImportError('');
                    }}
                    className={`flex-1 min-h-[38px] px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                      importTab === key ? 'bg-[#1D2433] text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {importTab === 'url' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadFromUrl(urlInput);
                  }}
                  className="space-y-4"
                >
                  <div>
                    <label htmlFor="m3u-url-input" className="block text-xs font-medium text-slate-300 mb-1.5">
                      Endereço direto (.m3u ou .m3u8)
                    </label>
                    <input
                      id="m3u-url-input"
                      type="url"
                      required
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://seu-servidor.exemplo/lista.m3u"
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsImportOpen(false)}
                      className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={importLoading}
                      className="px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                      style={{ backgroundColor: accent.primary }}
                    >
                      {importLoading ? 'Carregando...' : 'Abrir lista'}
                    </button>
                  </div>
                </form>
              )}

              {importTab === 'file' && (
                <div className="space-y-4">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".m3u,.m3u8,.txt"
                    onChange={handleFileSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={importLoading}
                    className="w-full border border-dashed border-[#364159] hover:border-slate-400 rounded-xl p-8 text-center bg-[#0B0E14] cursor-pointer"
                  >
                    <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2.5" />
                    <p className="text-sm font-medium text-slate-200">
                      Selecionar arquivo .m3u ou .m3u8
                    </p>
                    <p className="text-xs text-slate-500 mt-1">Processamento local no aparelho.</p>
                  </button>
                </div>
              )}

              {importTab === 'manual' && (
                <form onSubmit={handleAddManual} className="space-y-3">
                  <div>
                    <label htmlFor="manual-name" className="block text-xs font-medium text-slate-300 mb-1">
                      Título
                    </label>
                    <input
                      id="manual-name"
                      type="text"
                      required
                      maxLength={80}
                      value={manualName}
                      onChange={(e) => setManualName(e.target.value)}
                      placeholder="Ex.: Transmissão Institucional"
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="manual-group" className="block text-xs font-medium text-slate-300 mb-1">
                      Categoria
                    </label>
                    <input
                      id="manual-group"
                      type="text"
                      maxLength={40}
                      value={manualGroup}
                      onChange={(e) => setManualGroup(e.target.value)}
                      placeholder="Geral"
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="manual-url" className="block text-xs font-medium text-slate-300 mb-1">
                      URL do stream (http/https)
                    </label>
                    <input
                      id="manual-url"
                      type="url"
                      required
                      value={manualUrl}
                      onChange={(e) => setManualUrl(e.target.value)}
                      placeholder="https://seu-dominio.exemplo/stream.m3u8"
                      className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsImportOpen(false)}
                      className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                      style={{ backgroundColor: accent.primary }}
                    >
                      Adicionar ao player
                    </button>
                  </div>
                </form>
              )}

              {importError && (
                <p className="text-xs text-rose-400 leading-relaxed" role="alert">
                  {importError}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Dedicated Announcements Modal (Tela de Avisos) */}
      {announcementsOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
          aria-labelledby="announcements-modal-title"
        >
          <div className="w-full max-w-lg bg-[#121620] border border-[#232A3B] rounded-2xl overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#232A3B] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: accent.soft }}
                >
                  <BellRing className="w-4 h-4" style={{ color: accent.text }} />
                </span>
                <h2
                  id="announcements-modal-title"
                  className="font-display text-base sm:text-lg font-semibold text-white truncate"
                >
                  Avisos e Comunicados
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAnnouncementsOpen(false)}
                aria-label="Fechar avisos"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5 overflow-y-auto">
              {hasActiveAnnouncement ? (
                <div
                  className="bg-[#0B0E14] border rounded-xl p-4 sm:p-5 space-y-2"
                  style={{ borderColor: accent.border }}
                >
                  <h3 className="font-display text-base font-bold text-white">
                    {announcementTitle || 'Comunicado importante'}
                  </h3>
                  {announcementBody && (
                    <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-line">
                      {announcementBody}
                    </p>
                  )}
                </div>
              ) : (
                <div className="bg-[#0B0E14] border border-[#232A3B] rounded-xl p-5 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-200">Nenhum aviso no momento</p>
                  <p className="text-xs text-slate-400">
                    Quando o administrador publicar um comunicado no painel, ele aparecerá aqui
                    automaticamente.
                  </p>
                </div>
              )}

              {(deviceIdentity || expiresAt || branding.supportContact) && (
                <div className="bg-[#0B0E14] border border-[#232A3B] rounded-xl p-4 space-y-2.5 text-xs">
                  {expiresAt && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-400 inline-flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        Validade da licença
                      </span>
                      <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                        {formatIsoPtBr(expiresAt)}
                      </span>
                    </div>
                  )}
                  {deviceIdentity && (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-slate-400">MAC</span>
                        <span className="font-mono text-slate-200 tabular-nums">
                          {deviceIdentity.macAddress}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-slate-400">Chave</span>
                        <span
                          className="font-mono font-semibold tabular-nums"
                          style={{ color: accent.text }}
                        >
                          {deviceIdentity.deviceKey}
                        </span>
                      </div>
                    </>
                  )}
                  {branding.supportContact && (
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#232A3B]">
                      <span className="text-slate-400">Suporte</span>
                      <span className="text-slate-100 font-medium break-words text-right">
                        {branding.supportContact}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[#232A3B] flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setAnnouncementsOpen(false)}
                className="min-h-[44px] px-5 py-2 text-xs sm:text-sm font-semibold text-white rounded-lg cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                Voltar ao player
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Futuristic XMLTV EPG Guide Modal */}
      {epgGuideOpen && (
        <div
          className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-md flex items-center justify-center p-2.5 sm:p-5 pt-safe pb-safe"
          role="dialog"
          aria-modal="true"
          aria-labelledby="epg-guide-title"
        >
          <div className="w-full max-w-4xl bg-[#090D16] border border-cyan-500/25 rounded-2xl overflow-hidden max-h-[90dvh] flex flex-col shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-white/[0.08] bg-[#0B101D] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center shrink-0">
                  <CalendarClock className="w-4 h-4 text-cyan-300" />
                </span>
                <div className="min-w-0">
                  <h2
                    id="epg-guide-title"
                    className="font-display text-base sm:text-lg font-bold text-white truncate"
                  >
                    Guia de Programação (EPG)
                  </h2>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {epgLoading
                      ? 'Baixando programação XMLTV...'
                      : epgIndex
                        ? `${epgGuideEntries.length} canal(is) com grade ativa`
                        : 'Nenhuma grade XMLTV carregada'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadEpgFeed({ forceRefresh: true })}
                  disabled={epgLoading}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${epgLoading ? 'animate-spin' : ''}`} />
                  Atualizar
                </button>
                <button
                  type="button"
                  onClick={() => setEpgGuideOpen(false)}
                  aria-label="Fechar guia EPG"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-2.5 border-b border-white/[0.06] bg-[#070B13] shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={epgSearch}
                  onChange={(e) => setEpgSearch(e.target.value)}
                  placeholder="Filtrar canal no guia..."
                  className="w-full min-h-[38px] bg-[#0B101D] border border-white/[0.09] focus:border-cyan-400/50 rounded-lg pl-9 pr-3 py-1.5 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/[0.06]">
              {epgLoading && !epgIndex ? (
                <div className="p-10 text-center space-y-2.5">
                  <RefreshCw className="w-6 h-6 text-cyan-300 animate-spin mx-auto" />
                  <p className="text-sm text-slate-300">Sincronizando grade XMLTV dos canais...</p>
                </div>
              ) : epgGuideEntries.length === 0 ? (
                <div className="p-10 text-center space-y-2 max-w-md mx-auto">
                  <p className="text-sm font-semibold text-white">
                    {epgIndex
                      ? 'Nenhum canal encontrado para esta busca'
                      : 'Sem guia EPG disponível para esta lista'}
                  </p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {epgIndex
                      ? 'Tente buscar outro nome ou limpar o filtro acima.'
                      : 'O player lê automaticamente o cabeçalho url-tvg da lista M3U, xmltv.php do servidor ou o link XMLTV informado em Servidores / DNS no painel admin.'}
                  </p>
                </div>
              ) : (
                epgGuideEntries.map(({ item, epg }) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setEpgGuideOpen(false);
                      handleCardSelect(item);
                    }}
                    className="w-full text-left px-4 sm:px-5 py-3.5 hover:bg-white/[0.04] transition-colors flex flex-col sm:flex-row sm:items-center gap-3 cursor-pointer"
                  >
                    <div className="sm:w-48 shrink-0 min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{item.name}</p>
                      <p className="text-[11px] text-slate-500 truncate">{item.group}</p>
                    </div>

                    <div className="flex-1 min-w-0 space-y-1.5">
                      {epg.now ? (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-cyan-300 truncate">
                              Agora: {epg.now.title}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                              {formatEpgTime(epg.now.startMs)} – {formatEpgTime(epg.now.stopMs)}
                            </span>
                          </div>
                          <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${epg.progressPct}%`,
                                backgroundColor: accent.primary,
                              }}
                            />
                          </div>
                        </div>
                      ) : null}

                      {epg.next ? (
                        <p className="text-xs text-slate-400 truncate tabular-nums">
                          <span className="font-mono text-slate-500 mr-1.5">
                            {formatEpgTime(epg.next.startMs)}
                          </span>
                          A seguir: {epg.next.title}
                        </p>
                      ) : null}
                    </div>

                    <Play
                      className="hidden sm:block w-4 h-4 shrink-0"
                      style={{ color: accent.text }}
                    />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Detalhes / Sinopse de Filmes e Séries + Episódios */}
      {detailItem && (() => {
        const isSeriesDetail = getItemSection(detailItem) === 'series';
        const mergedLogo = detailVodInfo?.logo || detailSeriesInfo?.logo || detailItem.logo;
        const mergedBackdrop =
          detailVodInfo?.backdrop || detailSeriesInfo?.backdrop || detailItem.backdrop || mergedLogo;
        const mergedDesc =
          detailVodInfo?.description ||
          detailSeriesInfo?.description ||
          detailItem.description ||
          '';
        const mergedYear = detailVodInfo?.year || detailSeriesInfo?.year || detailItem.year;
        const mergedRating = detailVodInfo?.rating || detailSeriesInfo?.rating || detailItem.rating;
        const mergedGenre = detailVodInfo?.genre || detailSeriesInfo?.genre || detailItem.genre;
        const mergedDuration = detailVodInfo?.duration || detailItem.duration;
        const seasons = detailSeriesInfo?.seasons ?? [];
        const activeSeason = seasons[detailSeasonIdx] ?? seasons[0];
        const firstPlayableEpisode = activeSeason?.episodes?.[0];
        const isFavDetail = favoritesSet.has(detailItem.url);

        return (
          <div
            className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            onClick={() => setDetailItem(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-4xl rounded-3xl overflow-hidden bg-[#060B15] border border-sky-400/20 shadow-[0_24px_80px_rgba(0,0,0,0.85)] max-h-[92dvh] flex flex-col"
            >
              {/* Backdrop hero */}
              <div className="relative h-44 sm:h-56 w-full shrink-0 overflow-hidden bg-[#090F1D]">
                {mergedBackdrop && isValidHttpUrl(mergedBackdrop) && (
                  <img
                    src={mergedBackdrop}
                    alt={detailItem.name}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-45 blur-[2px] scale-105"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#060B15] via-[#060B15]/55 to-black/25" />
                <button
                  type="button"
                  onClick={() => setDetailItem(null)}
                  aria-label="Fechar detalhes"
                  className="absolute top-3.5 right-3.5 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-black/60 border border-white/15 text-slate-200 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="relative -mt-20 sm:-mt-24 px-5 sm:px-8 pb-6 overflow-y-auto space-y-5 flex-1">
                <div className="flex flex-col sm:flex-row gap-5">
                  <div className="w-28 sm:w-40 shrink-0 rounded-2xl overflow-hidden border border-white/15 shadow-2xl bg-[#0B1222]">
                    <MediaArtwork
                      logo={mergedLogo}
                      name={detailItem.name}
                      isPoster
                      accentSoft={accent.soft}
                      accentText={accent.text}
                      quality={detectStreamQuality(detailItem.name)}
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-3 pt-2 sm:pt-10">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-sky-300 uppercase tracking-wider">
                        {isSeriesDetail ? 'Série' : 'Filme'} · {detailItem.group}
                      </p>
                      <h2 className="font-display text-xl sm:text-3xl font-bold text-white leading-tight">
                        {detailItem.name}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-300 tabular-nums">
                      {mergedYear && <span>{mergedYear}</span>}
                      {mergedRating && <span className="text-amber-300">★ {mergedRating}</span>}
                      {mergedDuration && <span>{mergedDuration}</span>}
                      {mergedGenre && <span className="font-sans text-slate-400">{mergedGenre}</span>}
                    </div>

                    <div className="text-sm text-slate-300/95 leading-relaxed max-w-2xl">
                      {detailLoading && !mergedDesc ? (
                        <p className="text-xs text-slate-400">Buscando sinopse e detalhes...</p>
                      ) : mergedDesc ? (
                        <p>{mergedDesc}</p>
                      ) : (
                        <p className="text-xs text-slate-500">
                          Sem sinopse cadastrada para este título na lista atual.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 pt-2">
                      {(!isSeriesDetail || firstPlayableEpisode || !detailItem.seriesId) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isSeriesDetail && firstPlayableEpisode) {
                              launchPlaybackNow({
                                ...detailItem,
                                id: `${detailItem.id}_ep_${firstPlayableEpisode.id}`,
                                name: `${detailItem.name} · ${firstPlayableEpisode.title}`,
                                url: firstPlayableEpisode.url,
                                logo: firstPlayableEpisode.cover || mergedLogo,
                              });
                              return;
                            }
                            launchPlaybackNow({
                              ...detailItem,
                              logo: mergedLogo,
                            });
                          }}
                          className="min-h-[44px] inline-flex items-center gap-2 px-6 text-sm font-semibold text-white rounded-xl vp-smooth cursor-pointer"
                          style={{ backgroundColor: accent.primary }}
                        >
                          <Play className="w-4 h-4 fill-current" />
                          {isSeriesDetail && firstPlayableEpisode
                            ? `Assistir T${activeSeason.seasonNumber} E${firstPlayableEpisode.episodeNum}`
                            : 'Assistir agora'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setFavorites((prev) =>
                            prev.includes(detailItem.url)
                              ? prev.filter((x) => x !== detailItem.url)
                              : [...prev, detailItem.url],
                          )
                        }
                        className="min-h-[44px] inline-flex items-center gap-2 px-4 text-xs font-semibold text-slate-200 border border-sky-400/25 hover:border-sky-400/50 rounded-xl cursor-pointer"
                      >
                        <Heart
                          className={`w-4 h-4 ${isFavDetail ? 'fill-rose-400 text-rose-400' : ''}`}
                        />
                        {isFavDetail ? 'Favoritado' : 'Favoritar'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Season & Episode picker for Series */}
                {isSeriesDetail && seasons.length > 0 && activeSeason && (
                  <div className="pt-4 border-t border-sky-400/15 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-white">Episódios</h3>
                      <div className="flex flex-wrap gap-1.5">
                        {seasons.map((s, idx) => (
                          <button
                            key={s.seasonNumber}
                            type="button"
                            onClick={() => setDetailSeasonIdx(idx)}
                            className={`min-h-[34px] px-3 text-xs font-semibold rounded-lg border cursor-pointer ${
                              idx === detailSeasonIdx
                                ? 'bg-sky-500/25 border-sky-400/60 text-white'
                                : 'bg-[#040914] border-sky-400/15 text-slate-400 hover:text-white'
                            }`}
                          >
                            Temporada {s.seasonNumber}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[260px] overflow-y-auto pr-1">
                      {activeSeason.episodes.map((ep) => (
                        <button
                          key={ep.id}
                          type="button"
                          onClick={() =>
                            launchPlaybackNow({
                              ...detailItem,
                              id: `${detailItem.id}_ep_${ep.id}`,
                              name: `${detailItem.name} · ${ep.title}`,
                              url: ep.url,
                              logo: ep.cover || mergedLogo,
                              description: ep.description || mergedDesc,
                            })
                          }
                          className="text-left p-3 rounded-xl bg-[#040914]/90 border border-sky-400/15 hover:border-sky-400/50 transition-colors flex items-start gap-3 cursor-pointer"
                        >
                          <div className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-300 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                            {ep.episodeNum}
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-xs font-semibold text-white truncate">{ep.title}</p>
                            {ep.duration && (
                              <p className="text-[11px] font-mono text-slate-500">{ep.duration}</p>
                            )}
                            {ep.description && (
                              <p className="text-[11px] text-slate-400 line-clamp-2">
                                {ep.description}
                              </p>
                            )}
                          </div>
                          <Play className="w-3.5 h-3.5 text-sky-300 shrink-0 mt-1" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
