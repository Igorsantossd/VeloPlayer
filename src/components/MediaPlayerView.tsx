import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  Heart,
  Link2,
  Maximize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  type PlaylistItem,
  type SavedPlaylist,
  type WorkspaceBranding,
} from '../types';
import { fetchAuthorizedM3u, parseM3uText } from '../lib/m3uParser';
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
const INITIAL_VISIBLE_ITEMS = 150;

type ImportTab = 'url' | 'file' | 'manual';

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
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('Todos');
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
  const lastAutoLaunchRef = useRef<string | null>(null);
  const lastKioskLoadKeyRef = useRef<string | null>(null);
  const lastAttemptRef = useRef<{ url: string; label?: string } | null>(null);

  const primarySavedPlaylist = savedPlaylists[0];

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
      setItems(parsed);
      setSourceLabel(label || fallbackHost);
      setSelectedGroup('Todos');
      setSearch('');
      setVisibleCount(INITIAL_VISIBLE_ITEMS);
      lastAutoLaunchRef.current = null;
      // In APK kioskMode, don't auto-open ExoPlayer on channel #1 before the user taps a channel
      setSelectedId(kioskMode ? null : (parsed[0]?.id ?? null));
      setIsImportOpen(false);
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

  useEffect(() => {
    if (nativePlayerAvailable) {
      if (!activeItem) {
        lastAutoLaunchRef.current = null;
        setNativeError('');
        return;
      }
      const launchKey = `${activeItem.id}:${reloadTick}`;
      if (nativeAutoOpen && lastAutoLaunchRef.current !== launchKey) {
        lastAutoLaunchRef.current = launchKey;
        void openInNativePlayer(activeItem);
      }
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
              'Falha de rede ou bloqueio CORS ao abrir este m3u8. Confirme se o servidor está online e permite reprodução externa.',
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

  const groups = useMemo(() => {
    const unique = new Set<string>();
    items.forEach((item) => unique.add(item.group || 'Geral'));
    const list = Array.from(unique).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return ['Todos', ...(favorites.length > 0 ? ['Favoritos'] : []), ...list];
  }, [items, favorites.length]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedGroup === 'Favoritos' && !favorites.includes(item.url)) return false;
      if (
        selectedGroup !== 'Todos' &&
        selectedGroup !== 'Favoritos' &&
        (item.group || 'Geral') !== selectedGroup
      ) {
        return false;
      }
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || (item.group || '').toLowerCase().includes(q);
    });
  }, [items, search, selectedGroup, favorites]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_ITEMS);
  }, [search, selectedGroup]);

  const displayedItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  );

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
      setItems(parsed);
      setSourceLabel(file.name);
      setSelectedGroup('Todos');
      setSelectedId(parsed[0].id);
      setIsImportOpen(false);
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
    const newItem: PlaylistItem = {
      id: `manual_${Date.now().toString(36)}`,
      name,
      url,
      group: manualGroup.trim() || 'Manual',
    };
    setItems((prev) => [newItem, ...prev]);
    setSelectedId(newItem.id);
    if (!sourceLabel) setSourceLabel('Entradas manuais');
    setManualName('');
    setManualUrl('');
    setIsImportOpen(false);
  };

  const canShowBackdropImg = Boolean(
    branding.backdropUrl && isValidHttpUrl(branding.backdropUrl) && !backdropFailed,
  );

  return (
    <div className={kioskMode ? 'space-y-3' : 'space-y-6'}>
      {!kioskMode && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <BrandLogo
                logoUrl={branding.logoUrl}
                appName={branding.appName}
                accentPrimary={accent.primary}
                size="md"
              />
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                {branding.appName}
              </h1>
            </div>
            <p className="text-sm text-slate-400 mt-2 max-w-2xl">
              {branding.tagline ||
                'Reprodutor de mídia vazio. Importe sua lista M3U/HLS própria ou autorizada para começar.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setItems([]);
                  setSelectedId(null);
                  setSourceLabel('');
                  setSelectedGroup('Todos');
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-300 border border-[#232A3B] hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <Plus className="w-4 h-4" />
              Carregar lista M3U
            </button>
          </div>
        </div>
      )}

      <div
        className={`grid grid-cols-1 gap-3 sm:gap-4 items-start ${
          kioskMode ? 'sm:grid-cols-12' : 'xl:grid-cols-12 xl:gap-6'
        }`}
      >
        <div
          className={
            kioskMode ? 'sm:col-span-7 lg:col-span-8 space-y-2 min-w-0' : 'xl:col-span-8 space-y-3 min-w-0'
          }
        >
          <div
            ref={playerShellRef}
            className={`relative aspect-video w-full rounded-xl overflow-hidden bg-[#07090D] border border-[#232A3B] ${
              kioskMode ? 'min-h-[190px] max-h-[50dvh] sm:max-h-[calc(100dvh-116px)]' : ''
            }`}
          >
            {activeItem ? (
              nativePlayerAvailable ? (
                <div
                  className="relative w-full h-full flex flex-col items-center justify-center p-4 sm:p-6 text-center overflow-y-auto"
                  style={{
                    background: `radial-gradient(circle at 25% 25%, ${accent.soft}, transparent 55%), radial-gradient(circle at 80% 80%, rgba(30,41,59,0.5), transparent 55%), #07090D`,
                  }}
                >
                  <div className="max-w-md w-full space-y-2.5 sm:space-y-4">
                    <p className="text-[11px] sm:text-xs font-medium text-emerald-400">
                      Reprodutor nativo Android · ExoPlayer (Media3)
                    </p>
                    <div>
                      <h2 className="font-display text-xl font-semibold text-white truncate">
                        {activeItem.name}
                      </h2>
                      <p className="text-sm text-slate-400 mt-1">{activeItem.group}</p>
                    </div>

                    {nativeError && (
                      <p className="text-xs text-rose-400 leading-relaxed" role="alert">
                        {nativeError}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      <button
                        type="button"
                        disabled={nativeLaunching}
                        onClick={() => void openInNativePlayer(activeItem)}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                        style={{ backgroundColor: accent.primary }}
                      >
                        <Play className="w-4 h-4" />
                        {nativeLaunching ? 'Abrindo...' : 'Abrir no Player Nativo'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCoverFit((v) => !v)}
                        className="px-4 py-2.5 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/20 rounded-lg cursor-pointer"
                      >
                        Tela: {coverFit ? 'Preencher' : 'Ajustar'}
                      </button>
                    </div>

                    <label className="inline-flex items-center justify-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={nativeAutoOpen}
                        onChange={(e) => setNativeAutoOpen(e.target.checked)}
                        className="rounded border-slate-600 bg-[#0B0E14]"
                      />
                      Abrir automaticamente ao tocar em um item
                    </label>
                  </div>
                </div>
              ) : (
              <>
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
                      setPlaybackError('Não foi possível carregar este fluxo diretamente no navegador.');
                    }
                  }}
                  className={`w-full h-full bg-black ${coverFit ? 'object-cover' : 'object-contain'}`}
                />

                {buffering && !playbackError && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/45 pointer-events-none">
                    <div className="flex items-center gap-2.5 text-sm text-white">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Carregando transmissão...
                    </div>
                  </div>
                )}

                {playbackError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 p-6 text-center">
                    <AlertCircle className="w-8 h-8 text-rose-400 mb-3" />
                    <p className="text-sm font-medium text-white max-w-md">{playbackError}</p>
                    <button
                      type="button"
                      onClick={() => setReloadTick((n) => n + 1)}
                      className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                      style={{ backgroundColor: accent.primary }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Tentar novamente
                    </button>
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 py-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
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
                      <p className="text-sm font-medium text-white truncate">{activeItem.name}</p>
                      <p className="text-xs text-slate-300 truncate">{activeItem.group}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCoverFit((v) => !v)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/20 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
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
              </>
              )
            ) : (
              <div
                className="relative w-full h-full flex items-center justify-center p-4 sm:p-6 text-center overflow-y-auto"
                style={{
                  background: `radial-gradient(circle at 25% 25%, ${accent.soft}, transparent 55%), radial-gradient(circle at 80% 80%, rgba(30,41,59,0.5), transparent 55%), #07090D`,
                }}
              >
                {canShowBackdropImg && (
                  <img
                    src={branding.backdropUrl}
                    alt="Fundo personalizável do reprodutor"
                    referrerPolicy="no-referrer"
                    onError={() => setBackdropFailed(true)}
                    className="absolute inset-0 w-full h-full object-cover opacity-45"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#07090D]/90 via-[#07090D]/55 to-[#07090D]/45" />
                <div className="relative z-10 max-w-md w-full space-y-2.5 sm:space-y-4">
                  <div className="flex justify-center">
                    <BrandLogo
                      logoUrl={branding.logoUrl}
                      appName={branding.appName}
                      accentPrimary={accent.primary}
                      size="md"
                    />
                  </div>
                  {importLoading ? (
                    <div className="space-y-2">
                      <div className="inline-flex items-center gap-2 text-sm font-semibold text-white">
                        <RefreshCw className="w-4 h-4 animate-spin" style={{ color: accent.text }} />
                        Baixando lista do servidor...
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        Aguarde enquanto os canais da sua lista são carregados.
                      </p>
                    </div>
                  ) : kioskMode && importError ? (
                    <div className="space-y-3">
                      <div className="flex justify-center">
                        <AlertCircle className="w-8 h-8 text-rose-400" />
                      </div>
                      <div>
                        <h2 className="font-display text-lg font-semibold text-white">
                          Não foi possível carregar a lista
                        </h2>
                        <p className="text-xs text-rose-300 mt-1.5 leading-relaxed" role="alert">
                          {importError}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleRetryLoad}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                          style={{ backgroundColor: accent.primary }}
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Tentar novamente
                        </button>
                      </div>
                    </div>
                  ) : kioskMode && items.length > 0 ? (
                    <div>
                      <h2 className="font-display text-xl font-semibold text-white tabular-nums">
                        {items.length} {items.length === 1 ? 'item carregado' : 'itens carregados'}
                      </h2>
                      <p className="text-sm text-slate-300 mt-1.5 leading-relaxed">
                        Toque em um canal na lista ao lado para abrir no{' '}
                        {nativePlayerAvailable ? 'player nativo' : 'reprodutor'}.
                      </p>
                    </div>
                  ) : kioskMode ? (
                    <div className="space-y-3">
                      <div>
                        <h2 className="font-display text-xl font-semibold text-white">
                          Lista pronta para carregar
                        </h2>
                        <p className="text-sm text-slate-300 mt-1.5 leading-relaxed">
                          Toque abaixo para baixar os canais liberados pelo painel.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRetryLoad}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg cursor-pointer"
                        style={{ backgroundColor: accent.primary }}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Carregar lista
                      </button>
                    </div>
                  ) : (
                    <>
                      <div>
                        <h2 className="font-display text-xl font-semibold text-white">
                          Nenhuma lista carregada
                        </h2>
                        <p className="text-sm text-slate-300 mt-1.5 leading-relaxed">
                          Importe um arquivo .m3u local, informe a URL de uma playlist autorizada ou
                          adicione um stream direto.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setImportTab('file');
                            setImportError('');
                            setIsImportOpen(true);
                          }}
                          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg cursor-pointer"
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
                          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/20 rounded-lg cursor-pointer"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          Informar URL
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[11px] sm:text-xs text-slate-400 px-1">
            <p className="max-w-2xl">
              {branding.disclaimerText ||
                'Este reprodutor não fornece conteúdo pré-instalado. Use apenas listas próprias ou autorizadas.'}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs">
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
        </div>

        <div
          className={`${
            kioskMode
              ? 'sm:col-span-5 lg:col-span-4 max-h-[55dvh] sm:max-h-[calc(100dvh-76px)]'
              : 'xl:col-span-4 max-h-[60dvh] xl:max-h-[580px]'
          } min-w-0 bg-[#121620] border border-[#232A3B] rounded-xl flex flex-col`}
        >
          <div className="p-3 sm:p-4 border-b border-[#232A3B] space-y-2.5 sm:space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-white">
                  Playlist em reprodução
                </h2>
                <p className="text-xs text-slate-400 truncate mt-0.5 tabular-nums">
                  {importLoading
                    ? 'Baixando canais...'
                    : items.length > 0
                      ? `${items.length} ${items.length === 1 ? 'fluxo' : 'fluxos'} · ${sourceLabel}`
                      : kioskMode && importError
                        ? 'Falha ao carregar lista'
                        : 'Player vazio'}
                </p>
              </div>
              {kioskMode && primarySavedPlaylist?.url ? (
                <button
                  type="button"
                  onClick={handleRetryLoad}
                  disabled={importLoading}
                  title="Recarregar lista"
                  aria-label="Recarregar lista"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg disabled:opacity-60 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${importLoading ? 'animate-spin' : ''}`} />
                  Recarregar
                </button>
              ) : guestMode ? (
                <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">Modo local</span>
              ) : null}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar na lista carregada..."
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
            </div>

            {groups.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {groups.map((group) => {
                  const active = selectedGroup === group;
                  return (
                    <button
                      key={group}
                      type="button"
                      onClick={() => setSelectedGroup(group)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'text-white'
                          : 'text-slate-400 bg-[#0B0E14] hover:text-slate-200 border border-[#232A3B]'
                      }`}
                      style={active ? { backgroundColor: accent.primary } : undefined}
                    >
                      {group}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#232A3B]/70">
            {displayedItems.length > 0 ? (
              <>
                {displayedItems.map((item) => {
                  const isSelected = item.id === selectedId;
                  const isFav = favorites.includes(item.url);
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center gap-2 px-3 sm:px-4 py-2 ${
                        isSelected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (nativePlayerAvailable && isSelected && nativeAutoOpen) {
                            void openInNativePlayer(item);
                            return;
                          }
                          setSelectedId(item.id);
                        }}
                        className="flex-1 min-w-0 min-h-[44px] text-left flex items-center gap-2.5 sm:gap-3 cursor-pointer"
                      >
                        <div
                          className="w-8 h-8 rounded-md bg-[#0B0E14] border border-[#232A3B] flex items-center justify-center shrink-0 text-xs font-semibold"
                          style={isSelected ? { borderColor: accent.primary, color: accent.text } : undefined}
                        >
                          {item.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-100 truncate">{item.name}</p>
                          <p className="text-xs text-slate-400 truncate">{item.group}</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFavorites((prev) =>
                            prev.includes(item.url)
                              ? prev.filter((x) => x !== item.url)
                              : [...prev, item.url],
                          )
                        }
                        aria-label={isFav ? 'Remover dos favoritos' : 'Favoritar'}
                        className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md shrink-0 cursor-pointer ${
                          isFav ? 'text-rose-400' : 'text-slate-500 hover:text-slate-200'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
                {filteredItems.length > displayedItems.length && (
                  <div className="p-3">
                    <button
                      type="button"
                      onClick={() => setVisibleCount((prev) => prev + INITIAL_VISIBLE_ITEMS)}
                      className="w-full py-2.5 text-xs font-medium text-slate-200 bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 rounded-lg cursor-pointer tabular-nums"
                    >
                      Mostrar mais ({filteredItems.length - displayedItems.length} restantes)
                    </button>
                  </div>
                )}
              </>
            ) : importLoading ? (
              <div className="p-6 text-center space-y-2">
                <RefreshCw className="w-5 h-5 animate-spin text-slate-400 mx-auto" />
                <p className="text-sm text-slate-300">Carregando canais da lista...</p>
              </div>
            ) : items.length === 0 && kioskMode && importError ? (
              <div className="p-6 text-center space-y-3">
                <p className="text-xs text-rose-300 leading-relaxed">{importError}</p>
                <button
                  type="button"
                  onClick={handleRetryLoad}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer"
                  style={{ backgroundColor: accent.primary }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tentar novamente
                </button>
              </div>
            ) : (
              <div className="p-6 text-center space-y-4">
                <p className="text-sm text-slate-400">
                  {items.length === 0
                    ? 'Carregue uma lista própria ou selecione uma playlist salva.'
                    : 'Nenhum item corresponde ao filtro atual.'}
                </p>

                {items.length === 0 && savedPlaylists.length > 0 && (
                  <div className="text-left space-y-2 pt-2 border-t border-[#232A3B]">
                    <p className="text-xs font-medium text-slate-300">Playlists disponíveis</p>
                    {savedPlaylists.map((playlist) => (
                      <button
                        key={playlist.id}
                        type="button"
                        onClick={() => void loadFromUrl(playlist.url, playlist.name)}
                        className="w-full text-left px-3 py-2.5 rounded-lg bg-[#0B0E14] border border-[#232A3B] hover:border-slate-500 cursor-pointer"
                      >
                        <p className="text-sm font-medium text-slate-100 truncate">{playlist.name}</p>
                        <p className="text-xs text-slate-500 font-mono truncate mt-0.5">
                          {playlist.url}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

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
                    <p className="text-sm font-medium text-slate-200">Selecionar arquivo .m3u ou .m3u8</p>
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
