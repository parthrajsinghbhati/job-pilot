ALTER TABLE "search_runs"
ADD COLUMN "related_suggestions" JSONB,
ADD COLUMN "related_query" TEXT;
