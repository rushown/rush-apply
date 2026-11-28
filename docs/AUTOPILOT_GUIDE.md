# Autopilot Guide — let RushApply prepare applications by itself

This guide takes you from a fresh clone to a RushApply that prepares tailored applications **on its own, every day**, with no Claude, no Claude Code and no cloud AI involved. All the AI work runs on a small model on your own CPU.

> **What "apply" means here:** the autopilot *prepares* a tailored CV and cover letter for each matching job and saves it as a **draft**. It never submits anything to an employer. You review each draft, apply on the employer's site, then click **I submitted it**.

---

## How it works

```
 timer (systemd)  ──►  rushapply  ──►  local LLM (llama.cpp + Qwen2.5-3B, 127.0.0.1:8090)
   or you                 │
                          ├─► scrapes new job listings
                          ├─► picks the newest jobs that match your CV
                          └─► writes a tailored CV + cover letter per job  ──►  drafts on your dashboard
```

- **AI:** `local-llm/`, which is llama.cpp plus a small gateway. It accepts the same request format as the Claude API, so the code can talk to either, but in autopilot mode it only ever talks to the local model. There's no cloud fallback and no API key from any provider.
- **Network use:** only to download job listings from the job boards (and the model once, during setup).

---

## 1. Install (once)

Requirements: 64-bit Linux, Node.js 20+, `jq`, `curl`, `openssl`, about 4 GB of free RAM and about 3 GB of disk space.

```bash
git clone https://github.com/rushown/rush-apply
cd rush-apply
npm install
./local-llm/setup.sh          # llama.cpp (checksum-verified) + Qwen2.5-3B (~2.1 GB) + a local API key
sudo dnf install jq           # or: sudo apt install jq
```

Make the command available everywhere (optional but handy):

```bash
mkdir -p ~/.local/bin
ln -sf "$PWD/scripts/autoapply.sh" ~/.local/bin/rushapply
```

## 2. Create your account and CV

```bash
npm run dev                   # web app on http://localhost:3000
```

1. Sign up.
2. Open **My CV** and fill in at least your name, title, summary, skills and experience. Jobs are matched against your **skills**, so list them.
3. *(Optional)* In **Dashboard → Your documents**, upload your own CV and cover letter. The AI then uses them as its source and template.
4. Stop the dev server (`Ctrl+C`). `rushapply` starts its own servers and refuses to run while ports 8080, 8090 or 3000 are in use.

## 3. Do one run by hand

```bash
rushapply --email you@example.com --only tech --limit 3 --exit
```

You'll see each step: the local LLM starting, the job scrape, how many jobs match, then one line per prepared draft (about 1–4 minutes each on a typical 8-core CPU). Then:

```bash
npm run dev    # open http://localhost:3000/dashboard and review the drafts
```

If it says **"0 eligible"**, lower the threshold (`--min-match 0`) or add more skills to your CV.

## 4. Save your defaults

Create `.autoapply.env` in the repo root (it's git-ignored):

```bash
RUSHAPPLY_EMAIL=you@example.com
LIMIT=20            # jobs per run, or "all"
MIN_MATCH=30        # minimum skill match, 0–100
ONLY=tech           # "tech" preset, or keywords: "react,frontend,intern"
EXCLUDE=            # titles to skip: "senior,lead"
```

From then on, a plain `rushapply --exit` does the same run.

## 5. Make it run by itself

```bash
rushapply --schedule daily                 # every day at 09:00
rushapply --schedule "Mon..Fri 08:30"      # any systemd OnCalendar expression
```

This installs a **systemd user timer** (`~/.config/systemd/user/rushapply-autopilot.{service,timer}`) that runs:

```
rushapply <your options> --exit --keep-drafts
```

- `--keep-drafts`: scheduled runs only **add** new listings. They never delete drafts you haven't reviewed yet, and they skip jobs that already have a draft.
- `--exit`: the servers shut down when the run ends, so nothing stays running in the background.
- **Missed runs** (for example when the laptop was off) run at the next boot.
- **While logged out:** by default the timer only fires while you're logged in. To run even when logged out:
  ```bash
  loginctl enable-linger $USER
  ```

The options are saved into the timer when you install it. After changing `.autoapply.env`, run `--schedule …` again to update it.

### Check on it

```bash
rushapply --schedule status                 # next run time + result of the last one
tail -f .autoapply/logs/scheduled.log       # full output of scheduled runs
rushapply --schedule off                    # remove the timer
```

## 6. Review and apply

Open the dashboard (`npm run dev`, then <http://localhost:3000/dashboard>). For each draft:

1. Read the tailored CV and cover letter, and fix anything that's off. The 3B model can occasionally claim a tool that comes from the job ad rather than your CV.
2. Download or print it, and apply on the employer's site.
3. Click **I submitted it**. It moves into tracking (applied → interviewing → offer).

---

## Troubleshooting

| Message | Fix |
|---|---|
| `Port 8080 is already in use` | Stop `npm run dev` or another `rushapply` run. Scheduled runs are skipped while you're running the app. |
| `Local LLM not set up — run: …/setup.sh` | Run `./local-llm/setup.sh`. |
| `Local LLM did not come up in 180s` | See `.autoapply/logs/llm.log` and `local-llm/logs/llama-server.log`. Usually there isn't enough free RAM. |
| `0 eligible` | Use `--min-match 0`, widen `--only`, or add skills to your CV. |
| `(template CV — LLM output unusable)` | The model's output failed the grounding check, so a safe template was used instead. The draft is still usable. |
| `Job boards returned too few listings (network?)` | Without `--keep-drafts` the old pool is restored, so nothing is lost. Check your connection. |
| Timer never fires | Check `rushapply --schedule status`, and `loginctl enable-linger $USER` if you're often logged out. |

## Reference

| Flag | Default | Meaning |
|---|---|---|
| `--email` | `RUSHAPPLY_EMAIL` | Account to prepare drafts for |
| `--limit N\|all` | 20 | Jobs per run |
| `--min-match %` | 30 | Minimum skill match |
| `--only tech\|kw,kw` | — | Role filter (tech preset or title keywords) |
| `--exclude kw,kw` | — | Skip titles containing these words |
| `--exit` | keep running | Stop the servers when done |
| `--keep-drafts` | reset pool | Add listings only, keep existing jobs and drafts |
| `--schedule daily\|"<OnCalendar>"\|off\|status` | — | Install, remove or inspect the self-running timer |

Without `--keep-drafts`, a run **resets the shared job pool**: it removes every user's unsent drafts and the jobs nobody applied to, then scrapes fresh ones. On a server shared with other people, use `--keep-drafts` or the dashboard's Autopilot panel.
