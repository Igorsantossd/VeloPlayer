export type DetectedOs = 'android' | 'ios' | 'windows' | 'macos' | 'linux' | 'other';
export type DetectedDeviceType = 'tv' | 'tablet' | 'mobile' | 'desktop';

export interface DeviceEnvironmentInfo {
  os: DetectedOs;
  osLabel: string;
  deviceType: DetectedDeviceType;
  deviceLabel: string;
  isNativeCapacitor: boolean;
  isLandscape: boolean;
  screenWidth: number;
  screenHeight: number;
}

const TV_UA_RE =
  /aftt|aftm|aftb|afts|afta|aftkm|android\s?tv|google\s?tv|smart-?tv|smarttv|tizen|web0s|webos|bravia|mibox|mi\s?box|shield\s?android\s?tv|tv\s?box|h96|x96|tx3|tx6|mxq|firetv|chromecast/i;

function detectOs(ua: string, platform: string): { os: DetectedOs; osLabel: string } {
  const lowerUa = ua.toLowerCase();
  const lowerPlatform = platform.toLowerCase();

  if (lowerUa.includes('android')) {
    const match = ua.match(/Android\s+(\d+(?:\.\d+)?)/i);
    return { os: 'android', osLabel: match ? `Android ${match[1]}` : 'Android' };
  }
  if (/iphone|ipad|ipod/.test(lowerUa) || (lowerPlatform.includes('mac') && navigator.maxTouchPoints > 1)) {
    return { os: 'ios', osLabel: lowerUa.includes('ipad') ? 'iPadOS' : 'iOS' };
  }
  if (lowerUa.includes('windows') || lowerPlatform.includes('win')) {
    return { os: 'windows', osLabel: 'Windows' };
  }
  if (lowerUa.includes('mac os x') || lowerPlatform.includes('mac')) {
    return { os: 'macos', osLabel: 'macOS' };
  }
  if (lowerUa.includes('linux') || lowerPlatform.includes('linux')) {
    return { os: 'linux', osLabel: 'Linux' };
  }
  return { os: 'other', osLabel: 'Sistema desconhecido' };
}

function detectDeviceType(
  ua: string,
  os: DetectedOs,
  width: number,
  height: number,
): { deviceType: DetectedDeviceType; deviceLabel: string } {
  const lowerUa = ua.toLowerCase();
  const minSide = Math.min(width, height);
  const maxSide = Math.max(width, height);
  const coarsePointer =
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const noHover =
    typeof window !== 'undefined' && window.matchMedia?.('(hover: none)').matches;

  if (TV_UA_RE.test(lowerUa)) {
    return { deviceType: 'tv', deviceLabel: 'Smart TV / TV Box' };
  }

  if (os === 'android' && !lowerUa.includes('mobile') && maxSide >= 960 && (!coarsePointer || noHover)) {
    return { deviceType: 'tv', deviceLabel: 'Android TV / TV Box' };
  }

  if (
    lowerUa.includes('ipad') ||
    (os === 'android' && !lowerUa.includes('mobile')) ||
    (coarsePointer && minSide >= 600 && maxSide >= 900)
  ) {
    return { deviceType: 'tablet', deviceLabel: 'Tablet' };
  }

  if (lowerUa.includes('mobile') || os === 'ios' || (os === 'android' && minSide < 600)) {
    return { deviceType: 'mobile', deviceLabel: 'Celular' };
  }

  return { deviceType: 'desktop', deviceLabel: 'Computador' };
}

export function detectDeviceEnvironment(): DeviceEnvironmentInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      os: 'other',
      osLabel: 'Web',
      deviceType: 'desktop',
      deviceLabel: 'Computador',
      isNativeCapacitor: false,
      isLandscape: true,
      screenWidth: 1280,
      screenHeight: 720,
    };
  }

  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const width = window.innerWidth || window.screen?.width || 1280;
  const height = window.innerHeight || window.screen?.height || 720;
  const { os, osLabel } = detectOs(ua, platform);
  const { deviceType, deviceLabel } = detectDeviceType(ua, os, width, height);
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  const isNativeCapacitor = Boolean(cap?.isNativePlatform?.());

  return {
    os,
    osLabel,
    deviceType,
    deviceLabel,
    isNativeCapacitor,
    isLandscape: width >= height,
    screenWidth: width,
    screenHeight: height,
  };
}

export function applyDeviceEnvironmentToDom(env: DeviceEnvironmentInfo): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-os', env.os);
  root.setAttribute('data-device', env.deviceType);
  root.setAttribute('data-orientation', env.isLandscape ? 'landscape' : 'portrait');
  root.setAttribute('data-native', env.isNativeCapacitor ? 'true' : 'false');
  root.style.setProperty('--vp-vh', `${env.screenHeight * 0.01}px`);
  root.style.setProperty('--vp-vw', `${env.screenWidth * 0.01}px`);
}

export function tryEnterImmersiveFullscreen(): void {
  if (typeof document === 'undefined') return;
  if (document.fullscreenElement) return;
  const el = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  try {
    if (typeof el.requestFullscreen === 'function') {
      const result = el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        void (result as Promise<void>).catch(() => {
          // Restricted WebViews or browsers without user gesture simply fall back to 100dvh edge-to-edge
        });
      }
    } else if (typeof el.webkitRequestFullscreen === 'function') {
      void el.webkitRequestFullscreen();
    }
  } catch {
    // Graceful no-op
  }
}
