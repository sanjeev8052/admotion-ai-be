import fs from 'fs';
import os from 'os';
import path from 'path';
import { LOGOS_DIR } from '../controllers/companyController.js';
import { RENDERS_DIR } from '../controllers/videoController.js';
import type { IVideoProject, IVideoSpec, IVideoVersion } from '../types/models.js';
import { renderVideoWithFfmpeg } from './ffmpegService.js';
import { synthesizeVoiceoverWav } from './geminiService.js';
import { fetchSceneMediaAssets, getPublicAssetUrlForLocalPath } from './pixabayService.js';
import { ChatMessageRepo, CompanyRepo, VersionRepo, VideoRepo } from './storage.js';

interface ActiveJobHandle {
  cancelled: boolean;
}

const activeVersionJobs = new Map<string, ActiveJobHandle>();

export function requestCancelVersionRender(versionId: string): boolean {
  const handle = activeVersionJobs.get(versionId);
  if (handle) {
    handle.cancelled = true;
    return true;
  }
  return false;
}

export function isVersionJobActive(versionId: string): boolean {
  return activeVersionJobs.has(versionId);
}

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

function resolveExistingVoiceoverPath(projectId: string, prevVersion?: IVideoVersion | null): string | undefined {
  if (prevVersion?.voiceoverUrl) {
    const prevName = `${projectId}_v${prevVersion.versionNumber}_voiceover.wav`;
    const prevPath = path.resolve(RENDERS_DIR, prevName);
    if (prevPath.startsWith(RENDERS_DIR + path.sep) && fs.existsSync(prevPath)) {
      return prevPath;
    }
  }
  const basePath = path.resolve(RENDERS_DIR, `${projectId}_voiceover.wav`);
  if (basePath.startsWith(RENDERS_DIR + path.sep) && fs.existsSync(basePath)) {
    return basePath;
  }
  return undefined;
}

export function getVersionFilePaths(projectId: string, versionNumber: number) {
  ensureRendersDir();
  return {
    videoPath: path.resolve(RENDERS_DIR, `${projectId}_v${versionNumber}.mp4`),
    thumbPath: path.resolve(RENDERS_DIR, `${projectId}_v${versionNumber}.jpg`),
    voiceoverPath: path.resolve(RENDERS_DIR, `${projectId}_v${versionNumber}_voiceover.wav`),
  };
}

export function enqueueVersionRenderJob(params: {
  project: IVideoProject;
  version: IVideoVersion;
  spec: IVideoSpec;
  previousVersion?: IVideoVersion | null;
  requiresAudioRegen: boolean;
  summaryParts: string[];
}): void {
  const handle: ActiveJobHandle = { cancelled: false };
  activeVersionJobs.set(params.version.id, handle);

  setImmediate(() => {
    void executeVersionRenderJob(params, handle);
  });
}

async function executeVersionRenderJob(
  params: {
    project: IVideoProject;
    version: IVideoVersion;
    spec: IVideoSpec;
    previousVersion?: IVideoVersion | null;
    requiresAudioRegen: boolean;
    summaryParts: string[];
  },
  handle: ActiveJobHandle
): Promise<void> {
  const { project, version, spec } = params;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'admotion-ver-'));
  const files = getVersionFilePaths(project.id, version.versionNumber);

  const checkCancelled = async (): Promise<boolean> => {
    if (handle.cancelled) return true;
    const fresh = await VersionRepo.findByIdAndProject(version.id, project.id);
    return fresh?.status === 'cancelled';
  };

  try {
    if (await checkCancelled()) {
      throw new Error('RENDER_CANCELLED');
    }

    await VersionRepo.updateById(version.id, {
      status: 'rendering',
      progress: 14,
      progressStage: 'Preparing updated scenes and assets',
    });

    const company = project.companyId
      ? await CompanyRepo.findByIdAndOwner(project.companyId, project.ownerId)
      : null;

    const { assets, usedPixabay } = await fetchSceneMediaAssets({
      scenes: spec.scenes,
      category: spec.category,
      style: spec.style,
      aspectRatio: spec.aspectRatio,
      industry: company?.industry,
      workDir,
    });

    if (await checkCancelled()) {
      throw new Error('RENDER_CANCELLED');
    }

    const updatedScenes = spec.scenes.map((s, idx) => ({
      ...s,
      regenerateMedia: false,
      mediaUrl: assets[idx]?.sourceUrl || getPublicAssetUrlForLocalPath(assets[idx]?.localPath || ''),
    }));
    const updatedSpec: IVideoSpec = { ...spec, scenes: updatedScenes };

    let voiceoverFilePath: string | undefined;
    let voiceoverUrl = '';

    if (spec.voiceoverEnabled && spec.voiceoverScript.trim()) {
      // Reuse existing voiceover WAV when narration text/voice/duration didn't change
      const reusableVo = !params.requiresAudioRegen
        ? resolveExistingVoiceoverPath(project.id, params.previousVersion)
        : undefined;

      if (reusableVo) {
        fs.copyFileSync(reusableVo, files.voiceoverPath);
        voiceoverFilePath = files.voiceoverPath;
        voiceoverUrl = `/api/projects/${project.id}/versions/${version.id}/voiceover`;
      } else {
        await VersionRepo.updateById(version.id, {
          progress: 34,
          progressStage: 'Generating updated voiceover track',
          specJson: updatedSpec,
        });
        try {
          const wav = await synthesizeVoiceoverWav({
            script: spec.voiceoverScript,
            voiceName: spec.voiceName,
            style: spec.style,
          });
          if (wav && wav.length > 200) {
            fs.writeFileSync(files.voiceoverPath, wav);
            voiceoverFilePath = files.voiceoverPath;
            voiceoverUrl = `/api/projects/${project.id}/versions/${version.id}/voiceover`;
          }
        } catch (voErr) {
          console.warn(
            `[VersionRender] Voiceover skipped for v${version.versionNumber}:`,
            voErr instanceof Error ? voErr.message : voErr
          );
        }
      }
    }

    if (await checkCancelled()) {
      throw new Error('RENDER_CANCELLED');
    }

    const logoDiskPath = resolveLogoDiskPath(project.companyLogoUrl);

    const { fileSizeBytes } = await renderVideoWithFfmpeg({
      workDir,
      outputPath: files.videoPath,
      thumbnailPath: files.thumbPath,
      scenes: updatedScenes,
      assets,
      duration: spec.duration,
      aspectRatio: spec.aspectRatio,
      style: spec.style,
      companyName: project.companyName,
      companyWebsite: company?.website || '',
      callToAction: spec.callToAction,
      primaryColor: spec.branding.primaryColor,
      secondaryColor: spec.branding.secondaryColor,
      font: spec.branding.font,
      logoPosition: spec.branding.logoPosition,
      logoFilePath: logoDiskPath,
      musicMood: spec.musicMood,
      voiceoverFilePath,
      isCancelled: () => handle.cancelled,
      onProgress: async (pct, stage) => {
        if (!handle.cancelled) {
          await VersionRepo.updateById(version.id, {
            progress: pct,
            progressStage: stage,
          });
        }
      },
    });

    if (await checkCancelled()) {
      throw new Error('RENDER_CANCELLED');
    }

    const versionVideoUrl = `/api/projects/${project.id}/versions/${version.id}/stream`;
    const thumbExists = fs.existsSync(files.thumbPath);
    const versionThumbUrl = thumbExists
      ? `/api/projects/${project.id}/versions/${version.id}/thumbnail`
      : updatedScenes[0]?.mediaUrl || '';

    await VersionRepo.updateById(version.id, {
      status: 'completed',
      progress: 100,
      progressStage: 'Ready',
      videoUrl: versionVideoUrl,
      thumbnailUrl: versionThumbUrl,
      voiceoverUrl,
      fileSizeBytes,
      renderSource: usedPixabay ? 'pixabay_ffmpeg' : 'studio_ffmpeg',
      specJson: updatedSpec,
      errorMessage: '',
    });

    // Promote new completed version as current on the project (original v1 files stay untouched)
    await VideoRepo.updateById(project.id, {
      currentVersionId: version.id,
      title: updatedSpec.title,
      style: updatedSpec.style,
      branding: updatedSpec.branding,
      callToAction: updatedSpec.callToAction,
      duration: updatedSpec.duration,
      aspectRatio: updatedSpec.aspectRatio,
      musicMood: updatedSpec.musicMood,
      voiceoverEnabled: updatedSpec.voiceoverEnabled,
      voiceName: updatedSpec.voiceName,
      voiceoverScript: updatedSpec.voiceoverScript,
      scenes: updatedSpec.scenes,
      outputUrl: versionVideoUrl,
      thumbnailUrl: versionThumbUrl,
      voiceoverUrl,
      fileSizeBytes,
      renderSource: usedPixabay ? 'pixabay_ffmpeg' : 'studio_ffmpeg',
      status: 'completed',
      progress: 100,
      progressStage: 'Ready to preview and download',
      errorMessage: '',
    });

    const summary = params.summaryParts.length > 0
      ? params.summaryParts.join(', ')
      : version.changeSummary || 'Applied your requested edits';

    await ChatMessageRepo.create({
      projectId: project.id,
      role: 'assistant',
      content: `Version v${version.versionNumber} is ready! Changes applied: ${summary}.`,
      versionId: version.id,
    });
  } catch (err) {
    const isCancel = err instanceof Error && err.message === 'RENDER_CANCELLED';
    // Clean up any partial files from the failed/cancelled version only
    for (const p of [files.videoPath, files.thumbPath, files.voiceoverPath]) {
      if (p.startsWith(RENDERS_DIR + path.sep) && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }

    if (isCancel) {
      await VersionRepo.updateById(version.id, {
        status: 'cancelled',
        progress: 0,
        progressStage: 'Cancelled',
        errorMessage: 'Render cancelled by user.',
      });
      await ChatMessageRepo.create({
        projectId: project.id,
        role: 'assistant',
        content: `Render for v${version.versionNumber} was cancelled. Your previous version is still active.`,
        versionId: version.id,
      });
    } else {
      const msg = err instanceof Error ? err.message.slice(0, 350) : 'Unexpected rendering error.';
      console.error(`[VersionRender] v${version.versionNumber} failed:`, err);
      await VersionRepo.updateById(version.id, {
        status: 'failed',
        progress: 0,
        progressStage: 'Render failed',
        errorMessage: msg,
      });
      await ChatMessageRepo.create({
        projectId: project.id,
        role: 'assistant',
        content: `Sorry, rendering v${version.versionNumber} failed: ${msg}. Your previous version is still active.`,
        versionId: version.id,
      });
    }
  } finally {
    activeVersionJobs.delete(version.id);
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  }
}
