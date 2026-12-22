import { isValidHttpUrl } from './validators';

interface NativePlayerPluginBridge {
  play(options: {
    url: string;
    title: string;
    group?: string;
    coverFit?: boolean;
  }): Promise<{ launched: boolean }>;
  fetchText?(options: { url: string }): Promise<{ status: number; body: string; finalUrl?: string }>;
  isAvailable(): Promise<{ available: boolean; engine?: string }>;
}

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      NativePlayer?: NativePlayerPluginBridge;
    };
  };
}

function getBridge(): NativePlayerPluginBridge | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as CapacitorWindow).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return cap.Plugins?.NativePlayer ?? null;
}

export function isNativeExoPlayerAvailable(): boolean {
  return Boolean(getBridge());
}

export async function fetchTextWithNativeAndroid(url: string): Promise<string | null> {
  const bridge = getBridge();
  if (!bridge?.fetchText) return null;
  if (!isValidHttpUrl(url)) {
    throw new Error('URL inválida. Use apenas links http:// ou https://.');
  }
  const result = await bridge.fetchText({ url: url.trim() });
  return typeof result?.body === 'string' ? result.body : '';
}

export async function playWithNativeExoPlayer(options: {
  url: string;
  title: string;
  group?: string;
  coverFit?: boolean;
}): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge) return false;
  if (!isValidHttpUrl(options.url)) {
    throw new Error('URL inválida. Use apenas links http:// ou https://.');
  }
  const result = await bridge.play({
    url: options.url.trim(),
    title: options.title.trim().slice(0, 120) || 'Reprodução',
    group: (options.group ?? '').trim().slice(0, 60),
    coverFit: Boolean(options.coverFit),
  });
  return Boolean(result?.launched);
}
