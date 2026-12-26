import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Disclosure, IconButton, Radio, RadioGroup, Stack, Surface, Text, Textfield } from '@viraui/react';
import { CV_ACCENTS, CV_LIMITS, CV_TEMPLATE_LABEL, CV_TEMPLATES, emptyCv } from '../../../../shared/cv.ts';
import type { CvAccent, CvDoc, CvExperience, CvPoint, CvSchool } from '../../../../shared/types.ts';
import { api, type Profile } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { CvPreview } from '../components/CvPreview.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { printOnly } from '../components/printOnly.ts';
import { LongText } from '../components/LongText.tsx';
import { Group, Hint, Row } from '../components/Section.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { focusLost } from '../lib/a11y.ts';
import { afterSave, cvChanged, lookOf, madeFor, moved, newExperience, newSchool, writtenSince } from '../lib/cvForm.ts';
import { useDirty } from '../lib/dirty.ts';
import { Columns } from './Columns.tsx';

/**
 * «Il tuo CV» (#264), in Profilo → Chi sei: the CV as fields, filled once by the profile's AI from the uploaded PDF
 * («Compila dal CV») or by hand, the sheet that follows each change beside them (under them on a phone), and «Stampa o
 * salva in PDF» (the browser's print window, on this computer). Saved on its own («Salva il CV»), apart from the
 * profile's «Salva»; `photo`: the profile's, for «Metti la foto»; `onDirty`: it has edits not saved yet, for Profilo's index;
 * `onRead`: the one just saved is what the AI reads (no uploaded CV has text)
 */
export function CvBuilder({ profile, photo, onDirty, onRead }: {
  profile: Profile; photo: string | null; onDirty: (dirty: boolean) => void; onRead: () => void;
}) {
  const [saved, setSaved] = useState<CvDoc | null>();
  const [draft, setDraft] = useState<CvDoc | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useAction();
  const fill = useAction();
  const save = useAction(4000);
  const sheet = useRef<HTMLDivElement>(null);
  // The fields take the place of the button that began them, and its focus; not when the CV was there already
  const form = useRef<HTMLElement>(null);
  const empty = useRef(false);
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

  useEffect(() => {
    if (draft && empty.current && focusLost(document.activeElement, document.body)) form.current?.querySelector<HTMLElement>('input[type=text]')?.focus();
    empty.current = saved === null && draft === null;
  }, [saved, draft === null]);

  // Read when the AI answers, maybe minutes later
  const latest = useRef(draft);
  latest.current = draft;
  const fromCv = () => fill.run(async () => {
    const { doc } = await api.cvFromCv(profile.id);
    if (writtenSince(latest.current, draft, profile.name)) {
      return "L'AI ha letto il CV, ma intanto hai scritto a mano: i tuoi testi restano. Per avere i suoi, «Riprendi i testi dal CV originale».";
    }
    // Saved, or its look changed, while the AI was reading: it is that one these fields replace
    setDraft((d) => (d ? { ...doc, ...lookOf(d), updatedAt: d.updatedAt } : doc));
    return "Campi compilati dal CV: rileggili, correggi quello che serve e poi «Salva il CV».";
  });

  if (saved === undefined) return load.msg ? <StatusText msg={load.msg} /> : <Hint>Carico il CV…</Hint>;
  if (!draft) {
    return (
      <Stack rowGap="m">
        <Row>
          {hasCv && (
            <Button variant="secondary" disabled={fill.busy} onClick={() => void fromCv()}>
              {fill.busy ? "L'AI sta leggendo il CV…" : "Compila dal CV con l'AI"}
            </Button>
          )}
          <Button variant="secondary" onClick={() => setDraft(emptyCv(profile.name))}>Comincia da zero</Button>
        </Row>
        <StatusText msg={fill.msg} />
      </Stack>
    );
  }

  const set = <K extends keyof CvDoc>(key: K, value: CvDoc[K]) => setDraft({ ...draft, [key]: value });
  const setExp = (i: number, e: CvExperience) => set('experiences', draft.experiences.map((x, j) => (j === i ? e : x)));
  const setSchool = (i: number, e: CvSchool) => set('education', draft.education.map((x, j) => (j === i ? e : x)));

  return (
    <Columns colMinWidth="22rem">
      <Stack rowGap="l" ref={form}>
        <Group label="Aspetto">
          <Segmented label="Modello" options={CV_TEMPLATES.map((t) => ({ id: t, label: CV_TEMPLATE_LABEL[t] }))} value={draft.template}
            onChange={(t) => set('template', t)} />
          <Segmented label="Lingua dei titoli" options={[{ id: 'it', label: 'Italiano' }, { id: 'en', label: 'English' }]}
            value={draft.lang} onChange={(l) => set('lang', l)} />
          {photo && <Check checked={draft.photo} onCheckedChange={(on) => set('photo', on)} label="Metti la foto" />}
        </Group>
        <Group label="Colore" render={<RadioGroup<CvAccent> value={draft.accent} onValueChange={(a) => set('accent', a)} />}>
          <Row columnGap="l">
            {(Object.keys(CV_ACCENTS) as CvAccent[]).map((a) => (
              <Radio key={a} size="m" value={a}
                label={<><span className="cv-accent" style={{ background: CV_ACCENTS[a].color }} aria-hidden="true" /> {CV_ACCENTS[a].label}</>} />
            ))}
          </Row>
        </Group>

        <Group label="Contatti">
          <Line label="Nome e cognome" value={draft.name} onChange={(v) => set('name', v)} />
          <Line label="Che lavoro fai o cerchi" value={draft.headline} placeholder="es. Segretario/a, receptionist" onChange={(v) => set('headline', v)} />
          <Columns colMinWidth="8rem" columnGap="m" rowGap="m">
            <Line label="Città (e provincia)" value={draft.town} placeholder="non serve l'indirizzo" onChange={(v) => set('town', v)} />
            <Line label="Telefono" value={draft.phone} onChange={(v) => set('phone', v)} />
          </Columns>
          <Line label="Email" value={draft.email} onChange={(v) => set('email', v)} />
        </Group>

        <LongText label="Presentazione (facoltativa)" description="Due o tre frasi: che lavoro sai fare e cosa cerchi." rows={3}
          maxLength={CV_LIMITS.summary} value={draft.summary} onValueChange={(summary) => set('summary', summary)} />

        <Entries title="Esperienze di lavoro" add="Aggiungi un'esperienza" onAdd={() => set('experiences', [...draft.experiences, newExperience(draft)])}
          full={draft.experiences.length >= CV_LIMITS.experiences}>
          {draft.experiences.map((e, i) => (
            <Entry key={e.id} label={[e.role, e.employer].filter(Boolean).join(' · ') || 'Nuova esperienza'} hidden={e.hidden}
              onHide={(h) => setExp(i, { ...e, hidden: h || undefined })}
              onMove={(by) => set('experiences', moved(draft.experiences, i, by))}
              onRemove={() => set('experiences', draft.experiences.filter((_, j) => j !== i))}>
              <Line label="Ruolo" value={e.role} onChange={(v) => setExp(i, { ...e, role: v })} />
              <Line label="Azienda" value={e.employer} onChange={(v) => setExp(i, { ...e, employer: v })} />
              <Line label="Luogo" value={e.place} onChange={(v) => setExp(i, { ...e, place: v })} />
              <Columns colMinWidth="6rem" columnGap="m" rowGap="m">
                <Line label="Dal" value={e.from} placeholder="es. 2021" onChange={(v) => setExp(i, { ...e, from: v })} />
                <Line label="Al" value={e.to} placeholder="es. oggi" onChange={(v) => setExp(i, { ...e, to: v })} />
              </Columns>
              <Group label="Cosa facevi">
                <Points label="Cosa facevi" points={e.points} max={CV_LIMITS.points} onChange={(points) => setExp(i, { ...e, points })} />
              </Group>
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
              <Line label="Titolo o corso" value={e.title} onChange={(v) => setSchool(i, { ...e, title: v })} />
              <Line label="Scuola o ente" value={e.school} onChange={(v) => setSchool(i, { ...e, school: v })} />
              <Line label="Luogo" value={e.place} onChange={(v) => setSchool(i, { ...e, place: v })} />
              <Columns colMinWidth="6rem" columnGap="m" rowGap="m">
                <Line label="Dal" value={e.from} onChange={(v) => setSchool(i, { ...e, from: v })} />
                <Line label="Al" value={e.to} onChange={(v) => setSchool(i, { ...e, to: v })} />
              </Columns>
            </Entry>
          ))}
        </Entries>

        <Group label="Lingue">
          {draft.languages.map((l, i) => (
            <Stack key={i} direction="row" columnGap="s" vAlign="safe end" expandChildren>
              <Stack minWidth="0">
                <Line label="Lingua" value={l.name} onChange={(v) => set('languages', draft.languages.map((x, j) => (j === i ? { ...x, name: v } : x)))} />
              </Stack>
              <Stack minWidth="0">
                <Line label="Livello" value={l.level} placeholder="es. B1" onChange={(v) => set('languages', draft.languages.map((x, j) => (j === i ? { ...x, level: v } : x)))} />
              </Stack>
              <IconButton data-grow="false" data-shrink="false" variant="flat" icon={<Icon d={ICON.x} />} aria-label={`Togli la lingua ${l.name}`.trim()}
                onClick={() => set('languages', draft.languages.filter((_, j) => j !== i))} />
            </Stack>
          ))}
          {draft.languages.length < CV_LIMITS.languages && (
            <Add onClick={() => set('languages', [...draft.languages, { name: '', level: '' }])}>Aggiungi una lingua</Add>
          )}
        </Group>

        <Group label="Patenti e attestati">
          <Points label="Patenti e attestati" points={draft.certificates} max={CV_LIMITS.certificates} placeholder="es. Patente B, Attestato HACCP"
            onChange={(certificates) => set('certificates', certificates)} />
        </Group>
        <Line label="Disponibilità" value={draft.availability} placeholder="es. da subito, anche nel weekend" onChange={(v) => set('availability', v)} />
        <Check checked={draft.consent} onCheckedChange={(on) => set('consent', on)}
          label="In fondo, la frase sul trattamento dei dati personali (GDPR)" />
      </Stack>

      {/* Beside the fields it stays in sight, its buttons first: on a low screen the sheet's end is what doesn't fit */}
      <div className="cv-output">
        <Stack rowGap="m">
          <Row>
            <Button variant="primary" disabled={save.busy || !dirty}
              onClick={() => save.run(async () => {
                const { doc, read } = await api.saveCvDoc(profile.id, draft);
                madeFor.clear();
                if (read) onRead();
                setSaved(doc);
                setDraft((d) => afterSave(d, draft, doc));
                return 'CV salvato.';
              })}>
              Salva il CV
            </Button>
            <Button variant="secondary" addon={<Icon d={ICON.file} />} onClick={() => printOnly(sheet.current)}>
              Stampa o salva in PDF
            </Button>
            {hasCv && (
              <Button variant="flat" disabled={fill.busy} onClick={() => setAsking(true)}>
                {fill.busy ? "L'AI sta leggendo il CV…" : 'Riprendi i testi dal CV originale'}
              </Button>
            )}
          </Row>
          <StatusText msg={save.msg} />
          <StatusText msg={fill.msg} />
          <div ref={sheet} className="cv-print"><CvPreview doc={draft} photo={photo} /></div>
          <Hint>
            «Stampa o salva in PDF» apre la finestra di stampa del browser: scegli «Salva come PDF» per avere il file, che
            resta su questo computer.
          </Hint>
        </Stack>
        <ConfirmDialog open={asking} title="Riprendere i testi dal CV originale?"
          text={"L'AI rilegge il CV caricato e riscrive tutti i campi: le correzioni fatte a mano si perdono (finché non salvi, il CV salvato resta)."}
          confirm="Sì, riprendi dal CV" cancel="Annulla" onCancel={() => setAsking(false)} onConfirm={() => {
            // It reads for a while: the button says so
            setAsking(false);
            void fromCv();
          }} />
      </div>
    </Columns>
  );
}

function Add({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <Row><Button variant="secondary" size="s" addon={<Icon d={ICON.plus} />} onClick={onClick}>{children}</Button></Row>;
}

function Line(props: { label: string; value: string; placeholder?: string; onChange: (v: string) => void }) {
  return (
    <Textfield type="text" label={props.label} value={props.value} maxLength={CV_LIMITS.line} placeholder={props.placeholder}
      onValueChange={props.onChange} fullWidth />
  );
}

function Entries(props: { title: string; add: string; full: boolean; onAdd: () => void; children: ReactNode }) {
  return (
    <Group label={props.title}>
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
        <Disclosure.Trigger hPadding="m">
          <Text>{props.label}{props.hidden && <Text size="s" tone="muted"> · non nel PDF</Text>}</Text>
        </Disclosure.Trigger>
        <Disclosure.Panel hiddenUntilFound>
          <Stack rowGap="m" hPadding="m" vPadding={['s', 'm']}>
            {props.children}
            <Row>
              <Check checked={!props.hidden} onCheckedChange={(on) => props.onHide(!on)} label="Nel PDF" />
              <IconButton size="s" variant="flat" icon={<Icon d={ICON.up} />} aria-label="Sposta su" onClick={() => props.onMove(-1)} />
              <IconButton size="s" variant="flat" icon={<Icon d={ICON.down} />} aria-label="Sposta giù" onClick={() => props.onMove(1)} />
              <Button size="s" variant="secondary" onClick={props.onRemove}>Togli</Button>
            </Row>
          </Stack>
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
        <Stack key={i} rowGap="s">
          <Textfield type="text" value={p.text} maxLength={CV_LIMITS.point} placeholder={props.placeholder} aria-label={`${props.label}, riga ${i + 1}`}
            onValueChange={(text) => at(i, { ...p, text })} fullWidth />
          <Row>
            <Check checked={!p.hidden} onCheckedChange={(on) => at(i, { text: p.text, ...(!on && { hidden: true }) })} label="Nel PDF" />
            <IconButton size="s" variant="flat" icon={<Icon d={ICON.x} />} aria-label={`Togli la riga ${i + 1}`}
              onClick={() => onChange(points.filter((_, j) => j !== i))} />
          </Row>
        </Stack>
      ))}
      {points.length < props.max && <Add onClick={() => onChange([...points, { text: '' }])}>Aggiungi una riga</Add>}
    </>
  );
}
