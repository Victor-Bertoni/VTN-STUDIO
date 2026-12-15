import type { CourseTopic, LessonScene, VoiceName } from '../types';
import { extractTopicContent } from './lessonBuilder';

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function decodeWavBase64(
  audioBase64: string,
  ctx?: AudioContext,
): Promise<{ buffer: AudioBuffer; durationSec: number }> {
  const localCtx = ctx || new AudioContext();
  const shouldClose = !ctx;
  try {
    const arrayBuffer = base64ToArrayBuffer(audioBase64);
    const buffer = await localCtx.decodeAudioData(arrayBuffer.slice(0));
    return { buffer, durationSec: buffer.duration };
  } finally {
    if (shouldClose && localCtx.state !== 'closed') {
      await localCtx.close().catch(() => {});
    }
  }
}

export async function requestSceneTts(
  text: string,
  voice: VoiceName,
): Promise<{ audioBase64: string; durationSec: number }> {
  const response = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice }),
  });
  const payload = (await response.json()) as {
    audioBase64?: string;
    error?: string;
  };
  if (!response.ok || !payload.audioBase64) {
    throw new Error(payload.error || 'Falha ao gerar áudio da cena.');
  }
  const { durationSec } = await decodeWavBase64(payload.audioBase64);
  return {
    audioBase64: payload.audioBase64,
    durationSec: Number(durationSec.toFixed(2)),
  };
}

export async function requestAiScriptPolish(
  topic: CourseTopic,
  scenes: LessonScene[],
): Promise<Array<{ id: string; narration: string; subtitle: string }>> {
  const extracted = extractTopicContent(topic.html);
  const exercisesText = (topic.solvedExercises || [])
    .map((ex, i) => `Exercício ${i + 1}: ${ex.question} | Solução: ${ex.solution}`)
    .join('\n');
  const fullRawText = [extracted.rawText, exercisesText].filter(Boolean).join('\n\n');

  const response = await fetch('/api/script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      moduleId: topic.moduleId,
      moduleTitle: topic.moduleTitle,
      topicTitle: topic.title,
      topicIndex: topic.index,
      rawText: fullRawText,
      scenes: scenes.map((s) => ({
        id: s.id,
        kind: s.kind,
        title: s.title,
        bullets: s.bullets,
        equations: s.equations,
        table: s.table,
        exercises: s.exercises,
        callout: s.callout?.text || '',
        caption: s.caption || '',
        currentNarration: s.narration,
      })),
    }),
  });
  const payload = (await response.json()) as {
    scenes?: Array<{ id: string; narration: string; subtitle: string }>;
    error?: string;
  };
  if (!response.ok || !Array.isArray(payload.scenes)) {
    throw new Error(payload.error || 'Falha ao aprimorar roteiro com IA.');
  }
  return payload.scenes;
}

export interface AiLessonDraft {
  caption: string;
  svgInner: string;
  openingParagraph: string;
  openingNarration: string;
  conceptTitle: string;
  bullets: string[];
  isOrderedSteps: boolean;
  conceptNarration: string;
  equations: string[];
  calloutText: string;
  calloutWarn: boolean;
  formulasNarration: string;
  closingNarration: string;
}

export async function requestAiLessonDraft(input: {
  title: string;
  moduleId: number;
  moduleTitle: string;
  notes: string;
}): Promise<AiLessonDraft> {
  const response = await fetch('/api/create-lesson', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const payload = (await response.json()) as AiLessonDraft & { error?: string };
  if (!response.ok || !payload.openingNarration) {
    throw new Error(payload.error || 'Falha ao criar aula com IA.');
  }
  return payload;
}

