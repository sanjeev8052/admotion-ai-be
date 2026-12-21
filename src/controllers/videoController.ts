import fs from 'fs';
import path from 'path';
import os from 'os';
import type { Response } from 'express';
import { CompanyRepo, VideoRepo } from '../services/storage.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import type {
  AspectRatio,
  BrandFont,
  IBrandingConfig,
  IStoryboardScene,
  IVideoProject,
  LogoPosition,
  MusicMood,
  VideoCategory,
  VideoDuration,
  VideoStyle,
} from '../types/models.js';
import { generateStoryboardWithAI, synthesizeVoiceoverWav } from '../services/geminiService.js';
import { fetchSceneMediaAssets, getPublicAssetUrlForLocalPath } from '../services/pixabayService.js';
import { renderVideoWithFfmpeg } from '../services/ffmpegService.js';
import { LOGOS_DIR } from './companyController.js';

export const RENDERS_DIR = process.env.RENDERS_DIR?.trim()
  ? path.resolve(process.env.RENDERS_DIR.trim())
  : path.resolve(process.cwd(), 'renders');

const ALLOWED_CATEGORIES: VideoCategory[] = [
  'Hiring advertisement',
  'Company promotion',
  'Product promotion',
  'Service promotion',
  'Brand awareness',
];
const ALLOWED_STYLES: VideoStyle[] = ['Cinematic', 'Corporate', 'Modern', 'Luxury', 'Minimal', 'Dynamic'];
const ALLOWED_DURATIONS: VideoDuration[] = [15, 30, 60];
const ALLOWED_ASPECTS: AspectRatio[] = ['9:16', '16:9', '1:1'];
const ALLOWED_MOODS: MusicMood[] = [
  'Ambient Corporate',
  'Minimal Pulse',
  'Warm Cinematic',
  'Dynamic Electronic',
  'None',
];
const ALLOWED_FONTS: BrandFont[] = ['Modern Sans', 'Editorial Serif', 'Condensed Display', 'Technical Mono'];
const ALLOWED_POSITIONS: LogoPosition[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function ensureRendersDir(): void {
  if (!fs.existsSync(RENDERS_DIR)) {
    fs.mkdirSync(RENDERS_DIR, { recursive: true });
  }
}

function resolveLogoDiskPath(logoUrl: string): string | undefined {
  if (!logoUrl || !logoUrl.startsWith('/uploads/logos/')) return undefined;
  const filename = path.basename(logoUrl);
  const full = path.resolve(LOGOS_DIR, filename);
  if (!full.startsWith(LOGOS_DIR + path.sep)) return undefined;
  return fs.existsSync(full) ? full : undefined;
}

function buildFallbackStoryboard(params: {
  companyName: string;
  industry: string;
  category: VideoCategory;
  duration: VideoDuration;
  prompt: string;
}): { title: string; callToAction: string; voiceoverScript: string; scenes: IStoryboardScene[] } {
  const count = params.duration === 15 ? 3 : params.duration === 30 ? 4 : 6;
  const durEach = Math.floor(params.duration / count);
  const remainder = params.duration - durEach * count;
  const briefSnippet = params.prompt.trim().slice(0, 80) || `Discover ${params.companyName}`;

  const presets: Array<{ h: string; s: string; q: string }> =
    params.category === 'Hiring advertisement'
      ? [
          { h: `Build with ${params.companyName}`, s: 'Open roles across product & engineering', q: 'modern office team' },
          { h: 'Work on meaningful problems', s: briefSnippet, q: 'software developer laptop' },
          { h: 'Flexible culture & ownership', s: `Leading teams in ${params.industry}`, q: 'creative workspace meeting' },
          { h: 'Ready for your next chapter?', s: 'Apply directly with our hiring team', q: 'city skyline dusk' },
          { h: 'Mentor and grow together', s: 'Quarterly offsites and learning budgets', q: 'business team discussion' },
          { h: 'Join our team today', s: 'Careers open globally', q: 'modern office architecture' },
        ]
      : [
          { h: params.companyName, s: `${params.category} · ${params.industry}`, q: 'city architecture dusk' },
          { h: 'Designed for modern teams', s: briefSnippet, q: 'minimal product studio' },
          { h: 'Trusted results at scale', s: 'Built for reliability and clarity', q: 'business strategy meeting' },
          { h: 'Start with us today', s: 'Schedule your personal walkthrough', q: 'glass office twilight' },
          { h: 'Engineered with precision', s: 'Quality across every detail', q: 'technology close up' },
          { h: 'See what comes next', s: `Connect with ${params.companyName}`, q: 'aerial city golden hour' },
        ];

  const scenes: IStoryboardScene[] = Array.from({ length: count }).map((_, i) => {
    const p = presets[i % presets.length];
    return {
      index: i + 1,
      headline: p.h,
      subtext: p.s,
      voiceoverLine: `${p.h}. ${p.s}.`,
      visualQuery: p.q,
      durationSeconds: i === count - 1 ? durEach + remainder : durEach,
    };
  });

  const cta = params.category === 'Hiring advertisement' ? 'Apply now at our careers page' : `Learn more at ${params.companyName}`;
  return {
    title: `${params.companyName} — ${params.category}`,
    callToAction: cta,
    voiceoverScript: scenes.map((s) => s.voiceoverLine).join(' '),
    scenes,
  };
}

function sanitizeScenes(raw: unknown, duration: VideoDuration): IStoryboardScene[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const cleaned = raw.slice(0, 8).map((item, idx) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    return {
      index: idx + 1,
      headline: typeof obj.headline === 'string' && obj.headline.trim() ? obj.headline.trim().slice(0, 120) : `Scene ${idx + 1}`,
      subtext: typeof obj.subtext === 'string' ? obj.subtext.trim().slice(0, 200) : '',
      voiceoverLine: typeof obj.voiceoverLine === 'string' ? obj.voiceoverLine.trim().slice(0, 480) : '',
      visualQuery: typeof obj.visualQuery === 'string' ? obj.visualQuery.trim().slice(0, 120) : 'modern office',
      durationSeconds: Math.max(3, Math.round(Number(obj.durationSeconds) || Math.round(duration / raw.length))),
    };
  });

  const total = cleaned.reduce((acc, s) => acc + s.durationSeconds, 0);
  if (total !== duration) {
    cleaned[cleaned.length - 1].durationSeconds = Math.max(
      3,
      cleaned[cleaned.length - 1].durationSeconds + (duration - total)
    );
  }
  return cleaned;
}

function sanitizeBranding(raw: unknown, fallback: IBrandingConfig): IBrandingConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    primaryColor:
      typeof obj.primaryColor === 'string' && HEX_COLOR_RE.test(obj.primaryColor)
        ? obj.primaryColor
        : fallback.primaryColor,
    secondaryColor:
      typeof obj.secondaryColor === 'string' && HEX_COLOR_RE.test(obj.secondaryColor)
        ? obj.secondaryColor
        : fallback.secondaryColor,
    font:
      typeof obj.font === 'string' && ALLOWED_FONTS.includes(obj.font as BrandFont)
        ? (obj.font as BrandFont)
        : fallback.font,
    logoPosition:
      typeof obj.logoPosition === 'string' && ALLOWED_POSITIONS.includes(obj.logoPosition as LogoPosition)
        ? (obj.logoPosition as LogoPosition)
        : fallback.logoPosition,
  };
}

async function runAsyncRenderJob(project: IVideoProject): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'admotion-'));
  ensureRendersDir();

  try {
    let scenes = project.scenes;
    let voiceoverScript = project.voiceoverScript;
    let callToAction = project.callToAction;
    let title = project.title;

    const company = project.companyId
      ? await CompanyRepo.findByIdAndOwner(project.companyId, project.ownerId)
      : null;

    if (!scenes || scenes.length === 0) {
      await VideoRepo.updateById(project.id, {
        status: 'scripting',
        progress: 12,
        progressStage: 'Writing script and scene storyboard',
      });

      try {
        const aiBoard = await generateStoryboardWithAI({
          companyName: project.companyName,
          companyDescription: company?.description || '',
          industry: company?.industry || 'Business',
          category: project.category,
          style: project.style,
          duration: project.duration,
          prompt: project.prompt,
        });
        scenes = aiBoard.scenes;
        voiceoverScript = aiBoard.voiceoverScript;
        callToAction = callToAction || aiBoard.callToAction;
        title = title || aiBoard.title;
      } catch {
        const fallback = buildFallbackStoryboard({
          companyName: project.companyName,
          industry: company?.industry || 'Business',
          category: project.category,
          duration: project.duration,
          prompt: project.prompt,
        });
        scenes = fallback.scenes;
        voiceoverScript = fallback.voiceoverScript;
        callToAction = callToAction || fallback.callToAction;
      }

      await VideoRepo.updateById(project.id, {
        title,
        callToAction,
        voiceoverScript,
        scenes,
        progress: 24,
        progressStage: 'Selecting Pixabay stock footage for scenes',
      });
    }

    await VideoRepo.updateById(project.id, {
      status: 'fetching_media',
      progress: 28,
      progressStage: 'Fetching scene footage from Pixabay',
    });

    const { assets, usedPixabay } = await fetchSceneMediaAssets({
      scenes,
      category: project.category,
      style: project.style,
      aspectRatio: project.aspectRatio,
      industry: company?.industry,
      workDir,
    });

    const scenesWithMedia = scenes.map((s, idx) => ({
      ...s,
      mediaUrl: assets[idx]?.sourceUrl || getPublicAssetUrlForLocalPath(assets[idx]?.localPath || ''),
    }));

    let voiceoverFilePath: string | undefined;
    let voiceoverUrl = '';
    if (project.voiceoverEnabled && voiceoverScript.trim()) {
      await VideoRepo.updateById(project.id, {
        status: 'synthesizing_audio',
        progress: 38,
        progressStage: 'Generating voiceover narration track',
        scenes: scenesWithMedia,
      });

      try {
        const wavBuffer = await synthesizeVoiceoverWav({
          script: voiceoverScript,
          voiceName: project.voiceName,
          style: project.style,
        });
        if (wavBuffer && wavBuffer.length > 200) {
          const voFilename = `${project.id}_voiceover.wav`;
          const voPath = path.resolve(RENDERS_DIR, voFilename);
          if (voPath.startsWith(RENDERS_DIR + path.sep)) {
            fs.writeFileSync(voPath, wavBuffer);
            voiceoverFilePath = voPath;
            voiceoverUrl = `/api/videos/${project.id}/voiceover`;
          }
        }
      } catch (voErr) {
        console.warn('[Render] Voiceover generation skipped:', voErr instanceof Error ? voErr.message : voErr);
      }
    }

    await VideoRepo.updateById(project.id, {
      status: 'rendering',
      progress: 44,
      progressStage: 'Rendering scenes with FFmpeg',
      voiceoverUrl,
      scenes: scenesWithMedia,
    });

    const outVideoFilename = `${project.id}.mp4`;
    const outThumbFilename = `${project.id}.jpg`;
    const outVideoPath = path.resolve(RENDERS_DIR, outVideoFilename);
    const outThumbPath = path.resolve(RENDERS_DIR, outThumbFilename);

    if (!outVideoPath.startsWith(RENDERS_DIR + path.sep) || !outThumbPath.startsWith(RENDERS_DIR + path.sep)) {
      throw new Error('Invalid render output path.');
    }

    const logoDiskPath = resolveLogoDiskPath(project.companyLogoUrl);

    const { fileSizeBytes } = await renderVideoWithFfmpeg({
      workDir,
      outputPath: outVideoPath,
      thumbnailPath: outThumbPath,
      scenes: scenesWithMedia,
      assets,
      duration: project.duration,
      aspectRatio: project.aspectRatio,
      style: project.style,
      companyName: project.companyName,
      companyWebsite: company?.website || '',
      callToAction,
      primaryColor: project.branding.primaryColor,
      secondaryColor: project.branding.secondaryColor,
      font: project.branding.font,
      logoPosition: project.branding.logoPosition,
      logoFilePath: logoDiskPath,
      musicMood: project.musicMood,
      voiceoverFilePath,
      onProgress: async (pct, stage) => {
        await VideoRepo.updateById(project.id, { progress: pct, progressStage: stage });
      },
    });

    const thumbExists = fs.existsSync(outThumbPath);
    const fallbackThumb = scenesWithMedia[0]?.mediaUrl || '';

    await VideoRepo.updateById(project.id, {
      status: 'completed',
      progress: 100,
      progressStage: 'Ready to preview and download',
      outputUrl: `/api/videos/${project.id}/stream`,
      thumbnailUrl: thumbExists ? `/api/videos/${project.id}/thumbnail` : fallbackThumb,
      renderSource: usedPixabay ? 'pixabay_ffmpeg' : 'studio_ffmpeg',
      fileSizeBytes,
      errorMessage: '',
    });
  } catch (err) {
    console.error(`[Render] Job ${project.id} failed:`, err);
    await VideoRepo.updateById(project.id, {
      status: 'failed',
      progress: 0,
      progressStage: 'Render failed',
      errorMessage: err instanceof Error ? err.message.slice(0, 400) : 'Unexpected rendering error.',
    });
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  }
}

export async function listProjects(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projects = await VideoRepo.listByOwner(req.auth!.userId);
    res.json({ projects });
  } catch (err) {
    console.error('[Video] list error:', err);
    res.status(500).json({ error: 'Unable to load video projects.' });
  }
}

export async function getProject(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const project = await VideoRepo.findByIdAndOwner(String(req.params.id || ''), req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Video project not found.' });
      return;
    }
    res.json({ project });
  } catch (err) {
    console.error('[Video] get error:', err);
    res.status(500).json({ error: 'Unable to load video project.' });
  }
}

export async function previewScript(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const companyId = typeof req.body?.companyId === 'string' ? req.body.companyId : '';
    const company = await CompanyRepo.findByIdAndOwner(companyId, req.auth!.userId);
    if (!company) {
      res.status(404).json({ error: 'Please select a valid company profile.' });
      return;
    }

    const category = ALLOWED_CATEGORIES.includes(req.body?.category)
      ? (req.body.category as VideoCategory)
      : 'Company promotion';
    const style = ALLOWED_STYLES.includes(req.body?.style)
      ? (req.body.style as VideoStyle)
      : 'Modern';
    const durationNum = Number(req.body?.duration) as VideoDuration;
    const duration: VideoDuration = ALLOWED_DURATIONS.includes(durationNum) ? durationNum : 15;
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 2000) : '';

    if (prompt.length < 10) {
      res.status(400).json({ error: 'Please describe your video idea (at least 10 characters).' });
      return;
    }

    const storyboard = await generateStoryboardWithAI({
      companyName: company.name,
      companyDescription: company.description,
      industry: company.industry,
      category,
      style,
      duration,
      prompt,
    });

    res.json({ storyboard });
  } catch (err) {
    console.error('[Video] previewScript error:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to generate script right now.',
    });
  }
}

export async function createAndRenderProject(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const companyId = typeof req.body?.companyId === 'string' ? req.body.companyId : '';
    const company = await CompanyRepo.findByIdAndOwner(companyId, req.auth!.userId);
    if (!company) {
      res.status(404).json({ error: 'Please select a valid company profile first.' });
      return;
    }

    const category = ALLOWED_CATEGORIES.includes(req.body?.category)
      ? (req.body.category as VideoCategory)
      : 'Company promotion';
    const style = ALLOWED_STYLES.includes(req.body?.style)
      ? (req.body.style as VideoStyle)
      : 'Modern';
    const durationNum = Number(req.body?.duration) as VideoDuration;
    const duration: VideoDuration = ALLOWED_DURATIONS.includes(durationNum) ? durationNum : 15;
    const aspectRatio = ALLOWED_ASPECTS.includes(req.body?.aspectRatio)
      ? (req.body.aspectRatio as AspectRatio)
      : '16:9';
    const musicMood = ALLOWED_MOODS.includes(req.body?.musicMood)
      ? (req.body.musicMood as MusicMood)
      : 'Ambient Corporate';

    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 2000) : '';
    if (prompt.length < 8) {
      res.status(400).json({ error: 'Please enter a video description prompt (at least 8 characters).' });
      return;
    }

    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 140)
        : `${company.name} — ${category}`;
    const callToAction =
      typeof req.body?.callToAction === 'string' && req.body.callToAction.trim()
        ? req.body.callToAction.trim().slice(0, 100)
        : `Learn more at ${company.name}`;
    const voiceoverEnabled = req.body?.voiceoverEnabled !== false;
    const voiceName = typeof req.body?.voiceName === 'string' ? req.body.voiceName.slice(0, 40) : 'Kore';
    const voiceoverScript =
      typeof req.body?.voiceoverScript === 'string' ? req.body.voiceoverScript.trim().slice(0, 2400) : '';
    const branding = sanitizeBranding(req.body?.branding, company.branding);
    const customScenes = sanitizeScenes(req.body?.scenes, duration);

    const project = await VideoRepo.create({
      ownerId: req.auth!.userId,
      companyId: company.id,
      companyName: company.name,
      companyLogoUrl: company.logoUrl,
      title,
      category,
      style,
      branding,
      prompt,
      callToAction,
      duration,
      aspectRatio,
      musicMood,
      voiceoverEnabled,
      voiceName,
      status: 'queued',
      progress: 5,
      progressStage: 'Queued for asynchronous rendering',
      voiceoverScript,
      scenes: customScenes || [],
      outputUrl: '',
      thumbnailUrl: '',
      voiceoverUrl: '',
      renderSource: 'studio_ffmpeg',
      fileSizeBytes: 0,
      errorMessage: '',
    });

    res.status(202).json({ project });

    setImmediate(() => {
      void runAsyncRenderJob(project);
    });
  } catch (err) {
    console.error('[Video] create error:', err);
    res.status(500).json({ error: 'Unable to queue video render.' });
  }
}

const ACTIVE_RENDER_STATUSES = new Set([
  'queued',
  'scripting',
  'fetching_media',
  'synthesizing_audio',
  'rendering',
]);

export async function retryRender(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const project = await VideoRepo.findByIdAndOwner(String(req.params.id || ''), req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Video project not found.' });
      return;
    }
    if (ACTIVE_RENDER_STATUSES.has(project.status)) {
      res.status(409).json({ error: 'This video is already rendering.' });
      return;
    }

    const updated = await VideoRepo.updateById(project.id, {
      status: 'queued',
      progress: 5,
      progressStage: 'Re-queued for rendering',
      errorMessage: '',
    });

    res.status(202).json({ project: updated });
    if (updated) {
      setImmediate(() => {
        void runAsyncRenderJob(updated);
      });
    }
  } catch (err) {
    console.error('[Video] retry error:', err);
    res.status(500).json({ error: 'Unable to retry video render.' });
  }
}

export async function regenerateProject(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const project = await VideoRepo.findByIdAndOwner(String(req.params.id || ''), req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Video project not found.' });
      return;
    }
    if (ACTIVE_RENDER_STATUSES.has(project.status)) {
      res.status(409).json({ error: 'This video is already rendering.' });
      return;
    }

    const regenerateScript = req.body?.regenerateScript !== false;
    const style = ALLOWED_STYLES.includes(req.body?.style)
      ? (req.body.style as VideoStyle)
      : project.style;
    const aspectRatio = ALLOWED_ASPECTS.includes(req.body?.aspectRatio)
      ? (req.body.aspectRatio as AspectRatio)
      : project.aspectRatio;
    const musicMood = ALLOWED_MOODS.includes(req.body?.musicMood)
      ? (req.body.musicMood as MusicMood)
      : project.musicMood;

    // Remove previous voiceover file when regenerating so stale narration is not reused
    const oldVoPath = path.resolve(RENDERS_DIR, `${project.id}_voiceover.wav`);
    if (oldVoPath.startsWith(RENDERS_DIR + path.sep) && fs.existsSync(oldVoPath)) {
      try {
        fs.unlinkSync(oldVoPath);
      } catch {
        // ignore cleanup error
      }
    }

    const updated = await VideoRepo.updateById(project.id, {
      style,
      aspectRatio,
      musicMood,
      status: 'queued',
      progress: 5,
      progressStage: regenerateScript
        ? 'Queued to regenerate script, media & video'
        : 'Queued to regenerate with fresh Pixabay media',
      scenes: regenerateScript ? [] : project.scenes.map((s) => ({ ...s, mediaUrl: '' })),
      voiceoverScript: regenerateScript ? '' : project.voiceoverScript,
      outputUrl: '',
      thumbnailUrl: '',
      voiceoverUrl: '',
      fileSizeBytes: 0,
      errorMessage: '',
    });

    res.status(202).json({ project: updated });
    if (updated) {
      setImmediate(() => {
        void runAsyncRenderJob(updated);
      });
    }
  } catch (err) {
    console.error('[Video] regenerate error:', err);
    res.status(500).json({ error: 'Unable to regenerate video.' });
  }
}

export async function deleteProject(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const removed = await VideoRepo.delete(String(req.params.id || ''), req.auth!.userId);
    if (!removed) {
      res.status(404).json({ error: 'Video project not found.' });
      return;
    }

    const candidates = [
      path.resolve(RENDERS_DIR, `${removed.id}.mp4`),
      path.resolve(RENDERS_DIR, `${removed.id}.jpg`),
      path.resolve(RENDERS_DIR, `${removed.id}_voiceover.wav`),
    ];
    for (const filePath of candidates) {
      if (filePath.startsWith(RENDERS_DIR + path.sep) && fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // ignore
        }
      }
    }

    res.json({ deleted: true });
  } catch (err) {
    console.error('[Video] delete error:', err);
    res.status(500).json({ error: 'Unable to delete project.' });
  }
}

export async function streamVideo(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const project = await VideoRepo.findByIdAndOwner(String(req.params.id || ''), req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Video not found.' });
      return;
    }
    const filePath = path.resolve(RENDERS_DIR, `${project.id}.mp4`);
    if (!filePath.startsWith(RENDERS_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Rendered video file is not available yet.' });
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const isDownload = req.query.download === '1';
    if (isDownload) {
      const safeName = project.title.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 60) || 'admotion-video';
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.mp4"`);
    }

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : total - 1;
      if (Number.isNaN(start) || start >= total || end >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': 'video/mp4',
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': total,
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
      });
      fs.createReadStream(filePath).pipe(res);
    }
  } catch (err) {
    console.error('[Video] stream error:', err);
    res.status(500).json({ error: 'Failed to stream video.' });
  }
}

export async function serveThumbnail(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const project = await VideoRepo.findByIdAndOwner(String(req.params.id || ''), req.auth!.userId);
    if (!project) {
      res.status(404).end();
      return;
    }
    const filePath = path.resolve(RENDERS_DIR, `${project.id}.jpg`);
    if (!filePath.startsWith(RENDERS_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.status(500).end();
  }
}

export async function serveVoiceover(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const project = await VideoRepo.findByIdAndOwner(String(req.params.id || ''), req.auth!.userId);
    if (!project) {
      res.status(404).end();
      return;
    }
    const filePath = path.resolve(RENDERS_DIR, `${project.id}_voiceover.wav`);
    if (!filePath.startsWith(RENDERS_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.status(500).end();
  }
}
