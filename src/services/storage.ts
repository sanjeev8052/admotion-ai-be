import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  ChatMessage as PrismaChatMessage,
  Company as PrismaCompany,
  Prisma,
  User as PrismaUser,
  VideoProject as PrismaVideoProject,
  VideoVersion as PrismaVideoVersion,
} from '@prisma/client';
import { getPrisma, isUsingPostgres } from '../config/db.js';
import type {
  IBrandingConfig,
  IChatMessage,
  ICompany,
  IUser,
  IVideoProject,
  IVideoSpec,
  IVideoVersion,
} from '../types/models.js';
import { buildSpecFromProject } from '../types/models.js';

const DATA_DIR = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'admotion-store.json');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(id: string): boolean {
  return UUID_RE.test(id);
}

const DEFAULT_BRANDING: IBrandingConfig = {
  primaryColor: '#1E40AF',
  secondaryColor: '#0F172A',
  font: 'Modern Sans',
  logoPosition: 'top-left',
};

interface StoreShape {
  users: IUser[];
  companies: ICompany[];
  videos: IVideoProject[];
  versions: IVideoVersion[];
  messages: IChatMessage[];
}

function ensureStoreFile(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const empty: StoreShape = { users: [], companies: [], videos: [], versions: [], messages: [] };
    fs.writeFileSync(STORE_PATH, JSON.stringify(empty, null, 2), 'utf8');
  }
}

function readStore(): StoreShape {
  ensureStoreFile();
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreShape>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      companies: Array.isArray(parsed.companies) ? parsed.companies : [],
      videos: Array.isArray(parsed.videos) ? parsed.videos : [],
      versions: Array.isArray(parsed.versions) ? parsed.versions : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    };
  } catch {
    return { users: [], companies: [], videos: [], versions: [], messages: [] };
  }
}

function writeStore(store: StoreShape): void {
  ensureStoreFile();
  const tmpPath = `${STORE_PATH}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function sanitizeUser(u: IUser): Omit<IUser, 'passwordHash'> {
  const { passwordHash: _omit, ...rest } = u;
  return rest;
}

function toBranding(value: Prisma.JsonValue): IBrandingConfig {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as unknown as IBrandingConfig;
  }
  return { ...DEFAULT_BRANDING };
}

function mapUser(row: PrismaUser): IUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.passwordHash,
    role: row.role === 'admin' ? 'admin' : 'user',
    jobTitle: row.jobTitle || '',
    isGuest: row.isGuest,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapCompany(row: PrismaCompany): ICompany {
  return {
    id: row.id,
    ownerId: row.ownerId,
    name: row.name,
    description: row.description || '',
    industry: row.industry,
    website: row.website || '',
    tagline: row.tagline || '',
    logoUrl: row.logoUrl || '',
    branding: toBranding(row.branding),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapVideo(row: PrismaVideoProject): IVideoProject {
  return {
    id: row.id,
    ownerId: row.ownerId,
    companyId: row.companyId || '',
    currentVersionId: row.currentVersionId || null,
    companyName: row.companyName,
    companyLogoUrl: row.companyLogoUrl || '',
    title: row.title,
    category: row.category as IVideoProject['category'],
    style: row.style as IVideoProject['style'],
    branding: toBranding(row.branding),
    prompt: row.prompt,
    callToAction: row.callToAction || '',
    duration: row.duration as IVideoProject['duration'],
    aspectRatio: row.aspectRatio as IVideoProject['aspectRatio'],
    musicMood: row.musicMood as IVideoProject['musicMood'],
    voiceoverEnabled: row.voiceoverEnabled,
    voiceName: row.voiceName || 'Kore',
    status: row.status as IVideoProject['status'],
    progress: row.progress,
    progressStage: row.progressStage || '',
    voiceoverScript: row.voiceoverScript || '',
    scenes: Array.isArray(row.scenes)
      ? (row.scenes as unknown as IVideoProject['scenes'])
      : [],
    outputUrl: row.outputUrl || '',
    thumbnailUrl: row.thumbnailUrl || '',
    voiceoverUrl: row.voiceoverUrl || '',
    renderSource: (row.renderSource || 'studio_ffmpeg') as IVideoProject['renderSource'],
    fileSizeBytes: Number(row.fileSizeBytes) || 0,
    errorMessage: row.errorMessage || '',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const UserRepo = {
  async findByEmail(email: string): Promise<IUser | null> {
    const normalized = email.trim().toLowerCase();
    if (isUsingPostgres()) {
      const row = await getPrisma().user.findFirst({
        where: { email: { equals: normalized, mode: 'insensitive' } },
      });
      return row ? mapUser(row) : null;
    }
    const store = readStore();
    return store.users.find((u) => u.email.toLowerCase() === normalized) || null;
  },

  async findById(id: string): Promise<Omit<IUser, 'passwordHash'> | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id)) return null;
      const row = await getPrisma().user.findUnique({ where: { id } });
      return row ? sanitizeUser(mapUser(row)) : null;
    }
    const store = readStore();
    const user = store.users.find((u) => u.id === id);
    return user ? sanitizeUser(user) : null;
  },

  async create(input: {
    name: string;
    email: string;
    passwordHash: string;
    role?: 'user' | 'admin';
    jobTitle?: string;
    isGuest?: boolean;
  }): Promise<Omit<IUser, 'passwordHash'>> {
    const normalized = input.email.trim().toLowerCase();
    if (isUsingPostgres()) {
      const row = await getPrisma().user.create({
        data: {
          name: input.name.trim(),
          email: normalized,
          passwordHash: input.passwordHash,
          role: input.role || 'user',
          jobTitle: input.jobTitle || '',
          isGuest: Boolean(input.isGuest),
        },
      });
      return sanitizeUser(mapUser(row));
    }
    const store = readStore();
    const now = new Date().toISOString();
    const user: IUser = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      email: normalized,
      passwordHash: input.passwordHash,
      role: input.role || 'user',
      jobTitle: input.jobTitle || '',
      isGuest: Boolean(input.isGuest),
      createdAt: now,
      updatedAt: now,
    };
    store.users.push(user);
    writeStore(store);
    return sanitizeUser(user);
  },

  async update(
    id: string,
    patch: { name?: string; jobTitle?: string }
  ): Promise<Omit<IUser, 'passwordHash'> | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id)) return null;
      const data: Prisma.UserUpdateInput = {};
      if (typeof patch.name === 'string') data.name = patch.name.trim();
      if (typeof patch.jobTitle === 'string') data.jobTitle = patch.jobTitle.trim();
      if (Object.keys(data).length === 0) return UserRepo.findById(id);

      const row = await getPrisma()
        .user.update({ where: { id }, data })
        .catch(() => null);
      return row ? sanitizeUser(mapUser(row)) : null;
    }
    const store = readStore();
    const idx = store.users.findIndex((u) => u.id === id);
    if (idx === -1) return null;
    if (typeof patch.name === 'string') store.users[idx].name = patch.name.trim();
    if (typeof patch.jobTitle === 'string') store.users[idx].jobTitle = patch.jobTitle.trim();
    store.users[idx].updatedAt = new Date().toISOString();
    writeStore(store);
    return sanitizeUser(store.users[idx]);
  },
};

export const CompanyRepo = {
  async listByOwner(ownerId: string): Promise<ICompany[]> {
    if (isUsingPostgres()) {
      if (!isValidUuid(ownerId)) return [];
      const rows = await getPrisma().company.findMany({
        where: { ownerId },
        orderBy: { updatedAt: 'desc' },
      });
      return rows.map(mapCompany);
    }
    const store = readStore();
    return store.companies
      .filter((c) => c.ownerId === ownerId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async findByIdAndOwner(id: string, ownerId: string): Promise<ICompany | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id) || !isValidUuid(ownerId)) return null;
      const row = await getPrisma().company.findFirst({ where: { id, ownerId } });
      return row ? mapCompany(row) : null;
    }
    const store = readStore();
    return store.companies.find((c) => c.id === id && c.ownerId === ownerId) || null;
  },

  async create(data: Omit<ICompany, 'id' | 'createdAt' | 'updatedAt'>): Promise<ICompany> {
    if (isUsingPostgres()) {
      const row = await getPrisma().company.create({
        data: {
          ownerId: data.ownerId,
          name: data.name,
          description: data.description,
          industry: data.industry,
          website: data.website,
          tagline: data.tagline,
          logoUrl: data.logoUrl,
          branding: data.branding as unknown as Prisma.InputJsonValue,
        },
      });
      return mapCompany(row);
    }
    const store = readStore();
    const now = new Date().toISOString();
    const company: ICompany = {
      ...data,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    store.companies.unshift(company);
    writeStore(store);
    return company;
  },

  async update(
    id: string,
    ownerId: string,
    patch: Partial<Omit<ICompany, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ): Promise<ICompany | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id) || !isValidUuid(ownerId)) return null;
      const existing = await getPrisma().company.findFirst({ where: { id, ownerId } });
      if (!existing) return null;

      const data: Prisma.CompanyUpdateInput = {};
      if (patch.name !== undefined) data.name = patch.name;
      if (patch.description !== undefined) data.description = patch.description;
      if (patch.industry !== undefined) data.industry = patch.industry;
      if (patch.website !== undefined) data.website = patch.website;
      if (patch.tagline !== undefined) data.tagline = patch.tagline;
      if (patch.logoUrl !== undefined) data.logoUrl = patch.logoUrl;
      if (patch.branding !== undefined) {
        data.branding = patch.branding as unknown as Prisma.InputJsonValue;
      }

      if (Object.keys(data).length === 0) return mapCompany(existing);

      const updated = await getPrisma().company.update({ where: { id }, data });
      return mapCompany(updated);
    }
    const store = readStore();
    const idx = store.companies.findIndex((c) => c.id === id && c.ownerId === ownerId);
    if (idx === -1) return null;
    store.companies[idx] = {
      ...store.companies[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    writeStore(store);
    return store.companies[idx];
  },

  async delete(id: string, ownerId: string): Promise<boolean> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id) || !isValidUuid(ownerId)) return false;
      const result = await getPrisma().company.deleteMany({ where: { id, ownerId } });
      return result.count > 0;
    }
    const store = readStore();
    const before = store.companies.length;
    store.companies = store.companies.filter((c) => !(c.id === id && c.ownerId === ownerId));
    if (store.companies.length === before) return false;
    writeStore(store);
    return true;
  },
};

export const VideoRepo = {
  async listByOwner(ownerId: string): Promise<IVideoProject[]> {
    if (isUsingPostgres()) {
      if (!isValidUuid(ownerId)) return [];
      const rows = await getPrisma().videoProject.findMany({
        where: { ownerId },
        orderBy: { createdAt: 'desc' },
      });
      return rows.map(mapVideo);
    }
    const store = readStore();
    return store.videos
      .filter((v) => v.ownerId === ownerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async findByIdAndOwner(id: string, ownerId: string): Promise<IVideoProject | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id) || !isValidUuid(ownerId)) return null;
      const row = await getPrisma().videoProject.findFirst({ where: { id, ownerId } });
      return row ? mapVideo(row) : null;
    }
    const store = readStore();
    return store.videos.find((v) => v.id === id && v.ownerId === ownerId) || null;
  },

  async create(data: Omit<IVideoProject, 'id' | 'createdAt' | 'updatedAt'>): Promise<IVideoProject> {
    if (isUsingPostgres()) {
      const companyIdOrNull = data.companyId && isValidUuid(data.companyId) ? data.companyId : null;
      const row = await getPrisma().videoProject.create({
        data: {
          ownerId: data.ownerId,
          companyId: companyIdOrNull,
          companyName: data.companyName,
          companyLogoUrl: data.companyLogoUrl,
          title: data.title,
          category: data.category,
          style: data.style,
          branding: data.branding as unknown as Prisma.InputJsonValue,
          prompt: data.prompt,
          callToAction: data.callToAction,
          duration: data.duration,
          aspectRatio: data.aspectRatio,
          musicMood: data.musicMood,
          voiceoverEnabled: data.voiceoverEnabled,
          voiceName: data.voiceName,
          status: data.status,
          progress: data.progress,
          progressStage: data.progressStage,
          voiceoverScript: data.voiceoverScript,
          scenes: data.scenes as unknown as Prisma.InputJsonValue,
          outputUrl: data.outputUrl,
          thumbnailUrl: data.thumbnailUrl,
          voiceoverUrl: data.voiceoverUrl,
          renderSource: data.renderSource,
          fileSizeBytes: BigInt(Math.max(0, Math.round(data.fileSizeBytes || 0))),
          errorMessage: data.errorMessage,
        },
      });
      return mapVideo(row);
    }
    const store = readStore();
    const now = new Date().toISOString();
    const video: IVideoProject = {
      ...data,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    store.videos.unshift(video);
    writeStore(store);
    return video;
  },

  async updateById(
    id: string,
    patch: Partial<Omit<IVideoProject, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ): Promise<IVideoProject | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id)) return null;
      const data: Prisma.VideoProjectUncheckedUpdateInput = {};
      if (patch.companyId !== undefined) {
        data.companyId = patch.companyId && isValidUuid(patch.companyId) ? patch.companyId : null;
      }
      if (patch.currentVersionId !== undefined) {
        data.currentVersionId =
          patch.currentVersionId && isValidUuid(patch.currentVersionId)
            ? patch.currentVersionId
            : null;
      }
      if (patch.companyName !== undefined) data.companyName = patch.companyName;
      if (patch.companyLogoUrl !== undefined) data.companyLogoUrl = patch.companyLogoUrl;
      if (patch.title !== undefined) data.title = patch.title;
      if (patch.category !== undefined) data.category = patch.category;
      if (patch.style !== undefined) data.style = patch.style;
      if (patch.branding !== undefined) {
        data.branding = patch.branding as unknown as Prisma.InputJsonValue;
      }
      if (patch.prompt !== undefined) data.prompt = patch.prompt;
      if (patch.callToAction !== undefined) data.callToAction = patch.callToAction;
      if (patch.duration !== undefined) data.duration = patch.duration;
      if (patch.aspectRatio !== undefined) data.aspectRatio = patch.aspectRatio;
      if (patch.musicMood !== undefined) data.musicMood = patch.musicMood;
      if (patch.voiceoverEnabled !== undefined) data.voiceoverEnabled = patch.voiceoverEnabled;
      if (patch.voiceName !== undefined) data.voiceName = patch.voiceName;
      if (patch.status !== undefined) data.status = patch.status;
      if (patch.progress !== undefined) data.progress = patch.progress;
      if (patch.progressStage !== undefined) data.progressStage = patch.progressStage;
      if (patch.voiceoverScript !== undefined) data.voiceoverScript = patch.voiceoverScript;
      if (patch.scenes !== undefined) {
        data.scenes = patch.scenes as unknown as Prisma.InputJsonValue;
      }
      if (patch.outputUrl !== undefined) data.outputUrl = patch.outputUrl;
      if (patch.thumbnailUrl !== undefined) data.thumbnailUrl = patch.thumbnailUrl;
      if (patch.voiceoverUrl !== undefined) data.voiceoverUrl = patch.voiceoverUrl;
      if (patch.renderSource !== undefined) data.renderSource = patch.renderSource;
      if (patch.fileSizeBytes !== undefined) {
        data.fileSizeBytes = BigInt(Math.max(0, Math.round(patch.fileSizeBytes || 0)));
      }
      if (patch.errorMessage !== undefined) data.errorMessage = patch.errorMessage;

      if (Object.keys(data).length === 0) {
        const existing = await getPrisma().videoProject.findUnique({ where: { id } });
        return existing ? mapVideo(existing) : null;
      }

      const row = await getPrisma()
        .videoProject.update({ where: { id }, data })
        .catch(() => null);
      return row ? mapVideo(row) : null;
    }
    const store = readStore();
    const idx = store.videos.findIndex((v) => v.id === id);
    if (idx === -1) return null;
    store.videos[idx] = {
      ...store.videos[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    writeStore(store);
    return store.videos[idx];
  },

  async delete(id: string, ownerId: string): Promise<IVideoProject | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id) || !isValidUuid(ownerId)) return null;
      const existing = await getPrisma().videoProject.findFirst({ where: { id, ownerId } });
      if (!existing) return null;
      await getPrisma().videoProject.delete({ where: { id } });
      return mapVideo(existing);
    }
    const store = readStore();
    const idx = store.videos.findIndex((v) => v.id === id && v.ownerId === ownerId);
    if (idx === -1) return null;
    const [removed] = store.videos.splice(idx, 1);
    store.versions = store.versions.filter((v) => v.projectId !== removed.id);
    store.messages = store.messages.filter((m) => m.projectId !== removed.id);
    writeStore(store);
    return removed;
  },
};

function mapVersion(row: PrismaVideoVersion): IVideoVersion {
  return {
    id: row.id,
    projectId: row.projectId,
    versionNumber: row.versionNumber,
    videoUrl: row.videoUrl || '',
    thumbnailUrl: row.thumbnailUrl || '',
    voiceoverUrl: row.voiceoverUrl || '',
    fileSizeBytes: Number(row.fileSizeBytes) || 0,
    renderSource: (row.renderSource || 'studio_ffmpeg') as IVideoVersion['renderSource'],
    specJson: row.specJson as unknown as IVideoSpec,
    changeSummary: row.changeSummary || '',
    createdByMessageId: row.createdByMessageId || null,
    status: row.status as IVideoVersion['status'],
    progress: row.progress,
    progressStage: row.progressStage || '',
    errorMessage: row.errorMessage || '',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapChatMessage(row: PrismaChatMessage): IChatMessage {
  return {
    id: row.id,
    projectId: row.projectId,
    role: row.role as IChatMessage['role'],
    content: row.content,
    versionId: row.versionId || null,
    createdAt: row.createdAt.toISOString(),
  };
}

export const VersionRepo = {
  async listByProject(projectId: string): Promise<IVideoVersion[]> {
    if (isUsingPostgres()) {
      if (!isValidUuid(projectId)) return [];
      const rows = await getPrisma().videoVersion.findMany({
        where: { projectId },
        orderBy: { versionNumber: 'asc' },
      });
      return rows.map(mapVersion);
    }
    const store = readStore();
    return store.versions
      .filter((v) => v.projectId === projectId)
      .sort((a, b) => a.versionNumber - b.versionNumber);
  },

  async findByIdAndProject(versionId: string, projectId: string): Promise<IVideoVersion | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(versionId) || !isValidUuid(projectId)) return null;
      const row = await getPrisma().videoVersion.findFirst({
        where: { id: versionId, projectId },
      });
      return row ? mapVersion(row) : null;
    }
    const store = readStore();
    return store.versions.find((v) => v.id === versionId && v.projectId === projectId) || null;
  },

  async getNextVersionNumber(projectId: string): Promise<number> {
    const versions = await VersionRepo.listByProject(projectId);
    if (versions.length === 0) return 1;
    return Math.max(...versions.map((v) => v.versionNumber)) + 1;
  },

  async create(
    data: Omit<IVideoVersion, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<IVideoVersion> {
    if (isUsingPostgres()) {
      const row = await getPrisma().videoVersion.create({
        data: {
          projectId: data.projectId,
          versionNumber: data.versionNumber,
          videoUrl: data.videoUrl,
          thumbnailUrl: data.thumbnailUrl,
          voiceoverUrl: data.voiceoverUrl,
          fileSizeBytes: BigInt(Math.max(0, Math.round(data.fileSizeBytes || 0))),
          renderSource: data.renderSource,
          specJson: data.specJson as unknown as Prisma.InputJsonValue,
          changeSummary: data.changeSummary,
          createdByMessageId:
            data.createdByMessageId && isValidUuid(data.createdByMessageId)
              ? data.createdByMessageId
              : null,
          status: data.status,
          progress: data.progress,
          progressStage: data.progressStage,
          errorMessage: data.errorMessage,
        },
      });
      return mapVersion(row);
    }
    const store = readStore();
    const now = new Date().toISOString();
    const version: IVideoVersion = {
      ...data,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    store.versions.push(version);
    writeStore(store);
    return version;
  },

  async updateById(
    id: string,
    patch: Partial<Omit<IVideoVersion, 'id' | 'projectId' | 'versionNumber' | 'createdAt' | 'updatedAt'>>
  ): Promise<IVideoVersion | null> {
    if (isUsingPostgres()) {
      if (!isValidUuid(id)) return null;
      const data: Prisma.VideoVersionUncheckedUpdateInput = {};
      if (patch.videoUrl !== undefined) data.videoUrl = patch.videoUrl;
      if (patch.thumbnailUrl !== undefined) data.thumbnailUrl = patch.thumbnailUrl;
      if (patch.voiceoverUrl !== undefined) data.voiceoverUrl = patch.voiceoverUrl;
      if (patch.fileSizeBytes !== undefined) {
        data.fileSizeBytes = BigInt(Math.max(0, Math.round(patch.fileSizeBytes || 0)));
      }
      if (patch.renderSource !== undefined) data.renderSource = patch.renderSource;
      if (patch.specJson !== undefined) {
        data.specJson = patch.specJson as unknown as Prisma.InputJsonValue;
      }
      if (patch.changeSummary !== undefined) data.changeSummary = patch.changeSummary;
      if (patch.status !== undefined) data.status = patch.status;
      if (patch.progress !== undefined) data.progress = patch.progress;
      if (patch.progressStage !== undefined) data.progressStage = patch.progressStage;
      if (patch.errorMessage !== undefined) data.errorMessage = patch.errorMessage;
      if (Object.keys(data).length === 0) {
        const existing = await getPrisma().videoVersion.findUnique({ where: { id } });
        return existing ? mapVersion(existing) : null;
      }
      const row = await getPrisma()
        .videoVersion.update({ where: { id }, data })
        .catch(() => null);
      return row ? mapVersion(row) : null;
    }
    const store = readStore();
    const idx = store.versions.findIndex((v) => v.id === id);
    if (idx === -1) return null;
    store.versions[idx] = {
      ...store.versions[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    writeStore(store);
    return store.versions[idx];
  },

  async ensureInitialVersion(project: IVideoProject): Promise<IVideoVersion> {
    const existing = await VersionRepo.listByProject(project.id);
    if (existing.length > 0) {
      if (!project.currentVersionId) {
        const completed = [...existing].reverse().find((v) => v.status === 'completed');
        const chosen = completed || existing[existing.length - 1];
        await VideoRepo.updateById(project.id, { currentVersionId: chosen.id });
        return chosen;
      }
      return existing.find((v) => v.id === project.currentVersionId) || existing[existing.length - 1];
    }

    const v1Status: IVideoVersion['status'] =
      project.status === 'completed'
        ? 'completed'
        : project.status === 'failed'
          ? 'failed'
          : 'rendering';

    const v1 = await VersionRepo.create({
      projectId: project.id,
      versionNumber: 1,
      videoUrl: project.outputUrl,
      thumbnailUrl: project.thumbnailUrl,
      voiceoverUrl: project.voiceoverUrl,
      fileSizeBytes: project.fileSizeBytes,
      renderSource: project.renderSource,
      specJson: buildSpecFromProject(project),
      changeSummary: 'Original generated video',
      createdByMessageId: null,
      status: v1Status,
      progress: project.progress,
      progressStage: project.progressStage,
      errorMessage: project.errorMessage,
    });
    await VideoRepo.updateById(project.id, { currentVersionId: v1.id });
    return v1;
  },
};

export const ChatMessageRepo = {
  async listByProject(projectId: string, limit?: number): Promise<IChatMessage[]> {
    if (isUsingPostgres()) {
      if (!isValidUuid(projectId)) return [];
      const rows = await getPrisma().chatMessage.findMany({
        where: { projectId },
        orderBy: { createdAt: 'asc' },
      });
      const mapped = rows.map(mapChatMessage);
      return limit && mapped.length > limit ? mapped.slice(-limit) : mapped;
    }
    const store = readStore();
    const filtered = store.messages
      .filter((m) => m.projectId === projectId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return limit && filtered.length > limit ? filtered.slice(-limit) : filtered;
  },

  async create(data: Omit<IChatMessage, 'id' | 'createdAt'>): Promise<IChatMessage> {
    if (isUsingPostgres()) {
      const row = await getPrisma().chatMessage.create({
        data: {
          projectId: data.projectId,
          role: data.role,
          content: data.content,
          versionId: data.versionId && isValidUuid(data.versionId) ? data.versionId : null,
        },
      });
      return mapChatMessage(row);
    }
    const store = readStore();
    const msg: IChatMessage = {
      ...data,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    store.messages.push(msg);
    writeStore(store);
    return msg;
  },
};
