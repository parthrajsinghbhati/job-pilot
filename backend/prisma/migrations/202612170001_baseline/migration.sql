-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "job_id" TEXT NOT NULL,
    "company" TEXT,
    "job_title" TEXT,
    "level" TEXT,
    "location" TEXT,
    "description" TEXT,
    "status" TEXT DEFAULT 'new',
    "is_active" BOOLEAN DEFAULT true,
    "application_date" TIMESTAMPTZ(6),
    "resume_score" SMALLINT,
    "score_reasoning" JSONB,
    "notes" TEXT,
    "scraped_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "last_checked" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "job_state" TEXT DEFAULT 'new',
    "resume_score_stage" TEXT NOT NULL DEFAULT 'initial',
    "is_interested" BOOLEAN,
    "customized_resume_id" UUID,
    "provider" TEXT,
    "posted_at" TIMESTAMPTZ(6),
    "user_id" UUID,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("job_id")
);

-- CreateTable
CREATE TABLE "customized_resumes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "location" TEXT,
    "summary" TEXT,
    "skills" TEXT[],
    "education" JSONB,
    "experience" JSONB,
    "projects" JSONB,
    "certifications" JSONB,
    "languages" TEXT[],
    "links" JSONB,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "last_updated" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "resume_link" TEXT,
    "user_id" UUID,

    CONSTRAINT "customized_resumes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "base_resume" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "resume_data" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "user_id" UUID,

    CONSTRAINT "base_resume_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_preferences" (
    "user_id" UUID NOT NULL,
    "linkedin_search_queries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "careers_future_search_queries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "location" TEXT DEFAULT 'India',
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "agent_status" TEXT DEFAULT 'Agent is idle. Awaiting your command...',

    CONSTRAINT "user_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "jobs_company_idx" ON "jobs"("company");

-- CreateIndex
CREATE INDEX "jobs_is_active_idx" ON "jobs"("is_active");

-- CreateIndex
CREATE INDEX "jobs_job_title_idx" ON "jobs"("job_title");

-- CreateIndex
CREATE INDEX "jobs_last_checked_idx" ON "jobs"("last_checked");

-- CreateIndex
CREATE INDEX "jobs_resume_score_idx" ON "jobs"("resume_score");

-- CreateIndex
CREATE INDEX "jobs_scraped_at_idx" ON "jobs"("scraped_at");

-- CreateIndex
CREATE INDEX "jobs_status_idx" ON "jobs"("status");

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_customized_resume_id_fkey" FOREIGN KEY ("customized_resume_id") REFERENCES "customized_resumes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customized_resumes" ADD CONSTRAINT "customized_resumes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "base_resume" ADD CONSTRAINT "base_resume_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
