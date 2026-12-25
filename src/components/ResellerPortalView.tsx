import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Briefcase,
  Check,
  Copy,
  LogOut,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldBan,
  Trash2,
  Tv,
  Wallet,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { computeDeviceLookupHash } from '../lib/deviceIdentity';
import { fetchDevicesPresence, isPresenceOnline } from '../lib/deviceSync';
import {
  ACCENT_PRESETS,
  DEFAULT_BRANDING,
  SCHEMA_LIMITS,
  SCHEMA_PATTERNS,
  type AccentKey,
  type ClientDevice,
  type DevicePresenceRecord,
  type DeviceStatus,
  type ResellerMemberRecord,
  type ResellerRecord,
} from '../types';
import {
  addDaysToIso,
  formatIsoPtBr,
  generateDocId,
  getDeviceState,
  getTodayIso,
  normalizeMacInput,
  sanitizeQuotaMessage,
} from '../lib/validators';
import { BrandLogo } from './BrandLogo';

interface ResellerPortalViewProps {
  member: ResellerMemberRecord;
  userEmail: string;
  onLogout: () => Promise<void>;
}

interface PublicOfferSnapshot {
  appName: string;
  accentColor: AccentKey;
  supportContact: string;
  pixEnabled: boolean;
  pixPlanTitle: string;
  pixMonthlyPriceCents: number;
  pixMonthlyDays: number;
  pixApiBaseUrl: string;
  firstAccessBackdropUrl?: string;
  christianThemeEnabled?: boolean;
}

const STATE_META = {
  active: { label: 'Ativo', className: 'text-emerald-400' },
  expiring: { label: 'Expirando', className: 'text-amber-400' },
  expired: { label: 'Expirado', className: 'text-rose-400' },
  suspended: { label: 'Suspenso', className: 'text-slate-400' },
} as const;

type DeviceFilter = 'all' | 'active' | 'expiring' | 'expired' | 'suspended';

export function ResellerPortalView({ member, userEmail, onLogout }: ResellerPortalViewProps) {
  const [reseller, setReseller] = useState<ResellerRecord | null>(null);
  const [offer, setOffer] = useState<PublicOfferSnapshot | null>(null);
  const [devices, setDevices] = useState<ClientDevice[]>([]);
  const [presenceMap, setPresenceMap] = useState<Map<string, DevicePresenceRecord>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [loadingPresence, setLoadingPresence] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<DeviceFilter>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ClientDevice | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [macAddress, setMacAddress] = useState('');
  const [deviceKey, setDeviceKey] = useState('');
  const [clientName, setClientName] = useState('');
  const [status, setStatus] = useState<DeviceStatus>('active');
  const [notes, setNotes] = useState('');

  // Delete confirmation modal (strict non-refundable warning)
  const [pendingDelete, setPendingDelete] = useState<ClientDevice | null>(null);
  const [deleting, setDeleting] = useState(false);

  const accentKey: AccentKey = offer?.accentColor ?? 'sky';
  const accent = ACCENT_PRESETS[accentKey] ?? ACCENT_PRESETS.sky;
  const appName = offer?.appName || 'VeloPlayer';

  useEffect(() => {
    document.title = `${appName} — Portal do Revendedor`;
    const root = document.documentElement;
    root.style.setProperty('--accent-500', accent.primary);
    root.style.setProperty('--accent-400', accent.text);
    root.style.setProperty('--accent-soft', accent.soft);
    root.style.setProperty('--accent-border', accent.border);
  }, [appName, accent]);

  const isAccessBlocked = !member.active || (reseller !== null && reseller.status === 'paused');

  useEffect(() => {
    let active = true;
    const resellerPath = `workspaces/${member.ownerId}/resellers/${member.resellerId}`;

    void (async () => {
      try {
        const oSnap = await getDoc(doc(db, 'publicPixOffers', member.ownerId));
        if (active && oSnap.exists()) {
          setOffer(oSnap.data() as PublicOfferSnapshot);
        }
      } catch {
        // Non-fatal
      }
      if (!member.active && active) {
        setLoading(false);
      }
    })();

    if (!member.active) {
      return () => {
        active = false;
      };
    }

    const unsubReseller = onSnapshot(
      doc(db, resellerPath),
      (snap) => {
        if (!active) return;
        if (snap.exists()) {
          setReseller({ ...(snap.data() as Omit<ResellerRecord, 'id'>), id: snap.id });
        }
      },
      () => {
        // Non-fatal if paused/revoked
      },
    );

    const devicesPath = `workspaces/${member.ownerId}/devices`;
    const q = query(
      collection(db, devicesPath),
      where('resellerId', '==', member.resellerId),
      limit(250),
    );
    const unsubDevices = onSnapshot(
      q,
      (snapshot) => {
        const list: ClientDevice[] = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<ClientDevice, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.clientName.localeCompare(b.clientName, 'pt-BR'));
        setDevices(list);
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        setErrorMsg(sanitizeQuotaMessage(error));
        handleFirestoreError(error, OperationType.LIST, devicesPath);
      },
    );

    return () => {
      active = false;
      unsubReseller();
      unsubDevices();
    };
  }, [member.ownerId, member.resellerId, member.active]);

  const refreshPresence = useCallback(async () => {
    if (!member.active || devices.length === 0) {
      setPresenceMap(new Map());
      return;
    }
    setLoadingPresence(true);
    try {
      const next = await fetchDevicesPresence(devices);
      setPresenceMap(next);
    } finally {
      setLoadingPresence(false);
    }
  }, [member.active, devices]);

  useEffect(() => {
    if (!member.active || devices.length === 0) return;
    void refreshPresence();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshPresence();
      }
    }, 20000);
    const onFocusOrVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshPresence();
      }
    };
    document.addEventListener('visibilitychange', onFocusOrVis);
    window.addEventListener('focus', onFocusOrVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocusOrVis);
      window.removeEventListener('focus', onFocusOrVis);
    };
  }, [member.active, devices, refreshPresence]);

  const creditsBalance = reseller?.creditsBalance ?? 0;
  const creditsUsed = reseller?.creditsUsed ?? 0;
  const creditsDeletedLost = reseller?.creditsDeletedLost ?? 0;
  const hasCredit = creditsBalance >= 1;

  const stats = useMemo(() => {
    let activeCount = 0;
    let onlineCount = 0;
    for (const d of devices) {
      if (getDeviceState(d) === 'active') activeCount += 1;
      if (isPresenceOnline(presenceMap.get(d.id))) onlineCount += 1;
    }
    return { total: devices.length, active: activeCount, online: onlineCount };
  }, [devices, presenceMap]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (filter !== 'all' && getDeviceState(d) !== filter) return false;
      if (!q) return true;
      return (
        d.clientName.toLowerCase().includes(q) ||
        d.macAddress.toLowerCase().includes(q) ||
        d.deviceKey.toLowerCase().includes(q)
      );
    });
  }, [devices, search, filter]);

  const showNotice = (msg: string) => {
    setFeedback(msg);
    setErrorMsg('');
    window.setTimeout(() => setFeedback((prev) => (prev === msg ? '' : prev)), 4000);
  };

  const openCreate = () => {
    setEditing(null);
    setMacAddress('');
    setDeviceKey('');
    setClientName('');
    setStatus('active');
    setNotes('');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (device: ClientDevice) => {
    setEditing(device);
    setMacAddress(device.macAddress);
    setDeviceKey(device.deviceKey);
    setClientName(device.clientName);
    setStatus(device.status);
    setNotes(device.notes);
    setFormError('');
    setModalOpen(true);
  };

  const buildResellerDeviceConfig = (nextStatus: DeviceStatus, nextExpiry: string) => ({
    ownerId: member.ownerId,
    appName: (offer?.appName || DEFAULT_BRANDING.appName).slice(0, SCHEMA_LIMITS.APP_NAME_MAX),
    tagline: DEFAULT_BRANDING.tagline,
    logoUrl: '',
    backdropUrl: '',
    firstAccessBackdropUrl: offer?.firstAccessBackdropUrl ?? '',
    accentColor: offer?.accentColor ?? 'sky',
    supportContact: offer?.supportContact ?? '',
    disclaimerText: DEFAULT_BRANDING.disclaimerText,
    serverDns: '',
    branchId: '',
    resellerId: member.resellerId,
    playlistUrl: '',
    epgUrl: '',
    status: nextStatus,
    expiresAt: nextExpiry,
    layoutTheme: 'hub',
    announcementTitle: '',
    announcementBody: '',
    announcementActive: false,
    latestVersionCode: 1,
    latestVersionName: '1.0.0',
    apkDownloadUrl: '',
    updateNotes: '',
    updateMandatory: false,
    updateActive: false,
    pixEnabled: Boolean(offer?.pixEnabled),
    pixPlanTitle: offer?.pixPlanTitle || 'Pacote Mensal',
    pixMonthlyPriceCents: offer?.pixMonthlyPriceCents || 3000,
    pixMonthlyDays: offer?.pixMonthlyDays || 30,
    pixApiBaseUrl: offer?.pixApiBaseUrl || '',
    christianThemeEnabled: Boolean(offer?.christianThemeEnabled),
    updatedAt: serverTimestamp(),
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setErrorMsg('');

    const cleanName = clientName.trim().slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX);
    if (!cleanName) {
      setFormError('Informe o nome do cliente.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        const devicePath = `workspaces/${member.ownerId}/devices/${editing.id}`;
        const batch = writeBatch(db);
        batch.update(doc(db, devicePath), {
          clientName: cleanName,
          status,
          notes: notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
        const hash = await computeDeviceLookupHash(editing.macAddress, editing.deviceKey);
        const cfgRef = doc(db, 'deviceConfigs', hash);
        const cfgSnap = await getDoc(cfgRef);
        if (cfgSnap.exists() && cfgSnap.data()?.resellerId === member.resellerId) {
          batch.update(cfgRef, {
            status,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        showNotice('Dispositivo atualizado.');
      } else {
        if (!hasCredit) {
          throw new Error('Saldo insuficiente na carteira. Solicite novos créditos ao administrador.');
        }
        const normMac = normalizeMacInput(macAddress);
        if (!SCHEMA_PATTERNS.MAC.test(normMac)) {
          throw new Error('MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.');
        }
        const cleanKey = deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
        if (cleanKey.length < 4 || cleanKey.length > SCHEMA_LIMITS.DEVICE_KEY_MAX) {
          throw new Error('A chave deve ter entre 4 e 20 caracteres.');
        }

        const expiryIso = addDaysToIso(getTodayIso(), 30);
        const id = generateDocId('dev');
        const hash = await computeDeviceLookupHash(normMac, cleanKey);
        const resellerRef = doc(db, 'workspaces', member.ownerId, 'resellers', member.resellerId);

        // Atomic batch: debit 1 credit from wallet (non-refundable!) + create device + deviceConfig
        const batch = writeBatch(db);
        batch.update(resellerRef, {
          creditsBalance: creditsBalance - 1,
          creditsUsed: creditsUsed + 1,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'workspaces', member.ownerId, 'devices', id), {
          ownerId: member.ownerId,
          macAddress: normMac,
          clientName: cleanName,
          deviceKey: cleanKey,
          serverId: '',
          serverDnsSnapshot: '',
          branchId: '',
          resellerId: member.resellerId,
          playlistUrl: '',
          status,
          expiresAt: expiryIso,
          notes: notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'deviceConfigs', hash), buildResellerDeviceConfig(status, expiryIso));
        await batch.commit();
        showNotice(
          'MAC cadastrado e 1 crédito debitado da carteira. A lista será sincronizada automaticamente.',
        );
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (device: ClientDevice) => {
    setErrorMsg('');
    const nextStatus: DeviceStatus = device.status === 'active' ? 'suspended' : 'active';
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'workspaces', member.ownerId, 'devices', device.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
      const cfgRef = doc(db, 'deviceConfigs', hash);
      const cfgSnap = await getDoc(cfgRef);
      if (cfgSnap.exists() && cfgSnap.data()?.resellerId === member.resellerId) {
        batch.update(cfgRef, {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      showNotice(nextStatus === 'active' ? 'MAC reativado.' : 'MAC suspenso.');
    } catch (err) {
      setErrorMsg(sanitizeQuotaMessage(err));
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setErrorMsg('');
    try {
      const hash = await computeDeviceLookupHash(pendingDelete.macAddress, pendingDelete.deviceKey);
      const cfgRef = doc(db, 'deviceConfigs', hash);
      const presRef = doc(db, 'devicePresence', hash);
      const resellerRef = doc(db, 'workspaces', member.ownerId, 'resellers', member.resellerId);

      // STRICT NON-REFUNDABLE RULE: creditsBalance is NEVER incremented when deleting a MAC.
      // Only creditsDeletedLost audit counter is incremented.
      const batch = writeBatch(db);
      batch.delete(doc(db, 'workspaces', member.ownerId, 'devices', pendingDelete.id));
      batch.delete(cfgRef);
      batch.delete(presRef);
      batch.update(resellerRef, {
        creditsDeletedLost: creditsDeletedLost + 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      showNotice(
        'MAC excluído. Conforme regra da carteira, o crédito utilizado não foi estornado.',
      );
      setPendingDelete(null);
    } catch (err) {
      setErrorMsg(sanitizeQuotaMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const copyDevice = async (device: ClientDevice) => {
    const text = `Cliente: ${device.clientName}\nMAC: ${device.macAddress}\nChave: ${device.deviceKey}\nValidade: ${formatIsoPtBr(device.expiresAt)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(device.id);
      setTimeout(() => setCopiedId((prev) => (prev === device.id ? null : prev)), 2000);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="relative min-h-[100dvh] bg-[#03060C] text-slate-100 flex flex-col">
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none vp-canvas-grid opacity-80"
      />
      <div
        aria-hidden="true"
        className="fixed inset-0 pointer-events-none"
        style={{
          background: `radial-gradient(circle at 12% 0%, ${accent.soft}, transparent 42%), radial-gradient(circle at 86% 12%, rgba(14,165,233,0.12), transparent 44%)`,
        }}
      />

      <header className="relative z-20 pt-safe px-safe border-b border-sky-400/15 bg-[#050A14]/85 backdrop-blur-xl sticky top-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo appName={appName} accentPrimary={accent.primary} size="sm" />
            <div className="min-w-0">
              <p className="font-display text-sm sm:text-base font-bold text-white truncate">
                {reseller?.name || 'Portal do Revendedor'}
              </p>
              <p className="text-[11px] text-sky-300/80 font-mono truncate">
                @{member.username || userEmail.split('@')[0]}
                {reseller?.planNameSnapshot ? ` · ${reseller.planNameSnapshot}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#040914]/90 border border-sky-400/20">
              <Wallet className="w-4 h-4 text-sky-300" />
              <span className="font-mono text-sm font-bold text-white tabular-nums">
                {creditsBalance} cr
              </span>
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 border border-sky-400/20 hover:border-sky-400/45 rounded-xl vp-smooth cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 sm:py-7 pb-safe space-y-6">
        {isAccessBlocked ? (
          <div className="vp-glass-elevated vp-corner-frame rounded-2xl p-8 text-center max-w-lg mx-auto space-y-3 mt-10">
            <ShieldBan className="w-10 h-10 text-rose-400 mx-auto" />
            <h1 className="font-display text-xl font-bold text-white">Acesso da revenda pausado</h1>
            <p className="text-sm text-slate-300">
              Sua conta de revendedor está temporariamente suspensa. Fale com o administrador para
              reativar o acesso e liberar novos cadastros.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-sky-300/85 mb-1 flex items-center gap-1.5">
                  <Briefcase className="w-3.5 h-3.5" />
                  Carteira de Revenda
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                  Meus Dispositivos (MAC)
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void refreshPresence()}
                  disabled={loadingPresence}
                  className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#050A14]/85 border border-sky-400/20 hover:border-sky-400/45 rounded-xl disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingPresence ? 'animate-spin' : ''}`} />
                  Online ({stats.online})
                </button>
                <button
                  type="button"
                  onClick={openCreate}
                  disabled={!hasCredit}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: accent.primary }}
                >
                  <Plus className="w-4 h-4" />
                  Cadastrar MAC (-1 cr)
                </button>
              </div>
            </div>

            <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-400/30 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p>
                <strong>Regra da carteira:</strong> cada MAC cadastrado consome{' '}
                <strong>1 crédito</strong> imediatamente (validade de 30 dias).{' '}
                <strong>Ao excluir um MAC cadastrado, o crédito NÃO retorna para a sua carteira.</strong>
              </p>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="vp-glass-panel rounded-2xl p-4 sm:p-5">
                <p className="text-xs text-slate-400">Saldo disponível</p>
                <p className="font-display text-2xl sm:text-3xl font-bold mt-1.5 text-sky-300 tabular-nums">
                  {creditsBalance} cr
                </p>
              </div>
              <div className="vp-glass-panel rounded-2xl p-4 sm:p-5">
                <p className="text-xs text-slate-400">MACs ativos</p>
                <p className="font-display text-2xl sm:text-3xl font-bold mt-1.5 text-emerald-400 tabular-nums">
                  {stats.active}
                </p>
              </div>
              <div className="vp-glass-panel rounded-2xl p-4 sm:p-5">
                <p className="text-xs text-slate-400">Créditos usados</p>
                <p className="font-display text-2xl sm:text-3xl font-bold mt-1.5 text-white tabular-nums">
                  {creditsUsed}
                </p>
              </div>
              <div className="vp-glass-panel rounded-2xl p-4 sm:p-5">
                <p className="text-xs text-slate-400">Excluídos (sem estorno)</p>
                <p className="font-display text-2xl sm:text-3xl font-bold mt-1.5 text-amber-400 tabular-nums">
                  {creditsDeletedLost}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar cliente, MAC ou chave..."
                  className="w-full min-h-[40px] bg-[#050A14]/85 border border-sky-400/20 rounded-xl pl-9 pr-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/50"
                />
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#050A14]/85 border border-sky-400/15 rounded-xl overflow-x-auto">
                {(
                  [
                    ['all', 'Todos'],
                    ['active', 'Ativos'],
                    ['expiring', 'Expirando'],
                    ['expired', 'Expirados'],
                    ['suspended', 'Suspensos'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                      filter === key
                        ? 'bg-sky-500/20 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {feedback && (
              <p className="text-xs font-medium text-emerald-400" role="status">
                {feedback}
              </p>
            )}
            {errorMsg && (
              <p className="text-xs font-medium text-rose-400" role="alert">
                {errorMsg}
              </p>
            )}

            <section className="vp-glass-panel rounded-2xl overflow-hidden">
              {loading ? (
                <div className="p-10 text-center text-sm text-slate-400">Carregando MACs...</div>
              ) : filtered.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Tv className="w-8 h-8 text-sky-400/55 mx-auto" />
                  <p className="text-sm font-medium text-slate-200">
                    {devices.length === 0
                      ? 'Nenhum MAC cadastrado pela sua revenda ainda.'
                      : 'Nenhum dispositivo encontrado para este filtro.'}
                  </p>
                  {devices.length === 0 && hasCredit && (
                    <button
                      type="button"
                      onClick={openCreate}
                      className="min-h-[40px] mt-2 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl cursor-pointer"
                      style={{ backgroundColor: accent.primary }}
                    >
                      <Plus className="w-4 h-4" />
                      Cadastrar primeiro MAC (-1 crédito)
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-sky-400/10">
                  {filtered.map((device) => {
                    const state = getDeviceState(device);
                    const online = isPresenceOnline(presenceMap.get(device.id));
                    return (
                      <div
                        key={device.id}
                        className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-sky-400/[0.02]"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <p className="font-display text-sm sm:text-base font-semibold text-white truncate">
                              {device.clientName}
                            </p>
                            <span className={`text-xs font-medium ${STATE_META[state].className}`}>
                              {STATE_META[state].label}
                            </span>
                            {online && (
                              <span className="text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                Online
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono tabular-nums">
                            <span className="text-slate-200">{device.macAddress}</span>
                            <span>Chave {device.deviceKey}</span>
                            <span>Vence {formatIsoPtBr(device.expiresAt)}</span>
                          </div>
                          {device.notes && (
                            <p className="text-xs text-slate-500 truncate max-w-xl">
                              {device.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void copyDevice(device)}
                            aria-label="Copiar dados"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-300 border border-sky-400/20 hover:border-sky-400/45 rounded-lg cursor-pointer"
                          >
                            {copiedId === device.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(device)}
                            aria-label={device.status === 'active' ? 'Suspender' : 'Reativar'}
                            className="min-h-[36px] px-2.5 inline-flex items-center gap-1 text-xs text-slate-200 border border-sky-400/20 hover:border-sky-400/45 rounded-lg cursor-pointer"
                          >
                            {device.status === 'active' ? (
                              <>
                                <Pause className="w-3.5 h-3.5" /> Pausar
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" /> Ativar
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(device)}
                            aria-label="Editar"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-300 border border-sky-400/20 hover:border-sky-400/45 rounded-lg cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(device)}
                            aria-label="Excluir MAC"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-400 border border-sky-400/20 hover:border-rose-400/40 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </main>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md vp-glass-elevated rounded-2xl p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-white">
                {editing ? 'Editar dispositivo' : 'Cadastrar MAC (-1 crédito)'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editing && (
              <p className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">
                Saldo atual: <strong>{creditsBalance} cr</strong>. Após cadastrar, seu saldo será{' '}
                <strong>{Math.max(0, creditsBalance - 1)} cr</strong>. Se este MAC for excluído
                depois, o crédito <strong>não retorna</strong> para a carteira.
              </p>
            )}

            <div className="space-y-3">
              <div>
                <label htmlFor="res-dev-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome do cliente
                </label>
                <input
                  id="res-dev-name"
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.CLIENT_NAME_MAX}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Ex.: Cliente João"
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                />
              </div>

              {!editing && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="res-dev-mac" className="block text-xs font-medium text-slate-300 mb-1">
                      MAC do aparelho
                    </label>
                    <input
                      id="res-dev-mac"
                      type="text"
                      required
                      maxLength={17}
                      value={macAddress}
                      onChange={(e) => setMacAddress(normalizeMacInput(e.target.value))}
                      placeholder="AA:BB:CC:DD:EE:FF"
                      className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white focus:outline-none focus:border-sky-400/60"
                    />
                  </div>
                  <div>
                    <label htmlFor="res-dev-key" className="block text-xs font-medium text-slate-300 mb-1">
                      Chave (6 dígitos)
                    </label>
                    <input
                      id="res-dev-key"
                      type="text"
                      required
                      maxLength={SCHEMA_LIMITS.DEVICE_KEY_MAX}
                      value={deviceKey}
                      onChange={(e) => setDeviceKey(e.target.value.toUpperCase())}
                      placeholder="123456"
                      className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm font-mono text-white focus:outline-none focus:border-sky-400/60"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="res-dev-status" className="block text-xs font-medium text-slate-300 mb-1">
                  Status
                </label>
                <select
                  id="res-dev-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value === 'suspended' ? 'suspended' : 'active')}
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                >
                  <option value="active">Ativo</option>
                  <option value="suspended">Suspenso</option>
                </select>
              </div>

              <div>
                <label htmlFor="res-dev-notes" className="block text-xs font-medium text-slate-300 mb-1">
                  Observações
                </label>
                <input
                  id="res-dev-notes"
                  type="text"
                  maxLength={SCHEMA_LIMITS.NOTES_MAX}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="TV Box, Smart TV, etc."
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-sky-400/60"
                />
              </div>
            </div>

            {formError && (
              <p className="text-xs text-rose-400" role="alert">
                {formError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[42px] px-4 text-xs font-medium text-slate-300 border border-sky-400/20 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {saving
                  ? 'Salvando...'
                  : editing
                    ? 'Salvar alterações'
                    : 'Cadastrar (-1 cr)'}
              </button>
            </div>
          </form>
        </div>
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md vp-glass-elevated rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="font-display text-base font-bold text-white">Excluir este MAC?</h2>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              O aparelho <strong className="text-white">{pendingDelete.clientName}</strong> (
              <span className="font-mono">{pendingDelete.macAddress}</span>) será desconectado
              imediatamente.
            </p>
            <p className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-xl p-3">
              Atenção: o crédito gasto neste cadastro <strong>NÃO voltará</strong> para a sua
              carteira ao excluir este MAC.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="min-h-[40px] px-4 text-xs font-medium text-slate-300 border border-sky-400/20 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[40px] px-4 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl disabled:opacity-60 cursor-pointer"
              >
                {deleting ? 'Excluindo...' : 'Excluir sem estorno'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
