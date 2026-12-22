import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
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
  type MediaSection,
  type PlaylistItem,
  type SavedPlaylist,
  type WorkspaceBranding,
} from '../types';
import { classifyPlaylistItem, fetchAuthorizedM3u, parseM3uText } from '../lib/m3uParser';
import { isNativeExoPlayerAvailable, playWithNativeExoPlayer } from '../lib/nativePlayer';
import { isValidHttpUrl } from '../lib/validators';
import type { DeviceIdentity } from '../lib/deviceIdentity';
import { BrandLogo } from './BrandLogo';

interface MediaPlayerViewProps {
  branding: WorkspaceBranding;
  savedPlaylists: SavedPlaylist[];
  deviceIdentity?: DeviceIdentity;
  initialPlaylistUrl?: string | null;
  onConsumeInitialUrl?: () => void;
  reloadTrigger?: number;
  guestMode?: boolean;
  kioskMode?: boolean;
}

const FAVORITES_STORAGE_KEY = 'veloplayer_fav_urls_v1';
const INITIAL_VISIBLE_ITEMS = 120;

type ImportTab = 'url' | 'file' | 'manual';
type CatalogTab = MediaSection | 'favorites';

function getItemSection(item: PlaylistItem): MediaSection {
  return item.section ?? classifyPlaylistItem(item);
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
}: {
  logo?: string;
  name: string;
  isPoster: boolean;
  accentSoft: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logo]);

  const showImg = Boolean(logo && isValidHttpUrl(logo) && !failed);

  return (
    <div
      className={`relative w-full overflow-hidden bg-[#07090D] flex items-center justify-center ${
        isPoster ? 'aspect-[2/3]' : 'aspect-[16/10]'
      }`}
      style={{
        background: `radial-gradient(circle at 30% 25%, ${accentSoft}, transparent 68%), #07090D`,
      }}
    >
      {showImg ? (
        <img
          src={logo}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`w-full h-full ${
            isPoster ? 'object-cover' : 'object-contain p-2.5 sm:p-3'
          }`}
        />
      ) : (
        <span className="font-display text-lg sm:text-xl font-bold text-slate-400 tracking-wide select-none">
          {getInitials(name)}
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
}: MediaPlayerViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerShellRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [items, setItems] = useState<PlaylistItem[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CatalogTab>('live');
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('Todas');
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
  const [buffering, setBuffering] = useState(false);
  const [playbackError, setPlaybackError] = useState('');
  const [coverFit, setCoverFit] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const nativePlayerAvailable = useMemo(() => isNativeExoPlayerAvailable(), []);
  const [nativeAutoOpen, setNativeAutoOpen] = useState(true);
  const [nativeLaunching, setNativeLaunching] = useState(false);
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

  const openInNativePlayer = async (item: PlaylistItem) => {
    setNativeError('');
    setNativeLaunching(true);
    try {
      await playWithNativeExoPlayer({
        url: item.url,
        title: item.name,
        group: item.group,
        coverFit,
      });
    } catch (err) {
      setNativeError(
        err instanceof Error ? err.message : 'Não foi possível abrir o player nativo.',
      );
    } finally {
      setNativeLaunching(false);
    }
  };

  useEffect(() => {
    setBackdropFailed(false);
  }, [branding.backdropUrl]);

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

  const applyLoadedItems = (parsed: PlaylistItem[], label: string) => {
    setItems(parsed);
    setSourceLabel(label);
    setActiveTab(pickBestInitialTab(parsed));
    setSelectedGroup('Todas');
    setSearch('');
    setVisibleCount(INITIAL_VISIBLE_ITEMS);
    setSelectedId(null);
    setNativeError('');
    setIsImportOpen(false);
  };

  const loadFromUrl = async (targetUrl: string, label?: string) => {
    lastAttemptRef.current = { url: targetUrl, label };
    setImportError('');
    setImportLoading(true);
    try {
      const parsed = await fetchAuthorizedM3u(targetUrl);
      if (parsed.length === 0) {
        throw new Error('O servidor respondeu, mas nenhum canal válido foi encontrado.');
      }
      let fallbackHost = '';
      try {
        fallbackHost = new URL(targetUrl).hostname;
      } catch {
        fallbackHost = 'Lista';
      }
      applyLoadedItems(parsed, label || fallbackHost);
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
    void loadFromUrl(target.url, target.label);
  };

  useEffect(() => {
    if (!kioskMode) return;
    const targetUrl = primarySavedPlaylist?.url?.trim();
    if (!targetUrl) return;
    const loadKey = `${targetUrl}|${reloadTrigger}`;
    if (lastKioskLoadKeyRef.current === loadKey) return;
    lastKioskLoadKeyRef.current = loadKey;
    void loadFromUrl(targetUrl, primarySavedPlaylist?.name || 'Lista liberada');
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
        enableWorker: false,
        lowLatencyMode: false,
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 4,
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

  // Final filtered list
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tabItems.filter((item) => {
      if (selectedGroup !== 'Todas' && (item.group || 'Geral') !== selectedGroup) {
        return false;
      }
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || (item.group || '').toLowerCase().includes(q);
    });
  }, [tabItems, selectedGroup, search]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_ITEMS);
  }, [activeTab, selectedGroup, search]);

  const displayedItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );

  const handleSelectTab = (tab: CatalogTab) => {
    setActiveTab(tab);
    setSelectedGroup('Todas');
    setSearch('');
  };

  const handleCardSelect = (item: PlaylistItem) => {
    setSelectedId(item.id);
    if (nativePlayerAvailable && nativeAutoOpen) {
      void openInNativePlayer(item);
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
      const parsed = parseM3uText(content);
      if (parsed.length === 0) {
        setImportError('Nenhum link http/https válido foi encontrado neste arquivo.');
        return;
      }
      applyLoadedItems(parsed, file.name);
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

  return (
    <div className={kioskMode ? 'flex-1 flex flex-col gap-3 min-h-0' : 'space-y-4 sm:space-y-5'}>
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
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setItems([]);
                  setSelectedId(null);
                  setSourceLabel('');
                  setSelectedGroup('Todas');
                }}
                className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-300 border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Plus className="w-4 h-4" />
              Carregar lista M3U
            </button>
          </div>
        </div>
      )}

      {/* Top catalog bar: Ao vivo | Filmes | Séries | Favoritos + Search + Reload */}
      <div className="bg-[#121620] border border-[#232A3B] rounded-xl p-2 sm:p-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div
          className="flex items-center gap-1 overflow-x-auto pb-0.5 md:pb-0"
          role="tablist"
          aria-label="Seções de mídia"
        >
          {tabMeta.map(({ key, label, count, icon: Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectTab(key)}
                className={`min-h-[40px] inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active ? 'text-white' : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                }`}
                style={active ? { backgroundColor: accent.primary } : undefined}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
                {items.length > 0 && (
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      active ? 'text-white/85' : 'text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto md:min-w-[260px] lg:min-w-[320px]">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Buscar em ${
                activeTab === 'live'
                  ? 'Ao vivo'
                  : activeTab === 'movies'
                    ? 'Filmes'
                    : activeTab === 'series'
                      ? 'Séries'
                      : 'Favoritos'
              }...`}
              className="w-full min-h-[40px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg pl-9 pr-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
          </div>

          {kioskMode && primarySavedPlaylist?.url && (
            <button
              type="button"
              onClick={handleRetryLoad}
              disabled={importLoading}
              title="Recarregar lista"
              aria-label="Recarregar lista"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${importLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Recarregar</span>
            </button>
          )}
        </div>
      </div>

      {/* Main split view: Left Categories + Right Grid (and inline Player when active) */}
      <div
        className={`flex flex-col sm:flex-row gap-3 sm:gap-4 items-stretch ${
          kioskMode ? 'flex-1 min-h-0' : ''
        }`}
      >
        {/* LEFT SIDE: Categories sidebar */}
        <aside
          className={`bg-[#121620] border border-[#232A3B] rounded-xl flex flex-col shrink-0 sm:w-44 md:w-52 lg:w-60 ${
            kioskMode ? 'sm:max-h-[calc(100dvh-165px)]' : 'sm:max-h-[680px]'
          }`}
          aria-label="Categorias"
        >
          <div className="hidden sm:flex items-center justify-between px-3.5 py-2.5 border-b border-[#232A3B] shrink-0">
            <h2 className="font-display text-xs font-semibold text-slate-200 tracking-wide">
              Categorias
            </h2>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {Math.max(0, categories.length - 1)}
            </span>
          </div>

          <div className="flex sm:flex-col overflow-x-auto sm:overflow-x-hidden sm:overflow-y-auto p-1.5 sm:p-2 gap-1">
            {categories.map((cat) => {
              const active = selectedGroup === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedGroup(cat.name)}
                  className={`min-h-[40px] sm:w-full flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-lg whitespace-nowrap sm:whitespace-normal text-left shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1D2433] text-white font-semibold border border-[#364159]'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.03] border border-transparent'
                  }`}
                  style={
                    active
                      ? { borderColor: accent.border, color: '#FFFFFF' }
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

        {/* RIGHT SIDE: Optional active player panel + Channel / Movie / Series Grid */}
        <section
          className={`flex-1 min-w-0 flex flex-col gap-3 ${
            kioskMode ? 'sm:max-h-[calc(100dvh-165px)]' : ''
          }`}
        >
          {/* Active item bar (Native APK) OR inline video player (Browser preview) */}
          {activeItem && nativePlayerAvailable && (
            <div className="bg-[#121620] border border-[#232A3B] rounded-xl p-3 sm:px-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-emerald-400 font-medium">
                  Reprodutor nativo Android · ExoPlayer
                </p>
                <p className="text-sm font-semibold text-white truncate">{activeItem.name}</p>
                <p className="text-xs text-slate-400 truncate">{activeItem.group}</p>
                {nativeError && (
                  <p className="text-xs text-rose-400 mt-1 leading-relaxed" role="alert">
                    {nativeError}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={nativeLaunching}
                  onClick={() => void openInNativePlayer(activeItem)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  style={{ backgroundColor: accent.primary }}
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {nativeLaunching ? 'Abrindo...' : 'Reproduzir'}
                </button>
                <button
                  type="button"
                  onClick={() => setCoverFit((v) => !v)}
                  className="min-h-[40px] px-3 py-2 text-xs font-medium text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Tela: {coverFit ? 'Preencher' : 'Ajustar'}
                </button>
                <label className="hidden lg:inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={nativeAutoOpen}
                    onChange={(e) => setNativeAutoOpen(e.target.checked)}
                    className="rounded border-slate-600 bg-[#0B0E14]"
                  />
                  Abrir ao tocar
                </label>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  aria-label="Fechar barra de reprodução"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {activeItem && !nativePlayerAvailable && (
            <div className="shrink-0 space-y-2">
              <div
                ref={playerShellRef}
                className="relative aspect-video w-full max-h-[50dvh] rounded-xl overflow-hidden bg-black border border-[#232A3B]"
              >
                <video
                  ref={videoRef}
                  playsInline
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

                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  aria-label="Fechar player"
                  className="absolute top-3 right-3 z-20 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-black/65 hover:bg-black/85 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>

                {buffering && !playbackError && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/45 pointer-events-none">
                    <div className="flex items-center gap-2.5 text-sm text-white">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Carregando transmissão...
                    </div>
                  </div>
                )}

                {playbackError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-5 text-center">
                    <AlertCircle className="w-7 h-7 text-rose-400 mb-2.5" />
                    <p className="text-xs sm:text-sm font-medium text-white max-w-md">
                      {playbackError}
                    </p>
                    <button
                      type="button"
                      onClick={() => setReloadTick((n) => n + 1)}
                      className="mt-3.5 min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                      style={{ backgroundColor: accent.primary }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Tentar novamente
                    </button>
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-3 sm:px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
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
                      }}
                      aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                      className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const v = videoRef.current;
                        if (!v) return;
                        v.muted = !v.muted;
                        setIsMuted(v.muted);
                      }}
                      aria-label={isMuted ? 'Ativar áudio' : 'Silenciar'}
                      className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-medium text-white truncate">
                        {activeItem.name}
                      </p>
                      <p className="text-[11px] text-slate-300 truncate">{activeItem.group}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCoverFit((v) => !v)}
                      className="hidden sm:inline-flex px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/20 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {coverFit ? 'Ajustar' : 'Preencher'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReloadTick((n) => n + 1)}
                      aria-label="Recarregar transmissão"
                      className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const el = playerShellRef.current;
                        if (!el) return;
                        if (document.fullscreenElement) void document.exitFullscreen();
                        else if (el.requestFullscreen) void el.requestFullscreen();
                      }}
                      aria-label="Tela cheia"
                      className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Grid container */}
          <div className="flex-1 min-h-[260px] bg-[#121620] border border-[#232A3B] rounded-xl flex flex-col overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-[#232A3B] flex items-center justify-between gap-2 shrink-0">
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
                {sourceLabel && (
                  <>
                    <span aria-hidden="true" className="hidden md:inline text-slate-600">
                      ·
                    </span>
                    <span className="hidden md:inline truncate">{sourceLabel}</span>
                  </>
                )}
              </div>
              {guestMode && (
                <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                  Modo local
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4">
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
                  <div
                    className={`grid gap-2.5 sm:gap-3 ${
                      isPosterTab
                        ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6'
                        : 'grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
                    }`}
                  >
                    {displayedItems.map((item) => {
                      const isSelected = item.id === selectedId;
                      const isFav = favoritesSet.has(item.url);
                      const cardIsPoster =
                        isPosterTab ||
                        (activeTab === 'favorites' && getItemSection(item) !== 'live');
                      return (
                        <div
                          key={item.id}
                          className={`group relative rounded-xl bg-[#0B0E14] border overflow-hidden transition-colors flex flex-col ${
                            isSelected ? 'bg-[#171E2E]' : 'border-[#232A3B] hover:border-slate-500'
                          }`}
                          style={isSelected ? { borderColor: accent.primary } : undefined}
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
                            />
                            <div className="p-2.5 sm:p-3 flex-1 flex flex-col justify-between gap-1 min-w-0">
                              <p className="text-xs sm:text-sm font-medium text-slate-100 line-clamp-2 leading-snug">
                                {item.name}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">{item.group}</p>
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
                            className={`absolute top-1.5 right-1.5 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-[#07090D]/75 hover:bg-[#07090D]/95 cursor-pointer ${
                              isFav ? 'text-rose-400' : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {filteredItems.length > displayedItems.length && (
                    <div className="pt-4">
                      <button
                        type="button"
                        onClick={() => setVisibleCount((prev) => prev + INITIAL_VISIBLE_ITEMS)}
                        className="w-full min-h-[44px] py-2.5 text-xs font-medium text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer tabular-nums"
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

      {/* Footer metadata */}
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
    </div>
  );
}
