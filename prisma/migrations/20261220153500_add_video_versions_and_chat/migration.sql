-- Migration: add video_versions, chat_messages, and current_version_id on video_projects
-- Non-destructive: preserves all existing tables and rows, and backfills v1 for every existing project.

ALTER TABLE video_projects
  ADD COLUMN IF NOT EXISTS current_version_id UUID NULL;

CREATE TABLE IF NOT EXISTS video_versions (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  video_url TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  voiceover_url TEXT NOT NULL DEFAULT '',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  render_source VARCHAR(30) NOT NULL DEFAULT 'studio_ffmpeg',
  spec_json JSONB NOT NULL,
  change_summary TEXT NOT NULL DEFAULT '',
  created_by_message_id UUID NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'rendering', 'completed', 'failed', 'cancelled')
  ),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  progress_stage TEXT NOT NULL DEFAULT 'Queued for rendering',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_video_versions_project_number UNIQUE (project_id, version_number)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES video_projects(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  version_id UUID NULL REFERENCES video_versions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_video_projects_current_version_id ON video_projects (current_version_id);
CREATE INDEX IF NOT EXISTS idx_video_versions_project_id ON video_versions (project_id);
CREATE INDEX IF NOT EXISTS idx_video_versions_status ON video_versions (status);
CREATE INDEX IF NOT EXISTS idx_chat_messages_project_created_at ON chat_messages (project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_messages_version_id ON chat_messages (version_id);

-- Backfill version 1 for every existing project that doesn't have versions yet
INSERT INTO video_versions (
  id,
  project_id,
  version_number,
  video_url,
  thumbnail_url,
  voiceover_url,
  file_size_bytes,
  render_source,
  spec_json,
  change_summary,
  status,
  progress,
  progress_stage,
  error_message,
  created_at,
  updated_at
)
SELECT
  gen_random_uuid(),
  vp.id,
  1,
  vp.output_url,
  vp.thumbnail_url,
  vp.voiceover_url,
  vp.file_size_bytes,
  vp.render_source,
  jsonb_build_object(
    'title', vp.title,
    'category', vp.category,
    'style', vp.style,
    'branding', vp.branding,
    'callToAction', vp.call_to_action,
    'duration', vp.duration,
    'aspectRatio', vp.aspect_ratio,
    'musicMood', vp.music_mood,
    'voiceoverEnabled', vp.voiceover_enabled,
    'voiceName', vp.voice_name,
    'voiceoverScript', vp.voiceover_script,
    'scenes', vp.scenes
  ),
  'Original generated video',
  CASE
    WHEN vp.status = 'completed' THEN 'completed'
    WHEN vp.status = 'failed' THEN 'failed'
    WHEN vp.status IN ('queued', 'scripting', 'fetching_media', 'synthesizing_audio', 'rendering') THEN 'rendering'
    ELSE 'completed'
  END,
  vp.progress,
  vp.progress_stage,
  vp.error_message,
  vp.created_at,
  vp.updated_at
FROM video_projects vp
WHERE NOT EXISTS (
  SELECT 1 FROM video_versions vv WHERE vv.project_id = vp.id
);

-- Point current_version_id to version 1 where missing
UPDATE video_projects vp
SET current_version_id = vv.id
FROM video_versions vv
WHERE vv.project_id = vp.id
  AND vv.version_number = 1
  AND vp.current_version_id IS NULL;
