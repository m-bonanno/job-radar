import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Disclosure, Fieldset, Surface, Textfield } from '@viraui/react';
import { CV_ACCENTS, CV_LIMITS, CV_TEMPLATE_LABEL, CV_TEMPLATES, emptyCv } from '../../../../shared/cv.ts';
import type { CvAccent, CvDoc, CvExperience, CvPoint, CvSchool } from '../../../../shared/types.ts';
import { api, type Profile } from '../api.ts';
import { CvPreview } from '../components/CvPreview.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { printOnly } from '../components/printOnly.ts';
import { Segmented } from '../components/Segmented.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { cvChanged, madeFor, moved, newExperience, newSchool } from '../lib/cvForm.ts';
import { useDirty } from '../lib/dirty.ts';
import { Check } from '../components/Check.tsx';
import { Columns } from './Columns.tsx';

/**
 * «Il tuo CV» (#264), in Profilo → Chi sei: the CV as fields, filled once by the profile's AI from the uploaded PDF
 * («Compila dal CV») or by hand, the sheet that follows each change beside them (under them on a phone), and «Stampa o
 * salva in PDF» (the browser's print window, on this computer). Saved on its own («Salva il CV»), apart from the
 * profile's «Salva»; `photo`: the profile's, for «Metti la foto»; `onDirty`: it has edits not saved yet, for Profilo's index
 */
export function CvBuilder({ profile, photo, onDirty }: { profile: Profile; photo: string | null; onDirty: (dirty: boolean) => void }) {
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
  const dirty = draft !== null && cvChanged(draft, saved ?? null);
  useDirty(`cv:${profile.id}`, dirty);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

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
            <Button variant="secondary" disabled={fill.busy} onClick={() => void fromCv()}>
              {fill.busy ? "L'AI sta leggendo il CV…" : "Compila dal CV con l'AI"}
            </Button>
          )}
          <Button variant="secondary" onClick={() => setDraft(emptyCv(profile.name))}>Comincia da zero</Button>
        </div>
        <StatusText msg={fill.msg} />
      </div>
    );
  }

  const set = <K extends keyof CvDoc>(key: K, value: CvDoc[K]) => setDraft({ ...draft, [key]: value });
  const setExp = (i: number, e: CvExperience) => set('experiences', draft.experiences.map((x, j) => (j === i ? e : x)));
  const setSchool = (i: number, e: CvSchool) => set('education', draft.education.map((x, j) => (j === i ? e : x)));

  return (
    <Columns colMinWidth="22rem">
      <div className="cv-form">
        <Group title="Aspetto">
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
          {photo && <Check checked={draft.photo} onCheckedChange={(on) => set('photo', on)} label="Metti la foto" />}
        </Group>

        <Group title="Contatti">
          <Text label="Nome e cognome" value={draft.name} onChange={(v) => set('name', v)} />
          <Text label="Che lavoro fai o cerchi" value={draft.headline} placeholder="es. Segretario/a, receptionist" onChange={(v) => set('headline', v)} />
          <Columns colMinWidth="8rem" columnGap="m" rowGap="m">
            <Text label="Città (e provincia)" value={draft.town} placeholder="non serve l'indirizzo" onChange={(v) => set('town', v)} />
            <Text label="Telefono" value={draft.phone} onChange={(v) => set('phone', v)} />
          </Columns>
          <Text label="Email" value={draft.email} onChange={(v) => set('email', v)} />
        </Group>

        <label className="field">
          <span>Presentazione (facoltativa)</span>
          <textarea rows={3} maxLength={CV_LIMITS.summary} value={draft.summary} onChange={(e) => set('summary', e.target.value)} />
          <small className="hint">Due o tre frasi: che lavoro sai fare e cosa cerchi.</small>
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
              <Columns colMinWidth="6rem" columnGap="m" rowGap="m">
                <Text label="Dal" value={e.from} placeholder="es. 2021" onChange={(v) => setExp(i, { ...e, from: v })} />
                <Text label="Al" value={e.to} placeholder="es. oggi" onChange={(v) => setExp(i, { ...e, to: v })} />
              </Columns>
              <div className="field">
                <span>Cosa facevi</span>
                <Points label="Cosa facevi" points={e.points} max={CV_LIMITS.points} onChange={(points) => setExp(i, { ...e, points })} />
              </div>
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
              <Columns colMinWidth="6rem" columnGap="m" rowGap="m">
                <Text label="Dal" value={e.from} onChange={(v) => setSchool(i, { ...e, from: v })} />
                <Text label="Al" value={e.to} onChange={(v) => setSchool(i, { ...e, to: v })} />
              </Columns>
            </Entry>
          ))}
        </Entries>

        <Group title="Lingue">
          {draft.languages.map((l, i) => (
            <div key={i} className="add-row cv-language">
              <div className="grow">
                <Text label="Lingua" value={l.name} onChange={(v) => set('languages', draft.languages.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
              </div>
              <div className="grow">
                <Text label="Livello" value={l.level} placeholder="es. B1" onChange={(v) => set('languages', draft.languages.map((x, j) => (j === i ? { ...x, level: v } : x)))} />
              </div>
              <Button variant="flat" aria-label="Togli la lingua" onClick={() => set('languages', draft.languages.filter((_, j) => j !== i))}>
                <Icon d={ICON.x} />
              </Button>
            </div>
          ))}
          {draft.languages.length < CV_LIMITS.languages && (
            <Add onClick={() => set('languages', [...draft.languages, { name: '', level: '' }])}>Aggiungi una lingua</Add>
          )}
        </Group>

        <Group title="Patenti e attestati">
          <Points label="Patenti e attestati" points={draft.certificates} max={CV_LIMITS.certificates} placeholder="es. Patente B, Attestato HACCP"
            onChange={(certificates) => set('certificates', certificates)} />
        </Group>
        <Text label="Disponibilità" value={draft.availability} placeholder="es. da subito, anche nel weekend" onChange={(v) => set('availability', v)} />
        <Check checked={draft.consent} onCheckedChange={(on) => set('consent', on)}
          label="In fondo, la frase sul trattamento dei dati personali (GDPR)" />
      </div>

      {/* Beside the fields it stays in sight, its buttons first: on a low screen the sheet's end is what doesn't fit */}
      <div className="cv-output">
        <div className="add-row">
          <Button variant="primary" disabled={save.busy || !dirty}
            onClick={() => save.run(async () => {
              const { doc } = await api.saveCvDoc(profile.id, draft);
              madeFor.clear();
              setSaved(doc);
              setDraft(doc);
              return 'CV salvato.';
            })}>
            Salva il CV
          </Button>
          <Button variant="secondary" addon={<Icon d={ICON.file} />} onClick={() => printOnly(sheet.current)}>
            Stampa o salva in PDF
          </Button>
          {hasCv && !startOver && (
            <Button variant="flat" onClick={() => setStartOver(true)}>Riprendi i testi dal CV originale</Button>
          )}
          <StatusText msg={save.msg} />
        </div>
        {startOver && (
          <div className="stack">
            <p>L&apos;AI rilegge il CV caricato e riscrive tutti i campi: le correzioni fatte a mano si perdono (finché non salvi, il CV salvato resta).</p>
            <div className="add-row">
              <Button variant="secondary" disabled={fill.busy} onClick={() => void fromCv()}>
                {fill.busy ? "L'AI sta leggendo il CV…" : 'Sì, riprendi dal CV'}
              </Button>
              <Button variant="flat" onClick={() => setStartOver(false)}>Annulla</Button>
            </div>
          </div>
        )}
        <StatusText msg={fill.msg} />
        <div ref={sheet} className="cv-print"><CvPreview doc={draft} photo={photo} /></div>
        <p className="hint">
          «Stampa o salva in PDF» apre la finestra di stampa del browser: scegli «Salva come PDF» per avere il file. Il CV
          resta su questo computer.
        </p>
      </div>
    </Columns>
  );
}

/** A group of the CV's fields under its title */
function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return <Fieldset aria-labelledby={id}><div className="stack"><h3 id={id}>{title}</h3>{children}</div></Fieldset>;
}

function Add({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <div><Button variant="secondary" size="s" addon={<Icon d={ICON.plus} />} onClick={onClick}>{children}</Button></div>;
}

function Text(props: { label: string; value: string; placeholder?: string; onChange: (v: string) => void }) {
  return (
    <Textfield type="text" label={props.label} value={props.value} maxLength={CV_LIMITS.line} placeholder={props.placeholder}
      onValueChange={props.onChange} fullWidth />
  );
}

function Entries(props: { title: string; add: string; full: boolean; onAdd: () => void; children: ReactNode }) {
  return (
    <Group title={props.title}>
      {props.children}
      {!props.full && <Add onClick={props.onAdd}>{props.add}</Add>}
    </Group>
  );
}

/** One experience or school: folded under its name (a new one open), with «Nel PDF», up, down and «Togli» */
function Entry(props: {
  label: string; hidden?: boolean; onHide: (hidden: boolean) => void; onMove: (by: -1 | 1) => void; onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <Surface border="all" radius="m" overflow="hidden">
      <Disclosure defaultOpen={props.label.startsWith('Nuov')}>
        <Disclosure.Trigger><span>{props.label}{props.hidden && <span className="muted small"> · non nel PDF</span>}</span></Disclosure.Trigger>
        <Disclosure.Panel hiddenUntilFound>
          <div className="stack cv-entry-edit">
            {props.children}
            <div className="add-row">
              <div><Check checked={!props.hidden} onCheckedChange={(on) => props.onHide(!on)} label="Nel PDF" /></div>
              <Button variant="flat" aria-label="Sposta su" onClick={() => props.onMove(-1)}>↑</Button>
              <Button variant="flat" aria-label="Sposta giù" onClick={() => props.onMove(1)}>↓</Button>
              <Button variant="flat" onClick={props.onRemove}>Togli</Button>
            </div>
          </div>
        </Disclosure.Panel>
      </Disclosure>
    </Surface>
  );
}

/** Lines that can each be left out of the PDF without deleting them; `label`: of what, for screen readers */
function Points(props: { label: string; points: CvPoint[]; max: number; placeholder?: string; onChange: (p: CvPoint[]) => void }) {
  const { points, onChange } = props;
  const at = (i: number, p: CvPoint) => onChange(points.map((x, j) => (j === i ? p : x)));
  return (
    <>
      {points.map((p, i) => (
        <div key={i} className="add-row cv-point">
          <div className="grow">
            <Textfield type="text" value={p.text} maxLength={CV_LIMITS.point} placeholder={props.placeholder} aria-label={`${props.label}, riga ${i + 1}`}
              onValueChange={(text) => at(i, { ...p, text })} fullWidth />
          </div>
          <div><Check checked={!p.hidden} onCheckedChange={(on) => at(i, { text: p.text, ...(!on && { hidden: true }) })} label="Nel PDF" /></div>
          <Button variant="flat" aria-label="Togli la riga" onClick={() => onChange(points.filter((_, j) => j !== i))}>
            <Icon d={ICON.x} />
          </Button>
        </div>
      ))}
      {points.length < props.max && <Add onClick={() => onChange([...points, { text: '' }])}>Aggiungi una riga</Add>}
    </>
  );
}
