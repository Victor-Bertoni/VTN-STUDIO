import { useEffect, useMemo, useState } from 'react';
import { Film, Loader2 } from 'lucide-react';
import { BatchRenderView } from './components/BatchRenderView';
import { HtmlIntegrationView } from './components/HtmlIntegrationView';
import { ModulesBrowserView } from './components/ModulesBrowserView';
import { NewLessonModal } from './components/NewLessonModal';
import { StudioView } from './components/StudioView';
import type {
  AvatarStyle,
  BatchQueueItem,
  CourseModule,
  CourseTopic,
  LessonScene,
  ParsedCourse,
  TopicProjectState,
} from './types';
import {
  createModuleSummaryTopic,
  loadAndParseCourseHtml,
  parseCourseHtmlText,
} from './utils/courseParser';
import { buildLessonScenes } from './utils/lessonBuilder';
import {
  buildBackupPayload,
  type StudioBackupPayload,
} from './utils/packageExporter';
import type { ExportVideoResult } from './utils/videoEngine';

type ActiveTab = 'studio' | 'modules' | 'batch' | 'html';

const STORAGE_KEY = 'vtn-video-studio-projects-v2';
const CUSTOM_TOPICS_STORAGE_KEY = 'vtn-custom-topics-v1';

interface SavedSceneMeta {
  id: string;
  kind?: LessonScene['kind'];
  label?: string;
  title?: string;
  bullets?: string[];
  isOrderedSteps?: boolean;
  equations?: string[];
  callout?: LessonScene['callout'];
  focusPoint?: LessonScene['focusPoint'];
  narration: string;
  subtitle: string;
  durationSec: number;
  audioBase64?: string;
  audioDurationSec?: number;
}

interface SavedTopicMeta {
  voice: TopicProjectState['voice'];
  resolution: TopicProjectState['resolution'];
  avatarStyle?: AvatarStyle;
  aiPolished?: boolean;
  youtubeId?: string;
  scenes?: SavedSceneMeta[];
}

function loadSavedMeta(): Record<string, SavedTopicMeta> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, SavedTopicMeta>) : {};
  } catch {
    return {};
  }
}

function loadCustomTopics(): CourseTopic[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TOPICS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CourseTopic[]) : [];
  } catch {
    return [];
  }
}

function mergeScenesWithSaved(baseScenes: LessonScene[], savedScenes?: SavedSceneMeta[]): LessonScene[] {
  if (!savedScenes || savedScenes.length === 0) return baseScenes;

  const baseById = new Map(baseScenes.map((s) => [s.id, s]));
  return savedScenes.map((saved) => {
    const base = baseById.get(saved.id);
    if (base) {
      return {
        ...base,
        kind: saved.kind || base.kind,
        label: saved.label || base.label,
        title: saved.title || base.title,
        bullets: saved.bullets ?? base.bullets,
        isOrderedSteps: saved.isOrderedSteps ?? base.isOrderedSteps,
        equations: saved.equations ?? base.equations,
        callout: saved.callout !== undefined ? saved.callout : base.callout,
        focusPoint: saved.focusPoint ?? base.focusPoint,
        narration: saved.narration,
        subtitle: saved.subtitle,
        durationSec: saved.durationSec,
        audioBase64: saved.audioBase64 ?? base.audioBase64,
        audioDurationSec: saved.audioDurationSec ?? base.audioDurationSec,
      };
    }
    return {
      id: saved.id,
      kind: saved.kind || 'conceito',
      label: saved.label || 'Cena Extra',
      title: saved.title || 'Tópico complementar',
      paragraphs: [],
      bullets: saved.bullets || [],
      isOrderedSteps: saved.isOrderedSteps,
      equations: saved.equations || [],
      callout: saved.callout,
      focusPoint: saved.focusPoint,
      narration: saved.narration,
      subtitle: saved.subtitle,
      durationSec: saved.durationSec,
      audioBase64: saved.audioBase64,
      audioDurationSec: saved.audioDurationSec,
    };
  });
}

function initializeCourseState(parsed: ParsedCourse, customTopics: CourseTopic[]) {
  const saved = loadSavedMeta();
  const initialProjects: Record<string, TopicProjectState> = {};
  const initialYoutube: Record<string, string> = { ...parsed.config.videos };
  const summaryMap: Record<number, CourseTopic> = {};

  for (const mod of parsed.modules) {
    const summaryTopic = createModuleSummaryTopic(mod);
    summaryMap[mod.id] = summaryTopic;
    const modCustom = customTopics.filter((c) => c.moduleId === mod.id);

    const allLessons = [...mod.topics, ...modCustom, summaryTopic];
    for (const tp of allLessons) {
      const baseScenes = buildLessonScenes(tp);
      const persisted = saved[tp.key];
      if (persisted?.youtubeId && !tp.isModuleSummary) {
        initialYoutube[tp.key] = persisted.youtubeId;
      }
      initialProjects[tp.key] = {
        voice: persisted?.voice || 'Kore',
        resolution: persisted?.resolution || '720p',
        avatarStyle: persisted?.avatarStyle || 'engenheiro',
        aiPolished: persisted?.aiPolished,
        youtubeId: tp.isModuleSummary
          ? undefined
          : persisted?.youtubeId || initialYoutube[tp.key],
        scenes: mergeScenesWithSaved(baseScenes, persisted?.scenes),
      };
    }
  }

  return { initialProjects, initialYoutube, summaryMap };
}

export default function App() {
  const [course, setCourse] = useState<ParsedCourse | null>(null);
  const [customTopics, setCustomTopics] = useState<CourseTopic[]>(() => loadCustomTopics());
  const [summaryTopicsByMod, setSummaryTopicsByMod] = useState<Record<number, CourseTopic>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio');
  const [selectedTopicKey, setSelectedTopicKey] = useState<string>('1-0');
  const [projects, setProjects] = useState<Record<string, TopicProjectState>>({});
  const [exportedVideos, setExportedVideos] = useState<Record<string, ExportVideoResult>>({});
  const [batchQueue, setBatchQueue] = useState<BatchQueueItem[]>([]);
  const [youtubeMap, setYoutubeMap] = useState<Record<string, string>>({});
  const [showNewLessonModal, setShowNewLessonModal] = useState(false);
  const [exportSignal, setExportSignal] = useState(0);

  function applyParsedCourse(parsed: ParsedCourse, customList = customTopics) {
    const { initialProjects, initialYoutube, summaryMap } = initializeCourseState(parsed, customList);
    setCourse(parsed);
    setSummaryTopicsByMod(summaryMap);
    setProjects(initialProjects);
    setYoutubeMap(initialYoutube);
    setBatchQueue([]);
    const firstKey = parsed.modules[0]?.topics[0]?.key;
    if (firstKey) setSelectedTopicKey(firstKey);
  }

  function applyBackupPayload(backup: StudioBackupPayload, parsedCourse: ParsedCourse) {
    const importedCustom = Array.isArray(backup.customTopics) ? backup.customTopics : [];
    setCustomTopics(importedCustom);
    const { initialProjects, initialYoutube, summaryMap } = initializeCourseState(
      parsedCourse,
      importedCustom,
    );

    const mergedProjects: Record<string, TopicProjectState> = { ...initialProjects };
    if (backup.projects) {
      for (const [key, savedProj] of Object.entries(backup.projects)) {
        const current = mergedProjects[key];
        if (!current) continue;
        mergedProjects[key] = {
          ...current,
          voice: savedProj.voice || current.voice,
          resolution: savedProj.resolution || current.resolution,
          avatarStyle: savedProj.avatarStyle || current.avatarStyle,
          aiPolished: savedProj.aiPolished,
          scenes: mergeScenesWithSaved(current.scenes, savedProj.scenes),
        };
      }
    }

    setCourse(parsedCourse);
    setSummaryTopicsByMod(summaryMap);
    setProjects(mergedProjects);
    setYoutubeMap({ ...initialYoutube, ...(backup.youtubeMap || {}) });
    setBatchQueue([]);
  }

  useEffect(() => {
    let alive = true;
    loadAndParseCourseHtml()
      .then(async (parsed) => {
        if (!alive) return;
        const hasLocalProjects = Boolean(localStorage.getItem(STORAGE_KEY));
        const hasLocalCustom = Boolean(localStorage.getItem(CUSTOM_TOPICS_STORAGE_KEY));

        if (!hasLocalProjects && !hasLocalCustom) {
          try {
            const backupRes = await fetch('/vtn-backup.json', { cache: 'no-store' });
            if (backupRes.ok) {
              const backupData = (await backupRes.json()) as StudioBackupPayload;
              if (alive && backupData?.version === 1) {
                applyBackupPayload(backupData, parsed);
                const firstKey = parsed.modules[0]?.topics[0]?.key;
                if (firstKey) setSelectedTopicKey(firstKey);
                return;
              }
            }
          } catch {
            // Optional preloaded backup not present
          }
        }

        applyParsedCourse(parsed, loadCustomTopics());
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(
          err instanceof Error ? err.message : 'Erro ao interpretar o HTML do curso enviado.',
        );
      });

    return () => {
      alive = false;
    };
  }, []);

  // Persist custom lessons
  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_TOPICS_STORAGE_KEY, JSON.stringify(customTopics));
    } catch {
      // ignore storage quota errors
    }
  }, [customTopics]);

  // Persist lightweight project edits + YouTube mapping
  useEffect(() => {
    if (!course) return;
    const compact: Record<string, SavedTopicMeta> = {};
    for (const [key, proj] of Object.entries(projects)) {
      compact[key] = {
        voice: proj.voice,
        resolution: proj.resolution,
        avatarStyle: proj.avatarStyle,
        aiPolished: proj.aiPolished,
        youtubeId: youtubeMap[key],
        scenes: proj.scenes.map((s) => ({
          id: s.id,
          kind: s.kind,
          label: s.label,
          title: s.title,
          bullets: s.bullets,
          isOrderedSteps: s.isOrderedSteps,
          equations: s.equations,
          callout: s.callout,
          focusPoint: s.focusPoint,
          narration: s.narration,
          subtitle: s.subtitle,
          durationSec: s.durationSec,
        })),
      };
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore storage quota errors
    }
  }, [projects, youtubeMap, course]);

  const mergedModules = useMemo<CourseModule[]>(() => {
    if (!course) return [];
    return course.modules.map((mod) => {
      const extras = customTopics.filter((c) => c.moduleId === mod.id);
      if (extras.length === 0) return mod;
      return {
        ...mod,
        topics: [...mod.topics, ...extras],
      };
    });
  }, [course, customTopics]);

  const topicsByKey = useMemo(() => {
    const map: Record<string, CourseTopic> = {};
    for (const mod of mergedModules) {
      for (const tp of mod.topics) {
        map[tp.key] = tp;
      }
      const sumTp = summaryTopicsByMod[mod.id];
      if (sumTp) {
        map[sumTp.key] = sumTp;
      }
    }
    return map;
  }, [mergedModules, summaryTopicsByMod]);

  const batchKeys = useMemo(
    () => new Set(batchQueue.map((item) => item.topicKey)),
    [batchQueue],
  );

  const backupPayload = useMemo(
    () => buildBackupPayload(customTopics, projects, youtubeMap, true),
    [customTopics, projects, youtubeMap],
  );

  function handleImportBackup(backup: StudioBackupPayload) {
    if (!course) return;
    applyBackupPayload(backup, course);
  }

  function handleUpdateProject(
    topicKey: string,
    updater: (prev: TopicProjectState) => TopicProjectState,
  ) {
    setProjects((prev) => {
      const current = prev[topicKey];
      if (!current) return prev;
      return {
        ...prev,
        [topicKey]: updater(current),
      };
    });
  }

  function decodeSvgDataUrl(dataUrl: string): string {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return '';
    const header = dataUrl.slice(0, commaIdx);
    const payload = dataUrl.slice(commaIdx + 1);
    if (header.includes(';base64')) {
      const bin = atob(payload);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder('utf-8').decode(bytes);
    }
    try {
      return decodeURIComponent(payload);
    } catch {
      return payload;
    }
  }

  function handleUpdateCustomTopicVisual(topicKey: string, dataUrl: string) {
    const isSvgDataUrl = dataUrl.startsWith('data:image/svg+xml');
    const decodedSvg = isSvgDataUrl ? decodeSvgDataUrl(dataUrl) : '';
    setCustomTopics((prev) => {
      const exists = prev.some((c) => c.key === topicKey);
      if (exists) {
        return prev.map((c) =>
          c.key === topicKey
            ? {
                ...c,
                customImageDataUrl: isSvgDataUrl ? undefined : dataUrl,
                standaloneSvg: isSvgDataUrl ? decodedSvg : c.standaloneSvg,
              }
            : c,
        );
      }
      return prev;
    });
    // Also support swapping image for built-in HTML topics in-memory
    setCourse((prevCourse) => {
      if (!prevCourse) return prevCourse;
      return {
        ...prevCourse,
        modules: prevCourse.modules.map((m) => ({
          ...m,
          topics: m.topics.map((t) =>
            t.key === topicKey
              ? {
                  ...t,
                  customImageDataUrl: isSvgDataUrl ? undefined : dataUrl,
                  standaloneSvg: isSvgDataUrl ? decodedSvg : t.standaloneSvg,
                }
              : t,
          ),
        })),
      };
    });
  }

  function handleCreateCustomLesson(topic: CourseTopic, scenes: LessonScene[]) {
    setCustomTopics((prev) => [...prev, topic]);
    setProjects((prev) => ({
      ...prev,
      [topic.key]: {
        voice: 'Kore',
        resolution: '720p',
        avatarStyle: 'engenheiro',
        scenes,
      },
    }));
    setSelectedTopicKey(topic.key);
    setActiveTab('studio');
  }

  function handleDeleteCustomLesson(topicKey: string) {
    setCustomTopics((prev) => prev.filter((c) => c.key !== topicKey));
    setBatchQueue((prev) => prev.filter((b) => b.topicKey !== topicKey));
    if (selectedTopicKey === topicKey && mergedModules[0]?.topics[0]) {
      setSelectedTopicKey(mergedModules[0].topics[0].key);
    }
  }

  function handleSaveExport(topicKey: string, result: ExportVideoResult) {
    setExportedVideos((prev) => {
      const old = prev[topicKey];
      if (old?.url) {
        URL.revokeObjectURL(old.url);
      }
      return {
        ...prev,
        [topicKey]: result,
      };
    });
  }

  function handleAddToBatch(topic: CourseTopic) {
    setBatchQueue((prev) => {
      if (prev.some((i) => i.topicKey === topic.key)) return prev;
      return [
        ...prev,
        {
          topicKey: topic.key,
          moduleId: topic.moduleId,
          topicIndex: topic.index,
          title: topic.title,
          isModuleSummary: topic.isModuleSummary,
          isCustom: topic.isCustom,
          status: 'pending',
          progress: 0,
        },
      ];
    });
  }

  function handleAddModuleToBatch(mod: CourseModule) {
    const sumTp = summaryTopicsByMod[mod.id];
    const lessons = sumTp ? [...mod.topics, sumTp] : mod.topics;
    setBatchQueue((prev) => {
      const existing = new Set(prev.map((i) => i.topicKey));
      const additions: BatchQueueItem[] = lessons
        .filter((tp) => !existing.has(tp.key))
        .map((tp) => ({
          topicKey: tp.key,
          moduleId: tp.moduleId,
          topicIndex: tp.index,
          title: tp.title,
          isModuleSummary: tp.isModuleSummary,
          isCustom: tp.isCustom,
          status: 'pending',
          progress: 0,
        }));
      return [...prev, ...additions];
    });
    setActiveTab('batch');
  }

  function handleAddAllModulesToBatch() {
    setBatchQueue((prev) => {
      const existing = new Set(prev.map((i) => i.topicKey));
      const additions: BatchQueueItem[] = [];
      for (const mod of mergedModules) {
        const sumTp = summaryTopicsByMod[mod.id];
        const lessons = sumTp ? [...mod.topics, sumTp] : mod.topics;
        for (const tp of lessons) {
          if (!existing.has(tp.key)) {
            existing.add(tp.key);
            additions.push({
              topicKey: tp.key,
              moduleId: tp.moduleId,
              topicIndex: tp.index,
              title: tp.title,
              isModuleSummary: tp.isModuleSummary,
              isCustom: tp.isCustom,
              status: 'pending',
              progress: 0,
            });
          }
        }
      }
      return [...prev, ...additions];
    });
    setActiveTab('batch');
  }

  function handleUpdateQueueItem(topicKey: string, patch: Partial<BatchQueueItem>) {
    setBatchQueue((prev) =>
      prev.map((item) => (item.topicKey === topicKey ? { ...item, ...patch } : item)),
    );
  }

  function handleRemoveQueueItem(topicKey: string) {
    setBatchQueue((prev) => prev.filter((item) => item.topicKey !== topicKey));
  }

  function handleOpenInStudio(topic: CourseTopic) {
    setSelectedTopicKey(topic.key);
    setActiveTab('studio');
  }

  function handleLoadCustomHtml(rawHtml: string, fileName: string) {
    const parsed = parseCourseHtmlText(rawHtml, fileName);
    applyParsedCourse(parsed);
  }

  function handleTopCtaExport() {
    if (activeTab !== 'studio') {
      setActiveTab('studio');
      setTimeout(() => setExportSignal((n) => n + 1), 80);
    } else {
      setExportSignal((n) => n + 1);
    }
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0F0D] p-6">
        <div className="max-w-md rounded-xl border border-[#5E2623] bg-[#161010] p-6 text-center">
          <h1 className="font-display text-2xl font-bold text-white">
            Não foi possível ler o HTML do curso
          </h1>
          <p className="mt-2 text-sm text-[#FFB4AF]">{loadError}</p>
        </div>
      </div>
    );
  }

  if (!course) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0F0D] p-6">
        <div className="flex items-center gap-3 text-sm text-[#C7D3CC]">
          <Loader2 className="h-5 w-5 animate-spin text-[#18D20E]" />
          Carregando módulos, mapas, fórmulas e diagramas SVG do curso…
        </div>
      </div>
    );
  }

  const selectedTopic = topicsByKey[selectedTopicKey] || mergedModules[0].topics[0];
  const selectedProject = projects[selectedTopic.key];

  return (
    <div className="min-h-screen bg-[#0B0F0D] text-[#E9EFEB]">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#1E2924] bg-[#0B0F0D]/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-4 lg:px-6">
          {/* Brand */}
          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className="flex shrink-0 items-center gap-2.5 text-left whitespace-nowrap"
          >
            <svg width="24" height="28" viewBox="0 0 34 38" aria-hidden="true">
              <rect x="3" y="8" width="12" height="28" fill="#18D20E" />
              <rect x="17" y="2" width="14" height="34" fill="#18D20E" />
              <g fill="#0B0F0D">
                <rect x="6" y="12" width="2.5" height="3" />
                <rect x="10" y="12" width="2.5" height="3" />
                <rect x="20" y="6" width="3" height="3" />
                <rect x="25" y="6" width="3" height="3" />
                <rect x="20" y="12" width="3" height="3" />
                <rect x="25" y="12" width="3" height="3" />
              </g>
            </svg>
            <span className="font-display text-xl font-bold tracking-tight text-white">
              VTN Studio
            </span>
          </button>

          {/* Navigation Links */}
          <nav className="flex items-center gap-2 overflow-x-auto sm:gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('studio')}
              className={`whitespace-nowrap border-b-2 py-5 text-sm font-medium transition-colors ${
                activeTab === 'studio'
                  ? 'border-[#18D20E] text-white'
                  : 'border-transparent text-[#9AA69F] hover:text-white'
              }`}
            >
              Estúdio
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('modules')}
              className={`whitespace-nowrap border-b-2 py-5 text-sm font-medium transition-colors ${
                activeTab === 'modules'
                  ? 'border-[#18D20E] text-white'
                  : 'border-transparent text-[#9AA69F] hover:text-white'
              }`}
            >
              Módulos
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('batch')}
              className={`whitespace-nowrap border-b-2 py-5 text-sm font-medium tabular-nums transition-colors ${
                activeTab === 'batch'
                  ? 'border-[#18D20E] text-white'
                  : 'border-transparent text-[#9AA69F] hover:text-white'
              }`}
            >
              Lote{batchQueue.length > 0 ? ` (${batchQueue.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('html')}
              className={`whitespace-nowrap border-b-2 py-5 text-sm font-medium transition-colors ${
                activeTab === 'html'
                  ? 'border-[#18D20E] text-white'
                  : 'border-transparent text-[#9AA69F] hover:text-white'
              }`}
            >
              Baixar &amp; HTML
            </button>
          </nav>

          {/* Single Primary CTA */}
          <button
            type="button"
            onClick={handleTopCtaExport}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#18D20E] px-4 py-2 text-xs font-bold whitespace-nowrap text-[#081008] transition-colors hover:bg-[#24E619]"
          >
            <Film className="h-3.5 w-3.5" />
            Exportar Vídeo
          </button>
        </div>
      </header>

      <main>
        {activeTab === 'studio' && selectedProject && (
          <StudioView
            modules={mergedModules}
            summaryTopicsByMod={summaryTopicsByMod}
            selectedTopic={selectedTopic}
            project={selectedProject}
            exportedVideos={exportedVideos}
            batchKeys={batchKeys}
            onSelectTopic={(tp) => setSelectedTopicKey(tp.key)}
            onUpdateProject={handleUpdateProject}
            onUpdateCustomTopicVisual={handleUpdateCustomTopicVisual}
            onSaveExport={handleSaveExport}
            onAddToBatch={handleAddToBatch}
            onOpenNewLessonModal={() => setShowNewLessonModal(true)}
            onDeleteCustomLesson={handleDeleteCustomLesson}
            triggerExportSignal={exportSignal}
          />
        )}

        {activeTab === 'modules' && (
          <ModulesBrowserView
            modules={mergedModules}
            summaryTopicsByMod={summaryTopicsByMod}
            projects={projects}
            exportedVideos={exportedVideos}
            batchKeys={batchKeys}
            onOpenInStudio={handleOpenInStudio}
            onAddToBatch={handleAddToBatch}
            onAddModuleToBatch={handleAddModuleToBatch}
            onAddAllModulesToBatch={handleAddAllModulesToBatch}
            onOpenNewLessonModal={() => setShowNewLessonModal(true)}
            onDeleteCustomLesson={handleDeleteCustomLesson}
          />
        )}

        {activeTab === 'batch' && (
          <BatchRenderView
            queue={batchQueue}
            modules={mergedModules}
            customTopics={customTopics}
            rawHtml={course.rawHtml}
            youtubeMap={youtubeMap}
            backup={backupPayload}
            topicsByKey={topicsByKey}
            projects={projects}
            exportedVideos={exportedVideos}
            onUpdateQueueItem={handleUpdateQueueItem}
            onRemoveQueueItem={handleRemoveQueueItem}
            onClearQueue={() => setBatchQueue([])}
            onUpdateProject={handleUpdateProject}
            onSaveExport={handleSaveExport}
            onOpenInStudio={handleOpenInStudio}
            onAddAllModulesToBatch={handleAddAllModulesToBatch}
            onAddModuleToBatch={handleAddModuleToBatch}
          />
        )}

        {activeTab === 'html' && (
          <HtmlIntegrationView
            modules={mergedModules}
            customTopics={customTopics}
            rawHtml={course.rawHtml}
            sourceName={course.sourceName}
            youtubeMap={youtubeMap}
            exportedVideos={exportedVideos}
            backup={backupPayload}
            onUpdateYoutubeId={(key, value) =>
              setYoutubeMap((prev) => ({
                ...prev,
                [key]: value,
              }))
            }
            onLoadCustomHtml={handleLoadCustomHtml}
            onImportBackup={handleImportBackup}
          />
        )}
      </main>

      {showNewLessonModal && (
        <NewLessonModal
          modules={course.modules}
          onClose={() => setShowNewLessonModal(false)}
          onCreateLesson={handleCreateCustomLesson}
        />
      )}
    </div>
  );
}
