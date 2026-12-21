-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" VARCHAR(20) NOT NULL DEFAULT 'user',
    "job_title" VARCHAR(120) NOT NULL DEFAULT '',
    "is_guest" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "industry" VARCHAR(100) NOT NULL,
    "website" VARCHAR(240) NOT NULL DEFAULT '',
    "tagline" VARCHAR(160) NOT NULL DEFAULT '',
    "logo_url" TEXT NOT NULL DEFAULT '',
    "branding" JSONB NOT NULL DEFAULT '{"primaryColor":"#1E40AF","secondaryColor":"#0F172A","font":"Modern Sans","logoPosition":"top-left"}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "video_projects" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "company_id" UUID,
    "company_name" VARCHAR(140) NOT NULL,
    "company_logo_url" TEXT NOT NULL DEFAULT '',
    "title" VARCHAR(160) NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "style" VARCHAR(40) NOT NULL,
    "branding" JSONB NOT NULL DEFAULT '{"primaryColor":"#1E40AF","secondaryColor":"#0F172A","font":"Modern Sans","logoPosition":"top-left"}',
    "prompt" TEXT NOT NULL,
    "call_to_action" VARCHAR(120) NOT NULL DEFAULT 'Learn more today',
    "duration" INTEGER NOT NULL,
    "aspect_ratio" VARCHAR(10) NOT NULL,
    "music_mood" VARCHAR(40) NOT NULL DEFAULT 'Ambient Corporate',
    "voiceover_enabled" BOOLEAN NOT NULL DEFAULT true,
    "voice_name" VARCHAR(40) NOT NULL DEFAULT 'Kore',
    "status" VARCHAR(40) NOT NULL DEFAULT 'queued',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "progress_stage" TEXT NOT NULL DEFAULT 'Queued for rendering',
    "voiceover_script" TEXT NOT NULL DEFAULT '',
    "scenes" JSONB NOT NULL DEFAULT '[]',
    "output_url" TEXT NOT NULL DEFAULT '',
    "thumbnail_url" TEXT NOT NULL DEFAULT '',
    "voiceover_url" TEXT NOT NULL DEFAULT '',
    "render_source" VARCHAR(30) NOT NULL DEFAULT 'studio_ffmpeg',
    "file_size_bytes" BIGINT NOT NULL DEFAULT 0,
    "error_message" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "video_projects_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "idx_users_email" ON "users"("email");

-- CreateIndex
CREATE INDEX "idx_companies_owner_id" ON "companies"("owner_id");

-- CreateIndex
CREATE INDEX "idx_video_projects_owner_id" ON "video_projects"("owner_id");

-- CreateIndex
CREATE INDEX "idx_video_projects_company_id" ON "video_projects"("company_id");

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
