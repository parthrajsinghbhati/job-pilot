# Job Pilot

Job Pilot helps you discover job postings, compare their requirements with your resume, and track your applications. It explains estimated fit scores and lets you review a tailored summary and reordered skills before downloading a PDF.

**[Open the live app](https://job-pilot-six.vercel.app/)** · [API health](https://job-pilot-uk4z.onrender.com/health)

Choose **Try a sample demo** on the sign-in page to explore the workflow with sample jobs and a fictional resume.

## Features

- Multi-source job discovery with location, workplace and publication date filters.
- Hybrid title suggestions using predefined mappings and Groq for unfamiliar roles, with automatic related-title searches when no usable postings are found.
- Progressive search results, cached job descriptions and AI fit scores with matched and missing skills.
- Application tracking, editable resume profiles, reviewed tailoring and downloadable PDFs.
- A sign-in-free portfolio demo, automated tests and GitHub Actions CI.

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

Open [the local app](http://localhost:5173) and choose **Try a sample demo** for a sign-in-free tour with fictional data. The demo supports searching, scores, job tracking and resume preview locally, including browser print or save as PDF. For the full generated PDF workflow, create an account, and open **Resume**. Load and save the sample profile, then search **Frontend Developer** in **India**. Open **Match breakdown**, preview the tailored resume, download the PDF, and update the application stage in **Applications**.

For live mode, set `JOB_SOURCE=auto` and `LLM_API_KEY` on the backend. The frontend uses `http://localhost:8000` by default. Set `VITE_API_URL` before building the frontend when the API is hosted separately. Set `CORS_ORIGIN` on the backend to the frontend origin.

## How it works

```mermaid
flowchart LR
  UI[React dashboard] --> API[Express API]
  API --> DB[(PostgreSQL)]
  DB --> Worker[Search worker]
  Worker --> Source[Ashby, Youth4work, LinkedIn, optional Apify]
  Worker --> Titles[Mapped or AI-generated titles]
  Titles --> AI[Groq in live mode]
  Worker --> AI
  Worker --> DB
  API --> PDF[Chromium PDF export]
```

1. The API validates the query and writes a search run to PostgreSQL. Workers claim runs with an expiring lease and recover interrupted work. Equivalent active submissions from the same user reuse the run.
2. Listings appear as cards while details load. LinkedIn descriptions use a six-hour cache keyed by provider and posting ID. Ashby includes descriptions in each board response. Each account has its own job record, score, notes, application stage, and draft. Each search links only to its own results.
3. The dashboard shows listings and scores as they arrive, with counts and search timings. The Applications view filters saved and discovered jobs by stage. Changing a resume invalidates its saved fit scores and tailored drafts.
4. Live fit scores use the job description plus professional evidence from the resume. Contact fields are excluded from scoring. Tailoring suggests a summary and reorders existing skills while retaining the original experience, education, and projects for the PDF.

### Live sources

- `JOB_SOURCE=auto` searches company career boards first through the [Ashby Job Postings API](https://developers.ashbyhq.com/docs/public-job-posting-api). When the first boards yield fewer than five descriptions, Job Pilot checks Youth4work for India searches with Any work mode, optionally Apify, followed by LinkedIn if coverage is still limited. The default boards focus on employers with India-based technology roles. Job Pilot uses the keyless [Youth4work public jobs API](https://mcp.youth4work.com/docs) for additional job and internship listings.
- `JOB_SOURCE=linkedin` checks LinkedIn first and falls back to the employer boards when no full descriptions are available. LinkedIn availability can change independently of Job Pilot.
- `JOB_SOURCE=ashby` uses the configured employer boards only. Set `ASHBY_BOARDS` to a comma-separated set of `slug:Employer Name` pairs to change coverage. The board slug is the first segment of its public Ashby jobs URL. Job Pilot serves cached boards for up to 30 minutes when a refresh fails and shows the last refresh time on the search.
- `JOB_SOURCE=sample` uses fictional postings and local skill-based scores. This mode disables AI-based PDF import.

Job cards identify their source and link to the original posting. Employer board searches apply the selected title, location, workplace mode, and last-publication date filters. Coverage depends on the configured boards. Job Pilot uses predefined mappings for common titles such as SDE and Frontend Engineer. For unfamiliar titles, Groq generates up to six related titles using only the search keyword. AI suggestions have an eight-second timeout, a 30-minute in-memory cache, and rule-based alternatives if the model is unavailable. Suggestions are saved with each search. When a search has no usable postings, Job Pilot tries a few related title variants through the cached public job sources. It labels the alternate title and keeps the chosen location, work mode, and date range intact. Related-title buttons let users run another search without re-entering their filters. The dashboard defaults to Any date for a new search. Use Past month, Past week, or Past 24 hours for stricter date filtering. When a short date window has no matches, use Search all open dates.

To enable [Apify's Hirebase job search](https://apify.com/hirebase/job-search) as an optional additional source, set server-side `APIFY_API_TOKEN` and `APIFY_MAX_CHARGE_USD` to your chosen per-run budget. For example, `0.10` bounds the maximum charge to $0.10 per invocation. Each request asks for no more than 15 results, caches equivalent searches for ten minutes, and sends only the search filters. Leave either value unset to keep this paid source disabled.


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

- Backend: run `pnpm build` and `pnpm test` from `backend`. Tests cover job filters, cached-board fallback, provider throttling, and posting closure.
- Integration: set `TEST_DATABASE_URL` to a migrated disposable PostgreSQL database. Set `TEST_PDF=1` to exercise Chromium PDF export. The integration test covers concurrent searches, account isolation, application tracking, employer-board fallback through scoring, stale scores, and draft reuse.
- Frontend: run `pnpm lint` and `pnpm build` from `frontend`.
- The worker logs time to first saved result (including queue wait), total source time, total run time, and the number of jobs sent for live scoring. For a deployment benchmark, repeat a fixed query on cold and warm caches, record median and p95 times, and include partial and failed runs when reporting success rates. Sample-mode timings describe local application overhead.
