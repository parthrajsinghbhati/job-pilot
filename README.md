# Job Pilot

Job Pilot helps you discover job postings, compare their requirements with your resume, and track your applications. It explains estimated fit scores and lets you review a tailored summary and reordered skills before downloading a PDF.

## Try it locally

Use the Node version in `.node-version`, pnpm, PostgreSQL 16, and Chromium for PDF export. Sample mode uses fictional postings and deterministic skill matching, with no external AI key.

```bash
cd backend
pnpm install --frozen-lockfile
cp .env.example .env
# Set DATABASE_URL and JWT_SECRET, then set JOB_SOURCE=sample.
pnpm exec prisma migrate deploy
pnpm exec puppeteer browsers install chrome
pnpm dev
```

In another terminal:

```bash
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

Open [the local app](http://localhost:5173), create an account, and open **Resume profile**. Load and save the sample profile, then search **Frontend Developer** in **India**. Open **Why this score?**, preview the tailored resume, download the PDF, and update the application stage in **My jobs**.

For live mode, set `JOB_SOURCE=linkedin` and `LLM_API_KEY` on the backend. The frontend uses `http://localhost:8000` by default. Set `VITE_API_URL` before building the frontend when the API is hosted separately. Set `CORS_ORIGIN` on the backend to the frontend origin.

## How it works

```mermaid
flowchart LR
  UI[React dashboard] --> API[Express API]
  API --> DB[(PostgreSQL)]
  DB --> Worker[Search worker]
  Worker --> Source[LinkedIn guest endpoint or sample jobs]
  Worker --> AI[Groq scoring in live mode]
  Worker --> DB
  API --> PDF[Chromium PDF export]
```

1. The API validates the query and writes a search run to PostgreSQL. Workers claim runs with an expiring lease and recover interrupted work. Equivalent active submissions from the same user reuse the run.
2. Listings appear as cards while details load. The worker keeps public posting details in a six-hour cache keyed by provider and posting ID. Each account has its own job record, score, notes, application stage, and draft. Each search links only to its own results.
3. The dashboard polls the active run and shows queued, fetching, scoring, completed, partial, and failed states. Search results and job history use separate views. Changing a resume invalidates its saved fit scores and tailored drafts.
4. Live fit scores use the job description plus professional evidence from the resume. Contact fields are excluded from scoring. Tailoring suggests a summary and reorders existing skills while retaining the original experience, education, and projects for the PDF.

The live source uses LinkedIn guest pages. Availability and HTML can change independently of Job Pilot. Each search reads up to two listing pages and 20 postings. Retry and timeout budgets apply to live requests. A result can appear with incomplete details when the source is slow. Sample mode exercises the same application workflow with fictional postings and disables AI-based PDF import.

## Deploy and upgrade

Build the API with `pnpm build` and the frontend with `pnpm build` from their respective directories. Deploy `frontend/dist` to a static host. Install Chromium on the backend host for PDF export, then start the API with `pnpm start`. Run `pnpm exec prisma migrate deploy` as a release step before directing traffic to the updated API.

If an existing database was created with the old `prisma db push` instructions, take a backup and verify that it matches the baseline schema before applying the upgrade. Mark the baseline applied once only for such an existing database, then deploy the remaining migration:

```bash
pnpm exec prisma migrate diff \
  --from-schema-datasource prisma/schema.prisma \
  --to-schema-datamodel prisma/migrations/baseline.prisma \
  --exit-code
pnpm exec prisma migrate resolve --applied 202612170001_baseline
pnpm exec prisma migrate deploy
```

The upgrade keeps legacy internal job IDs and application history. It clears legacy LinkedIn fit scores for recalculation because the old job key shared a row across accounts. A new search repopulates scores for matching jobs. The migration also removes tailored-resume links whose owner differs from the job owner.

## Checks and performance

- Backend: run `pnpm build` and `pnpm test` from `backend`. Tests cover listing parsing, provider throttling, and posting closure.
- Integration: set `TEST_DATABASE_URL` to a migrated disposable PostgreSQL database. Set `TEST_PDF=1` to exercise Chromium PDF export. The integration test covers concurrent searches, account isolation, application tracking, stale scores, and draft reuse.
- Frontend: run `pnpm lint` and `pnpm build` from `frontend`.
- The worker logs time to first saved result (including queue wait), listing time, detail time, total run time, cache hits, and the number of jobs sent for live scoring. For a deployment benchmark, repeat a fixed query on cold and warm caches, record median and p95 times, and include partial and failed runs when reporting success rates. Sample-mode timings describe local application overhead.
