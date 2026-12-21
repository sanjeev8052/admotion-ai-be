import fs from 'fs';
import path from 'path';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import {
  applyEditOperations,
  interpretEditInstruction,
} from '../services/editInterpreter.js';
import { ChatMessageRepo, VersionRepo, VideoRepo } from '../services/storage.js';
import {
  enqueueVersionRenderJob,
  getVersionFilePaths,
  requestCancelVersionRender,
} from '../services/versionRenderService.js';
import { buildSpecFromProject, type IVideoVersion } from '../types/models.js';
import { RENDERS_DIR } from './videoController.js';

const ChatBodySchema = z.object({
  message: z.string().trim().min(1, 'Please enter an edit instruction.').max(2000),
});

function resolveVersionDiskFile(
  projectId: string,
  version: IVideoVersion,
  kind: 'video' | 'thumbnail' | 'voiceover'
): string | null {
  const versioned = getVersionFilePaths(projectId, version.versionNumber);
  const candidate =
    kind === 'video'
      ? versioned.videoPath
      : kind === 'thumbnail'
        ? versioned.thumbPath
        : versioned.voiceoverPath;

  if (candidate.startsWith(RENDERS_DIR + path.sep) && fs.existsSync(candidate)) {
    return candidate;
  }

  // Original v1 fallback to legacy project render files
  const legacyName =
    kind === 'video'
      ? `${projectId}.mp4`
      : kind === 'thumbnail'
        ? `${projectId}.jpg`
        : `${projectId}_voiceover.wav`;
  const legacyPath = path.resolve(RENDERS_DIR, legacyName);
  if (legacyPath.startsWith(RENDERS_DIR + path.sep) && fs.existsSync(legacyPath)) {
    return legacyPath;
  }

  return null;
}

export async function getEditSession(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const currentVersion = await VersionRepo.ensureInitialVersion(project);
    const [versions, messages] = await Promise.all([
      VersionRepo.listByProject(project.id),
      ChatMessageRepo.listByProject(project.id),
    ]);

    const refreshedProject = await VideoRepo.findByIdAndOwner(project.id, req.auth!.userId);

    res.json({
      project: refreshedProject || project,
      currentVersion,
      versions,
      messages,
    });
  } catch (err) {
    console.error('[ProjectEdit] getEditSession error:', err);
    res.status(500).json({ error: 'Unable to load edit session.' });
  }
}

export async function postChatEdit(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const parsed = ChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid chat message.',
      });
      return;
    }

    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const currentVersion = await VersionRepo.ensureInitialVersion(project);
    const existingVersions = await VersionRepo.listByProject(project.id);
    const activeVersion = existingVersions.find(
      (v) => v.status === 'queued' || v.status === 'rendering'
    );
    if (activeVersion) {
      res.status(409).json({
        error: `Version v${activeVersion.versionNumber} is still rendering. Wait for it to finish or cancel it first.`,
      });
      return;
    }

    const userMessage = await ChatMessageRepo.create({
      projectId: project.id,
      role: 'user',
      content: parsed.data.message,
      versionId: null,
    });

    const history = await ChatMessageRepo.listByProject(
      project.id,
      Number(process.env.CHAT_HISTORY_LIMIT || 10)
    );

    const baseSpec = currentVersion?.specJson || buildSpecFromProject(project);
    const interpreted = await interpretEditInstruction({
      spec: baseSpec,
      instruction: parsed.data.message,
      history,
    });

    if (interpreted.kind === 'clarify') {
      const assistantMessage = await ChatMessageRepo.create({
        projectId: project.id,
        role: 'assistant',
        content: interpreted.assistantMessage,
        versionId: null,
      });
      res.status(200).json({
        userMessage,
        assistantMessage,
        versionId: null,
        status: 'clarify',
      });
      return;
    }

    const applied = applyEditOperations(baseSpec, interpreted.operations);
    const nextVersionNumber = await VersionRepo.getNextVersionNumber(project.id);

    const newVersion = await VersionRepo.create({
      projectId: project.id,
      versionNumber: nextVersionNumber,
      videoUrl: '',
      thumbnailUrl: '',
      voiceoverUrl: '',
      fileSizeBytes: 0,
      renderSource: project.renderSource,
      specJson: applied.spec,
      changeSummary: interpreted.changeSummary,
      createdByMessageId: userMessage.id,
      status: 'queued',
      progress: 5,
      progressStage: 'Queued for rendering',
      errorMessage: '',
    });

    const assistantMessage = await ChatMessageRepo.create({
      projectId: project.id,
      role: 'assistant',
      content: interpreted.assistantMessage,
      versionId: newVersion.id,
    });

    enqueueVersionRenderJob({
      project,
      version: newVersion,
      spec: applied.spec,
      previousVersion: currentVersion,
      requiresAudioRegen: applied.requiresAudioRegen,
      summaryParts: applied.summaryParts,
    });

    res.status(202).json({
      userMessage,
      assistantMessage,
      versionId: newVersion.id,
      version: newVersion,
      status: 'queued',
    });
  } catch (err) {
    console.error('[ProjectEdit] postChatEdit error:', err);
    res.status(500).json({ error: 'Unable to process your edit instruction.' });
  }
}

export async function getVersionStatus(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const versionId = String(req.params.versionId || '');
    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const version = await VersionRepo.findByIdAndProject(versionId, project.id);
    if (!version) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }

    res.json({
      versionId: version.id,
      versionNumber: version.versionNumber,
      status: version.status,
      progress: version.progress,
      progressStage: version.progressStage,
      errorMessage: version.errorMessage,
      version,
    });
  } catch (err) {
    console.error('[ProjectEdit] getVersionStatus error:', err);
    res.status(500).json({ error: 'Unable to check version status.' });
  }
}

export async function restoreVersion(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const versionId = String(req.params.versionId || '');
    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const version = await VersionRepo.findByIdAndProject(versionId, project.id);
    if (!version) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    if (version.status !== 'completed') {
      res.status(400).json({ error: 'Only completed versions can be restored.' });
      return;
    }

    const spec = version.specJson;
    const updatedProject = await VideoRepo.updateById(project.id, {
      currentVersionId: version.id,
      title: spec.title,
      style: spec.style,
      branding: spec.branding,
      callToAction: spec.callToAction,
      duration: spec.duration,
      aspectRatio: spec.aspectRatio,
      musicMood: spec.musicMood,
      voiceoverEnabled: spec.voiceoverEnabled,
      voiceName: spec.voiceName,
      voiceoverScript: spec.voiceoverScript,
      scenes: spec.scenes,
      outputUrl: version.videoUrl,
      thumbnailUrl: version.thumbnailUrl,
      voiceoverUrl: version.voiceoverUrl,
      fileSizeBytes: version.fileSizeBytes,
      renderSource: version.renderSource,
      status: 'completed',
      progress: 100,
      progressStage: 'Ready to preview and download',
      errorMessage: '',
    });

    const assistantMessage = await ChatMessageRepo.create({
      projectId: project.id,
      role: 'system',
      content: `Restored version v${version.versionNumber} as the current video.`,
      versionId: version.id,
    });

    res.json({
      project: updatedProject,
      currentVersion: version,
      assistantMessage,
    });
  } catch (err) {
    console.error('[ProjectEdit] restoreVersion error:', err);
    res.status(500).json({ error: 'Unable to restore version.' });
  }
}

export async function cancelVersion(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const versionId = String(req.params.versionId || '');
    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const version = await VersionRepo.findByIdAndProject(versionId, project.id);
    if (!version) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }

    if (version.status !== 'queued' && version.status !== 'rendering') {
      res.status(409).json({ error: 'This version is no longer rendering.' });
      return;
    }

    requestCancelVersionRender(version.id);
    const updated = await VersionRepo.updateById(version.id, {
      status: 'cancelled',
      progress: 0,
      progressStage: 'Cancelled',
      errorMessage: 'Render cancelled by user.',
    });

    res.json({ version: updated });
  } catch (err) {
    console.error('[ProjectEdit] cancelVersion error:', err);
    res.status(500).json({ error: 'Unable to cancel render.' });
  }
}

export async function streamVersionVideo(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const versionId = String(req.params.versionId || '');
    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const version = await VersionRepo.findByIdAndProject(versionId, project.id);
    if (!version) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }

    const filePath = resolveVersionDiskFile(project.id, version, 'video');
    if (!filePath) {
      res.status(404).json({ error: 'Video file not available for this version.' });
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    if (req.query.download === '1') {
      const safeName =
        (version.specJson?.title || project.title)
          .replace(/[^a-zA-Z0-9_-]+/g, '-')
          .slice(0, 60) || 'admotion-video';
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}-v${version.versionNumber}.mp4"`
      );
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
    console.error('[ProjectEdit] streamVersionVideo error:', err);
    res.status(500).json({ error: 'Failed to stream version video.' });
  }
}

export async function serveVersionThumbnail(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const versionId = String(req.params.versionId || '');
    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).end();
      return;
    }
    const version = await VersionRepo.findByIdAndProject(versionId, project.id);
    if (!version) {
      res.status(404).end();
      return;
    }
    const filePath = resolveVersionDiskFile(project.id, version, 'thumbnail');
    if (!filePath) {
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

export async function serveVersionVoiceover(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const projectId = String(req.params.id || '');
    const versionId = String(req.params.versionId || '');
    const project = await VideoRepo.findByIdAndOwner(projectId, req.auth!.userId);
    if (!project) {
      res.status(404).end();
      return;
    }
    const version = await VersionRepo.findByIdAndProject(versionId, project.id);
    if (!version) {
      res.status(404).end();
      return;
    }
    const filePath = resolveVersionDiskFile(project.id, version, 'voiceover');
    if (!filePath) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'audio/wav');
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.status(500).end();
  }
}
