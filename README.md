<div align="center">

<img src="https://img.shields.io/badge/status-active-brightgreen?style=for-the-badge" />
<img src="https://img.shields.io/badge/AI-local%20LLM%20%2B%20cloud-blueviolet?style=for-the-badge" />
<img src="https://img.shields.io/badge/built%20with-typescript-blue?style=for-the-badge" />

# 🤖 RushApply

### The job hunt is broken. We fixed the boring part.

**RushApply** pulls fresh remote jobs from two dozen boards, scores each one against your CV, and prepares a tailored CV and cover letter for every job worth applying to — on a local AI that runs on your own machine. You review, apply, and track everything from one dashboard.

</div>

---

## 😤 The Problem

You spend hours a day rewriting the same CV and cover letter for slightly different job ads. Good postings are buried on boards you've never heard of. You lose track of where you applied.

**That's not a job search. That's data entry.**

---

## ✨ What RushApply Does

- **Finds jobs.** Every 5 hours the scraper pulls listings from about two dozen sources (WeWorkRemotely, Remotive, RemoteOK, Himalayas, Jobicy, Arbeitnow, Working Nomads, LinkedIn and more), keeps the last 72 hours, and removes duplicates across boards.
- **Matches them to you.** Each job is scored against the skills on your CV, so you see a match percentage and which skills are missing.
- **Tailors every application.** For each job, an LLM rewrites your CV summary and bullets towards the role and writes a cover letter — using only what's actually on your CV.
- **Runs on autopilot.** Pick roles (e.g. *tech & internships*), how many, and a minimum match; RushApply prepares all of them in the background and shows progress live.
- **Tracks everything.** Draft → applied → interviewing → offer, with notes and dates.

**Nothing is ever sent to an employer automatically.** Every application lands as a draft: you read it, apply on the employer's site, then mark it submitted.

---

## 🚀 Getting Started

Requirements: Node.js 20+, and for the local LLM a 64-bit Linux machine with ~4 GB free RAM.

```bash
git clone https://github.com/rushown/rush-apply
cd rush-apply
npm install
npm run dev                 # API on :8080, web app on http://localhost:3000
```

Sign up, fill in your CV (**My CV**), and browse jobs. Configuration is through environment variables — see [`.env.example`](.env.example) for every option (Docker Compose reads it as `.env`).

### Set up the local LLM (once)

```bash
./local-llm/setup.sh        # downloads llama.cpp (checksum-verified) + Qwen2.5-3B (~2.1 GB), creates an API key
```

That's all — the dashboard's **Autopilot** panel and the `rushapply` command start it automatically when they need it.

### Let it run by itself

```bash
rushapply --email you@example.com --only tech --limit 20 --schedule daily
```

New drafts are ready every morning, with no Claude and no cloud AI involved. **→ Full walkthrough: [docs/AUTOPILOT_GUIDE.md](docs/AUTOPILOT_GUIDE.md)** (setup, scheduling, reviewing drafts, troubleshooting).

---

## 🛩️ Autopilot

### From the web dashboard

Open **Dashboard → Autopilot**, choose:

| Option | What it does |
|---|---|
| **Roles** | *Tech & internships* (developers, engineers, web, data, QA, DevOps, security, interns… — excludes sales, director, marketing and similar titles), *All jobs*, or your own title keywords |
| **How many** | 10, 20, 50, or every eligible job (capped per run, `AUTOPILOT_MAX_JOBS`, default 200) |
| **Skill match** | Only jobs whose requirements overlap your CV by at least this much |
| **Fetch fresh jobs first** | Run the scraper before choosing jobs |
| **Replace my unsent drafts** | Delete *your* old drafts first (submitted applications are always kept) |

Press **Start autopilot**. The panel shows the current step, a progress bar with time remaining, the job being worked on, and results as they finish; new drafts appear in your list straight away. **Stop after this job** cancels cleanly.

Production behaviour:
- One run at a time per server (the local model uses all CPU cores); other users see that it's busy.
- A run only ever touches the drafts of the user who started it.
- If the server restarts mid-run, the run is marked *interrupted*; every finished draft is kept.
- Disabled on serverless hosting (Vercel), where a long-running job can't live.

### From the terminal

```bash
./scripts/autoapply.sh --email you@example.com --only tech --limit all --min-match 0 --exit
```

`autoapply.sh` (symlink it as `rushapply` if you like) starts the local LLM and RushApply, resets the shared job pool (removes unsent drafts and jobs nobody applied to, then scrapes fresh ones — the old pool is restored if the scrape comes back nearly empty), and prepares drafts for the chosen account.

| Flag | Default | |
|---|---|---|
| `--email` | — | RushApply account to prepare for (or `RUSHAPPLY_EMAIL`) |
| `--limit N\|all` | 20 | How many jobs |
| `--min-match %` | 30 | Minimum skill match (0 = everything) |
| `--only tech\|kw,kw` | — | Role filter: the tech preset or title keywords / levels (`intern`) |
| `--exclude kw,kw` | — | Drop titles with these words |
| `--exit` | keep running | Stop the servers when done (otherwise they stay up for review) |
| `--keep-drafts` | reset | Only add new listings; keep existing jobs and unsent drafts |
| `--schedule daily\|"<OnCalendar>"\|off\|status` | — | Run by itself on a systemd user timer (adds `--exit --keep-drafts`) |

Defaults can live in `.autoapply.env`. Use the CLI for scheduled or headless runs; without `--keep-drafts` it resets jobs for **all** users, so on a shared server prefer the dashboard.

**Runs itself.** Nothing here needs Claude, Claude Code or any cloud AI: the autopilot uses only the local model in `local-llm/`. (It speaks the Claude *API format*, but it's llama.cpp on your CPU.) To have it prepare drafts every day with no one at the keyboard:

```bash
rushapply --email you@example.com --only tech --limit 20 --schedule daily   # 09:00 every day
rushapply --schedule "Mon..Fri 08:30"   # any systemd OnCalendar expression (reuses .autoapply.env defaults)
rushapply --schedule status             # next run + last result; log: .autoapply/logs/scheduled.log
rushapply --schedule off
```

Missed runs (machine off) catch up at next boot. To run while logged out: `loginctl enable-linger $USER`. See the [Autopilot Guide](docs/AUTOPILOT_GUIDE.md) for the full setup.

---

## 🧠 How the Local LLM Works

RushApply talks to its AI through the **Claude (Anthropic Messages) API**. The local LLM is a small open model wrapped so that it speaks exactly that API — so the same code works with real Claude or with a model on your own CPU, and no CV data leaves the machine.

```mermaid
flowchart LR
  UI["Dashboard<br/>Autopilot panel"] -->|start / poll| API["RushApply API<br/>services/autopilot.ts"]
  API -->|"POST /v1/messages<br/>x-api-key"| GW["gateway.py :8090<br/>Claude-compatible API"]
  GW -->|"POST /v1/chat/completions"| LS["llama-server :8091<br/>llama.cpp, CPU"]
  LS --- M[("Qwen2.5-3B-Instruct<br/>GGUF, 4-bit")]
```

**The pieces** (all in [`local-llm/`](local-llm)):

| Part | Role |
|---|---|
| `setup.sh` | Downloads a pinned llama.cpp release (SHA-256 verified) and the model, and creates a random API key in `.api-key` |
| `llama-server` | llama.cpp's inference server. Loads the 4-bit quantised model into RAM and generates text on the CPU, listening only on `127.0.0.1:8091` |
| `gateway.py` | Python (standard library only). Exposes `POST /v1/messages`, `GET /v1/models`, `GET /health` on `127.0.0.1:8090`, checks the `x-api-key`, translates Claude-format requests (system prompt, content blocks, `max_tokens`, `stop_sequences`, streaming) to llama.cpp and the answers back |
| `start.sh` | Starts both, waits for the model to load, stops both on exit |

**Who starts it:** the API server's `services/localLLM.ts` checks `/health`; if nothing answers, it runs `local-llm/start.sh` in its own process group, waits for the model (up to 4 minutes on first load), and stops it again on shutdown. If you already started it yourself, it's reused.

**What it does for each application** (`backend/src/services/ai.ts`) — two calls:

1. **Tailor the CV.** The model gets your CV and the job description and returns JSON: a targeted summary, your skills ordered by relevance, and rephrased bullets. RushApply then *checks* it: skills not on your CV are dropped, and a rewritten bullet or summary is rejected (your original kept) if it names a technology you don't list or borrows the job ad's duties instead of your experience. Small models do this a lot; the check stops it reaching your CV.
2. **Write the cover letter.** The model writes only the body. RushApply strips anything it adds around it (headers, dates, "Sincerely", placeholders like `[Your Name]`) and adds the greeting and your name itself.

If the model's output is unusable, that part falls back to a clean template and the run reports it ("used a template") — an application is never left half-made.

**Isolation:** the autopilot runs each batch inside `withAIOverride()` (Node `AsyncLocalStorage`), so only that batch uses the local model with no cloud fallback; every other request on the server keeps the normal provider chain below.

**Speed and models:** on an 8-core laptop CPU, Qwen2.5-3B takes about 1–2 minutes per application (CV + letter). Qwen2.5-1.5B is roughly twice as fast but noticeably more prone to copying the job ad. Use any GGUF instruct model with `LLM_MODEL_FILE=models/<file>.gguf`; a GPU build of llama.cpp makes it much faster. Small models still make mistakes — always read a draft before sending it.

**Calling it yourself** — it's a drop-in for any Anthropic SDK:

```bash
curl http://127.0.0.1:8090/v1/messages \
  -H "x-api-key: $(cat local-llm/.api-key)" -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  -d '{"model":"qwen2.5-3b-instruct","max_tokens":200,"messages":[{"role":"user","content":"Hello"}]}'
```

### AI for the rest of the app

Interactive features (preparing one application from a job card, CV help) use a provider chain, tried in order: **Anthropic-compatible** (real Claude, or the local LLM via `ANTHROPIC_BASE_URL`) → **Pollinations** (free, no key) → **Groq** (if `GROQ_API_KEY`) → deterministic template. `AI_PROVIDERS=anthropic` keeps everything on one provider with no cloud fallback.

---

## ⚙️ How It's Built

| Layer | Tech | What it does |
|---|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind | Job feed, CV builder, dashboard, autopilot panel, print-ready CVs |
| Backend | Node.js, Express, TypeScript | Auth (httpOnly JWT cookie), jobs, applications, autopilot, scraper cron |
| Database | SQLite (local/Docker) or Postgres (Supabase) | Users, jobs, applications, autopilot runs |
| Local AI | llama.cpp + Qwen2.5, Python gateway | Claude-compatible API on your own CPU |
| Browser agent (optional) | Python, Playwright (`ai-agent/`) | Fills application forms for review — never clicks submit |

```
backend/src/routes/     auth, jobs, applications, user, autopilot (web), internal (CLI)
backend/src/services/   ai.ts · autopilot.ts · planner.ts · localLLM.ts · scraper.ts · profile.ts
frontend/src/           pages/, components/features/AutopilotPanel.tsx, store/, utils/api.ts
local-llm/              setup.sh · start.sh · gateway.py
scripts/autoapply.sh    terminal autopilot (rushapply), incl. --schedule
docs/                   AUTOPILOT_GUIDE.md — step-by-step setup and scheduling
```

---

## 🚢 Production Deployment

### Docker (recommended — autopilot included)

```bash
cp .env.example .env            # set JWT_SECRET (openssl rand -hex 48) and ALLOWED_ORIGINS
docker compose up -d --build    # nginx (SPA + /api proxy) → Express API → SQLite volume
```

For the autopilot, run the local LLM on the host and let the container reach it:

```bash
LLM_GATEWAY_HOST=0.0.0.0 ./local-llm/start.sh       # firewall port 8090 from the internet
# .env
LOCAL_LLM_URL=http://host.docker.internal:8090
LOCAL_LLM_API_KEY=<contents of local-llm/.api-key>
```

- Put a TLS-terminating proxy (Caddy, Traefik, Cloudflare) in front of port 80 — cookies are `Secure` in production.
- The backend refuses to start in production without a strong `JWT_SECRET`.
- Data lives in the `rushapply-data` volume; back it up (`/app/data/jobs.db`).

### Vercel

`vercel.json` deploys the frontend and the API as a serverless function. The scraper cron and the autopilot need a long-running server, so they're off there; the dashboard says so.

### Key settings

| Variable | Default | |
|---|---|---|
| `JWT_SECRET` | dev default | **Required in production** (32+ random chars) |
| `ALLOWED_ORIGINS` | `http://localhost:3000` | Comma-separated origins allowed to call the API |
| `DATABASE_URL` | `./data/jobs.db` | SQLite path or `postgres://…` |
| `DISABLE_SCRAPER` | — | `true` turns off the 5-hourly scrape |
| `LOCAL_LLM_DIR` / `LOCAL_LLM_URL` / `LOCAL_LLM_API_KEY` | `local-llm/`, `http://127.0.0.1:8090`, from `.api-key` | Where the autopilot finds the local LLM |
| `AUTOPILOT_ENABLED` | `true` | `false` hides the autopilot |
| `AUTOPILOT_MAX_JOBS` | 200 | Cap per run |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` / `AI_PROVIDERS` | — | AI for interactive features |

---

## 🔒 Safety First

- **No auto-submit, anywhere.** The autopilot prepares drafts; the browser agent fills forms but never clicks submit. You decide what goes out.
- **No invented experience.** AI rewrites are checked against your CV, and anything it can't back up is replaced by your own words.
- **Your data stays local** when you use the local LLM: CVs and job descriptions never leave the server.
- Cookie-based auth with CSRF-safe origin checks, rate limits on the API and on sign-in, per-user data isolation.

---

## 🗺️ Roadmap

- [x] Resume tailoring per job
- [x] Multi-user support
- [x] Local LLM autopilot (web + CLI)
- [ ] Faster review: one-click open job / copy letter / download CV / mark submitted
- [ ] Email follow-up reminders
- [ ] Chrome extension for one-click apply on any job site
- [ ] Response-rate analytics per cover-letter style

---

## 🤝 Contributing

PRs welcome. If a job board you care about isn't in the scraper, adding it is usually 15 lines of TypeScript in `backend/src/services/scraper.ts` — open an issue or just send the PR.

---

<div align="center">

Built because the job market is brutal enough without doing data entry on top of it.

**Star this repo if it saves you time. ⭐**

</div>
