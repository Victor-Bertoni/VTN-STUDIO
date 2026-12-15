import { useEffect, useMemo, useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  UserCheck,
  Volume2,
} from 'lucide-react';
import type {
  AvatarStyle,
  CourseModule,
  CourseTopic,
  LessonScene,
  SceneKind,
  TopicProjectState,
  VideoResolution,
  VoiceName,
} from '../types';
import { decodeWavBase64, requestAiScriptPolish, requestSceneTts } from '../utils/audioUtils';
import {
  computeSyntheticSpeechLevel,
  ensureAvatarAssetsLoaded,
} from '../utils/avatarRenderer';
import { buildLessonScenes, estimateSpeechDuration } from '../utils/lessonBuilder';
import {
  drawVideoFrame,
  exportLessonVideo,
  getDiagramViewportRect,
  getSceneAtTime,
  loadTopicVisual,
  type ExportVideoResult,
} from '../utils/videoEngine';

const VOICES: Array<{ id: VoiceName; label: string; note: string }> = [
  { id: 'Kore', label: 'Kore', note: 'Clara e didática' },
  { id: 'Charon', label: 'Charon', note: 'Grave e técnica' },
  { id: 'Puck', label: 'Puck', note: 'Ágil e objetiva' },
  { id: 'Fenrir', label: 'Fenrir', note: 'Firme e instrutiva' },
  { id: 'Zephyr', label: 'Zephyr', note: 'Suave e natural' },
];

const AVATAR_STYLES: Array<{ id: AvatarStyle; label: string }> = [
  { id: 'engenheiro', label: 'Engenheiro VTN (com capacete)' },
  { id: 'instrutora', label: 'Instrutora VTN (com óculos)' },
  { id: 'drone', label: 'Drone Instrutor VTN (animado)' },
  { id: 'oculto', label: 'Ocultar avatar' },
];

const SCENE_KINDS: Array<{ id: SceneKind; label: string }> = [
  { id: 'abertura', label: 'Abertura' },
  { id: 'conceito', label: 'Conceitos / Passos' },
  { id: 'formulas', label: 'Fórmulas / Tabela' },
  { id: 'exercicios', label: 'Exercícios' },
  { id: 'sintese', label: 'Síntese Visual' },
];

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

interface StudioViewProps {
  modules: CourseModule[];
  summaryTopicsByMod: Record<number, CourseTopic>;
  selectedTopic: CourseTopic;
  project: TopicProjectState;
  exportedVideos: Record<string, ExportVideoResult>;
  batchKeys: Set<string>;
  onSelectTopic: (topic: CourseTopic) => void;
  onUpdateProject: (topicKey: string, updater: (prev: TopicProjectState) => TopicProjectState) => void;
  onUpdateCustomTopicVisual: (topicKey: string, dataUrl: string) => void;
  onSaveExport: (topicKey: string, result: ExportVideoResult) => void;
  onAddToBatch: (topic: CourseTopic) => void;
  onOpenNewLessonModal: () => void;
  onDeleteCustomLesson: (topicKey: string) => void;
  triggerExportSignal: number;
}

export function StudioView({
  modules,
  summaryTopicsByMod,
  selectedTopic,
  project,
  exportedVideos,
  batchKeys,
  onSelectTopic,
  onUpdateProject,
  onUpdateCustomTopicVisual,
  onSaveExport,
  onAddToBatch,
  onOpenNewLessonModal,
  onDeleteCustomLesson,
  triggerExportSignal,
}: StudioViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const svgImgRef = useRef<HTMLImageElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const hoverCanvasPtRef = useRef<{ x: number; y: number } | null>(null);
  const sceneHasAudioRef = useRef<boolean>(false);

  const [sidebarSearch, setSidebarSearch] = useState('');
  const [expandedModId, setExpandedModId] = useState<number>(selectedTopic.moduleId);
  const [activeSceneIdx, setActiveSceneIdx] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [showVisualDetails, setShowVisualDetails] = useState(false);
  const [hoverOverDiagram, setHoverOverDiagram] = useState(false);
  const [isPolishing, setIsPolishing] = useState(false);
  const [ttsBusyIdx, setTtsBusyIdx] = useState<number | 'all' | null>(null);
  const [exportProgress, setExportProgress] = useState<{ pct: number; stage: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const scenes = project.scenes;
  const avatarStyle: AvatarStyle = project.avatarStyle || 'engenheiro';
  const totalDuration = useMemo(
    () => Math.max(1, scenes.reduce((acc, s) => acc + s.durationSec, 0)),
    [scenes],
  );
  const safeSceneIdx = Math.min(activeSceneIdx, Math.max(0, scenes.length - 1));
  const activeScene = scenes[safeSceneIdx] || scenes[0];
  const currentExport = exportedVideos[selectedTopic.key];

  // Expand module when topic changes externally
  useEffect(() => {
    setExpandedModId(selectedTopic.moduleId);
    setActiveSceneIdx(0);
    setCurrentTime(0);
    setIsPlaying(false);
    setStatusMessage(null);
    stopPreviewAudio();
  }, [selectedTopic.key]);

  // Load SVG or custom image whenever topic visual changes (plus avatar portraits)
  useEffect(() => {
    let alive = true;
    Promise.all([loadTopicVisual(selectedTopic), ensureAvatarAssetsLoaded()]).then(([img]) => {
      if (!alive) return;
      svgImgRef.current = img;
      renderCanvasFrame(currentTime, 0, false);
    });
    return () => {
      alive = false;
    };
  }, [selectedTopic.standaloneSvg, selectedTopic.customImageDataUrl]);

  // Track whether active scene has real audio
  useEffect(() => {
    sceneHasAudioRef.current = Boolean(activeScene?.audioBase64);
  }, [activeScene?.audioBase64]);

  // Ambient idle loop when paused so avatar blinks & focus reticle pulses naturally
  useEffect(() => {
    if (isPlaying) return;
    let alive = true;
    let lastDraw = 0;
    let raf = 0;
    const startMs = performance.now();

    const idleTick = (now: number) => {
      if (!alive) return;
      if (now - lastDraw >= 65) {
        lastDraw = now;
        const ambientClock = currentTime + ((now - startMs) / 1000) * 0.0001;
        // Pass exact currentTime for layout while advancing gentle visual time via subtle offset
        renderCanvasFrame(currentTime, 0, false, ambientClock);
      }
      raf = requestAnimationFrame(idleTick);
    };
    renderCanvasFrame(currentTime, 0, false);
    raf = requestAnimationFrame(idleTick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [
    isPlaying,
    scenes,
    currentTime,
    showSubtitles,
    selectedTopic.key,
    avatarStyle,
  ]);

  // Trigger export from top-bar CTA button
  const lastExportTriggerRef = useRef(triggerExportSignal);
  useEffect(() => {
    if (triggerExportSignal !== lastExportTriggerRef.current) {
      lastExportTriggerRef.current = triggerExportSignal;
      if (!exportProgress) {
        void handleExportVideo();
      }
    }
  }, [triggerExportSignal]);

  function stopPreviewAudio() {
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.stop();
      } catch {
        // ignore
      }
      activeSourceRef.current = null;
    }
  }

  function readLiveAnalyserLevel(elapsedSec: number): number {
    const analyser = analyserRef.current;
    const buf = analyserDataRef.current;
    if (!analyser || !buf || !sceneHasAudioRef.current) {
      return computeSyntheticSpeechLevel(elapsedSec, true);
    }
    analyser.getByteTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) {
      const normalized = (buf[i] - 128) / 128;
      sumSq += normalized * normalized;
    }
    const rms = Math.sqrt(sumSq / buf.length);
    return Math.min(1, Math.max(0, rms * 4.5));
  }

  function renderCanvasFrame(
    tSec: number,
    speechLevel: number,
    playing: boolean,
    _ambientHint?: number,
  ) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawVideoFrame(
      ctx,
      canvas.width,
      canvas.height,
      selectedTopic,
      scenes,
      tSec,
      svgImgRef.current,
      showSubtitles,
      {
        avatarStyle,
        speechLevel,
        isPlaying: playing,
        hoverCanvasPoint: hoverCanvasPtRef.current,
      },
    );
  }

  // Synchronized preview playback loop (video + decoded scene audio + real-time lip sync)
  useEffect(() => {
    if (!isPlaying) {
      stopPreviewAudio();
      return;
    }

    let cancelled = false;
    const startOffset = currentTime >= totalDuration - 0.15 ? 0 : currentTime;
    const startWall = performance.now();

    const startAudioPlayback = async () => {
      try {
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          audioCtxRef.current = new AudioContext();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        if (!analyserRef.current) {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.connect(ctx.destination);
          analyserRef.current = analyser;
          analyserDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        }

        let cursor = 0;
        for (const sc of scenes) {
          const sceneEnd = cursor + sc.durationSec;
          if (sceneEnd > startOffset && sc.audioBase64 && !cancelled) {
            const { buffer } = await decodeWavBase64(sc.audioBase64, ctx);
            if (cancelled) return;
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.playbackRate.value = playbackRate;
            source.connect(analyserRef.current);
            const delay = Math.max(0, (cursor - startOffset) / playbackRate);
            const trimOffset = Math.max(0, startOffset - cursor);
            if (trimOffset < buffer.duration) {
              source.start(ctx.currentTime + delay, trimOffset);
              activeSourceRef.current = source;
            }
          }
          cursor = sceneEnd;
        }
      } catch {
        // Silent fallback if audio fails
      }
    };

    void startAudioPlayback();

    let rafId = 0;
    const tick = () => {
      if (cancelled) return;
      const elapsed = startOffset + ((performance.now() - startWall) / 1000) * playbackRate;
      if (elapsed >= totalDuration) {
        setCurrentTime(totalDuration);
        setIsPlaying(false);
        return;
      }
      setCurrentTime(elapsed);
      const { sceneIndex, scene } = getSceneAtTime(scenes, elapsed);
      sceneHasAudioRef.current = Boolean(scene.audioBase64);
      setActiveSceneIdx(sceneIndex);
      const speechLvl = readLiveAnalyserLevel(elapsed);
      renderCanvasFrame(elapsed, speechLvl, true);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      stopPreviewAudio();
    };
  }, [isPlaying, playbackRate]);

  function jumpToScene(idx: number) {
    setIsPlaying(false);
    let offset = 0;
    for (let i = 0; i < idx; i++) {
      offset += scenes[i]?.durationSec || 0;
    }
    setActiveSceneIdx(idx);
    setCurrentTime(offset + 0.05);
  }

  function seekDelta(deltaSec: number) {
    setIsPlaying(false);
    const next = Math.max(0, Math.min(totalDuration, currentTime + deltaSec));
    setCurrentTime(next);
    setActiveSceneIdx(getSceneAtTime(scenes, next).sceneIndex);
  }

  function updateSceneField(idx: number, patch: Partial<LessonScene>) {
    onUpdateProject(selectedTopic.key, (prev) => {
      const nextScenes = prev.scenes.map((sc, i) => {
        if (i !== idx) return sc;
        const updated = { ...sc, ...patch };
        if (typeof patch.narration === 'string' && !sc.audioBase64) {
          updated.durationSec = estimateSpeechDuration(patch.narration);
        }
        return updated;
      });
      return { ...prev, scenes: nextScenes };
    });
  }

  function handleAddScene() {
    const newId = `${selectedTopic.key}-custom-${Date.now()}`;
    const newIdx = scenes.length + 1;
    const newScene: LessonScene = {
      id: newId,
      kind: 'conceito',
      label: `${String(newIdx).padStart(2, '0')} · Nova Cena`,
      title: 'Novo tópico complementar',
      paragraphs: [],
      bullets: ['Ponto principal desta nova cena'],
      isOrderedSteps: false,
      stepOffset: 0,
      equations: [],
      caption: selectedTopic.caption,
      narration: `Agora vamos analisar um detalhe importante sobre ${selectedTopic.title}.`,
      subtitle: 'Detalhe complementar em destaque.',
      durationSec: 7.5,
    };
    onUpdateProject(selectedTopic.key, (prev) => ({
      ...prev,
      scenes: [...prev.scenes, newScene],
    }));
    setTimeout(() => jumpToScene(scenes.length), 30);
    setStatusMessage({ type: 'ok', text: 'Nova cena adicionada ao roteiro da aula.' });
  }

  function handleDeleteScene(idx: number) {
    if (scenes.length <= 1) return;
    setIsPlaying(false);
    onUpdateProject(selectedTopic.key, (prev) => {
      const next = prev.scenes.filter((_, i) => i !== idx);
      return { ...prev, scenes: next };
    });
    setActiveSceneIdx((prev) => Math.max(0, Math.min(prev, scenes.length - 2)));
  }

  function handleMoveScene(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= scenes.length) return;
    setIsPlaying(false);
    onUpdateProject(selectedTopic.key, (prev) => {
      const copy = [...prev.scenes];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return { ...prev, scenes: copy };
    });
    setActiveSceneIdx(target);
  }

  function handleCanvasMouseMove(e: MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    hoverCanvasPtRef.current = { x: nx, y: ny };

    const vp = getDiagramViewportRect(
      canvas.width,
      canvas.height,
      activeScene.kind,
      showSubtitles,
      Boolean(svgImgRef.current),
    );
    if (vp) {
      const px = nx * canvas.width;
      const py = ny * canvas.height;
      const inside = px >= vp.x && px <= vp.x + vp.w && py >= vp.y + 34 && py <= vp.y + vp.h;
      setHoverOverDiagram(inside);
    } else {
      setHoverOverDiagram(false);
    }
  }

  function handleCanvasClick(e: MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const px = nx * canvas.width;
    const py = ny * canvas.height;

    const vp = getDiagramViewportRect(
      canvas.width,
      canvas.height,
      activeScene.kind,
      showSubtitles,
      Boolean(svgImgRef.current),
    );

    if (vp && px >= vp.x && px <= vp.x + vp.w && py >= vp.y + 34 && py <= vp.y + vp.h) {
      // Pin interactive surveying spotlight focus on diagram
      const fx = Math.max(0.08, Math.min(0.92, (px - vp.x) / vp.w));
      const fy = Math.max(0.12, Math.min(0.9, (py - vp.y) / vp.h));
      updateSceneField(safeSceneIdx, { focusPoint: { x: fx, y: fy } });
      setStatusMessage({
        type: 'ok',
        text: 'Foco animado marcado no diagrama. A câmera e a mira destacarão esse ponto nesta cena.',
      });
    } else {
      setIsPlaying((p) => !p);
    }
  }

  async function handleVisualFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateCustomTopicVisual(selectedTopic.key, reader.result);
        setStatusMessage({ type: 'ok', text: 'Diagrama/imagem da aula atualizado.' });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  function handleResetScript() {
    const freshScenes = buildLessonScenes(selectedTopic);
    onUpdateProject(selectedTopic.key, (prev) => ({
      ...prev,
      aiPolished: false,
      scenes: freshScenes,
    }));
    setActiveSceneIdx(0);
    setCurrentTime(0);
    setIsPlaying(false);
    setStatusMessage({ type: 'ok', text: 'Roteiro restaurado a partir do conteúdo original.' });
  }

  async function handlePolishScript() {
    setIsPolishing(true);
    setStatusMessage(null);
    try {
      const polished = await requestAiScriptPolish(selectedTopic, scenes);
      onUpdateProject(selectedTopic.key, (prev) => ({
        ...prev,
        aiPolished: true,
        scenes: prev.scenes.map((sc) => {
          const found = polished.find((p) => p.id === sc.id);
          if (!found) return sc;
          return {
            ...sc,
            narration: found.narration,
            subtitle: found.subtitle,
            audioBase64: undefined,
            audioDurationSec: undefined,
            durationSec: estimateSpeechDuration(found.narration),
          };
        }),
      }));
      setStatusMessage({ type: 'ok', text: 'Roteiro aprimorado para narração em português.' });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao gerar roteiro com IA.',
      });
    } finally {
      setIsPolishing(false);
    }
  }

  async function handleGenerateSceneVoice(idx: number) {
    const sc = scenes[idx];
    if (!sc) return;
    setTtsBusyIdx(idx);
    setStatusMessage(null);
    try {
      const { audioBase64, durationSec } = await requestSceneTts(sc.narration, project.voice);
      onUpdateProject(selectedTopic.key, (prev) => ({
        ...prev,
        scenes: prev.scenes.map((item, i) =>
          i === idx
            ? {
                ...item,
                audioBase64,
                audioDurationSec: durationSec,
                durationSec: Math.max(2.5, Number((durationSec + 0.35).toFixed(2))),
              }
            : item,
        ),
      }));
      setStatusMessage({ type: 'ok', text: `Locução da cena ${idx + 1} gerada (${durationSec}s).` });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao sintetizar locução.',
      });
    } finally {
      setTtsBusyIdx(null);
    }
  }

  async function handleGenerateAllVoices() {
    setTtsBusyIdx('all');
    setStatusMessage(null);
    try {
      for (let i = 0; i < scenes.length; i++) {
        const sc = scenes[i];
        const { audioBase64, durationSec } = await requestSceneTts(sc.narration, project.voice);
        onUpdateProject(selectedTopic.key, (prev) => ({
          ...prev,
          scenes: prev.scenes.map((item, idx) =>
            idx === i
              ? {
                  ...item,
                  audioBase64,
                  audioDurationSec: durationSec,
                  durationSec: Math.max(2.5, Number((durationSec + 0.35).toFixed(2))),
                }
              : item,
          ),
        }));
      }
      setStatusMessage({
        type: 'ok',
        text: `Todas as ${scenes.length} locuções foram geradas com a voz ${project.voice}.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao gerar locuções.',
      });
    } finally {
      setTtsBusyIdx(null);
    }
  }

  async function handlePlaySceneAudio(idx: number) {
    const sc = scenes[idx];
    if (!sc?.audioBase64) return;
    stopPreviewAudio();
    setIsPlaying(false);
    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioContext();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();
      const { buffer } = await decodeWavBase64(sc.audioBase64, ctx);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start();
      activeSourceRef.current = src;
    } catch {
      setStatusMessage({ type: 'err', text: 'Não foi possível reproduzir o áudio desta cena.' });
    }
  }

  async function handleExportVideo() {
    setIsPlaying(false);
    stopPreviewAudio();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportProgress({ pct: 2, stage: 'Iniciando gravador de vídeo' });
    setStatusMessage(null);

    try {
      const result = await exportLessonVideo({
        topic: selectedTopic,
        scenes,
        resolution: project.resolution,
        showSubtitles,
        avatarStyle,
        signal: controller.signal,
        onProgress: (pct, stage) => {
          setExportProgress({ pct, stage });
        },
      });
      onSaveExport(selectedTopic.key, result);
      onUpdateProject(selectedTopic.key, (prev) => ({
        ...prev,
        exportedAt: new Date().toISOString(),
      }));
      setStatusMessage({
        type: 'ok',
        text: `Videoaula exportada (${result.durationSec}s · ${(result.blob.size / (1024 * 1024)).toFixed(1)} MB).`,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setStatusMessage({
          type: 'err',
          text: err instanceof Error ? err.message : 'Falha na exportação do vídeo.',
        });
      }
    } finally {
      setExportProgress(null);
      exportAbortRef.current = null;
    }
  }

  const filteredModules = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    if (!q) return modules;
    return modules
      .map((m) => ({
        ...m,
        topics: m.topics.filter(
          (tp) =>
            tp.title.toLowerCase().includes(q) ||
            `${m.id}.${tp.index + 1}`.includes(q) ||
            m.title.toLowerCase().includes(q),
        ),
      }))
      .filter((m) => m.topics.length > 0);
  }, [modules, sidebarSearch]);

  const audioReadyCount = scenes.filter((s) => Boolean(s.audioBase64)).length;

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-5 px-4 py-5 lg:grid-cols-[276px_minmax(0,1fr)] lg:px-6">
      {/* Compact Curriculum Selector */}
      <aside className="flex max-h-[calc(100vh-110px)] flex-col rounded-xl border border-[#1E2924] bg-[#101613]">
        <div className="space-y-2 border-b border-[#1E2924] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-[#7D8C84]" />
            <input
              type="search"
              value={sidebarSearch}
              onChange={(e) => setSidebarSearch(e.target.value)}
              placeholder="Buscar módulo ou tópico..."
              className="w-full rounded-lg border border-[#24312B] bg-[#0B0F0D] py-2 pr-3 pl-8 text-sm text-[#E9EFEB] placeholder-[#7D8C84] focus:border-[#18D20E] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={onOpenNewLessonModal}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#28472F] bg-[#132217] px-3 py-2 text-xs font-semibold text-[#C8F7C5] transition-colors hover:border-[#18D20E] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5 text-[#18D20E]" />
            Adicionar Nova Aula
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {filteredModules.map((mod) => {
            const isExpanded = Boolean(sidebarSearch.trim()) || expandedModId === mod.id;
            return (
              <div key={mod.id} className="mb-1">
                <button
                  type="button"
                  onClick={() => setExpandedModId(isExpanded && !sidebarSearch.trim() ? -1 : mod.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-[#C7D3CC] hover:bg-[#161F1B]"
                >
                  <span className="truncate">
                    <span className="mr-1.5 font-mono text-[#18D20E] tabular-nums">
                      {String(mod.id).padStart(2, '0')}
                    </span>
                    {mod.shortTitle}
                  </span>
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#7D8C84]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#7D8C84]" />
                  )}
                </button>

                {isExpanded && (
                  <div className="mt-0.5 space-y-0.5 pl-2">
                    {mod.topics.map((tp) => {
                      const active = tp.key === selectedTopic.key;
                      const done = Boolean(exportedVideos[tp.key]);
                      return (
                        <div key={tp.key} className="group flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onSelectTopic(tp)}
                            className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                              active
                                ? 'bg-[#182920] font-medium text-[#FFFFFF]'
                                : 'text-[#9AA69F] hover:bg-[#151D19] hover:text-[#E9EFEB]'
                            }`}
                          >
                            <span className="truncate">
                              <span className="mr-1.5 font-mono text-[#7D8C84] tabular-nums">
                                {tp.isCustom ? 'EXTRA' : `${mod.id}.${tp.index + 1}`}
                              </span>
                              {tp.title}
                            </span>
                            {done && <Check className="h-3.5 w-3.5 shrink-0 text-[#18D20E]" />}
                          </button>
                          {tp.isCustom && (
                            <button
                              type="button"
                              onClick={() => onDeleteCustomLesson(tp.key)}
                              title="Excluir aula personalizada"
                              className="rounded p-1 text-[#7D8C84] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[#FF7B72]"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {summaryTopicsByMod[mod.id] && (
                      <button
                        type="button"
                        onClick={() => onSelectTopic(summaryTopicsByMod[mod.id])}
                        className={`flex w-full items-center justify-between gap-2 rounded-md border border-dashed px-2.5 py-1.5 text-left text-xs transition-colors ${
                          summaryTopicsByMod[mod.id].key === selectedTopic.key
                            ? 'border-[#18D20E]/60 bg-[#182920] font-medium text-[#FFFFFF]'
                            : 'border-[#24312B] text-[#9EE69B] hover:bg-[#151D19] hover:text-white'
                        }`}
                      >
                        <span className="truncate">
                          <span className="mr-1.5 font-mono text-[#18D20E]">
                            M{mod.id}
                          </span>
                          Resumo & Exercícios
                        </span>
                        {exportedVideos[summaryTopicsByMod[mod.id].key] && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#18D20E]" />
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Two-Zone Studio Workspace: Stage (65%) + Script/Controls (35%) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(350px,1fr)]">
        {/* Main Video Stage */}
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#9AA69F] tabular-nums">
                Módulo {selectedTopic.moduleId} ·{' '}
                {selectedTopic.isModuleSummary
                  ? 'Resumo e Exercícios Resolvidos'
                  : selectedTopic.isCustom
                    ? 'Aula Personalizada'
                    : `Tópico ${selectedTopic.moduleId}.${selectedTopic.index + 1}`}{' '}
                · {scenes.length} cenas · {formatClock(totalDuration)} · {audioReadyCount}/
                {scenes.length} áudios
              </p>
              <h1 className="font-display text-2xl font-bold tracking-tight text-white">
                {selectedTopic.title}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#26332D] bg-[#121915] px-3 py-2 text-xs font-medium text-[#E9EFEB] hover:border-[#18D20E]">
                <ImagePlus className="h-3.5 w-3.5 text-[#18D20E]" />
                Trocar Imagem
                <input
                  type="file"
                  accept=".svg,.png,.jpg,.jpeg,.webp"
                  onChange={handleVisualFileChange}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => onAddToBatch(selectedTopic)}
                disabled={batchKeys.has(selectedTopic.key)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#26332D] bg-[#121915] px-3 py-2 text-xs font-medium text-[#E9EFEB] hover:border-[#18D20E] disabled:opacity-50"
              >
                {batchKeys.has(selectedTopic.key) ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#18D20E]" />
                    Na fila
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar ao lote
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 16:9 Interactive Canvas Stage */}
          <div className="overflow-hidden rounded-xl border border-[#223029] bg-[#0B0F0D] shadow-2xl">
            <div className="relative aspect-video w-full bg-[#0B0F0D]">
              <canvas
                ref={canvasRef}
                width={1280}
                height={720}
                onMouseMove={handleCanvasMouseMove}
                onMouseLeave={() => {
                  hoverCanvasPtRef.current = null;
                  setHoverOverDiagram(false);
                }}
                onClick={handleCanvasClick}
                title="Clique no diagrama para marcar um foco animado ou clique fora para reproduzir/pausar"
                className={`h-full w-full object-contain ${
                  hoverOverDiagram ? 'cursor-crosshair' : 'cursor-pointer'
                }`}
              />
            </div>

            {/* Interactive Playback & Scene Transport */}
            <div className="border-t border-[#1D2823] bg-[#101613] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  aria-label={isPlaying ? 'Pausar prévia' : 'Reproduzir prévia'}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#18D20E] text-[#081008] transition-colors hover:bg-[#24E619]"
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 pl-0.5" />}
                </button>

                <button
                  type="button"
                  onClick={() => seekDelta(-5)}
                  title="Voltar 5 segundos"
                  className="rounded-md border border-[#24312B] bg-[#0B0F0D] px-2 py-1.5 font-mono text-[11px] text-[#C7D3CC] hover:border-[#18D20E]"
                >
                  <RotateCcw className="inline h-3 w-3 mr-0.5" />
                  5s
                </button>

                <button
                  type="button"
                  onClick={() => seekDelta(5)}
                  title="Avançar 5 segundos"
                  className="rounded-md border border-[#24312B] bg-[#0B0F0D] px-2 py-1.5 font-mono text-[11px] text-[#C7D3CC] hover:border-[#18D20E]"
                >
                  5s
                  <RotateCw className="inline h-3 w-3 ml-0.5" />
                </button>

                <input
                  type="range"
                  min={0}
                  max={totalDuration}
                  step={0.05}
                  value={Math.min(currentTime, totalDuration)}
                  onChange={(e) => {
                    setIsPlaying(false);
                    const val = Number(e.target.value);
                    setCurrentTime(val);
                    setActiveSceneIdx(getSceneAtTime(scenes, val).sceneIndex);
                  }}
                  className="h-1.5 min-w-[120px] flex-1 cursor-pointer accent-[#18D20E]"
                />

                <span className="font-mono text-xs text-[#C7D3CC] tabular-nums">
                  {formatClock(currentTime)} / {formatClock(totalDuration)}
                </span>

                <select
                  value={playbackRate}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setPlaybackRate(Number(e.target.value));
                  }}
                  title="Velocidade da prévia"
                  className="rounded-md border border-[#26332D] bg-[#0B0F0D] px-2 py-1.5 font-mono text-xs text-[#E9EFEB]"
                >
                  <option value={0.75}>0.75x</option>
                  <option value={1}>1.0x</option>
                  <option value={1.25}>1.25x</option>
                  <option value={1.5}>1.5x</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowSubtitles((v) => !v)}
                  title="Alternar legendas no vídeo"
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                    showSubtitles
                      ? 'border-[#18D20E]/60 bg-[#182920] text-[#18D20E]'
                      : 'border-[#26332D] bg-[#0B0F0D] text-[#9AA69F]'
                  }`}
                >
                  <Subtitles className="h-3.5 w-3.5" />
                  Legendas
                </button>
              </div>

              {/* Interactive Focus Bar + Scene Tabs */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {scenes.map((sc, idx) => {
                    const isCurrent = idx === safeSceneIdx;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => jumpToScene(idx)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                          isCurrent
                            ? 'border-[#18D20E] bg-[#16241C] font-semibold text-white'
                            : 'border-[#1E2924] bg-[#0B0F0D] text-[#9AA69F] hover:text-white'
                        }`}
                      >
                        <span>{sc.label}</span>
                        <span className="font-mono text-[11px] text-[#7D8C84] tabular-nums">
                          {sc.durationSec.toFixed(0)}s
                        </span>
                        {sc.audioBase64 && <Volume2 className="h-3 w-3 text-[#18D20E]" />}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={handleAddScene}
                    title="Adicionar nova cena ao roteiro"
                    className="inline-flex items-center gap-1 rounded-md border border-dashed border-[#2C3D34] bg-[#0B0F0D] px-2.5 py-1.5 text-xs font-medium text-[#9EE69B] hover:border-[#18D20E] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#18D20E]" />
                    Cena
                  </button>
                </div>

                {activeScene?.focusPoint && (
                  <button
                    type="button"
                    onClick={() => updateSceneField(safeSceneIdx, { focusPoint: undefined })}
                    className="inline-flex items-center gap-1 rounded-md border border-[#26332D] bg-[#0B0F0D] px-2 py-1 text-[11px] text-[#9EE69B] hover:border-[#FF7B72] hover:text-[#FFB4AF]"
                  >
                    <Crosshair className="h-3 w-3" />
                    Limpar foco no diagrama
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Export Output Card */}
          {currentExport && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#1E3B26] bg-[#101C14] px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-white">Vídeo pronto para download</p>
                <p className="text-xs text-[#9AA69F] tabular-nums">
                  {currentExport.fileName} · {currentExport.durationSec}s ·{' '}
                  {(currentExport.blob.size / (1024 * 1024)).toFixed(2)} MB
                </p>
              </div>
              <a
                href={currentExport.url}
                download={currentExport.fileName}
                className="inline-flex items-center gap-2 rounded-lg bg-[#18D20E] px-4 py-2 text-xs font-bold text-[#081008] hover:bg-[#24E619]"
              >
                <Download className="h-4 w-4" />
                Baixar Vídeo (.webm)
              </a>
            </div>
          )}
        </section>

        {/* Right Control & Script Deck */}
        <aside className="flex flex-col gap-4 rounded-xl border border-[#1E2924] bg-[#101613] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2924] pb-3">
            <div>
              <h2 className="font-display text-lg font-bold text-white">Roteiro, Avatar e Voz</h2>
              <p className="text-xs text-[#9AA69F]">Cena selecionada: {activeScene?.label}</p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleResetScript}
                disabled={isPolishing || Boolean(exportProgress)}
                title="Restaurar roteiro original"
                className="inline-flex items-center gap-1 rounded-lg border border-[#24312B] bg-[#0B0F0D] px-2.5 py-1.5 text-xs text-[#9AA69F] hover:border-[#3A4D43] hover:text-white disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restaurar
              </button>
              <button
                type="button"
                onClick={handlePolishScript}
                disabled={isPolishing || Boolean(exportProgress)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3D34] bg-[#151F1A] px-3 py-1.5 text-xs font-medium text-[#E9EFEB] hover:border-[#18D20E] disabled:opacity-50"
              >
                {isPolishing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#18D20E]" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[#18D20E]" />
                )}
                Aprimorar Roteiro
              </button>
            </div>
          </div>

          {/* Voice, Avatar & Resolution Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-[#9AA69F]">
              Avatar Falante
              <select
                value={avatarStyle}
                onChange={(e) =>
                  onUpdateProject(selectedTopic.key, (prev) => ({
                    ...prev,
                    avatarStyle: e.target.value as AvatarStyle,
                  }))
                }
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-2.5 py-2 text-xs text-white focus:border-[#18D20E] focus:outline-none"
              >
                {AVATAR_STYLES.map((av) => (
                  <option key={av.id} value={av.id}>
                    {av.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-[#9AA69F]">
              Voz da Locução (pt-BR)
              <select
                value={project.voice}
                onChange={(e) =>
                  onUpdateProject(selectedTopic.key, (prev) => ({
                    ...prev,
                    voice: e.target.value as VoiceName,
                  }))
                }
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-2.5 py-2 text-xs text-white focus:border-[#18D20E] focus:outline-none"
              >
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} — {v.note}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs text-[#9AA69F] sm:col-span-2">
              Resolução do Vídeo
              <select
                value={project.resolution}
                onChange={(e) =>
                  onUpdateProject(selectedTopic.key, (prev) => ({
                    ...prev,
                    resolution: e.target.value as VideoResolution,
                  }))
                }
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-2.5 py-2 text-xs text-white focus:border-[#18D20E] focus:outline-none"
              >
                <option value="720p">1280 × 720 (HD 720p · Rápido)</option>
                <option value="1080p">1920 × 1080 (Full HD 1080p)</option>
              </select>
            </label>
          </div>

          <button
            type="button"
            onClick={handleGenerateAllVoices}
            disabled={ttsBusyIdx !== null || Boolean(exportProgress)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#26422D] bg-[#142319] px-3 py-2.5 text-xs font-semibold text-[#E9EFEB] hover:border-[#18D20E] disabled:opacity-50"
          >
            {ttsBusyIdx === 'all' ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#18D20E]" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#18D20E]" />
            )}
            Gerar Locução + Lip-Sync ({scenes.length} cenas)
          </button>

          {/* Active Scene Editor */}
          {activeScene && (
            <div className="flex flex-col gap-3 rounded-lg border border-[#1E2924] bg-[#0B0F0D] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                  <UserCheck className="h-3.5 w-3.5 text-[#18D20E]" />
                  {activeScene.label}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleMoveScene(safeSceneIdx, -1)}
                    disabled={safeSceneIdx === 0}
                    title="Mover cena para antes"
                    className="rounded border border-[#24312B] p-1 text-[#9AA69F] hover:text-white disabled:opacity-30"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveScene(safeSceneIdx, 1)}
                    disabled={safeSceneIdx >= scenes.length - 1}
                    title="Mover cena para depois"
                    className="rounded border border-[#24312B] p-1 text-[#9AA69F] hover:text-white disabled:opacity-30"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  {scenes.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteScene(safeSceneIdx)}
                      title="Excluir esta cena"
                      className="rounded border border-[#24312B] p-1 text-[#9AA69F] hover:text-[#FF7B72]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                  {activeScene.audioBase64 && (
                    <button
                      type="button"
                      onClick={() => handlePlaySceneAudio(safeSceneIdx)}
                      className="rounded border border-[#26332D] px-2 py-1 text-[11px] text-[#C7D3CC] hover:border-[#18D20E]"
                    >
                      Ouvir
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleGenerateSceneVoice(safeSceneIdx)}
                    disabled={ttsBusyIdx !== null || Boolean(exportProgress)}
                    className="inline-flex items-center gap-1 rounded border border-[#26332D] bg-[#131B17] px-2 py-1 text-[11px] font-medium text-[#E9EFEB] hover:border-[#18D20E] disabled:opacity-50"
                  >
                    {ttsBusyIdx === safeSceneIdx && <Loader2 className="h-3 w-3 animate-spin" />}
                    {activeScene.audioBase64 ? 'Regerar voz' : 'Gerar voz'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-[11px] text-[#9AA69F]">
                  Título na tela
                  <input
                    type="text"
                    value={activeScene.title}
                    onChange={(e) => updateSceneField(safeSceneIdx, { title: e.target.value })}
                    className="w-full rounded-md border border-[#24312B] bg-[#101613] px-2 py-1.5 text-xs text-white focus:border-[#18D20E] focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#9AA69F]">
                  Layout da cena
                  <select
                    value={activeScene.kind}
                    onChange={(e) =>
                      updateSceneField(safeSceneIdx, { kind: e.target.value as SceneKind })
                    }
                    className="w-full rounded-md border border-[#24312B] bg-[#101613] px-2 py-1.5 text-xs text-white focus:border-[#18D20E] focus:outline-none"
                  >
                    {SCENE_KINDS.map((sk) => (
                      <option key={sk.id} value={sk.id}>
                        {sk.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs text-[#9AA69F]">
                Texto falado na cena (narração do avatar)
                <textarea
                  rows={4}
                  value={activeScene.narration}
                  onChange={(e) =>
                    updateSceneField(safeSceneIdx, {
                      narration: e.target.value,
                      audioBase64: undefined,
                      audioDurationSec: undefined,
                    })
                  }
                  className="w-full rounded-lg border border-[#24312B] bg-[#101613] p-2.5 text-sm leading-relaxed text-[#E9EFEB] focus:border-[#18D20E] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs text-[#9AA69F]">
                Legenda exibida na tela
                <input
                  type="text"
                  value={activeScene.subtitle}
                  onChange={(e) => updateSceneField(safeSceneIdx, { subtitle: e.target.value })}
                  className="w-full rounded-lg border border-[#24312B] bg-[#101613] px-2.5 py-2 text-xs text-[#E9EFEB] focus:border-[#18D20E] focus:outline-none"
                />
              </label>

              <button
                type="button"
                onClick={() => setShowVisualDetails((v) => !v)}
                className="flex items-center justify-between rounded-md border border-[#1E2924] bg-[#101613] px-2.5 py-1.5 text-xs text-[#C7D3CC] hover:border-[#2E4037]"
              >
                <span>Editar tópicos, equações e destaque visual</span>
                {showVisualDetails ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>

              {showVisualDetails && (
                <div className="space-y-2.5 border-t border-[#1E2924] pt-2.5">
                  <label className="flex flex-col gap-1 text-[11px] text-[#9AA69F]">
                    Tópicos / Passos na tela (1 por linha)
                    <textarea
                      rows={3}
                      value={activeScene.bullets.join('\n')}
                      onChange={(e) =>
                        updateSceneField(safeSceneIdx, {
                          bullets: e.target.value
                            .split('\n')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full rounded-md border border-[#24312B] bg-[#101613] p-2 text-xs text-white focus:border-[#18D20E] focus:outline-none"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#C7D3CC]">
                    <input
                      type="checkbox"
                      checked={Boolean(activeScene.isOrderedSteps)}
                      onChange={(e) =>
                        updateSceneField(safeSceneIdx, { isOrderedSteps: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[#18D20E]"
                    />
                    Numerar lista (01, 02, 03…)
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-[#9AA69F]">
                    Equações / Fórmulas (1 por linha)
                    <textarea
                      rows={2}
                      value={activeScene.equations.join('\n')}
                      onChange={(e) =>
                        updateSceneField(safeSceneIdx, {
                          equations: e.target.value
                            .split('\n')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full rounded-md border border-[#24312B] bg-[#101613] p-2 font-mono text-xs text-white focus:border-[#18D20E] focus:outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-[#9AA69F]">
                    Ponto-chave (callout)
                    <input
                      type="text"
                      value={activeScene.callout?.text || ''}
                      onChange={(e) =>
                        updateSceneField(safeSceneIdx, {
                          callout: e.target.value.trim()
                            ? { text: e.target.value, isWarn: Boolean(activeScene.callout?.isWarn) }
                            : undefined,
                        })
                      }
                      className="w-full rounded-md border border-[#24312B] bg-[#101613] px-2 py-1.5 text-xs text-white focus:border-[#18D20E] focus:outline-none"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {statusMessage && (
            <p
              className={`rounded-lg border px-3 py-2 text-xs ${
                statusMessage.type === 'ok'
                  ? 'border-[#1E4728] bg-[#102015] text-[#C8F7C5]'
                  : 'border-[#5E2623] bg-[#221212] text-[#FFB4AF]'
              }`}
            >
              {statusMessage.text}
            </p>
          )}

          {/* Export Action & Progress */}
          <div className="mt-auto border-t border-[#1E2924] pt-3">
            {exportProgress ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-[#C7D3CC]">
                  <span>{exportProgress.stage}</span>
                  <span className="font-mono tabular-nums">{exportProgress.pct}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#1C2621]">
                  <div
                    className="h-full bg-[#18D20E] transition-all duration-150"
                    style={{ width: `${exportProgress.pct}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => exportAbortRef.current?.abort()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#5E2623] bg-[#221212] py-2 text-xs font-semibold text-[#FFB4AF]"
                >
                  <Square className="h-3.5 w-3.5" />
                  Cancelar exportação
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleExportVideo}
                disabled={ttsBusyIdx !== null}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#18D20E] px-4 py-3 text-sm font-bold text-[#081008] transition-colors hover:bg-[#24E619] disabled:opacity-50"
              >
                <Film className="h-4 w-4" />
                Exportar Videoaula ({project.resolution})
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
