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
  Building2,
  CalendarPlus,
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
  Tv,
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
  type BranchMemberRecord,
  type BranchRecord,
  type ClientDevice,
  type DevicePresenceRecord,
  type DeviceStatus,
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

interface BranchPortalViewProps {
  member: BranchMemberRecord;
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
}

const STATE_META = {
  active: { label: 'Ativo', className: 'text-emerald-400' },
  expiring: { label: 'Expirando', className: 'text-amber-400' },
  expired: { label: 'Expirado', className: 'text-rose-400' },
  suspended: { label: 'Suspenso', className: 'text-slate-400' },
} as const;

type DeviceFilter = 'all' | 'active' | 'expiring' | 'expired' | 'suspended';

export function BranchPortalView({ member, userEmail, onLogout }: BranchPortalViewProps) {
  const [branch, setBranch] = useState<BranchRecord | null>(null);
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

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ClientDevice | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [macAddress, setMacAddress] = useState('');
  const [deviceKey, setDeviceKey] = useState('');
  const [clientName, setClientName] = useState('');
  const [expiresAt, setExpiresAt] = useState(() => addDaysToIso(getTodayIso(), 30));
  const [status, setStatus] = useState<DeviceStatus>('active');
  const [notes, setNotes] = useState('');

  const accentKey: AccentKey = offer?.accentColor ?? 'sky';
  const accent = ACCENT_PRESETS[accentKey] ?? ACCENT_PRESETS.sky;
  const appName = offer?.appName || 'VeloPlayer';

  useEffect(() => {
    document.title = `${appName} — Portal da Filial`;
    const root = document.documentElement;
    root.style.setProperty('--accent-500', accent.primary);
    root.style.setProperty('--accent-400', accent.text);
    root.style.setProperty('--accent-soft', accent.soft);
    root.style.setProperty('--accent-border', accent.border);
  }, [appName, accent]);

  const isAccessBlocked = !member.active || (branch !== null && branch.status === 'paused');

  useEffect(() => {
    let active = true;
    const branchPath = `workspaces/${member.ownerId}/branches/${member.branchId}`;
    void (async () => {
      try {
        const [bSnap, oSnap] = await Promise.all([
          member.active ? getDoc(doc(db, branchPath)) : Promise.resolve(null),
          getDoc(doc(db, 'publicPixOffers', member.ownerId)),
        ]);
        if (!active) return;
        if (bSnap && bSnap.exists()) {
          setBranch({ ...(bSnap.data() as Omit<BranchRecord, 'id'>), id: bSnap.id });
        }
        if (oSnap.exists()) {
          setOffer(oSnap.data() as PublicOfferSnapshot);
        }
      } catch {
        // Non-fatal if branch is paused/revoked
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

    const devicesPath = `workspaces/${member.ownerId}/devices`;
    const q = query(
      collection(db, devicesPath),
      where('branchId', '==', member.branchId),
      limit(200),
    );
    const unsub = onSnapshot(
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
      unsub();
    };
  }, [member.ownerId, member.branchId, member.active]);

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

  const stats = useMemo(() => {
    let active = 0;
    let expiring = 0;
    let online = 0;
    for (const d of devices) {
      const s = getDeviceState(d);
      if (s === 'active') active += 1;
      if (s === 'expiring' || s === 'expired') expiring += 1;
      if (isPresenceOnline(presenceMap.get(d.id))) online += 1;
    }
    return { total: devices.length, active, expiring, online };
  }, [devices, presenceMap]);

  const quotaLimit = branch?.maxDevices ?? 0;
  const quotaReached = quotaLimit > 0 && devices.length >= quotaLimit;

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

  const openCreate = () => {
    setEditing(null);
    setMacAddress('');
    setDeviceKey('');
    setClientName('');
    setExpiresAt(addDaysToIso(getTodayIso(), 30));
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
    setExpiresAt(device.expiresAt);
    setStatus(device.status);
    setNotes(device.notes);
    setFormError('');
    setModalOpen(true);
  };

  const buildBranchDeviceConfig = (nextStatus: DeviceStatus, nextExpiry: string) => ({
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
    branchId: member.branchId,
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
    updatedAt: serverTimestamp(),
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFeedback('');
    setErrorMsg('');

    const cleanName = clientName.trim().slice(0, SCHEMA_LIMITS.CLIENT_NAME_MAX);
    if (!cleanName) {
      setFormError('Informe o nome do cliente.');
      return;
    }
    if (!SCHEMA_PATTERNS.DATE_ISO.test(expiresAt)) {
      setFormError('Informe uma data de vencimento válida.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        if (!member.canToggleDevices) {
          throw new Error('Esta filial não tem permissão para editar dispositivos.');
        }
        const devicePath = `workspaces/${member.ownerId}/devices/${editing.id}`;
        const batch = writeBatch(db);
        batch.update(doc(db, devicePath), {
          clientName: cleanName,
          status,
          expiresAt,
          notes: notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          updatedAt: serverTimestamp(),
        });
        const hash = await computeDeviceLookupHash(editing.macAddress, editing.deviceKey);
        const cfgRef = doc(db, 'deviceConfigs', hash);
        const cfgSnap = await getDoc(cfgRef);
        if (cfgSnap.exists() && cfgSnap.data()?.branchId === member.branchId) {
          batch.update(cfgRef, {
            status,
            expiresAt,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        setFeedback('Dispositivo atualizado.');
      } else {
        if (!member.canAddDevices) {
          throw new Error('Esta filial não tem permissão para cadastrar novos dispositivos.');
        }
        if (quotaReached) {
          throw new Error(`Limite da filial atingido (${quotaLimit} dispositivos).`);
        }
        const normMac = normalizeMacInput(macAddress);
        if (!SCHEMA_PATTERNS.MAC.test(normMac)) {
          throw new Error('MAC inválido. Use o formato AA:BB:CC:DD:EE:FF.');
        }
        const cleanKey = deviceKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
        if (cleanKey.length < 4 || cleanKey.length > SCHEMA_LIMITS.DEVICE_KEY_MAX) {
          throw new Error('A chave deve ter entre 4 e 20 caracteres.');
        }
        const id = generateDocId('dev');
        const devicePath = `workspaces/${member.ownerId}/devices/${id}`;
        const hash = await computeDeviceLookupHash(normMac, cleanKey);
        const batch = writeBatch(db);
        batch.set(doc(db, devicePath), {
          ownerId: member.ownerId,
          macAddress: normMac,
          clientName: cleanName,
          deviceKey: cleanKey,
          serverId: '',
          serverDnsSnapshot: '',
          branchId: member.branchId,
          playlistUrl: '',
          status,
          expiresAt,
          notes: notes.trim().slice(0, SCHEMA_LIMITS.NOTES_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'deviceConfigs', hash), buildBranchDeviceConfig(status, expiresAt));
        await batch.commit();
        setFeedback('Dispositivo cadastrado na filial. A lista global será sincronizada automaticamente.');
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

  const handleRenew30 = async (device: ClientDevice) => {
    if (!member.canToggleDevices) return;
    setErrorMsg('');
    setFeedback('');
    const today = getTodayIso();
    const base = device.expiresAt > today ? device.expiresAt : today;
    const nextExpiry = addDaysToIso(base, 30);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'workspaces', member.ownerId, 'devices', device.id), {
        expiresAt: nextExpiry,
        status: 'active',
        updatedAt: serverTimestamp(),
      });
      const hash = await computeDeviceLookupHash(device.macAddress, device.deviceKey);
      const cfgRef = doc(db, 'deviceConfigs', hash);
      const cfgSnap = await getDoc(cfgRef);
      if (cfgSnap.exists() && cfgSnap.data()?.branchId === member.branchId) {
        batch.update(cfgRef, {
          expiresAt: nextExpiry,
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setFeedback(`${device.clientName} renovado até ${formatIsoPtBr(nextExpiry)}.`);
    } catch (err) {
      setErrorMsg(sanitizeQuotaMessage(err));
    }
  };

  const handleToggleStatus = async (device: ClientDevice) => {
    if (!member.canToggleDevices) return;
    setErrorMsg('');
    setFeedback('');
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
      if (cfgSnap.exists() && cfgSnap.data()?.branchId === member.branchId) {
        batch.update(cfgRef, {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setFeedback(nextStatus === 'active' ? 'Dispositivo reativado.' : 'Dispositivo suspenso.');
    } catch (err) {
      setErrorMsg(sanitizeQuotaMessage(err));
    }
  };

  const copyPair = async (device: ClientDevice) => {
    try {
      await navigator.clipboard.writeText(
        `MAC: ${device.macAddress}\nChave: ${device.deviceKey}`,
      );
      setCopiedId(device.id);
      setTimeout(() => setCopiedId((prev) => (prev === device.id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (isAccessBlocked) {
    return (
      <div className="relative min-h-[100dvh] bg-[#03060C] text-slate-100 flex items-center justify-center p-5 pt-safe pb-safe vp-canvas-grid">
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at 25% 20%, rgba(244,63,94,0.14), transparent 50%), radial-gradient(circle at 80% 80%, rgba(14,165,233,0.1), transparent 50%)',
          }}
        />
        <div className="relative z-10 max-w-md w-full vp-glass-elevated vp-corner-frame rounded-2xl p-7 text-center space-y-4">
          <ShieldBan className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="font-display text-xl font-bold text-white">Acesso da filial pausado</h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            O acesso da sua unidade foi desativado temporariamente pelo administrador principal.
            Entre em contato com a matriz para reativar.
          </p>
          <p className="text-xs font-mono text-slate-500 truncate">{userEmail}</p>
          <button
            type="button"
            onClick={() => void onLogout()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white border border-sky-400/25 hover:border-sky-400/50 rounded-xl vp-smooth cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sair da conta
          </button>
        </div>
      </div>
    );
  }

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
          background: `radial-gradient(circle at 12% 0%, ${accent.soft}, transparent 42%), radial-gradient(circle at 88% 10%, rgba(14,165,233,0.12), transparent 44%)`,
        }}
      />

      <header className="relative z-20 sticky top-0 pt-safe px-safe border-b border-sky-400/15 bg-[#03060C]/85 backdrop-blur-xl">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo appName={appName} accentPrimary={accent.primary} size="sm" />
            <div className="min-w-0">
              <p className="font-display text-sm sm:text-base font-bold text-white truncate">
                {branch?.name || 'Portal da Filial'}
              </p>
              <p className="text-[11px] font-mono text-sky-300/80 truncate tabular-nums">
                {branch?.code || 'FILIAL'}
                {branch?.city ? ` · ${branch.city}${branch.state ? `/${branch.state}` : ''}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline text-xs text-slate-400 truncate max-w-[200px]">
              {userEmail}
            </span>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="min-h-[40px] inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 border border-sky-400/20 hover:border-sky-400/45 rounded-xl vp-smooth cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6 pb-safe">
        <section className="vp-glass-panel vp-corner-frame rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-end justify-between gap-5">
          <div>
            <p className="text-xs font-medium text-sky-300/85 mb-1">Portal exclusivo da unidade</p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              {branch?.name || 'Sua filial'}
            </h1>
            <p className="text-sm text-slate-300/90 mt-1.5 max-w-xl">
              Gerencie os aparelhos vinculados à sua filial com sincronização em tempo real com a
              matriz.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void refreshPresence()}
              disabled={loadingPresence}
              className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#050912]/80 border border-sky-400/20 hover:border-sky-400/45 rounded-xl vp-smooth disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingPresence ? 'animate-spin' : ''}`} />
              Atualizar online
            </button>
            {member.canAddDevices && (
              <button
                type="button"
                onClick={openCreate}
                disabled={quotaReached}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl vp-smooth disabled:opacity-50 cursor-pointer whitespace-nowrap"
                style={{ backgroundColor: accent.primary }}
              >
                <Plus className="w-4 h-4" />
                Novo dispositivo
              </button>
            )}
          </div>
        </section>

        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[
            {
              label: 'Cota utilizada',
              value: quotaLimit > 0 ? `${stats.total} / ${quotaLimit}` : String(stats.total),
              tone: 'text-white',
            },
            { label: 'Ativos', value: String(stats.active), tone: 'text-emerald-400' },
            { label: 'Online agora', value: String(stats.online), tone: 'text-sky-300' },
            { label: 'Expirando / vencidos', value: String(stats.expiring), tone: 'text-amber-400' },
          ].map((item) => (
            <div key={item.label} className="vp-glass-panel rounded-2xl px-4 py-4 sm:px-5">
              <p className="text-xs text-slate-400">{item.label}</p>
              <p className={`font-display text-2xl sm:text-3xl font-bold tabular-nums mt-1.5 ${item.tone}`}>
                {loading ? '—' : item.value}
              </p>
            </div>
          ))}
        </section>

        {feedback && (
          <p className="text-xs text-emerald-400" role="status">
            {feedback}
          </p>
        )}
        {errorMsg && (
          <p className="text-xs text-rose-400" role="alert">
            {errorMsg}
          </p>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por cliente, MAC ou chave..."
              className="w-full min-h-[42px] bg-[#060C18]/90 border border-sky-400/20 focus:border-sky-400/55 rounded-xl pl-10 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none vp-smooth"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#060C18]/90 border border-sky-400/15 rounded-xl self-start overflow-x-auto max-w-full">
            {(
              [
                { key: 'all', label: 'Todos' },
                { key: 'active', label: 'Ativos' },
                { key: 'expiring', label: 'Expirando' },
                { key: 'expired', label: 'Vencidos' },
                { key: 'suspended', label: 'Suspensos' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setFilter(opt.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 vp-smooth cursor-pointer ${
                  filter === opt.key
                    ? 'bg-sky-500/20 text-white border border-sky-400/35'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <section className="vp-glass-panel rounded-2xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              {branch ? (
                <Tv className="w-8 h-8 text-slate-600 mx-auto" />
              ) : (
                <Building2 className="w-8 h-8 text-slate-600 mx-auto" />
              )}
              <p className="text-sm font-medium text-slate-200">
                {devices.length === 0
                  ? 'Nenhum dispositivo vinculado a esta filial ainda'
                  : 'Nenhum dispositivo encontrado com esse filtro'}
              </p>
              {member.canAddDevices && devices.length === 0 && !quotaReached && (
                <button
                  type="button"
                  onClick={openCreate}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl cursor-pointer"
                  style={{ backgroundColor: accent.primary }}
                >
                  <Plus className="w-4 h-4" />
                  Cadastrar primeiro dispositivo
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-sky-400/15 text-xs font-medium text-slate-400">
                    <th className="px-4 py-3.5">Cliente</th>
                    <th className="px-4 py-3.5">MAC / Chave</th>
                    <th className="px-4 py-3.5">Validade</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-4 py-3.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sky-400/10 text-sm">
                  {filtered.map((device) => {
                    const state = getDeviceState(device);
                    const online = isPresenceOnline(presenceMap.get(device.id));
                    return (
                      <tr key={device.id} className="hover:bg-sky-400/[0.03] vp-smooth">
                        <td className="px-4 py-3.5">
                          <div className="font-medium text-white">{device.clientName}</div>
                          {online && (
                            <div className="text-[11px] font-medium text-sky-300 mt-0.5">
                              Online agora
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-mono text-xs text-slate-200 tabular-nums">
                            {device.macAddress}
                          </div>
                          <div className="font-mono text-xs text-slate-400 tabular-nums mt-0.5">
                            {device.deviceKey}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-slate-300 tabular-nums">
                          {formatIsoPtBr(device.expiresAt)}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className={`text-xs font-medium ${STATE_META[state].className}`}>
                            {STATE_META[state].label}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void copyPair(device)}
                              aria-label={`Copiar MAC e chave de ${device.clientName}`}
                              className="p-2 text-slate-400 hover:text-white rounded-lg vp-smooth cursor-pointer"
                            >
                              {copiedId === device.id ? (
                                <Check className="w-4 h-4 text-emerald-400" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>
                            {member.canToggleDevices && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleRenew30(device)}
                                  title="Renovar +30 dias"
                                  aria-label={`Renovar ${device.clientName} por 30 dias`}
                                  className="p-2 text-slate-400 hover:text-emerald-400 rounded-lg vp-smooth cursor-pointer"
                                >
                                  <CalendarPlus className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleStatus(device)}
                                  title={device.status === 'active' ? 'Suspender' : 'Reativar'}
                                  aria-label={
                                    device.status === 'active'
                                      ? `Suspender ${device.clientName}`
                                      : `Reativar ${device.clientName}`
                                  }
                                  className="p-2 text-slate-400 hover:text-amber-300 rounded-lg vp-smooth cursor-pointer"
                                >
                                  {device.status === 'active' ? (
                                    <Pause className="w-4 h-4" />
                                  ) : (
                                    <Play className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEdit(device)}
                                  aria-label={`Editar ${device.clientName}`}
                                  className="p-2 text-slate-400 hover:text-white rounded-lg vp-smooth cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="branch-device-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md vp-glass-elevated vp-corner-frame rounded-2xl p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="branch-device-modal-title" className="font-display text-lg font-semibold text-white">
                {editing ? 'Editar dispositivo' : 'Novo dispositivo da filial'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar"
                className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="bd-name" className="block text-xs font-medium text-slate-300 mb-1">
                Nome do cliente
              </label>
              <input
                id="bd-name"
                type="text"
                required
                maxLength={SCHEMA_LIMITS.CLIENT_NAME_MAX}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Ex.: Sala Principal"
                className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
              />
            </div>

            {!editing && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bd-mac" className="block text-xs font-medium text-slate-300 mb-1">
                    MAC Address
                  </label>
                  <input
                    id="bd-mac"
                    type="text"
                    required
                    value={macAddress}
                    onChange={(e) => setMacAddress(e.target.value.toUpperCase())}
                    placeholder="AA:BB:CC:DD:EE:FF"
                    className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm font-mono text-white tabular-nums focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="bd-key" className="block text-xs font-medium text-slate-300 mb-1">
                    Chave (Device Key)
                  </label>
                  <input
                    id="bd-key"
                    type="text"
                    required
                    maxLength={SCHEMA_LIMITS.DEVICE_KEY_MAX}
                    value={deviceKey}
                    onChange={(e) =>
                      setDeviceKey(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
                    }
                    placeholder="123456"
                    className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm font-mono text-white tabular-nums focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="bd-expires" className="block text-xs font-medium text-slate-300 mb-1">
                  Vencimento
                </label>
                <input
                  id="bd-expires"
                  type="date"
                  required
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm font-mono text-white tabular-nums focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="bd-status" className="block text-xs font-medium text-slate-300 mb-1">
                  Status
                </label>
                <select
                  id="bd-status"
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value === 'suspended' ? 'suspended' : 'active')
                  }
                  className="w-full min-h-[42px] bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
                >
                  <option value="active">Ativo</option>
                  <option value="suspended">Suspenso</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="bd-notes" className="block text-xs font-medium text-slate-300 mb-1">
                Observações
              </label>
              <textarea
                id="bd-notes"
                rows={2}
                maxLength={SCHEMA_LIMITS.NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full bg-[#040914] border border-sky-400/20 focus:border-sky-400/55 rounded-xl px-3 py-2 text-sm text-white focus:outline-none resize-none"
              />
            </div>

            {formError && (
              <p className="text-xs text-rose-400" role="alert">
                {formError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-sky-400/15">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] px-4 py-2 text-xs font-medium text-slate-300 border border-sky-400/20 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 py-2 text-xs font-semibold text-white rounded-xl disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {saving ? 'Salvando...' : editing ? 'Salvar alterações' : 'Cadastrar dispositivo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
