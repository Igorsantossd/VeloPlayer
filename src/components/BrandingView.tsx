import { useEffect, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import {
  ACCENT_PRESETS,
  DEFAULT_BRANDING,
  SCHEMA_LIMITS,
  type AccentKey,
  type WorkspaceBranding,
} from '../types';
import type { BrandingDraft } from '../hooks/useWorkspace';
import { isValidHttpUrl, sanitizeQuotaMessage } from '../lib/validators';
import { BrandLogo } from './BrandLogo';

interface BrandingViewProps {
  branding: WorkspaceBranding;
  onSave: (draft: BrandingDraft) => Promise<void>;
}

export function BrandingView({ branding, onSave }: BrandingViewProps) {
  const [draft, setDraft] = useState<BrandingDraft>({
    appName: branding.appName,
    tagline: branding.tagline,
    logoUrl: branding.logoUrl,
    backdropUrl: branding.backdropUrl,
    accentColor: branding.accentColor,
    supportContact: branding.supportContact,
    disclaimerText: branding.disclaimerText,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  useEffect(() => {
    setDraft({
      appName: branding.appName,
      tagline: branding.tagline,
      logoUrl: branding.logoUrl,
      backdropUrl: branding.backdropUrl,
      accentColor: branding.accentColor,
      supportContact: branding.supportContact,
      disclaimerText: branding.disclaimerText,
    });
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
      setTimeout(() => setSavedNotice(false), 3000);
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
          Marca (White-Label)
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Personalize o nome, logotipo, fundo, cores e contato enviados automaticamente aos APKs
          vinculados.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-7 bg-[#121620] border border-[#232A3B] rounded-xl p-6 space-y-5"
        >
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
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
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
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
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
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="brand-logo" className="block text-xs font-medium text-slate-300 mb-1">
              URL do logotipo (opcional, https://)
            </label>
            <input
              id="brand-logo"
              type="url"
              maxLength={SCHEMA_LIMITS.LOGO_URL_MAX}
              value={draft.logoUrl}
              onChange={(e) => setDraft({ ...draft, logoUrl: e.target.value })}
              placeholder="https://sua-marca.exemplo/logo.png"
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="brand-bg" className="block text-xs font-medium text-slate-300 mb-1">
              URL da imagem de fundo (opcional, https://)
            </label>
            <input
              id="brand-bg"
              type="url"
              maxLength={SCHEMA_LIMITS.BACKDROP_URL_MAX}
              value={draft.backdropUrl}
              onChange={(e) => setDraft({ ...draft, backdropUrl: e.target.value })}
              placeholder="https://sua-marca.exemplo/fundo.jpg"
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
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
                    className={`px-2 py-2 rounded-lg border text-xs font-medium flex flex-col items-center gap-1.5 cursor-pointer ${
                      selected
                        ? 'border-white/70 bg-[#1A202E] text-white'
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

          <div>
            <label htmlFor="brand-disclaimer" className="block text-xs font-medium text-slate-300 mb-1">
              Aviso exibido abaixo do player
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

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#232A3B]">
            <button
              type="button"
              onClick={() => {
                setDraft({ ...DEFAULT_BRANDING });
                setError('');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restaurar padrão
            </button>

            <div className="flex items-center gap-3">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                  <Check className="w-3.5 h-3.5" />
                  Marca sincronizada
                </span>
              )}
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: accent.primary }}
              >
                {saving ? 'Salvando...' : 'Salvar e sincronizar'}
              </button>
            </div>
          </div>
        </form>

        <div className="xl:col-span-5 space-y-3">
          <p className="text-xs font-medium text-slate-400">Prévia ao vivo do player</p>
          <div
            className="relative aspect-video rounded-xl overflow-hidden border border-[#232A3B] flex flex-col justify-between p-5"
            style={{
              background: `radial-gradient(circle at 25% 25%, ${accent.soft}, transparent 60%), #07090D`,
            }}
          >
            {canShowBackdropImg && (
              <img
                src={draft.backdropUrl}
                alt="Prévia do plano de fundo selecionado"
                referrerPolicy="no-referrer"
                onError={() => setPreviewFailed(true)}
                className="absolute inset-0 w-full h-full object-cover opacity-50"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#07090D]/95 via-[#07090D]/55 to-[#07090D]/35" />

            <div className="relative z-10 flex items-center gap-2.5">
              <BrandLogo
                logoUrl={draft.logoUrl}
                appName={draft.appName || 'VeloPlayer'}
                accentPrimary={accent.primary}
                size="sm"
              />
              <span className="font-display text-sm font-bold text-white truncate">
                {draft.appName || 'VeloPlayer'}
              </span>
            </div>

            <div className="relative z-10 space-y-2.5">
              <p className="text-xs text-slate-200 line-clamp-2">
                {draft.tagline || 'Subtítulo do reprodutor.'}
              </p>
              <div className="flex items-center justify-between gap-2">
                <span
                  className="inline-block px-3 py-1.5 rounded-md text-xs font-semibold text-white"
                  style={{ backgroundColor: accent.primary }}
                >
                  Carregar lista
                </span>
                {draft.supportContact && (
                  <span className="text-xs text-slate-300 truncate">{draft.supportContact}</span>
                )}
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">{draft.disclaimerText}</p>
        </div>
      </div>
    </div>
  );
}
