import type { MediaSection, PlaylistItem } from '../types';
import { fetchTextWithNativeAndroid } from './nativePlayer';
import { isValidHttpUrl } from './validators';

interface CapacitorHttpBridge {
  get(options: { url: string }): Promise<{ status: number; data: unknown }>;
}

interface CapacitorHttpWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      CapacitorHttp?: CapacitorHttpBridge;
    };
  };
}

function normalizeArtworkUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim().replace(/^['"]|['"]$/g, '');
  if (!cleaned) return undefined;
  if (cleaned.startsWith('//')) {
    cleaned = `https:${cleaned}`;
  }
  return isValidHttpUrl(cleaned) ? cleaned : undefined;
}

function extractM3uAttr(header: string, attrNames: string[]): string | undefined {
  for (const name of attrNames) {
    // Matches key="value", key='value', or key=unquoted_value
    const escaped = name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
    const regex = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s,>]+))`, 'i');
    const match = header.match(regex);
    const val = (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
    if (val) return val;
  }
  return undefined;
}

function extractYearFromTitle(title: string): string | undefined {
  const match = title.match(/\(((?:19|20)\d{2})\)/);
  return match?.[1];
}

function hasEpisodeMarker(nameLower: string): boolean {
  return (
    /\bs\d{1,2}\s*e\d{1,3}\b/i.test(nameLower) ||
    /\bt\d{1,2}\s*e\d{1,3}\b/i.test(nameLower) ||
    /\b\d{1,2}x\d{2}\b/i.test(nameLower) ||
    /\bep\.?\s*\d{1,3}\b/i.test(nameLower) ||
    /\bepis[oó]dio\s*\d{1,3}\b/i.test(nameLower) ||
    /\btemporada\s*\d{1,2}\b/i.test(nameLower) ||
    /\bseason\s*\d{1,2}\b/i.test(nameLower)
  );
}

/**
 * Classificação estrita de categorias para impedir mistura entre Ao Vivo, Filmes e Séries.
 * Precedência: URL Xtream -> Marcador de episódio -> Prefixo explícito -> Séries -> Ao Vivo -> Filmes -> Extensão VOD -> Gênero -> Ao Vivo.
 */
export function classifyPlaylistItem(item: Pick<PlaylistItem, 'name' | 'url' | 'group' | 'xtreamType'>): MediaSection {
  if (item.xtreamType === 'series') return 'series';
  if (item.xtreamType === 'vod') return 'movies';
  if (item.xtreamType === 'live') return 'live';

  const urlLower = (item.url || '').toLowerCase();
  const groupLower = (item.group || '').toLowerCase().trim();
  const nameLower = (item.name || '').toLowerCase().trim();

  // 1. Standard Xtream Codes URL path prefixes (highest accuracy)
  if (urlLower.includes('/series/')) return 'series';
  if (urlLower.includes('/movie/') || urlLower.includes('/movies/') || urlLower.includes('/vod/')) {
    return 'movies';
  }
  if (urlLower.includes('/live/')) return 'live';

  // 2. Strong episode markers in title (e.g., S01E01, T01E02, 1x03, Ep. 05, Temporada 1)
  if (hasEpisodeMarker(nameLower)) {
    return 'series';
  }

  // 3. Explicit group prefixes (e.g., "SÉRIES | Netflix", "FILMES - Ação", "CANAIS | Esportes")
  if (/^\s*(s[eé]ries?|novelas?|doramas?|animes?|seriados?|miniss[eé]ries?)\s*[|\-:•]/i.test(groupLower)) {
    return 'series';
  }
  if (/^\s*(filmes?|movies?|vod|cinema)\s*[|\-:•]/i.test(groupLower)) {
    return 'movies';
  }
  if (/^\s*(canais|canal|ao\s*vivo|live|tv)\s*[|\-:•]/i.test(groupLower)) {
    return 'live';
  }

  const isExplicitLiveGroup =
    /\b(canais|canal|ao\s*vivo|live|abertos?|fechados?|esportes?|futebol|espn|premiere|sportv|combate|dazn|not[ií]cias|jornais?|ppv|pay\s*per\s*view|r[aá]dios?|regionais|globo\b|sbt\b|record\b|band\b)\b/i.test(
      groupLower,
    );

  // 4. Explicit series group keywords (NEVER blocked by "infantil", "variedades", "24h"!)
  if (
    /\b(s[eé]ries?|novelas?|doramas?|k-?dramas?|miniss[eé]ries?|seriados?|animes?|temporadas?|netflix|prime\s*video|disney\+?|apple\s*tv|hbo\s*max|max\s*s[eé]ries|globoplay|paramount\+?|star\+)\b/i.test(
      groupLower,
    ) &&
    !isExplicitLiveGroup
  ) {
    return 'series';
  }

  // 5. Explicit live TV group keywords
  if (isExplicitLiveGroup || /\b(24h|24\s*horas)\b/i.test(groupLower)) {
    return 'live';
  }

  // 6. Explicit movie group keywords
  if (
    /\b(filmes?|movies?|vod|cinema|lan[cç]amentos?|colet[aâ]neas?|filmes?\s*4k|filmes?\s*dublados?|filmes?\s*legendados?|ultra\s*hd)\b/i.test(
      groupLower,
    )
  ) {
    return 'movies';
  }

  // 7. Direct VOD file extensions (.mp4, .mkv, .avi, etc.)
  if (/\.(mp4|mkv|avi|mov|wmv|flv|webm)(\?|$)/i.test(urlLower)) {
    return hasEpisodeMarker(nameLower) ? 'series' : 'movies';
  }

  // 8. Genre-only groups: only classify as movie if title has a year OR URL is not live HLS/TS
  const isGenreGroup =
    /\b(a[cç][aã]o|terror|com[eé]dia|drama|suspense|fic[cç][aã]o|aventura|romance|anima[cç][aã]o|faroeste|guerra|nacionais|document[aá]rios?|legendados?|dublados?)\b/i.test(
      groupLower,
    );
  const looksLiveStream = /\.(m3u8|ts)(\?|$)/i.test(urlLower);
  if (isGenreGroup && (Boolean(extractYearFromTitle(nameLower)) || !looksLiveStream)) {
    return 'movies';
  }

  return 'live';
}

export interface ParsedM3uResult {
  items: PlaylistItem[];
  epgUrl?: string;
}

const M3U_CACHE_KEY = 'veloplayer_m3u_cache_v2';
const M3U_CACHE_TTL_MS = 15 * 60 * 1000;
const M3U_MAX_LOCAL_CACHE_CHARS = 1_400_000;
const memoryM3uCache = new Map<string, { ts: number; data: ParsedM3uResult }>();

const IDB_NAME = 'veloplayer_catalog_db';
const IDB_STORE = 'm3u_cache';

function openCatalogDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbCachedM3u(url: string): Promise<ParsedM3uResult | null> {
  const db = await openCatalogDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(url);
      req.onsuccess = () => {
        const val = req.result as { ts?: number; data?: ParsedM3uResult } | undefined;
        if (
          val &&
          typeof val.ts === 'number' &&
          Date.now() - val.ts < M3U_CACHE_TTL_MS &&
          Array.isArray(val.data?.items) &&
          val.data.items.length > 0
        ) {
          memoryM3uCache.set(url, { ts: val.ts, data: val.data });
          resolve(val.data);
          return;
        }
        resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeIdbCachedM3u(url: string, ts: number, data: ParsedM3uResult) {
  void openCatalogDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ ts, data }, url);
    } catch {
      // Ignore quota/storage errors in restricted WebViews
    }
  });
}

/**
 * Single-pass M3U parser (zero split/map/filter triple allocation)
 * Extracts ALL cover attributes (single/double/unquoted), descriptions, year, rating, and genre.
 */
export function parseM3uWithMeta(content: string): ParsedM3uResult {
  const src = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const len = src.length;
  const items: PlaylistItem[] = [];
  let epgUrl: string | undefined;

  let pendingName = '';
  let pendingGroup = 'Geral';
  let pendingLogo: string | undefined;
  let pendingBackdrop: string | undefined;
  let pendingTvgId: string | undefined;
  let pendingTvgName: string | undefined;
  let pendingDesc: string | undefined;
  let pendingYear: string | undefined;
  let pendingRating: string | undefined;
  let pendingGenre: string | undefined;
  const idStamp = Date.now().toString(36);

  let pos = 0;
  while (pos < len) {
    let nl = src.indexOf('\n', pos);
    if (nl === -1) nl = len;
    const rawLine = nl > pos && src.charCodeAt(nl - 1) === 13 ? src.slice(pos, nl - 1) : src.slice(pos, nl);
    pos = nl + 1;

    const line = rawLine.trim();
    if (!line) continue;

    if (line.charCodeAt(0) === 35 /* # */) {
      if (line.startsWith('#EXTM3U')) {
        const rawTvg = extractM3uAttr(line, ['url-tvg', 'x-tvg-url', 'tvg-url'])?.split(',')[0]?.trim();
        const normalizedTvg = normalizeArtworkUrl(rawTvg);
        if (normalizedTvg) epgUrl = normalizedTvg;
        continue;
      }

      if (line.startsWith('#EXTINF')) {
        const commaIndex = line.lastIndexOf(',');
        const header = commaIndex >= 0 ? line.slice(0, commaIndex) : line;
        pendingGroup = extractM3uAttr(header, ['group-title', 'group']) || 'Geral';
        pendingLogo = normalizeArtworkUrl(
          extractM3uAttr(header, ['tvg-logo', 'logo', 'stream_icon', 'cover', 'poster', 'tvg-logo-small', 'group-logo']),
        );
        pendingBackdrop = normalizeArtworkUrl(
          extractM3uAttr(header, ['backdrop', 'backdrop_path', 'fanart', 'tvg-backdrop']),
        );
        pendingTvgId = extractM3uAttr(header, ['tvg-id']);
        pendingTvgName = extractM3uAttr(header, ['tvg-name']);
        pendingDesc = extractM3uAttr(header, ['tvg-desc', 'plot', 'description', 'overview', 'synopsis', 'summary']);
        pendingYear = extractM3uAttr(header, ['year', 'tvg-year', 'releaseDate']);
        pendingRating = extractM3uAttr(header, ['rating', 'tvg-rating']);
        pendingGenre = extractM3uAttr(header, ['tvg-genre', 'genre']);
        pendingName = commaIndex >= 0 ? line.slice(commaIndex + 1).trim() : 'Fluxo sem nome';
        continue;
      }

      if (line.startsWith('#EXTGRP:')) {
        const grp = line.slice(8).trim();
        if (grp) pendingGroup = grp;
        continue;
      }

      continue;
    }

    if (isValidHttpUrl(line)) {
      let name = pendingName;
      if (!name) {
        try {
          name = new URL(line).pathname.split('/').filter(Boolean).pop() || 'Stream HLS';
        } catch {
          name = 'Stream HLS';
        }
      }
      const cleanName = name.slice(0, 140);
      const group = pendingGroup.slice(0, 80) || 'Geral';
      const section = classifyPlaylistItem({ name: cleanName, url: line, group });
      const year = pendingYear?.slice(0, 10) || extractYearFromTitle(cleanName);

      items.push({
        id: `item_${items.length}_${idStamp}`,
        name: cleanName,
        url: line,
        group,
        logo: pendingLogo,
        backdrop: pendingBackdrop,
        tvgId: pendingTvgId,
        tvgName: pendingTvgName,
        description: pendingDesc?.slice(0, 1200),
        year,
        rating: pendingRating?.slice(0, 12),
        genre: pendingGenre?.slice(0, 100),
        section,
      });

      pendingName = '';
      pendingGroup = 'Geral';
      pendingLogo = undefined;
      pendingBackdrop = undefined;
      pendingTvgId = undefined;
      pendingTvgName = undefined;
      pendingDesc = undefined;
      pendingYear = undefined;
      pendingRating = undefined;
      pendingGenre = undefined;
    }
  }

  return { items, epgUrl };
}

export function parseM3uText(content: string): PlaylistItem[] {
  return parseM3uWithMeta(content).items;
}

export async function fetchTextResilient(url: string): Promise<string> {
  // 1. Native Android HttpURLConnection (zero CORS, zero Mixed Content, cross-protocol redirects)
  const nativeBody = await fetchTextWithNativeAndroid(url);
  if (nativeBody !== null) {
    return nativeBody;
  }

  // 2. CapacitorHttp fallback for older APK builds
  if (typeof window !== 'undefined') {
    const cap = (window as CapacitorHttpWindow).Capacitor;
    const httpPlugin = cap?.isNativePlatform?.() ? cap.Plugins?.CapacitorHttp : undefined;
    if (httpPlugin?.get) {
      try {
        const res = await httpPlugin.get({ url });
        if (res.status >= 400) {
          throw new Error(`Servidor retornou status ${res.status}.`);
        }
        return typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Servidor retornou status')) {
          throw err;
        }
      }
    }
  }

  // 3. Browser fetch (web admin preview)
  const response = await fetch(url, { method: 'GET' });
  if (!response.ok) {
    throw new Error(`Servidor retornou status ${response.status}.`);
  }
  return response.text();
}

function readCachedM3u(url: string): ParsedM3uResult | null {
  const mem = memoryM3uCache.get(url);
  if (mem && Date.now() - mem.ts < M3U_CACHE_TTL_MS) {
    return mem.data;
  }
  try {
    const raw = localStorage.getItem(M3U_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { url?: string; ts?: number; data?: ParsedM3uResult };
    if (
      parsed.url === url &&
      typeof parsed.ts === 'number' &&
      Date.now() - parsed.ts < M3U_CACHE_TTL_MS &&
      Array.isArray(parsed.data?.items) &&
      parsed.data.items.length > 0
    ) {
      memoryM3uCache.set(url, { ts: parsed.ts, data: parsed.data });
      return parsed.data;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export async function getCachedM3uAsync(url: string): Promise<ParsedM3uResult | null> {
  if (!isValidHttpUrl(url)) return null;
  const trimmed = url.trim();
  const syncHit = readCachedM3u(trimmed);
  if (syncHit) return syncHit;
  return readIdbCachedM3u(trimmed);
}

function writeCachedM3u(url: string, data: ParsedM3uResult) {
  const ts = Date.now();
  memoryM3uCache.set(url, { ts, data });
  writeIdbCachedM3u(url, ts, data);
  try {
    const serialized = JSON.stringify({ url, ts, data });
    if (serialized.length <= M3U_MAX_LOCAL_CACHE_CHARS) {
      localStorage.setItem(M3U_CACHE_KEY, serialized);
    }
  } catch {
    // Ignore quota errors on very large playlists (IndexedDB handles them)
  }
}

export function cacheParsedM3u(url: string, data: ParsedM3uResult) {
  if (!isValidHttpUrl(url) || data.items.length === 0) return;
  writeCachedM3u(url.trim(), data);
}

export function getCachedM3uSync(url: string): ParsedM3uResult | null {
  if (!isValidHttpUrl(url)) return null;
  return readCachedM3u(url.trim());
}

function buildFallbackM3uUrls(originalUrl: string): string[] {
  const candidates = [originalUrl];
  if (/type=m3u_plus/i.test(originalUrl)) {
    const asTs = originalUrl.replace(/output=m3u8/i, 'output=ts');
    if (asTs !== originalUrl) candidates.push(asTs);
    const asBasic = originalUrl.replace(/type=m3u_plus/i, 'type=m3u').replace(/&output=[^&]+/i, '');
    if (asBasic !== originalUrl) candidates.push(asBasic);
  }
  return candidates;
}

export async function fetchAuthorizedM3uWithMeta(
  url: string,
  options?: { forceRefresh?: boolean },
): Promise<ParsedM3uResult> {
  if (!isValidHttpUrl(url)) {
    throw new Error('Informe uma URL válida começando com http:// ou https://');
  }

  const trimmed = url.trim();
  if (!options?.forceRefresh) {
    const cached = await getCachedM3uAsync(trimmed);
    if (cached) return cached;
  }

  const candidates = buildFallbackM3uUrls(trimmed);
  let lastError: Error | null = null;

  for (const candidate of candidates) {
    try {
      const text = await fetchTextResilient(candidate);
      const clean = text.trim();
      if (clean.startsWith('#EXT-X-STREAM-INF') || clean.startsWith('#EXT-X-TARGETDURATION')) {
        return {
          items: [
            {
              id: `single_${Date.now().toString(36)}`,
              name: 'Transmissão HLS direta',
              url: candidate,
              group: 'Direto',
              section: 'live',
            },
          ],
        };
      }

      const parsed = parseM3uWithMeta(text);
      if (parsed.items.length > 0) {
        writeCachedM3u(trimmed, parsed);
        return parsed;
      }

      lastError = new Error(
        'O servidor respondeu, mas nenhum canal válido foi encontrado. Confira usuário, senha e formato da lista.',
      );
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Erro ao carregar playlist.');
      if (/status (401|403)\b/i.test(lastError.message)) {
        throw lastError;
      }
    }
  }

  throw lastError ?? new Error('Nenhum fluxo válido encontrado. Verifique se o link aponta para uma lista M3U.');
}

export async function fetchAuthorizedM3u(url: string): Promise<PlaylistItem[]> {
  const result = await fetchAuthorizedM3uWithMeta(url);
  return result.items;
}

/* ==================== XTREAM CODES ENRICHMENT API ==================== */

export interface XtreamCredentials {
  baseUrl: string;
  username: string;
  password: string;
}

export interface XtreamVodInfo {
  description?: string;
  backdrop?: string;
  year?: string;
  rating?: string;
  duration?: string;
  genre?: string;
  logo?: string;
}

export interface XtreamEpisode {
  id: string;
  episodeNum: number;
  title: string;
  url: string;
  duration?: string;
  description?: string;
  cover?: string;
  containerExtension?: string;
}

export interface XtreamSeriesSeason {
  seasonNumber: number;
  episodes: XtreamEpisode[];
}

export interface XtreamSeriesInfo {
  description?: string;
  backdrop?: string;
  year?: string;
  rating?: string;
  genre?: string;
  logo?: string;
  seasons: XtreamSeriesSeason[];
}

export function extractXtreamCredentials(playlistUrl: string): XtreamCredentials | null {
  if (!isValidHttpUrl(playlistUrl)) return null;
  try {
    const parsed = new URL(playlistUrl.trim());
    const username = (parsed.searchParams.get('username') || '').trim();
    const password = (parsed.searchParams.get('password') || '').trim();
    if (!username || !password) return null;
    if (!/(get\.php|player_api\.php|xmltv\.php)/i.test(parsed.pathname)) return null;
    return {
      baseUrl: `${parsed.protocol}//${parsed.host}`,
      username,
      password,
    };
  } catch {
    return null;
  }
}

async function fetchXtreamJson<T>(creds: XtreamCredentials, action: string, extraParams?: Record<string, string>): Promise<T | null> {
  const params = new URLSearchParams({
    username: creds.username,
    password: creds.password,
    action,
    ...(extraParams ?? {}),
  });
  const url = `${creds.baseUrl}/player_api.php?${params.toString()}`;
  try {
    const text = await fetchTextResilient(url);
    const trimmed = text.trim();
    if (!trimmed || (trimmed[0] !== '[' && trimmed[0] !== '{')) return null;
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

interface XtreamCategoryRow {
  category_id?: string | number;
  category_name?: string;
}

interface XtreamLiveRow {
  stream_id?: number | string;
  name?: string;
  stream_icon?: string;
  epg_channel_id?: string;
  category_id?: string | number;
}

interface XtreamVodRow {
  stream_id?: number | string;
  name?: string;
  stream_icon?: string;
  container_extension?: string;
  category_id?: string | number;
  rating?: string | number;
  year?: string | number;
  plot?: string;
  description?: string;
  genre?: string;
  duration?: string;
  backdrop_path?: string[] | string;
}

interface XtreamSeriesRow {
  series_id?: number | string;
  name?: string;
  cover?: string;
  plot?: string;
  genre?: string;
  releaseDate?: string;
  release_date?: string;
  rating?: string | number;
  category_id?: string | number;
  backdrop_path?: string[] | string;
}

function pickBackdrop(raw: unknown): string | undefined {
  if (typeof raw === 'string') return normalizeArtworkUrl(raw);
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === 'string') {
        const normalized = normalizeArtworkUrl(entry);
        if (normalized) return normalized;
      }
    }
  }
  return undefined;
}

/**
 * Consulta a API oficial Xtream (player_api.php) para obter separação 100% real
 * entre Ao Vivo, Filmes e Séries, todas as capas, sinopses, notas e categorias oficiais.
 */
export async function fetchXtreamCatalogEnrichment(
  playlistUrl: string,
): Promise<PlaylistItem[] | null> {
  const creds = extractXtreamCredentials(playlistUrl);
  if (!creds) return null;

  const [liveCats, liveStreams, vodCats, vodStreams, seriesCats, seriesList] = await Promise.all([
    fetchXtreamJson<XtreamCategoryRow[]>(creds, 'get_live_categories'),
    fetchXtreamJson<XtreamLiveRow[]>(creds, 'get_live_streams'),
    fetchXtreamJson<XtreamCategoryRow[]>(creds, 'get_vod_categories'),
    fetchXtreamJson<XtreamVodRow[]>(creds, 'get_vod_streams'),
    fetchXtreamJson<XtreamCategoryRow[]>(creds, 'get_series_categories'),
    fetchXtreamJson<XtreamSeriesRow[]>(creds, 'get_series'),
  ]);

  const liveCatMap = new Map<string, string>();
  for (const c of Array.isArray(liveCats) ? liveCats : []) {
    if (c.category_id != null && c.category_name) {
      liveCatMap.set(String(c.category_id), String(c.category_name).trim());
    }
  }
  const vodCatMap = new Map<string, string>();
  for (const c of Array.isArray(vodCats) ? vodCats : []) {
    if (c.category_id != null && c.category_name) {
      vodCatMap.set(String(c.category_id), String(c.category_name).trim());
    }
  }
  const seriesCatMap = new Map<string, string>();
  for (const c of Array.isArray(seriesCats) ? seriesCats : []) {
    if (c.category_id != null && c.category_name) {
      seriesCatMap.set(String(c.category_id), String(c.category_name).trim());
    }
  }

  const out: PlaylistItem[] = [];
  const u = encodeURIComponent(creds.username);
  const p = encodeURIComponent(creds.password);

  if (Array.isArray(liveStreams)) {
    for (const row of liveStreams) {
      const id = row.stream_id != null ? String(row.stream_id).trim() : '';
      const name = String(row.name ?? '').trim();
      if (!id || !name) continue;
      out.push({
        id: `xt_live_${id}`,
        name: name.slice(0, 140),
        url: `${creds.baseUrl}/live/${u}/${p}/${id}.m3u8`,
        group: (liveCatMap.get(String(row.category_id ?? '')) || 'Ao Vivo').slice(0, 80),
        logo: normalizeArtworkUrl(row.stream_icon),
        tvgId: row.epg_channel_id ? String(row.epg_channel_id).trim() : undefined,
        section: 'live',
        streamId: id,
        xtreamType: 'live',
      });
    }
  }

  if (Array.isArray(vodStreams)) {
    for (const row of vodStreams) {
      const id = row.stream_id != null ? String(row.stream_id).trim() : '';
      const name = String(row.name ?? '').trim();
      if (!id || !name) continue;
      const ext = String(row.container_extension || 'mp4').replace(/[^a-zA-Z0-9]/g, '') || 'mp4';
      const desc = String(row.plot || row.description || '').trim();
      const rating = row.rating != null ? String(row.rating).trim() : '';
      const year =
        row.year != null && String(row.year).trim()
          ? String(row.year).trim().slice(0, 10)
          : extractYearFromTitle(name);
      out.push({
        id: `xt_vod_${id}`,
        name: name.slice(0, 140),
        url: `${creds.baseUrl}/movie/${u}/${p}/${id}.${ext}`,
        group: (vodCatMap.get(String(row.category_id ?? '')) || 'Filmes').slice(0, 80),
        logo: normalizeArtworkUrl(row.stream_icon),
        backdrop: pickBackdrop(row.backdrop_path),
        description: desc ? desc.slice(0, 1200) : undefined,
        year,
        rating: rating && rating !== '0' ? rating.slice(0, 12) : undefined,
        genre: row.genre ? String(row.genre).trim().slice(0, 100) : undefined,
        duration: row.duration ? String(row.duration).trim().slice(0, 32) : undefined,
        section: 'movies',
        streamId: id,
        xtreamType: 'vod',
        containerExtension: ext,
      });
    }
  }

  if (Array.isArray(seriesList)) {
    for (const row of seriesList) {
      const id = row.series_id != null ? String(row.series_id).trim() : '';
      const name = String(row.name ?? '').trim();
      if (!id || !name) continue;
      const rawDate = String(row.releaseDate || row.release_date || '').trim();
      const year = rawDate ? rawDate.slice(0, 4) : extractYearFromTitle(name);
      const rating = row.rating != null ? String(row.rating).trim() : '';
      out.push({
        id: `xt_series_${id}`,
        name: name.slice(0, 140),
        url: `${creds.baseUrl}/series/${u}/${p}/${id}.mp4`,
        group: (seriesCatMap.get(String(row.category_id ?? '')) || 'Séries').slice(0, 80),
        logo: normalizeArtworkUrl(row.cover),
        backdrop: pickBackdrop(row.backdrop_path),
        description: row.plot ? String(row.plot).trim().slice(0, 1200) : undefined,
        year: year && /^\d{4}$/.test(year) ? year : undefined,
        rating: rating && rating !== '0' ? rating.slice(0, 12) : undefined,
        genre: row.genre ? String(row.genre).trim().slice(0, 100) : undefined,
        section: 'series',
        seriesId: id,
        xtreamType: 'series',
      });
    }
  }

  return out.length > 0 ? out : null;
}

export async function fetchXtreamVodInfo(
  playlistUrl: string,
  streamId: string,
): Promise<XtreamVodInfo | null> {
  const creds = extractXtreamCredentials(playlistUrl);
  if (!creds || !streamId) return null;
  const data = await fetchXtreamJson<{
    info?: {
      plot?: string;
      description?: string;
      overview?: string;
      movie_image?: string;
      cover_big?: string;
      backdrop_path?: string[] | string;
      releasedate?: string;
      releaseDate?: string;
      rating?: string | number;
      duration?: string;
      genre?: string;
    };
  }>(creds, 'get_vod_info', { vod_id: streamId });

  const info = data?.info;
  if (!info) return null;
  const rawPlot = String(info.plot || info.description || info.overview || '').trim();
  const rawYear = String(info.releasedate || info.releaseDate || '').trim();
  const rating = info.rating != null ? String(info.rating).trim() : '';

  return {
    description: rawPlot ? rawPlot.slice(0, 1600) : undefined,
    backdrop: pickBackdrop(info.backdrop_path),
    logo: normalizeArtworkUrl(info.cover_big || info.movie_image),
    year: rawYear ? rawYear.slice(0, 4) : undefined,
    rating: rating && rating !== '0' ? rating.slice(0, 12) : undefined,
    duration: info.duration ? String(info.duration).trim().slice(0, 32) : undefined,
    genre: info.genre ? String(info.genre).trim().slice(0, 100) : undefined,
  };
}

export async function fetchXtreamSeriesInfo(
  playlistUrl: string,
  seriesId: string,
): Promise<XtreamSeriesInfo | null> {
  const creds = extractXtreamCredentials(playlistUrl);
  if (!creds || !seriesId) return null;
  const data = await fetchXtreamJson<{
    info?: {
      plot?: string;
      cover?: string;
      backdrop_path?: string[] | string;
      releaseDate?: string;
      rating?: string | number;
      genre?: string;
    };
    episodes?: Record<
      string,
      Array<{
        id?: string | number;
        episode_num?: number | string;
        title?: string;
        container_extension?: string;
        info?: {
          plot?: string;
          movie_image?: string;
          duration?: string;
        };
      }>
    >;
  }>(creds, 'get_series_info', { series_id: seriesId });

  if (!data) return null;
  const info = data.info;
  const u = encodeURIComponent(creds.username);
  const p = encodeURIComponent(creds.password);

  const seasons: XtreamSeriesSeason[] = [];
  if (data.episodes && typeof data.episodes === 'object') {
    for (const [seasonKey, epList] of Object.entries(data.episodes)) {
      if (!Array.isArray(epList) || epList.length === 0) continue;
      const seasonNumber = Math.max(1, parseInt(seasonKey, 10) || 1);
      const episodes: XtreamEpisode[] = epList
        .map((ep, idx) => {
          const id = ep.id != null ? String(ep.id).trim() : '';
          if (!id) return null;
          const ext = String(ep.container_extension || 'mp4').replace(/[^a-zA-Z0-9]/g, '') || 'mp4';
          const episodeNum = Number(ep.episode_num) || idx + 1;
          return {
            id,
            episodeNum,
            title: String(ep.title || `Episódio ${episodeNum}`).trim().slice(0, 140),
            url: `${creds.baseUrl}/series/${u}/${p}/${id}.${ext}`,
            duration: ep.info?.duration ? String(ep.info.duration).trim().slice(0, 32) : undefined,
            description: ep.info?.plot ? String(ep.info.plot).trim().slice(0, 800) : undefined,
            cover: normalizeArtworkUrl(ep.info?.movie_image),
            containerExtension: ext,
          };
        })
        .filter((e): e is XtreamEpisode => Boolean(e));
      if (episodes.length > 0) {
        seasons.push({ seasonNumber, episodes });
      }
    }
    seasons.sort((a, b) => a.seasonNumber - b.seasonNumber);
  }

  const rawDate = String(info?.releaseDate || '').trim();
  const rating = info?.rating != null ? String(info.rating).trim() : '';

  return {
    description: info?.plot ? String(info.plot).trim().slice(0, 1600) : undefined,
    backdrop: pickBackdrop(info?.backdrop_path),
    logo: normalizeArtworkUrl(info?.cover),
    year: rawDate ? rawDate.slice(0, 4) : undefined,
    rating: rating && rating !== '0' ? rating.slice(0, 12) : undefined,
    genre: info?.genre ? String(info.genre).trim().slice(0, 100) : undefined,
    seasons,
  };
}
