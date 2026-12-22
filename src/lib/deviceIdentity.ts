import { generateDeviceKey, generateMacAddress, normalizeMacInput } from './validators';

const DEVICE_MAC_KEY = 'veloplayer_device_mac_v1';
const DEVICE_KEY_KEY = 'veloplayer_device_key_v1';

export interface DeviceIdentity {
  macAddress: string;
  deviceKey: string;
}

export function getOrCreateDeviceIdentity(): DeviceIdentity {
  try {
    let mac = localStorage.getItem(DEVICE_MAC_KEY);
    let key = localStorage.getItem(DEVICE_KEY_KEY);

    if (!mac || mac.length !== 17) {
      mac = generateMacAddress();
      localStorage.setItem(DEVICE_MAC_KEY, mac);
    }

    if (!key || key.length < 4) {
      key = generateDeviceKey();
      localStorage.setItem(DEVICE_KEY_KEY, key);
    }

    return { macAddress: mac, deviceKey: key };
  } catch {
    return {
      macAddress: generateMacAddress(),
      deviceKey: generateDeviceKey(),
    };
  }
}

export async function computeDeviceLookupHash(
  macAddress: string,
  deviceKey: string,
): Promise<string> {
  const normalizedMac = normalizeMacInput(macAddress);
  const normalizedKey = deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const input = `${normalizedMac}:${normalizedKey}`;
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
