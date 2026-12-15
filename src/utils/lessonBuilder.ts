import type { CourseTopic, LessonScene, ParsedTable, SolvedExercise } from '../types';

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function stripHtmlToText(html: string): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  return cleanText(doc.body.textContent || '');
}

export function normalizeForSpeech(text: string): string {
  return text
    .replace(/Δh/g, 'delta h')
    .replace(/ΔE/g, 'delta Este')
    .replace(/ΔN/g, 'delta Norte')
    .replace(/ΔV/g, 'delta vertical')
    .replace(/Δ/g, 'variação ')
    .replace(/≈/g, ' aproximadamente ')
    .replace(/≤/g, ' menor ou igual a ')
    .replace(/≥/g, ' maior ou igual a ')
    .replace(/≠/g, ' diferente de ')
    .replace(/±/g, ' mais ou menos ')
    .replace(/×/g, ' vezes ')
    .replace(/÷/g, ' dividido por ')
    .replace(/−/g, ' menos ')
    .replace(/√/g, ' raiz quadrada de ')
    .replace(/π/g, ' pi ')
    .replace(/⊥/g, ' perpendicular ')
    .replace(/°/g, ' graus')
    .replace(/′/g, ' minutos')
    .replace(/″/g, ' segundos')
    .replace(/pts\/m²/gi, 'pontos por metro quadrado')
    .replace(/cm\/px/gi, 'centímetros por pixel')
    .replace(/mm\/px/gi, 'milímetros por pixel')
    .replace(/m\/s/gi, 'metros por segundo')
    .replace(/m²/g, ' metros quadrados')
    .replace(/m³/g, ' metros cúbicos')
    .replace(/km²/g, ' quilômetros quadrados')
    .replace(/·/g, '. ')
    .replace(/→/g, ', resultando em ')
    .replace(/—|–/g, ', ')
    .replace(/\bGSD\b/g, 'G S D')
    .replace(/\bRTK\b/g, 'R T K')
    .replace(/\bPPK\b/g, 'P P K')
    .replace(/\bFOV\b/g, 'campo de visão')
    .replace(/\bGCPs?\b/g, 'pontos de apoio')
    .replace(/\bMDT\b/g, 'modelo digital de terreno')
    .replace(/\bMDS\b/g, 'modelo digital de superfície')
    .replace(/\bEMQ\b/g, 'erro médio quadrático')
    .replace(/\s+/g, ' ')
    .trim();
}

export function estimateSpeechDuration(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(5.5, Math.min(38, Number((words / 2.25 + 1.5).toFixed(1))));
}

interface ExtractedTopicContent {
  paragraphs: string[];
  bullets: string[];
  isOrderedList: boolean;
  equations: string[];
  callouts: Array<{ text: string; isWarn: boolean }>;
  tables: ParsedTable[];
  rawText: string;
}

export function extractTopicContent(html: string): ExtractedTopicContent {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;

  const paragraphs: string[] = [];
  const bullets: string[] = [];
  let isOrderedList = false;
  const equations: string[] = [];
  const callouts: Array<{ text: string; isWarn: boolean }> = [];
  const tables: ParsedTable[] = [];

  if (!root) {
    return { paragraphs, bullets, isOrderedList, equations, callouts, tables, rawText: '' };
  }

  for (const child of Array.from(root.children)) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'p') {
      if (child.classList.contains('eq')) {
        const eq = cleanText(child.textContent || '');
        if (eq) equations.push(eq);
      } else if (child.classList.contains('key')) {
        const txt = cleanText(child.textContent || '');
        if (txt) callouts.push({ text: txt, isWarn: child.classList.contains('warn') });
      } else {
        const txt = cleanText(child.textContent || '');
        if (txt) paragraphs.push(txt);
      }
    } else if (tag === 'ul' || tag === 'ol') {
      if (tag === 'ol' && bullets.length === 0) {
        isOrderedList = true;
      }
      for (const li of Array.from(child.querySelectorAll('li'))) {
        const txt = cleanText(li.textContent || '');
        if (txt) bullets.push(txt);
      }
    } else if (tag === 'div') {
      if (child.classList.contains('eq')) {
        const eq = cleanText(child.textContent || '');
        if (eq) equations.push(eq);
      } else if (child.classList.contains('key')) {
        const txt = cleanText(child.textContent || '');
        if (txt) callouts.push({ text: txt, isWarn: child.classList.contains('warn') });
      } else {
        const innerTable = child.querySelector('table');
        if (innerTable) {
          const parsed = parseTableElement(innerTable);
          if (parsed.rows.length > 0) tables.push(parsed);
        }
      }
    } else if (tag === 'table') {
      const parsed = parseTableElement(child);
      if (parsed.rows.length > 0) tables.push(parsed);
    }
  }

  const rawText = cleanText(root.textContent || '');
  return { paragraphs, bullets, isOrderedList, equations, callouts, tables, rawText };
}

function parseTableElement(table: Element): ParsedTable {
  const headers: string[] = [];
  const rows: string[][] = [];
  const trs = Array.from(table.querySelectorAll('tr'));
  trs.forEach((tr, rowIdx) => {
    const ths = Array.from(tr.querySelectorAll('th'));
    const tds = Array.from(tr.querySelectorAll('td'));
    if (rowIdx === 0 && ths.length > 0 && tds.length === 0) {
      ths.forEach((th) => headers.push(cleanText(th.textContent || '')));
    } else {
      const cells = [...ths, ...tds].map((c) => cleanText(c.textContent || ''));
      if (cells.some(Boolean)) rows.push(cells);
    }
  });
  return { headers, rows };
}

function buildModuleSummaryScenes(topic: CourseTopic): LessonScene[] {
  const summaryPoints = topic.summaryPoints || [];
  const rawExercises = topic.solvedExercises || [];
  const cleanExercises: SolvedExercise[] = rawExercises.map((ex) => ({
    question: stripHtmlToText(ex.question),
    solution: stripHtmlToText(ex.solution),
  }));

  const introContent = extractTopicContent(topic.html);
  const introPara =
    introContent.paragraphs[0] ||
    `Revisão estruturada do Módulo ${topic.moduleId}: ${topic.moduleTitle}.`;

  const openingNarration = normalizeForSpeech(
    `Resumo e exercícios resolvidos do Módulo ${topic.moduleId}: ${topic.moduleTitle}. ${introPara}`,
  );

  const scenes: LessonScene[] = [
    {
      id: `${topic.key}-s1`,
      kind: 'abertura',
      label: '01 · Visão Geral',
      title: `Módulo ${topic.moduleId} · ${topic.moduleShortTitle}`,
      paragraphs: [introPara],
      bullets: [],
      equations: [],
      caption: topic.caption,
      narration: openingNarration,
      subtitle: introPara,
      durationSec: estimateSpeechDuration(openingNarration),
    },
  ];

  // Scene 2: Summary Points + ModMap
  const summaryBullets = summaryPoints.slice(0, 6);
  const summaryNarration = normalizeForSpeech(
    summaryBullets.length > 0
      ? `Principais pontos para memorizar neste módulo: ${summaryBullets.join('. ')}`
      : `Acompanhe no mapa de tópicos a sequência completa do Módulo ${topic.moduleId}.`,
  );
  scenes.push({
    id: `${topic.key}-s2`,
    kind: 'conceito',
    label: '02 · Pontos-Chave',
    title: 'Mapa e resumo do módulo',
    paragraphs: [],
    bullets: summaryBullets,
    isOrderedSteps: true,
    stepOffset: 0,
    equations: [],
    caption: topic.caption,
    narration: summaryNarration,
    subtitle: summaryBullets[0] || topic.moduleTitle,
    durationSec: estimateSpeechDuration(summaryNarration),
  });

  // Scene 3: Solved Exercises (if present)
  if (cleanExercises.length > 0) {
    const shownExercises = cleanExercises.slice(0, 4);
    const exSpeech = shownExercises
      .map(
        (ex, idx) =>
          `Exercício ${idx + 1}: ${ex.question} Solução: ${ex.solution}`,
      )
      .join(' ');
    const exNarration = normalizeForSpeech(exSpeech);
    scenes.push({
      id: `${topic.key}-s3`,
      kind: 'exercicios',
      label: '03 · Exercícios',
      title: 'Exercícios resolvidos passo a passo',
      paragraphs: [],
      bullets: [],
      equations: [],
      exercises: shownExercises,
      narration: exNarration,
      subtitle: shownExercises[0]?.question || 'Exercícios resolvidos do módulo.',
      durationSec: estimateSpeechDuration(exNarration),
    });
  }

  // Scene 4: Closing & Quiz prep
  const quizTotal = topic.quizCount || 0;
  const closingText = quizTotal
    ? `Você concluiu a revisão do Módulo ${topic.moduleId}. Aproveite o banco de ${quizTotal} questões na prova do módulo para consolidar os cálculos e procedimentos.`
    : `Com isso concluímos a revisão completa do Módulo ${topic.moduleId}.`;
  const closingNarration = normalizeForSpeech(closingText);

  scenes.push({
    id: `${topic.key}-s4`,
    kind: 'sintese',
    label: `${String(scenes.length + 1).padStart(2, '0')} · Encerramento`,
    title: 'Fluxo completo do módulo',
    paragraphs: [],
    bullets: [],
    equations: [],
    caption: topic.caption,
    narration: closingNarration,
    subtitle: closingText,
    durationSec: estimateSpeechDuration(closingNarration),
  });

  return scenes;
}

export function buildLessonScenes(topic: CourseTopic): LessonScene[] {
  if (topic.isModuleSummary) {
    return buildModuleSummaryScenes(topic);
  }

  const content = extractTopicContent(topic.html);
  const primaryTable = content.tables[0];

  const firstPara =
    content.paragraphs[0] ||
    (primaryTable
      ? `Neste tópico exploramos a estrutura completa de ${topic.title.toLowerCase()} e suas aplicações práticas.`
      : `Neste tópico estudamos ${topic.title.toLowerCase()}.`);
  const restParas = content.paragraphs.slice(1);

  const openingNarration = normalizeForSpeech(
    `Módulo ${topic.moduleId}, aula ${topic.moduleId} ponto ${topic.index + 1}: ${topic.title}. ${firstPara}`,
  );
  const openingScene: LessonScene = {
    id: `${topic.key}-s1`,
    kind: 'abertura',
    label: '01 · Abertura',
    title: topic.title,
    paragraphs: [firstPara],
    bullets: [],
    equations: [],
    caption: topic.caption,
    narration: openingNarration,
    subtitle: firstPara,
    durationSec: estimateSpeechDuration(openingNarration),
  };

  // Handle concept scene cleanly: if a topic is table-only (like Civil 3D Interface), summarize top rows
  let conceptBullets = content.bullets.slice(0, 5);
  let conceptOrdered = content.isOrderedList;
  let conceptParas = restParas.slice(0, 2);

  if (conceptBullets.length === 0 && conceptParas.length === 0 && primaryTable && primaryTable.rows.length > 0) {
    conceptBullets = primaryTable.rows
      .slice(0, 4)
      .map((row) => (row.length >= 2 ? `${row[0]}: ${row[1]}` : row.join(' · ')));
    conceptOrdered = false;
  }

  // If ordered procedure has 6..8 items (e.g. 8-step flight plan), split 4 + 4 evenly
  let splitIndex = 5;
  if (content.isOrderedList && content.bullets.length > 5) {
    splitIndex = Math.ceil(content.bullets.length / 2);
    conceptBullets = content.bullets.slice(0, splitIndex);
  }

  const conceptSpokenParts = [
    ...conceptParas,
    ...(conceptOrdered
      ? conceptBullets.map((b, i) => `Passo ${i + 1}: ${b}`)
      : conceptBullets.slice(0, 4)),
  ];
  const conceptNarration = normalizeForSpeech(
    conceptSpokenParts.length > 0
      ? conceptSpokenParts.join('. ')
      : `Observe no esquema técnico os elementos principais de ${topic.title}. ${topic.caption}`,
  );

  const conceptScene: LessonScene = {
    id: `${topic.key}-s2`,
    kind: 'conceito',
    label: conceptOrdered ? '02 · Procedimento' : '02 · Conceitos',
    title: conceptOrdered ? 'Sequência técnica passo a passo' : 'Fundamentos e esquema técnico',
    paragraphs: conceptParas,
    bullets: conceptBullets,
    isOrderedSteps: conceptOrdered,
    stepOffset: 0,
    equations: [],
    caption: topic.caption,
    narration: conceptNarration,
    subtitle: conceptBullets[0] || conceptParas[0] || topic.caption || topic.title,
    durationSec: estimateSpeechDuration(conceptNarration),
  };

  const scenes: LessonScene[] = [openingScene, conceptScene];

  const remainingBullets = content.bullets.slice(splitIndex);
  const hasFormulasData =
    content.equations.length > 0 ||
    content.callouts.length > 0 ||
    content.tables.length > 0 ||
    remainingBullets.length > 0;

  if (hasFormulasData) {
    const eqList = content.equations.slice(0, 4);
    const primaryCallout = content.callouts[0];
    const extraBullets = remainingBullets.slice(0, 5);

    const formulaSpeechParts: string[] = [];
    if (eqList.length > 0) {
      formulaSpeechParts.push(`Principais relações e equações: ${eqList.join('. ')}`);
    }
    if (primaryTable && primaryTable.rows.length > 0) {
      const sampleRows = primaryTable.rows
        .slice(0, 4)
        .map((r) => r.join(': '))
        .join('. ');
      formulaSpeechParts.push(`Referência técnica: ${sampleRows}`);
    }
    if (extraBullets.length > 0) {
      formulaSpeechParts.push(
        content.isOrderedList
          ? extraBullets.map((b, i) => `Passo ${splitIndex + i + 1}: ${b}`).join('. ')
          : extraBullets.join('. '),
      );
    }
    if (primaryCallout) {
      formulaSpeechParts.push(
        `${primaryCallout.isWarn ? 'Atenção em campo: ' : 'Ponto-chave: '}${primaryCallout.text}`,
      );
    }

    const formulaNarration = normalizeForSpeech(formulaSpeechParts.join('. '));
    scenes.push({
      id: `${topic.key}-s3`,
      kind: 'formulas',
      label: content.isOrderedList && extraBullets.length > 0
        ? '03 · Etapas e Regras'
        : '03 · Fórmulas e Regras',
      title:
        eqList.length > 0
          ? 'Equações e parâmetros técnicos'
          : primaryTable
            ? 'Tabela de referência e critérios'
            : content.isOrderedList && extraBullets.length > 0
              ? 'Continuação do procedimento e critérios'
              : 'Critérios e ponto-chave',
      paragraphs: [],
      bullets: extraBullets,
      isOrderedSteps: content.isOrderedList && extraBullets.length > 0,
      stepOffset: splitIndex,
      equations: eqList,
      callout: primaryCallout,
      table: primaryTable,
      narration: formulaNarration,
      subtitle:
        primaryCallout?.text ||
        eqList[0] ||
        extraBullets[0] ||
        (primaryTable?.rows[0]?.join(' — ') ?? 'Aplicação prática em topografia.'),
      durationSec: estimateSpeechDuration(formulaNarration),
    });
  }

  const closingCallout = content.callouts[hasFormulasData ? 1 : 0] || content.callouts[0];
  const closingText = topic.caption
    ? `Na figura técnica desta aula: ${topic.caption}. ${
        closingCallout ? closingCallout.text : 'Revise estes parâmetros antes de ir a campo.'
      }`
    : closingCallout
      ? closingCallout.text
      : `Com isso concluímos ${topic.title} no Módulo ${topic.moduleId}.`;

  const closingNarration = normalizeForSpeech(closingText);
  scenes.push({
    id: `${topic.key}-s4`,
    kind: 'sintese',
    label: `${String(scenes.length + 1).padStart(2, '0')} · Síntese Visual`,
    title: 'Síntese da figura técnica',
    paragraphs: [],
    bullets: [],
    equations: [],
    callout: closingCallout,
    caption: topic.caption,
    narration: closingNarration,
    subtitle: topic.caption || closingCallout?.text || topic.title,
    durationSec: estimateSpeechDuration(closingNarration),
  });

  return scenes;
}
