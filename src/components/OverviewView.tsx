import { ArrowRight, Plus } from 'lucide-react';
import {
  ACCENT_PRESETS,
  ADMIN_BANNER_PATH,
  type ClientDevice,
  type NavSection,
  type SavedPlaylist,
  type ServerProfile,
  type WorkspaceBranding,
} from '../types';
import { daysUntilIso, formatIsoPtBr, getDeviceState } from '../lib/validators';

interface OverviewViewProps {
  branding: WorkspaceBranding;
  devices: ClientDevice[];
  servers: ServerProfile[];
  playlists: SavedPlaylist[];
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
  loading,
  onNavigate,
}: OverviewViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;

  const activeCount = devices.filter((d) => getDeviceState(d) === 'active').length;
  const expiringSoon = devices
    .filter((d) => {
      const state = getDeviceState(d);
      return state === 'expiring' || state === 'expired';
    })
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));

  return (
    <div className="space-y-8">
      <div className="relative rounded-xl overflow-hidden border border-[#232A3B] bg-[#121620]">
        <img
          src={ADMIN_BANNER_PATH}
          alt="Equipamento de transmissão minimalista em sala escura"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0E14]/95 via-[#0B0E14]/80 to-[#0B0E14]/40 pointer-events-none" />
        <div className="relative z-10 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <div>
            <p className="text-xs font-medium text-slate-400 mb-1.5">Painel administrativo</p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              {branding.appName}
            </h1>
            <p className="text-sm text-slate-300 mt-2 max-w-xl">
              Acompanhe seus dispositivos cadastrados, prazos de validade, servidores DNS e
              identidade visual do reprodutor.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: accent.primary }}
          >
            <Plus className="w-4 h-4" />
            Gerenciar dispositivos
          </button>
        </div>
      </div>

      {/* Real Firestore KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#232A3B] rounded-xl bg-[#121620] divide-y lg:divide-y-0 lg:divide-x divide-[#232A3B]">
        <div className="p-5">
          <p className="text-xs text-slate-400">Dispositivos cadastrados</p>
          <p className="font-display text-2xl font-bold text-white mt-2 tabular-nums">
            {loading ? '—' : devices.length}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-400">Licenças ativas</p>
          <p className="font-display text-2xl font-bold text-emerald-400 mt-2 tabular-nums">
            {loading ? '—' : activeCount}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-400">Servidores / DNS</p>
          <p className="font-display text-2xl font-bold text-white mt-2 tabular-nums">
            {loading ? '—' : servers.length}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-400">Playlists salvas</p>
          <p className="font-display text-2xl font-bold text-white mt-2 tabular-nums">
            {loading ? '—' : playlists.length}
          </p>
        </div>
      </div>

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
              className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:text-white text-slate-200 transition-colors cursor-pointer"
            >
              <div>
                <p className="font-medium">Servidores e troca em massa de DNS</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Atualize a URL de um servidor para sincronizar dispositivos vinculados.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('branding')}
              className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:text-white text-slate-200 transition-colors cursor-pointer"
            >
              <div>
                <p className="font-medium">Personalizar marca (White-Label)</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Defina nome, logo, cor principal, plano de fundo e aviso legal.
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('playlists')}
              className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:text-white text-slate-200 transition-colors cursor-pointer"
            >
              <div>
                <p className="font-medium">Playlists M3U autorizadas</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Organize links diretos e abra rapidamente no reprodutor.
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
