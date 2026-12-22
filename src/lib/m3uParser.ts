import type { PlaylistItem } from '../types';
import { isValidHttpUrl } from './validators';

/**
 * Parses a user-supplied M3U/M3U8 playlist text strictly in the browser.
 * Only accepts valid http/https stream URLs and never scrapes external websites.
 */
export function parseM3uText(content: string): PlaylistItem[] {
  const lines = content
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const items: PlaylistItem[] = [];
  let pendingName = '';
  let pendingGroup = 'Geral';
  let pendingLogo: string | undefined;

  for (const line of lines) {
    if (line.startsWith('#EXTINF')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const commaIndex = line.lastIndexOf(',');

      pendingGroup = groupMatch?.[1]?.trim() || 'Geral';
      const candidateLogo = logoMatch?.[1]?.trim();
      pendingLogo = candidateLogo && isValidHttpUrl(candidateLogo) ? candidateLogo : undefined;
      pendingName = commaIndex >= 0 ? line.slice(commaIndex + 1).trim() : 'Fluxo sem nome';
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (isValidHttpUrl(line)) {
      const fallbackName = (() => {
        try {
          const path = new URL(line).pathname.split('/').filter(Boolean).pop();
          return path || 'Stream HLS';
        } catch {
          return 'Stream HLS';
        }
      })();

      items.push({
        id: `item_${items.length}_${Date.now().toString(36)}`,
        name: (pendingName || fallbackName).slice(0, 120),
        url: line,
        group: pendingGroup.slice(0, 60) || 'Geral',
        logo: pendingLogo,
      });

      pendingName = '';
      pendingGroup = 'Geral';
      pendingLogo = undefined;
    }
  }

  return items;
}

export async function fetchAuthorizedM3u(url: string): Promise<PlaylistItem[]> {
  if (!isValidHttpUrl(url)) {
    throw new Error('Informe uma URL válida começando com http:// ou https://');
  }

  const trimmed = url.trim();
  const response = await fetch(trimmed, { method: 'GET' });
  if (!response.ok) {
    throw new Error(`Servidor retornou status ${response.status}.`);
  }

  const text = await response.text();
  if (text.trim().startsWith('#EXT-X-STREAM-INF') || text.trim().startsWith('#EXT-X-TARGETDURATION')) {
    return [
      {
        id: `single_${Date.now().toString(36)}`,
        name: 'Transmissão HLS direta',
        url: trimmed,
        group: 'Direto',
      },
    ];
  }

  const parsed = parseM3uText(text);
  if (parsed.length === 0) {
    throw new Error('Nenhum fluxo válido encontrado. Verifique se o link aponta para um arquivo M3U/M3U8.');
  }
  return parsed;
}
