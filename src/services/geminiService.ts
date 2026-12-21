import { GoogleGenAI } from '@google/genai';
import type { IStoryboardScene, VideoCategory, VideoDuration, VideoStyle } from '../types/models.js';

function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() || '';
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'admotion-ai-server' } },
  });
}

function getAudioAiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'admotion-ai-server' } },
  });
}

export interface GeneratedStoryboard {
  title: string;
  callToAction: string;
  voiceoverScript: string;
  scenes: IStoryboardScene[];
}

export async function generateStoryboardWithAI(params: {
  companyName: string;
  companyDescription: string;
  industry: string;
  category: VideoCategory;
  style: VideoStyle;
  duration: VideoDuration;
  prompt: string;
}): Promise<GeneratedStoryboard> {
  const sceneCount = params.duration === 15 ? 3 : params.duration === 30 ? 4 : 6;
  const perScene = Math.round(params.duration / sceneCount);

  const ai = getAiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const systemInstruction = `You are a senior commercial video director writing tight, punchy promotional and recruitment scripts for companies.
Write clear, concrete, human-sounding advertising copy without clichés or generic hype buzzwords.
Return valid JSON matching the exact schema requested.
Each scene durationSeconds must sum to exactly ${params.duration} seconds across ${sceneCount} scenes.`;

  const userPrompt = `Create a ${params.duration}-second ${params.style.toLowerCase()} ${params.category.toLowerCase()} video storyboard.
Company: ${params.companyName}
Industry: ${params.industry}
Company Description: ${params.companyDescription || 'Modern company growing its reach.'}
Creative Brief: ${params.prompt}

Requirements:
- Exactly ${sceneCount} scenes summing to ${params.duration} seconds (around ${perScene}s each).
- headline: max 6 words, bold on-screen overlay text.
- subtext: max 10 words, supporting line under the headline.
- voiceoverLine: natural spoken narration fitting the scene duration (~2.3 words per second).
- visualQuery: 2-4 concise Pixabay stock video search keywords (e.g., "modern office collaboration", "minimal product studio").
- callToAction: concise closing CTA (max 5 words).`;

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: userPrompt,
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          callToAction: { type: 'string' },
          voiceoverScript: { type: 'string' },
          scenes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                index: { type: 'integer' },
                headline: { type: 'string' },
                subtext: { type: 'string' },
                voiceoverLine: { type: 'string' },
                visualQuery: { type: 'string' },
                durationSeconds: { type: 'number' },
              },
              required: ['index', 'headline', 'subtext', 'voiceoverLine', 'visualQuery', 'durationSeconds'],
            },
          },
        },
        required: ['title', 'callToAction', 'voiceoverScript', 'scenes'],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('The AI script generator returned an empty response.');
  }

  const parsed = JSON.parse(rawText) as GeneratedStoryboard;
  if (!Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    throw new Error('Invalid storyboard structure returned by AI.');
  }

  const normalizedScenes = parsed.scenes.slice(0, sceneCount).map((s, idx) => ({
    index: idx + 1,
    headline: String(s.headline || params.companyName).slice(0, 120),
    subtext: String(s.subtext || '').slice(0, 200),
    voiceoverLine: String(s.voiceoverLine || '').slice(0, 480),
    visualQuery: String(s.visualQuery || params.industry).slice(0, 120),
    durationSeconds: Math.max(3, Math.round(Number(s.durationSeconds) || perScene)),
  }));

  const sum = normalizedScenes.reduce((acc, s) => acc + s.durationSeconds, 0);
  if (sum !== params.duration) {
    const diff = params.duration - sum;
    normalizedScenes[normalizedScenes.length - 1].durationSeconds = Math.max(
      3,
      normalizedScenes[normalizedScenes.length - 1].durationSeconds + diff
    );
  }

  const combinedScript =
    parsed.voiceoverScript?.trim() ||
    normalizedScenes
      .map((s) => s.voiceoverLine)
      .filter(Boolean)
      .join(' ');

  return {
    title: String(parsed.title || `${params.companyName} — ${params.category}`).slice(0, 140),
    callToAction: String(parsed.callToAction || 'Visit us today').slice(0, 100),
    voiceoverScript: combinedScript,
    scenes: normalizedScenes,
  };
}

export async function synthesizeVoiceoverWav(params: {
  script: string;
  voiceName?: string;
  style?: VideoStyle;
}): Promise<Buffer | null> {
  const audioAi = getAudioAiClient();
  if (!audioAi) {
    return null;
  }
  const cleanScript = params.script.trim().slice(0, 1600);
  if (!cleanScript) return null;

  const allowedVoices = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];
  const selectedVoice = allowedVoices.includes(params.voiceName || '') ? params.voiceName! : 'Kore';

  const voiceDirection =
    params.style === 'Luxury'
      ? 'Calm, confident, refined commercial narrator'
      : params.style === 'Dynamic'
        ? 'Energetic, crisp, modern commercial voiceover'
        : params.style === 'Corporate'
          ? 'Clear, trustworthy, executive brand narrator'
          : 'Warm, articulate, modern advertising voiceover';

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text: cleanScript,
        annotations: [
          {
            type: 'speech_metadata',
            style: voiceDirection,
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: 'en-US',
          voice: selectedVoice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) return null;
  return Buffer.from(audio.data, 'base64');
}

export function isGeminiConfigured(): boolean {
  return Boolean(getGeminiApiKey());
}
