BEGIN;

-- CreateEnum
CREATE TYPE "SearchStatus" AS ENUM ('queued', 'fetching', 'scoring', 'completed', 'partial', 'failed');

-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "draft_key" TEXT,
ADD COLUMN     "posting_id" TEXT,
ADD COLUMN     "score_key" TEXT;

-- CreateTable
CREATE TABLE "posting_cache" (
    "provider" TEXT NOT NULL,
    "posting_id" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "job_title" TEXT NOT NULL,
    "level" TEXT,
    "location" TEXT,
    "description" TEXT,
    "fetched_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "posting_cache_pkey" PRIMARY KEY ("provider","posting_id")
);

-- CreateTable
CREATE TABLE "search_runs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "query" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "work_mode" TEXT NOT NULL,
    "posted" TEXT NOT NULL,
    "status" "SearchStatus" NOT NULL DEFAULT 'queued',
    "message" TEXT,
    "found" INTEGER NOT NULL DEFAULT 0,
    "saved" INTEGER NOT NULL DEFAULT 0,
    "scored" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(6),
    "first_result_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),

    CONSTRAINT "search_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_results" (
    "run_id" UUID NOT NULL,
    "job_id" TEXT NOT NULL,

    CONSTRAINT "search_results_pkey" PRIMARY KEY ("run_id","job_id")
);

-- CreateIndex
CREATE INDEX "search_runs_user_id_created_at_idx" ON "search_runs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "search_runs_status_lease_until_created_at_idx" ON "search_runs"("status", "lease_until", "created_at");

-- CreateIndex
CREATE INDEX "search_results_job_id_idx" ON "search_results"("job_id");

-- CreateIndex
CREATE INDEX "jobs_user_id_resume_score_scraped_at_idx" ON "jobs"("user_id", "resume_score", "scraped_at");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_user_id_provider_posting_id_key" ON "jobs"("user_id", "provider", "posting_id");

-- AddForeignKey
ALTER TABLE "search_runs" ADD CONSTRAINT "search_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_results" ADD CONSTRAINT "search_results_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "search_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_results" ADD CONSTRAINT "search_results_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "jobs"("job_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve legacy job IDs and application history. The old global upsert could
-- retain match data from a previous owner, so regenerate legacy match scores.
UPDATE "jobs"
SET "posting_id" = "job_id",
    "provider" = COALESCE("provider", 'linkedin'),
    "resume_score" = NULL,
    "score_reasoning" = NULL,
    "resume_score_stage" = 'initial'
WHERE "provider" = 'linkedin' OR "provider" IS NULL;

UPDATE "jobs" AS j
SET "customized_resume_id" = NULL
FROM "customized_resumes" AS r
WHERE j."customized_resume_id" = r."id"
  AND j."user_id" IS DISTINCT FROM r."user_id";

COMMIT;
