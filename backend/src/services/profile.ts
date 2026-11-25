/**
 * profile.ts — conversion between DB rows and the API Profile shape,
 * plus strict sanitising of user-submitted CV data.
 */
import type { Profile, Experience, Education, Project, CVDocument } from './ai';

const parse = <T>(v: unknown, fallback: T): T => {
  if (Array.isArray(v) || (v && typeof v === 'object')) return v as T;
  try { return v ? JSON.parse(String(v)) : fallback; } catch { return fallback; }
};

const str = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : '';

/** Allow only http(s) links (prevents javascript: URLs ending up in hrefs). */
export const safeUrl = (v: unknown): string => {
  const s = str(v, 300);
  if (!s) return '';
  const withProto = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withProto);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch { return ''; }
};

const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  (Array.isArray(v) ? v : [])
    .map(x => str(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);

export function sanitizeExperience(v: unknown): Experience[] {
  return (Array.isArray(v) ? v : []).slice(0, 20).map((e: any) => ({
    company: str(e?.company, 120),
    role: str(e?.role, 120),
    location: str(e?.location, 120),
    start: str(e?.start, 40),
    end: str(e?.end, 40),
    bullets: strList(e?.bullets, 12, 400),
  })).filter(e => e.company || e.role);
}

export function sanitizeEducation(v: unknown): Education[] {
  return (Array.isArray(v) ? v : []).slice(0, 10).map((e: any) => ({
    school: str(e?.school ?? e?.institution, 160),
    degree: str(e?.degree, 160),
    field: str(e?.field, 160),
    year: str(e?.year, 40),
  })).filter(e => e.school || e.degree);
}

export function sanitizeProjects(v: unknown): Project[] {
  return (Array.isArray(v) ? v : []).slice(0, 12).map((p: any) => ({
    name: str(p?.name, 120),
    url: safeUrl(p?.url),
    description: str(p?.description, 600),
  })).filter(p => p.name);
}

/** Dedupe skills case-insensitively, preserving first spelling. */
export function sanitizeSkills(v: unknown): string[] {
  const seen = new Set<string>();
  return strList(v, 60, 50).filter(s => {
    const k = s.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Sanitise a full CV document (used for user edits to a tailored CV). */
export function sanitizeCV(v: any): CVDocument {
  return {
    fullName: str(v?.fullName, 120),
    email: str(v?.email, 200),
    title: str(v?.title, 160),
    phone: str(v?.phone, 40),
    location: str(v?.location, 120),
    linkedin: safeUrl(v?.linkedin),
    github: safeUrl(v?.github),
    portfolio: safeUrl(v?.portfolio),
    summary: str(v?.summary, 2000),
    skills: sanitizeSkills(v?.skills),
    experience: sanitizeExperience(v?.experience),
    education: sanitizeEducation(v?.education),
    certifications: strList(v?.certifications, 20, 200),
    projects: sanitizeProjects(v?.projects),
  };
}

/** DB row → API profile (camelCase). */
export function rowToProfile(row: any): Profile & { id: string; createdAt?: string; resumeText?: string } {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name || '',
    title: row.title || '',
    phone: row.phone || '',
    location: row.location || '',
    linkedin: row.linkedin || '',
    github: row.github || '',
    portfolio: row.portfolio || '',
    summary: row.summary || '',
    skills: parse<string[]>(row.skills, []),
    experience: sanitizeExperience(parse(row.experience, [])),
    education: sanitizeEducation(parse(row.education, [])),
    certifications: parse<string[]>(row.certifications, []),
    projects: parse<Project[]>(row.projects, []),
    resumeText: row.resume_text || '',
    createdAt: row.created_at ? String(row.created_at).replace(' ', 'T') + (/[zZ+]/.test(String(row.created_at)) ? '' : 'Z') : undefined,
  };
}

/** What a profile still needs before it can produce a decent application. */
export function profileGaps(p: Profile): string[] {
  const gaps: string[] = [];
  if (!p.fullName) gaps.push('full name');
  if (!p.title) gaps.push('professional title');
  if (p.skills.length < 3) gaps.push('at least 3 skills');
  if (p.experience.length === 0 && p.projects.length === 0) gaps.push('work experience or a project');
  return gaps;
}
