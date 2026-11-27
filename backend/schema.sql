-- Auto Job Agent Database Schema

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  title TEXT,
  skills TEXT DEFAULT '[]',
  experience TEXT DEFAULT '[]',
  education TEXT DEFAULT '[]',
  resume_text TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT DEFAULT 'Remote',
  description TEXT,
  url TEXT UNIQUE NOT NULL,
  apply_url TEXT,
  source TEXT NOT NULL,
  salary_min INTEGER,
  salary_max INTEGER,
  salary_currency TEXT DEFAULT 'USD',
  tags TEXT DEFAULT '[]',
  is_remote INTEGER DEFAULT 1,
  scraped_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME
);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  job_id TEXT NOT NULL REFERENCES jobs(id),
  status TEXT DEFAULT 'pending',
  cover_letter TEXT,
  tailored_resume TEXT,
  applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  notes TEXT,
  UNIQUE(user_id, job_id)
);

-- Files a user uploaded (their own CV / cover letter). The file is kept on the server's
-- disk (data/uploads/<user>/); its extracted text is stored here for the AI to use.
CREATE TABLE IF NOT EXISTS user_documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,              -- cv | cover_letter
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  stored_name TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  uploaded_at TEXT NOT NULL,
  UNIQUE(user_id, kind)
);

-- Web autopilot runs: one row per batch, progress updated as it goes
CREATE TABLE IF NOT EXISTS autopilot_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL,            -- running | done | cancelled | failed | interrupted
  stage TEXT DEFAULT '',
  options TEXT DEFAULT '{}',
  total INTEGER DEFAULT 0,
  done INTEGER DEFAULT 0,
  failed INTEGER DEFAULT 0,
  fallbacks INTEGER DEFAULT 0,
  skipped INTEGER DEFAULT 0,
  current_job TEXT DEFAULT '',
  log TEXT DEFAULT '[]',
  error TEXT DEFAULT '',
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_source   ON jobs(source);
CREATE INDEX IF NOT EXISTS idx_jobs_scraped  ON jobs(scraped_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_location ON jobs(location);
CREATE INDEX IF NOT EXISTS idx_jobs_remote   ON jobs(is_remote);
CREATE INDEX IF NOT EXISTS idx_apps_user     ON applications(user_id);
CREATE INDEX IF NOT EXISTS idx_apps_status   ON applications(status);
CREATE INDEX IF NOT EXISTS idx_autopilot_user ON autopilot_runs(user_id, started_at);
