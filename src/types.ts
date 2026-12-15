export type VoiceName = 'Kore' | 'Charon' | 'Puck' | 'Fenrir' | 'Zephyr';

export type VideoResolution = '720p' | '1080p';

export type SceneKind = 'abertura' | 'conceito' | 'formulas' | 'exercicios' | 'sintese';

export type AvatarStyle = 'engenheiro' | 'instrutora' | 'drone' | 'oculto';

export interface CourseConfig {
  curso: string;
  cursoCurto: string;
  horas: number;
  empresa: string;
  responsavel: string;
  registro: string;
  revisao?: boolean;
  videos: Record<string, string>;
}

export interface SolvedExercise {
  question: string;
  solution: string;
}

export interface CourseTopic {
  key: string; // e.g. "1-0", "m1-resumo", or "custom-1734..."
  moduleId: number;
  moduleTitle: string;
  moduleShortTitle: string;
  index: number;
  title: string;
  html: string;
  figureHtml: string;
  svgHtml: string;
  standaloneSvg: string;
  viewBox: string;
  caption: string;
  isModuleSummary?: boolean;
  isCustom?: boolean;
  customImageDataUrl?: string;
  solvedExercises?: SolvedExercise[];
  summaryPoints?: string[];
  quizCount?: number;
}

export interface CourseModule {
  id: number;
  shortTitle: string;
  title: string;
  intro: string;
  hours: number;
  topics: CourseTopic[];
  summaryPoints: string[];
  solvedExercises: SolvedExercise[];
  exercisesCount: number;
  practiceCount: number;
  quizCount: number;
  mapSvg: string;
}

export interface ParsedCourse {
  config: CourseConfig;
  modules: CourseModule[];
  heroSvg: string;
  rawHtml: string;
  sourceName: string;
}

export interface ParsedTable {
  headers: string[];
  rows: string[][];
}

export interface SceneFocusPoint {
  x: number; // 0..1 normalized within diagram viewport
  y: number; // 0..1 normalized within diagram viewport
}

export interface LessonScene {
  id: string;
  kind: SceneKind;
  label: string;
  title: string;
  paragraphs: string[];
  bullets: string[];
  isOrderedSteps?: boolean;
  stepOffset?: number;
  equations: string[];
  callout?: { text: string; isWarn: boolean };
  table?: ParsedTable;
  exercises?: SolvedExercise[];
  caption?: string;
  narration: string;
  subtitle: string;
  durationSec: number;
  audioBase64?: string;
  audioDurationSec?: number;
  focusPoint?: SceneFocusPoint;
}

export interface TopicProjectState {
  scenes: LessonScene[];
  voice: VoiceName;
  resolution: VideoResolution;
  avatarStyle: AvatarStyle;
  aiPolished?: boolean;
  exportedAt?: string;
  youtubeId?: string;
}

export interface BatchQueueItem {
  topicKey: string;
  moduleId: number;
  topicIndex: number;
  title: string;
  isModuleSummary?: boolean;
  isCustom?: boolean;
  status: 'pending' | 'scripting' | 'tts' | 'rendering' | 'done' | 'error';
  progress: number;
  error?: string;
  videoUrl?: string;
  fileName?: string;
  durationSec?: number;
  fileSizeBytes?: number;
}
