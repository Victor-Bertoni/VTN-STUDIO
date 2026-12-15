import { useMemo, useState } from 'react';
import { Check, Layers, Map, Play, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import type { CourseModule, CourseTopic, TopicProjectState } from '../types';
import type { ExportVideoResult } from '../utils/videoEngine';

interface ModulesBrowserViewProps {
  modules: CourseModule[];
  summaryTopicsByMod: Record<number, CourseTopic>;
  projects: Record<string, TopicProjectState>;
  exportedVideos: Record<string, ExportVideoResult>;
  batchKeys: Set<string>;
  onOpenInStudio: (topic: CourseTopic) => void;
  onAddToBatch: (topic: CourseTopic) => void;
  onAddModuleToBatch: (mod: CourseModule) => void;
  onAddAllModulesToBatch: () => void;
  onOpenNewLessonModal: () => void;
  onDeleteCustomLesson: (topicKey: string) => void;
}

export function ModulesBrowserView({
  modules,
  summaryTopicsByMod,
  projects,
  exportedVideos,
  batchKeys,
  onOpenInStudio,
  onAddToBatch,
  onAddModuleToBatch,
  onAddAllModulesToBatch,
  onOpenNewLessonModal,
  onDeleteCustomLesson,
}: ModulesBrowserViewProps) {
  const [query, setQuery] = useState('');
  const [selectedModId, setSelectedModId] = useState<number | 'all'>('all');
  const [openMaps, setOpenMaps] = useState<Record<number, boolean>>({});

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return modules
      .filter((m) => selectedModId === 'all' || m.id === selectedModId)
      .map((m) => ({
        ...m,
        topics: m.topics.filter(
          (tp) =>
            !q ||
            tp.title.toLowerCase().includes(q) ||
            tp.caption.toLowerCase().includes(q) ||
            m.title.toLowerCase().includes(q),
        ),
      }))
      .filter((m) => m.topics.length > 0);
  }, [modules, query, selectedModId]);

  const totalTopics = modules.reduce((acc, m) => acc + m.topics.length, 0);
  const totalExercises = modules.reduce((acc, m) => acc + m.exercisesCount, 0);
  const exportedCount = Object.keys(exportedVideos).length;

  function toggleMap(modId: number) {
    setOpenMaps((prev) => ({ ...prev, [modId]: !prev[modId] }));
  }

  return (
    <div className="mx-auto max-w-[1320px] px-4 py-6 lg:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#1E2924] pb-5">
        <div>
          <p className="text-xs font-medium text-[#9AA69F] tabular-nums">
            {modules.length} módulos · {totalTopics} tópicos · {totalExercises} exercícios resolvidos ·{' '}
            {exportedCount} vídeos exportados
          </p>
          <h1 className="font-display text-3xl font-bold text-white">Currículo de Topografia</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#7D8C84]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar tópicos ou diagramas..."
              className="w-60 rounded-lg border border-[#26332D] bg-[#101613] py-2 pr-3 pl-9 text-sm text-white placeholder-[#7D8C84] focus:border-[#18D20E] focus:outline-none"
            />
          </div>

          <select
            value={selectedModId}
            onChange={(e) =>
              setSelectedModId(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
            className="rounded-lg border border-[#26332D] bg-[#101613] px-3 py-2 text-sm text-white focus:border-[#18D20E] focus:outline-none"
          >
            <option value="all">Todos os {modules.length} módulos</option>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                Módulo {m.id}: {m.shortTitle}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onAddAllModulesToBatch}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#283B30] bg-[#142019] px-3.5 py-2 text-xs font-semibold text-[#E9EFEB] hover:border-[#18D20E]"
          >
            <Layers className="h-3.5 w-3.5 text-[#18D20E]" />
            Selecionar Todos os Lotes
          </button>

          <button
            type="button"
            onClick={onOpenNewLessonModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#18D20E] px-3.5 py-2 text-xs font-bold text-[#081008] hover:bg-[#24E619]"
          >
            <Plus className="h-3.5 w-3.5" />
            Nova Aula
          </button>
        </div>
      </div>

      <div className="space-y-8">
        {filteredModules.map((mod) => {
          const summaryTopic = summaryTopicsByMod[mod.id];
          const showMap = Boolean(openMaps[mod.id]);

          return (
            <section
              key={mod.id}
              className="rounded-xl border border-[#1E2924] bg-[#101613] p-5"
            >
              <div className="mb-4 flex flex-wrap items-start justify-between gap-4 border-b border-[#1D2823] pb-4">
                <div>
                  <p className="font-mono text-xs text-[#18D20E] tabular-nums">
                    MÓDULO {String(mod.id).padStart(2, '0')} · {mod.hours} HORAS · {mod.topics.length}{' '}
                    TÓPICOS · {mod.exercisesCount} EX. RESOLVIDOS · {mod.quizCount} QUESTÕES
                  </p>
                  <h2 className="font-display text-2xl font-bold text-white">{mod.title}</h2>
                  <p className="mt-1 max-w-3xl text-sm text-[#9AA69F]">{mod.intro}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {mod.mapSvg && (
                    <button
                      type="button"
                      onClick={() => toggleMap(mod.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                        showMap
                          ? 'border-[#18D20E] bg-[#16241C] text-white'
                          : 'border-[#26332D] bg-[#0B0F0D] text-[#C7D3CC] hover:border-[#18D20E]'
                      }`}
                    >
                      <Map className="h-3.5 w-3.5 text-[#18D20E]" />
                      {showMap ? 'Ocultar Mapa' : 'Mapa do Módulo'}
                    </button>
                  )}

                  {summaryTopic && (
                    <button
                      type="button"
                      onClick={() => onOpenInStudio(summaryTopic)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#28472F] bg-[#132217] px-3 py-2 text-xs font-semibold text-[#C8F7C5] hover:border-[#18D20E]"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#18D20E]" />
                      Aula Resumo & Exercícios
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onAddModuleToBatch(mod)}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#283B30] bg-[#142019] px-3.5 py-2 text-xs font-semibold text-[#E9EFEB] hover:border-[#18D20E]"
                  >
                    <Layers className="h-4 w-4 text-[#18D20E]" />
                    Enfileirar Módulo ({mod.topics.length + (summaryTopic ? 1 : 0)})
                  </button>
                </div>
              </div>

              {showMap && mod.mapSvg && (
                <div className="mb-5 rounded-xl border border-[#212D27] bg-[#0B0F0D] p-4">
                  <p className="mb-2 font-mono text-[11px] font-semibold text-[#9AA69F]">
                    FLUXO ILUSTRADO DO MÓDULO {mod.id} (EXTRAÍDO DE modMap)
                  </p>
                  <div
                    className="flex justify-center overflow-x-auto [&_svg]:max-h-72 [&_svg]:w-auto"
                    dangerouslySetInnerHTML={{ __html: mod.mapSvg }}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {mod.topics.map((tp) => {
                  const proj = projects[tp.key];
                  const audioCount = proj
                    ? proj.scenes.filter((s) => Boolean(s.audioBase64)).length
                    : 0;
                  const sceneCount = proj ? proj.scenes.length : 4;
                  const exported = exportedVideos[tp.key];
                  const inBatch = batchKeys.has(tp.key);

                  return (
                    <article
                      key={tp.key}
                      className="flex flex-col justify-between rounded-xl border border-[#212D27] bg-[#0B0F0D] p-4 transition-colors hover:border-[#32463C]"
                    >
                      <div>
                        <div className="mb-2 flex items-center justify-between text-xs text-[#9AA69F] tabular-nums">
                          <span className="font-mono font-semibold text-[#18D20E]">
                            {tp.isCustom ? `Aula Extra · M${mod.id}` : `Aula ${mod.id}.${tp.index + 1}`}
                          </span>
                          <span>
                            {exported
                              ? `Exportado (${exported.durationSec}s)`
                              : audioCount > 0
                                ? `${audioCount}/${sceneCount} áudios`
                                : `${sceneCount} cenas`}
                          </span>
                        </div>

                        <h3 className="font-display text-lg font-bold text-white">{tp.title}</h3>

                        {tp.customImageDataUrl ? (
                          <div className="mt-3 flex h-36 items-center justify-center overflow-hidden rounded-lg border border-[#1B2520] bg-[#111714] p-2">
                            <img
                              src={tp.customImageDataUrl}
                              alt={tp.title}
                              className="max-h-full w-auto object-contain"
                            />
                          </div>
                        ) : (
                          tp.standaloneSvg && (
                            <div
                              className="mt-3 flex h-36 items-center justify-center overflow-hidden rounded-lg border border-[#1B2520] bg-[#111714] p-2 [&_svg]:max-h-full [&_svg]:w-auto"
                              dangerouslySetInnerHTML={{ __html: tp.standaloneSvg }}
                            />
                          )
                        )}

                        {tp.caption && (
                          <p className="mt-2 line-clamp-2 text-xs text-[#8A9890]">{tp.caption}</p>
                        )}
                      </div>

                      <div className="mt-4 flex items-center gap-2 border-t border-[#18211C] pt-3">
                        <button
                          type="button"
                          onClick={() => onOpenInStudio(tp)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#18D20E] px-3 py-2 text-xs font-bold text-[#081008] hover:bg-[#24E619]"
                        >
                          <Play className="h-3.5 w-3.5" />
                          Abrir no Estúdio
                        </button>

                        <button
                          type="button"
                          onClick={() => onAddToBatch(tp)}
                          disabled={inBatch}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#26332D] bg-[#121915] px-3 py-2 text-xs font-medium text-[#E9EFEB] hover:border-[#18D20E] disabled:opacity-50"
                        >
                          {inBatch ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#18D20E]" />
                              Na fila
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" />
                              Lote
                            </>
                          )}
                        </button>

                        {tp.isCustom && (
                          <button
                            type="button"
                            onClick={() => onDeleteCustomLesson(tp.key)}
                            title="Excluir aula extra"
                            className="rounded-lg border border-[#26332D] bg-[#121915] p-2 text-[#9AA69F] hover:border-[#FF7B72] hover:text-[#FF7B72]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

