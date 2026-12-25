import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  DownloadCloud,
  ExternalLink,
  Info,
  ShieldCheck,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  SCHEMA_LIMITS,
  type WorkspaceBranding,
} from '../types';
import type { AppUpdateDraft } from '../hooks/useWorkspace';
import { isValidOptionalHttpsUrl, sanitizeQuotaMessage } from '../lib/validators';

interface AppUpdatesViewProps {
  branding: WorkspaceBranding;
  deviceCount: number;
  onSave: (draft: AppUpdateDraft) => Promise<number | undefined>;
}

export function AppUpdatesView({ branding, deviceCount, onSave }: AppUpdatesViewProps) {
  const accent = ACCENT_PRESETS[branding.accentColor] ?? ACCENT_PRESETS.amber;

  const [versionCode, setVersionCode] = useState(String(branding.latestVersionCode ?? 1));
  const [versionName, setVersionName] = useState(branding.latestVersionName ?? '1.0.0');
  const [apkUrl, setApkUrl] = useState(branding.apkDownloadUrl ?? '');
  const [notes, setNotes] = useState(branding.updateNotes ?? '');
  const [mandatory, setMandatory] = useState(Boolean(branding.updateMandatory));
  const [active, setActive] = useState(Boolean(branding.updateActive));

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    setVersionCode(String(branding.latestVersionCode ?? 1));
    setVersionName(branding.latestVersionName ?? '1.0.0');
    setApkUrl(branding.apkDownloadUrl ?? '');
    setNotes(branding.updateNotes ?? '');
    setMandatory(Boolean(branding.updateMandatory));
    setActive(Boolean(branding.updateActive));
  }, [
    branding.latestVersionCode,
    branding.latestVersionName,
    branding.apkDownloadUrl,
    branding.updateNotes,
    branding.updateMandatory,
    branding.updateActive,
  ]);

  const parsedCode = /^\d+$/.test(versionCode.trim()) ? parseInt(versionCode.trim(), 10) : 0;
  const urlValid = isValidOptionalHttpsUrl(apkUrl, SCHEMA_LIMITS.APK_URL_MAX);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (parsedCode < 1 || parsedCode > SCHEMA_LIMITS.VERSION_CODE_MAX) {
      setError('Informe um número de versão inteiro entre 1 e 1000000.');
      return;
    }
    if (!versionName.trim()) {
      setError('Informe o nome da versão (ex.: 1.2.0).');
      return;
    }
    if (!urlValid) {
      setError('O link direto do APK deve começar com https:// (segurança do Android).');
      return;
    }
    if (active && !apkUrl.trim()) {
      setError('Cole o link HTTPS direto do novo APK antes de ativar a atualização.');
      return;
    }

    setSaving(true);
    try {
      const pushed = await onSave({
        latestVersionCode: parsedCode,
        latestVersionName: versionName.trim(),
        apkDownloadUrl: apkUrl.trim(),
        updateNotes: notes.trim(),
        updateMandatory: mandatory,
        updateActive: active,
      });
      setSuccess(
        active
          ? `Atualização v${versionName.trim()} (código ${parsedCode}) publicada para ${pushed ?? deviceCount} aparelho(s).`
          : 'Configuração de atualização salva (aviso pausado para os clientes).',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : sanitizeQuotaMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
          Atualização do App (APK)
        </h1>
        <p className="text-sm text-slate-400 mt-1 max-w-2xl">
          Publique uma nova versão do APK para que todos os celulares, TV Box e Android TV detectem
          automaticamente, baixem o instalador e peçam para atualizar.
        </p>
      </div>

      {/* Practical hosting guidance */}
      <div className="bg-[#121620] border border-[#232A3B] rounded-xl p-4 sm:p-5 flex gap-3.5 items-start">
        <Info className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
        <div className="text-xs sm:text-sm text-slate-300 space-y-1.5 leading-relaxed">
          <p className="font-semibold text-white">Como enviar o arquivo APK novo:</p>
          <p>
            Como arquivos APK têm cerca de 15 a 50 MB (acima do limite do banco de dados), suba o
            novo <span className="font-mono text-slate-100">.apk</span> no{' '}
            <strong className="text-white">GitHub Releases</strong>, no seu servidor HTTPS ou no
            Dropbox (trocando <span className="font-mono">dl=0</span> por{' '}
            <span className="font-mono">dl=1</span>) e cole o link direto abaixo.
          </p>
          <p className="text-slate-400">
            Cada compilação no GitHub Actions usa código <span className="font-mono text-slate-200">10000 + número da execução</span> (ex.: <span className="font-mono text-slate-200">10005</span>). Use um código maior que o instalado para disparar o aviso. Se o novo APK tiver assinatura diferente da instalada, o próprio app detecta antes e oferece a <strong>atualização limpa sem conflito</strong> (salva em Downloads e remove a versão antiga).
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-[#121620] border border-[#232A3B] rounded-xl p-5 sm:p-6 space-y-5"
        >
          {/* Toggle: Active */}
          <label className="flex items-start justify-between gap-4 p-3.5 rounded-lg bg-[#0B0E14] border border-[#232A3B] cursor-pointer">
            <div>
              <p className="text-sm font-semibold text-white">Ativar atualização automática</p>
              <p className="text-xs text-slate-400 mt-0.5">
                Quando ativo, os APKs com código menor que o informado exibem o aviso de nova versão.
              </p>
            </div>
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              className="mt-1 h-5 w-5 rounded border-slate-600 bg-[#121620] shrink-0 cursor-pointer"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="apk-version-code" className="block text-xs font-medium text-slate-300 mb-1.5">
                Número da versão (código inteiro)
              </label>
              <input
                id="apk-version-code"
                type="number"
                min={1}
                max={SCHEMA_LIMITS.VERSION_CODE_MAX}
                step={1}
                required
                value={versionCode}
                onChange={(e) => setVersionCode(e.target.value)}
                placeholder="Ex.: 10005"
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                GitHub Actions gera 10000 + execução (ex.: 10001, 10002...).
              </p>
            </div>

            <div>
              <label htmlFor="apk-version-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                Nome da versão
              </label>
              <input
                id="apk-version-name"
                type="text"
                required
                maxLength={SCHEMA_LIMITS.VERSION_NAME_MAX}
                value={versionName}
                onChange={(e) => setVersionName(e.target.value)}
                placeholder="Ex.: 1.2.0"
                className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-white focus:outline-none"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Rótulo exibido na janela de atualização do cliente.
              </p>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="apk-download-url" className="text-xs font-medium text-slate-300">
                Link direto HTTPS do APK
              </label>
              {apkUrl.trim() && urlValid && (
                <a
                  href={apkUrl.trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
                >
                  Testar link
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <input
              id="apk-download-url"
              type="url"
              maxLength={SCHEMA_LIMITS.APK_URL_MAX}
              value={apkUrl}
              onChange={(e) => setApkUrl(e.target.value)}
              placeholder="https://github.com/seu-usuario/repo/releases/download/v1.2/VeloPlayer.apk"
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
            {!urlValid && apkUrl.trim() && (
              <p className="text-xs text-rose-400 mt-1">
                Use exclusivamente um link começando com https://.
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="apk-update-notes" className="text-xs font-medium text-slate-300">
                Novidades desta atualização (opcional)
              </label>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {notes.length}/{SCHEMA_LIMITS.UPDATE_NOTES_MAX}
              </span>
            </div>
            <textarea
              id="apk-update-notes"
              rows={3}
              maxLength={SCHEMA_LIMITS.UPDATE_NOTES_MAX}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex.: Novo visual 4K, abertura direta em tela cheia e correções para TV Box."
              className="w-full bg-[#0B0E14] border border-[#232A3B] focus:border-slate-500 rounded-lg px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none resize-none"
            />
          </div>

          <label className="flex items-start gap-3 p-3 rounded-lg bg-[#0B0E14] border border-[#232A3B] cursor-pointer">
            <input
              type="checkbox"
              checked={mandatory}
              onChange={(e) => setMandatory(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#121620] shrink-0 cursor-pointer"
            />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-medium text-white">
                Tornar atualização obrigatória
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Oculta o botão &quot;Depois&quot; e exige atualizar para continuar usando o app.
              </p>
            </div>
          </label>

          {error && (
            <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-950/50 border border-rose-500/35 rounded-lg p-3" role="alert">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="flex items-start gap-2 text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-500/35 rounded-lg p-3" role="status">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-400 tabular-nums">
              {deviceCount} {deviceCount === 1 ? 'aparelho cadastrado' : 'aparelhos cadastrados'}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer"
              style={{ backgroundColor: accent.primary }}
            >
              <DownloadCloud className="w-4 h-4" />
              {saving ? 'Publicando...' : 'Publicar atualização'}
            </button>
          </div>
        </form>

        {/* Live preview of the modal customers see inside the APK */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-[#0B0E14] border border-[#232A3B] rounded-xl p-5 space-y-4">
            <p className="text-xs font-medium text-slate-400">Prévia no aplicativo do cliente</p>

            <div className="bg-[#111726] border border-white/10 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: accent.soft }}
                >
                  <ArrowUpCircle className="w-5 h-5" style={{ color: accent.text }} />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-bold text-white truncate">
                    Atualização disponível
                  </p>
                  <p className="text-xs font-mono text-slate-400 tabular-nums">
                    v{versionName.trim() || '1.0.0'} · Código {parsedCode || 1}
                  </p>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                {notes.trim() || 'Melhorias de desempenho, estabilidade e compatibilidade com TV Box.'}
              </p>

              <div className="flex items-center gap-2 pt-1">
                <span
                  className="flex-1 text-center py-2 text-xs font-semibold text-white rounded-lg"
                  style={{ backgroundColor: accent.primary }}
                >
                  Atualizar agora
                </span>
                {!mandatory && (
                  <span className="px-4 py-2 text-xs font-medium text-slate-300 border border-white/15 rounded-lg">
                    Depois
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-start gap-2 text-[11px] text-slate-400 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                O app verifica automaticamente a integridade do arquivo (.apk) e exige conexão HTTPS
                antes de iniciar a instalação.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
