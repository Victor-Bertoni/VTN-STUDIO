import type { AvatarStyle } from '../types';

export const AVATAR_IMAGE_PATHS: Record<Exclude<AvatarStyle, 'oculto'>, string> = {
  engenheiro: '/src/assets/images/engenheiro_vtn_1797345532885.jpg',
  instrutora: '/src/assets/images/instrutora_vtn_1797345532997.jpg',
  drone: '/src/assets/images/drone_vtn_1797345534291.jpg',
};

interface PortraitCalibration {
  // Crop box inside source square photo (0..1)
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  // Facial landmarks inside full source photo (0..1)
  leftEyeX: number;
  rightEyeX: number;
  eyeY: number;
  eyeRx: number;
  eyeRy: number;
  eyelidTone: string;
  mouthX: number;
  mouthY: number;
  mouthHalfW: number;
  chinY: number;
}

const PORTRAIT_CALIBRATION: Record<'engenheiro' | 'instrutora', PortraitCalibration> = {
  engenheiro: {
    cropX: 0.14,
    cropY: 0.02,
    cropW: 0.72,
    cropH: 0.72,
    leftEyeX: 0.44,
    rightEyeX: 0.56,
    eyeY: 0.338,
    eyeRx: 0.032,
    eyeRy: 0.017,
    eyelidTone: '#B87E5E',
    mouthX: 0.5,
    mouthY: 0.448,
    mouthHalfW: 0.045,
    chinY: 0.535,
  },
  instrutora: {
    cropX: 0.14,
    cropY: 0.03,
    cropW: 0.72,
    cropH: 0.72,
    leftEyeX: 0.435,
    rightEyeX: 0.565,
    eyeY: 0.292,
    eyeRx: 0.031,
    eyeRy: 0.016,
    eyelidTone: '#BE886B',
    mouthX: 0.5,
    mouthY: 0.415,
    mouthHalfW: 0.044,
    chinY: 0.495,
  },
};

const imageCache: Partial<Record<Exclude<AvatarStyle, 'oculto'>, HTMLImageElement>> = {};
let preloadPromise: Promise<void> | null = null;
let jawScratchCanvas: HTMLCanvasElement | null = null;

function getJawScratchCanvas(size: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!jawScratchCanvas) {
    jawScratchCanvas = document.createElement('canvas');
  }
  const px = Math.max(64, Math.ceil(size));
  if (jawScratchCanvas.width !== px || jawScratchCanvas.height !== px) {
    jawScratchCanvas.width = px;
    jawScratchCanvas.height = px;
  }
  return jawScratchCanvas;
}

export function ensureAvatarAssetsLoaded(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (preloadPromise) return preloadPromise;

  const entries = Object.entries(AVATAR_IMAGE_PATHS) as Array<
    [Exclude<AvatarStyle, 'oculto'>, string]
  >;

  preloadPromise = Promise.all(
    entries.map(
      ([key, src]) =>
        new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            imageCache[key] = img;
            resolve();
          };
          img.onerror = () => resolve();
          img.src = src;
        }),
    ),
  ).then(() => undefined);

  return preloadPromise;
}

// Kick off background loading immediately on browser import
if (typeof window !== 'undefined') {
  void ensureAvatarAssetsLoaded();
}

/**
 * Extracts a frame-accurate normalized speech energy envelope (0..1) from a decoded AudioBuffer.
 * Used during video export AND cached for live preview lip-sync.
 */
export function extractAudioEnvelope(buffer: AudioBuffer, fps = 30): number[] {
  const channel = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const totalFrames = Math.max(1, Math.ceil(buffer.duration * fps));
  const samplesPerFrame = Math.max(1, Math.floor(sampleRate / fps));
  const envelope: number[] = new Array(totalFrames).fill(0);

  let maxRms = 0.01;
  for (let f = 0; f < totalFrames; f++) {
    const start = f * samplesPerFrame;
    const end = Math.min(channel.length, start + samplesPerFrame);
    let sumSq = 0;
    const count = Math.max(1, end - start);
    for (let i = start; i < end; i++) {
      const v = channel[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / count);
    envelope[f] = rms;
    if (rms > maxRms) maxRms = rms;
  }

  let smoothed = 0;
  const normFactor = Math.max(0.06, maxRms * 0.72);
  for (let f = 0; f < totalFrames; f++) {
    const raw = Math.min(1, envelope[f] / normFactor);
    const boosted = raw < 0.08 ? 0 : Math.pow(raw, 0.78);
    smoothed =
      boosted > smoothed
        ? smoothed * 0.32 + boosted * 0.68
        : smoothed * 0.62 + boosted * 0.38;
    envelope[f] = Math.min(1, Math.max(0, smoothed));
  }

  return envelope;
}

/**
 * Natural synthetic cadence used during silent preview before TTS is generated.
 */
export function computeSyntheticSpeechLevel(timeSec: number, isActive = true): number {
  if (!isActive) return 0;
  const cycle = Math.sin(timeSec * 14.5) * 0.5 + 0.5;
  const syll = Math.sin(timeSec * 23.2 + 0.8) * 0.5 + 0.5;
  const pauseGate = Math.sin(timeSec * 1.9) > -0.58 ? 1 : 0.06;
  return Math.min(1, (cycle * 0.6 + syll * 0.4) * pauseGate * 0.88);
}

function drawNaturalPhotoBlink(
  ctx: CanvasRenderingContext2D,
  eyeX: number,
  eyeY: number,
  eyeRx: number,
  eyeRy: number,
  blinkFactor: number,
  tone: string,
) {
  if (blinkFactor <= 0.08) return;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(eyeX, eyeY, eyeRx * 1.15, eyeRy * 1.1, 0, 0, Math.PI * 2);
  ctx.clip();

  const coverH = eyeRy * 2.3 * blinkFactor;
  ctx.fillStyle = tone;
  ctx.globalAlpha = Math.min(0.95, 0.35 + blinkFactor * 0.65);
  ctx.fillRect(eyeX - eyeRx * 1.2, eyeY - eyeRy * 1.15, eyeRx * 2.4, coverH);

  // Subtle lash line at lower lid sweep
  ctx.beginPath();
  ctx.moveTo(eyeX - eyeRx * 1.05, eyeY - eyeRy * 1.15 + coverH);
  ctx.quadraticCurveTo(
    eyeX,
    eyeY - eyeRy * 1.15 + coverH + eyeRy * 0.25,
    eyeX + eyeRx * 1.05,
    eyeY - eyeRy * 1.15 + coverH,
  );
  ctx.strokeStyle = 'rgba(20, 14, 12, 0.72)';
  ctx.lineWidth = Math.max(1, eyeRy * 0.35);
  ctx.stroke();
  ctx.restore();
}

function drawRealisticHumanAvatar(
  ctx: CanvasRenderingContext2D,
  style: 'engenheiro' | 'instrutora',
  img: HTMLImageElement,
  cx: number,
  cy: number,
  size: number,
  timeSec: number,
  speech: number,
) {
  const cal = PORTRAIT_CALIBRATION[style];
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  const sx = cal.cropX * imgW;
  const sy = cal.cropY * imgH;
  const sw = cal.cropW * imgW;
  const sh = cal.cropH * imgH;

  // Natural blinking cycle every ~3.6s
  const blinkMod = timeSec % 3.6;
  const blinkFactor =
    blinkMod > 3.42 ? Math.sin(((blinkMod - 3.42) / 0.18) * Math.PI) : 0;

  // Micro breathing + subtle speaking engagement + gentle head tilt
  const breatheScale = 1.03 + Math.sin(timeSec * 2.1) * 0.008 + speech * 0.018;
  const headBobY = Math.sin(timeSec * 2.1) * 1.2 * (size / 140) - speech * 1.8 * (size / 140);
  const headTilt =
    Math.sin(timeSec * 1.35) * 0.016 + Math.sin(timeSec * 4.8) * speech * 0.014;

  const drawW = size * breatheScale;
  const drawH = size * breatheScale;
  const drawX = -drawW / 2;
  const drawY = -drawH / 2 + headBobY;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(headTilt);

  // 1. Base photorealistic portrait
  ctx.drawImage(img, sx, sy, sw, sh, drawX, drawY, drawW, drawH);

  // Map normalized source landmark -> destination coordinate
  const mapX = (normX: number) => drawX + ((normX - cal.cropX) / cal.cropW) * drawW;
  const mapY = (normY: number) => drawY + ((normY - cal.cropY) / cal.cropH) * drawH;

  const mCx = mapX(cal.mouthX);
  const mCy = mapY(cal.mouthY);
  const mHalfW = (cal.mouthHalfW / cal.cropW) * drawW;
  const chinY = mapY(cal.chinY);

  // 2. Jaw-slice photorealistic lip-sync (moves real lower lip + chin/beard smoothly)
  if (speech > 0.04) {
    const jawDrop = speech * 0.048 * drawH;
    const widthPulse = 1 + Math.sin(timeSec * 13.5) * 0.1 * speech;
    const cavityW = mHalfW * 0.94 * widthPulse;
    const cavityH = Math.max(1.2, jawDrop * 0.72);

    // Oral cavity behind separated lips
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(mCx, mCy + jawDrop * 0.38, cavityW, cavityH, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#230D0F';
    ctx.fill();

    // Subtle upper teeth hint when clearly articulating vowels
    if (speech > 0.25) {
      ctx.clip();
      ctx.fillStyle = 'rgba(236, 229, 222, 0.78)';
      ctx.fillRect(mCx - cavityW * 0.68, mCy - cavityH * 0.35, cavityW * 1.36, cavityH * 0.55);
      // Soft tongue depth at bottom
      ctx.fillStyle = 'rgba(175, 86, 88, 0.55)';
      ctx.beginPath();
      ctx.ellipse(mCx, mCy + jawDrop * 0.75, cavityW * 0.52, cavityH * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Feathered lower-jaw slice taken directly from the portrait photo
    const scratch = getJawScratchCanvas(drawW);
    if (scratch) {
      const sctx = scratch.getContext('2d');
      if (sctx) {
        const patchW = mHalfW * 3.1;
        const patchH = Math.max(12, (chinY - mCy) * 1.25);
        const px = mCx - patchW / 2;
        const py = mCy;

        const srcPatchX = (cal.mouthX - cal.mouthHalfW * 1.55) * imgW;
        const srcPatchY = cal.mouthY * imgH;
        const srcPatchW = cal.mouthHalfW * 3.1 * imgW;
        const srcPatchH = (cal.chinY - cal.mouthY) * 1.25 * imgH;

        sctx.clearRect(0, 0, scratch.width, scratch.height);
        sctx.save();
        sctx.drawImage(
          img,
          srcPatchX,
          srcPatchY,
          srcPatchW,
          srcPatchH,
          0,
          0,
          patchW,
          patchH,
        );

        // Soft feathered mask so chin & lower lip blend seamlessly without hard edges
        sctx.globalCompositeOperation = 'destination-in';
        const mask = sctx.createRadialGradient(
          patchW / 2,
          patchH * 0.38,
          patchW * 0.14,
          patchW / 2,
          patchH * 0.46,
          patchW * 0.52,
        );
        mask.addColorStop(0, 'rgba(255,255,255,1)');
        mask.addColorStop(0.68, 'rgba(255,255,255,0.92)');
        mask.addColorStop(1, 'rgba(255,255,255,0)');
        sctx.fillStyle = mask;
        sctx.fillRect(0, 0, patchW, patchH);
        sctx.restore();

        ctx.drawImage(
          scratch,
          0,
          0,
          patchW,
          patchH,
          px,
          py + jawDrop * 0.78,
          patchW,
          patchH,
        );
      }
    }

    // Subtle upper lip shadow over the opening
    ctx.beginPath();
    ctx.moveTo(mCx - cavityW, mCy);
    ctx.quadraticCurveTo(mCx, mCy - 1.5, mCx + cavityW, mCy);
    ctx.strokeStyle = 'rgba(74, 34, 32, 0.55)';
    ctx.lineWidth = Math.max(1, drawH * 0.009);
    ctx.stroke();
  }

  // 3. Natural blinking eyelids over real eyes
  const eyeRx = (cal.eyeRx / cal.cropW) * drawW;
  const eyeRy = (cal.eyeRy / cal.cropH) * drawH;
  const eyeY = mapY(cal.eyeY);
  drawNaturalPhotoBlink(ctx, mapX(cal.leftEyeX), eyeY, eyeRx, eyeRy, blinkFactor, cal.eyelidTone);
  drawNaturalPhotoBlink(ctx, mapX(cal.rightEyeX), eyeY, eyeRx, eyeRy, blinkFactor, cal.eyelidTone);

  ctx.restore();
}

function drawRealisticDroneAvatar(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  cx: number,
  cy: number,
  size: number,
  timeSec: number,
  speech: number,
) {
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  const sx = 0.04 * imgW;
  const sy = 0.08 * imgH;
  const sw = 0.92 * imgW;
  const sh = 0.88 * imgH;

  const hoverY = Math.sin(timeSec * 3.1) * (size * 0.025) - speech * (size * 0.015);
  const roll = Math.sin(timeSec * 1.7) * 0.032 + Math.sin(timeSec * 5.1) * speech * 0.016;
  const drawW = size * 1.04;
  const drawH = size * 1.04;

  ctx.save();
  ctx.translate(cx, cy + hoverY);
  ctx.rotate(roll);

  // Subtle holographic radar scan pulse behind drone
  if (speech > 0.08) {
    ctx.beginPath();
    ctx.arc(0, drawH * 0.1, drawW * (0.12 + speech * 0.12), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(24, 210, 14, ${0.22 + speech * 0.25})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);

  // Voice-reactive optical gimbal ring + spinning rotor blur shimmer
  const rotorAlpha = 0.14 + 0.16 * Math.abs(Math.sin(timeSec * 32));
  ctx.fillStyle = `rgba(24, 210, 14, ${rotorAlpha})`;
  ctx.beginPath();
  ctx.ellipse(-drawW * 0.34, -drawH * 0.24, drawW * 0.16, drawH * 0.02, -0.15, 0, Math.PI * 2);
  ctx.ellipse(drawW * 0.34, -drawH * 0.24, drawW * 0.16, drawH * 0.02, 0.15, 0, Math.PI * 2);
  ctx.fill();

  // Voice pulse glow on central camera lens
  if (speech > 0.06) {
    ctx.beginPath();
    ctx.arc(0, drawH * 0.11, drawW * (0.045 + speech * 0.02), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(24, 210, 14, ${speech * 0.28})`;
    ctx.fill();
  }

  ctx.restore();
}

export interface AvatarDrawOptions {
  style: AvatarStyle;
  x: number;
  y: number;
  size: number;
  scale: number;
  timeSec: number;
  speechLevel: number; // 0..1
}

export function drawTalkingAvatar(ctx: CanvasRenderingContext2D, opts: AvatarDrawOptions) {
  const { style, x, y, size, scale, timeSec, speechLevel } = opts;
  if (style === 'oculto') return;

  const speech = Math.max(0, Math.min(1, speechLevel));
  const r = size / 2;
  const cx = x + r;
  const cy = y + r;

  ctx.save();

  // Outer broadcast studio aura reacting smoothly to speech amplitude
  const glowPad = (4 + speech * 7) * scale;
  ctx.beginPath();
  ctx.roundRect(x - glowPad, y - glowPad, size + glowPad * 2, size + glowPad * 2, 24 * scale);
  ctx.fillStyle = `rgba(24, 210, 14, ${0.07 + speech * 0.15})`;
  ctx.fill();

  // Broadcast squircle portrait frame
  const radius = 20 * scale;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, radius);
  const bgGrad = ctx.createLinearGradient(x, y, x, y + size);
  bgGrad.addColorStop(0, '#131D18');
  bgGrad.addColorStop(1, '#090E0C');
  ctx.fillStyle = bgGrad;
  ctx.fill();

  // Clip character inside portrait frame
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 1.5 * scale, y + 1.5 * scale, size - 3 * scale, size - 3 * scale, radius - 1.5 * scale);
  ctx.clip();

  const loadedImg = imageCache[style];
  if (loadedImg && loadedImg.complete && loadedImg.naturalWidth > 0) {
    if (style === 'drone') {
      drawRealisticDroneAvatar(ctx, loadedImg, cx, cy, size, timeSec, speech);
    } else {
      drawRealisticHumanAvatar(ctx, style, loadedImg, cx, cy, size, timeSec, speech);
    }
  } else {
    // Minimal clean placeholder while image loads on first milliseconds
    ctx.fillStyle = '#18231E';
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#18D20E';
    ctx.font = `700 ${11 * scale}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VTN', cx, cy);
  }

  // Subtle studio vignette at bottom of portrait for crisp nameplate contrast
  const vig = ctx.createLinearGradient(x, y + size * 0.65, x, y + size);
  vig.addColorStop(0, 'rgba(8, 12, 10, 0)');
  vig.addColorStop(1, 'rgba(8, 12, 10, 0.72)');
  ctx.fillStyle = vig;
  ctx.fillRect(x, y + size * 0.65, size, size * 0.35);

  ctx.restore(); // end clip

  // Crisp studio frame border
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, radius);
  ctx.lineWidth = (1.8 + speech * 1.4) * scale;
  ctx.strokeStyle = speech > 0.12 ? '#18D20E' : '#2E4036';
  ctx.stroke();

  // Live audio bar + presenter badge
  const pillW = Math.max(106 * scale, size * 0.86);
  const pillH = 22 * scale;
  const pillX = cx - pillW / 2;
  const pillY = y + size - pillH * 0.52;

  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 6 * scale);
  ctx.fillStyle = '#0B100E';
  ctx.fill();
  ctx.lineWidth = 1.2 * scale;
  ctx.strokeStyle = speech > 0.1 ? '#18D20E' : '#2A3A32';
  ctx.stroke();

  const eqBaseX = pillX + 9 * scale;
  for (let i = 0; i < 4; i++) {
    const lvl =
      speech > 0.08
        ? 0.28 + 0.72 * Math.abs(Math.sin(timeSec * 18 + i * 1.25)) * speech
        : 0.16;
    const bh = (3 + lvl * 10) * scale;
    ctx.fillStyle = '#18D20E';
    ctx.fillRect(eqBaseX + i * 3.6 * scale, pillY + pillH / 2 - bh / 2, 2.2 * scale, bh);
  }

  ctx.font = `700 ${9.5 * scale}px "IBM Plex Mono", monospace`;
  ctx.fillStyle = '#F2F6F3';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const label =
    style === 'drone' ? 'DRONE VTN' : style === 'instrutora' ? 'INSTRUTORA' : 'ENG. VTN';
  ctx.fillText(label, eqBaseX + 19 * scale, pillY + pillH / 2 + 0.5 * scale);

  ctx.restore();
}
