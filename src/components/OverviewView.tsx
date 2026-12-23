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
  presenceMap,
  loadingPresence,
  onRefreshPresence,
  loading,
  onNavigate,
}: OverviewViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;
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
    <div className="space-y-8">
      <div
        className="rounded-xl border border-[#232A3B] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-6"
        style={{
          background: `radial-gradient(circle at 85% 20%, ${accent.soft}, transparent 55%), #121620`,
        }}
      >
        <div>
          <p className="text-xs font-medium text-slate-400 mb-1.5">Painel administrativo</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            {branding.appName}
          </h1>
          <p className="text-sm text-slate-300 mt-2 max-w-xl">
            Acompanhe seus dispositivos online no momento, tempo ativo no app, prazos de validade e
            servidores DNS.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void onRefreshPresence()}
            disabled={loadingPresence}
            className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B0E14]/80 border border-[#232A3B] hover:border-slate-500 rounded-lg disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingPresence ? 'animate-spin' : ''}`} />
            Atualizar online
          </button>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            <Plus className="w-4 h-4" />
            Gerenciar dispositivos
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#232A3B] border border-[#232A3B] rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">MACs online agora</p>
          <p className="font-display text-2xl font-bold text-cyan-300 mt-2 tabular-nums">
            {loading ? '—' : onlineEntries.length}
          </p>
        </div>
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">Licenças ativas</p>
          <p className="font-display text-2xl font-bold text-emerald-400 mt-2 tabular-nums">
            {loading ? '—' : activeCount}
          </p>
        </div>
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">Servidores / DNS</p>
          <p className="font-display text-2xl font-bold text-white mt-2 tabular-nums">
            {loading ? '—' : servers.length}
          </p>
        </div>
        <div className="p-4 sm:p-5 bg-[#121620]">
          <p className="text-xs text-slate-400">Playlists salvas</p>
          <p className="font-display text-2xl font-bold text-white mt-2 tabular-nums">
            {loading ? '—' : playlists.length}
          </p>
        </div>
      </div>

      <section className="bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#232A3B] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-white">
              Online no momento
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Aparelhos com atividade nos últimos 4 minutos e tempo na sessão atual.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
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
                : 'Nenhum MAC online nos últimos 4 minutos.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#232A3B]">
            {onlineEntries.slice(0, 8).map(({ device, presence }) => (
              <div
                key={device.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-sm"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
                    <p className="font-medium text-slate-100 truncate">{device.clientName}</p>
                  </div>
                  <p className="text-xs font-mono text-slate-400 tabular-nums mt-0.5 pl-4">
                    {device.macAddress}
                    {presence.activeChannel ? (
                      <>
                        <span className="text-slate-600 mx-1.5" aria-hidden="true">·</span>
                        <span className="font-sans text-slate-300">{presence.activeChannel}</span>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="pl-4 sm:pl-0 text-left sm:text-right shrink-0">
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-[#121620] border border-[#232A3B] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#232A3B] flex items-center justify-between gap-4">
            <h2 className="font-display text-base font-semibold text-white">
              Vencimentos próximos ou expirados
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('devices')}
              className="text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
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
            <div className="divide-y divide-[#232A3B]">
              {expiringSoon.slice(0, 6).map((device) => {
                const state = getDeviceState(device);
                const remaining = daysUntilIso(device.expiresAt);
                return (
                  <div
                    key={device.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-4 text-sm"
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

        <section className="lg:col-span-5 bg-[#121620] border border-[#232A3B] rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-white">Atalhos operacionais</h2>
          <div className="divide-y divide-[#232A3B] text-sm">
            <button
              type="button"
              onClick={() => onNavigate('servers')}
              className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:text-white text-slate-200 cursor-pointer"
            >
              <div>
                <p className="font-medium">Servidores, DNS e Guia EPG</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Configure a lista global e o link XMLTV dos canais para os APKs.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('branding')}
              className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:text-white text-slate-200 cursor-pointer"
            >
              <div>
                <p className="font-medium">Personalizar marca (White-Label)</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  As alterações refletem automaticamente nos dispositivos ativos.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('playlists')}
              className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:text-white text-slate-200 cursor-pointer"
            >
              <div>
                <p className="font-medium">Playlists M3U autorizadas</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Organize links diretos e teste na prévia do player.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
