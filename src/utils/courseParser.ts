import type {
  CourseConfig,
  CourseModule,
  CourseTopic,
  ParsedCourse,
  SolvedExercise,
} from '../types';

export const DEFAULT_COURSE_HTML_PATH = '/assets/aistudio/index_85914b5f.html';

const SVG_STYLE_BLOCK = `
  svg {
    --bg: #0b0f0d;
    --ink: #e9efeb;
    --mut: #9aa69f;
    --line: #2a3530;
    --acc: #18d20e;
    --warn: #ff7b72;
    --blue: #79a8ff;
  }
  a { text-decoration: none; cursor: default; }
  text, tspan { font-family: "Archivo", system-ui, sans-serif; }
  .ln { stroke: #e9efeb; fill: none; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .th { stroke: #c5d1c9; fill: none; stroke-width: 1; }
  .ds { stroke: #9aa69f; fill: none; stroke-width: 1.25; stroke-dasharray: 5 4; }
  .ac { stroke: #18d20e; fill: none; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .bl { stroke: #79a8ff; fill: none; stroke-width: 2.1; stroke-linecap: round; stroke-linejoin: round; }
  .rd { stroke: #ff7b72; fill: none; stroke-width: 2.1; stroke-linecap: round; stroke-linejoin: round; }
  .fa { fill: #18d20e; stroke: none; }
  .fb { fill: #79a8ff; stroke: none; }
  .fr { fill: #ff7b72; stroke: none; }
  .fi { fill: #e9efeb; stroke: none; }
  .fm { fill: #9aa69f; stroke: none; }
  .fw { fill: #111714; stroke: #e9efeb; stroke-width: 1.4; }
  .fl { fill: #26332d; stroke: none; }
  .tx { fill: #e9efeb; font-size: 12.5px; }
  .tm { fill: #9aa69f; font-size: 11.5px; }
  .tb { fill: #e9efeb; font-size: 13.5px; font-weight: 700; }
  .ta { fill: #18d20e; font-size: 12.5px; font-weight: 700; }
`;

const SVG_ARROW_DEFS = `
  <defs>
    <marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0 0L10 5L0 10z" fill="#18d20e" />
    </marker>
  </defs>
`;

export function parseViewBox(svgHtml: string): { vb: string; width: number; height: number } {
  const match = svgHtml.match(/viewBox=["']([^"']+)["']/i);
  const vb = match ? match[1].trim() : '0 0 480 260';
  const parts = vb.split(/[\s,]+/).map(Number);
  const width = parts.length === 4 && Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 480;
  const height = parts.length === 4 && Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 260;
  return { vb, width, height };
}

function normalizeInlineSvgForDarkCanvas(inner: string): string {
  // Replace inline white text on green `.fa` blocks with high-contrast dark ink
  return inner.replace(/style=(["'])([^"']*?)\1/gi, (_full, quote: string, styleBody: string) => {
    const fixed = styleBody.replace(/fill\s*:\s*#fff\b/gi, 'fill:#081008;font-weight:700');
    return `style=${quote}${fixed}${quote}`;
  });
}

export function buildStandaloneSvg(svgHtml: string): string {
  if (!svgHtml) return '';
  const { vb, width, height } = parseViewBox(svgHtml);
  const innerMatch = svgHtml.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
  const rawInner = innerMatch ? innerMatch[1] : svgHtml;
  const inner = normalizeInlineSvgForDarkCanvas(rawInner);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${width}" height="${height}">${SVG_ARROW_DEFS}<style>${SVG_STYLE_BLOCK}</style>${inner}</svg>`;
}

function splitFigureParts(figureHtml: string): {
  svgHtml: string;
  standaloneSvg: string;
  viewBox: string;
  caption: string;
} {
  const svgMatch = figureHtml.match(/<svg[\s\S]*?<\/svg>/i);
  const svgHtml = svgMatch ? svgMatch[0] : '';
  const capMatch = figureHtml.match(/<figcaption>([\s\S]*?)<\/figcaption>/i);
  const rawCap = capMatch ? capMatch[1] : '';
  const caption = rawCap.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const { vb } = parseViewBox(svgHtml);
  const standaloneSvg = buildStandaloneSvg(svgHtml);
  return { svgHtml, standaloneSvg, viewBox: vb, caption };
}

interface RawTopic {
  t: string;
  h: string;
  f: () => string;
}

interface RawModule {
  id: number;
  s: string;
  t: string;
  intro: string;
  h?: number;
  topics: RawTopic[];
  resumo?: string[];
  ex?: Array<{ q: string; s: string }>;
  prat?: Array<{ q: string; o: string[]; e: string }>;
  quiz?: Array<unknown>;
}

export function parseCourseHtmlText(rawHtml: string, sourceName = 'index_85914b5f.html'): ParsedCourse {
  const startMarker = 'const CFG={';
  const endMarker = '// ===== Extras =====';
  const startIdx = rawHtml.indexOf(startMarker);
  const endIdx = rawHtml.indexOf(endMarker, startIdx);

  if (startIdx === -1 || endIdx === -1) {
    throw new Error('Estrutura de módulos não encontrada no HTML enviado.');
  }

  const scriptSlice = rawHtml.slice(startIdx, endIdx);

  // modMap(m) relies on read() and esc() defined later in the course HTML.
  // Provide safe local polyfills so modMap renders every module's SVG roadmap cleanly.
  const helperPreamble = `
    const read = () => false;
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  `;

  const evaluator = new Function(
    `${helperPreamble}\n${scriptSlice}\nreturn {
      CFG,
      MODS,
      heroSvg: typeof heroSvg === "function" ? heroSvg() : "",
      modMaps: typeof modMap === "function" ? MODS.map((m) => modMap(m)) : []
    };`,
  );

  const result = evaluator() as {
    CFG: CourseConfig;
    MODS: RawModule[];
    heroSvg: string;
    modMaps: string[];
  };

  const modules: CourseModule[] = result.MODS.map((mod, modIdx) => {
    const topics: CourseTopic[] = mod.topics.map((tp, index) => {
      const figureHtml = typeof tp.f === 'function' ? tp.f() : '';
      const { svgHtml, standaloneSvg, viewBox, caption } = splitFigureParts(figureHtml);
      return {
        key: `${mod.id}-${index}`,
        moduleId: mod.id,
        moduleTitle: mod.t,
        moduleShortTitle: mod.s,
        index,
        title: tp.t,
        html: tp.h,
        figureHtml,
        svgHtml,
        standaloneSvg,
        viewBox,
        caption,
      };
    });

    const mapFigHtml = result.modMaps?.[modIdx] || '';
    const mapParts = splitFigureParts(mapFigHtml);

    const solvedExercises: SolvedExercise[] = Array.isArray(mod.ex)
      ? mod.ex.map((item) => ({
          question: item.q || '',
          solution: item.s || '',
        }))
      : [];

    return {
      id: mod.id,
      shortTitle: mod.s,
      title: mod.t,
      intro: mod.intro,
      hours: mod.h || 8,
      topics,
      summaryPoints: Array.isArray(mod.resumo) ? mod.resumo : [],
      solvedExercises,
      exercisesCount: solvedExercises.length,
      practiceCount: Array.isArray(mod.prat) ? mod.prat.length : 0,
      quizCount: Array.isArray(mod.quiz) ? mod.quiz.length : 0,
      mapSvg: mapParts.standaloneSvg,
    };
  });

  return {
    config: {
      curso: result.CFG.curso,
      cursoCurto: result.CFG.cursoCurto,
      horas: result.CFG.horas,
      empresa: result.CFG.empresa,
      responsavel: result.CFG.responsavel,
      registro: result.CFG.registro,
      revisao: Boolean(result.CFG.revisao),
      videos: result.CFG.videos || {},
    },
    modules,
    heroSvg: buildStandaloneSvg(result.heroSvg),
    rawHtml,
    sourceName,
  };
}

export async function loadAndParseCourseHtml(
  path = DEFAULT_COURSE_HTML_PATH,
): Promise<ParsedCourse> {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Não foi possível carregar o HTML do curso (${response.status}).`);
  }
  const rawHtml = await response.text();
  const sourceName = path.split('/').pop() || 'index_85914b5f.html';
  return parseCourseHtmlText(rawHtml, sourceName);
}

export function createModuleSummaryTopic(mod: CourseModule): CourseTopic {
  const resumoHtml = mod.summaryPoints.length
    ? `<ul>${mod.summaryPoints.map((pt) => `<li>${pt}</li>`).join('')}</ul>`
    : '';
  return {
    key: `m${mod.id}-resumo`,
    moduleId: mod.id,
    moduleTitle: mod.title,
    moduleShortTitle: mod.shortTitle,
    index: mod.topics.length,
    title: `Resumo e Exercícios — ${mod.shortTitle}`,
    html: `<p>${mod.intro}</p>${resumoHtml}`,
    figureHtml: '',
    svgHtml: mod.mapSvg,
    standaloneSvg: mod.mapSvg,
    viewBox: '0 0 480 260',
    caption: `Mapa completo do Módulo ${mod.id}: ${mod.topics.length} tópicos, ${mod.exercisesCount} exercícios resolvidos e ${mod.quizCount} questões.`,
    isModuleSummary: true,
    solvedExercises: mod.solvedExercises,
    summaryPoints: mod.summaryPoints,
    quizCount: mod.quizCount,
  };
}

export function injectVideosIntoCourseHtml(rawHtml: string, videos: Record<string, string>): string {
  const cleanMap: Record<string, string> = {};
  for (const [key, value] of Object.entries(videos)) {
    // Only inject real topic keys ("modId-topicIndex") into CFG.videos
    if (!/^\d+-\d+$/.test(key)) continue;
    const trimmed = value.trim();
    if (trimmed) {
      cleanMap[key] = trimmed;
    }
  }
  const serialized = JSON.stringify(cleanMap);
  const pattern = /videos:\s*\{[^}]*\}/;
  if (!pattern.test(rawHtml)) {
    return rawHtml;
  }
  return rawHtml.replace(pattern, `videos:${serialized}`);
}
