import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Archive,
  Check,
  Code2,
  Copy,
  Download,
  FileJson,
  Loader2,
  Upload,
} from 'lucide-react';
import type { CourseModule, CourseTopic } from '../types';
import { injectVideosIntoCourseHtml } from '../utils/courseParser';
import {
  downloadOfflineCoursePackageZip,
  downloadProjectCodeZip,
  downloadVideosOnlyZip,
  type StudioBackupPayload,
} from '../utils/packageExporter';
import type { ExportVideoResult } from '../utils/videoEngine';

interface HtmlIntegrationViewProps {
  modules: CourseModule[];
  customTopics: CourseTopic[];
  rawHtml: string;
  sourceName: string;
  youtubeMap: Record<string, string>;
  exportedVideos: Record<string, ExportVideoResult>;
  backup: StudioBackupPayload;
  onUpdateYoutubeId: (topicKey: string, value: string) => void;
  onLoadCustomHtml: (rawHtml: string, fileName: string) => void;
  onImportBackup: (backup: StudioBackupPayload) => void;
}

export function HtmlIntegrationView({
  modules,
  customTopics,
  rawHtml,
  sourceName,
  youtubeMap,
  exportedVideos,
  backup,
  onUpdateYoutubeId,
  onLoadCustomHtml,
  onImportBackup,
}: HtmlIntegrationViewProps) {
  const [selectedModId, setSelectedModId] = useState<number>(1);
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<'code' | 'course' | 'videos' | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const htmlInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const selectedModule = modules.find((m) => m.id === selectedModId) || modules[0];

  const cleanVideosObj = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(youtubeMap)) {
      if (!/^\d+-\d+$/.test(k)) continue;
      const val = v.trim();
      if (val) out[k] = val;
    }
    return out;
  }, [youtubeMap]);

  const snippet = useMemo(() => `videos:${JSON.stringify(cleanVideosObj)}`, [cleanVideosObj]);

  async function handleCopySnippet() {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  function handleDownloadUpdatedHtml() {
    const updated = injectVideosIntoCourseHtml(rawHtml, cleanVideosObj);
    const blob = new Blob([updated], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'curso-topografia-com-videos.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleDownloadFullProgram() {
    setBusyAction('code');
    setNotice(null);
    try {
      await downloadProjectCodeZip(backup, exportedVideos);
      setNotice({
        type: 'ok',
        text: `VTN Studio completo baixado (código-fonte + ${customTopics.length} aula(s) extra(s) + roteiros/vozes + ${exportedCount} vídeo(s)).`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao empacotar o programa completo.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDownloadOfflineCourse() {
    setBusyAction('course');
    setNotice(null);
    try {
      const { videoCount } = await downloadOfflineCoursePackageZip({
        rawHtml,
        modules,
        customTopics,
        exportedVideos,
        youtubeMap: cleanVideosObj,
        backup,
      });
      setNotice({
        type: 'ok',
        text: `Pacote externo do curso baixado com ${videoCount} vídeo(s) local(is) e ${customTopics.length} aula(s) extra(s). Extraia o ZIP e abra index.html.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao gerar pacote offline do curso.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDownloadAllVideos() {
    setBusyAction('videos');
    setNotice(null);
    try {
      const count = await downloadVideosOnlyZip(exportedVideos);
      setNotice({
        type: 'ok',
        text: `${count} vídeo(s) compactado(s) em videos-vtn-exportados.zip.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao baixar vídeos em ZIP.',
      });
    } finally {
      setBusyAction(null);
    }
  }

  function handleExportBackupJson() {
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vtn-backup.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleBackupUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as StudioBackupPayload;
      if (!parsed || parsed.version !== 1) {
        throw new Error('Arquivo de backup inválido.');
      }
      onImportBackup(parsed);
      setNotice({
        type: 'ok',
        text: `Backup restaurado com ${parsed.customTopics?.length || 0} aula(s) extra(s) e roteiros.`,
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Não foi possível importar o arquivo JSON.',
      });
    } finally {
      e.target.value = '';
    }
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);
    try {
      const text = await file.text();
      onLoadCustomHtml(text, file.name);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Arquivo HTML incompatível com o formato VTN.',
      });
    } finally {
      e.target.value = '';
    }
  }

  const mappedCount = Object.keys(cleanVideosObj).length;
  const exportedCount = Object.keys(exportedVideos).length;

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#1E2924] pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA69F] tabular-nums">
            Base ativa: <span className="font-mono text-[#C7D3CC]">{sourceName}</span> ·{' '}
            {customTopics.length} aula(s) extra(s) · {exportedCount} vídeo(s) pronto(s) ·{' '}
            {mappedCount} link(s) YouTube
          </p>
          <h1 className="font-display text-3xl font-bold text-white">
            Exportar Externo &amp; Integrar HTML
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#9AA69F]">
            Baixe o programa completo pronto para rodar fora da plataforma (sem refazer nada do
            zero) ou exporte o curso HTML com todos os vídeos gerados embutidos para abrir direto no
            navegador.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={htmlInputRef}
            type="file"
            accept=".html,.htm"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => htmlInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#26332D] bg-[#101613] px-3.5 py-2 text-xs font-semibold text-[#C7D3CC] hover:border-[#18D20E] hover:text-white"
          >
            <Upload className="h-3.5 w-3.5 text-[#18D20E]" />
            Carregar outro HTML
          </button>

          <button
            type="button"
            onClick={handleCopySnippet}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#26332D] bg-[#101613] px-3.5 py-2 text-xs font-semibold text-white hover:border-[#18D20E]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[#18D20E]" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copiado' : 'Copiar CFG.videos'}
          </button>

          <button
            type="button"
            onClick={handleDownloadUpdatedHtml}
            className="inline-flex items-center gap-2 rounded-lg border border-[#26332D] bg-[#101613] px-3.5 py-2 text-xs font-bold text-white hover:border-[#18D20E]"
          >
            <Download className="h-4 w-4 text-[#18D20E]" />
            Só HTML (YouTube)
          </button>
        </div>
      </div>

      {/* External Export Packages */}
      <section className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col justify-between rounded-xl border border-[#24442C] bg-[#101A13] p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#18D20E]">
              <Code2 className="h-4 w-4" />
              PROGRAMA COMPLETO PARA RODAR FORA
            </div>
            <h2 className="mt-2 font-display text-lg font-bold text-white">
              VTN Studio Completo (.zip)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9AA69F]">
              Baixa o programa inteiro pronto para rodar fora: código-fonte, HTML do curso,{' '}
              {customTopics.length} aula(s) extra(s), roteiros, locuções já geradas e{' '}
              {exportedCount} vídeo(s) exportado(s).
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadFullProgram}
            disabled={busyAction !== null}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#18D20E] px-4 py-2.5 text-xs font-bold text-[#081008] hover:bg-[#24E619] disabled:opacity-50"
          >
            {busyAction === 'code' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            Baixar VTN Studio Completo (.zip)
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-[#1E2924] bg-[#101613] p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9EE69B]">
              <Archive className="h-4 w-4 text-[#18D20E]" />
              CURSO OFFLINE + VÍDEOS EMBUTIDOS
            </div>
            <h2 className="mt-2 font-display text-lg font-bold text-white">
              HTML do Curso + Vídeos (.zip)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9AA69F]">
              Gera o arquivo <code className="text-[#C7D3CC]">index.html</code> do curso com suas
              aulas extras e a pasta <code className="text-[#C7D3CC]">videos/</code> contendo os{' '}
              {exportedCount} vídeo(s) já exportado(s) tocando direto sem precisar do YouTube.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadOfflineCourse}
              disabled={busyAction !== null}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#28472F] bg-[#142318] px-3 py-2.5 text-xs font-bold text-white hover:border-[#18D20E] disabled:opacity-50"
            >
              {busyAction === 'course' ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#18D20E]" />
              ) : (
                <Download className="h-4 w-4 text-[#18D20E]" />
              )}
              Curso + Vídeos (.zip)
            </button>
            <button
              type="button"
              onClick={handleDownloadAllVideos}
              disabled={busyAction !== null || exportedCount === 0}
              title="Baixar somente os vídeos já renderizados em um arquivo ZIP"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2.5 text-xs font-semibold text-[#C7D3CC] hover:border-[#18D20E] disabled:opacity-40"
            >
              {busyAction === 'videos' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Só Vídeos ({exportedCount})
            </button>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-[#1E2924] bg-[#101613] p-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#C7D3CC]">
              <FileJson className="h-4 w-4 text-[#18D20E]" />
              BACKUP PORTÁTIL DE AULAS E ROTEIROS
            </div>
            <h2 className="mt-2 font-display text-lg font-bold text-white">
              Salvar / Restaurar Estado
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9AA69F]">
              Exporte ou importe seu arquivo <code className="text-[#C7D3CC]">vtn-backup.json</code>{' '}
              para levar suas aulas novas, roteiros, pontos de foco e configurações entre navegadores
              ou instalações externas.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportBackupJson}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2.5 text-xs font-semibold text-white hover:border-[#18D20E]"
            >
              <Download className="h-3.5 w-3.5 text-[#18D20E]" />
              Exportar JSON
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept=".json"
              onChange={handleBackupUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2.5 text-xs font-semibold text-[#C7D3CC] hover:border-[#18D20E] hover:text-white"
            >
              <Upload className="h-3.5 w-3.5 text-[#18D20E]" />
              Importar JSON
            </button>
          </div>
        </div>
      </section>

      {notice && (
        <div
          className={`mb-5 rounded-lg border px-4 py-2.5 text-xs ${
            notice.type === 'ok'
              ? 'border-[#1E3B26] bg-[#101C14] text-[#C8F7C5]'
              : 'border-[#5E2623] bg-[#221212] text-[#FFB4AF]'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]">
        {/* Topic-to-YouTube ID Mapping Table */}
        <section className="rounded-xl border border-[#1E2924] bg-[#101613] p-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold text-white">Mapeamento YouTube (Opcional)</h2>
            <select
              value={selectedModId}
              onChange={(e) => setSelectedModId(Number(e.target.value))}
              className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-1.5 text-sm text-white"
            >
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  Módulo {m.id}: {m.shortTitle}
                </option>
              ))}
            </select>
          </div>

          {selectedModule && (
            <div className="space-y-2.5">
              {selectedModule.topics.map((tp) => {
                const exported = exportedVideos[tp.key];
                return (
                  <div
                    key={tp.key}
                    className="grid grid-cols-1 items-center gap-3 rounded-lg border border-[#1E2924] bg-[#0B0F0D] p-3 sm:grid-cols-[minmax(0,1fr)_220px]"
                  >
                    <div>
                      <div className="flex items-center gap-2 text-xs text-[#9AA69F] tabular-nums">
                        <span className="font-mono text-[#18D20E]">
                          {tp.isCustom ? 'EXTRA' : `"${tp.key}"`}
                        </span>
                        {exported && (
                          <span className="text-[#9EE69B]">· Vídeo .webm pronto para pacote ZIP</span>
                        )}
                      </div>
                      <p className="text-sm font-medium text-white">{tp.title}</p>
                    </div>

                    <input
                      type="text"
                      value={youtubeMap[tp.key] || ''}
                      onChange={(e) => onUpdateYoutubeId(tp.key, e.target.value)}
                      disabled={Boolean(tp.isCustom)}
                      placeholder={tp.isCustom ? 'Embutido no pacote offline' : 'ID do YouTube (opcional)'}
                      className="rounded-lg border border-[#26332D] bg-[#101613] px-2.5 py-2 font-mono text-xs text-white placeholder-[#6D7B73] focus:border-[#18D20E] focus:outline-none disabled:opacity-50"
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Live CFG.videos Preview */}
        <aside className="flex flex-col gap-3 rounded-xl border border-[#1E2924] bg-[#101613] p-4">
          <h2 className="font-display text-lg font-bold text-white">Prévia de CFG.videos</h2>
          <p className="text-xs text-[#9AA69F]">
            No pacote <strong>Curso + Vídeos (.zip)</strong>, o HTML usa os arquivos locais da pasta{' '}
            <code className="text-[#C7D3CC]">videos/</code> automaticamente e recorre aos IDs abaixo
            para tópicos hospedados no YouTube.
          </p>
          <pre className="max-h-[420px] flex-1 overflow-auto rounded-lg border border-[#1E2924] bg-[#0B0F0D] p-3 font-mono text-xs leading-relaxed text-[#9EE69B]">
            {`videos: ${JSON.stringify(cleanVideosObj, null, 2)}`}
          </pre>
        </aside>
      </div>
    </div>
  );
}
