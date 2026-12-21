export type LogoPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
export type BrandFont = 'Modern Sans' | 'Editorial Serif' | 'Condensed Display' | 'Technical Mono';

export interface IBrandingConfig {
  primaryColor: string;
  secondaryColor: string;
  font: BrandFont;
  logoPosition: LogoPosition;
}

export interface IUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: 'user' | 'admin';
  jobTitle?: string;
  isGuest?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ICompany {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  industry: string;
  website: string;
  tagline: string;
  logoUrl: string;
  branding: IBrandingConfig;
  createdAt: string;
  updatedAt: string;
}

export type VideoCategory =
  | 'Hiring advertisement'
  | 'Company promotion'
  | 'Product promotion'
  | 'Service promotion'
  | 'Brand awareness';

export type VideoStyle =
  | 'Cinematic'
  | 'Corporate'
  | 'Modern'
  | 'Luxury'
  | 'Minimal'
  | 'Dynamic';

export type VideoDuration = 15 | 30 | 60;
export type AspectRatio = '9:16' | '16:9' | '1:1';
export type MusicMood = 'Ambient Corporate' | 'Minimal Pulse' | 'Warm Cinematic' | 'Dynamic Electronic' | 'None';
export type RenderStatus =
  | 'draft'
  | 'queued'
  | 'scripting'
  | 'fetching_media'
  | 'synthesizing_audio'
  | 'rendering'
  | 'completed'
  | 'failed';

export type RenderSource = 'pixabay_ffmpeg' | 'studio_ffmpeg' | 'sample';

export interface IStoryboardScene {
  index: number;
  headline: string;
  subtext: string;
  voiceoverLine: string;
  visualQuery: string;
  durationSeconds: number;
  mediaUrl?: string;
  headlineScale?: number;
  regenerateMedia?: boolean;
}

export interface IVideoSpec {
  title: string;
  category: VideoCategory;
  style: VideoStyle;
  branding: IBrandingConfig;
  callToAction: string;
  duration: VideoDuration;
  aspectRatio: AspectRatio;
  musicMood: MusicMood;
  voiceoverEnabled: boolean;
  voiceName: string;
  voiceoverScript: string;
  scenes: IStoryboardScene[];
}

export type VersionStatus = 'queued' | 'rendering' | 'completed' | 'failed' | 'cancelled';

export interface IVideoVersion {
  id: string;
  projectId: string;
  versionNumber: number;
  videoUrl: string;
  thumbnailUrl: string;
  voiceoverUrl: string;
  fileSizeBytes: number;
  renderSource: RenderSource;
  specJson: IVideoSpec;
  changeSummary: string;
  createdByMessageId: string | null;
  status: VersionStatus;
  progress: number;
  progressStage: string;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

export type ChatRole = 'user' | 'assistant' | 'system';

export interface IChatMessage {
  id: string;
  projectId: string;
  role: ChatRole;
  content: string;
  versionId: string | null;
  createdAt: string;
}

export interface IVideoProject {
  id: string;
  ownerId: string;
  companyId: string;
  currentVersionId?: string | null;
  companyName: string;
  companyLogoUrl: string;
  title: string;
  category: VideoCategory;
  style: VideoStyle;
  branding: IBrandingConfig;
  prompt: string;
  callToAction: string;
  duration: VideoDuration;
  aspectRatio: AspectRatio;
  musicMood: MusicMood;
  voiceoverEnabled: boolean;
  voiceName: string;
  status: RenderStatus;
  progress: number;
  progressStage: string;
  voiceoverScript: string;
  scenes: IStoryboardScene[];
  outputUrl: string;
  thumbnailUrl: string;
  voiceoverUrl: string;
  renderSource: RenderSource;
  fileSizeBytes: number;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

export function buildSpecFromProject(project: IVideoProject): IVideoSpec {
  return {
    title: project.title,
    category: project.category,
    style: project.style,
    branding: { ...project.branding },
    callToAction: project.callToAction,
    duration: project.duration,
    aspectRatio: project.aspectRatio,
    musicMood: project.musicMood,
    voiceoverEnabled: project.voiceoverEnabled,
    voiceName: project.voiceName,
    voiceoverScript: project.voiceoverScript,
    scenes: (project.scenes || []).map((s, idx) => ({
      ...s,
      index: idx + 1,
    })),
  };
}
