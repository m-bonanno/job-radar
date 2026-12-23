import type { CSSProperties } from 'react';
import { CV_ACCENTS, CV_HEADINGS } from '../../../../shared/cv.ts';
import type { CvDoc } from '../../../../shared/types.ts';
import { shownCv } from '../lib/cvForm.ts';

/**
 * The CV as a sheet of paper (#264), in one of the two templates: one column, or a side column with contacts,
 * languages, licences and availability. What is marked hidden is left out. White paper in every theme: it is what
 * prints and becomes the PDF. `photo`: the profile's, there only when the CV asks for it
 */
export function CvPreview({ doc, photo }: { doc: CvDoc; photo?: string | null }) {
  const cv = shownCv(doc);
  const h = CV_HEADINGS[cv.lang];
  const style = { '--cv-accent': CV_ACCENTS[cv.accent].color } as CSSProperties;
  const dates = (from: string, to: string) => [from, to].filter(Boolean).join(' – ');
  const contacts = [cv.town, cv.phone, cv.email].filter(Boolean);

  const face = doc.photo && photo && <img className="cv-photo" src={photo} alt="" />;

  const head = (
    <header className="cv-head">
      {cv.template === 'single' && face}
      <h1>{cv.name || 'Nome e cognome'}</h1>
      {cv.headline && <p className="cv-headline">{cv.headline}</p>}
      {cv.template === 'single' && contacts.length > 0 && <p className="cv-contacts">{contacts.join(' · ')}</p>}
    </header>
  );
  const profile = cv.summary && (
    <section><h2>{h.profile}</h2><p className="cv-summary">{cv.summary}</p></section>
  );
  const experience = cv.experiences.length > 0 && (
    <section>
      <h2>{h.experience}</h2>
      {cv.experiences.map((e) => (
        <article key={e.id} className="cv-entry">
          <div className="cv-entry-head">
            <strong>{[e.role, e.employer].filter(Boolean).join(' · ')}</strong>
            <span className="cv-when">{dates(e.from, e.to)}</span>
          </div>
          {e.place && <p className="cv-place">{e.place}</p>}
          {e.points.length > 0 && <ul>{e.points.map((p, i) => <li key={i}>{p.text}</li>)}</ul>}
        </article>
      ))}
    </section>
  );
  const education = cv.education.length > 0 && (
    <section>
      <h2>{h.education}</h2>
      {cv.education.map((e) => (
        <article key={e.id} className="cv-entry">
          <div className="cv-entry-head">
            <strong>{e.title || e.school}</strong>
            <span className="cv-when">{dates(e.from, e.to)}</span>
          </div>
          {e.title && (e.school || e.place) && <p className="cv-place">{[e.school, e.place].filter(Boolean).join(', ')}</p>}
        </article>
      ))}
    </section>
  );
  const languages = cv.languages.length > 0 && (
    <section>
      <h2>{h.languages}</h2>
      <ul className="cv-plain">{cv.languages.map((l) => <li key={l.name}>{l.name}{l.level && `: ${l.level}`}</li>)}</ul>
    </section>
  );
  const certificates = cv.certificates.length > 0 && (
    <section><h2>{h.certificates}</h2><ul className="cv-plain">{cv.certificates.map((c, i) => <li key={i}>{c.text}</li>)}</ul></section>
  );
  const availability = cv.availability && <section><h2>{h.availability}</h2><p>{cv.availability}</p></section>;
  const consent = cv.consent && <p className="cv-consent">{h.consent}</p>;

  if (cv.template === 'sidebar') {
    return (
      <div className="cv-page is-sidebar" style={style} lang={cv.lang}>
        <aside className="cv-side">
          {face}
          {contacts.length > 0 && (
            <section><h2>{h.contacts}</h2><ul className="cv-plain">{contacts.map((c) => <li key={c}>{c}</li>)}</ul></section>
          )}
          {languages}
          {certificates}
          {availability}
        </aside>
        <div className="cv-main">
          {head}
          {profile}
          {experience}
          {education}
          {consent}
        </div>
      </div>
    );
  }
  return (
    <div className="cv-page is-single" style={style} lang={cv.lang}>
      {head}
      {profile}
      {experience}
      {education}
      {languages}
      {certificates}
      {availability}
      {consent}
    </div>
  );
}
