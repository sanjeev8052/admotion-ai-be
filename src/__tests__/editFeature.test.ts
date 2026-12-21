import assert from 'assert';
import {
  applyEditOperations,
  interpretEditInstruction,
  InterpreterResponseSchema,
} from '../services/editInterpreter.js';
import { createUserRateLimiter } from '../middleware/rateLimit.js';
import type { IVideoSpec } from '../types/models.js';

function makeSampleSpec(): IVideoSpec {
  return {
    title: 'Propvivo Launch',
    category: 'Company promotion',
    style: 'Modern',
    branding: {
      primaryColor: '#1E40AF',
      secondaryColor: '#0F172A',
      font: 'Modern Sans',
      logoPosition: 'top-left',
    },
    callToAction: 'Learn more today',
    duration: 30,
    aspectRatio: '16:9',
    musicMood: 'Ambient Corporate',
    voiceoverEnabled: true,
    voiceName: 'Kore',
    voiceoverScript: 'Scene one line. Scene two line. Scene three line. Scene four line.',
    scenes: [
      { index: 1, headline: 'Welcome', subtext: 'Modern HOA tools', voiceoverLine: 'Scene one line.', visualQuery: 'office', durationSeconds: 8 },
      { index: 2, headline: 'Automate', subtext: 'Save hours weekly', voiceoverLine: 'Scene two line.', visualQuery: 'laptop', durationSeconds: 7 },
      { index: 3, headline: 'Collaborate', subtext: 'Keep residents aligned', voiceoverLine: 'Scene three line.', visualQuery: 'team', durationSeconds: 8 },
      { index: 4, headline: 'Get started', subtext: 'Book a walkthrough', voiceoverLine: 'Scene four line.', visualQuery: 'city', durationSeconds: 7 },
    ],
  };
}

async function runTests(): Promise<void> {
  // 1. Schema validation
  const validEdit = InterpreterResponseSchema.safeParse({
    kind: 'edit',
    assistantMessage: 'Updating scene 1 and CTA.',
    changeSummary: 'Larger scene 1 text & new tagline',
    operations: [
      { type: 'update_scene_style', sceneIndex: 1, headlineScale: 1.3 },
      { type: 'change_cta', callToAction: 'Manage your HOA smarter' },
    ],
  });
  assert.strictEqual(validEdit.success, true, 'Valid edit payload should pass Zod validation');

  const validClarify = InterpreterResponseSchema.safeParse({
    kind: 'clarify',
    assistantMessage: 'Which scene headline would you like to change?',
  });
  assert.strictEqual(validClarify.success, true, 'Valid clarify payload should pass Zod validation');

  const invalidOp = InterpreterResponseSchema.safeParse({
    kind: 'edit',
    assistantMessage: 'Bad op',
    changeSummary: 'Bad',
    operations: [{ type: 'delete_universe' }],
  });
  assert.strictEqual(invalidOp.success, false, 'Unknown operation type must be rejected');

  // 2. Operation applier preserves immutability & applies all edits cleanly
  const original = makeSampleSpec();
  const originalSnapshot = JSON.stringify(original);

  const applied = applyEditOperations(original, [
    { type: 'update_scene_text', sceneIndex: 1, headline: 'Smart HOA Living', voiceoverLine: 'New first line.' },
    { type: 'update_scene_style', sceneIndex: 1, headlineScale: 1.35 },
    { type: 'change_cta', callToAction: 'Manage your HOA smarter' },
    { type: 'change_duration', duration: 15 },
    { type: 'change_music', musicMood: 'Dynamic Electronic' },
    { type: 'change_style', style: 'Dynamic' },
    { type: 'change_aspect_ratio', aspectRatio: '9:16' },
    { type: 'change_branding', primaryColor: '#2563EB', font: 'Condensed Display' },
    { type: 'regenerate_scene', sceneIndex: 2, visualQuery: 'luxury apartment aerial' },
    { type: 'reorder_scenes', order: [2, 1, 3, 4] },
  ]);

  assert.strictEqual(JSON.stringify(original), originalSnapshot, 'Original spec must NEVER be mutated');
  assert.strictEqual(applied.spec.duration, 15);
  assert.strictEqual(
    applied.spec.scenes.reduce((sum, s) => sum + s.durationSeconds, 0),
    15,
    'Rescaled scene durations must sum to target duration'
  );
  assert.strictEqual(applied.spec.callToAction, 'Manage your HOA smarter');
  assert.strictEqual(applied.spec.style, 'Dynamic');
  assert.strictEqual(applied.spec.aspectRatio, '9:16');
  assert.strictEqual(applied.spec.musicMood, 'Dynamic Electronic');
  assert.strictEqual(applied.spec.branding.primaryColor, '#2563EB');
  assert.strictEqual(applied.spec.branding.font, 'Condensed Display');
  assert.strictEqual(applied.requiresAudioRegen, true);
  assert.strictEqual(applied.requiresFullMediaRefetch, true);
  assert.strictEqual(applied.spec.scenes[0].visualQuery, 'luxury apartment aerial');
  assert.strictEqual(applied.spec.scenes[1].headline, 'Smart HOA Living');
  assert.strictEqual(applied.spec.scenes[1].headlineScale, 1.35);

  // 3. Heuristic fallback (no GEMINI_API_KEY)
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const res1 = await interpretEditInstruction({
      spec: makeSampleSpec(),
      instruction: "Make the first scene text bigger and change the tagline to 'Manage your HOA smarter'",
      history: [],
    });
    assert.strictEqual(res1.kind, 'edit');
    if (res1.kind === 'edit') {
      assert.ok(res1.operations.some((o) => o.type === 'update_scene_style' && o.sceneIndex === 1));
      assert.ok(res1.operations.some((o) => o.type === 'change_cta' && o.callToAction === 'Manage your HOA smarter'));
    }

    const res2 = await interpretEditInstruction({
      spec: makeSampleSpec(),
      instruction: 'Switch to 9:16 and make it more energetic',
      history: [],
    });
    assert.strictEqual(res2.kind, 'edit');
    if (res2.kind === 'edit') {
      assert.ok(res2.operations.some((o) => o.type === 'change_aspect_ratio' && o.aspectRatio === '9:16'));
      assert.ok(res2.operations.some((o) => o.type === 'change_style' && o.style === 'Dynamic'));
    }

    const ambiguous = await interpretEditInstruction({
      spec: makeSampleSpec(),
      instruction: 'make it better somehow',
      history: [],
    });
    assert.strictEqual(ambiguous.kind, 'clarify');
  } finally {
    if (savedKey !== undefined) process.env.GEMINI_API_KEY = savedKey;
  }

  // 4. Rate limiter test
  const limiter = createUserRateLimiter({ windowMs: 10_000, maxRequests: 2 });
  let nextCount = 0;
  let lastStatus = 0;
  const mockReq = { auth: { userId: 'u-rate-test' } } as never;
  const mockRes = {
    setHeader() {},
    status(code: number) {
      lastStatus = code;
      return {
        json() {
          return this;
        },
      };
    },
  } as never;
  limiter(mockReq, mockRes, () => nextCount++);
  limiter(mockReq, mockRes, () => nextCount++);
  limiter(mockReq, mockRes, () => nextCount++);
  assert.strictEqual(nextCount, 2, 'Rate limiter must allow first 2 requests');
  assert.strictEqual(lastStatus, 429, 'Rate limiter must reject 3rd request with 429');

  console.log('ALL_EDIT_FEATURE_TESTS_PASSED');
}

runTests().catch((err) => {
  console.error('EDIT_FEATURE_TEST_FAILED:', err);
  process.exit(1);
});
