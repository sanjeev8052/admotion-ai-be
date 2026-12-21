-- DropForeignKey
ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_messages_project_id_fkey";

-- DropForeignKey
ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_messages_version_id_fkey";

-- DropForeignKey
ALTER TABLE "video_versions" DROP CONSTRAINT "video_versions_project_id_fkey";

-- AlterTable
ALTER TABLE "video_versions" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "video_versions" ADD CONSTRAINT "video_versions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "video_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "video_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "video_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
