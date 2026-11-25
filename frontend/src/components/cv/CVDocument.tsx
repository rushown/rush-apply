import type { CV } from '../../types';

/**
 * Paper-style, ATS-friendly CV. Single column, real text (no images), standard
 * section headings — parses cleanly in applicant tracking systems.
 * Rendered identically on screen and in print (see .cv-paper in index.css).
 */
export default function CVDocument({ cv, highlight = [] }: { cv: CV; highlight?: string[] }) {
  const hl = new Set(highlight.map(h => h.toLowerCase()));
  const links = [
    cv.linkedin && { label: prettyUrl(cv.linkedin), href: cv.linkedin },
    cv.github && { label: prettyUrl(cv.github), href: cv.github },
    cv.portfolio && { label: prettyUrl(cv.portfolio), href: cv.portfolio },
  ].filter(Boolean) as { label: string; href: string }[];
  const contact = [cv.email, cv.phone, cv.location].filter(Boolean);

  return (
    <article className="cv-paper">
      <header className="cv-header">
        <h1>{cv.fullName || 'Your Name'}</h1>
        {cv.title && <p className="cv-title">{cv.title}</p>}
        {(contact.length > 0 || links.length > 0) && (
          <p className="cv-contact">
            {contact.map((c, i) => <span key={i}>{c}</span>)}
            {links.map(l => (
              <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>
            ))}
          </p>
        )}
      </header>

      {cv.summary && (
        <section>
          <h2>Summary</h2>
          <p>{cv.summary}</p>
        </section>
      )}

      {cv.skills.length > 0 && (
        <section>
          <h2>Skills</h2>
          <p className="cv-skills">
            {cv.skills.map((s, i) => (
              <span key={s}>
                {hl.has(s.toLowerCase()) ? <strong>{s}</strong> : s}
                {i < cv.skills.length - 1 ? ' · ' : ''}
              </span>
            ))}
          </p>
        </section>
      )}

      {cv.experience.length > 0 && (
        <section>
          <h2>Experience</h2>
          {cv.experience.map((e, i) => (
            <div key={i} className="cv-entry">
              <div className="cv-entry-head">
                <span><strong>{e.role}</strong>{e.company && <> · {e.company}</>}{e.location && <span className="cv-muted"> · {e.location}</span>}</span>
                <span className="cv-muted">{dateRange(e.start, e.end)}</span>
              </div>
              {e.bullets.length > 0 && (
                <ul>{e.bullets.map((b, j) => <li key={j}>{b}</li>)}</ul>
              )}
            </div>
          ))}
        </section>
      )}

      {cv.projects.length > 0 && (
        <section>
          <h2>Projects</h2>
          {cv.projects.map((p, i) => (
            <div key={i} className="cv-entry">
              <div className="cv-entry-head">
                <strong>{p.name}</strong>
                {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer" className="cv-muted">{prettyUrl(p.url)}</a>}
              </div>
              {p.description && <p>{p.description}</p>}
            </div>
          ))}
        </section>
      )}

      {cv.education.length > 0 && (
        <section>
          <h2>Education</h2>
          {cv.education.map((e, i) => (
            <div key={i} className="cv-entry-head">
              <span><strong>{[e.degree, e.field].filter(Boolean).join(', ')}</strong>{e.school && <> · {e.school}</>}</span>
              <span className="cv-muted">{e.year}</span>
            </div>
          ))}
        </section>
      )}

      {cv.certifications.length > 0 && (
        <section>
          <h2>Certifications</h2>
          <ul>{cv.certifications.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </section>
      )}
    </article>
  );
}

function prettyUrl(u: string) {
  return u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
}

function dateRange(start?: string, end?: string) {
  if (!start && !end) return '';
  return `${start || ''} – ${end || 'Present'}`;
}

/** Build a CV object from a user profile (drops account-only fields). */
export function cvFromUser(u: Partial<CV>): CV {
  return {
    fullName: u.fullName || '', email: u.email || '', title: u.title || '', phone: u.phone || '',
    location: u.location || '', linkedin: u.linkedin || '', github: u.github || '', portfolio: u.portfolio || '',
    summary: u.summary || '', skills: u.skills || [], experience: u.experience || [], education: u.education || [],
    certifications: u.certifications || [], projects: u.projects || [],
  };
}
