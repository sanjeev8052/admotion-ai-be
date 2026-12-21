import fs from 'fs';
import path from 'path';
import type { AspectRatio, IStoryboardScene, VideoCategory, VideoStyle } from '../types/models.js';

interface PixabayVideoFile {
  url?: string;
  width?: number;
  height?: number;
  size?: number;
  thumbnail?: string;
}

interface PixabayVideoHit {
  id: number;
  pageURL?: string;
  type?: string;
  tags?: string;
  duration?: number;
  picture_id?: string;
  videos?: {
    large?: PixabayVideoFile;
    medium?: PixabayVideoFile;
    small?: PixabayVideoFile;
    tiny?: PixabayVideoFile;
  };
}

interface PixabayImageHit {
  id: number;
  pageURL?: string;
  type?: string;
  tags?: string;
  webformatURL?: string;
  largeImageURL?: string;
  imageWidth?: number;
  imageHeight?: number;
}

export const FALLBACK_IMAGES_DIR = process.env.FALLBACK_IMAGES_DIR?.trim()
  ? path.resolve(process.env.FALLBACK_IMAGES_DIR.trim())
  : path.resolve(process.cwd(), 'assets', 'images');

const ALLOWED_MEDIA_HOSTS = new Set([
  'cdn.pixabay.com',
  'pixabay.com',
  'i.vimeocdn.com',
]);

// Bounded ring buffer of recently used Pixabay asset IDs across consecutive renders
// so generating multiple videos for similar prompts yields fresh visuals every time.
const MAX_RECENT_IDS = 80;
const recentMediaIds: string[] = [];

function rememberMediaId(key: string): void {
  if (recentMediaIds.includes(key)) return;
  recentMediaIds.push(key);
  if (recentMediaIds.length > MAX_RECENT_IDS) {
    recentMediaIds.shift();
  }
}

function getPixabayApiKey(): string {
  return process.env.PEXABAY_API_KEY?.trim() || process.env.PIXABAY_API_KEY?.trim() || '';
}

function isAllowedHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_MEDIA_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function getTargetDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
  if (aspectRatio === '9:16') return { width: 720, height: 1280 };
  if (aspectRatio === '1:1') return { width: 960, height: 960 };
  return { width: 1280, height: 720 };
}

function getPixabayImageOrientation(aspectRatio: AspectRatio): 'horizontal' | 'vertical' | 'all' {
  if (aspectRatio === '9:16') return 'vertical';
  if (aspectRatio === '16:9') return 'horizontal';
  return 'all';
}

const STYLE_QUERY_MODIFIERS: Record<VideoStyle, string[]> = {
  Cinematic: ['cinematic', 'dramatic light', 'film'],
  Corporate: ['business', 'modern office', 'professional'],
  Modern: ['modern', 'creative', 'minimal'],
  Luxury: ['luxury', 'elegant dark', 'premium'],
  Minimal: ['minimal', 'clean abstract', 'bright'],
  Dynamic: ['dynamic motion', 'energetic', 'neon urban'],
};

const CATEGORY_FALLBACK_QUERIES: Record<VideoCategory, string[]> = {
  'Hiring advertisement': ['team collaboration office', 'software developer workspace', 'creative startup team', 'modern workplace meeting'],
  'Company promotion': ['modern architecture glass', 'city skyline aerial', 'business conference team', 'technology office'],
  'Product promotion': ['product studio lighting', 'minimal gadget closeup', 'modern design studio', 'luxury aesthetic object'],
  'Service promotion': ['client consultation office', 'digital strategy laptop', 'professional service team', 'modern business meeting'],
  'Brand awareness': ['sunrise city skyline', 'abstract light motion', 'architecture perspective', 'creative studio lifestyle'],
};

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sanitizeQuery(raw: string): string {
  return raw
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 95);
}

function buildSearchQueries(
  sceneQuery: string,
  category: VideoCategory,
  style: VideoStyle,
  industry: string | undefined,
  sceneIdx: number
): string[] {
  const styleMods = STYLE_QUERY_MODIFIERS[style] || STYLE_QUERY_MODIFIERS.Modern;
  const catFallbacks = CATEGORY_FALLBACK_QUERIES[category] || CATEGORY_FALLBACK_QUERIES['Company promotion'];
  const base = sanitizeQuery(sceneQuery);
  const styleMod = styleMods[sceneIdx % styleMods.length];
  const industryClean = sanitizeQuery((industry || '').split('&')[0] || '');

  const rawList = [
    base && styleMod && !base.toLowerCase().includes(styleMod.split(' ')[0]) ? `${base} ${styleMod}` : base,
    base,
    industryClean ? `${industryClean} ${styleMod}` : '',
    catFallbacks[sceneIdx % catFallbacks.length],
    catFallbacks[(sceneIdx + 1) % catFallbacks.length],
    styleMod,
  ];

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const q of rawList) {
    const clean = sanitizeQuery(q);
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      unique.push(clean);
    }
  }
  return unique;
}

export interface FetchedMediaAsset {
  sceneIndex: number;
  type: 'video' | 'image';
  localPath: string;
  sourceUrl: string;
  provider: 'pixabay_video' | 'pixabay_image' | 'studio_fallback';
}

function pickLocalStudioImage(
  category: VideoCategory,
  style: VideoStyle,
  sceneIdx: number,
  usedLocalFiles: Set<string>
): string {
  if (!fs.existsSync(FALLBACK_IMAGES_DIR)) return '';
  const files = fs.readdirSync(FALLBACK_IMAGES_DIR).filter((f) => /\.(jpe?g|png)$/i.test(f));
  if (files.length === 0) return '';

  const findByPrefix = (prefix: string) => files.find((f) => f.startsWith(prefix));
  const hiring = findByPrefix('scene_hiring_team');
  const product = findByPrefix('scene_product_luxury');
  const city = findByPrefix('scene_brand_city');
  const studio = findByPrefix('hero_studio_film');

  let ordered: string[] = [];
  if (category === 'Hiring advertisement') {
    ordered = [hiring, studio, city, product].filter(Boolean) as string[];
  } else if (category === 'Product promotion' || style === 'Luxury') {
    ordered = [product, studio, city, hiring].filter(Boolean) as string[];
  } else if (category === 'Brand awareness' || category === 'Company promotion') {
    ordered = [city, hiring, product, studio].filter(Boolean) as string[];
  } else {
    ordered = [studio, city, hiring, product].filter(Boolean) as string[];
  }

  if (ordered.length === 0) ordered = files;
  const unused = ordered.filter((f) => !usedLocalFiles.has(f));
  const pool = unused.length > 0 ? unused : ordered;
  const chosen = pool[sceneIdx % pool.length];
  usedLocalFiles.add(chosen);
  return path.join(FALLBACK_IMAGES_DIR, chosen);
}

export function getPublicAssetUrlForLocalPath(localPath: string): string {
  const fileName = path.basename(localPath);
  if (localPath && localPath.startsWith(FALLBACK_IMAGES_DIR)) {
    return `/assets/images/${fileName}`;
  }
  return '';
}

function pickBestPixabayVideo(
  hit: PixabayVideoHit,
  targetWidth: number,
  aspectRatio: AspectRatio
): PixabayVideoFile | null {
  if (!hit.videos) return null;
  const candidates = [
    hit.videos.medium,
    hit.videos.large,
    hit.videos.small,
    hit.videos.tiny,
  ].filter((v): v is PixabayVideoFile => Boolean(v?.url && isAllowedHttpsUrl(v.url)));

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aPortrait = (a.height || 0) > (a.width || 0);
    const bPortrait = (b.height || 0) > (b.width || 0);
    const wantPortrait = aspectRatio === '9:16';
    const orientScoreA = aPortrait === wantPortrait ? 0 : 600;
    const orientScoreB = bPortrait === wantPortrait ? 0 : 600;
    const sizeDiffA = Math.abs((a.width || targetWidth) - targetWidth);
    const sizeDiffB = Math.abs((b.width || targetWidth) - targetWidth);
    return (sizeDiffA + orientScoreA) - (sizeDiffB + orientScoreB);
  });
  return candidates[0];
}

function getPixabayThumbnailUrl(hit: PixabayVideoHit, picked: PixabayVideoFile): string {
  if (picked.thumbnail && isAllowedHttpsUrl(picked.thumbnail)) {
    return picked.thumbnail;
  }
  if (hit.videos?.medium?.thumbnail && isAllowedHttpsUrl(hit.videos.medium.thumbnail)) {
    return hit.videos.medium.thumbnail;
  }
  if (hit.picture_id) {
    return `https://i.vimeocdn.com/video/${hit.picture_id}_640x360.jpg`;
  }
  return '';
}

async function downloadMediaToPath(url: string, targetPath: string, minBytes = 10_000): Promise<boolean> {
  if (!isAllowedHttpsUrl(url)) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength < minBytes) return false;
    fs.writeFileSync(targetPath, Buffer.from(arrayBuffer));
    return true;
  } catch {
    return false;
  }
}

async function tryFetchPixabayVideo(params: {
  pixabayKey: string;
  queries: string[];
  aspectRatio: AspectRatio;
  targetWidth: number;
  workDir: string;
  sceneIdx: number;
  usedIdsInVideo: Set<string>;
}): Promise<{ localPath: string; sourceUrl: string } | null> {
  const wantPortrait = params.aspectRatio === '9:16';

  for (const query of params.queries) {
    try {
      const page = String(1 + Math.floor(Math.random() * 2));
      const searchParams = new URLSearchParams({
        key: params.pixabayKey,
        q: query,
        video_type: 'film',
        per_page: '12',
        page,
        safesearch: 'true',
      });
      const res = await fetch(`https://pixabay.com/api/videos/?${searchParams.toString()}`, {
        signal: AbortSignal.timeout(12_000),
      });

      let hits: PixabayVideoHit[] = [];
      if (res.ok) {
        const data = (await res.json()) as { hits?: PixabayVideoHit[] };
        hits = Array.isArray(data.hits) ? data.hits : [];
      } else {
        const errBody = await res.text().catch(() => '');
        console.warn(
          `[Pixabay Videos] HTTP ${res.status} for query "${query}": ${errBody.slice(0, 200)}`
        );
        if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 429) {
          return null;
        }
      }

      // If random page returned nothing, retry page 1
      if (hits.length === 0 && page !== '1') {
        searchParams.set('page', '1');
        const retryRes = await fetch(`https://pixabay.com/api/videos/?${searchParams.toString()}`, {
          signal: AbortSignal.timeout(12_000),
        });
        if (retryRes.ok) {
          const retryData = (await retryRes.json()) as { hits?: PixabayVideoHit[] };
          hits = Array.isArray(retryData.hits) ? retryData.hits : [];
        }
      }

      if (hits.length === 0) continue;

      // Prefer clips not used in this video or recent videos, and matching aspect orientation
      const notInVideo = hits.filter((h) => !params.usedIdsInVideo.has(`v:${h.id}`));
      const freshPool = notInVideo.filter((h) => !recentMediaIds.includes(`v:${h.id}`));
      const candidates = shuffleArray(freshPool.length > 0 ? freshPool : notInVideo);

      candidates.sort((a, b) => {
        const aFile = a.videos?.medium || a.videos?.large || a.videos?.small;
        const bFile = b.videos?.medium || b.videos?.large || b.videos?.small;
        const aMatch = Boolean(aFile && ((aFile.height || 0) > (aFile.width || 0)) === wantPortrait);
        const bMatch = Boolean(bFile && ((bFile.height || 0) > (bFile.width || 0)) === wantPortrait);
        return Number(bMatch) - Number(aMatch);
      });

      for (const hit of candidates.slice(0, 3)) {
        const bestFile = pickBestPixabayVideo(hit, params.targetWidth, params.aspectRatio);
        if (!bestFile?.url) continue;
        const targetPath = path.join(params.workDir, `pixabay_video_${params.sceneIdx}.mp4`);
        const ok = await downloadMediaToPath(bestFile.url, targetPath, 20_000);
        if (ok) {
          const key = `v:${hit.id}`;
          params.usedIdsInVideo.add(key);
          rememberMediaId(key);
          return {
            localPath: targetPath,
            sourceUrl: getPixabayThumbnailUrl(hit, bestFile),
          };
        }
      }
    } catch {
      // Try next query
    }
  }

  return null;
}

async function tryFetchPixabayImage(params: {
  pixabayKey: string;
  queries: string[];
  aspectRatio: AspectRatio;
  workDir: string;
  sceneIdx: number;
  usedIdsInVideo: Set<string>;
}): Promise<{ localPath: string; sourceUrl: string } | null> {
  const orientation = getPixabayImageOrientation(params.aspectRatio);

  for (const query of params.queries) {
    try {
      const page = String(1 + Math.floor(Math.random() * 2));
      const searchParams = new URLSearchParams({
        key: params.pixabayKey,
        q: query,
        image_type: 'photo',
        orientation,
        min_width: '1080',
        per_page: '15',
        page,
        safesearch: 'true',
      });
      const res = await fetch(`https://pixabay.com/api/?${searchParams.toString()}`, {
        signal: AbortSignal.timeout(12_000),
      });

      let hits: PixabayImageHit[] = [];
      if (res.ok) {
        const data = (await res.json()) as { hits?: PixabayImageHit[] };
        hits = Array.isArray(data.hits) ? data.hits : [];
      } else {
        const errBody = await res.text().catch(() => '');
        console.warn(
          `[Pixabay Images] HTTP ${res.status} for query "${query}": ${errBody.slice(0, 200)}`
        );
        if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 429) {
          return null;
        }
      }

      if (hits.length === 0 && page !== '1') {
        searchParams.set('page', '1');
        const retryRes = await fetch(`https://pixabay.com/api/?${searchParams.toString()}`, {
          signal: AbortSignal.timeout(12_000),
        });
        if (retryRes.ok) {
          const retryData = (await retryRes.json()) as { hits?: PixabayImageHit[] };
          hits = Array.isArray(retryData.hits) ? retryData.hits : [];
        }
      }

      if (hits.length === 0) continue;

      const notInVideo = hits.filter((h) => !params.usedIdsInVideo.has(`i:${h.id}`));
      const freshPool = notInVideo.filter((h) => !recentMediaIds.includes(`i:${h.id}`));
      const candidates = shuffleArray(freshPool.length > 0 ? freshPool : notInVideo);

      for (const hit of candidates.slice(0, 3)) {
        const url = hit.largeImageURL || hit.webformatURL || '';
        if (!url || !isAllowedHttpsUrl(url)) continue;
        const targetPath = path.join(params.workDir, `pixabay_image_${params.sceneIdx}.jpg`);
        const ok = await downloadMediaToPath(url, targetPath, 15_000);
        if (ok) {
          const key = `i:${hit.id}`;
          params.usedIdsInVideo.add(key);
          rememberMediaId(key);
          return {
            localPath: targetPath,
            sourceUrl: hit.webformatURL || url,
          };
        }
      }
    } catch {
      // Try next query
    }
  }

  return null;
}

function shouldPreferImageForScene(style: VideoStyle, sceneIdx: number, totalScenes: number): boolean {
  // Mix dynamic Pixabay video clips + high-resolution animated Pixabay photography
  // depending on style for richer editorial pacing and visual variety.
  if (totalScenes <= 1) return false;
  if (style === 'Minimal' || style === 'Luxury') {
    return sceneIdx % 2 === 1;
  }
  if (style === 'Modern' || style === 'Corporate') {
    return sceneIdx === totalScenes - 1 || (totalScenes >= 4 && sceneIdx === 2);
  }
  // Cinematic & Dynamic prefer motion video first, using dynamic photos as secondary/accent cuts
  return false;
}

export async function fetchSceneMediaAssets(params: {
  scenes: IStoryboardScene[];
  category: VideoCategory;
  style: VideoStyle;
  aspectRatio: AspectRatio;
  industry?: string;
  workDir: string;
}): Promise<{ assets: FetchedMediaAsset[]; usedPixabay: boolean }> {
  const pixabayKey = getPixabayApiKey();
  const target = getTargetDimensions(params.aspectRatio);
  const assets: FetchedMediaAsset[] = [];
  const usedIdsInVideo = new Set<string>();
  const usedLocalFiles = new Set<string>();
  let pixabayHits = 0;

  for (let i = 0; i < params.scenes.length; i++) {
    const scene = params.scenes[i];
    const queries = buildSearchQueries(
      scene.visualQuery || params.category,
      params.category,
      params.style,
      params.industry,
      i
    );

    let chosen: FetchedMediaAsset | null = null;

    if (pixabayKey) {
      const preferImage = shouldPreferImageForScene(params.style, i, params.scenes.length);

      if (preferImage) {
        const img = await tryFetchPixabayImage({
          pixabayKey,
          queries,
          aspectRatio: params.aspectRatio,
          workDir: params.workDir,
          sceneIdx: i,
          usedIdsInVideo,
        });
        if (img) {
          chosen = {
            sceneIndex: scene.index,
            type: 'image',
            localPath: img.localPath,
            sourceUrl: img.sourceUrl,
            provider: 'pixabay_image',
          };
          pixabayHits++;
        }
      }

      if (!chosen) {
        const vid = await tryFetchPixabayVideo({
          pixabayKey,
          queries,
          aspectRatio: params.aspectRatio,
          targetWidth: target.width,
          workDir: params.workDir,
          sceneIdx: i,
          usedIdsInVideo,
        });
        if (vid) {
          chosen = {
            sceneIndex: scene.index,
            type: 'video',
            localPath: vid.localPath,
            sourceUrl: vid.sourceUrl,
            provider: 'pixabay_video',
          };
          pixabayHits++;
        }
      }

      // If video search missed, dynamically fall back to Pixabay high-res photo search
      if (!chosen && !preferImage) {
        const img = await tryFetchPixabayImage({
          pixabayKey,
          queries,
          aspectRatio: params.aspectRatio,
          workDir: params.workDir,
          sceneIdx: i,
          usedIdsInVideo,
        });
        if (img) {
          chosen = {
            sceneIndex: scene.index,
            type: 'image',
            localPath: img.localPath,
            sourceUrl: img.sourceUrl,
            provider: 'pixabay_image',
          };
          pixabayHits++;
        }
      }
    }

    if (chosen) {
      assets.push(chosen);
    } else {
      const localStill = pickLocalStudioImage(params.category, params.style, i, usedLocalFiles);
      assets.push({
        sceneIndex: scene.index,
        type: 'image',
        localPath: localStill,
        sourceUrl: getPublicAssetUrlForLocalPath(localStill),
        provider: 'studio_fallback',
      });
    }
  }

  return { assets, usedPixabay: pixabayHits > 0 };
}

export function isPixabayConfigured(): boolean {
  return Boolean(getPixabayApiKey());
}
