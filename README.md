# JobPilot

JobPilot is an AI job-matching platform. It scrapes live job postings, parses your resume into structured data, scores every role against your background with an LLM, ranks the results, and generates tailored ATS-friendly PDF resumes per job.

Built end-to-end on a modern **Node.js / Express / TypeScript** backend with a **React (Vite)** frontend.

## Features

- **Live Job Scraping**: Fetches LinkedIn job postings via the guest API (parallel HTTP + Cheerio) for fast ingestion — typically seconds, not minutes.
- **Resume Parsing**: Extracts text from an uploaded PDF and uses a **Groq LLM** to parse it into schema-validated structured JSON.
- **AI Job Scoring + Ranking**: Scores each role 0-100 against your resume with matched/missing skills and reasoning, then ranks results best-match first.
- **Tailored PDF Resumes**: Generates clean, ATS-friendly PDF resumes per job using **Puppeteer**.
- **Background Tasks**: Automated job expiration checks and periodic scoring of new opportunities.
- **Rate-Limited LLM Client**: Built-in token-bucket rate limiting to gracefully handle LLM API quotas.
- **Secure REST API**: JWT authentication with per-resource ownership checks and schema-validated input.

## Tech Stack

- **Runtime**: Node.js
- **Framework**: Express.js
- **Language**: TypeScript
- **AI/LLM**: Groq SDK (with Zod-driven structured output)
- **Scraping**: LinkedIn guest API, Cheerio, Turndown (parallel fetch)
- **PDF Generation**: Puppeteer
- **Database**: PostgreSQL via Prisma ORM
- **Auth**: JWT (jsonwebtoken) + bcrypt
- **Validation**: Zod
- **Frontend**: React, Vite, Tailwind CSS

## Setup and Installation

### Prerequisites
- Node.js (v18+)
- [pnpm](https://pnpm.io/installation) (`corepack enable && corepack prepare pnpm@10.34.4 --activate`)
- A PostgreSQL database
- A Groq API key

### Installation

1. **Backend Setup:**
   ```bash
   cd backend
   pnpm install
   ```

2. **Frontend Setup:**
   ```bash
   cd ../frontend
   pnpm install
   ```

3. **Environment Configuration:**
   Copy `backend/.env.example` to `backend/.env` and fill in the values:
   ```bash
   cp backend/.env.example backend/.env
   ```
   Key variables: `DATABASE_URL`, `LLM_API_KEY` (Groq), `JWT_SECRET` (>= 16 chars), `CORS_ORIGIN`.

4. **Database Setup (Prisma):**
   ```bash
   cd backend
   pnpm exec prisma db push
   ```

5. **Run the Application:**
   ```bash
   # Backend (from backend directory)
   pnpm dev

   # Frontend (from frontend directory)
   pnpm dev
   ```

### Deploy on hosted platforms (pnpm)

This repo uses **pnpm** (`pnpm-lock.yaml` in each app). Most hosts auto-detect that and run `pnpm install`.

#### Backend (Render / Railway)

| Setting | Value |
|---------|--------|
| Root directory | `backend` |
| Build command | `pnpm install && pnpm exec prisma db push && pnpm build` |
| Start command | `pnpm start` |

Set env vars from `backend/.env.example`. Set `CORS_ORIGIN` to your frontend URL (e.g. `https://your-app.vercel.app`). Use `PORT` provided by the host if required.

#### Frontend (Vercel / Netlify)

| Setting | Value |
|---------|--------|
| Root directory | `frontend` |
| Install command | `pnpm install` |
| Build command | `pnpm build` |
| Output directory | `dist` |

Add environment variable:

```env
VITE_API_URL=https://your-backend.onrender.com
```

#### Local dev with hosted API

In `frontend/.env`:

```env
VITE_API_URL=https://your-backend.onrender.com
```

## Project Structure

```
.
├── backend/
│   ├── prisma/            # Prisma schema and migrations
│   ├── src/
│   │   ├── config/        # Environment config + validation
│   │   ├── controllers/   # Express request handlers
│   │   ├── lib/           # Prisma client
│   │   ├── middleware/    # Auth (JWT) + ownership guards
│   │   ├── routes/        # API route definitions
│   │   ├── services/      # Business logic (Scraper, LLM, Score, PDF)
│   │   ├── utils/         # Utilities (db helpers, user agents, files)
│   │   └── server.ts      # Server entry point
│   └── package.json
├── frontend/              # Vite + React application
└── README.md
```

## Architecture

```mermaid
flowchart LR
  UI[React Dashboard] -->|JWT REST| API[Express API]
  API --> AuthZ[Auth + ownership guard]
  API --> Q[In-process job queue]
  Q --> Scraper[Guest API scraper]
  Q --> Scorer[LLM scorer Zod-validated]
  Scraper --> DB[(PostgreSQL via Prisma)]
  Scorer --> Groq[Groq LLM]
  Scorer --> DB
  API --> PDF[Puppeteer PDF service]
  API --> DB
```

The scrape + score pipeline runs off the request path on a bounded in-process
queue so the API responds immediately. Jobs appear in the dashboard as soon as
they're scraped; scores stream in via parallel LLM calls (8 concurrent, fast
8B model). Puppeteer is used only for tailored PDF resume generation.

## Scripts (backend)

- `pnpm dev` - start the API with hot reload
- `pnpm build` - generate Prisma client and compile TypeScript to `dist/`
- `pnpm start` - run compiled server (production)
- `pnpm typecheck` - type-check without emitting

## License
MIT License

## Disclaimer
This project is for educational and personal use only. Scraping websites may be against their Terms of Service. Use responsibly.
