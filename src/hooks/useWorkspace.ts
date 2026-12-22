import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { computeDeviceLookupHash } from '../lib/deviceIdentity';
import {
  DEFAULT_BRANDING,
  SCHEMA_LIMITS,
  SCHEMA_PATTERNS,
  type AccentKey,
  type ClientDevice,
  type DeviceStatus,
  type SavedPlaylist,
  type ServerProfile,
  type ServerStatus,
  type WorkspaceBranding,
} from '../types';
import {
  addDaysToIso,
  generateDocId,
  getTodayIso,
  isValidBackdropUrl,
  isValidHttpUrl,
  isValidOptionalHttpUrl,
  normalizeMacInput,
} from '../lib/validators';

export interface BrandingDraft {
  appName: string;
  tagline: string;
  logoUrl: string;
  backdropUrl: string;
  accentColor: AccentKey;
  supportContact: string;
  disclaimerText: string;
}

export interface ServerDraft {
  name: string;
  dnsUrl: string;
  notes: string;
  status: ServerStatus;
}

export interface DeviceDraft {
  macAddress: string;
  clientName: string;
  deviceKey: string;
  serverId: string;
  playlistUrl: string;
  status: DeviceStatus;
  expiresAt: string;
  notes: string;
}

export interface PlaylistDraft {
  name: string;
  url: string;
  description: string;
}

function buildDeviceConfigPayload(
  ownerId: string,
  branding: Pick<
    WorkspaceBranding,
    | 'appName'
    | 'tagline'
    | 'logoUrl'
    | 'backdropUrl'
    | 'accentColor'
    | 'supportContact'
    | 'disclaimerText'
  >,
  serverDns: string,
  playlistUrl: string,
  status: DeviceStatus,
  expiresAt: string,
) {
  return {
    ownerId,
    appName: branding.appName,
    tagline: branding.tagline,
    logoUrl: branding.logoUrl,
    backdropUrl: branding.backdropUrl,
    accentColor: branding.accentColor,
    supportContact: branding.supportContact,
    disclaimerText: branding.disclaimerText,
    serverDns,
    playlistUrl,
    status,
    expiresAt,
    updatedAt: serverTimestamp(),
  };
}

export function useWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [branding, setBranding] = useState<WorkspaceBranding | null>(null);
  const [servers, setServers] = useState<ServerProfile[]>([]);
  const [devices, setDevices] = useState<ClientDevice[]>([]);
  const [playlists, setPlaylists] = useState<SavedPlaylist[]>([]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setBranding(null);
        setServers([]);
        setDevices([]);
        setPlaylists([]);
        setLoadingData(false);
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;
  const emailVerified = user?.emailVerified ?? false;

  useEffect(() => {
    if (!authReady || !uid || !emailVerified) return;

    let cancelled = false;
    setLoadingData(true);

    const workspacePath = `workspaces/${uid}`;
    const workspaceRef = doc(db, 'workspaces', uid);

    (async () => {
      try {
        const snap = await getDoc(workspaceRef);
        if (cancelled) return;
        if (snap.exists()) {
          setBranding(snap.data() as WorkspaceBranding);
        } else {
          setBranding({
            ownerId: uid,
            ...DEFAULT_BRANDING,
          });
        }
      } catch (error) {
        if (!cancelled) {
          handleFirestoreError(error, OperationType.GET, workspacePath);
        }
      }
    })();

    const serversPath = `workspaces/${uid}/servers`;
    const serversQuery = query(
      collection(db, serversPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const unsubServers = onSnapshot(
      serversQuery,
      (snapshot) => {
        const list: ServerProfile[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ServerProfile, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setServers(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, serversPath),
    );

    const devicesPath = `workspaces/${uid}/devices`;
    const devicesQuery = query(
      collection(db, devicesPath),
      where('ownerId', '==', uid),
      limit(200),
    );
    const unsubDevices = onSnapshot(
      devicesQuery,
      (snapshot) => {
        const list: ClientDevice[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ClientDevice, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.clientName.localeCompare(b.clientName, 'pt-BR'));
        setDevices(list);
        setLoadingData(false);
      },
      (error) => {
        setLoadingData(false);
        handleFirestoreError(error, OperationType.LIST, devicesPath);
      },
    );

    const playlistsPath = `workspaces/${uid}/playlists`;
    const playlistsQuery = query(
      collection(db, playlistsPath),
      where('ownerId', '==', uid),
      limit(100),
    );
    const unsubPlaylists = onSnapshot(
      playlistsQuery,
      (snapshot) => {
        const list: SavedPlaylist[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<SavedPlaylist, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        setPlaylists(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, playlistsPath),
    );

    return () => {
      cancelled = true;
      unsubServers();
      unsubDevices();
      unsubPlaylists();
    };
  }, [authReady, uid, emailVerified]);

  const effectiveBranding: WorkspaceBranding = branding ?? {
    ownerId: uid ?? 'local',
    ...DEFAULT_BRANDING,
  };

  const saveBranding = useCallback(
    async (draft: BrandingDraft) => {
      if (!uid) throw new Error('Faça login para salvar a marca.');
      const appName = draft.appName.trim().slice(0, SCHEMA_LIMITS.APP_NAME_MAX);
      if (!appName) throw new Error('O nome do aplicativo é obrigatório.');
      const logoUrl = draft.logoUrl.trim();
      if (!isValidOptionalHttpUrl(logoUrl, SCHEMA_LIMITS.LOGO_URL_MAX)) {
        throw new Error('A URL da logo deve começar com http:// ou https:// (ou ficar vazia).');
      }
      const backdropUrl = draft.backdropUrl.trim();
      if (!isValidBackdropUrl(backdropUrl)) {
        throw new Error('A imagem de fundo deve ser um preset ou URL http(s):// válida.');
      }

      const path = `workspaces/${uid}`;
      const ref = doc(db, 'workspaces', uid);
      try {
        const existing = await getDoc(ref);
        const payload = {
          appName,
          tagline: draft.tagline.trim().slice(0, SCHEMA_LIMITS.TAGLINE_MAX),
          logoUrl,
          backdropUrl,
          accentColor: draft.accentColor,
          supportContact: draft.supportContact.trim().slice(0, SCHEMA_LIMITS.SUPPORT_CONTACT_MAX),
          disclaimerText: draft.disclaimerText.trim().slice(0, SCHEMA_LIMITS.DISCLAIMER_MAX),
          updatedAt: serverTimestamp(),
        };

        const batch = writeBatch(db);
        if (existing.exists()) {
          batch.update(ref, payload);
        } else {
          batch.set(ref, {
            ownerId: uid,
            ...payload,
            createdAt: serverTimestamp(),
          });
        }

        // Push updated white-label branding to every registered device sync doc
        for (const device of devices.slice(0, 200)) {
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              payload,
              device.serverDnsSnapshot,
              device.playlistUrl,
              device.status,
              device.expiresAt,
            ),
          );
        }

        await batch.commit();

        setBranding((prev) => ({
          ownerId: uid,
          appName: payload.appName,
          tagline: payload.tagline,
          logoUrl: payload.logoUrl,
          backdropUrl: payload.backdropUrl,
          accentColor: payload.accentColor,
          supportContact: payload.supportContact,
          disclaimerText: payload.disclaimerText,
          createdAt: prev?.createdAt,
          updatedAt: prev?.updatedAt,
        }));
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [uid, devices],
  );

  const createServer = useCallback(
    async (draft: ServerDraft) => {
      if (!uid) throw new Error('Faça login para cadastrar servidores.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.SERVER_NAME_MAX);
      const dnsUrl = draft.dnsUrl.trim().replace(/\/+$/, '');
      if (!name) throw new Error('Informe um nome para o servidor.');
      if (!isValidHttpUrl(dnsUrl) || dnsUrl.length > SCHEMA_LIMITS.DNS_URL_MAX) {
        throw new Error('Informe uma URL de DNS válida (http:// ou https://).');
      }

      const id = generateDocId('srv');
      const path = `workspaces/${uid}/servers/${id}`;
      try {
        await setDoc(doc(db, 'workspaces', uid, 'servers', id), {
          ownerId: uid,
          name,
          dnsUrl,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          status: draft.status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid],
  );

  const updateServer = useCallback(
    async (serverId: string, draft: ServerDraft, syncLinkedDevices: boolean) => {
      if (!uid) throw new Error('Faça login para editar servidores.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.SERVER_NAME_MAX);
      const dnsUrl = draft.dnsUrl.trim().replace(/\/+$/, '');
      if (!name) throw new Error('Informe um nome para o servidor.');
      if (!isValidHttpUrl(dnsUrl) || dnsUrl.length > SCHEMA_LIMITS.DNS_URL_MAX) {
        throw new Error('Informe uma URL de DNS válida (http:// ou https://).');
      }

      const path = `workspaces/${uid}/servers/${serverId}`;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'servers', serverId), {
          name,
          dnsUrl,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          status: draft.status,
          updatedAt: serverTimestamp(),
        });

        let updatedCount = 0;
        if (syncLinkedDevices) {
          const linked = devices.filter((d) => d.serverId === serverId);
          for (const device of linked) {
            if (device.serverDnsSnapshot !== dnsUrl) {
              batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
                serverDnsSnapshot: dnsUrl,
                updatedAt: serverTimestamp(),
              });
              const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
              batch.set(
                doc(db, 'deviceConfigs', hash),
                buildDeviceConfigPayload(
                  uid,
                  effectiveBranding,
                  dnsUrl,
                  device.playlistUrl,
                  device.status,
                  device.expiresAt,
                ),
              );
              updatedCount += 1;
            }
          }
        }
        await batch.commit();
        return updatedCount;
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const deleteServer = useCallback(
    async (serverId: string) => {
      if (!uid) throw new Error('Faça login para remover servidores.');
      const path = `workspaces/${uid}/servers/${serverId}`;
      try {
        const batch = writeBatch(db);
        const linked = devices.filter((d) => d.serverId === serverId);
        for (const device of linked) {
          batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
            serverId: '',
            serverDnsSnapshot: '',
            updatedAt: serverTimestamp(),
          });
          const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
          batch.set(
            doc(db, 'deviceConfigs', hash),
            buildDeviceConfigPayload(
              uid,
              effectiveBranding,
              '',
              device.playlistUrl,
              device.status,
              device.expiresAt,
            ),
          );
        }
        batch.delete(doc(db, 'workspaces', uid, 'servers', serverId));
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid, devices, effectiveBranding],
  );

  const createDevice = useCallback(
    async (draft: DeviceDraft) => {
      if (!uid) throw new Error('Faça login para cadastrar dispositivos.');
      const macAddress = normalizeMacInput(draft.macAddress);
      if (!SCHEMA_PATTERNS.MAC.test(macAddress)) {
        throw new Error('MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.');
      }
      const clientName = draft.clientName.trim().slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX);
      if (!clientName) throw new Error('Informe o nome ou identificação do cliente.');
      const deviceKey = draft.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (deviceKey.length < 4 || deviceKey.length > SCHEMA_LIMITS.DEVICE_KEY_MAX) {
        throw new Error('A chave do dispositivo deve ter entre 4 e 20 caracteres.');
      }
      if (!SCHEMA_PATTERNS.DATE_ISO.test(draft.expiresAt)) {
        throw new Error('Data de vencimento inválida.');
      }
      const playlistUrl = draft.playlistUrl.trim();
      if (!isValidOptionalHttpUrl(playlistUrl, SCHEMA_LIMITS.PLAYLIST_URL_MAX)) {
        throw new Error('A URL da lista deve começar com http:// ou https:// (ou ficar vazia).');
      }

      const server = servers.find((s) => s.id === draft.serverId);
      const serverId = server ? server.id : '';
      const serverDnsSnapshot = server ? server.dnsUrl : '';

      const id = generateDocId('dev');
      const path = `workspaces/${uid}/devices/${id}`;
      try {
        const hash = await computeDeviceLookupHash(macAddress, deviceKey);
        const batch = writeBatch(db);
        batch.set(doc(db, 'workspaces', uid, 'devices', id), {
          ownerId: uid,
          macAddress,
          clientName,
          deviceKey,
          serverId,
          serverDnsSnapshot,
          playlistUrl,
          status: draft.status,
          expiresAt: draft.expiresAt,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(
          doc(db, 'deviceConfigs', hash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            serverDnsSnapshot,
            playlistUrl,
            draft.status,
            draft.expiresAt,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid, servers, effectiveBranding],
  );

  const updateDevice = useCallback(
    async (deviceId: string, draft: DeviceDraft) => {
      if (!uid) throw new Error('Faça login para editar dispositivos.');
      const macAddress = normalizeMacInput(draft.macAddress);
      if (!SCHEMA_PATTERNS.MAC.test(macAddress)) {
        throw new Error('MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.');
      }
      const clientName = draft.clientName.trim().slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX);
      if (!clientName) throw new Error('Informe o nome ou identificação do cliente.');
      const deviceKey = draft.deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (deviceKey.length < 4 || deviceKey.length > SCHEMA_LIMITS.DEVICE_KEY_MAX) {
        throw new Error('A chave do dispositivo deve ter entre 4 e 20 caracteres.');
      }
      if (!SCHEMA_PATTERNS.DATE_ISO.test(draft.expiresAt)) {
        throw new Error('Data de vencimento inválida.');
      }
      const playlistUrl = draft.playlistUrl.trim();
      if (!isValidOptionalHttpUrl(playlistUrl, SCHEMA_LIMITS.PLAYLIST_URL_MAX)) {
        throw new Error('A URL da lista deve começar com http:// ou https:// (ou ficar vazia).');
      }

      const server = servers.find((s) => s.id === draft.serverId);
      const serverId = server ? server.id : '';
      const serverDnsSnapshot = server ? server.dnsUrl : '';
      const previous = devices.find((d) => d.id === deviceId);

      const path = `workspaces/${uid}/devices/${deviceId}`;
      try {
        const nextHash = await computeDeviceLookupHash(macAddress, deviceKey);
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'devices', deviceId), {
          macAddress,
          clientName,
          deviceKey,
          serverId,
          serverDnsSnapshot,
          playlistUrl,
          status: draft.status,
          expiresAt: draft.expiresAt,
          notes: draft.notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
        if (previous) {
          const prevHash = await computeDeviceLookupHash(previous.macAddress, previous.deviceKey);
          if (prevHash !== nextHash) {
            batch.delete(doc(db, 'deviceConfigs', prevHash));
          }
        }
        batch.set(
          doc(db, 'deviceConfigs', nextHash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            serverDnsSnapshot,
            playlistUrl,
            draft.status,
            draft.expiresAt,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, servers, devices, effectiveBranding],
  );

  const renewDevice = useCallback(
    async (device: ClientDevice, daysToAdd: number) => {
      if (!uid) throw new Error('Faça login para renovar dispositivos.');
      const today = getTodayIso();
      const base = device.expiresAt > today ? device.expiresAt : today;
      const nextExpiry = addDaysToIso(base, daysToAdd);
      const path = `workspaces/${uid}/devices/${device.id}`;
      try {
        const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
          expiresAt: nextExpiry,
          status: 'active',
          updatedAt: serverTimestamp(),
        });
        batch.set(
          doc(db, 'deviceConfigs', hash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            device.serverDnsSnapshot,
            device.playlistUrl,
            'active',
            nextExpiry,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, effectiveBranding],
  );

  const toggleDeviceStatus = useCallback(
    async (device: ClientDevice) => {
      if (!uid) throw new Error('Faça login para alterar o status.');
      const nextStatus: DeviceStatus = device.status === 'active' ? 'suspended' : 'active';
      const path = `workspaces/${uid}/devices/${device.id}`;
      try {
        const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', uid, 'devices', device.id), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
        batch.set(
          doc(db, 'deviceConfigs', hash),
          buildDeviceConfigPayload(
            uid,
            effectiveBranding,
            device.serverDnsSnapshot,
            device.playlistUrl,
            nextStatus,
            device.expiresAt,
          ),
        );
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid, effectiveBranding],
  );

  const deleteDevice = useCallback(
    async (deviceId: string) => {
      if (!uid) throw new Error('Faça login para remover dispositivos.');
      const path = `workspaces/${uid}/devices/${deviceId}`;
      try {
        const target = devices.find((d) => d.id === deviceId);
        const batch = writeBatch(db);
        batch.delete(doc(db, 'workspaces', uid, 'devices', deviceId));
        if (target) {
          const hash = await computeDeviceLookupHash(target.macAddress, target.deviceKey);
          batch.delete(doc(db, 'deviceConfigs', hash));
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid, devices],
  );

  const createPlaylist = useCallback(
    async (draft: PlaylistDraft) => {
      if (!uid) throw new Error('Faça login para salvar playlists.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.PLAYLIST_NAME_MAX);
      const url = draft.url.trim();
      if (!name) throw new Error('Informe um nome para a playlist.');
      if (!isValidHttpUrl(url) || url.length > SCHEMA_LIMITS.PLAYLIST_URL_MAX) {
        throw new Error('Informe uma URL válida começando com http:// ou https://.');
      }

      const id = generateDocId('pls');
      const path = `workspaces/${uid}/playlists/${id}`;
      try {
        await setDoc(doc(db, 'workspaces', uid, 'playlists', id), {
          ownerId: uid,
          name,
          url,
          description: draft.description.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [uid],
  );

  const updatePlaylist = useCallback(
    async (playlistId: string, draft: PlaylistDraft) => {
      if (!uid) throw new Error('Faça login para editar playlists.');
      const name = draft.name.trim().slice(0, SCHEMA_LIMITS.PLAYLIST_NAME_MAX);
      const url = draft.url.trim();
      if (!name) throw new Error('Informe um nome para a playlist.');
      if (!isValidHttpUrl(url) || url.length > SCHEMA_LIMITS.PLAYLIST_URL_MAX) {
        throw new Error('Informe uma URL válida começando com http:// ou https://.');
      }

      const path = `workspaces/${uid}/playlists/${playlistId}`;
      try {
        await updateDoc(doc(db, 'workspaces', uid, 'playlists', playlistId), {
          name,
          url,
          description: draft.description.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [uid],
  );

  const deletePlaylist = useCallback(
    async (playlistId: string) => {
      if (!uid) throw new Error('Faça login para remover playlists.');
      const path = `workspaces/${uid}/playlists/${playlistId}`;
      try {
        await deleteDoc(doc(db, 'workspaces', uid, 'playlists', playlistId));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [uid],
  );

  return {
    authReady,
    user,
    emailVerified,
    loadingData,
    branding: effectiveBranding,
    servers,
    devices,
    playlists,
    saveBranding,
    createServer,
    updateServer,
    deleteServer,
    createDevice,
    updateDevice,
    renewDevice,
    toggleDeviceStatus,
    deleteDevice,
    createPlaylist,
    updatePlaylist,
    deletePlaylist,
  };
}
