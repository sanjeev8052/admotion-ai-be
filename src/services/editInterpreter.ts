import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import type {
  AspectRatio,
  BrandFont,
  IChatMessage,
  IVideoSpec,
  LogoPosition,
  MusicMood,
  VideoDuration,
  VideoStyle,
} from '../types/models.js';

const VideoStyleEnum = z.enum(['Cinematic', 'Corporate', 'Modern', 'Luxury', 'Minimal', 'Dynamic']);
const AspectRatioEnum = z.enum(['9:16', '16:9', '1:1']);
const MusicMoodEnum = z.enum([
  'Ambient Corporate',
  'Minimal Pulse',
  'Warm Cinematic',
  'Dynamic Electronic',
  'None',
]);
const DurationEnum = z.union([z.literal(15), z.literal(30), z.literal(60)]);
const FontEnum = z.enum(['Modern Sans', 'Editorial Serif', 'Condensed Display', 'Technical Mono']);
const LogoPosEnum = z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center']);
const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const EditOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('update_scene_text'),
    sceneIndex: z.number().int().min(1).max(8),
    headline: z.string().min(1).max(120).optional(),
    subtext: z.string().max(200).optional(),
    voiceoverLine: z.string().max(480).optional(),
    visualQuery: z.string().max(120).optional(),
  }),
  z.object({
    type: z.literal('update_scene_style'),
    sceneIndex: z.number().int().min(1).max(8),
    headlineScale: z.number().min(0.6).max(1.8),
  }),
  z.object({
    type: z.literal('change_title'),
    title: z.string().min(1).max(140),
  }),
  z.object({
    type: z.literal('change_cta'),
    callToAction: z.string().min(1).max(100),
  }),
  z.object({
    type: z.literal('change_duration'),
    duration: DurationEnum,
  }),
  z.object({
    type: z.literal('change_music'),
    musicMood: MusicMoodEnum,
  }),
  z.object({
    type: z.literal('change_style'),
    style: VideoStyleEnum,
  }),
  z.object({
    type: z.literal('change_aspect_ratio'),
    aspectRatio: AspectRatioEnum,
  }),
  z.object({
    type: z.literal('change_branding'),
    primaryColor: HexColorSchema.optional(),
    secondaryColor: HexColorSchema.optional(),
    font: FontEnum.optional(),
    logoPosition: LogoPosEnum.optional(),
  }),
  z.object({
    type: z.literal('change_voiceover'),
    enabled: z.boolean().optional(),
    voiceName: z.enum(['Kore', 'Charon', 'Puck', 'Fenrir', 'Zephyr']).optional(),
    script: z.string().max(2400).optional(),
  }),
  z.object({
    type: z.literal('reorder_scenes'),
    order: z.array(z.number().int().min(1).max(8)).min(1).max(8),
  }),
  z.object({
    type: z.literal('regenerate_scene'),
    sceneIndex: z.number().int().min(1).max(8),
    visualQuery: z.string().min(2).max(120).optional(),
  }),
]);

export type EditOperation = z.infer<typeof EditOperationSchema>;

export const InterpreterResponseSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('edit'),
    assistantMessage: z.string().min(1).max(600),
    changeSummary: z.string().min(1).max(200),
    operations: z.array(EditOperationSchema).min(1).max(12),
  }),
  z.object({
    kind: z.literal('clarify'),
    assistantMessage: z.string().min(1).max(600),
  }),
]);

export type InterpreterResponse = z.infer<typeof InterpreterResponseSchema>;

export interface AppliedEditResult {
  spec: IVideoSpec;
  requiresAudioRegen: boolean;
  requiresFullMediaRefetch: boolean;
  regeneratedSceneIndices: number[];
  summaryParts: string[];
}

function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() || '';
}

function rescaleScenesToDuration(scenes: IVideoSpec['scenes'], targetDuration: VideoDuration) {
  if (scenes.length === 0) return scenes;
  const currentTotal = scenes.reduce((acc, s) => acc + Math.max(1, s.durationSeconds), 0) || targetDuration;
  const next = scenes.map((s) => ({
    ...s,
    durationSeconds: Math.max(3, Math.round((Math.max(1, s.durationSeconds) / currentTotal) * targetDuration)),
  }));
  const diff = targetDuration - next.reduce((acc, s) => acc + s.durationSeconds, 0);
  if (diff !== 0) {
    next[next.length - 1].durationSeconds = Math.max(3, next[next.length - 1].durationSeconds + diff);
  }
  return next;
}

export function applyEditOperations(
  baseSpec: IVideoSpec,
  operations: EditOperation[]
): AppliedEditResult {
  // Deep copy so the original version spec is never mutated
  const spec: IVideoSpec = {
    ...baseSpec,
    branding: { ...baseSpec.branding },
    scenes: baseSpec.scenes.map((s) => ({ ...s, regenerateMedia: false })),
  };

  let requiresAudioRegen = false;
  let requiresFullMediaRefetch = false;
  const regeneratedSceneIndices = new Set<number>();
  const summaryParts: string[] = [];

  for (const op of operations) {
    switch (op.type) {
      case 'update_scene_text': {
        const idx = op.sceneIndex - 1;
        if (idx < 0 || idx >= spec.scenes.length) break;
        const target = spec.scenes[idx];
        if (op.headline !== undefined) target.headline = op.headline.trim().slice(0, 120);
        if (op.subtext !== undefined) target.subtext = op.subtext.trim().slice(0, 200);
        if (op.voiceoverLine !== undefined) {
          target.voiceoverLine = op.voiceoverLine.trim().slice(0, 480);
          requiresAudioRegen = true;
        }
        if (op.visualQuery !== undefined) {
          target.visualQuery = op.visualQuery.trim().slice(0, 120);
          target.regenerateMedia = true;
          regeneratedSceneIndices.add(op.sceneIndex);
        }
        summaryParts.push(`Updated scene ${op.sceneIndex} text`);
        break;
      }

      case 'update_scene_style': {
        const idx = op.sceneIndex - 1;
        if (idx < 0 || idx >= spec.scenes.length) break;
        spec.scenes[idx].headlineScale = Math.max(0.6, Math.min(1.8, op.headlineScale));
        summaryParts.push(
          `Adjusted scene ${op.sceneIndex} headline size (${Math.round(spec.scenes[idx].headlineScale! * 100)}%)`
        );
        break;
      }

      case 'change_title': {
        spec.title = op.title.trim().slice(0, 140);
        summaryParts.push(`Updated title to "${spec.title}"`);
        break;
      }

      case 'change_cta': {
        spec.callToAction = op.callToAction.trim().slice(0, 100);
        summaryParts.push(`Updated call-to-action to "${spec.callToAction}"`);
        break;
      }

      case 'change_duration': {
        if (spec.duration !== op.duration) {
          spec.duration = op.duration;
          spec.scenes = rescaleScenesToDuration(spec.scenes, op.duration);
          requiresAudioRegen = true;
          summaryParts.push(`Changed duration to ${op.duration}s`);
        }
        break;
      }

      case 'change_music': {
        if (spec.musicMood !== op.musicMood) {
          spec.musicMood = op.musicMood;
          summaryParts.push(`Changed music mood to ${op.musicMood}`);
        }
        break;
      }

      case 'change_style': {
        if (spec.style !== op.style) {
          spec.style = op.style;
          summaryParts.push(`Switched style to ${op.style}`);
        }
        break;
      }

      case 'change_aspect_ratio': {
        if (spec.aspectRatio !== op.aspectRatio) {
          spec.aspectRatio = op.aspectRatio;
          requiresFullMediaRefetch = true;
          summaryParts.push(`Switched format to ${op.aspectRatio}`);
        }
        break;
      }

      case 'change_branding': {
        if (op.primaryColor) spec.branding.primaryColor = op.primaryColor;
        if (op.secondaryColor) spec.branding.secondaryColor = op.secondaryColor;
        if (op.font) spec.branding.font = op.font as BrandFont;
        if (op.logoPosition) spec.branding.logoPosition = op.logoPosition as LogoPosition;
        summaryParts.push('Updated brand styling');
        break;
      }

      case 'change_voiceover': {
        if (op.enabled !== undefined) {
          spec.voiceoverEnabled = op.enabled;
          if (op.enabled) requiresAudioRegen = true;
        }
        if (op.voiceName) {
          spec.voiceName = op.voiceName;
          requiresAudioRegen = true;
        }
        if (op.script !== undefined) {
          spec.voiceoverScript = op.script.trim().slice(0, 2400);
          requiresAudioRegen = true;
        }
        summaryParts.push('Updated voiceover settings');
        break;
      }

      case 'reorder_scenes': {
        if (op.order.length === spec.scenes.length) {
          const seen = new Set(op.order);
          const valid = seen.size === spec.scenes.length && op.order.every((n) => n >= 1 && n <= spec.scenes.length);
          if (valid) {
            spec.scenes = op.order.map((origIdx, newPos) => ({
              ...spec.scenes[origIdx - 1],
              index: newPos + 1,
            }));
            requiresAudioRegen = true;
            summaryParts.push('Reordered scenes');
          }
        }
        break;
      }

      case 'regenerate_scene': {
        const idx = op.sceneIndex - 1;
        if (idx < 0 || idx >= spec.scenes.length) break;
        if (op.visualQuery) spec.scenes[idx].visualQuery = op.visualQuery.trim().slice(0, 120);
        spec.scenes[idx].regenerateMedia = true;
        regeneratedSceneIndices.add(op.sceneIndex);
        summaryParts.push(`Regenerated scene ${op.sceneIndex} visuals`);
        break;
      }
    }
  }

  // Keep combined voiceoverScript synced when any scene voiceoverLine changed without explicit script override
  if (
    requiresAudioRegen &&
    !operations.some((op) => op.type === 'change_voiceover' && op.script !== undefined)
  ) {
    const combined = spec.scenes
      .map((s) => s.voiceoverLine)
      .filter(Boolean)
      .join(' ')
      .trim();
    if (combined) {
      spec.voiceoverScript = combined;
    }
  }

  return {
    spec,
    requiresAudioRegen,
    requiresFullMediaRefetch,
    regeneratedSceneIndices: Array.from(regeneratedSceneIndices),
    summaryParts,
  };
}

function tryHeuristicInterpretation(
  instruction: string,
  spec: IVideoSpec
): InterpreterResponse | null {
  const lower = instruction.toLowerCase().trim();
  const ops: EditOperation[] = [];
  const notes: string[] = [];

  if (/\b9\s*:\s*16\b|vertical|reel|tiktok|shorts/.test(lower)) {
    ops.push({ type: 'change_aspect_ratio', aspectRatio: '9:16' });
    notes.push('switch the format to 9:16 vertical');
  } else if (/\b16\s*:\s*9\b|landscape|youtube|widescreen/.test(lower)) {
    ops.push({ type: 'change_aspect_ratio', aspectRatio: '16:9' });
    notes.push('switch the format to 16:9 landscape');
  } else if (/\b1\s*:\s*1\b|square|instagram post/.test(lower)) {
    ops.push({ type: 'change_aspect_ratio', aspectRatio: '1:1' });
    notes.push('switch the format to 1:1 square');
  }

  if (/shorter|faster cut/.test(lower)) {
    const target: VideoDuration = spec.duration === 60 ? 30 : 15;
    ops.push({ type: 'change_duration', duration: target });
    notes.push(`shorten the video to ${target}s`);
  } else if (/longer/.test(lower)) {
    const target: VideoDuration = spec.duration === 15 ? 30 : 60;
    ops.push({ type: 'change_duration', duration: target });
    notes.push(`extend the video to ${target}s`);
  }

  if (/energetic|dynamic|punchy|high energy/.test(lower)) {
    ops.push({ type: 'change_style', style: 'Dynamic' });
    ops.push({ type: 'change_music', musicMood: 'Dynamic Electronic' });
    notes.push('switch to Dynamic style with Dynamic Electronic music');
  } else if (/luxury|premium|elegant/.test(lower)) {
    ops.push({ type: 'change_style', style: 'Luxury' });
    ops.push({ type: 'change_music', musicMood: 'Warm Cinematic' });
    notes.push('switch to Luxury style with Warm Cinematic music');
  } else if (/cinematic|dramatic/.test(lower)) {
    ops.push({ type: 'change_style', style: 'Cinematic' });
    notes.push('switch to Cinematic style');
  } else if (/minimal|clean/.test(lower)) {
    ops.push({ type: 'change_style', style: 'Minimal' });
    notes.push('switch to Minimal style');
  } else if (/corporate|professional/.test(lower)) {
    ops.push({ type: 'change_style', style: 'Corporate' });
    notes.push('switch to Corporate style');
  } else if (/modern/.test(lower)) {
    ops.push({ type: 'change_style', style: 'Modern' });
    notes.push('switch to Modern style');
  }

  if (/no music|mute music|remove music|silent/.test(lower)) {
    ops.push({ type: 'change_music', musicMood: 'None' });
    notes.push('remove background music');
  } else if (/ambient/.test(lower)) {
    ops.push({ type: 'change_music', musicMood: 'Ambient Corporate' });
    notes.push('change music to Ambient Corporate');
  } else if (/pulse/.test(lower)) {
    ops.push({ type: 'change_music', musicMood: 'Minimal Pulse' });
    notes.push('change music to Minimal Pulse');
  } else if (/warm/.test(lower)) {
    ops.push({ type: 'change_music', musicMood: 'Warm Cinematic' });
    notes.push('change music to Warm Cinematic');
  } else if (/electronic/.test(lower)) {
    ops.push({ type: 'change_music', musicMood: 'Dynamic Electronic' });
    notes.push('change music to Dynamic Electronic');
  }

  if (/(first|scene\s*1).*(bigger|larger|increase)/.test(lower)) {
    ops.push({ type: 'update_scene_style', sceneIndex: 1, headlineScale: 1.3 });
    notes.push('make scene 1 headline text larger');
  }

  const ctaMatch = instruction.match(/(?:tagline|cta|call to action)\s*(?:to|as)\s*['"]([^'"]{2,90})['"]/i);
  if (ctaMatch?.[1]) {
    ops.push({ type: 'change_cta', callToAction: ctaMatch[1].trim() });
    notes.push(`update the tagline/CTA to "${ctaMatch[1].trim()}"`);
  }

  const headlineMatch = instruction.match(/headline\s*(?:to|as)\s*['"]([^'"]{2,100})['"]/i);
  if (headlineMatch?.[1]) {
    ops.push({ type: 'update_scene_text', sceneIndex: 1, headline: headlineMatch[1].trim() });
    notes.push(`update scene 1 headline to "${headlineMatch[1].trim()}"`);
  }

  if (ops.length === 0) return null;

  return {
    kind: 'edit',
    assistantMessage: `Got it! I'll ${notes.join(', ')} and render a new version.`,
    changeSummary: notes.join('; ').slice(0, 190),
    operations: ops,
  };
}

function buildSystemPrompt(): string {
  return `You are an expert AI video editor for AdMotion AI.
Convert the user's natural-language edit instruction into strict JSON matching the schema.

Allowed operations (use ONLY these exact "type" values):
- update_scene_text: { type, sceneIndex (1-based), headline?, subtext?, voiceoverLine?, visualQuery? }
- update_scene_style: { type, sceneIndex (1-based), headlineScale (0.6..1.8, e.g. 1.3 for bigger) }
- change_title: { type, title }
- change_cta: { type, callToAction }  (also use for "tagline" requests)
- change_duration: { type, duration (15 | 30 | 60) }
- change_music: { type, musicMood ("Ambient Corporate" | "Minimal Pulse" | "Warm Cinematic" | "Dynamic Electronic" | "None") }
- change_style: { type, style ("Cinematic" | "Corporate" | "Modern" | "Luxury" | "Minimal" | "Dynamic") }
- change_aspect_ratio: { type, aspectRatio ("9:16" | "16:9" | "1:1") }
- change_branding: { type, primaryColor? (#RRGGBB), secondaryColor? (#RRGGBB), font?, logoPosition? }
- change_voiceover: { type, enabled?, voiceName? ("Kore"|"Charon"|"Puck"|"Fenrir"|"Zephyr"), script? }
- reorder_scenes: { type, order (array of 1-based scene indices covering every scene) }
- regenerate_scene: { type, sceneIndex (1-based), visualQuery? }

Rules:
- If the request is ambiguous (e.g., "change the headline text" without saying which scene or what text) or impossible (e.g., "add a live webcam actor"), return kind="clarify" with a helpful short question in assistantMessage and NO operations.
- Otherwise return kind="edit", a concise friendly assistantMessage describing what you will change, a short changeSummary (<= 140 chars), and the operations array.
- Never invent extra fields. Keep sceneIndex within the current scene count.`;
}

function buildUserPrompt(
  spec: IVideoSpec,
  instruction: string,
  history: Pick<IChatMessage, 'role' | 'content'>[],
  retryError?: string
): string {
  const historyLimit = Number(process.env.CHAT_HISTORY_LIMIT || 10);
  const recentHistory = history
    .slice(-Math.max(2, Math.min(20, historyLimit)))
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 300)}`)
    .join('\n');

  const base = `Current Video Spec JSON:
${JSON.stringify(spec, null, 2)}

Recent Chat History:
${recentHistory || '(empty)'}

User Edit Instruction:
${instruction}`;

  if (retryError) {
    return `${base}

PREVIOUS OUTPUT WAS INVALID: ${retryError}
Return ONLY valid JSON matching the required schema.`;
  }
  return base;
}

export async function interpretEditInstruction(params: {
  spec: IVideoSpec;
  instruction: string;
  history: Pick<IChatMessage, 'role' | 'content'>[];
}): Promise<InterpreterResponse> {
  const apiKey = getGeminiApiKey();

  if (!apiKey) {
    const heuristic = tryHeuristicInterpretation(params.instruction, params.spec);
    if (heuristic) return heuristic;
    return {
      kind: 'clarify',
      assistantMessage:
        'Could you be a bit more specific? For example: "Switch to 9:16", "Make it more energetic", "Make it shorter", or "Change the tagline to \'Build faster\'".',
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'admotion-ai-server' } },
  });

  const schema = {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['edit', 'clarify'] },
      assistantMessage: { type: 'string' },
      changeSummary: { type: 'string' },
      operations: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            type: { type: 'string' },
            sceneIndex: { type: 'integer' },
            headline: { type: 'string' },
            subtext: { type: 'string' },
            voiceoverLine: { type: 'string' },
            visualQuery: { type: 'string' },
            headlineScale: { type: 'number' },
            title: { type: 'string' },
            callToAction: { type: 'string' },
            duration: { type: 'integer' },
            musicMood: { type: 'string' },
            style: { type: 'string' },
            aspectRatio: { type: 'string' },
            primaryColor: { type: 'string' },
            secondaryColor: { type: 'string' },
            font: { type: 'string' },
            logoPosition: { type: 'string' },
            enabled: { type: 'boolean' },
            voiceName: { type: 'string' },
            script: { type: 'string' },
            order: { type: 'array', items: { type: 'integer' } },
          },
          required: ['type'],
        },
      },
    },
    required: ['kind', 'assistantMessage'],
  };

  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: buildUserPrompt(params.spec, params.instruction, params.history, lastError || undefined),
        system_instruction: buildSystemPrompt(),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        lastError = 'Empty model output';
        continue;
      }

      const parsedJson = JSON.parse(rawText);
      const validated = InterpreterResponseSchema.safeParse(parsedJson);
      if (validated.success) {
        return validated.data;
      }
      lastError = validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      console.warn(`[EditInterpreter] Attempt ${attempt + 1} schema invalid:`, lastError);
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Unexpected LLM error';
      console.warn(`[EditInterpreter] Attempt ${attempt + 1} failed:`, lastError);
    }
  }

  // Fallback to deterministic heuristics if LLM failed twice
  const heuristic = tryHeuristicInterpretation(params.instruction, params.spec);
  if (heuristic) return heuristic;

  return {
    kind: 'clarify',
    assistantMessage:
      'I could not safely parse that edit request. Could you rephrase it with specifics (e.g. which scene to edit, exact text, style, music, or format like 9:16)?',
  };
}
