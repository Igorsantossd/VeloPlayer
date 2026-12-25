import { isValidHttpUrl } from './validators';

export interface NativeAppInfo {
  versionCode: number;
  versionName: string;
  packageName?: string;
  signatureSha256?: string;
}

export interface NativeIntegrityResult {
  valid: boolean;
  reason?: string;
  packageName?: string;
  signatureSha256?: string;
}

export interface NativeDeviceIdentity {
  macAddress: string;
  deviceKey: string;
  source: 'hardware_mac' | 'android_id' | 'local';
  persistent: boolean;
  osVersion?: string;
  deviceModel?: string;
}

export interface ApkDownloadProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export type ApkUpdateStatus =
  | 'permission_required'
  | 'installer_launched'
  | 'signature_conflict'
  | 'version_downgrade'
  | 'unsupported';

export interface ApkUpdateResult {
  status: ApkUpdateStatus;
  installedVersionCode?: number;
  newVersionCode?: number;
  newVersionName?: string;
  savedInDownloads?: boolean;
  message?: string;
}

interface PluginListenerHandle {
  remove: () => Promise<void> | void;
}

interface NativePlayerPluginBridge {
  play(options: {
    url: string;
    title: string;
    group?: string;
    coverFit?: boolean;
    epgNow?: string;
    epgNowTime?: string;
    epgNext?: string;
    epgNextTime?: string;
    epgProgress?: number;
    epgScheduleJson?: string;
    isLive?: boolean;
    presenceCommitUrl?: string;
    presenceDocName?: string;
    presenceSessionStartedAtMs?: number;
    backupUrlsJson?: string;
    startPositionMs?: number;
    errorLogCommitUrl?: string;
    errorLogDocName?: string;
    errorLogFieldsJson?: string;
    progressCommitUrl?: string;
    progressDocName?: string;
    progressMetaJson?: string;
  }): Promise<{ launched: boolean }>;
  consumeLastPlaybackProgress?(): Promise<{
    hasProgress?: boolean;
    url?: string;
    title?: string;
    positionMs?: number;
    durationMs?: number;
  }>;
  fetchText?(options: { url: string }): Promise<{ status: number; body: string; finalUrl?: string }>;
  getAppInfo?(): Promise<NativeAppInfo>;
  getDeviceIdentity?(): Promise<{
    available?: boolean;
    macAddress?: string;
    deviceKey?: string;
    source?: string;
    osVersion?: string;
    deviceModel?: string;
    persistent?: boolean;
  }>;
  downloadAndInstallApk?(options: {
    url: string;
  }): Promise<{
    status: 'permission_required' | 'installer_launched' | 'signature_conflict' | 'version_downgrade';
    installedVersionCode?: number;
    newVersionCode?: number;
    newVersionName?: string;
    message?: string;
  }>;
  installPendingApk?(): Promise<{ status: 'permission_required' | 'installer_launched' }>;
  uninstallAndReplaceApk?(): Promise<{
    status: 'uninstall_launched';
    savedInDownloads?: boolean;
    message?: string;
  }>;
  addListener?(
    eventName: 'apkDownloadProgress',
    listenerFunc: (data: ApkDownloadProgress) => void,
  ): Promise<PluginListenerHandle> | PluginListenerHandle;
  isAvailable(): Promise<{ available: boolean; engine?: string }>;
  verifyAppIntegrity?(): Promise<{
    valid?: boolean;
    reason?: string;
    packageName?: string;
    signatureSha256?: string;
  }>;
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

export async function verifyNativeAppIntegrity(): Promise<NativeIntegrityResult> {
  const bridge = getBridge();
  if (!bridge?.verifyAppIntegrity) {
    return { valid: true };
  }
  try {
    const res = await bridge.verifyAppIntegrity();
    return {
      valid: res?.valid !== false,
      reason: typeof res?.reason === 'string' ? res.reason : undefined,
      packageName: typeof res?.packageName === 'string' ? res.packageName : undefined,
      signatureSha256: typeof res?.signatureSha256 === 'string' ? res.signatureSha256 : undefined,
    };
  } catch {
    return { valid: false, reason: 'Não foi possível validar a integridade do aplicativo.' };
  }
}

export async function getNativeDeviceIdentity(): Promise<NativeDeviceIdentity | null> {
  const bridge = getBridge();
  if (!bridge?.getDeviceIdentity) return null;
  try {
    const info = await bridge.getDeviceIdentity();
    if (
      !info ||
      info.available === false ||
      typeof info.macAddress !== 'string' ||
      info.macAddress.length !== 17 ||
      typeof info.deviceKey !== 'string' ||
      info.deviceKey.trim().length < 4
    ) {
      return null;
    }
    const normalizedSource: NativeDeviceIdentity['source'] =
      info.source === 'hardware_mac'
        ? 'hardware_mac'
        : info.source === 'android_id'
          ? 'android_id'
          : 'local';
    return {
      macAddress: info.macAddress.trim().toUpperCase(),
      deviceKey: info.deviceKey.trim().toUpperCase(),
      source: normalizedSource,
      persistent: info.persistent !== false,
      osVersion: typeof info.osVersion === 'string' ? info.osVersion : undefined,
      deviceModel: typeof info.deviceModel === 'string' ? info.deviceModel : undefined,
    };
  } catch {
    return null;
  }
}

export async function getNativeAppInfo(): Promise<NativeAppInfo | null> {
  const bridge = getBridge();
  if (!bridge?.getAppInfo) return null;
  try {
    const info = await bridge.getAppInfo();
    if (!info || typeof info.versionCode !== 'number') return null;
    return {
      versionCode: Math.max(0, Math.trunc(info.versionCode)),
      versionName: typeof info.versionName === 'string' ? info.versionName : '1.0.0',
      packageName: typeof info.packageName === 'string' ? info.packageName : undefined,
      signatureSha256: typeof info.signatureSha256 === 'string' ? info.signatureSha256 : undefined,
    };
  } catch {
    return null;
  }
}

export async function downloadAndInstallNativeApk(url: string): Promise<ApkUpdateResult> {
  const bridge = getBridge();
  if (!bridge?.downloadAndInstallApk) return { status: 'unsupported' };
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Link de atualização inválido.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Por segurança, o link do APK precisa começar com https://.');
  }
  const result = await bridge.downloadAndInstallApk({ url: trimmed });
  const rawStatus = result?.status;
  if (rawStatus === 'permission_required') return { status: 'permission_required' };
  if (rawStatus === 'signature_conflict' || rawStatus === 'version_downgrade') {
    return {
      status: rawStatus,
      installedVersionCode: result?.installedVersionCode,
      newVersionCode: result?.newVersionCode,
      newVersionName: result?.newVersionName,
      message: result?.message,
    };
  }
  return { status: 'installer_launched' };
}

export async function installPendingNativeApk(): Promise<
  'permission_required' | 'installer_launched' | 'unsupported'
> {
  const bridge = getBridge();
  if (!bridge?.installPendingApk) return 'unsupported';
  const result = await bridge.installPendingApk();
  return result?.status === 'permission_required' ? 'permission_required' : 'installer_launched';
}

export async function uninstallAndReplaceNativeApk(): Promise<{
  supported: boolean;
  savedInDownloads: boolean;
  message?: string;
}> {
  const bridge = getBridge();
  if (!bridge?.uninstallAndReplaceApk) {
    return { supported: false, savedInDownloads: false };
  }
  const result = await bridge.uninstallAndReplaceApk();
  return {
    supported: true,
    savedInDownloads: Boolean(result?.savedInDownloads),
    message: result?.message,
  };
}

export function subscribeApkDownloadProgress(
  onProgress: (progress: ApkDownloadProgress) => void,
): () => void {
  const bridge = getBridge();
  if (!bridge?.addListener) return () => {};
  let handle: PluginListenerHandle | null = null;
  let cancelled = false;
  const maybePromise = bridge.addListener('apkDownloadProgress', (data) => {
    if (!cancelled && data) onProgress(data);
  });
  Promise.resolve(maybePromise)
    .then((h) => {
      if (cancelled) {
        void h?.remove?.();
      } else {
        handle = h ?? null;
      }
    })
    .catch(() => {
      // Ignore listener setup errors on older APKs
    });
  return () => {
    cancelled = true;
    void handle?.remove?.();
  };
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
  epgNow?: string;
  epgNowTime?: string;
  epgNext?: string;
  epgNextTime?: string;
  epgProgress?: number;
  epgScheduleJson?: string;
  isLive?: boolean;
  presenceCommitUrl?: string;
  presenceDocName?: string;
  presenceSessionStartedAtMs?: number;
  backupUrlsJson?: string;
  startPositionMs?: number;
  errorLogCommitUrl?: string;
  errorLogDocName?: string;
  errorLogFieldsJson?: string;
  progressCommitUrl?: string;
  progressDocName?: string;
  progressMetaJson?: string;
}): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge) return false;
  if (!isValidHttpUrl(options.url)) {
    throw new Error('URL inválida. Use apenas links http:// ou https://.');
  }
  const safeProgress =
    typeof options.epgProgress === 'number' && Number.isFinite(options.epgProgress)
      ? Math.max(0, Math.min(100, Math.round(options.epgProgress)))
      : 0;
  const result = await bridge.play({
    url: options.url.trim(),
    title: options.title.trim().slice(0, 120) || 'Reprodução',
    group: (options.group ?? '').trim().slice(0, 60),
    coverFit: options.coverFit !== false,
    epgNow: (options.epgNow ?? '').trim().slice(0, 140),
    epgNowTime: (options.epgNowTime ?? '').trim().slice(0, 40),
    epgNext: (options.epgNext ?? '').trim().slice(0, 140),
    epgNextTime: (options.epgNextTime ?? '').trim().slice(0, 40),
    epgProgress: safeProgress,
    epgScheduleJson: (options.epgScheduleJson ?? '').slice(0, 16384),
    isLive: Boolean(options.isLive),
    presenceCommitUrl: options.presenceCommitUrl ?? '',
    presenceDocName: options.presenceDocName ?? '',
    presenceSessionStartedAtMs: options.presenceSessionStartedAtMs ?? 0,
    backupUrlsJson: (options.backupUrlsJson ?? '').slice(0, 4096),
    startPositionMs:
      typeof options.startPositionMs === 'number' && Number.isFinite(options.startPositionMs)
        ? Math.max(0, Math.trunc(options.startPositionMs))
        : 0,
    errorLogCommitUrl: options.errorLogCommitUrl ?? '',
    errorLogDocName: options.errorLogDocName ?? '',
    errorLogFieldsJson: (options.errorLogFieldsJson ?? '').slice(0, 4096),
    progressCommitUrl: options.progressCommitUrl ?? '',
    progressDocName: options.progressDocName ?? '',
    progressMetaJson: (options.progressMetaJson ?? '').slice(0, 4096),
  });
  return Boolean(result?.launched);
}

export async function consumeLastNativePlaybackProgress(): Promise<{
  url: string;
  title: string;
  positionSec: number;
  durationSec: number;
} | null> {
  const bridge = getBridge();
  if (!bridge?.consumeLastPlaybackProgress) return null;
  try {
    const res = await bridge.consumeLastPlaybackProgress();
    if (!res?.hasProgress || !res.url || !res.durationMs || !res.positionMs) return null;
    return {
      url: res.url,
      title: res.title || '',
      positionSec: Math.max(0, Math.floor(res.positionMs / 1000)),
      durationSec: Math.max(0, Math.floor(res.durationMs / 1000)),
    };
  } catch {
    return null;
  }
}
