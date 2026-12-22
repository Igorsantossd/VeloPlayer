import { generateDeviceKey, generateMacAddress } from './validators';

const DEVICE_MAC_KEY = 'veloplayer_device_mac_v1';
const DEVICE_KEY_KEY = 'veloplayer_device_key_v1';

export interface DeviceIdentity {
  macAddress: string;
  deviceKey: string;
}

/**
 * Retrieves or creates a persistent, unique device identifier formatted as a MAC address.
 * Modern Android (10+) and browsers block access to the physical Wi-Fi MAC for privacy,
 * so this locally administered identifier stays stable per installation.
 */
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
