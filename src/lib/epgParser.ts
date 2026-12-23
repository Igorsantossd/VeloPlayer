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
  totalPrograms: number;
}

export interface ChannelEpgNowNext {
  now?: EpgProgram;
  next?: EpgProgram;
  upcoming: EpgProgram[];
  progressPct: number;
}

const EPG_WINDOW_PAST_MS = 30 * 60 * 1000; // keep recent ended up to 30m
const EPG_WINDOW_FUTURE_MS = 24 * 60 * 60 * 1000; // next 24h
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
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEpgKey(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(4k|uhd|2160p|fhd|full\s*hd|1080p|hd|720p|sd|h\.?265|hevc|br|pt|brasil|ao\s*vivo)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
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
    if (!/\/get\.php$/i.test(parsed.pathname)) return null;
    const username = parsed.searchParams.get('username');
    const password = parsed.searchParams.get('password');
    if (!username || !password) return null;
    return `${parsed.origin}/xmltv.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`;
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

export function parseXmltvText(xml: string, sourceUrl: string, nowMs = Date.now()): EpgIndex {
  const minStop = nowMs - EPG_WINDOW_PAST_MS;
  const maxStart = nowMs + EPG_WINDOW_FUTURE_MS;

  const displayNameToId = new Map<string, string>();
  const programsByChannelId = new Map<string, EpgProgram[]>();
  let totalPrograms = 0;

  // Map XMLTV <channel id="..."> to normalized display names
  const channelRegex = /<channel\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
  let chMatch: RegExpExecArray | null;
  while ((chMatch = channelRegex.exec(xml)) !== null) {
    const rawId = decodeXmlEntities(chMatch[1]);
    const idKey = rawId.toLowerCase();
    const normId = normalizeEpgKey(rawId);
    if (normId) displayNameToId.set(normId, idKey);

    const block = chMatch[2];
    const dnRegex = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
    let dnMatch: RegExpExecArray | null;
    while ((dnMatch = dnRegex.exec(block)) !== null) {
      const displayName = decodeXmlEntities(dnMatch[1]);
      const normName = normalizeEpgKey(displayName);
      if (normName && !displayNameToId.has(normName)) {
        displayNameToId.set(normName, idKey);
      }
    }
  }

  // Extract <programme> entries strictly within [now - 30m, now + 24h]
  const progRegex = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = progRegex.exec(xml)) !== null) {
    const attrs = pMatch[1];
    const startRaw = attrs.match(/\bstart="([^"]+)"/i)?.[1];
    const stopRaw = attrs.match(/\bstop="([^"]+)"/i)?.[1];
    const channelRaw = attrs.match(/\bchannel="([^"]+)"/i)?.[1];
    if (!startRaw || !channelRaw) continue;

    const startMs = parseXmltvTimestamp(startRaw);
    if (!startMs || startMs > maxStart) continue;
    const stopMs = stopRaw ? parseXmltvTimestamp(stopRaw) : startMs + 60 * 60 * 1000;
    if (!stopMs || stopMs < minStop || stopMs <= startMs) continue;

    const body = pMatch[2];
    const titleRaw = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    if (!titleRaw) continue;
    const descRaw = body.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i)?.[1];

    const channelId = decodeXmlEntities(channelRaw).toLowerCase();
    const list = programsByChannelId.get(channelId) ?? [];
    list.push({
      channelId,
      title: decodeXmlEntities(titleRaw).slice(0, 140),
      description: descRaw ? decodeXmlEntities(descRaw).slice(0, 320) : '',
      startMs,
      stopMs,
    });
    programsByChannelId.set(channelId, list);
    totalPrograms += 1;

    // Guardrail for extremely large XMLTV dumps on low-RAM TV Boxes
    if (totalPrograms >= 25000) break;
  }

  // Sort each channel's schedule chronologically
  for (const list of programsByChannelId.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
  }

  return {
    sourceUrl,
    loadedAtMs: nowMs,
    programsByChannelId,
    displayNameToId,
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
  if (item.tvgId) {
    lookupIds.push(item.tvgId.trim().toLowerCase());
    const mapped = index.displayNameToId.get(normalizeEpgKey(item.tvgId));
    if (mapped) lookupIds.push(mapped);
  }
  if (item.tvgName) {
    const mapped = index.displayNameToId.get(normalizeEpgKey(item.tvgName));
    if (mapped) lookupIds.push(mapped);
  }
  const mappedByName = index.displayNameToId.get(normalizeEpgKey(item.name));
  if (mappedByName) lookupIds.push(mappedByName);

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
