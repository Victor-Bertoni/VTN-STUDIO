import type {
  AvatarStyle,
  CourseTopic,
  LessonScene,
  SceneKind,
  VideoResolution,
} from '../types';
import { decodeWavBase64 } from './audioUtils';
import {
  computeSyntheticSpeechLevel,
  drawTalkingAvatar,
  ensureAvatarAssetsLoaded,
  extractAudioEnvelope,
} from './avatarRenderer';

const RESOLUTION_MAP: Record<VideoResolution, { width: number; height: number; bitrate: number }> = {
  '720p': { width: 1280, height: 720, bitrate: 3_500_000 },
  '1080p': { width: 1920, height: 1080, bitrate: 6_500_000 },
};

export function loadSvgImage(standaloneSvg: string): Promise<HTMLImageElement | null> {
  if (!standaloneSvg) return Promise.resolve(null);
  return new Promise((resolve) => {
    const blob = new Blob([standaloneSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export function loadTopicVisual(topic: CourseTopic): Promise<HTMLImageElement | null> {
  if (topic.customImageDataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => loadSvgImage(topic.standaloneSvg).then(resolve);
      img.src = topic.customImageDataUrl!;
    });
  }
  return loadSvgImage(topic.standaloneSvg);
}

function easeOutCubic(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return 1 - Math.pow(1 - c, 3);
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 6,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const next = `${current} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines - 1) {
        const remaining = [current, ...words.slice(i + 1)].join(' ');
        let clipped = remaining;
        while (clipped.length > 4 && ctx.measureText(`${clipped}…`).width > maxWidth) {
          clipped = clipped.slice(0, -1);
        }
        lines.push(clipped === remaining ? clipped : `${clipped.trim()}…`);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export interface ViewportRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function getDiagramViewportRect(
  width: number,
  height: number,
  kind: SceneKind,
  showSubtitles: boolean,
  hasVisual: boolean,
): ViewportRect | null {
  if (!hasVisual || kind === 'exercicios') return null;
  const s = width / 1280;
  const headerH = 62 * s;
  const padX = 48 * s;
  const topY = headerH + 34 * s;
  const bottomReserve = showSubtitles ? 104 * s : 38 * s;
  const contentH = height - topY - bottomReserve;

  if (kind === 'abertura') {
    const leftW = 600 * s;
    const rightX = padX + leftW + 34 * s;
    const rightW = width - rightX - padX;
    const figH = Math.min(contentH - 12 * s, 470 * s);
    return { x: rightX, y: topY + 6 * s, w: rightW, h: figH };
  }
  if (kind === 'conceito') {
    const leftW = 560 * s;
    const rightX = padX + leftW + 30 * s;
    const rightW = width - rightX - padX;
    const figH = Math.min(contentH, 490 * s);
    return { x: rightX, y: topY, w: rightW, h: figH };
  }
  if (kind === 'formulas') {
    const mainW = 760 * s;
    const rightX = padX + mainW + 28 * s;
    const rightW = width - rightX - padX;
    const figH = Math.min(contentH - 20 * s, 360 * s);
    return { x: rightX, y: topY + 74 * s, w: rightW, h: figH };
  }
  // sintese
  const figW = width - padX * 2;
  const captionH = 92 * s;
  const figH = contentH - captionH - 18 * s;
  return { x: padX, y: topY, w: figW, h: figH };
}

function drawSvgContained(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  pad: number,
  zoomFactor = 1,
  focusPoint?: { x: number; y: number },
  timeSec = 0,
  scale = 1,
) {
  if (!img || !img.naturalWidth || !img.naturalHeight) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(boxX, boxY, boxW, boxH);
  ctx.clip();

  const availW = boxW - pad * 2;
  const availH = boxH - pad * 2;
  const effectiveZoom = focusPoint ? Math.max(zoomFactor, 1.09) : zoomFactor;
  const ratio = Math.min(availW / img.naturalWidth, availH / img.naturalHeight) * effectiveZoom;
  const drawW = img.naturalWidth * ratio;
  const drawH = img.naturalHeight * ratio;

  let dx = boxX + (boxW - drawW) / 2;
  let dy = boxY + (boxH - drawH) / 2;
  if (focusPoint) {
    dx += (0.5 - focusPoint.x) * (drawW * 0.22);
    dy += (0.5 - focusPoint.y) * (drawH * 0.22);
  }
  ctx.drawImage(img, dx, dy, drawW, drawH);

  // Animated surveying crosshair/pulse on interactive focus point
  if (focusPoint) {
    const fx = boxX + focusPoint.x * boxW;
    const fy = boxY + focusPoint.y * boxH;
    const pulse = (timeSec * 1.4) % 1;

    ctx.beginPath();
    ctx.arc(fx, fy, (10 + pulse * 26) * scale, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(24, 210, 14, ${(1 - pulse) * 0.85})`;
    ctx.lineWidth = 2 * scale;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(fx, fy, 11 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = '#18D20E';
    ctx.lineWidth = 2 * scale;
    ctx.stroke();

    // Crosshair ticks
    ctx.beginPath();
    ctx.moveTo(fx - 18 * scale, fy);
    ctx.lineTo(fx - 6 * scale, fy);
    ctx.moveTo(fx + 6 * scale, fy);
    ctx.lineTo(fx + 18 * scale, fy);
    ctx.moveTo(fx, fy - 18 * scale);
    ctx.lineTo(fx, fy - 6 * scale);
    ctx.moveTo(fx, fy + 6 * scale);
    ctx.lineTo(fx, fy + 18 * scale);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(fx, fy, 3 * scale, 0, Math.PI * 2);
    ctx.fillStyle = '#18D20E';
    ctx.fill();
  }

  ctx.restore();
}

function drawViewportFrame(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  scale: number,
  label: string,
  timeSec: number,
) {
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, 14 * scale);
  ctx.fillStyle = '#111714';
  ctx.fill();
  ctx.lineWidth = 1.5 * scale;
  ctx.strokeStyle = '#26332D';
  ctx.stroke();

  // Subtle top CAD bar inside figure viewport
  ctx.fillStyle = '#161F1B';
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, w - 2, 34 * scale, [13 * scale, 13 * scale, 0, 0]);
  ctx.fill();

  // Animated progress pulse dot along CAD bar
  const scanX = x + 16 * scale + ((timeSec * 36) % Math.max(40, w - 60 * scale));
  ctx.fillStyle = 'rgba(24, 210, 14, 0.22)';
  ctx.fillRect(scanX, y + 32 * scale, 26 * scale, 2 * scale);

  ctx.fillStyle = '#18D20E';
  ctx.fillRect(x + 16 * scale, y + 15 * scale, 10 * scale, 3 * scale);

  ctx.font = `600 ${12 * scale}px "IBM Plex Mono", monospace`;
  ctx.fillStyle = '#9AA69F';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.toUpperCase(), x + 34 * scale, y + 18 * scale);

  // Subtle survey corner reticles at bottom corners
  const tick = 10 * scale;
  ctx.strokeStyle = 'rgba(24, 210, 14, 0.40)';
  ctx.lineWidth = 1.5 * scale;
  ctx.beginPath();
  ctx.moveTo(x + 10 * scale, y + h - 10 * scale - tick);
  ctx.lineTo(x + 10 * scale, y + h - 10 * scale);
  ctx.lineTo(x + 10 * scale + tick, y + h - 10 * scale);
  ctx.moveTo(x + w - 10 * scale - tick, y + h - 10 * scale);
  ctx.lineTo(x + w - 10 * scale, y + h - 10 * scale);
  ctx.lineTo(x + w - 10 * scale, y + h - 10 * scale - tick);
  ctx.stroke();

  ctx.restore();
}

function drawBulletOrStepItem(
  ctx: CanvasRenderingContext2D,
  text: string,
  idx: number,
  x: number,
  y: number,
  width: number,
  s: number,
  isOrdered: boolean,
  stepOffset: number,
  fontSizePx: number,
  isHighlighted: boolean,
  maxLines = 3,
): number {
  const lineH = (fontSizePx + 7) * s;
  ctx.font = `500 ${fontSizePx * s}px "Archivo", sans-serif`;

  if (isOrdered) {
    const numStr = String(stepOffset + idx + 1).padStart(2, '0');
    const badgeW = 28 * s;
    const badgeH = 22 * s;
    drawRoundedRect(ctx, x, y + 2 * s, badgeW, badgeH, 5 * s);
    ctx.fillStyle = isHighlighted ? '#18D20E' : '#182920';
    ctx.fill();
    ctx.strokeStyle = '#18D20E';
    ctx.lineWidth = 1 * s;
    ctx.stroke();

    ctx.font = `700 ${12 * s}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = isHighlighted ? '#081008' : '#18D20E';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(numStr, x + badgeW / 2, y + 2 * s + badgeH / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    ctx.font = `${isHighlighted ? '600' : '500'} ${fontSizePx * s}px "Archivo", sans-serif`;
    ctx.fillStyle = isHighlighted ? '#FFFFFF' : '#E9EFEB';
    const bLines = wrapLines(ctx, text, width - 38 * s, maxLines);
    let cy = y;
    bLines.forEach((ln) => {
      ctx.fillText(ln, x + 38 * s, cy);
      cy += lineH;
    });
    return cy + 8 * s;
  }

  ctx.fillStyle = isHighlighted ? '#24E619' : '#18D20E';
  ctx.fillRect(x, y + 7 * s, 9 * s, 9 * s);

  ctx.fillStyle = isHighlighted ? '#FFFFFF' : '#E9EFEB';
  const bLines = wrapLines(ctx, text, width - 22 * s, maxLines);
  let cy = y;
  bLines.forEach((ln) => {
    ctx.fillText(ln, x + 22 * s, cy);
    cy += lineH;
  });
  return cy + 8 * s;
}

export function getSceneAtTime(
  scenes: LessonScene[],
  timeSec: number,
): { sceneIndex: number; scene: LessonScene; localTimeSec: number; sceneProgress: number; totalDurationSec: number } {
  const totalDurationSec = Math.max(
    1,
    scenes.reduce((acc, s) => acc + s.durationSec, 0),
  );
  const clamped = Math.max(0, Math.min(timeSec, totalDurationSec));
  let acc = 0;
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const end = acc + s.durationSec;
    if (clamped <= end || i === scenes.length - 1) {
      const localTimeSec = Math.max(0, clamped - acc);
      const sceneProgress = Math.max(0, Math.min(1, localTimeSec / Math.max(0.1, s.durationSec)));
      return { sceneIndex: i, scene: s, localTimeSec, sceneProgress, totalDurationSec };
    }
    acc = end;
  }
  return {
    sceneIndex: 0,
    scene: scenes[0],
    localTimeSec: 0,
    sceneProgress: 0,
    totalDurationSec,
  };
}

export interface DrawFrameOptions {
  avatarStyle?: AvatarStyle;
  speechLevel?: number;
  isPlaying?: boolean;
  hoverCanvasPoint?: { x: number; y: number } | null;
}

export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  topic: CourseTopic,
  scenes: LessonScene[],
  currentTimeSec: number,
  svgImg: HTMLImageElement | null,
  showSubtitles: boolean,
  options: DrawFrameOptions = {},
) {
  const s = width / 1280;
  const { sceneIndex, scene, sceneProgress, totalDurationSec } = getSceneAtTime(scenes, currentTimeSec);
  const enter = easeOutCubic(Math.min(1, sceneProgress * 4));
  const avatarStyle: AvatarStyle = options.avatarStyle || 'engenheiro';
  const showAvatar = avatarStyle !== 'oculto';

  // Background
  ctx.fillStyle = '#0B0F0D';
  ctx.fillRect(0, 0, width, height);

  // Dynamic drifting topographic grid + subtle contour rings
  ctx.save();
  const driftX = (currentTimeSec * 8) % 48;
  const driftY = (currentTimeSec * 5) % 48;
  ctx.strokeStyle = 'rgba(42, 53, 48, 0.34)';
  ctx.lineWidth = 1 * s;
  const step = 48 * s;
  for (let gx = -step + driftX * s; gx <= width + step; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = -step + driftY * s; gy <= height + step; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // Subtle radar/topographic sweep ring behind stage
  const sweepR = ((currentTimeSec * 46) % 420) * s;
  ctx.beginPath();
  ctx.arc(width * 0.72, height * 0.48, sweepR, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(24, 210, 14, ${Math.max(0, 0.08 * (1 - sweepR / (420 * s)))})`;
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();
  ctx.restore();

  // Top Header Strip
  const headerH = 62 * s;
  ctx.fillStyle = '#0F1512';
  ctx.fillRect(0, 0, width, headerH);
  ctx.fillStyle = '#18D20E';
  ctx.fillRect(0, headerH - 2 * s, width, 2 * s);

  // VTN Brand Block
  ctx.fillStyle = '#18D20E';
  ctx.fillRect(42 * s, 18 * s, 10 * s, 26 * s);
  ctx.fillRect(55 * s, 12 * s, 12 * s, 32 * s);

  ctx.font = `700 ${20 * s}px "Archivo Narrow", sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.fillText('VTN TOPOGRAFIA COMPLETA', 78 * s, 31 * s);

  ctx.font = `500 ${13 * s}px "IBM Plex Mono", monospace`;
  ctx.fillStyle = '#9AA69F';
  const topicRef = topic.isModuleSummary
    ? 'RESUMO & EXERCÍCIOS'
    : topic.isCustom
      ? 'AULA PERSONALIZADA'
      : `TÓPICO ${topic.moduleId}.${topic.index + 1}`;
  const modMeta = `MÓDULO ${String(topic.moduleId).padStart(2, '0')} · ${topicRef} · ${scene.label.toUpperCase()}`;
  const modMetaWidth = ctx.measureText(modMeta).width;
  ctx.fillText(modMeta, width - 42 * s - modMetaWidth, 31 * s);

  // Scene Content Area
  const padX = 48 * s;
  const topY = headerH + 34 * s;
  const bottomReserve = showSubtitles ? 104 * s : 38 * s;
  const contentH = height - topY - bottomReserve;

  ctx.save();
  ctx.globalAlpha = 0.25 + 0.75 * enter;

  if (scene.kind === 'abertura') {
    const leftW = 600 * s;
    const rightX = padX + leftW + 34 * s;
    const rightW = width - rightX - padX;
    const slideX = (1 - enter) * -22 * s;

    ctx.font = `600 ${15 * s}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = '#18D20E';
    ctx.textBaseline = 'top';
    ctx.fillText(`MÓDULO ${topic.moduleId} — ${topic.moduleShortTitle.toUpperCase()}`, padX + slideX, topY + 12 * s);

    ctx.font = `700 ${46 * s}px "Archivo Narrow", sans-serif`;
    ctx.fillStyle = '#F2F7F4';
    const titleLines = wrapLines(ctx, topic.title, leftW, 3);
    let cursorY = topY + 48 * s;
    titleLines.forEach((line) => {
      ctx.fillText(line, padX + slideX, cursorY);
      cursorY += 52 * s;
    });

    // Animated expanding divider line
    ctx.fillStyle = '#18D20E';
    ctx.fillRect(padX + slideX, cursorY + 10 * s, 96 * s * enter, 4 * s);
    cursorY += 34 * s;

    ctx.font = `400 ${21 * s}px "Archivo", sans-serif`;
    ctx.fillStyle = '#C7D3CC';
    const introLines = wrapLines(ctx, scene.paragraphs[0] || '', leftW, 6);
    introLines.forEach((line, idx) => {
      const lAlpha = Math.max(0.25, Math.min(1, (sceneProgress - idx * 0.06 + 0.35) * 3.5));
      ctx.save();
      ctx.globalAlpha *= lAlpha;
      ctx.fillText(line, padX + slideX, cursorY);
      ctx.restore();
      cursorY += 31 * s;
    });

    const figH = Math.min(contentH - 12 * s, 470 * s);
    drawViewportFrame(
      ctx,
      rightX,
      topY + 6 * s,
      rightW,
      figH,
      s,
      topic.isModuleSummary ? 'Mapa do Módulo' : 'Esquema Técnico',
      currentTimeSec,
    );
    const zoom = 0.96 + 0.05 * easeOutCubic(sceneProgress);
    drawSvgContained(
      ctx,
      svgImg,
      rightX,
      topY + 40 * s,
      rightW,
      figH - 36 * s,
      18 * s,
      zoom,
      scene.focusPoint,
      currentTimeSec,
      s,
    );
  } else if (scene.kind === 'conceito') {
    const leftW = 560 * s;
    const rightX = padX + leftW + 30 * s;
    const rightW = width - rightX - padX;

    ctx.font = `700 ${31 * s}px "Archivo Narrow", sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    const headLines = wrapLines(ctx, topic.title, leftW, 2);
    let cursorY = topY;
    headLines.forEach((ln) => {
      ctx.fillText(ln, padX, cursorY);
      cursorY += 35 * s;
    });

    ctx.font = `500 ${14 * s}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = '#18D20E';
    ctx.fillText(scene.title.toUpperCase(), padX, cursorY + 4 * s);
    cursorY += 34 * s;

    ctx.font = `400 ${18 * s}px "Archivo", sans-serif`;
    for (const para of scene.paragraphs.slice(0, 2)) {
      ctx.fillStyle = '#C7D3CC';
      const pLines = wrapLines(ctx, para, leftW, 4);
      for (const ln of pLines) {
        if (cursorY > topY + contentH - 28 * s) break;
        ctx.fillText(ln, padX, cursorY);
        cursorY += 25 * s;
      }
      cursorY += 10 * s;
    }

    const bullets = scene.bullets.slice(0, 6);
    const activeBulletIdx = Math.min(
      bullets.length - 1,
      Math.floor(sceneProgress * Math.max(1, bullets.length)),
    );
    bullets.forEach((b, idx) => {
      if (cursorY > topY + contentH - 28 * s) return;
      const revealAt = (idx / Math.max(1, bullets.length)) * 0.65;
      const itemEnter = easeOutCubic(Math.max(0, Math.min(1, (sceneProgress - revealAt + 0.25) * 4)));
      const bAlpha = Math.max(0.22, itemEnter);
      const slideY = (1 - itemEnter) * 10 * s;
      ctx.save();
      ctx.globalAlpha *= bAlpha;
      cursorY = drawBulletOrStepItem(
        ctx,
        b,
        idx,
        padX,
        cursorY + slideY,
        leftW,
        s,
        Boolean(scene.isOrderedSteps),
        scene.stepOffset || 0,
        17,
        idx === activeBulletIdx && sceneProgress > 0.08,
        3,
      );
      ctx.restore();
    });

    const figH = Math.min(contentH, 490 * s);
    drawViewportFrame(
      ctx,
      rightX,
      topY,
      rightW,
      figH,
      s,
      topic.isModuleSummary ? 'Roteiro de Tópicos' : 'Diagrama em Destaque',
      currentTimeSec,
    );
    drawSvgContained(
      ctx,
      svgImg,
      rightX,
      topY + 34 * s,
      rightW,
      figH - 36 * s,
      16 * s,
      0.98 + 0.03 * Math.sin(sceneProgress * Math.PI),
      scene.focusPoint,
      currentTimeSec,
      s,
    );
  } else if (scene.kind === 'formulas') {
    ctx.font = `700 ${32 * s}px "Archivo Narrow", sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.title, padX, topY);

    ctx.font = `500 ${14 * s}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = '#18D20E';
    ctx.fillText(`${topic.moduleId}.${topic.index + 1} · ${topic.title.toUpperCase()}`, padX, topY + 38 * s);

    const hasMiniDiagram = Boolean(svgImg);
    const mainW = hasMiniDiagram ? 760 * s : width - padX * 2;
    let cursorY = topY + 74 * s;

    if (scene.equations.length > 0) {
      const activeEqIdx = Math.min(
        scene.equations.length - 1,
        Math.floor(sceneProgress * scene.equations.length),
      );
      scene.equations.slice(0, 3).forEach((eq, idx) => {
        const eqLines = wrapLines(ctx, eq, mainW - 36 * s, 2);
        const boxH = (eqLines.length * 28 + 24) * s;
        if (cursorY + boxH > topY + contentH) return;

        ctx.save();
        const reveal = easeOutCubic(Math.max(0.25, Math.min(1, (sceneProgress - idx * 0.14 + 0.25) * 4)));
        ctx.globalAlpha *= reveal;
        const isCurrentEq = idx === activeEqIdx;
        drawRoundedRect(ctx, padX, cursorY, mainW, boxH, 10 * s);
        ctx.fillStyle = isCurrentEq ? '#18241E' : '#151D19';
        ctx.fill();
        ctx.lineWidth = (isCurrentEq ? 2 : 1.5) * s;
        ctx.strokeStyle = isCurrentEq ? '#18D20E' : '#2B3A33';
        ctx.stroke();

        ctx.fillStyle = '#18D20E';
        ctx.fillRect(padX + 16 * s, cursorY, 72 * s * reveal, 3 * s);

        ctx.font = `600 ${20 * s}px "IBM Plex Mono", monospace`;
        ctx.fillStyle = '#E9EFEB';
        eqLines.forEach((ln, lIdx) => {
          ctx.fillText(ln, padX + 18 * s, cursorY + (13 + lIdx * 28) * s);
        });
        ctx.restore();
        cursorY += boxH + 12 * s;
      });
    }

    if (scene.table && scene.table.rows.length > 0 && cursorY < topY + contentH - 120 * s) {
      const headers = scene.table.headers;
      const allRows = scene.table.rows;
      const pageSize = scene.equations.length > 0 ? 4 : 5;
      const totalPages = Math.max(1, Math.ceil(allRows.length / pageSize));
      const pageIdx = Math.min(totalPages - 1, Math.floor(sceneProgress * totalPages));
      const visibleRows = allRows.slice(pageIdx * pageSize, (pageIdx + 1) * pageSize);

      const colCount = Math.max(headers.length, visibleRows[0]?.length || 1);
      const colWidths: number[] =
        colCount === 2
          ? [mainW * 0.34, mainW * 0.66]
          : Array.from({ length: colCount }, () => mainW / colCount);

      const getColX = (ci: number) =>
        padX + colWidths.slice(0, ci).reduce((a, b) => a + b, 0);

      if (totalPages > 1) {
        ctx.font = `600 ${11 * s}px "IBM Plex Mono", monospace`;
        ctx.fillStyle = '#9AA69F';
        ctx.fillText(
          `TABELA TÉCNICA · PÁGINA ${pageIdx + 1}/${totalPages} (${allRows.length} ITENS)`,
          padX,
          cursorY - 2 * s,
        );
        cursorY += 18 * s;
      }

      if (headers.length > 0) {
        const hdrH = 32 * s;
        ctx.fillStyle = '#1B2520';
        ctx.fillRect(padX, cursorY, mainW, hdrH);
        ctx.font = `700 ${13 * s}px "Archivo", sans-serif`;
        ctx.fillStyle = '#18D20E';
        headers.forEach((hText, ci) => {
          const lines = wrapLines(ctx, hText, (colWidths[ci] || 160) - 20 * s, 1);
          ctx.fillText(lines[0] || '', getColX(ci) + 10 * s, cursorY + 9 * s);
        });
        cursorY += hdrH;
      }

      const activeRowInPage = Math.min(
        visibleRows.length - 1,
        Math.floor(((sceneProgress * totalPages) % 1) * visibleRows.length),
      );
      ctx.font = `400 ${13.5 * s}px "Archivo", sans-serif`;
      visibleRows.forEach((row, ri) => {
        const wrappedCells = row.map((cell, ci) =>
          wrapLines(ctx, cell, (colWidths[ci] || 160) - 20 * s, 2),
        );
        const maxLinesInRow = Math.max(1, ...wrappedCells.map((lines) => lines.length));
        const rowH = (maxLinesInRow * 18 + 14) * s;
        if (cursorY + rowH > topY + contentH - 20 * s) return;

        const isRowActive = ri === activeRowInPage;
        ctx.fillStyle = isRowActive ? '#18261E' : ri % 2 === 0 ? '#111714' : '#141B18';
        ctx.fillRect(padX, cursorY, mainW, rowH);
        ctx.strokeStyle = isRowActive ? '#18D20E' : '#1E2924';
        ctx.lineWidth = (isRowActive ? 1.4 : 1) * s;
        ctx.strokeRect(padX, cursorY, mainW, rowH);

        wrappedCells.forEach((lines, ci) => {
          ctx.fillStyle = ci === 0 ? '#F2F7F4' : '#C7D3CC';
          ctx.font = `${ci === 0 ? '600' : '400'} ${13.5 * s}px "Archivo", sans-serif`;
          lines.forEach((ln, lIdx) => {
            ctx.fillText(ln, getColX(ci) + 10 * s, cursorY + (8 + lIdx * 18) * s);
          });
        });
        cursorY += rowH;
      });
      cursorY += 12 * s;
    }

    if (scene.bullets.length > 0 && cursorY < topY + contentH - 60 * s) {
      const visibleBullets = scene.bullets.slice(0, 5);
      const activeIdx = Math.min(
        visibleBullets.length - 1,
        Math.floor(sceneProgress * visibleBullets.length),
      );
      visibleBullets.forEach((b, idx) => {
        if (cursorY > topY + contentH - 58 * s) return;
        const revealAt = (idx / Math.max(1, visibleBullets.length)) * 0.6;
        const bAlpha = Math.max(0.28, Math.min(1, (sceneProgress - revealAt + 0.25) * 4));
        ctx.save();
        ctx.globalAlpha *= bAlpha;
        cursorY = drawBulletOrStepItem(
          ctx,
          b,
          idx,
          padX,
          cursorY,
          mainW,
          s,
          Boolean(scene.isOrderedSteps),
          scene.stepOffset || 0,
          17,
          idx === activeIdx,
          2,
        );
        ctx.restore();
      });
    }

    if (scene.callout && cursorY < topY + contentH - 40 * s) {
      const cLines = wrapLines(ctx, scene.callout.text, mainW - 36 * s, 4);
      const cH = (cLines.length * 24 + 42) * s;
      if (cursorY + cH <= topY + contentH + 6 * s) {
        drawRoundedRect(ctx, padX, cursorY, mainW, cH, 10 * s);
        ctx.fillStyle = scene.callout.isWarn ? 'rgba(255, 123, 114, 0.10)' : 'rgba(24, 210, 14, 0.08)';
        ctx.fill();
        ctx.strokeStyle = scene.callout.isWarn ? '#FF7B72' : '#18D20E';
        ctx.lineWidth = 1.5 * s;
        ctx.stroke();

        ctx.font = `700 ${13 * s}px "IBM Plex Mono", monospace`;
        ctx.fillStyle = scene.callout.isWarn ? '#FF7B72' : '#18D20E';
        ctx.fillText(scene.callout.isWarn ? 'ATENÇÃO EM CAMPO' : 'PONTO-CHAVE', padX + 18 * s, cursorY + 12 * s);

        ctx.font = `500 ${17 * s}px "Archivo", sans-serif`;
        ctx.fillStyle = '#F1F6F3';
        cLines.forEach((ln, idx) => {
          ctx.fillText(ln, padX + 18 * s, cursorY + (36 + idx * 24) * s);
        });
      }
    }

    if (hasMiniDiagram) {
      const rightX = padX + mainW + 28 * s;
      const rightW = width - rightX - padX;
      const figH = Math.min(contentH - 20 * s, 360 * s);
      drawViewportFrame(ctx, rightX, topY + 74 * s, rightW, figH, s, 'Referência Visual', currentTimeSec);
      drawSvgContained(
        ctx,
        svgImg,
        rightX,
        topY + 108 * s,
        rightW,
        figH - 36 * s,
        14 * s,
        1,
        scene.focusPoint,
        currentTimeSec,
        s,
      );
    }
  } else if (scene.kind === 'exercicios') {
    const exercises = scene.exercises || [];
    ctx.font = `700 ${32 * s}px "Archivo Narrow", sans-serif`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.title, padX, topY);

    ctx.font = `500 ${14 * s}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = '#18D20E';
    ctx.fillText(
      `MÓDULO ${topic.moduleId} · ${exercises.length} EXERCÍCIO(S) RESOLVIDO(S)`,
      padX,
      topY + 38 * s,
    );

    const perPage = 2;
    const totalPages = Math.max(1, Math.ceil(exercises.length / perPage));
    const pageIdx = Math.min(totalPages - 1, Math.floor(sceneProgress * totalPages));
    const visible = exercises.slice(pageIdx * perPage, (pageIdx + 1) * perPage);

    let cursorY = topY + 76 * s;
    const cardW = showAvatar ? width - padX * 2 - 150 * s : width - padX * 2;

    visible.forEach((ex, localIdx) => {
      const exNum = pageIdx * perPage + localIdx + 1;
      ctx.font = `500 ${17 * s}px "Archivo", sans-serif`;
      const qLines = wrapLines(ctx, ex.question, cardW - 40 * s, 3);
      ctx.font = `500 ${16 * s}px "IBM Plex Mono", monospace`;
      const sLines = wrapLines(ctx, ex.solution, cardW - 40 * s, 3);

      const cardH = (42 + qLines.length * 23 + 28 + sLines.length * 22 + 18) * s;
      if (cursorY + cardH > topY + contentH + 8 * s) return;

      drawRoundedRect(ctx, padX, cursorY, cardW, cardH, 10 * s);
      ctx.fillStyle = '#121915';
      ctx.fill();
      ctx.strokeStyle = '#26332D';
      ctx.lineWidth = 1.5 * s;
      ctx.stroke();

      ctx.fillStyle = '#18D20E';
      ctx.fillRect(padX + 18 * s, cursorY, 84 * s, 3 * s);

      ctx.font = `700 ${13 * s}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = '#18D20E';
      ctx.fillText(`EXERCÍCIO ${String(exNum).padStart(2, '0')}`, padX + 20 * s, cursorY + 14 * s);

      let yInner = cursorY + 38 * s;
      ctx.font = `500 ${17 * s}px "Archivo", sans-serif`;
      ctx.fillStyle = '#F2F7F4';
      qLines.forEach((ln) => {
        ctx.fillText(ln, padX + 20 * s, yInner);
        yInner += 23 * s;
      });

      yInner += 8 * s;
      ctx.font = `700 ${12 * s}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = '#9AA69F';
      ctx.fillText('SOLUÇÃO COMENTADA', padX + 20 * s, yInner);
      yInner += 20 * s;

      ctx.font = `500 ${16 * s}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = '#9EE69B';
      sLines.forEach((ln) => {
        ctx.fillText(ln, padX + 20 * s, yInner);
        yInner += 22 * s;
      });

      cursorY += cardH + 14 * s;
    });
  } else {
    // sintese
    const figW = width - padX * 2;
    const captionH = 92 * s;
    const figH = contentH - captionH - 18 * s;

    drawViewportFrame(
      ctx,
      padX,
      topY,
      figW,
      figH,
      s,
      topic.isModuleSummary
        ? `Mapa Completo · Módulo ${topic.moduleId}`
        : `Figura Técnica · ${topic.title}`,
      currentTimeSec,
    );
    const zoom = 0.98 + 0.04 * easeOutCubic(sceneProgress);
    drawSvgContained(
      ctx,
      svgImg,
      padX,
      topY + 34 * s,
      figW,
      figH - 36 * s,
      18 * s,
      zoom,
      scene.focusPoint,
      currentTimeSec,
      s,
    );

    const cardY = topY + figH + 16 * s;
    const cardW = showAvatar ? figW - 156 * s : figW;
    drawRoundedRect(ctx, padX, cardY, cardW, captionH, 10 * s);
    ctx.fillStyle = '#141B18';
    ctx.fill();
    ctx.strokeStyle = '#27342E';
    ctx.lineWidth = 1.5 * s;
    ctx.stroke();

    ctx.font = `700 ${13 * s}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = '#18D20E';
    ctx.textBaseline = 'top';
    ctx.fillText(
      topic.isModuleSummary ? 'CONCLUSÃO DO MÓDULO' : 'SÍNTESE DA AULA',
      padX + 20 * s,
      cardY + 14 * s,
    );

    ctx.font = `500 ${18 * s}px "Archivo", sans-serif`;
    ctx.fillStyle = '#E9EFEB';
    const summaryText = scene.caption || scene.callout?.text || scene.subtitle;
    const sLines = wrapLines(ctx, summaryText, cardW - 40 * s, 2);
    sLines.forEach((ln, idx) => {
      ctx.fillText(ln, padX + 20 * s, cardY + (38 + idx * 24) * s);
    });
  }

  ctx.restore();

  // Optional Interactive Hover Surveying Reticle inside Diagram Viewport (Studio Preview only)
  if (options.hoverCanvasPoint) {
    const vp = getDiagramViewportRect(width, height, scene.kind, showSubtitles, Boolean(svgImg));
    if (vp) {
      const px = options.hoverCanvasPoint.x * width;
      const py = options.hoverCanvasPoint.y * height;
      if (px >= vp.x && px <= vp.x + vp.w && py >= vp.y + 34 * s && py <= vp.y + vp.h) {
        ctx.save();
        ctx.strokeStyle = 'rgba(24, 210, 14, 0.45)';
        ctx.lineWidth = 1 * s;
        ctx.setLineDash([4 * s, 4 * s]);
        ctx.beginPath();
        ctx.moveTo(px, vp.y + 34 * s);
        ctx.lineTo(px, vp.y + vp.h);
        ctx.moveTo(vp.x, py);
        ctx.lineTo(vp.x + vp.w, py);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // Optional Burned-In Subtitles (trimmed clear of Avatar when Avatar is enabled)
  if (showSubtitles && scene.subtitle) {
    const leftMargin = 64 * s;
    const rightMargin = showAvatar ? 204 * s : 64 * s;
    const subBoxW = Math.max(400 * s, width - leftMargin - rightMargin);
    const subX = leftMargin;
    ctx.font = `500 ${20 * s}px "Archivo", sans-serif`;
    const subLines = wrapLines(ctx, scene.subtitle, subBoxW - 40 * s, 2);
    const subH = (subLines.length * 26 + 22) * s;
    const subY = height - subH - 20 * s;

    drawRoundedRect(ctx, subX, subY, subBoxW, subH, 8 * s);
    ctx.fillStyle = 'rgba(8, 11, 10, 0.90)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1 * s;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    subLines.forEach((ln, idx) => {
      ctx.fillText(ln, subX + subBoxW / 2, subY + (11 + idx * 26) * s);
    });
    ctx.textAlign = 'left';
  }

  // Speaking Presenter Avatar (Bottom-Right Studio Window)
  if (showAvatar) {
    const avatarSize = 144 * s;
    const avatarX = width - avatarSize - 30 * s;
    const avatarY = height - avatarSize - 24 * s;
    const speechLvl =
      typeof options.speechLevel === 'number'
        ? options.speechLevel
        : computeSyntheticSpeechLevel(currentTimeSec, options.isPlaying ?? true);

    drawTalkingAvatar(ctx, {
      style: avatarStyle,
      x: avatarX,
      y: avatarY,
      size: avatarSize,
      scale: s,
      timeSec: currentTimeSec,
      speechLevel: speechLvl,
    });
  }

  // Bottom Global Timeline Bar
  const progressRatio = Math.max(0, Math.min(1, currentTimeSec / totalDurationSec));
  ctx.fillStyle = '#1A231F';
  ctx.fillRect(0, height - 6 * s, width, 6 * s);
  ctx.fillStyle = '#18D20E';
  ctx.fillRect(0, height - 6 * s, width * progressRatio, 6 * s);

  void sceneIndex;
}

export interface ExportVideoOptions {
  topic: CourseTopic;
  scenes: LessonScene[];
  resolution: VideoResolution;
  showSubtitles: boolean;
  avatarStyle: AvatarStyle;
  onProgress?: (pct: number, stage: string) => void;
  signal?: AbortSignal;
}

export interface ExportVideoResult {
  blob: Blob;
  url: string;
  fileName: string;
  durationSec: number;
  mimeType: string;
}

export async function exportLessonVideo(options: ExportVideoOptions): Promise<ExportVideoResult> {
  const { topic, scenes, resolution, showSubtitles, avatarStyle, onProgress, signal } = options;
  const spec = RESOLUTION_MAP[resolution];

  const canvas = document.createElement('canvas');
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto 2D de vídeo indisponível neste navegador.');
  }

  onProgress?.(4, 'Preparando diagrama e avatar');
  const [svgImg] = await Promise.all([loadTopicVisual(topic), ensureAvatarAssetsLoaded()]);

  const audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  const dest = audioCtx.createMediaStreamDestination();

  // Keep audio stream alive even for silent scenes
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;
  const osc = audioCtx.createOscillator();
  osc.connect(silentGain);
  silentGain.connect(dest);
  osc.start();

  let blob: Blob;
  try {
    onProgress?.(10, 'Sincronizando áudio e lip-sync');
    const preparedScenes: Array<{
      scene: LessonScene;
      audioBuffer: AudioBuffer | null;
      envelope: number[] | null;
    }> = [];

    for (const sc of scenes) {
      if (signal?.aborted) {
        throw new Error('Exportação cancelada.');
      }
      if (sc.audioBase64) {
        try {
          const { buffer } = await decodeWavBase64(sc.audioBase64, audioCtx);
          const envelope = extractAudioEnvelope(buffer, 30);
          preparedScenes.push({
            scene: { ...sc, durationSec: Math.max(2.5, Number((buffer.duration + 0.35).toFixed(2))) },
            audioBuffer: buffer,
            envelope,
          });
        } catch {
          preparedScenes.push({ scene: sc, audioBuffer: null, envelope: null });
        }
      } else {
        preparedScenes.push({ scene: sc, audioBuffer: null, envelope: null });
      }
    }

    const resolvedScenes = preparedScenes.map((item) => item.scene);
    const totalDurationSec = resolvedScenes.reduce((sum, s) => sum + s.durationSec, 0);

    const videoStream = canvas.captureStream(30);
    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ]);

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const selectedMime =
      mimeCandidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ||
      'video/webm';

    const recorder = new MediaRecorder(combinedStream, {
      mimeType: selectedMime,
      videoBitsPerSecond: spec.bitrate,
    });

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    drawVideoFrame(ctx, spec.width, spec.height, topic, resolvedScenes, 0, svgImg, showSubtitles, {
      avatarStyle,
      speechLevel: 0,
      isPlaying: true,
    });

    const resultPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: selectedMime }));
      };
      recorder.onerror = () => {
        reject(new Error('Erro no codificador MediaRecorder ao gravar o vídeo.'));
      };
    });

    recorder.start(250);

    const startAudioTime = audioCtx.currentTime + 0.08;
    let offsetSec = 0;
    for (const item of preparedScenes) {
      if (item.audioBuffer) {
        const source = audioCtx.createBufferSource();
        source.buffer = item.audioBuffer;
        source.connect(dest);
        source.start(startAudioTime + offsetSec);
      }
      offsetSec += item.scene.durationSec;
    }

    const startWallMs = performance.now();
    await new Promise<void>((resolve, reject) => {
      const timer = window.setInterval(() => {
        if (signal?.aborted) {
          window.clearInterval(timer);
          if (recorder.state !== 'inactive') recorder.stop();
          reject(new Error('Exportação cancelada.'));
          return;
        }

        const elapsedSec = Math.min(totalDurationSec, (performance.now() - startWallMs) / 1000);
        const pct = Math.min(98, Math.round(12 + (elapsedSec / Math.max(0.5, totalDurationSec)) * 86));
        onProgress?.(pct, 'Renderizando quadros, avatar e áudio');

        const { sceneIndex, localTimeSec } = getSceneAtTime(resolvedScenes, elapsedSec);
        const env = preparedScenes[sceneIndex]?.envelope;
        const speechLevel = env
          ? env[Math.min(env.length - 1, Math.max(0, Math.floor(localTimeSec * 30)))] || 0
          : computeSyntheticSpeechLevel(elapsedSec, true);

        drawVideoFrame(
          ctx,
          spec.width,
          spec.height,
          topic,
          resolvedScenes,
          elapsedSec,
          svgImg,
          showSubtitles,
          {
            avatarStyle,
            speechLevel,
            isPlaying: true,
          },
        );

        if (elapsedSec >= totalDurationSec) {
          window.clearInterval(timer);
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          resolve();
        }
      }, 33);
    });

    blob = await resultPromise;
    onProgress?.(100, 'Vídeo pronto para download');

    const safeSlug = topic.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const tag = topic.isModuleSummary
      ? 'resumo'
      : topic.isCustom
        ? 'extra'
        : `t${String(topic.index + 1).padStart(2, '0')}`;
    const fileName = `vtn-m${String(topic.moduleId).padStart(2, '0')}-${tag}-${safeSlug}.webm`;

    return {
      blob,
      url: URL.createObjectURL(blob),
      fileName,
      durationSec: Number(totalDurationSec.toFixed(1)),
      mimeType: selectedMime,
    };
  } finally {
    try {
      osc.stop();
    } catch {
      // ignore already stopped
    }
    await audioCtx.close().catch(() => {});
  }
}
