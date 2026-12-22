import type { PlaylistItem } from '../types';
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

async function fetchTextResilient(url: string): Promise<string> {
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
        // Fallback to standard fetch below
      }
    }
  }

  const response = await fetch(url, { method: 'GET' });
  if (!response.ok) {
    throw new Error(`Servidor retornou status ${response.status}.`);
  }
  return response.text();
}

export async function fetchAuthorizedM3u(url: string): Promise<PlaylistItem[]> {
  if (!isValidHttpUrl(url)) {
    throw new Error('Informe uma URL válida começando com http:// ou https://');
  }

  const trimmed = url.trim();
  const text = await fetchTextResilient(trimmed);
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
