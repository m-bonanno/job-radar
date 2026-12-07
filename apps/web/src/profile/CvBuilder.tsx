import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CV_ACCENTS, CV_LIMITS, CV_TEMPLATE_LABEL, CV_TEMPLATES, emptyCv } from '../../../../shared/cv.ts';
import type { CvAccent, CvDoc, CvExperience, CvPoint, CvSchool } from '../../../../shared/types.ts';
import { api, type Profile } from '../api.ts';
import { CvPreview } from '../components/CvPreview.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { printOnly } from '../components/printOnly.ts';
import { Segmented } from '../components/Segmented.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { cvChanged, moved, newExperience, newSchool } from '../lib/cvForm.ts';
import { useDirty } from '../lib/dirty.ts';

/**
 * «Il tuo CV» (#264), in Profilo → Chi sei: the CV as fields, filled once by the profile's AI from the uploaded PDF
 * («Compila dal CV») or by hand, the sheet under them that follows each change, and «Stampa o salva in PDF» (the
 * browser's print window, on this computer). Saved on its own («Salva il CV»), apart from the profile's «Salva»
 */
export function CvBuilder({ profile }: { profile: Profile }) {
  const [saved, setSaved] = useState<CvDoc | null>();
  const [draft, setDraft] = useState<CvDoc | null>(null);
  const [startOver, setStartOver] = useState(false);
  const load = useAction();
  const fill = useAction();
  const save = useAction(4000);
  const sheet = useRef<HTMLDivElement>(null);
  const hasCv = profile.cvFiles.length > 0;

  useEffect(() => {
    let alive = true;
    setSaved(undefined);
    void load.run(async () => {
      const { doc } = await api.cvDoc(profile.id);
      if (!alive) return;
      setSaved(doc);
      setDraft(doc);
    });
    return () => {
      alive = false;
    };
  }, [profile.id]);
  useDirty(`cv:${profile.id}`, draft !== null && cvChanged(draft, saved ?? null));

  const fromCv = () => fill.run(async () => {
    const { doc } = await api.cvFromCv(profile.id);
    setDraft(doc);
    setStartOver(false);
    return "Campi compilati dal CV: rileggili, correggi quello che serve e poi «Salva il CV».";
  });

  if (saved === undefined) return load.msg ? <StatusText msg={load.msg} /> : <p className="muted small">Carico il CV…</p>;
  if (!draft) {
    return (
      <div className="stack">
        <div className="add-row">
          {hasCv && (
            <button type="button" className="btn primary" disabled={fill.busy} onClick={() => void fromCv()}>
              {fill.busy ? "L'AI sta leggendo il CV…" : "Compila dal CV con l'AI"}
            </button>
          )}
          <button type="button" className="btn" onClick={() => setDraft(emptyCv(profile.name))}>Comincia da zero</button>
        </div>
        <StatusText msg={fill.msg} />
      </div>
    );
  }

  const set = <K extends keyof CvDoc>(key: K, value: CvDoc[K]) => setDraft({ ...draft, [key]: value });
  const setExp = (i: number, e: CvExperience) => set('experiences', draft.experiences.map((x, j) => (j === i ? e : x)));
  const setSchool = (i: number, e: CvSchool) => set('education', draft.education.map((x, j) => (j === i ? e : x)));

  return (
    <div className="cv-builder">
      <div className="cv-form stack">
        <fieldset className="cv-fieldset">
          <legend>Aspetto</legend>
          <Segmented label="Modello" options={CV_TEMPLATES.map((t) => ({ id: t, label: CV_TEMPLATE_LABEL[t] }))} value={draft.template}
            onChange={(t) => set('template', t)} />
          <div className="cv-accents" role="radiogroup" aria-label="Colore">
            {(Object.keys(CV_ACCENTS) as CvAccent[]).map((a) => (
              <label key={a} className="cv-accent" title={CV_ACCENTS[a].label}>
                <input type="radio" name={`cv-accent-${profile.id}`} checked={draft.accent === a} onChange={() => set('accent', a)} />
                <span style={{ background: CV_ACCENTS[a].color }} aria-hidden="true" />
                <span className="sr-only">{CV_ACCENTS[a].label}</span>
              </label>
            ))}
          </div>
          <Segmented label="Lingua dei titoli" options={[{ id: 'it', label: 'Italiano' }, { id: 'en', label: 'English' }]}
            value={draft.lang} onChange={(l) => set('lang', l)} />
        </fieldset>

        <fieldset className="cv-fieldset">
          <legend>Contatti</legend>
          <Text label="Nome e cognome" value={draft.name} onChange={(v) => set('name', v)} />
          <Text label="Che lavoro fai o cerchi" value={draft.headline} placeholder="es. Segretario/a, receptionist" onChange={(v) => set('headline', v)} />
          <Text label="Città (e provincia)" value={draft.town} placeholder="non serve l'indirizzo" onChange={(v) => set('town', v)} />
          <Text label="Telefono" value={draft.phone} onChange={(v) => set('phone', v)} />
          <Text label="Email" value={draft.email} onChange={(v) => set('email', v)} />
        </fieldset>

        <label className="field">
          <span>Presentazione (facoltativa)</span>
          <small className="hint">Due o tre frasi: che lavoro sai fare e cosa cerchi.</small>
          <textarea rows={3} maxLength={CV_LIMITS.summary} value={draft.summary} onChange={(e) => set('summary', e.target.value)} />
        </label>

        <Entries title="Esperienze di lavoro" add="Aggiungi un'esperienza" onAdd={() => set('experiences', [...draft.experiences, newExperience(draft)])}
          full={draft.experiences.length >= CV_LIMITS.experiences}>
          {draft.experiences.map((e, i) => (
            <Entry key={e.id} label={[e.role, e.employer].filter(Boolean).join(' · ') || 'Nuova esperienza'} hidden={e.hidden}
              onHide={(h) => setExp(i, { ...e, hidden: h || undefined })}
              onMove={(by) => set('experiences', moved(draft.experiences, i, by))}
              onRemove={() => set('experiences', draft.experiences.filter((_, j) => j !== i))}>
              <Text label="Ruolo" value={e.role} onChange={(v) => setExp(i, { ...e, role: v })} />
              <Text label="Azienda" value={e.employer} onChange={(v) => setExp(i, { ...e, employer: v })} />
              <Text label="Luogo" value={e.place} onChange={(v) => setExp(i, { ...e, place: v })} />
              <div className="add-row">
                <Text label="Dal" value={e.from} placeholder="es. 2021" onChange={(v) => setExp(i, { ...e, from: v })} />
                <Text label="Al" value={e.to} placeholder="es. oggi" onChange={(v) => setExp(i, { ...e, to: v })} />
              </div>
              <Points label="Cosa facevi" points={e.points} max={CV_LIMITS.points} onChange={(points) => setExp(i, { ...e, points })} />
            </Entry>
          ))}
        </Entries>

        <Entries title="Istruzione e formazione" add="Aggiungi un titolo o un corso" onAdd={() => set('education', [...draft.education, newSchool(draft)])}
          full={draft.education.length >= CV_LIMITS.education}>
          {draft.education.map((e, i) => (
            <Entry key={e.id} label={e.title || e.school || 'Nuovo titolo'} hidden={e.hidden}
              onHide={(h) => setSchool(i, { ...e, hidden: h || undefined })}
              onMove={(by) => set('education', moved(draft.education, i, by))}
              onRemove={() => set('education', draft.education.filter((_, j) => j !== i))}>
              <Text label="Titolo o corso" value={e.title} onChange={(v) => setSchool(i, { ...e, title: v })} />
              <Text label="Scuola o ente" value={e.school} onChange={(v) => setSchool(i, { ...e, school: v })} />
              <Text label="Luogo" value={e.place} onChange={(v) => setSchool(i, { ...e, place: v })} />
              <div className="add-row">
                <Text label="Dal" value={e.from} onChange={(v) => setSchool(i, { ...e, from: v })} />
                <Text label="Al" value={e.to} onChange={(v) => setSchool(i, { ...e, to: v })} />
              </div>
            </Entry>
          ))}
        </Entries>

        <fieldset className="cv-fieldset">
          <legend>Lingue</legend>
          {draft.languages.map((l, i) => (
            <div key={i} className="add-row">
              <Text label="Lingua" value={l.name} onChange={(v) => set('languages', draft.languages.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
              <Text label="Livello" value={l.level} placeholder="es. madrelingua, B1" onChange={(v) => set('languages', draft.languages.map((x, j) => (j === i ? { ...x, level: v } : x)))} />
              <button type="button" className="btn ghost" onClick={() => set('languages', draft.languages.filter((_, j) => j !== i))}>Togli</button>
            </div>
          ))}
          {draft.languages.length < CV_LIMITS.languages && (
            <button type="button" className="link small" onClick={() => set('languages', [...draft.languages, { name: '', level: '' }])}>
              <Icon d={ICON.plus} /> Aggiungi una lingua
            </button>
          )}
        </fieldset>

        <Points label="Patenti e attestati" points={draft.certificates} max={CV_LIMITS.certificates} placeholder="es. Patente B, Attestato HACCP"
          onChange={(certificates) => set('certificates', certificates)} />
        <Text label="Disponibilità" value={draft.availability} placeholder="es. da subito, anche nel weekend" onChange={(v) => set('availability', v)} />
        <label className="check">
          <input type="checkbox" checked={draft.consent} onChange={(e) => set('consent', e.target.checked)} />
          In fondo, la frase sul trattamento dei dati personali (GDPR)
        </label>
      </div>

      <div ref={sheet} className="cv-print"><CvPreview doc={draft} /></div>

      <div className="cv-actions add-row">
        <button type="button" className="btn primary" disabled={save.busy || !cvChanged(draft, saved)}
          onClick={() => save.run(async () => {
            const { doc } = await api.saveCvDoc(profile.id, draft);
            setSaved(doc);
            setDraft(doc);
            return 'CV salvato.';
          })}>
          Salva il CV
        </button>
        <button type="button" className="btn" onClick={() => printOnly(sheet.current)}>
          <Icon d={ICON.file} /> Stampa o salva in PDF
        </button>
        {hasCv && !startOver && (
          <button type="button" className="btn ghost" onClick={() => setStartOver(true)}>Riprendi i testi dal CV originale</button>
        )}
        <StatusText msg={save.msg} />
      </div>
      {startOver && (
        <div className="cv-start-over">
          <p>L&apos;AI rilegge il CV caricato e riscrive tutti i campi: le correzioni fatte a mano si perdono (finché non salvi, il CV salvato resta).</p>
          <div className="add-row">
            <button type="button" className="btn" disabled={fill.busy} onClick={() => void fromCv()}>
              {fill.busy ? "L'AI sta leggendo il CV…" : 'Sì, riprendi dal CV'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setStartOver(false)}>Annulla</button>
          </div>
        </div>
      )}
      <StatusText msg={fill.msg} />
      <p className="hint">
        «Stampa o salva in PDF» apre la finestra di stampa del browser: scegli «Salva come PDF» per avere il file. Il CV
        resta su questo computer.
      </p>
    </div>
  );
}

function Text(props: { label: string; value: string; placeholder?: string; onChange: (v: string) => void }) {
  return (
    <label className="field compact">
      <span>{props.label}</span>
      <input type="text" value={props.value} maxLength={CV_LIMITS.line} placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)} />
    </label>
  );
}

function Entries(props: { title: string; add: string; full: boolean; onAdd: () => void; children: ReactNode }) {
  return (
    <fieldset className="cv-fieldset">
      <legend>{props.title}</legend>
      {props.children}
      {!props.full && (
        <button type="button" className="link small" onClick={props.onAdd}><Icon d={ICON.plus} /> {props.add}</button>
      )}
    </fieldset>
  );
}

/** One experience or school: folded under its name, with «Nel PDF», up, down and «Togli» */
function Entry(props: {
  label: string; hidden?: boolean; onHide: (hidden: boolean) => void; onMove: (by: -1 | 1) => void; onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <details className={`cv-entry-edit${props.hidden ? ' is-hidden' : ''}`} open={props.label.startsWith('Nuov')}>
      <summary>{props.label}{props.hidden && <span className="muted small"> · non nel PDF</span>}</summary>
      <div className="stack">
        {props.children}
        <div className="add-row">
          <label className="check">
            <input type="checkbox" checked={!props.hidden} onChange={(e) => props.onHide(!e.target.checked)} /> Nel PDF
          </label>
          <button type="button" className="btn ghost" aria-label="Sposta su" onClick={() => props.onMove(-1)}>↑</button>
          <button type="button" className="btn ghost" aria-label="Sposta giù" onClick={() => props.onMove(1)}>↓</button>
          <button type="button" className="btn ghost" onClick={props.onRemove}>Togli</button>
        </div>
      </div>
    </details>
  );
}

/** Lines that can each be left out of the PDF without deleting them */
function Points(props: { label: string; points: CvPoint[]; max: number; placeholder?: string; onChange: (p: CvPoint[]) => void }) {
  const { points, onChange } = props;
  const at = (i: number, p: CvPoint) => onChange(points.map((x, j) => (j === i ? p : x)));
  return (
    <div className="field compact">
      <span>{props.label}</span>
      {points.map((p, i) => (
        <div key={i} className="add-row cv-point">
          <input type="text" value={p.text} maxLength={CV_LIMITS.point} placeholder={props.placeholder} aria-label={`${props.label}, riga ${i + 1}`}
            onChange={(e) => at(i, { ...p, text: e.target.value })} />
          <label className="check small">
            <input type="checkbox" checked={!p.hidden} onChange={(e) => at(i, { text: p.text, ...(!e.target.checked && { hidden: true }) })} />
            Nel PDF
          </label>
          <button type="button" className="btn ghost" aria-label="Togli la riga" onClick={() => onChange(points.filter((_, j) => j !== i))}>
            <Icon d={ICON.x} />
          </button>
        </div>
      ))}
      {points.length < props.max && (
        <button type="button" className="link small" onClick={() => onChange([...points, { text: '' }])}><Icon d={ICON.plus} /> Aggiungi una riga</button>
      )}
    </div>
  );
}
