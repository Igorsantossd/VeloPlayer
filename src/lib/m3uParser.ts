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

export function classifyPlaylistItem(item: Pick<PlaylistItem, 'name' | 'url' | 'group'>): MediaSection {
  const urlLower = (item.url || '').toLowerCase();
  const groupLower = (item.group || '').toLowerCase();
  const nameLower = (item.name || '').toLowerCase();

  // 1. Standard Xtream Codes URL path prefixes (highest accuracy)
  if (urlLower.includes('/series/')) return 'series';
  if (urlLower.includes('/movie/') || urlLower.includes('/movies/') || urlLower.includes('/vod/')) {
    return 'movies';
  }
  if (urlLower.includes('/live/')) return 'live';

  // 2. Episode patterns in title (S01E01, T01E02, 1x03, Ep. 05)
  if (/\bs\d{1,2}\s*e\d{1,3}\b/i.test(nameLower) || /\bt\d{1,2}\s*e\d{1,3}\b/i.test(nameLower) || /\b\d{1,2}x\d{2}\b/i.test(nameLower)) {
    return 'series';
  }

  // 3. Explicit group keywords
  const isLiveGroup =
    /\b(canais|canal|ao\s*vivo|live|esportes?|espn|premiere|sportv|abertos?|not[ií]cias|jornais?|infantil|variedades|religiosos?|m[uú]sicas?|r[aá]dios?|24h|24\s*horas|bbb|pay\s*per\s*view|ppv)\b/i.test(
      groupLower,
    );

  if (
    /\b(s[eé]ries?|novelas?|doramas?|animes?|miniss[eé]ries?|temporadas?)\b/i.test(groupLower) &&
    !isLiveGroup
  ) {
    return 'series';
  }

  if (
    /\b(filmes?|movies?|vod|cinema|lan[cç]amentos?|colet[aâ]neas?|a[cç][aã]o|terror|com[eé]dia|drama|suspense|fic[cç][aã]o|aventura|romance|anima[cç][aã]o|faroeste|guerra|nacionais|legendados?|dublados?)\b/i.test(
      groupLower,
    ) &&
    !isLiveGroup
  ) {
    return 'movies';
  }

  // 4. File extension fallback for direct VOD files
  if (/\.(mp4|mkv|avi|mov|wmv|flv|webm)(\?|$)/i.test(urlLower)) {
    return 'movies';
  }

  return 'live';
}

export interface ParsedM3uResult {
  items: PlaylistItem[];
  epgUrl?: string;
}

const M3U_CACHE_KEY = 'veloplayer_m3u_cache_v1';
const M3U_CACHE_TTL_MS = 10 * 60 * 1000;
const M3U_MAX_LOCAL_CACHE_CHARS = 1_400_000;
const memoryM3uCache = new Map<string, { ts: number; data: ParsedM3uResult }>();

export function parseM3uWithMeta(content: string): ParsedM3uResult {
  const lines = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const items: PlaylistItem[] = [];
  let epgUrl: string | undefined;
  let pendingName = '';
  let pendingGroup = 'Geral';
  let pendingLogo: string | undefined;
  let pendingTvgId: string | undefined;
  let pendingTvgName: string | undefined;

  for (const line of lines) {
    if (line.startsWith('#EXTM3U')) {
      const tvgMatch = line.match(/(?:url-tvg|x-tvg-url)="([^"]+)"/i);
      const rawTvg = tvgMatch?.[1]?.split(',')[0]?.trim();
      if (rawTvg && isValidHttpUrl(rawTvg)) {
        epgUrl = rawTvg;
      }
      continue;
    }

    if (line.startsWith('#EXTINF')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const tvgIdMatch = line.match(/tvg-id="([^"]*)"/i);
      const tvgNameMatch = line.match(/tvg-name="([^"]*)"/i);
      const commaIndex = line.lastIndexOf(',');
      pendingGroup = groupMatch?.[1]?.trim() || 'Geral';
      const candidateLogo = logoMatch?.[1]?.trim();
      pendingLogo = candidateLogo && isValidHttpUrl(candidateLogo) ? candidateLogo : undefined;
      pendingTvgId = tvgIdMatch?.[1]?.trim() || undefined;
      pendingTvgName = tvgNameMatch?.[1]?.trim() || undefined;
      pendingName = commaIndex >= 0 ? line.slice(commaIndex + 1).trim() : 'Fluxo sem nome';
      continue;
    }

    if (line.startsWith('#')) continue;

    if (isValidHttpUrl(line)) {
      const fallbackName = (() => {
        try {
          const path = new URL(line).pathname.split('/').filter(Boolean).pop();
          return path || 'Stream HLS';
        } catch {
          return 'Stream HLS';
        }
      })();

      const name = (pendingName || fallbackName).slice(0, 120);
      const group = pendingGroup.slice(0, 60) || 'Geral';
      const section = classifyPlaylistItem({ name, url: line, group });

      items.push({
        id: `item_${items.length}_${Date.now().toString(36)}`,
        name,
        url: line,
        group,
        logo: pendingLogo,
        tvgId: pendingTvgId,
        tvgName: pendingTvgName,
        section,
      });

      pendingName = '';
      pendingGroup = 'Geral';
      pendingLogo = undefined;
      pendingTvgId = undefined;
      pendingTvgName = undefined;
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

function writeCachedM3u(url: string, data: ParsedM3uResult) {
  const ts = Date.now();
  memoryM3uCache.set(url, { ts, data });
  try {
    const serialized = JSON.stringify({ url, ts, data });
    if (serialized.length <= M3U_MAX_LOCAL_CACHE_CHARS) {
      localStorage.setItem(M3U_CACHE_KEY, serialized);
    }
  } catch {
    // Ignore quota errors on very large playlists
  }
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
    const cached = readCachedM3u(trimmed);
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
      // Only stop early on auth errors (401/403)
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
