import { useState, type ChangeEvent } from 'react';
import { Loader2, Plus, Sparkles, Upload, X } from 'lucide-react';
import type { CourseModule, CourseTopic, LessonScene } from '../types';
import { requestAiLessonDraft } from '../utils/audioUtils';
import { buildStandaloneSvg } from '../utils/courseParser';
import { estimateSpeechDuration, normalizeForSpeech } from '../utils/lessonBuilder';

interface NewLessonModalProps {
  modules: CourseModule[];
  onClose: () => void;
  onCreateLesson: (topic: CourseTopic, scenes: LessonScene[]) => void;
}

const DEFAULT_CUSTOM_SVG = `<svg viewBox="0 0 480 260"><rect x="40" y="34" width="400" height="192" rx="10" class="fw"/><line x1="64" y1="186" x2="416" y2="186" class="ln"/><path d="M84 186 L190 96 L310 132 L396 76" class="ac"/><circle cx="190" cy="96" r="5" class="fa"/><circle cx="310" cy="132" r="5" class="fb"/><circle cx="396" cy="76" r="5" class="fa"/><text x="64" y="64" class="tb">Esquema Técnico Complementar</text><text x="64" y="210" class="tm">Diagrama vetorial editável no Estúdio VTN</text></svg>`;

export function NewLessonModal({
  modules,
  onClose,
  onCreateLesson,
}: NewLessonModalProps) {
  const [title, setTitle] = useState('');
  const [moduleId, setModuleId] = useState<number>(modules[0]?.id || 1);
  const [notes, setNotes] = useState('');
  const [bulletsText, setBulletsText] = useState('');
  const [equationsText, setEquationsText] = useState('');
  const [calloutText, setCalloutText] = useState('');
  const [isOrdered, setIsOrdered] = useState(true);
  const [customImageUrl, setCustomImageUrl] = useState<string>('');
  const [customSvgRaw, setCustomSvgRaw] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedMod = modules.find((m) => m.id === moduleId) || modules[0];

  async function handleVisualUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml') {
      const svgContent = await file.text();
      setCustomSvgRaw(svgContent);
      setCustomImageUrl('');
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setCustomImageUrl(reader.result);
          setCustomSvgRaw('');
        }
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  }

  function buildTopicBase(
    key: string,
    svgHtml: string,
    caption: string,
    htmlBody: string,
  ): CourseTopic {
    const mod = selectedMod;
    return {
      key,
      moduleId: mod.id,
      moduleTitle: mod.title,
      moduleShortTitle: mod.shortTitle,
      index: mod.topics.length,
      title: title.trim(),
      html: htmlBody,
      figureHtml: '',
      svgHtml,
      standaloneSvg: buildStandaloneSvg(svgHtml || DEFAULT_CUSTOM_SVG),
      viewBox: '0 0 480 260',
      caption,
      isCustom: true,
      customImageDataUrl: customImageUrl || undefined,
    };
  }

  async function handleCreateWithAi() {
    if (!title.trim()) {
      setError('Digite o título da nova aula.');
      return;
    }
    setIsGenerating(true);
    setError(null);
    try {
      const draft = await requestAiLessonDraft({
        title: title.trim(),
        moduleId: selectedMod.id,
        moduleTitle: selectedMod.title,
        notes: [notes.trim(), bulletsText.trim(), equationsText.trim()]
          .filter(Boolean)
          .join('\n'),
      });

      const key = `custom-${Date.now()}`;
      const generatedSvg = customSvgRaw
        ? customSvgRaw
        : `<svg viewBox="0 0 480 260">${draft.svgInner}</svg>`;

      const bulletsHtml = draft.bullets?.length
        ? `<${draft.isOrderedSteps ? 'ol' : 'ul'}>${draft.bullets
            .map((b) => `<li>${b}</li>`)
            .join('')}</${draft.isOrderedSteps ? 'ol' : 'ul'}>`
        : '';
      const eqHtml = (draft.equations || []).map((eq) => `<p class="eq">${eq}</p>`).join('');
      const htmlBody = `<p>${draft.openingParagraph}</p>${bulletsHtml}${eqHtml}`;

      const topic = buildTopicBase(key, generatedSvg, draft.caption, htmlBody);

      const scenes: LessonScene[] = [
        {
          id: `${key}-s1`,
          kind: 'abertura',
          label: '01 · Abertura',
          title: title.trim(),
          paragraphs: [draft.openingParagraph],
          bullets: [],
          equations: [],
          caption: draft.caption,
          narration: normalizeForSpeech(draft.openingNarration),
          subtitle: draft.openingParagraph,
          durationSec: estimateSpeechDuration(draft.openingNarration),
        },
        {
          id: `${key}-s2`,
          kind: 'conceito',
          label: draft.isOrderedSteps ? '02 · Procedimento' : '02 · Conceitos',
          title: draft.conceptTitle || 'Fundamentos da aula',
          paragraphs: [],
          bullets: draft.bullets || [],
          isOrderedSteps: Boolean(draft.isOrderedSteps),
          stepOffset: 0,
          equations: [],
          caption: draft.caption,
          narration: normalizeForSpeech(draft.conceptNarration),
          subtitle: draft.bullets?.[0] || draft.conceptTitle,
          durationSec: estimateSpeechDuration(draft.conceptNarration),
        },
      ];

      if ((draft.equations && draft.equations.length > 0) || draft.calloutText) {
        scenes.push({
          id: `${key}-s3`,
          kind: 'formulas',
          label: '03 · Fórmulas e Regras',
          title: 'Parâmetros e recomendações',
          paragraphs: [],
          bullets: [],
          equations: draft.equations || [],
          callout: draft.calloutText
            ? { text: draft.calloutText, isWarn: Boolean(draft.calloutWarn) }
            : undefined,
          narration: normalizeForSpeech(draft.formulasNarration),
          subtitle: draft.calloutText || draft.equations?.[0] || title.trim(),
          durationSec: estimateSpeechDuration(draft.formulasNarration),
        });
      }

      scenes.push({
        id: `${key}-s4`,
        kind: 'sintese',
        label: `${String(scenes.length + 1).padStart(2, '0')} · Síntese Visual`,
        title: 'Síntese da aula',
        paragraphs: [],
        bullets: [],
        equations: [],
        caption: draft.caption,
        narration: normalizeForSpeech(draft.closingNarration),
        subtitle: draft.caption || title.trim(),
        durationSec: estimateSpeechDuration(draft.closingNarration),
      });

      onCreateLesson(topic, scenes);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível gerar a aula com IA.');
    } finally {
      setIsGenerating(false);
    }
  }

  function handleCreateManual() {
    if (!title.trim()) {
      setError('Digite o título da nova aula.');
      return;
    }
    setError(null);
    const key = `custom-${Date.now()}`;
    const intro =
      notes.trim() ||
      `Nesta aula complementar do Módulo ${selectedMod.id}, estudamos ${title.trim().toLowerCase()}.`;
    const bullets = bulletsText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const equations = equationsText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const svgToUse = customSvgRaw || DEFAULT_CUSTOM_SVG;

    const topic = buildTopicBase(key, svgToUse, title.trim(), `<p>${intro}</p>`);

    const openNarr = normalizeForSpeech(`Módulo ${selectedMod.id}: ${title.trim()}. ${intro}`);
    const conceptNarr = normalizeForSpeech(
      bullets.length > 0
        ? bullets.map((b, i) => (isOrdered ? `Passo ${i + 1}: ${b}` : b)).join('. ')
        : `Acompanhe os pontos principais e o esquema visual de ${title.trim()}.`,
    );

    const scenes: LessonScene[] = [
      {
        id: `${key}-s1`,
        kind: 'abertura',
        label: '01 · Abertura',
        title: title.trim(),
        paragraphs: [intro],
        bullets: [],
        equations: [],
        caption: title.trim(),
        narration: openNarr,
        subtitle: intro,
        durationSec: estimateSpeechDuration(openNarr),
      },
      {
        id: `${key}-s2`,
        kind: 'conceito',
        label: isOrdered ? '02 · Procedimento' : '02 · Conceitos',
        title: 'Fundamentos e etapas',
        paragraphs: [],
        bullets: bullets.length > 0 ? bullets : [intro],
        isOrderedSteps: isOrdered,
        stepOffset: 0,
        equations: [],
        caption: title.trim(),
        narration: conceptNarr,
        subtitle: bullets[0] || intro,
        durationSec: estimateSpeechDuration(conceptNarr),
      },
    ];

    if (equations.length > 0 || calloutText.trim()) {
      const fNarr = normalizeForSpeech(
        [
          equations.length > 0 ? `Equações e critérios: ${equations.join('. ')}` : '',
          calloutText.trim() ? `Ponto-chave: ${calloutText.trim()}` : '',
        ]
          .filter(Boolean)
          .join('. '),
      );
      scenes.push({
        id: `${key}-s3`,
        kind: 'formulas',
        label: '03 · Fórmulas e Regras',
        title: 'Critérios técnicos',
        paragraphs: [],
        bullets: [],
        equations,
        callout: calloutText.trim() ? { text: calloutText.trim(), isWarn: false } : undefined,
        narration: fNarr,
        subtitle: calloutText.trim() || equations[0] || title.trim(),
        durationSec: estimateSpeechDuration(fNarr),
      });
    }

    const closeNarr = normalizeForSpeech(
      `Com isso concluímos a aula complementar ${title.trim()} no Módulo ${selectedMod.id}.`,
    );
    scenes.push({
      id: `${key}-s4`,
      kind: 'sintese',
      label: `${String(scenes.length + 1).padStart(2, '0')} · Síntese Visual`,
      title: 'Síntese da aula',
      paragraphs: [],
      bullets: [],
      equations: [],
      caption: title.trim(),
      narration: closeNarr,
      subtitle: title.trim(),
      durationSec: estimateSpeechDuration(closeNarr),
    });

    onCreateLesson(topic, scenes);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#26332D] bg-[#101613] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#1E2924] pb-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-white">
              Adicionar Nova Videoaula
            </h2>
            <p className="mt-1 text-xs text-[#9AA69F]">
              Crie aulas extras com roteiro completo, diagrama técnico, locução e avatar falante.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded-lg border border-[#26332D] bg-[#0B0F0D] p-2 text-[#9AA69F] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs text-[#C7D3CC]">
              Título da Aula *
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Locação de obra com estação total"
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2 text-sm text-white placeholder-[#6D7B73] focus:border-[#18D20E] focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs text-[#C7D3CC]">
              Módulo de Destino
              <select
                value={moduleId}
                onChange={(e) => setModuleId(Number(e.target.value))}
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2 text-sm text-white focus:border-[#18D20E] focus:outline-none"
              >
                {modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    Módulo {m.id}: {m.shortTitle}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1.5 text-xs text-[#C7D3CC]">
            Resumo / Roteiro base ou instrução para IA
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Descreva os conceitos, cálculos ou contexto de campo que você quer ensinar nesta aula..."
              className="rounded-lg border border-[#26332D] bg-[#0B0F0D] p-3 text-sm text-white placeholder-[#6D7B73] focus:border-[#18D20E] focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs text-[#C7D3CC]">
              Tópicos ou Passos (1 por linha)
              <textarea
                rows={4}
                value={bulletsText}
                onChange={(e) => setBulletsText(e.target.value)}
                placeholder={'Estacionar na estação conhecida\nVisar a ré para orientação\nCalcular azimute e distância'}
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] p-3 text-xs text-white placeholder-[#6D7B73] focus:border-[#18D20E] focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs text-[#C7D3CC]">
              Equações / Fórmulas (opcional, 1 por linha)
              <textarea
                rows={4}
                value={equationsText}
                onChange={(e) => setEquationsText(e.target.value)}
                placeholder={'ΔE = D × sen(Az)\nΔN = D × cos(Az)'}
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] p-3 font-mono text-xs text-white placeholder-[#6D7B73] focus:border-[#18D20E] focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs text-[#C7D3CC]">
              Ponto-Chave em destaque (opcional)
              <input
                type="text"
                value={calloutText}
                onChange={(e) => setCalloutText(e.target.value)}
                placeholder="Ex: Confira o ponto de ré antes de iniciar a locação."
                className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2 text-xs text-white placeholder-[#6D7B73] focus:border-[#18D20E] focus:outline-none"
              />
            </label>

            <div className="flex flex-col justify-end gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#C7D3CC]">
                <input
                  type="checkbox"
                  checked={isOrdered}
                  onChange={(e) => setIsOrdered(e.target.checked)}
                  className="h-4 w-4 accent-[#18D20E]"
                />
                Exibir lista como passos numerados (01, 02…)
              </label>

              <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-[#26332D] bg-[#0B0F0D] px-3 py-2 text-xs font-medium text-[#E9EFEB] hover:border-[#18D20E]">
                <Upload className="h-3.5 w-3.5 text-[#18D20E]" />
                {customImageUrl || customSvgRaw
                  ? 'Imagem/SVG carregada (trocar)'
                  : 'Anexar Imagem ou SVG (opcional)'}
                <input
                  type="file"
                  accept=".svg,.png,.jpg,.jpeg,.webp"
                  onChange={handleVisualUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-[#5E2623] bg-[#221212] px-3 py-2 text-xs text-[#FFB4AF]">
              {error}
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-[#1E2924] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isGenerating}
            className="rounded-lg border border-[#26332D] bg-[#0B0F0D] px-4 py-2 text-xs font-medium text-[#C7D3CC] hover:text-white"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleCreateManual}
            disabled={isGenerating}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3D34] bg-[#151F1A] px-4 py-2 text-xs font-semibold text-white hover:border-[#18D20E]"
          >
            <Plus className="h-3.5 w-3.5 text-[#18D20E]" />
            Criar Manualmente
          </button>

          <button
            type="button"
            onClick={handleCreateWithAi}
            disabled={isGenerating}
            className="inline-flex items-center gap-2 rounded-lg bg-[#18D20E] px-4 py-2 text-xs font-bold text-[#081008] hover:bg-[#24E619] disabled:opacity-50"
          >
            {isGenerating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {isGenerating ? 'Gerando roteiro e diagrama…' : 'Gerar Roteiro e Diagrama com IA'}
          </button>
        </div>
      </div>
    </div>
  );
}
