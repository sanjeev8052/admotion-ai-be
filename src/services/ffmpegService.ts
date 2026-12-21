import { spawn } from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import type {
  AspectRatio,
  BrandFont,
  IStoryboardScene,
  LogoPosition,
  MusicMood,
  VideoDuration,
  VideoStyle,
} from '../types/models.js';
import type { FetchedMediaAsset } from './pixabayService.js';

const require = createRequire(import.meta.url);

function resolveFfmpegBinary(): string {
  const envPath = process.env.FFMPEG_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  try {
    const staticPath = require('ffmpeg-static') as string | null;
    if (typeof staticPath === 'string' && staticPath && fs.existsSync(staticPath)) {
      return staticPath;
    }
  } catch {
    // Fall back to system ffmpeg on PATH
  }

  return 'ffmpeg';
}

const BUNDLED_FONTS_DIR = process.env.FONTS_DIR?.trim()
  ? path.resolve(process.env.FONTS_DIR.trim())
  : path.resolve(process.cwd(), 'assets', 'fonts');

const BUNDLED_REGULAR = path.join(BUNDLED_FONTS_DIR, 'Poppins-Regular.ttf');
const BUNDLED_BOLD = path.join(BUNDLED_FONTS_DIR, 'Poppins-Bold.ttf');

const FONT_CANDIDATES: Record<BrandFont, { regular: string[]; bold: string[] }> = {
  'Modern Sans': {
    regular: [
      BUNDLED_REGULAR,
      '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
      '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      'C:/Windows/Fonts/segoeui.ttf',
      'C:/Windows/Fonts/arial.ttf',
    ],
    bold: [
      BUNDLED_BOLD,
      '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
      '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
      'C:/Windows/Fonts/segoeuib.ttf',
      'C:/Windows/Fonts/arialbd.ttf',
    ],
  },
  'Editorial Serif': {
    regular: [
      '/usr/share/fonts/truetype/noto/NotoSerif-Regular.ttf',
      'C:/Windows/Fonts/georgia.ttf',
      'C:/Windows/Fonts/times.ttf',
      BUNDLED_REGULAR,
    ],
    bold: [
      '/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf',
      'C:/Windows/Fonts/georgiab.ttf',
      'C:/Windows/Fonts/timesbd.ttf',
      BUNDLED_BOLD,
    ],
  },
  'Condensed Display': {
    regular: [
      '/usr/share/fonts/truetype/liberation/LiberationSansNarrow-Regular.ttf',
      BUNDLED_REGULAR,
      'C:/Windows/Fonts/arial.ttf',
    ],
    bold: [
      '/usr/share/fonts/truetype/liberation/LiberationSansNarrow-Bold.ttf',
      BUNDLED_BOLD,
      'C:/Windows/Fonts/arialbd.ttf',
    ],
  },
  'Technical Mono': {
    regular: [
      '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
      'C:/Windows/Fonts/consola.ttf',
      'C:/Windows/Fonts/cour.ttf',
      BUNDLED_REGULAR,
    ],
    bold: [
      '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
      'C:/Windows/Fonts/consolab.ttf',
      'C:/Windows/Fonts/courbd.ttf',
      BUNDLED_BOLD,
    ],
  },
};

type LayoutMode =
  | 'letterbox_center'
  | 'pillar_left'
  | 'glass_card'
  | 'luxury_frame'
  | 'clean_scrim'
  | 'kinetic_split';

type CameraMotion =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_right'
  | 'pan_left'
  | 'tilt_up'
  | 'diagonal_drift';

type TextMotion = 'rise' | 'slide_left' | 'slide_right' | 'center_fade' | 'alternate_slide';

interface StylePreset {
  layout: LayoutMode;
  colorGrade: string;
  vignette: boolean;
  transitions: string[];
  transitionDuration: number;
  motions: CameraMotion[];
  textMotion: TextMotion;
  showProgressBar: boolean;
  scrimOpacity: number;
  headlineScale: number;
}

const STYLE_PRESETS: Record<VideoStyle, StylePreset> = {
  Cinematic: {
    layout: 'letterbox_center',
    colorGrade: 'eq=contrast=1.14:saturation=0.88:brightness=-0.03',
    vignette: true,
    transitions: ['dissolve', 'fade', 'fadeblack'],
    transitionDuration: 0.6,
    motions: ['pan_right', 'zoom_in', 'diagonal_drift', 'zoom_out'],
    textMotion: 'rise',
    showProgressBar: true,
    scrimOpacity: 0.68,
    headlineScale: 1.0,
  },
  Corporate: {
    layout: 'pillar_left',
    colorGrade: 'eq=contrast=1.07:saturation=0.95:brightness=0.01',
    vignette: false,
    transitions: ['smoothleft', 'wipeleft', 'fade'],
    transitionDuration: 0.45,
    motions: ['zoom_in', 'pan_left', 'pan_right', 'tilt_up'],
    textMotion: 'slide_left',
    showProgressBar: true,
    scrimOpacity: 0.78,
    headlineScale: 0.96,
  },
  Modern: {
    layout: 'glass_card',
    colorGrade: 'eq=contrast=1.09:saturation=1.08:brightness=0.01',
    vignette: false,
    transitions: ['smoothup', 'wipeleft', 'smoothleft'],
    transitionDuration: 0.45,
    motions: ['diagonal_drift', 'zoom_in', 'pan_right', 'zoom_out'],
    textMotion: 'rise',
    showProgressBar: true,
    scrimOpacity: 0.72,
    headlineScale: 1.02,
  },
  Luxury: {
    layout: 'luxury_frame',
    colorGrade: 'eq=contrast=1.18:saturation=0.68:brightness=-0.05',
    vignette: true,
    transitions: ['fadeblack', 'fade', 'dissolve'],
    transitionDuration: 0.65,
    motions: ['zoom_out', 'pan_left', 'zoom_in', 'tilt_up'],
    textMotion: 'center_fade',
    showProgressBar: false,
    scrimOpacity: 0.74,
    headlineScale: 0.98,
  },
  Minimal: {
    layout: 'clean_scrim',
    colorGrade: 'eq=contrast=1.03:saturation=0.72:brightness=0.02',
    vignette: false,
    transitions: ['circleopen', 'fade', 'dissolve'],
    transitionDuration: 0.5,
    motions: ['zoom_in', 'tilt_up', 'zoom_out', 'pan_right'],
    textMotion: 'rise',
    showProgressBar: true,
    scrimOpacity: 0.56,
    headlineScale: 0.94,
  },
  Dynamic: {
    layout: 'kinetic_split',
    colorGrade: 'eq=contrast=1.15:saturation=1.22:brightness=0.01',
    vignette: true,
    transitions: ['slideright', 'slideup', 'zoomin', 'slideleft'],
    transitionDuration: 0.35,
    motions: ['zoom_in', 'diagonal_drift', 'pan_right', 'zoom_out', 'pan_left'],
    textMotion: 'alternate_slide',
    showProgressBar: true,
    scrimOpacity: 0.80,
    headlineScale: 1.1,
  },
};

function resolveFontFile(candidates: string[]): string | null {
  for (const fontPath of candidates) {
    if (fs.existsSync(fontPath)) {
      return fontPath;
    }
  }
  return null;
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function safeHexToFfmpegColor(hex: string, fallback: string): string {
  const clean = HEX_COLOR_RE.test(hex) ? hex : fallback;
  return `0x${clean.slice(1)}`;
}

function getDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
  if (aspectRatio === '9:16') return { width: 720, height: 1280 };
  if (aspectRatio === '1:1') return { width: 960, height: 960 };
  return { width: 1280, height: 720 };
}

function wrapTextToArray(text: string, maxChars: number, maxLines = 3): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const safeMax = Math.max(8, maxChars);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= safeMax) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        // Put remaining words carefully trimmed on final allowed line
        const rest = [current];
        const idx = words.indexOf(word);
        if (idx >= 0) {
          for (let k = idx + 1; k < words.length; k++) {
            if ((rest.join(' ').length + 1 + words[k].length) <= safeMax + 4) {
              rest.push(words[k]);
            } else {
              break;
            }
          }
        }
        lines.push(rest.join(' '));
        return lines;
      }
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

function computeTextMetrics(params: {
  headline: string;
  subtext: string;
  baseHeadlineSize: number;
  baseSubtextSize: number;
  maxTextWidth: number;
  maxHeadlineLines?: number;
  maxSubtextLines?: number;
}) {
  const maxHL = params.maxHeadlineLines ?? 2;
  const maxSL = params.maxSubtextLines ?? 2;
  let headlineSize = params.baseHeadlineSize;
  let subtextSize = params.baseSubtextSize;

  // Shrink slightly only if needed so headline wraps cleanly within maxHL lines
  let headlineLines: string[] = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const hMaxChars = Math.max(12, Math.floor(params.maxTextWidth / (headlineSize * 0.56)));
    headlineLines = wrapTextToArray(params.headline, hMaxChars, maxHL);
    const fits = headlineLines.every((l) => l.length <= hMaxChars + 2);
    if (fits && headlineLines.length <= maxHL) break;
    headlineSize = Math.max(24, Math.round(headlineSize * 0.88));
  }

  const sMaxChars = Math.max(18, Math.floor(params.maxTextWidth / (subtextSize * 0.53)));
  const subtextLines = wrapTextToArray(params.subtext, sMaxChars, maxSL);

  const headlineLineH = Math.round(headlineSize * 1.24);
  const subtextLineH = Math.round(subtextSize * 1.32);
  const blockGap = subtextLines.length > 0 ? Math.max(14, Math.round(headlineSize * 0.36)) : 0;
  const headlineBlockH = headlineLines.length * headlineLineH;
  const subtextBlockH = subtextLines.length * subtextLineH;
  const totalTextH = headlineBlockH + blockGap + subtextBlockH;

  return {
    headlineLines,
    subtextLines,
    headlineSize,
    subtextSize,
    headlineLineH,
    subtextLineH,
    blockGap,
    headlineBlockH,
    subtextBlockH,
    totalTextH,
  };
}

function getLogoOverlayCoords(position: LogoPosition, pad: number, topOffset = 0): { x: string; y: string } {
  switch (position) {
    case 'top-right':
      return { x: `W-w-${pad}`, y: `${pad + topOffset}` };
    case 'bottom-left':
      return { x: `${pad}`, y: `H-h-${pad + Math.round(topOffset * 1.4)}` };
    case 'bottom-right':
      return { x: `W-w-${pad}`, y: `H-h-${pad + Math.round(topOffset * 1.4)}` };
    case 'center':
      return { x: `(W-w)/2`, y: `${pad + topOffset}` };
    case 'top-left':
    default:
      return { x: `${pad}`, y: `${pad + topOffset}` };
  }
}

function buildZoompanFilter(
  motion: CameraMotion,
  width: number,
  height: number,
  totalFrames: number,
  fps: number,
  isDynamic: boolean
): string {
  const scaleW = Math.round(width * 1.24);
  const scaleH = Math.round(height * 1.24);
  const step = isDynamic ? 0.0016 : 0.001;
  const maxZ = isDynamic ? 1.18 : 1.13;
  const safeDenom = Math.max(1, totalFrames - 1);

  let zExpr = `min(zoom+${step},${maxZ})`;
  let xExpr = `iw/2-(iw/zoom/2)`;
  let yExpr = `ih/2-(ih/zoom/2)`;

  switch (motion) {
    case 'zoom_out':
      zExpr = `if(eq(on,1),${maxZ},max(1.0,zoom-${step}))`;
      break;
    case 'pan_right':
      zExpr = `1.12`;
      xExpr = `(iw-iw/zoom)*(on/${safeDenom})`;
      yExpr = `(ih-ih/zoom)/2`;
      break;
    case 'pan_left':
      zExpr = `1.12`;
      xExpr = `(iw-iw/zoom)*(1-on/${safeDenom})`;
      yExpr = `(ih-ih/zoom)/2`;
      break;
    case 'tilt_up':
      zExpr = `1.12`;
      xExpr = `(iw-iw/zoom)/2`;
      yExpr = `(ih-ih/zoom)*(1-on/${safeDenom})`;
      break;
    case 'diagonal_drift':
      zExpr = `min(zoom+${step},${maxZ})`;
      xExpr = `(iw-iw/zoom)*(on/${safeDenom})`;
      yExpr = `(ih-ih/zoom)*(on/${safeDenom})`;
      break;
    case 'zoom_in':
    default:
      zExpr = `min(zoom+${step},${maxZ})`;
      break;
  }

  return `scale=${scaleW}:${scaleH}:force_original_aspect_ratio=increase,crop=${scaleW}:${scaleH},zoompan=z='${zExpr}':d=${totalFrames}:x='${xExpr}':y='${yExpr}':s=${width}x${height}:fps=${fps}`;
}

function getLineLandingAnimation(params: {
  motion: TextMotion;
  baseX: string;
  baseY: number;
  sceneIdx: number;
  width: number;
  delay: number;
  duration?: number;
  dropFromAbove?: boolean;
}): { x: string; y: string; alpha: string } {
  const dur = params.duration ?? 0.48;
  const d = params.delay.toFixed(2);
  const end = (params.delay + dur).toFixed(2);
  const progress = `min(1,max(0,(t-${d})/${dur.toFixed(2)}))`;
  // Smooth quartic ease-out landing (snappy launch, gentle settle)
  const eased = `(1-pow(1-${progress},4))`;

  const effectiveMotion: TextMotion =
    params.motion === 'alternate_slide'
      ? params.sceneIdx % 2 === 0
        ? 'slide_left'
        : 'slide_right'
      : params.motion;

  const alpha = `if(lt(t,${d}),0,if(lt(t,${end}),min(1,${progress}*1.35),1))`;

  switch (effectiveMotion) {
    case 'slide_left':
      return {
        x: `(${params.baseX})-64*(1-${eased})`,
        y: `${params.baseY}`,
        alpha,
      };
    case 'slide_right':
      return {
        x: `(${params.baseX})+64*(1-${eased})`,
        y: `${params.baseY}`,
        alpha,
      };
    case 'center_fade':
      return {
        x: params.baseX,
        y: `${params.baseY}+${params.dropFromAbove ? -18 : 22}*(1-${eased})`,
        alpha,
      };
    case 'rise':
    default: {
      const dist = Math.max(20, Math.round(params.width * 0.028));
      const signedDist = params.dropFromAbove ? -dist : dist;
      return {
        x: params.baseX,
        y: `${params.baseY}+${signedDist}*(1-${eased})`,
        alpha,
      };
    }
  }
}

function getAmbientAudioExpression(mood: MusicMood): string {
  switch (mood) {
    case 'Ambient Corporate':
      return '0.09*sin(2*PI*220*t)+0.06*sin(2*PI*277.18*t)+0.06*sin(2*PI*329.63*t)+0.04*sin(2*PI*110*t)*(0.6+0.4*sin(2*PI*0.25*t))';
    case 'Minimal Pulse':
      return '0.08*sin(2*PI*196*t)*(0.6+0.4*sin(2*PI*1.0*t))+0.05*sin(2*PI*293.66*t)+0.04*sin(2*PI*392*t)';
    case 'Warm Cinematic':
      return '0.10*sin(2*PI*174.61*t)+0.07*sin(2*PI*220*t)+0.06*sin(2*PI*261.63*t)+0.05*sin(2*PI*349.23*t)*(0.5+0.5*sin(2*PI*0.2*t))';
    case 'Dynamic Electronic':
      return '0.08*sin(2*PI*146.83*t)*(0.5+0.5*sin(2*PI*2.0*t))+0.06*sin(2*PI*293.66*t)*(0.5+0.5*sin(2*PI*4.0*t))+0.04*sin(2*PI*440*t)';
    default:
      return '';
  }
}

function runFfmpeg(args: string[]): Promise<void> {
  const ffmpegBin = resolveFfmpegBinary();
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args, { shell: false });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 10_000) stderr = stderr.slice(-10_000);
    });
    proc.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        reject(
          new Error(
            'FFmpeg binary not found. Run "npm install ffmpeg-static" in server/ or set FFMPEG_PATH in server/.env.'
          )
        );
        return;
      }
      reject(err);
    });
    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        const lines = stderr
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(
            (l) =>
              l.length > 0 &&
              !/^(ffmpeg version|built with|configuration:|lib(av|sw|postproc))/i.test(l)
          );
        const diagnostic = lines.filter((l) =>
          /(\[.*\]|error|invalid|fontconfig|no such|cannot|unable|failed|missing|not found|unknown|expected|trailing)/i.test(l)
        );
        const summary = (diagnostic.length > 0 ? diagnostic.slice(-4) : lines.slice(-4))
          .join(' | ')
          .slice(0, 600);
        console.error(`[FFmpeg] Exited with code ${code}:\n${lines.slice(-25).join('\n')}`);
        reject(new Error(`FFmpeg exited with code ${code}: ${summary}`));
      }
    });
  });
}

function buildStaggeredTextFilters(params: {
  workDir: string;
  sceneIdx: number;
  headlineLines: string[];
  subtextLines: string[];
  headlineSize: number;
  subtextSize: number;
  headlineLineH: number;
  subtextLineH: number;
  blockGap: number;
  baseX: string;
  startY: number;
  boldFontOpt: string;
  regFontOpt: string;
  textMotion: TextMotion;
  width: number;
  subtextColor?: string;
  initialDelay?: number;
}): { filters: string[]; endTime: number; afterSubY: number } {
  const filters: string[] = [];
  const startDelay = params.initialDelay ?? 0.08;
  const lineStagger = 0.14;
  const lineAnimDur = 0.48;

  // Headline lines land one-by-one smoothly
  params.headlineLines.forEach((line, idx) => {
    const file = path.join(params.workDir, `hl_${params.sceneIdx}_${idx}.txt`);
    fs.writeFileSync(file, line, 'utf8');
    const esc = escapeFfmpegFilterPath(file);
    const lineY = params.startY + idx * params.headlineLineH;
    const delay = startDelay + idx * lineStagger;
    const anim = getLineLandingAnimation({
      motion: params.textMotion,
      baseX: params.baseX,
      baseY: lineY,
      sceneIdx: params.sceneIdx,
      width: params.width,
      delay,
      duration: lineAnimDur,
    });
    filters.push(
      `drawtext=${params.boldFontOpt}textfile='${esc}':fontsize=${params.headlineSize}:fontcolor=white:x='${anim.x}':y='${anim.y}':alpha='${anim.alpha}'`
    );
  });

  const subStartY = params.startY + params.headlineLines.length * params.headlineLineH + params.blockGap;
  const subStartDelay = startDelay + params.headlineLines.length * lineStagger + 0.14;

  // Subheading lines land cleanly underneath with guaranteed spacing
  params.subtextLines.forEach((line, idx) => {
    const file = path.join(params.workDir, `sub_${params.sceneIdx}_${idx}.txt`);
    fs.writeFileSync(file, line, 'utf8');
    const esc = escapeFfmpegFilterPath(file);
    const lineY = subStartY + idx * params.subtextLineH;
    const delay = subStartDelay + idx * 0.12;
    const anim = getLineLandingAnimation({
      motion: params.textMotion,
      baseX: params.baseX,
      baseY: lineY,
      sceneIdx: params.sceneIdx,
      width: params.width,
      delay,
      duration: 0.45,
    });
    filters.push(
      `drawtext=${params.regFontOpt}textfile='${esc}':fontsize=${params.subtextSize}:fontcolor=${params.subtextColor || '0xE2E8F0'}:x='${anim.x}':y='${anim.y}':alpha='${anim.alpha}'`
    );
  });

  const afterSubY = subStartY + params.subtextLines.length * params.subtextLineH;
  const endTime =
    params.subtextLines.length > 0
      ? subStartDelay + (params.subtextLines.length - 1) * 0.12 + 0.45
      : startDelay + Math.max(0, params.headlineLines.length - 1) * lineStagger + lineAnimDur;

  return { filters, endTime, afterSubY };
}

function buildSceneOverlayFilters(params: {
  workDir: string;
  layout: LayoutMode;
  width: number;
  height: number;
  pad: number;
  primaryCol: string;
  secondaryCol: string;
  scrimOpacity: number;
  headlineText: string;
  subtextText: string;
  companyFile: string;
  ctaText?: string;
  websiteFile?: string;
  boldFontOpt: string;
  regFontOpt: string;
  headlineSize: number;
  subtextSize: number;
  brandBadgeSize: number;
  textMotion: TextMotion;
  sceneIdx: number;
  isLast: boolean;
  hasLogo: boolean;
  sceneDur: number;
}): string[] {
  const {
    workDir,
    layout,
    width,
    height,
    pad,
    primaryCol,
    secondaryCol,
    scrimOpacity,
    headlineText,
    subtextText,
    companyFile,
    ctaText,
    websiteFile,
    boldFontOpt,
    regFontOpt,
    headlineSize,
    subtextSize,
    brandBadgeSize,
    textMotion,
    sceneIdx,
    isLast,
    hasLogo,
    sceneDur,
  } = params;

  const escCompany = escapeFfmpegFilterPath(companyFile);
  const filters: string[] = [];

  // Dedicated animated branded Outro / CTA End-Card on final scene
  if (isLast && ctaText) {
    const safeMaxW = Math.round(width - pad * 3.2);
    const m = computeTextMetrics({
      headline: headlineText,
      subtext: subtextText,
      baseHeadlineSize: Math.round(headlineSize * 1.0),
      baseSubtextSize: subtextSize,
      maxTextWidth: safeMaxW,
      maxHeadlineLines: 2,
      maxSubtextLines: 2,
    });

    const ctaFontSize = Math.max(
      18,
      Math.min(
        Math.round(m.subtextSize * 0.96),
        Math.floor((width - pad * 4) / Math.max(10, ctaText.length * 0.56))
      )
    );
    const pillH = Math.round(ctaFontSize * 2.15);
    const pillW = Math.round(
      Math.min(width - pad * 3, Math.max(width * 0.36, ctaText.length * ctaFontSize * 0.58 + 56))
    );
    const pillX = Math.round((width - pillW) / 2);

    const webGap = websiteFile ? 14 + Math.round(brandBadgeSize * 1.1) : 0;
    const footerH = pillH + webGap;
    const minTopY = Math.round(height * (hasLogo ? 0.34 : 0.28));
    const maxBottomY = height - pad - 22;
    const neededH = 26 + m.totalTextH + 28 + footerH;
    const textStartY = Math.max(
      minTopY,
      Math.round((minTopY + maxBottomY - neededH) / 2) + 26
    );

    const accentW = Math.round(width * 0.14);
    const accentY = textStartY - 22;

    filters.push(
      `drawbox=x=0:y=0:w=${width}:h=${height}:color=${secondaryCol}@0.84:t=fill`,
      `drawbox=x=${pad}:y=${pad}:w=${width - pad * 2}:h=${height - pad * 2}:color=${primaryCol}@0.62:t=2`,
      `drawbox=x=${Math.round((width - accentW) / 2)}:y=${accentY}:w=${accentW}:h=5:color=${primaryCol}@1.0:t=fill`
    );

    const textBlock = buildStaggeredTextFilters({
      workDir,
      sceneIdx,
      headlineLines: m.headlineLines,
      subtextLines: m.subtextLines,
      headlineSize: m.headlineSize,
      subtextSize: m.subtextSize,
      headlineLineH: m.headlineLineH,
      subtextLineH: m.subtextLineH,
      blockGap: m.blockGap,
      baseX: '(w-text_w)/2',
      startY: textStartY,
      boldFontOpt,
      regFontOpt,
      textMotion: 'rise',
      width,
      initialDelay: 0.12,
    });
    filters.push(...textBlock.filters);

    const ctaY = Math.min(maxBottomY - footerH, textBlock.afterSubY + 26);
    const ctaFile = path.join(workDir, `cta_${sceneIdx}.txt`);
    fs.writeFileSync(ctaFile, ctaText, 'utf8');
    const escCta = escapeFfmpegFilterPath(ctaFile);
    const ctaDelay = Math.min(1.1, textBlock.endTime + 0.05).toFixed(2);
    const ctaAnim = getLineLandingAnimation({
      motion: 'rise',
      baseX: '(w-text_w)/2',
      baseY: ctaY + Math.round((pillH - ctaFontSize) / 2),
      sceneIdx,
      width,
      delay: Number(ctaDelay),
      duration: 0.38,
    });

    filters.push(
      `drawbox=x=${pillX}:y=${ctaY}:w=${pillW}:h=${pillH}:color=${primaryCol}@0.96:t=fill:enable='gte(t,${ctaDelay})'`,
      `drawtext=${boldFontOpt}textfile='${escCta}':fontsize=${ctaFontSize}:fontcolor=white:x='(w-text_w)/2':y='${ctaAnim.y}':alpha='${ctaAnim.alpha}'`
    );

    if (websiteFile) {
      const escWeb = escapeFfmpegFilterPath(websiteFile);
      const webDelay = (Number(ctaDelay) + 0.2).toFixed(2);
      filters.push(
        `drawtext=${regFontOpt}textfile='${escWeb}':fontsize=${Math.round(brandBadgeSize * 0.9)}:fontcolor=0xCBD5E1:x='(w-text_w)/2':y=${ctaY + pillH + 14}:alpha='if(lt(t,${webDelay}),0,min(1,(t-${webDelay})/0.35))'`
      );
    }

    if (!hasLogo) {
      filters.push(
        `drawtext=${boldFontOpt}textfile='${escCompany}':fontsize=${Math.round(brandBadgeSize * 1.15)}:fontcolor=white@0.95:x='(w-text_w)/2':y=${Math.round(height * 0.16)}:alpha='min(1,t/0.4)'`
      );
    }

    return filters;
  }

  // Style-specific non-repetitive layout compositions with auto-sized non-overlapping blocks
  switch (layout) {
    case 'letterbox_center': {
      const barH = Math.round(height * 0.1);
      const safeW = Math.round(width - pad * 3);
      const m = computeTextMetrics({
        headline: headlineText,
        subtext: subtextText,
        baseHeadlineSize: headlineSize,
        baseSubtextSize: subtextSize,
        maxTextWidth: safeW,
      });
      const textStartY = height - barH - 26 - m.totalTextH;
      const scrimTop = Math.max(Math.round(height * 0.42), textStartY - 48);
      filters.push(
        `drawbox=x=0:y=${scrimTop}:w=${width}:h=${height - scrimTop}:color=black@0.56:t=fill`,
        `drawbox=x=0:y=0:w=${width}:h=${barH}:color=black@0.96:t=fill`,
        `drawbox=x=0:y=${height - barH}:w=${width}:h=${barH}:color=black@0.96:t=fill`,
        `drawbox=x=${Math.round(width * 0.43)}:y=${textStartY - 18}:w=${Math.round(width * 0.14)}:h=4:color=${primaryCol}@1.0:t=fill`
      );
      const block = buildStaggeredTextFilters({
        workDir,
        sceneIdx,
        ...m,
        baseX: '(w-text_w)/2',
        startY: textStartY,
        boldFontOpt,
        regFontOpt,
        textMotion,
        width,
        subtextColor: '0xF1F5F9',
      });
      filters.push(...block.filters);
      break;
    }

    case 'pillar_left': {
      const panelW = Math.round(Math.min(width - pad * 2, width * 0.84));
      const innerPadX = 28;
      const innerPadY = 24;
      const safeW = panelW - innerPadX * 2 - 12;
      const m = computeTextMetrics({
        headline: headlineText,
        subtext: subtextText,
        baseHeadlineSize: headlineSize,
        baseSubtextSize: subtextSize,
        maxTextWidth: safeW,
      });
      const panelH = m.totalTextH + innerPadY * 2;
      const panelY = height - pad - 14 - panelH;
      const textX = pad + innerPadX + 8;
      const textStartY = panelY + innerPadY;
      filters.push(
        `drawbox=x=${pad}:y=${panelY}:w=${panelW}:h=${panelH}:color=${secondaryCol}@${scrimOpacity.toFixed(2)}:t=fill`,
        `drawbox=x=${pad}:y=${panelY}:w=8:h=${panelH}:color=${primaryCol}@1.0:t=fill`
      );
      const block = buildStaggeredTextFilters({
        workDir,
        sceneIdx,
        ...m,
        baseX: `${textX}`,
        startY: textStartY,
        boldFontOpt,
        regFontOpt,
        textMotion,
        width,
      });
      filters.push(...block.filters);
      break;
    }

    case 'glass_card': {
      const cardW = Math.round(width - pad * 2);
      const innerPadX = 32;
      const innerPadTop = 34;
      const innerPadBottom = 26;
      const safeW = cardW - innerPadX * 2;
      const m = computeTextMetrics({
        headline: headlineText,
        subtext: subtextText,
        baseHeadlineSize: headlineSize,
        baseSubtextSize: subtextSize,
        maxTextWidth: safeW,
      });
      const cardH = m.totalTextH + innerPadTop + innerPadBottom;
      const cardY = height - pad - 10 - cardH;
      const textX = pad + innerPadX;
      const textStartY = cardY + innerPadTop;
      filters.push(
        `drawbox=x=${pad}:y=${cardY}:w=${cardW}:h=${cardH}:color=${secondaryCol}@${scrimOpacity.toFixed(2)}:t=fill`,
        `drawbox=x=${pad}:y=${cardY}:w=${cardW}:h=${cardH}:color=white@0.22:t=2`,
        `drawbox=x=${textX}:y=${cardY + 18}:w=${Math.round(width * 0.1)}:h=6:color=${primaryCol}@1.0:t=fill`
      );
      const block = buildStaggeredTextFilters({
        workDir,
        sceneIdx,
        ...m,
        baseX: `${textX}`,
        startY: textStartY,
        boldFontOpt,
        regFontOpt,
        textMotion,
        width,
      });
      filters.push(...block.filters);
      break;
    }

    case 'luxury_frame': {
      const inset = Math.round(pad * 0.85);
      const safeW = Math.round(width - (inset + 34) * 2);
      const m = computeTextMetrics({
        headline: headlineText,
        subtext: subtextText,
        baseHeadlineSize: headlineSize,
        baseSubtextSize: subtextSize,
        maxTextWidth: safeW,
      });
      const textStartY = height - inset - 32 - m.totalTextH;
      const scrimTop = Math.max(Math.round(height * 0.42), textStartY - 50);
      filters.push(
        `drawbox=x=0:y=${scrimTop}:w=${width}:h=${height - scrimTop}:color=${secondaryCol}@${scrimOpacity.toFixed(2)}:t=fill`,
        `drawbox=x=${inset}:y=${inset}:w=${width - inset * 2}:h=${height - inset * 2}:color=white@0.35:t=2`,
        `drawbox=x=${inset + 8}:y=${inset + 8}:w=${width - (inset + 8) * 2}:h=${height - (inset + 8) * 2}:color=${primaryCol}@0.65:t=1`,
        `drawbox=x=${Math.round(width * 0.36)}:y=${textStartY - 20}:w=${Math.round(width * 0.28)}:h=2:color=white@0.75:t=fill`
      );
      const block = buildStaggeredTextFilters({
        workDir,
        sceneIdx,
        ...m,
        baseX: '(w-text_w)/2',
        startY: textStartY,
        boldFontOpt,
        regFontOpt,
        textMotion,
        width,
      });
      filters.push(...block.filters);
      break;
    }

    case 'clean_scrim': {
      const safeW = Math.round(width - pad * 2 - 28);
      const m = computeTextMetrics({
        headline: headlineText,
        subtext: subtextText,
        baseHeadlineSize: headlineSize,
        baseSubtextSize: subtextSize,
        maxTextWidth: safeW,
      });
      const textStartY = height - pad - 22 - m.totalTextH;
      const scrimTop = Math.max(Math.round(height * 0.48), textStartY - 34);
      filters.push(
        `drawbox=x=0:y=${scrimTop}:w=${width}:h=${height - scrimTop}:color=${secondaryCol}@${scrimOpacity.toFixed(2)}:t=fill`,
        `drawbox=x=${pad}:y=${textStartY + 2}:w=5:h=${Math.max(36, m.totalTextH - 4)}:color=${primaryCol}@1.0:t=fill`
      );
      const block = buildStaggeredTextFilters({
        workDir,
        sceneIdx,
        ...m,
        baseX: `${pad + 18}`,
        startY: textStartY,
        boldFontOpt,
        regFontOpt,
        textMotion,
        width,
        subtextColor: '0xF1F5F9',
      });
      filters.push(...block.filters);
      break;
    }

    case 'kinetic_split':
    default: {
      const innerPadY = 26;
      const safeW = Math.round(width - pad * 3);
      const m = computeTextMetrics({
        headline: headlineText,
        subtext: subtextText,
        baseHeadlineSize: headlineSize,
        baseSubtextSize: subtextSize,
        maxTextWidth: safeW,
      });
      const bandH = m.totalTextH + innerPadY * 2;
      const bandY = sceneIdx % 2 === 0
        ? Math.min(height - pad - bandH, Math.round(height * 0.62))
        : Math.max(pad + 54, Math.round(height * 0.32));
      const textStartY = bandY + innerPadY;
      filters.push(
        `drawbox=x=0:y=${bandY}:w=${width}:h=${bandH}:color=${secondaryCol}@${scrimOpacity.toFixed(2)}:t=fill`,
        `drawbox=x=0:y=${bandY}:w=${width}:h=7:color=${primaryCol}@1.0:t=fill`,
        `drawbox=x=0:y=${bandY + bandH - 5}:w=${width}:h=5:color=${primaryCol}@0.9:t=fill`
      );
      const block = buildStaggeredTextFilters({
        workDir,
        sceneIdx,
        ...m,
        baseX: '(w-text_w)/2',
        startY: textStartY,
        boldFontOpt,
        regFontOpt,
        textMotion,
        width,
        subtextColor: '0xF8FAFC',
      });
      filters.push(...block.filters);
      break;
    }
  }

  // Brand badge when no uploaded logo image exists
  if (!hasLogo) {
    const topOffset = layout === 'letterbox_center' ? Math.round(height * 0.1) + 14 : pad;
    filters.push(
      `drawtext=${boldFontOpt}textfile='${escCompany}':fontsize=${brandBadgeSize}:fontcolor=white@0.95:x=${pad}:y=${topOffset}:box=1:boxcolor=${secondaryCol}@0.7:boxborderw=10:alpha='min(1,t/0.35)'`
    );
  }

  if (sceneDur > 0 && sceneIdx === 0) {
    filters.push(`fade=t=in:st=0:d=0.35`);
  }

  return filters;
}

export interface RenderVideoInput {
  workDir: string;
  outputPath: string;
  thumbnailPath: string;
  scenes: IStoryboardScene[];
  assets: FetchedMediaAsset[];
  duration: VideoDuration;
  aspectRatio: AspectRatio;
  style: VideoStyle;
  companyName: string;
  companyWebsite?: string;
  callToAction: string;
  primaryColor: string;
  secondaryColor: string;
  font: BrandFont;
  logoPosition: LogoPosition;
  logoFilePath?: string;
  musicMood: MusicMood;
  voiceoverFilePath?: string;
  isCancelled?: () => boolean;
  onProgress?: (pct: number, stage: string) => Promise<void> | void;
}

export async function renderVideoWithFfmpeg(input: RenderVideoInput): Promise<{ fileSizeBytes: number }> {
  const { width, height } = getDimensions(input.aspectRatio);
  const fps = 30;
  const preset = STYLE_PRESETS[input.style] || STYLE_PRESETS.Modern;

  const fonts = FONT_CANDIDATES[input.font] || FONT_CANDIDATES['Modern Sans'];
  const boldFont =
    resolveFontFile(fonts.bold) ||
    resolveFontFile(FONT_CANDIDATES['Modern Sans'].bold) ||
    resolveFontFile([BUNDLED_BOLD, BUNDLED_REGULAR]);
  const regFont =
    resolveFontFile(fonts.regular) ||
    resolveFontFile(FONT_CANDIDATES['Modern Sans'].regular) ||
    resolveFontFile([BUNDLED_REGULAR, BUNDLED_BOLD]);
  const boldFontOpt = boldFont ? `fontfile='${escapeFfmpegFilterPath(boldFont)}':` : '';
  const regFontOpt = regFont ? `fontfile='${escapeFfmpegFilterPath(regFont)}':` : '';

  const primaryCol = safeHexToFfmpegColor(input.primaryColor, '#1E40AF');
  const secondaryCol = safeHexToFfmpegColor(input.secondaryColor, '#0F172A');

  const sceneCount = input.scenes.length;
  const sceneDurations = input.scenes.map((s) => Math.max(3, Math.round(s.durationSeconds)));
  const minSceneDur = Math.min(...sceneDurations);
  const transDur =
    sceneCount > 1 ? Math.min(preset.transitionDuration, Math.max(0.25, minSceneDur * 0.25)) : 0;

  const headlineSize = Math.round(
    Math.min(width, height) * (input.aspectRatio === '9:16' ? 0.068 : 0.062) * preset.headlineScale
  );
  const subtextSize = Math.round(headlineSize * 0.45);
  const brandBadgeSize = Math.round(subtextSize * 0.85);
  const maxHeadlineChars = input.aspectRatio === '9:16' ? 17 : input.aspectRatio === '1:1' ? 21 : 26;
  const maxSubtextChars = input.aspectRatio === '9:16' ? 26 : input.aspectRatio === '1:1' ? 34 : 46;
  const pad = Math.round(Math.min(width, height) * 0.055);
  const hasLogo = Boolean(input.logoFilePath && fs.existsSync(input.logoFilePath));
  const logoMaxW = Math.round(Math.min(width, height) * 0.16);
  const topLogoOffset = preset.layout === 'letterbox_center' ? Math.round(height * 0.11) : 0;

  const scenePaths: string[] = [];

  for (let i = 0; i < sceneCount; i++) {
    if (input.isCancelled?.()) {
      throw new Error('RENDER_CANCELLED');
    }
    const scene = input.scenes[i];
    const asset = input.assets[i];
    const baseDur = sceneDurations[i];
    const isLast = i === sceneCount - 1;
    // Pad non-final clips by transitionDuration so xfade keeps exact target duration
    const clipDur = isLast ? baseDur : Number((baseDur + transDur).toFixed(2));
    const outScenePath = path.join(input.workDir, `scene_out_${i}.mp4`);

    if (input.onProgress) {
      const pct = 45 + Math.round((i / sceneCount) * 32);
      await input.onProgress(pct, `Rendering scene ${i + 1} of ${sceneCount} (${input.style})`);
    }

    const sceneHeadlineMult = Math.max(0.6, Math.min(1.8, Number(scene.headlineScale) || 1));
    const sceneHeadlineSize = Math.round(headlineSize * sceneHeadlineMult);
    const sceneSubtextSize = Math.round(subtextSize * Math.max(0.85, Math.min(1.25, sceneHeadlineMult * 0.9 + 0.1)));

    const companyFile = path.join(input.workDir, `company_${i}.txt`);
    const ctaText = isLast ? (input.callToAction || `Learn more at ${input.companyName}`).slice(0, 42) : undefined;
    const websiteText = (input.companyWebsite || '').replace(/^https?:\/\//i, '').replace(/\/$/, '').slice(0, 48);
    const websiteFile = isLast && websiteText ? path.join(input.workDir, `website_${i}.txt`) : undefined;

    fs.writeFileSync(companyFile, input.companyName.slice(0, 48), 'utf8');
    if (websiteFile) {
      fs.writeFileSync(websiteFile, websiteText, 'utf8');
    }

    const overlayFilters = buildSceneOverlayFilters({
      workDir: input.workDir,
      layout: preset.layout,
      width,
      height,
      pad,
      primaryCol,
      secondaryCol,
      scrimOpacity: preset.scrimOpacity,
      headlineText: scene.headline,
      subtextText: scene.subtext,
      companyFile,
      ctaText,
      websiteFile,
      boldFontOpt,
      regFontOpt,
      headlineSize: sceneHeadlineSize,
      subtextSize: sceneSubtextSize,
      brandBadgeSize,
      textMotion: preset.textMotion,
      sceneIdx: i,
      isLast,
      hasLogo,
      sceneDur: clipDur,
    });

    const gradeChain = [preset.colorGrade];
    if (preset.vignette) {
      gradeChain.push('vignette=PI/4');
    }

    const logoCoords = isLast
      ? { x: `(W-w)/2`, y: `${Math.round(height * 0.11)}` }
      : getLogoOverlayCoords(input.logoPosition, pad, topLogoOffset);

    const args: string[] = ['-y'];
    const totalFrames = Math.ceil(clipDur * fps);

    if (asset && asset.type === 'video' && fs.existsSync(asset.localPath)) {
      args.push('-stream_loop', '-1', '-i', asset.localPath);
      const baseChain = [
        `scale=${width}:${height}:force_original_aspect_ratio=increase`,
        `crop=${width}:${height}`,
        ...gradeChain,
        ...overlayFilters,
        `fps=${fps}`,
        `setsar=1`,
        `settb=AVTB`,
      ].join(',');

      if (hasLogo && input.logoFilePath) {
        args.push('-i', input.logoFilePath);
        const complex = `[0:v]${baseChain}[base];[1:v]scale=${logoMaxW}:-1[logo];[base][logo]overlay=${logoCoords.x}:${logoCoords.y}[v]`;
        args.push('-filter_complex', complex, '-map', '[v]');
      } else {
        args.push('-vf', baseChain);
      }
    } else if (asset && asset.localPath && fs.existsSync(asset.localPath)) {
      const motion = preset.motions[i % preset.motions.length];
      const kenBurns = buildZoompanFilter(
        motion,
        width,
        height,
        totalFrames,
        fps,
        input.style === 'Dynamic'
      );
      args.push('-loop', '1', '-t', String(clipDur), '-i', asset.localPath);
      const baseChain = [
        kenBurns,
        ...gradeChain,
        ...overlayFilters,
        `fps=${fps}`,
        `setsar=1`,
        `settb=AVTB`,
      ].join(',');

      if (hasLogo && input.logoFilePath) {
        args.push('-i', input.logoFilePath);
        const complex = `[0:v]${baseChain}[base];[1:v]scale=${logoMaxW}:-1[logo];[base][logo]overlay=${logoCoords.x}:${logoCoords.y}[v]`;
        args.push('-filter_complex', complex, '-map', '[v]');
      } else {
        args.push('-vf', baseChain);
      }
    } else {
      args.push('-f', 'lavfi', '-i', `color=c=${secondaryCol}:s=${width}x${height}:d=${clipDur}:r=${fps}`);
      args.push('-vf', [...overlayFilters, `fps=${fps}`, `setsar=1`, `settb=AVTB`].join(','));
    }

    args.push(
      '-t',
      String(clipDur),
      '-r',
      String(fps),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-an',
      outScenePath
    );

    await runFfmpeg(args);
    scenePaths.push(outScenePath);
  }

  if (input.onProgress) {
    await input.onProgress(80, 'Applying animated scene transitions');
  }

  const mergedVideoPath = path.join(input.workDir, 'merged_video.mp4');
  const totalTargetDur = sceneDurations.reduce((acc, d) => acc + d, 0);

  if (scenePaths.length === 1) {
    fs.copyFileSync(scenePaths[0], mergedVideoPath);
  } else {
    const mergeArgs: string[] = ['-y'];
    for (const p of scenePaths) {
      mergeArgs.push('-i', p);
    }

    const filterParts: string[] = [];
    for (let i = 0; i < scenePaths.length; i++) {
      filterParts.push(`[${i}:v]format=yuv420p,fps=${fps},setsar=1,settb=AVTB[s${i}]`);
    }

    let prevLabel = 's0';
    let runningOffset = 0;
    for (let i = 0; i < scenePaths.length - 1; i++) {
      runningOffset += sceneDurations[i];
      const transition = preset.transitions[i % preset.transitions.length];
      const outLabel = i === scenePaths.length - 2 ? 'xfout' : `x${i}`;
      filterParts.push(
        `[${prevLabel}][s${i + 1}]xfade=transition=${transition}:duration=${transDur.toFixed(2)}:offset=${runningOffset.toFixed(2)}[${outLabel}]`
      );
      prevLabel = outLabel;
    }

    // Add animated timeline progress bar at bottom edge across the full ad
    if (preset.showProgressBar) {
      const barH = Math.max(4, Math.round(height * 0.008));
      mergeArgs.push('-f', 'lavfi', '-i', `color=c=${primaryCol}:s=${width}x${barH}:d=${totalTargetDur}:r=${fps}`);
      const barInputIdx = scenePaths.length;
      filterParts.push(
        `[${prevLabel}][${barInputIdx}:v]overlay=x='-w+(w*(t/${totalTargetDur.toFixed(2)}))':y=H-h:shortest=1[vout]`
      );
      prevLabel = 'vout';
    }

    mergeArgs.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      `[${prevLabel}]`,
      '-t',
      String(totalTargetDur),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '22',
      '-pix_fmt',
      'yuv420p',
      '-an',
      mergedVideoPath
    );

    await runFfmpeg(mergeArgs);
  }

  if (input.onProgress) {
    await input.onProgress(90, 'Mixing voiceover and soundtrack');
  }

  const hasMusic = input.musicMood !== 'None';
  const hasVoice = Boolean(input.voiceoverFilePath && fs.existsSync(input.voiceoverFilePath));
  const targetDuration = String(totalTargetDur);

  if (hasVoice && hasMusic && input.voiceoverFilePath) {
    const musicExpr = getAmbientAudioExpression(input.musicMood);
    await runFfmpeg([
      '-y',
      '-i',
      mergedVideoPath,
      '-i',
      input.voiceoverFilePath,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${musicExpr}:s=44100:d=${targetDuration}`,
      '-filter_complex',
      `[1:a]aresample=44100,volume=1.0,apad[vo];[2:a]volume=0.22,afade=t=in:st=0:d=1.0,afade=t=out:st=${Math.max(1, totalTargetDur - 1.8)}:d=1.8[bg];[vo][bg]amix=inputs=2:duration=shortest:dropout_transition=2[aout]`,
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-t',
      targetDuration,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      input.outputPath,
    ]);
  } else if (hasVoice && input.voiceoverFilePath) {
    await runFfmpeg([
      '-y',
      '-i',
      mergedVideoPath,
      '-i',
      input.voiceoverFilePath,
      '-filter_complex',
      `[1:a]aresample=44100,volume=1.0,apad[aout]`,
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-t',
      targetDuration,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      input.outputPath,
    ]);
  } else if (hasMusic) {
    const musicExpr = getAmbientAudioExpression(input.musicMood);
    await runFfmpeg([
      '-y',
      '-i',
      mergedVideoPath,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${musicExpr}:s=44100:d=${targetDuration}`,
      '-filter_complex',
      `[1:a]volume=0.5,afade=t=in:st=0:d=1.0,afade=t=out:st=${Math.max(1, totalTargetDur - 1.8)}:d=1.8[aout]`,
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-t',
      targetDuration,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      input.outputPath,
    ]);
  } else {
    await runFfmpeg([
      '-y',
      '-i',
      mergedVideoPath,
      '-c:v',
      'copy',
      '-movflags',
      '+faststart',
      input.outputPath,
    ]);
  }

  await runFfmpeg([
    '-y',
    '-ss',
    '1.2',
    '-i',
    input.outputPath,
    '-vframes',
    '1',
    '-q:v',
    '3',
    input.thumbnailPath,
  ]).catch(() => {
    // Non-fatal thumbnail error
  });

  const stats = fs.statSync(input.outputPath);
  return { fileSizeBytes: stats.size };
}
