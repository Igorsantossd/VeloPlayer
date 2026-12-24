import { useEffect, useState } from 'react';
import { BellRing, Check, Grid2x2, LayoutGrid, List, RotateCcw } from 'lucide-react';
import {
  ACCENT_PRESETS,
  DEFAULT_BRANDING,
  DEFAULT_FIRST_ACCESS_BACKDROP_PATH,
  LAYOUT_THEME_OPTIONS,
  SCHEMA_LIMITS,
  type AccentKey,
  type LayoutTheme,
  type WorkspaceBranding,
} from '../types';
import type { BrandingDraft } from '../hooks/useWorkspace';
import { isValidHttpUrl, sanitizeQuotaMessage } from '../lib/validators';
import { BrandLogo } from './BrandLogo';
import futuristicBackdropAsset from '../assets/images/futuristic_player_backdrop_1798118430180.jpg';
import christianBackdropAsset from '../assets/images/christian_theme_backdrop_1798121775713.jpg';

interface BrandingViewProps {
  branding: WorkspaceBranding;
  onSave: (draft: BrandingDraft) => Promise<void>;
}

function buildDraft(branding: WorkspaceBranding): BrandingDraft {
  return {
    appName: branding.appName,
    tagline: branding.tagline,
    logoUrl: branding.logoUrl,
    backdropUrl: branding.backdropUrl,
    firstAccessBackdropUrl:
      branding.firstAccessBackdropUrl ?? DEFAULT_FIRST_ACCESS_BACKDROP_PATH,
    accentColor: branding.accentColor,
    supportContact: branding.supportContact,
    disclaimerText: branding.disclaimerText,
    layoutTheme: branding.layoutTheme ?? 'hub',
    announcementTitle: branding.announcementTitle ?? '',
    announcementBody: branding.announcementBody ?? '',
    announcementActive: Boolean(branding.announcementActive),
    christianThemeEnabled: Boolean(branding.christianThemeEnabled),
  };
}

function LayoutIcon({ theme }: { theme: LayoutTheme }) {
  if (theme === 'classic') return <LayoutGrid className="w-4 h-4 shrink-0" />;
  if (theme === 'compact') return <List className="w-4 h-4 shrink-0" />;
  return <Grid2x2 className="w-4 h-4 shrink-0" />;
}

export function BrandingView({ branding, onSave }: BrandingViewProps) {
  const [draft, setDraft] = useState<BrandingDraft>(() => buildDraft(branding));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  useEffect(() => {
    setDraft(buildDraft(branding));
  }, [branding]);

  useEffect(() => {
    setPreviewFailed(false);
  }, [draft.backdropUrl]);

  const accent = ACCENT_PRESETS[draft.accentColor] ?? ACCENT_PRESETS.amber;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavedNotice(false);
    setSaving(true);
    try {
      await onSave(draft);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3500);
    } catch (err) {
      setError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : sanitizeQuotaMessage(err),
      );
    } finally {
      setSaving(false);
    }
  };

  const canShowBackdropImg = Boolean(
    draft.backdropUrl && isValidHttpUrl(draft.backdropUrl) && !previewFailed,
  );
  const hasAnnouncementText = Boolean(
    draft.announcementTitle.trim() || draft.announcementBody.trim(),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
          Marca, Layout e Avisos
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Personalize identidade visual, layout inicial e avisos enviados automaticamente para todos
          os APKs, celulares e TV Boxes vinculados.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-7 bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 space-y-6"
        >
          {/* Identity fields */}
          <div className="space-y-4">
            <h2 className="font-display text-sm font-semibold text-white">Identidade visual</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="brand-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Nome do aplicativo
                </label>
                <input
                  id="brand-name"
                  type="text"
                  required
                  maxLength={SCHEMA_LIMITS.APP_NAME_MAX}
                  value={draft.appName}
                  onChange={(e) => setDraft({ ...draft, appName: e.target.value })}
                  className="w-full min-h-[42px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="brand-support" className="block text-xs font-medium text-slate-300 mb-1">
                  Contato de suporte
                </label>
                <input
                  id="brand-support"
                  type="text"
                  maxLength={SCHEMA_LIMITS.SUPPORT_CONTACT_MAX}
                  value={draft.supportContact}
                  onChange={(e) => setDraft({ ...draft, supportContact: e.target.value })}
                  placeholder="WhatsApp, e-mail ou site"
                  className="w-full min-h-[42px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="brand-tagline" className="block text-xs font-medium text-slate-300 mb-1">
                Subtítulo exibido no player
              </label>
              <input
                id="brand-tagline"
                type="text"
                maxLength={SCHEMA_LIMITS.TAGLINE_MAX}
                value={draft.tagline}
                onChange={(e) => setDraft({ ...draft, tagline: e.target.value })}
                className="w-full min-h-[42px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="brand-logo" className="block text-xs font-medium text-slate-300 mb-1">
                  URL do logotipo (https://)
                </label>
                <input
                  id="brand-logo"
                  type="url"
                  maxLength={SCHEMA_LIMITS.LOGO_URL_MAX}
                  value={draft.logoUrl}
                  onChange={(e) => setDraft({ ...draft, logoUrl: e.target.value })}
                  placeholder="https://sua-marca.exemplo/logo.png"
                  className="w-full min-h-[42px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="brand-bg" className="block text-xs font-medium text-slate-300 mb-1">
                  URL da imagem de fundo (https://)
                </label>
                <input
                  id="brand-bg"
                  type="url"
                  maxLength={SCHEMA_LIMITS.BACKDROP_URL_MAX}
                  value={draft.backdropUrl}
                  onChange={(e) => setDraft({ ...draft, backdropUrl: e.target.value })}
                  placeholder="https://sua-marca.exemplo/fundo.jpg"
                  className="w-full min-h-[42px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="brand-first-access-bg"
                  className="block text-xs font-medium text-slate-300"
                >
                  Imagem de fundo do primeiro acesso (futurista)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      firstAccessBackdropUrl: DEFAULT_FIRST_ACCESS_BACKDROP_PATH,
                    })
                  }
                  className="text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                >
                  Usar padrão futurista
                </button>
              </div>
              <input
                id="brand-first-access-bg"
                type="text"
                maxLength={SCHEMA_LIMITS.BACKDROP_URL_MAX}
                value={draft.firstAccessBackdropUrl}
                onChange={(e) =>
                  setDraft({ ...draft, firstAccessBackdropUrl: e.target.value })
                }
                placeholder="https://sua-marca.exemplo/tela-inicial.jpg"
                className="w-full min-h-[42px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Exibida na tela inicial de ativação (MAC e Chave) logo após instalar o app.
              </p>
              <div className="mt-2.5 relative h-24 rounded-lg overflow-hidden border border-[#232A3B] bg-[#04070D]">
                <img
                  src={
                    draft.christianThemeEnabled
                      ? christianBackdropAsset
                      : draft.firstAccessBackdropUrl &&
                          draft.firstAccessBackdropUrl !== DEFAULT_FIRST_ACCESS_BACKDROP_PATH
                        ? draft.firstAccessBackdropUrl
                        : futuristicBackdropAsset
                  }
                  alt="Prévia do fundo do primeiro acesso"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center opacity-85"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#04070D]/80 via-transparent to-transparent flex items-end p-2">
                  <span className="text-[11px] font-medium text-slate-200">
                    {draft.christianThemeEnabled
                      ? 'Tema Cristão ativo (substitui o fundo em tempo real)'
                      : draft.firstAccessBackdropUrl &&
                          draft.firstAccessBackdropUrl !== DEFAULT_FIRST_ACCESS_BACKDROP_PATH
                        ? 'Imagem personalizada ativa'
                        : 'Fundo futurista padrão'}
                  </span>
                </div>
              </div>
            </div>

            <div
              className={`rounded-xl border p-4 transition-colors ${
                draft.christianThemeEnabled
                  ? 'border-amber-400/45 bg-amber-500/[0.07]'
                  : 'border-[#232A3B] bg-[#0B0E14]/80'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-white">Tema Cristão (em tempo real)</p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Opcional. Quando ativado, aplica imediatamente um visual sereno com amanhecer
                    dourado, cruz discreta e mensagem de paz na tela inicial e no player dos APKs,
                    sem precisar reinstalar o aplicativo.
                  </p>
                </div>
                <label className="relative inline-flex items-center gap-2.5 cursor-pointer shrink-0 select-none min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={draft.christianThemeEnabled}
                    onChange={(e) =>
                      setDraft({ ...draft, christianThemeEnabled: e.target.checked })
                    }
                    className="sr-only peer"
                  />
                  <span className="w-11 h-6 rounded-full bg-slate-700 peer-checked:bg-amber-500 transition-colors relative">
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                        draft.christianThemeEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                  <span className="text-xs font-semibold text-slate-100 whitespace-nowrap">
                    {draft.christianThemeEnabled ? 'Ativado' : 'Desativado'}
                  </span>
                </label>
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-300 mb-2">Cor de destaque</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                {(Object.keys(ACCENT_PRESETS) as AccentKey[]).map((key) => {
                  const preset = ACCENT_PRESETS[key];
                  const selected = draft.accentColor === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDraft({ ...draft, accentColor: key })}
                      className={`min-h-[44px] px-2 py-2 rounded-lg border text-xs font-medium flex flex-col items-center gap-1.5 cursor-pointer transition-colors ${
                        selected
                          ? 'border-white/75 bg-[#1A202E] text-white'
                          : 'border-[#232A3B] bg-[#0B0E14] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full"
                        style={{ backgroundColor: preset.primary }}
                        aria-hidden="true"
                      />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Automatic Layout Theme Selector */}
          <div className="space-y-3 pt-5 border-t border-[#232A3B]">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Layout automático do player
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Escolha como o app abre nos celulares, TV Boxes e Android TVs. Ao salvar, todos os
                aparelhos ativos atualizam automaticamente.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {LAYOUT_THEME_OPTIONS.map((opt) => {
                const selected = draft.layoutTheme === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setDraft({ ...draft, layoutTheme: opt.key })}
                    className={`p-3.5 rounded-xl border text-left flex flex-col gap-2 cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#1A202E] text-white'
                        : 'border-[#232A3B] bg-[#0B0E14] text-slate-300 hover:border-slate-500'
                    }`}
                    style={selected ? { borderColor: accent.primary } : undefined}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="inline-flex items-center justify-center w-8 h-8 rounded-lg"
                        style={{
                          backgroundColor: selected ? accent.primary : 'rgba(255,255,255,0.05)',
                          color: selected ? '#FFFFFF' : '#94A3B8',
                        }}
                      >
                        <LayoutIcon theme={opt.key} />
                      </span>
                      {selected && (
                        <Check className="w-4 h-4 shrink-0" style={{ color: accent.text }} />
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-white">{opt.label}</p>
                      <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                        {opt.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Announcements Section */}
          <div className="space-y-3.5 pt-5 border-t border-[#232A3B]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                  <BellRing className="w-4 h-4" style={{ color: accent.text }} />
                  Tela de avisos dos clientes
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Envie comunicados de manutenção, vencimento ou novidades direto para o app dos
                  clientes.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer min-h-[36px] shrink-0">
                <input
                  type="checkbox"
                  checked={draft.announcementActive}
                  onChange={(e) => setDraft({ ...draft, announcementActive: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-600 bg-[#0B0E14] accent-amber-500"
                />
                Exibir aviso ativo
              </label>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="announcement-title" className="text-xs font-medium text-slate-300">
                  Título do aviso
                </label>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {draft.announcementTitle.length}/{SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX}
                </span>
              </div>
              <input
                id="announcement-title"
                type="text"
                maxLength={SCHEMA_LIMITS.ANNOUNCEMENT_TITLE_MAX}
                value={draft.announcementTitle}
                onChange={(e) => setDraft({ ...draft, announcementTitle: e.target.value })}
                placeholder="Ex.: Atualização de servidor programada"
                className="w-full min-h-[42px] bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="announcement-body" className="text-xs font-medium text-slate-300">
                  Mensagem completa
                </label>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {draft.announcementBody.length}/{SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX}
                </span>
              </div>
              <textarea
                id="announcement-body"
                rows={3}
                maxLength={SCHEMA_LIMITS.ANNOUNCEMENT_BODY_MAX}
                value={draft.announcementBody}
                onChange={(e) => setDraft({ ...draft, announcementBody: e.target.value })}
                placeholder="Digite o aviso que aparecerá ao abrir a tela de Avisos no APK..."
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none resize-none"
              />
            </div>
          </div>

          <div className="pt-5 border-t border-[#232A3B]">
            <label htmlFor="brand-disclaimer" className="block text-xs font-medium text-slate-300 mb-1">
              Aviso legal exibido no rodapé do player
            </label>
            <textarea
              id="brand-disclaimer"
              rows={2}
              maxLength={SCHEMA_LIMITS.DISCLAIMER_MAX}
              value={draft.disclaimerText}
              onChange={(e) => setDraft({ ...draft, disclaimerText: e.target.value })}
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none resize-none"
            />
          </div>

          {error && (
            <p className="text-xs text-rose-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#232A3B]">
            <button
              type="button"
              onClick={() => {
                setDraft({
                  appName: DEFAULT_BRANDING.appName,
                  tagline: DEFAULT_BRANDING.tagline,
                  logoUrl: DEFAULT_BRANDING.logoUrl,
                  backdropUrl: DEFAULT_BRANDING.backdropUrl,
                  firstAccessBackdropUrl: DEFAULT_FIRST_ACCESS_BACKDROP_PATH,
                  accentColor: DEFAULT_BRANDING.accentColor,
                  supportContact: DEFAULT_BRANDING.supportContact,
                  disclaimerText: DEFAULT_BRANDING.disclaimerText,
                  layoutTheme: DEFAULT_BRANDING.layoutTheme ?? 'hub',
                  announcementTitle: DEFAULT_BRANDING.announcementTitle ?? '',
                  announcementBody: DEFAULT_BRANDING.announcementBody ?? '',
                  announcementActive: Boolean(DEFAULT_BRANDING.announcementActive),
                  christianThemeEnabled: Boolean(DEFAULT_BRANDING.christianThemeEnabled),
                });
                setError('');
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restaurar padrão
            </button>

            <div className="flex items-center gap-3">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                  <Check className="w-3.5 h-3.5" />
                  Sincronizado com os APKs
                </span>
              )}
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-5 py-2.5 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {saving ? 'Salvando...' : 'Salvar e sincronizar'}
              </button>
            </div>
          </div>
        </form>

        {/* Live preview */}
        <div className="xl:col-span-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-400">Prévia ao vivo do APK</p>
            <span className="text-xs font-medium text-slate-300">
              {LAYOUT_THEME_OPTIONS.find((o) => o.key === draft.layoutTheme)?.label}
            </span>
          </div>

          <div
            className={`relative aspect-video rounded-xl overflow-hidden border flex flex-col justify-between p-4 ${
              draft.christianThemeEnabled ? 'border-amber-400/45' : 'border-[#232A3B]'
            }`}
            style={{
              background: draft.christianThemeEnabled
                ? 'radial-gradient(circle at 80% 18%, rgba(251,191,36,0.22), transparent 55%), #07090D'
                : `radial-gradient(circle at 20% 20%, ${accent.soft}, transparent 60%), #07090D`,
            }}
          >
            {draft.christianThemeEnabled ? (
              <img
                src={christianBackdropAsset}
                alt="Prévia do Tema Cristão"
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-70"
              />
            ) : canShowBackdropImg ? (
              <img
                src={draft.backdropUrl}
                alt="Prévia do plano de fundo selecionado"
                referrerPolicy="no-referrer"
                onError={() => setPreviewFailed(true)}
                className="absolute inset-0 w-full h-full object-cover opacity-45"
              />
            ) : null}
            <div className="absolute inset-0 bg-gradient-to-t from-[#07090D]/92 via-[#07090D]/52 to-[#07090D]/38" />

            {/* Top bar preview */}
            <div className="relative z-10 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BrandLogo
                  logoUrl={draft.logoUrl}
                  appName={draft.appName || 'VeloPlayer'}
                  accentPrimary={accent.primary}
                  size="sm"
                />
                <span className="font-display text-xs sm:text-sm font-bold text-white truncate">
                  {draft.appName || 'VeloPlayer'}
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-200 tabular-nums">19:45</span>
            </div>

            {/* Active announcement banner preview */}
            {draft.announcementActive && hasAnnouncementText && (
              <div
                className="relative z-10 px-2.5 py-1.5 rounded-lg border bg-[#0B0E14]/90 flex items-center gap-2 text-[11px] text-slate-100"
                style={{ borderColor: accent.border }}
              >
                <BellRing className="w-3.5 h-3.5 shrink-0" style={{ color: accent.text }} />
                <span className="truncate font-medium">
                  {draft.announcementTitle.trim() || draft.announcementBody.trim()}
                </span>
              </div>
            )}

            {/* Layout mini wireframe */}
            {draft.layoutTheme === 'hub' ? (
              <div className="relative z-10 grid grid-cols-3 gap-2">
                {['Ao vivo', 'Filmes', 'Séries', 'Favoritos', 'Avisos', 'Atualizar'].map((tile, i) => (
                  <div
                    key={tile}
                    className="rounded-lg border border-white/10 bg-[#121620]/85 px-2 py-2.5 flex flex-col justify-between"
                    style={i === 0 ? { borderColor: accent.primary } : undefined}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-sm"
                      style={{ backgroundColor: i === 0 ? accent.primary : 'rgba(148,163,184,0.35)' }}
                    />
                    <span className="text-[10px] font-semibold text-white mt-2 truncate">{tile}</span>
                  </div>
                ))}
              </div>
            ) : draft.layoutTheme === 'compact' ? (
              <div className="relative z-10 flex gap-2 flex-1 min-h-0 my-2">
                <div className="w-1/4 rounded-lg bg-[#121620]/85 border border-white/10 p-1.5 space-y-1">
                  <div className="h-2.5 rounded bg-white/15" />
                  <div className="h-2 rounded bg-white/5" />
                  <div className="h-2 rounded bg-white/5" />
                </div>
                <div className="flex-1 rounded-lg bg-[#121620]/85 border border-white/10 p-1.5 space-y-1.5">
                  <div className="h-4 rounded bg-white/10 border" style={{ borderColor: accent.primary }} />
                  <div className="h-4 rounded bg-white/5" />
                  <div className="h-4 rounded bg-white/5" />
                </div>
              </div>
            ) : (
              <div className="relative z-10 flex gap-2 flex-1 min-h-0 my-2">
                <div className="w-1/4 rounded-lg bg-[#121620]/85 border border-white/10 p-1.5 space-y-1">
                  <div className="h-2.5 rounded bg-white/15" />
                  <div className="h-2 rounded bg-white/5" />
                  <div className="h-2 rounded bg-white/5" />
                </div>
                <div className="flex-1 grid grid-cols-3 gap-1.5">
                  {[0, 1, 2, 3, 4, 5].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-md bg-[#121620]/90 border border-white/10"
                      style={idx === 0 ? { borderColor: accent.primary } : undefined}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="relative z-10 flex items-center justify-between gap-2 text-[10px] text-slate-300">
              <span className="truncate">{draft.tagline || 'Subtítulo do reprodutor.'}</span>
              {draft.supportContact && (
                <span className="shrink-0 truncate max-w-[45%]">{draft.supportContact}</span>
              )}
            </div>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">{draft.disclaimerText}</p>
        </div>
      </div>
    </div>
  );
}

