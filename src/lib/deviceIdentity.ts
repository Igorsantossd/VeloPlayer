import { getNativeDeviceIdentity } from './nativePlayer';
import { normalizeMacInput } from './validators';

const DEVICE_MAC_KEY = 'veloplayer_device_mac_v1';
const DEVICE_KEY_KEY = 'veloplayer_device_key_v1';
const DEVICE_PERSISTENT_KEY = 'veloplayer_device_persistent_v1';
const DEVICE_SOURCE_KEY = 'veloplayer_device_source_v1';
const DEVICE_RECOVERED_KEY = 'veloplayer_device_recovered_v1';

export type DeviceIdentitySource = 'hardware_mac' | 'android_id' | 'fingerprint' | 'local' | 'recovered';

export interface DeviceIdentity {
  macAddress: string;
  deviceKey: string;
  isPersistent?: boolean;
  source?: DeviceIdentitySource;
  osVersion?: string;
  deviceModel?: string;
}

function persistDeviceIdentityCache(identity: DeviceIdentity) {
  try {
    localStorage.setItem(DEVICE_MAC_KEY, identity.macAddress);
    localStorage.setItem(DEVICE_KEY_KEY, identity.deviceKey);
    localStorage.setItem(DEVICE_PERSISTENT_KEY, identity.isPersistent ? '1' : '0');
    if (identity.source) {
      localStorage.setItem(DEVICE_SOURCE_KEY, identity.source);
    }
  } catch {
    // Ignore restricted WebView storage errors
  }
}

export function getStoredRecoveredDeviceIdentity(): DeviceIdentity | null {
  try {
    if (localStorage.getItem(DEVICE_RECOVERED_KEY) !== '1') return null;
    const mac = (localStorage.getItem(DEVICE_MAC_KEY) ?? '').trim().toUpperCase();
    const key = (localStorage.getItem(DEVICE_KEY_KEY) ?? '').trim().toUpperCase();
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac) || key.length < 4) {
      return null;
    }
    return {
      macAddress: mac,
      deviceKey: key,
      isPersistent: true,
      source: 'recovered',
    };
  } catch {
    return null;
  }
}

export function persistRecoveredDeviceIdentity(identity: {
  macAddress: string;
  deviceKey: string;
  osVersion?: string;
  deviceModel?: string;
}): DeviceIdentity {
  const normalizedMac = normalizeMacInput(identity.macAddress);
  const normalizedKey = identity.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const recovered: DeviceIdentity = {
    macAddress: normalizedMac,
    deviceKey: normalizedKey,
    isPersistent: true,
    source: 'recovered',
    osVersion: identity.osVersion,
    deviceModel: identity.deviceModel,
  };
  persistDeviceIdentityCache(recovered);
  try {
    localStorage.setItem(DEVICE_RECOVERED_KEY, '1');
  } catch {
    // Ignore restricted WebView storage errors
  }
  return recovered;
}

function buildDeterministicBrowserIdentity(): DeviceIdentity {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const scr = typeof screen !== 'undefined' ? screen : null;
  const tz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      return '';
    }
  })();
  const fingerprintParts = [
    nav?.userAgent || 'unknown-ua',
    nav?.platform || '',
    nav?.language || '',
    String(nav?.hardwareConcurrency || 0),
    String(scr?.width || 0),
    String(scr?.height || 0),
    String(scr?.colorDepth || 0),
    tz,
  ].join('|');

  const hex = sha256FallbackHex(new TextEncoder().encode(`veloplayer:fp:${fingerprintParts}`));
  const b0 = ((parseInt(hex.slice(0, 2), 16) & 0xfe) | 0x02).toString(16).padStart(2, '0');
  const macAddress = [
    b0,
    hex.slice(2, 4),
    hex.slice(4, 6),
    hex.slice(6, 8),
    hex.slice(8, 10),
    hex.slice(10, 12),
  ]
    .join(':')
    .toUpperCase();

  const keyNum = (parseInt(hex.slice(12, 20), 16) % 900000) + 100000;
  const deviceKey = String(keyNum).padStart(6, '0');

  return {
    macAddress,
    deviceKey,
    isPersistent: false,
    source: 'fingerprint',
  };
}

export function getOrCreateDeviceIdentity(): DeviceIdentity {
  try {
    let mac = localStorage.getItem(DEVICE_MAC_KEY);
    let key = localStorage.getItem(DEVICE_KEY_KEY);
    const isPersistent = localStorage.getItem(DEVICE_PERSISTENT_KEY) === '1';
    const rawSource = localStorage.getItem(DEVICE_SOURCE_KEY) as DeviceIdentitySource | null;

    if (!mac || mac.length !== 17 || !key || key.length < 4) {
      const fp = buildDeterministicBrowserIdentity();
      if (!mac || mac.length !== 17) {
        mac = fp.macAddress;
        localStorage.setItem(DEVICE_MAC_KEY, mac);
      }
      if (!key || key.length < 4) {
        key = fp.deviceKey;
        localStorage.setItem(DEVICE_KEY_KEY, key);
      }
      if (!rawSource) {
        localStorage.setItem(DEVICE_SOURCE_KEY, 'fingerprint');
      }
    }

    return {
      macAddress: mac,
      deviceKey: key,
      isPersistent,
      source: rawSource ?? 'fingerprint',
    };
  } catch {
    return buildDeterministicBrowserIdentity();
  }
}

export async function resolvePersistentDeviceIdentity(): Promise<DeviceIdentity | null> {
  const recovered = getStoredRecoveredDeviceIdentity();
  const nativeId = await getNativeDeviceIdentity();
  if (recovered) {
    return {
      ...recovered,
      osVersion: nativeId?.osVersion,
      deviceModel: nativeId?.deviceModel,
    };
  }
  if (!nativeId) return null;
  const resolved: DeviceIdentity = {
    macAddress: nativeId.macAddress,
    deviceKey: nativeId.deviceKey,
    isPersistent: nativeId.persistent,
    source: nativeId.source,
    osVersion: nativeId.osVersion,
    deviceModel: nativeId.deviceModel,
  };
  persistDeviceIdentityCache(resolved);
  return resolved;
}

// Pure-JS SHA-256 (FIPS 180-4) fallback for WebViews where crypto.subtle is unavailable (e.g. http://)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, shift: number): number {
  return (value >>> shift) | (value << (32 - shift));
}

export function sha256FallbackHex(bytes: Uint8Array): string {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeDeviceLookupHash(
  macAddress: string,
  deviceKey: string,
): Promise<string> {
  const normalizedMac = normalizeMacInput(macAddress);
  const normalizedKey = deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const input = `${normalizedMac}:${normalizedKey}`;
  const data = new TextEncoder().encode(input);

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    try {
      const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback below for restricted WebViews
    }
  }

  return sha256FallbackHex(data);
}

export async function computeIpLookupHash(ip: string): Promise<string> {
  const normalizedIp = ip.trim().toLowerCase().replace(/\s+/g, '');
  const data = new TextEncoder().encode(`vp-ip:${normalizedIp}`);

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    try {
      const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback below for restricted WebViews
    }
  }

  return sha256FallbackHex(data);
}
