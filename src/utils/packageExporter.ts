import JSZip from 'jszip';
import type { CourseModule, CourseTopic, TopicProjectState } from '../types';
import { injectVideosIntoCourseHtml } from './courseParser';
import type { ExportVideoResult } from './videoEngine';

export interface StudioBackupPayload {
  version: 1;
  exportedAt: string;
  customTopics: CourseTopic[];
  projects: Record<
    string,
    {
      voice: TopicProjectState['voice'];
      resolution: TopicProjectState['resolution'];
      avatarStyle: TopicProjectState['avatarStyle'];
      aiPolished?: boolean;
      scenes: Array<{
        id: string;
        kind: TopicProjectState['scenes'][number]['kind'];
        label: string;
        title: string;
        bullets: string[];
        isOrderedSteps?: boolean;
        equations: string[];
        callout?: TopicProjectState['scenes'][number]['callout'];
        focusPoint?: TopicProjectState['scenes'][number]['focusPoint'];
        narration: string;
        subtitle: string;
        durationSec: number;
        audioBase64?: string;
        audioDurationSec?: number;
      }>;
    }
  >;
  youtubeMap: Record<string, string>;
}

export function buildBackupPayload(
  customTopics: CourseTopic[],
  projects: Record<string, TopicProjectState>,
  youtubeMap: Record<string, string>,
  includeAudio = false,
): StudioBackupPayload {
  const compactProjects: StudioBackupPayload['projects'] = {};
  for (const [key, proj] of Object.entries(projects)) {
    compactProjects[key] = {
      voice: proj.voice,
      resolution: proj.resolution,
      avatarStyle: proj.avatarStyle,
      aiPolished: proj.aiPolished,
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
        ...(includeAudio && s.audioBase64
          ? { audioBase64: s.audioBase64, audioDurationSec: s.audioDurationSec }
          : {}),
      })),
    };
  }

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    customTopics,
    projects: compactProjects,
    youtubeMap,
  };
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadProjectCodeZip(
  backup: StudioBackupPayload,
  exportedVideos: Record<string, ExportVideoResult> = {},
): Promise<void> {
  const response = await fetch('/api/download-project');
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `Falha ao baixar o código do projeto (${response.status}).`);
  }

  const baseBuffer = await response.arrayBuffer();
  const zip = await JSZip.loadAsync(baseBuffer);

  zip.file('public/vtn-backup.json', JSON.stringify(backup, null, 2));

  for (const [key, result] of Object.entries(exportedVideos)) {
    const safeName = `${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.webm`;
    zip.file(`public/videos/${safeName}`, result.blob);
  }

  const finalBlob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(finalBlob, 'vtn-studio-completo.zip');
}

export async function downloadVideosOnlyZip(
  exportedVideos: Record<string, ExportVideoResult>,
): Promise<number> {
  const entries = Object.entries(exportedVideos);
  if (entries.length === 0) {
    throw new Error('Nenhum vídeo exportado ainda. Renderize ao menos uma aula antes de baixar.');
  }

  const zip = new JSZip();
  const folder = zip.folder('videos');
  for (const [key, item] of entries) {
    const safeName = item.fileName || `${key}.webm`;
    folder?.file(safeName, item.blob);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, 'videos-vtn-exportados.zip');
  return entries.length;
}

function escapeJsTemplateContent(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

function buildInjectedOfflineHtml(
  rawHtml: string,
  modules: CourseModule[],
  customTopics: CourseTopic[],
  exportedVideos: Record<string, ExportVideoResult>,
  youtubeMap: Record<string, string>,
): { html: string; videoFiles: Array<{ zipPath: string; blob: Blob }> } {
  let html = injectVideosIntoCourseHtml(rawHtml, youtubeMap);

  const localVideoMap: Record<string, string> = {};
  const videoFiles: Array<{ zipPath: string; blob: Blob }> = [];

  // Map built-in topic keys + module summary keys
  for (const [key, result] of Object.entries(exportedVideos)) {
    const fileName = `${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.webm`;
    const zipPath = `videos/${fileName}`;
    videoFiles.push({ zipPath, blob: result.blob });
    localVideoMap[key] = zipPath;
  }

  // Compute target index (m.id + '-' + idx) for custom topics once pushed into MODS
  const customSnippets: string[] = [];
  for (const mod of modules) {
    const builtInCount = mod.topics.filter((t) => !t.isCustom).length;
    const modCustom = customTopics.filter((c) => c.moduleId === mod.id);
    modCustom.forEach((tp, idx) => {
      const htmlKey = `${mod.id}-${builtInCount + idx}`;
      if (localVideoMap[tp.key]) {
        localVideoMap[htmlKey] = localVideoMap[tp.key];
      }

      const figureBlock = tp.customImageDataUrl
        ? `<figure><img src="${tp.customImageDataUrl}" alt="${tp.title.replace(/"/g, '&quot;')}" style="max-width:100%;border-radius:10px" /><figcaption>${tp.caption || tp.title}</figcaption></figure>`
        : tp.standaloneSvg
          ? `<figure>${tp.standaloneSvg}<figcaption>${tp.caption || tp.title}</figcaption></figure>`
          : '';

      customSnippets.push(
        `{const _m=MODS.find(x=>x.id===${mod.id});if(_m){_m.topics.push({t:${JSON.stringify(tp.title)},h:\`${escapeJsTemplateContent(tp.html)}\`,f:()=>\`${escapeJsTemplateContent(figureBlock)}\`});}}`,
      );
    });
  }

  // Inject custom topics + LOCAL_VIDEOS map right before // ===== Extras =====
  const extrasMarker = '// ===== Extras =====';
  if (html.includes(extrasMarker)) {
    const injection = [
      `const LOCAL_VIDEOS=${JSON.stringify(localVideoMap)};`,
      ...customSnippets,
      extrasMarker,
    ].join('\n');
    html = html.replace(extrasMarker, injection);
  }

  // Upgrade videoBox(k) in course HTML so local videos play natively without YouTube
  const videoBoxRegex = /function videoBox\(k\)\{[\s\S]*?return[^}]+\}/;
  if (videoBoxRegex.test(html)) {
    html = html.replace(
      videoBoxRegex,
      `function videoBox(k){const localSrc=typeof LOCAL_VIDEOS!=='undefined'?LOCAL_VIDEOS[k]:'';if(localSrc){return \`<div class="vid"><video controls preload="metadata" playsinline style="width:100%;height:100%;background:#000;border-radius:8px" src="\${esc(localSrc)}"></video></div>\`;}const id=CFG.videos[k];return id?\`<div class="vid"><iframe src="https://www.youtube-nocookie.com/embed/\${esc(id)}" title="Videoaula" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>\`:''}`,
    );
  }

  return { html, videoFiles };
}

export async function downloadOfflineCoursePackageZip(params: {
  rawHtml: string;
  modules: CourseModule[];
  customTopics: CourseTopic[];
  exportedVideos: Record<string, ExportVideoResult>;
  youtubeMap: Record<string, string>;
  backup: StudioBackupPayload;
}): Promise<{ videoCount: number }> {
  const zip = new JSZip();
  const { html, videoFiles } = buildInjectedOfflineHtml(
    params.rawHtml,
    params.modules,
    params.customTopics,
    params.exportedVideos,
    params.youtubeMap,
  );

  zip.file('index.html', html);
  for (const vf of videoFiles) {
    zip.file(vf.zipPath, vf.blob);
  }
  zip.file('vtn-backup.json', JSON.stringify(params.backup, null, 2));
  zip.file(
    'ABRIR-CURSO.txt',
    [
      'Curso VTN Topografia - Pacote Completo para Uso Externo',
      '======================================================',
      '',
      '1. Extraia todos os arquivos desta pasta ZIP mantendo a subpasta "videos".',
      '2. Abra o arquivo "index.html" no navegador (Chrome, Edge ou Firefox).',
      '3. Todas as aulas extras e os videos exportados tocarao automaticamente dentro dos modulos.',
      '4. O arquivo "vtn-backup.json" guarda suas aulas personalizadas e roteiros para reimportacao no VTN Studio.',
      '',
    ].join('\n'),
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, 'curso-vtn-completo-externo.zip');
  return { videoCount: videoFiles.length };
}
