import { isNativeExoPlayerAvailable, verifyNativeAppIntegrity } from './nativePlayer';

const OFFICIAL_CLIENT_PACKAGE = 'com.veloplayer.app';

export interface AppIntegrityVerdict {
  valid: boolean;
  reason: string;
}

/**
 * Verifies that the standalone client app is running inside the official, unmodified
 * Android package (or normal web preview outside third-party iframes).
 */
export async function checkStandaloneClientIntegrity(): Promise<AppIntegrityVerdict> {
  if (typeof window === 'undefined') {
    return { valid: true, reason: '' };
  }

  // Block unauthorized iframe embedding inside the packaged player bundle
  if (isNativeExoPlayerAvailable()) {
    const native = await verifyNativeAppIntegrity();
    if (!native.valid) {
      return {
        valid: false,
        reason: native.reason || 'Aplicativo não oficial ou modificado detectado.',
      };
    }
    if (native.packageName && native.packageName !== OFFICIAL_CLIENT_PACKAGE) {
      return {
        valid: false,
        reason: 'Pacote não autorizado. Este aplicativo é exclusivo da versão oficial.',
      };
    }
    return { valid: true, reason: '' };
  }

  return { valid: true, reason: '' };
}

/**
 * Disables right-click context menu, drag extraction, and DevTools keyboard shortcuts
 * strictly when running inside the packaged standalone player APK.
 */
export function installClientInspectionShield(): () => void {
  if (typeof window === 'undefined' || !isNativeExoPlayerAvailable()) {
    return () => {};
  }

  const blockContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };
  const blockDrag = (e: DragEvent) => {
    e.preventDefault();
  };
  const blockInspectKeys = (e: KeyboardEvent) => {
    const key = e.key.toLowerCase();
    const isDevtoolsCombo =
      key === 'f12' ||
      (e.ctrlKey && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) ||
      (e.ctrlKey && key === 'u');
    if (isDevtoolsCombo) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  document.addEventListener('contextmenu', blockContextMenu, true);
  document.addEventListener('dragstart', blockDrag, true);
  document.addEventListener('keydown', blockInspectKeys, true);

  return () => {
    document.removeEventListener('contextmenu', blockContextMenu, true);
    document.removeEventListener('dragstart', blockDrag, true);
    document.removeEventListener('keydown', blockInspectKeys, true);
  };
}
