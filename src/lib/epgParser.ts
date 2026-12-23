import type { PlaylistItem } from '../types';
import { fetchTextResilient } from './m3uParser';
import { isValidHttpUrl } from './validators';

export interface EpgProgram {
  channelId: string;
  title: string;
  description: string;
  startMs: number;
  stopMs: number;
}

export interface EpgIndex {
  sourceUrl: string;
  loadedAtMs: number;
  programsByChannelId: Map<string, EpgProgram[]>;
  displayNameToId: Map<string, string>;
  compactNameToId: Map<string, string>;
  totalPrograms: number;
}

export interface ChannelEpgNowNext {
  now?: EpgProgram;
  next?: EpgProgram;
  upcoming: EpgProgram[];
  progressPct: number;
}

const EPG_WINDOW_PAST_MS = 30 * 60 * 1000; // keep recently ended up to 30m
const EPG_WINDOW_FUTURE_MS = 24 * 60 * 60 * 1000; // next 24h
const MAX_PROGRAMS_PER_CHANNEL = 12; // prevents huge dumps from truncating M–Z channels
const MAX_TOTAL_PROGRAMS = 100000;
const EPG_CACHE_TTL_MS = 20 * 60 * 1000; // 20 min in-memory cache
const epgCache = new Map<string, EpgIndex>();

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripChannelNoise(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Remove bracketed/parenthesized quality or country labels like [HD], (FHD), [BR], (4K)
    .replace(/[\[(]\s*(?:4k|uhd|2160p?|fhd|full\s*hd|1080p?|hd|720p?|sd|h\.?26[45]|hevc|br|pt|brasil|alt(?:ernativo)?|backup|bkp|opc(?:ao)?\s*\d*|dual|dub|leg|ao\s*vivo)\s*[\])]/gi, ' ')
    // Strip leading country/category prefixes like "BR:", "PT |", "BR -"
    .replace(/^(?:br|pt|brasil|portugal|canais?|tv|live)\s*[:|\-–—]+\s*/i, ' ')
    // Strip trailing pipe metadata like "| FHD", "| ALTERNATIVO", "| H265"
    .replace(/\s*[|]\s*(?:4k|uhd|2160p?|fhd|full\s*hd|1080p?|hd|720p?|sd|h\.?26[45]|hevc|br|pt|brasil|alt(?:ernativo)?|backup|bkp|opc(?:ao)?\s*\d*|dual|dub|leg).*$/i, ' ')
    // Strip standalone quality/codec/alternate tags anywhere
    .replace(/\b(4k\+?|uhd\+?|2160p?|fhd\+?|full\s*hd|1080p?|hd\+?|720p?|sd|h\.?26[45]|hevc|x265|x264|alt(?:ernativo)?|backup|bkp|opc(?:ao)?|brasil|ao\s*vivo|s\/a|dub|leg)\b/gi, ' ')
    // Convert superscript channel numbers if present
    .replace(/¹/g, '1')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEpgKey(raw: string): string {
  return stripChannelNoise(raw)
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

/**
 * More aggressive fallback key that also removes standalone trailing "br"/"pt" suffixes
 * and leading "rede "/"canal " prefixes while preserving channel numbers (ESPN 2 != ESPN 4).
 */
function normalizeCompactEpgKey(raw: string): string {
  return stripChannelNoise(raw)
    .replace(/^(?:rede|canal)\s+/i, '')
    .replace(/\s+(?:br|pt|tv)$/i, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

function registerAlias(
  displayNameToId: Map<string, string>,
  compactNameToId: Map<string, string>,
  rawLabel: string,
  channelIdKey: string,
) {
  if (!rawLabel || !channelIdKey) return;
  const norm = normalizeEpgKey(rawLabel);
  if (norm && !displayNameToId.has(norm)) {
    displayNameToId.set(norm, channelIdKey);
  }
  const compact = normalizeCompactEpgKey(rawLabel);
  if (compact && !compactNameToId.has(compact)) {
    compactNameToId.set(compact, channelIdKey);
  }
}

export function parseXmltvTimestamp(raw: string): number {
  const clean = raw.trim();
  const match = clean.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}|Z))?/);
  if (!match) return 0;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const tz = match[7];

  if (!tz || tz === 'Z') {
    return Date.UTC(year, month, day, hour, minute, second);
  }

  const sign = tz[0] === '-' ? -1 : 1;
  const tzH = Number(tz.slice(1, 3));
  const tzM = Number(tz.slice(3, 5));
  const offsetMs = sign * (tzH * 60 + tzM) * 60 * 1000;
  return Date.UTC(year, month, day, hour, minute, second) - offsetMs;
}

export function deriveXtreamXmltvUrl(playlistUrl: string): string | null {
  if (!isValidHttpUrl(playlistUrl)) return null;
  try {
    const parsed = new URL(playlistUrl.trim());
    if (/\/get\.php$/i.test(parsed.pathname)) {
      const username = parsed.searchParams.get('username');
      const password = parsed.searchParams.get('password');
      if (username && password) {
        return `${parsed.origin}/xmltv.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`;
      }
    }
    const streamMatch = parsed.pathname.match(/^\/(?:live|movie|series)\/([^/]+)\/([^/]+)\//i);
    if (streamMatch?.[1] && streamMatch?.[2]) {
      return `${parsed.origin}/xmltv.php?username=${encodeURIComponent(streamMatch[1])}&password=${encodeURIComponent(streamMatch[2])}`;
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveEpgCandidateUrls(options: {
  adminEpgUrl?: string;
  m3uHeaderEpgUrl?: string;
  playlistUrl?: string;
}): string[] {
  const urls: string[] = [];
  const pushUnique = (candidate?: string | null) => {
    const trimmed = candidate?.trim();
    if (trimmed && isValidHttpUrl(trimmed) && !urls.includes(trimmed)) {
      urls.push(trimmed);
    }
  };
  pushUnique(options.adminEpgUrl);
  pushUnique(options.m3uHeaderEpgUrl);
  if (options.playlistUrl) {
    pushUnique(deriveXtreamXmltvUrl(options.playlistUrl));
  }
  return urls;
}

function getAttrValue(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = attrs.match(re);
  return match ? (match[1] ?? match[2] ?? '') : undefined;
}

export function parseXmltvText(xml: string, sourceUrl: string, nowMs = Date.now()): EpgIndex {
  const minStop = nowMs - EPG_WINDOW_PAST_MS;
  const maxStart = nowMs + EPG_WINDOW_FUTURE_MS;

  const displayNameToId = new Map<string, string>();
  const compactNameToId = new Map<string, string>();
  const programsByChannelId = new Map<string, EpgProgram[]>();
  let totalPrograms = 0;

  // Map XMLTV <channel id="..."> (supporting single or double quotes) to normalized display names
  const channelRegex = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi;
  let chMatch: RegExpExecArray | null;
  while ((chMatch = channelRegex.exec(xml)) !== null) {
    const rawId = getAttrValue(chMatch[1], 'id');
    if (!rawId) continue;
    const decodedId = decodeXmlEntities(rawId);
    const idKey = decodedId.toLowerCase();
    registerAlias(displayNameToId, compactNameToId, decodedId, idKey);

    const block = chMatch[2];
    const dnRegex = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
    let dnMatch: RegExpExecArray | null;
    while ((dnMatch = dnRegex.exec(block)) !== null) {
      const displayName = decodeXmlEntities(dnMatch[1]);
      registerAlias(displayNameToId, compactNameToId, displayName, idKey);
    }
  }

  // Extract <programme> entries within [now - 30m, now + 24h], capped per channel so A–Z all match
  const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = progRegex.exec(xml)) !== null) {
    const attrs = pMatch[1];
    const startRaw = getAttrValue(attrs, 'start');
    const stopRaw = getAttrValue(attrs, 'stop');
    const channelRaw = getAttrValue(attrs, 'channel');
    if (!startRaw || !channelRaw) continue;

    const startMs = parseXmltvTimestamp(startRaw);
    if (!startMs || startMs > maxStart) continue;
    const stopMs = stopRaw ? parseXmltvTimestamp(stopRaw) : startMs + 60 * 60 * 1000;
    if (!stopMs || stopMs < minStop || stopMs <= startMs) continue;

    const decodedChannel = decodeXmlEntities(channelRaw);
    const channelId = decodedChannel.toLowerCase();
    const list = programsByChannelId.get(channelId);
    if (list && list.length >= MAX_PROGRAMS_PER_CHANNEL) continue;

    const body = pMatch[2];
    const titleRaw = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    if (!titleRaw) continue;
    const descRaw = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i)?.[1];

    // Also register programme channel attribute in case XMLTV omitted <channel> tags
    registerAlias(displayNameToId, compactNameToId, decodedChannel, channelId);

    const entry: EpgProgram = {
      channelId,
      title: decodeXmlEntities(titleRaw).slice(0, 140),
      description: descRaw ? decodeXmlEntities(descRaw).slice(0, 320) : '',
      startMs,
      stopMs,
    };

    if (list) {
      list.push(entry);
    } else {
      programsByChannelId.set(channelId, [entry]);
    }
    totalPrograms += 1;

    if (totalPrograms >= MAX_TOTAL_PROGRAMS) break;
  }

  for (const list of programsByChannelId.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
  }

  return {
    sourceUrl,
    loadedAtMs: nowMs,
    programsByChannelId,
    displayNameToId,
    compactNameToId,
    totalPrograms,
  };
}

export async function fetchEpgFromCandidates(
  candidateUrls: string[],
  options?: { forceRefresh?: boolean },
): Promise<EpgIndex | null> {
  const nowMs = Date.now();
  for (const rawUrl of candidateUrls) {
    const url = rawUrl.trim();
    if (!isValidHttpUrl(url)) continue;

    if (!options?.forceRefresh) {
      const cached = epgCache.get(url);
      if (cached && nowMs - cached.loadedAtMs < EPG_CACHE_TTL_MS && cached.totalPrograms > 0) {
        return cached;
      }
    }

    try {
      const text = await fetchTextResilient(url);
      if (!text || (!text.includes('<programme') && !text.includes('<tv'))) {
        continue;
      }
      const parsed = parseXmltvText(text, url, nowMs);
      if (parsed.totalPrograms > 0) {
        epgCache.set(url, parsed);
        return parsed;
      }
    } catch {
      // Try next candidate silently so playback is never blocked
    }
  }
  return null;
}

export function getChannelEpgNowNext(
  index: EpgIndex | null,
  item: Pick<PlaylistItem, 'name' | 'tvgId' | 'tvgName'>,
  nowMs = Date.now(),
): ChannelEpgNowNext | null {
  if (!index || index.totalPrograms === 0) return null;

  const lookupIds: string[] = [];
  const pushLookup = (id?: string) => {
    if (id && !lookupIds.includes(id)) lookupIds.push(id);
  };

  // Tier 1: Exact tvg-id match
  if (item.tvgId) {
    const rawId = item.tvgId.trim().toLowerCase();
    pushLookup(rawId);
    // Tier 2: Normalized tvg-id
    pushLookup(index.displayNameToId.get(normalizeEpgKey(item.tvgId)));
    pushLookup(index.compactNameToId.get(normalizeCompactEpgKey(item.tvgId)));
  }

  // Tier 3: tvg-name match
  if (item.tvgName) {
    pushLookup(item.tvgName.trim().toLowerCase());
    pushLookup(index.displayNameToId.get(normalizeEpgKey(item.tvgName)));
    pushLookup(index.compactNameToId.get(normalizeCompactEpgKey(item.tvgName)));
  }

  // Tier 4: Exact & normalized display channel name
  pushLookup(item.name.trim().toLowerCase());
  pushLookup(index.displayNameToId.get(normalizeEpgKey(item.name)));
  pushLookup(index.compactNameToId.get(normalizeCompactEpgKey(item.name)));

  // Tier 5: Before pipe separator (e.g. "Globo SP | FHD" -> "Globo SP")
  if (item.name.includes('|')) {
    const mainPart = item.name.split('|')[0].trim();
    if (mainPart) {
      pushLookup(index.displayNameToId.get(normalizeEpgKey(mainPart)));
      pushLookup(index.compactNameToId.get(normalizeCompactEpgKey(mainPart)));
    }
  }

  let schedule: EpgProgram[] | undefined;
  for (const id of lookupIds) {
    const found = index.programsByChannelId.get(id);
    if (found && found.length > 0) {
      schedule = found;
      break;
    }
  }
  if (!schedule) return null;

  let nowProg: EpgProgram | undefined;
  const upcoming: EpgProgram[] = [];
  for (const prog of schedule) {
    if (prog.startMs <= nowMs && prog.stopMs > nowMs) {
      nowProg = prog;
    } else if (prog.startMs > nowMs) {
      upcoming.push(prog);
      if (upcoming.length >= 6) break;
    }
  }

  if (!nowProg && upcoming.length === 0) return null;

  const progressPct = nowProg
    ? Math.max(0, Math.min(100, Math.round(((nowMs - nowProg.startMs) / (nowProg.stopMs - nowProg.startMs)) * 100)))
    : 0;

  return {
    now: nowProg,
    next: upcoming[0],
    upcoming,
    progressPct,
  };
}

export function formatEpgTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
