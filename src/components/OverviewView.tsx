import { ArrowRight, Plus, RefreshCw } from 'lucide-react';
import {
  ACCENT_PRESETS,
  type ClientDevice,
  type DevicePresenceRecord,
  type NavSection,
  type SavedPlaylist,
  type ServerProfile,
  type WorkspaceBranding,
} from '../types';
import { formatMinutesPtBr, isPresenceOnline } from '../lib/deviceSync';
import { daysUntilIso, formatIsoPtBr, getDeviceState } from '../lib/validators';

interface OverviewViewProps {
  branding: WorkspaceBranding;
  devices: ClientDevice[];
  servers: ServerProfile[];
  playlists: SavedPlaylist[];
  branchesCount?: number;
  resellersCount?: number;
  accessLogsCount?: number;
  presenceMap: Map<string, DevicePresenceRecord>;
  loadingPresence: boolean;
  onRefreshPresence: () => Promise<void>;
  loading: boolean;
  onNavigate: (section: NavSection) => void;
}

const STATE_META = {
  active: { label: 'Ativo', className: 'text-emerald-400' },
  expiring: { label: 'Expirando', className: 'text-amber-400' },
  expired: { label: 'Expirado', className: 'text-rose-400' },
  suspended: { label: 'Suspenso', className: 'text-slate-400' },
} as const;

export function OverviewView({
  branding,
  devices,
  servers,
  playlists,
  branchesCount = 0,
  resellersCount = 0,
  accessLogsCount = 0,
  presenceMap,
  loadingPresence,
  onRefreshPresence,
  loading,
  onNavigate,
}: OverviewViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.sky;
  const activeCount = devices.filter((d) => getDeviceState(d) === 'active').length;
  const onlineEntries = devices
    .map((device) => ({ device, presence: presenceMap.get(device.id) }))
    .filter((entry): entry is { device: ClientDevice; presence: DevicePresenceRecord } =>
      isPresenceOnline(entry.presence),
    )
    .sort((a, b) => b.presence.sessionMinutes - a.presence.sessionMinutes);

  const expiringSoon = devices
    .filter((d) => {
      const state = getDeviceState(d);
      return state === 'expiring' || state === 'expired';
    })
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));

  return (
    <div className="space-y-6 lg:space-y-7">
      <div
        className="vp-glass-panel vp-corner-frame rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-6"
        style={{
          backgroundImage: `radial-gradient(circle at 86% 18%, ${accent.soft}, transparent 52%), radial-gradient(circle at 12% 100%, rgba(14,165,233,0.12), transparent 50%)`,
        }}
      >
        <div>
          <p className="text-xs font-medium text-sky-300/85 mb-1.5">Central de comando</p>
          <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-white">
            {branding.appName}
          </h1>
          <p className="text-sm text-slate-300/90 mt-2 max-w-xl">
            Dispositivos online em tempo real, filiais independentes, bloqueios por região e
            controle de validade em uma única interface.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void onRefreshPresence()}
            disabled={loadingPresence}
            className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#040914]/85 border border-sky-400/20 hover:border-sky-400/45 rounded-xl vp-smooth disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingPresence ? 'animate-spin' : ''}`} />
            Atualizar online
          </button>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-xl vp-smooth whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            <Plus className="w-4 h-4" />
            Gerenciar dispositivos
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        {[
          { label: 'MACs online agora', value: onlineEntries.length, tone: 'text-sky-300' },
          { label: 'Licenças ativas', value: activeCount, tone: 'text-emerald-400' },
          { label: 'Filiais', value: branchesCount, tone: 'text-white' },
          { label: 'Revendedores', value: resellersCount, tone: 'text-sky-300' },
          { label: 'Servidores / DNS', value: servers.length, tone: 'text-white' },
          { label: 'Acessos registrados', value: accessLogsCount, tone: 'text-slate-200' },
        ].map((metric) => (
          <div key={metric.label} className="vp-glass-panel rounded-2xl p-4 sm:p-5">
            <p className="text-xs text-slate-400">{metric.label}</p>
            <p className={`font-display text-2xl sm:text-3xl font-bold mt-2 tabular-nums ${metric.tone}`}>
              {loading ? '—' : metric.value}
            </p>
          </div>
        ))}
      </div>

      <section className="vp-glass-panel rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-sky-400/15 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-white">
              Online no momento
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Aparelhos com atividade nos últimos 5 minutos e tempo na sessão atual.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="text-xs font-medium text-sky-300 hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 vp-smooth cursor-pointer"
          >
            Ver dispositivos
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {onlineEntries.length === 0 ? (
          <div className="p-7 text-center">
            <p className="text-sm text-slate-400">
              {loadingPresence
                ? 'Consultando presença dos dispositivos...'
                : 'Nenhum MAC online nos últimos 5 minutos.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-sky-400/10">
            {onlineEntries.slice(0, 8).map(({ device, presence }) => (
              <div
                key={device.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-sm hover:bg-sky-400/[0.03] vp-smooth"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-100 truncate">{device.clientName}</p>
                  <p className="text-xs font-mono text-slate-400 tabular-nums mt-0.5 truncate">
                    {device.macAddress}
                    {presence.activeChannel ? ` · ${presence.activeChannel}` : ''}
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <p className="text-xs font-semibold text-emerald-400">Online agora</p>
                  <p className="text-xs font-mono text-slate-300 tabular-nums mt-0.5">
                    {formatMinutesPtBr(presence.sessionMinutes)} no app
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 vp-glass-panel rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-sky-400/15 flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-white">
              Vencimentos próximos ou expirados
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('devices')}
              className="text-xs font-medium text-sky-300 hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 vp-smooth cursor-pointer"
            >
              Ver todos
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {expiringSoon.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-slate-400">
                {devices.length === 0
                  ? 'Nenhum dispositivo cadastrado ainda. Adicione o primeiro MAC na aba Dispositivos.'
                  : 'Nenhum dispositivo vencido ou próximo do vencimento nos próximos 7 dias.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-sky-400/10">
              {expiringSoon.slice(0, 6).map((device) => {
                const state = getDeviceState(device);
                const remaining = daysUntilIso(device.expiresAt);
                return (
                  <div
                    key={device.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-4 text-sm hover:bg-sky-400/[0.03] vp-smooth"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100 truncate">{device.clientName}</p>
                      <p className="text-xs font-mono text-slate-400 tabular-nums mt-0.5">
                        {device.macAddress}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className={`text-xs font-medium ${STATE_META[state].className}`}>
                        {STATE_META[state].label}
                      </p>
                      <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                        {formatIsoPtBr(device.expiresAt)}
                        {remaining < 0 ? ` (${Math.abs(remaining)}d atraso)` : ` (${remaining}d)`}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 vp-glass-panel rounded-2xl p-5 space-y-3">
          <h2 className="font-display text-base font-semibold text-white">Atalhos operacionais</h2>
          <div className="divide-y divide-sky-400/10 text-sm">
            {[
              {
                section: 'branches' as NavSection,
                title: 'Filiais com login exclusivo',
                desc: 'Crie contas isoladas para cada revendedor gerenciar seus próprios MACs.',
              },
              {
                section: 'resellers' as NavSection,
                title: 'Revenda e planos de créditos',
                desc: 'Cadastre revendedores, saldos e pacotes comerciais de revenda.',
              },
              {
                section: 'security' as NavSection,
                title: 'Segurança e bloqueio por região',
                desc: 'Gerencie regras de IP/país e consulte cada acesso registrado.',
              },
              {
                section: 'branding' as NavSection,
                title: 'Marca e Tema Cristão',
                desc: 'Atualize o visual e ative ou desative o Tema Cristão em tempo real.',
              },
            ].map((item) => (
              <button
                key={item.section}
                type="button"
                onClick={() => onNavigate(item.section)}
                className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:text-white text-slate-200 vp-smooth cursor-pointer"
              >
                <div>
                  <p className="font-medium">{item.title}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{item.desc}</p>
                </div>
                <ArrowRight className="w-4 h-4 text-sky-400/70 shrink-0" />
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
