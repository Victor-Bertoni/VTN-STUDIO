import { useRef, useState } from 'react';
import { Archive, Download, Layers, Loader2, Play, Square, Trash2 } from 'lucide-react';
import type {
  AvatarStyle,
  BatchQueueItem,
  CourseModule,
  CourseTopic,
  TopicProjectState,
  VideoResolution,
  VoiceName,
} from '../types';
import { requestAiScriptPolish, requestSceneTts } from '../utils/audioUtils';
import { estimateSpeechDuration } from '../utils/lessonBuilder';
import {
  downloadOfflineCoursePackageZip,
  downloadVideosOnlyZip,
  type StudioBackupPayload,
} from '../utils/packageExporter';
import { exportLessonVideo, type ExportVideoResult } from '../utils/videoEngine';

interface BatchRenderViewProps {
  queue: BatchQueueItem[];
  modules: CourseModule[];
  customTopics: CourseTopic[];
  rawHtml: string;
  youtubeMap: Record<string, string>;
  backup: StudioBackupPayload;
  topicsByKey: Record<string, CourseTopic>;
  projects: Record<string, TopicProjectState>;
  exportedVideos: Record<string, ExportVideoResult>;
  onUpdateQueueItem: (topicKey: string, patch: Partial<BatchQueueItem>) => void;
  onRemoveQueueItem: (topicKey: string) => void;
  onClearQueue: () => void;
  onUpdateProject: (topicKey: string, updater: (prev: TopicProjectState) => TopicProjectState) => void;
  onSaveExport: (topicKey: string, result: ExportVideoResult) => void;
  onOpenInStudio: (topic: CourseTopic) => void;
  onAddAllModulesToBatch: () => void;
  onAddModuleToBatch: (mod: CourseModule) => void;
}

export function BatchRenderView({
  queue,
  modules,
  customTopics,
  rawHtml,
  youtubeMap,
  backup,
  topicsByKey,
  projects,
  exportedVideos,
  onUpdateQueueItem,
  onRemoveQueueItem,
  onClearQueue,
  onUpdateProject,
  onSaveExport,
  onOpenInStudio,
  onAddAllModulesToBatch,
  onAddModuleToBatch,
}: BatchRenderViewProps) {
  const [voice, setVoice] = useState<VoiceName>('Kore');
  const [resolution, setResolution] = useState<VideoResolution>('720p');
  const [avatarStyle, setAvatarStyle] = useState<AvatarStyle>('engenheiro');
  const [generateVoice, setGenerateVoice] = useState(true);
  const [polishScript, setPolishScript] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [zipBusy, setZipBusy] = useState<'videos' | 'course' | null>(null);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function handleRunBatch() {
    if (queue.length === 0 || isRunning) return;
    setIsRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    for (const item of queue) {
      if (controller.signal.aborted) break;
      if (item.status === 'done') continue;

      const topic = topicsByKey[item.topicKey];
      const project = projects[item.topicKey];
      if (!topic || !project) continue;

      let workingScenes = project.scenes;

      try {
        if (polishScript) {
          onUpdateQueueItem(item.topicKey, { status: 'scripting', progress: 10, error: undefined });
          const polished = await requestAiScriptPolish(topic, workingScenes);
          workingScenes = workingScenes.map((sc) => {
            const match = polished.find((p) => p.id === sc.id);
            if (!match) return sc;
            return {
              ...sc,
              narration: match.narration,
              subtitle: match.subtitle,
              audioBase64: undefined,
              audioDurationSec: undefined,
              durationSec: estimateSpeechDuration(match.narration),
            };
          });
          onUpdateProject(item.topicKey, (prev) => ({
            ...prev,
            aiPolished: true,
            scenes: workingScenes,
          }));
        }

        if (generateVoice) {
          onUpdateQueueItem(item.topicKey, { status: 'tts', progress: 22, error: undefined });
          const voicedScenes = [];
          for (let i = 0; i < workingScenes.length; i++) {
            if (controller.signal.aborted) throw new Error('Cancelado.');
            const sc = workingScenes[i];
            if (sc.audioBase64) {
              voicedScenes.push(sc);
            } else {
              const { audioBase64, durationSec } = await requestSceneTts(sc.narration, voice);
              voicedScenes.push({
                ...sc,
                audioBase64,
                audioDurationSec: durationSec,
                durationSec: Math.max(2.5, Number((durationSec + 0.35).toFixed(2))),
              });
            }
            onUpdateQueueItem(item.topicKey, {
              progress: 22 + Math.round(((i + 1) / workingScenes.length) * 28),
            });
          }
          workingScenes = voicedScenes;
          onUpdateProject(item.topicKey, (prev) => ({
            ...prev,
            voice,
            avatarStyle,
            scenes: workingScenes,
          }));
        }

        onUpdateQueueItem(item.topicKey, { status: 'rendering', progress: 50 });
        const result = await exportLessonVideo({
          topic,
          scenes: workingScenes,
          resolution,
          showSubtitles,
          avatarStyle,
          signal: controller.signal,
          onProgress: (pct) => {
            onUpdateQueueItem(item.topicKey, { progress: 50 + Math.round(pct * 0.5) });
          },
        });

        onSaveExport(item.topicKey, result);
        onUpdateProject(item.topicKey, (prev) => ({
          ...prev,
          exportedAt: new Date().toISOString(),
        }));
        onUpdateQueueItem(item.topicKey, {
          status: 'done',
          progress: 100,
          videoUrl: result.url,
          fileName: result.fileName,
          durationSec: result.durationSec,
          fileSizeBytes: result.blob.size,
        });
      } catch (err) {
        if (controller.signal.aborted) break;
        onUpdateQueueItem(item.topicKey, {
          status: 'error',
          error: err instanceof Error ? err.message : 'Falha ao renderizar.',
        });
      }
    }

    setIsRunning(false);
    abortRef.current = null;
  }

  function handleStopBatch() {
    abortRef.current?.abort();
    setIsRunning(false);
  }

  async function handleDownloadVideosZip() {
    setZipBusy('videos');
    setBatchMessage(null);
    try {
      const count = await downloadVideosOnlyZip(exportedVideos);
      setBatchMessage(`${count} vídeo(s) salvo(s) em videos-vtn-exportados.zip.`);
    } catch (err) {
      setBatchMessage(err instanceof Error ? err.message : 'Erro ao compactar vídeos.');
    } finally {
      setZipBusy(null);
    }
  }

  async function handleDownloadCourseWithVideos() {
    setZipBusy('course');
    setBatchMessage(null);
    try {
      const { videoCount } = await downloadOfflineCoursePackageZip({
        rawHtml,
        modules,
        customTopics,
        exportedVideos,
        youtubeMap,
        backup,
      });
      setBatchMessage(
        `Pacote externo salvo com ${videoCount} vídeo(s) e HTML do curso pronto para abrir fora.`,
      );
    } catch (err) {
      setBatchMessage(err instanceof Error ? err.message : 'Erro ao gerar pacote externo.');
    } finally {
      setZipBusy(null);
    }
  }

  const completedCount = queue.filter((q) => q.status === 'done').length;
  const totalExportedCount = Object.keys(exportedVideos).length;
  const totalAvailableLessons = Object.keys(topicsByKey).length;

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#1E2924] pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA69F] tabular-nums">
            {queue.length} aula(s) na fila · {completedCount} concluída(s) · {totalExportedCount}{' '}
            vídeo(s) pronto(s)
          </p>
          <h1 className="font-display text-3xl font-bold text-white">Renderização em Lote</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isRunning && (
            <button
              type="button"
              onClick={onAddAllModulesToBatch}
              disabled={queue.length >= totalAvailableLessons}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#28472F] bg-[#142318] px-3 py-2 text-xs font-semibold text-[#C8F7C5] hover:border-[#18D20E] disabled:opacity-45"
            >
              <Layers className="h-3.5 w-3.5 text-[#18D20E]" />
              Selecionar Todos os Lotes ({totalAvailableLessons})
            </button>
          )}
          {totalExportedCount > 0 && !isRunning && (
            <>
              <button
                type="button"
                onClick={handleDownloadVideosZip}
                disabled={zipBusy !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#26332D] bg-[#101613] px-3 py-2 text-xs font-semibold text-[#E9EFEB] hover:border-[#18D20E] disabled:opacity-50"
              >
                {zipBusy === 'videos' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#18D20E]" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-[#18D20E]" />
                )}
                Baixar Vídeos ({totalExportedCount}) .zip
              </button>
              <button
                type="button"
                onClick={handleDownloadCourseWithVideos}
                disabled={zipBusy !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#28472F] bg-[#142318] px-3 py-2 text-xs font-semibold text-[#C8F7C5] hover:border-[#18D20E] disabled:opacity-50"
              >
                {zipBusy === 'course' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#18D20E]" />
                ) : (
                  <Archive className="h-3.5 w-3.5 text-[#18D20E]" />
                )}
                Curso + Vídeos (.zip)
              </button>
            </>
          )}

          {queue.length > 0 && !isRunning && (
            <button
              type="button"
              onClick={onClearQueue}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#26332D] bg-[#101613] px-3 py-2 text-xs font-medium text-[#C7D3CC] hover:border-[#FF7B72]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Limpar fila
            </button>
          )}

          {isRunning ? (
            <button
              type="button"
              onClick={handleStopBatch}
              className="inline-flex items-center gap-2 rounded-lg border border-[#5E2623] bg-[#221212] px-4 py-2 text-xs font-bold text-[#FFB4AF]"
            >
              <Square className="h-3.5 w-3.5" />
              Parar Lote
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRunBatch}
              disabled={queue.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-[#18D20E] px-4 py-2.5 text-xs font-bold text-[#081008] hover:bg-[#24E619] disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              Renderizar Fila ({queue.length})
            </button>
          )}
        </div>
      </div>

      {batchMessage && (
        <div className="mb-4 rounded-lg border border-[#1E3B26] bg-[#101C14] px-4 py-2.5 text-xs text-[#C8F7C5]">
          {batchMessage}
        </div>
      )}

      {/* Batch Configuration */}
      <div className="mb-6 grid grid-cols-1 gap-4 rounded-xl border border-[#1E2924] bg-[#101613] p-4 sm:grid-cols-2 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-xs text-[#9AA69F]">
          Avatar falante
          <select
            value={avatarStyle}
            disabled={isRunning}
            onChange={(e) => setAvatarStyle(e.target.value as AvatarStyle)}
            className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-2.5 py-2 text-sm text-white"
          >
            <option value="engenheiro">Engenheiro VTN</option>
            <option value="instrutora">Instrutora VTN</option>
            <option value="drone">Drone VTN</option>
            <option value="oculto">Sem avatar</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-[#9AA69F]">
          Voz padrão
          <select
            value={voice}
            disabled={isRunning}
            onChange={(e) => setVoice(e.target.value as VoiceName)}
            className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-2.5 py-2 text-sm text-white"
          >
            <option value="Kore">Kore — Clara e didática</option>
            <option value="Charon">Charon — Grave e técnica</option>
            <option value="Puck">Puck — Ágil e objetiva</option>
            <option value="Fenrir">Fenrir — Firme e instrutiva</option>
            <option value="Zephyr">Zephyr — Suave e natural</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs text-[#9AA69F]">
          Resolução
          <select
            value={resolution}
            disabled={isRunning}
            onChange={(e) => setResolution(e.target.value as VideoResolution)}
            className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-2.5 py-2 text-sm text-white"
          >
            <option value="720p">720p (Rápido)</option>
            <option value="1080p">1080p (Full HD)</option>
          </select>
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#212D27] bg-[#0B0F0D] px-3 py-2 text-xs text-[#E9EFEB]">
          <input
            type="checkbox"
            checked={generateVoice}
            disabled={isRunning}
            onChange={(e) => setGenerateVoice(e.target.checked)}
            className="h-4 w-4 accent-[#18D20E]"
          />
          Gerar locução TTS
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#212D27] bg-[#0B0F0D] px-3 py-2 text-xs text-[#E9EFEB]">
          <input
            type="checkbox"
            checked={polishScript}
            disabled={isRunning}
            onChange={(e) => setPolishScript(e.target.checked)}
            className="h-4 w-4 accent-[#18D20E]"
          />
          Aprimorar roteiro IA
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#212D27] bg-[#0B0F0D] px-3 py-2 text-xs text-[#E9EFEB] sm:col-span-2 lg:col-span-3">
          <input
            type="checkbox"
            checked={showSubtitles}
            disabled={isRunning}
            onChange={(e) => setShowSubtitles(e.target.checked)}
            className="h-4 w-4 accent-[#18D20E]"
          />
          Incluir legendas gravadas no vídeo
        </label>

        <div className="sm:col-span-2 lg:col-span-2">
          <select
            value=""
            disabled={isRunning}
            onChange={(e) => {
              const modId = Number(e.target.value);
              const mod = modules.find((m) => m.id === modId);
              if (mod) onAddModuleToBatch(mod);
            }}
            className="w-full rounded-lg border border-[#26332D] bg-[#0B0F0D] px-2.5 py-2 text-xs text-[#C7D3CC]"
          >
            <option value="">+ Adicionar módulo específico à fila...</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                Módulo {m.id}: {m.shortTitle} ({m.topics.length} aulas)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Queue List */}
      {queue.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#26332D] bg-[#101613] p-10 text-center">
          <p className="text-sm font-medium text-white">Nenhuma aula na fila de lote.</p>
          <p className="mt-1 text-xs text-[#9AA69F]">
            Selecione todos os módulos de uma vez ou adicione aulas individuais no Estúdio.
          </p>
          <button
            type="button"
            onClick={onAddAllModulesToBatch}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#18D20E] px-4 py-2.5 text-xs font-bold text-[#081008] hover:bg-[#24E619]"
          >
            <Layers className="h-4 w-4" />
            Selecionar Todos os Lotes ({totalAvailableLessons} aulas)
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {queue.map((item) => {
            const topic = topicsByKey[item.topicKey];
            const exported = exportedVideos[item.topicKey];
            const statusText =
              item.status === 'pending'
                ? 'Aguardando'
                : item.status === 'scripting'
                  ? 'Gerando roteiro IA…'
                  : item.status === 'tts'
                    ? 'Sintetizando voz pt-BR…'
                    : item.status === 'rendering'
                      ? 'Renderizando vídeo…'
                      : item.status === 'done'
                        ? 'Concluído'
                        : item.error || 'Erro';

            return (
              <div
                key={item.topicKey}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#1E2924] bg-[#101613] p-4"
              >
                <div className="min-w-[240px] flex-1">
                  <div className="flex items-center gap-2 text-xs text-[#9AA69F] tabular-nums">
                    <span className="font-mono text-[#18D20E]">
                      {item.isModuleSummary
                        ? `M${item.moduleId} · RESUMO`
                        : item.isCustom
                          ? `M${item.moduleId} · EXTRA`
                          : `${item.moduleId}.${item.topicIndex + 1}`}
                    </span>
                    <span>·</span>
                    <span className={item.status === 'error' ? 'text-[#FF7B72]' : ''}>
                      {statusText}
                    </span>
                  </div>
                  <p className="font-display text-lg font-bold text-white">{item.title}</p>
                  {(item.status === 'scripting' ||
                    item.status === 'tts' ||
                    item.status === 'rendering') && (
                    <div className="mt-2 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-[#1C2621]">
                      <div
                        className="h-full bg-[#18D20E] transition-all duration-150"
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {(item.videoUrl || exported) && (
                    <a
                      href={item.videoUrl || exported?.url}
                      download={item.fileName || exported?.fileName}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#18D20E] px-3 py-2 text-xs font-bold text-[#081008]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Baixar
                    </a>
                  )}

                  {topic && (
                    <button
                      type="button"
                      onClick={() => onOpenInStudio(topic)}
                      className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2 text-xs text-[#E9EFEB] hover:border-[#18D20E]"
                    >
                      Estúdio
                    </button>
                  )}

                  {!isRunning && (
                    <button
                      type="button"
                      onClick={() => onRemoveQueueItem(item.topicKey)}
                      aria-label="Remover da fila"
                      className="rounded-lg border border-[#26332D] bg-[#0B0F0D] p-2 text-[#9AA69F] hover:text-[#FF7B72]"
                    >
                      {item.status === 'rendering' || item.status === 'tts' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
