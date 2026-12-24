import { useEffect, useState } from 'react';
import { Button, ButtonLink, Menu, Stack, Textfield } from '@viraui/react';
import type { InterviewFileQuery } from '../../../../shared/api.ts';
import {
  callLink, callWords, clockOf, dayIn, fullWhen, googleCalendarUrl, howItWent, INTERVIEW_MODE_LABEL, INTERVIEW_MODES, interviewOver, interviewPlace,
  knownWorkplace, longDay, REMINDERS, remindersLeft,
} from '../../../../shared/interview.ts';
import { APP_STAGE_LABEL } from '../../../../shared/rules.ts';
import { api, type Interview, type Match } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { Group, Hint, Notice, Row, Strong, Words } from '../components/Section.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { setDirty, useDirty } from '../lib/dirty.ts';
import { canSave, type TypedInterview } from '../lib/interview.ts';
import { WORKPLACE_SOURCE } from '../lib/transit.ts';
import type { StateChange } from './CardActions.tsx';

/** The form of a posting, one at a time: the name of what is typed there and not saved yet */
const interviewForm = (m: Match) => `interview:${m.profileId}:${m.jobId}`;
/** What is typed, by form: a new «A che punto è» moves it to another part of the posting */
const typing = new Map<string, TypedInterview>();
/** An interview typed for a posting and still to save */
export const interviewToSave = (m: Match): boolean => canSave(typing.get(interviewForm(m)));

/**
 * When the next interview is, how it is held and where (#377). Saved, a posting of Salvati is among the applications.
 * `was`: the one to change; one that is past starts from an empty day. `telegram`: the reminders go there too
 */
export function InterviewForm({ m, was = null, telegram, autoFocus, onChange, onClose }: {
  m: Match;
  was?: Interview | null;
  telegram: boolean;
  autoFocus?: boolean;
  onChange: StateChange;
  onClose?: () => void;
}) {
  const ahead = was && !interviewOver(was);
  const [start] = useState<TypedInterview>({
    day: ahead ? dayIn(Date.parse(was.at), was.zone) : '', time: ahead ? clockOf(was) : '', mode: was?.mode ?? 'place',
    place: was?.mode === 'place' ? was.where : '', online: was?.mode === 'online' ? was.where : '', phone: '',
  });
  const owner = interviewForm(m);
  const [typed, setTyped] = useState(() => typing.get(owner) ?? start);
  const type = (patch: Partial<TypedInterview>) => setTyped({ ...typed, ...patch });
  const { day, time, mode } = typed;
  const edited = Object.entries(start).some(([k, v]) => typed[k as keyof TypedInterview] !== v);
  useDirty(owner, edited);
  const save = useAction();
  useEffect(() => {
    // Not while it is being saved: what takes the form's place would open it again
    if (!edited || save.busy) return;
    typing.set(owner, typed);
    return () => {
      typing.delete(owner);
    };
  }, [owner, typed, edited, save.busy]);
  const send = (at: string) => save.run(async () => {
    const next = await api.setInterview(m, { at, mode, where: typed[mode] });
    // Before the list it goes to opens: nothing is lost
    setDirty(owner, false);
    onChange(next, m.userState);
    onClose?.();
  });
  const known = knownWorkplace(m);

  return (
    <Stack className="no-print" render={<form noValidate onSubmit={(e) => {
      e.preventDefault();
      // As typed: whose clock it is, the server knows
      if (canSave(typed)) void send(`${day}T${time}`);
      else void save.run(() => Promise.reject(new Error('Scrivi giorno e ora del colloquio.')));
    }} />}>
      <Group label="Quando è il colloquio?"
        description={`Te lo ricordo ${REMINDERS.join(' e ')}${telegram ? ', anche su Telegram' : ''}.${m.userState === 'saved' ? ' L\'annuncio passa in «Candidature».' : ''}`}>
        <Row columnGap="m" rowGap="m" vAlign="start">
          <Textfield label="Giorno" type="date" value={day} autoFocus={autoFocus} onValueChange={(v) => type({ day: v })} />
          <Textfield label="Ora" type="time" value={time} onValueChange={(v) => type({ time: v })} />
        </Row>
        <Segmented named label="Come si fa" value={mode} onChange={(to) => type({ mode: to })}
          options={INTERVIEW_MODES.map((id) => ({ id, label: INTERVIEW_MODE_LABEL[id] }))} />
        {mode === 'place' && (
          <Textfield fullWidth label="Dove" value={typed.place} maxLength={1000} placeholder="Via, numero civico, città" onValueChange={(v) => type({ place: v })}
            description={`${known ? `Lascialo vuoto se è dove si lavora: ${known} (${WORKPLACE_SOURCE[m.workSource]}). ` : ''}L'indirizzo si cerca su OpenStreetMap solo per calcolare il percorso con i mezzi.`} />
        )}
        {mode === 'online' && (
          <Textfield fullWidth label="Link della chiamata, se ce l'hai già" value={typed.online} placeholder="https://…" onValueChange={(v) => type({ online: v })} />
        )}
        <Row>
          <Button type="submit" variant="primary" disabled={save.busy}>Salva il colloquio</Button>
          {ahead && <Button variant="secondary" disabled={save.busy} onClick={() => void send('')}>Togli la data</Button>}
          {onClose && <Button variant="flat" onClick={onClose}>Annulla</Button>}
        </Row>
        <StatusText msg={save.msg} />
      </Group>
    </Stack>
  );
}

/** Where an interview is, in words: «Di persona, Via Roma 1, Rho», «Al telefono». The link of a call has its own button */
export function interviewWhere(m: Match, i: Interview): string {
  const place = i.mode === 'place' ? interviewPlace(m, i) : callWords(i.where);
  return [INTERVIEW_MODE_LABEL[i.mode], place].filter(Boolean).join(', ');
}

/** «Apri la chiamata», for an interview online with its link */
export function CallLink({ i }: { i: Interview }) {
  const call = i.mode === 'online' ? callLink(i.where) : null;
  return call && (
    <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.external} />} href={call} target="_blank" rel="noreferrer">Apri la chiamata</ButtonLink>
  );
}

/** «Aggiungi al calendario»: Google Calendar with everything filled in, or a file for the others */
function CalendarMenu({ m, i }: { m: Match; i: Interview }) {
  return (
    <Menu>
      <Menu.Trigger render={<Button size="s" variant="secondary" addon={<Icon d={ICON.calendar} />}>Aggiungi al calendario</Button>} />
      <Menu.Popup align="start" positionMethod="fixed">
        <Menu.LinkItem closeOnClick addon={<Icon d={ICON.external} />} href={googleCalendarUrl(m, i)} target="_blank" rel="noreferrer">
          Google Calendar
        </Menu.LinkItem>
        <Menu.LinkItem closeOnClick addon={<Icon d={ICON.download} />} download
          href={`/api/interview.ics?${new URLSearchParams({ profile: m.profileId, job: m.jobId } satisfies InterviewFileQuery)}`}>
          File per Apple, Outlook e altri
        </Menu.LinkItem>
      </Menu.Popup>
    </Menu>
  );
}

/**
 * The interview of an application, in its box (#377): the form until it has a day, then when and where it is; once past,
 * how it went
 */
export function NextInterview({ m, telegram, busy, onChange, onAnswer }: {
  m: Match;
  telegram: boolean;
  busy: boolean;
  onChange: StateChange;
  onAnswer: (answer: 'offer' | 'no' | 'waiting') => void;
}) {
  const i = m.application?.interview ?? null;
  // Still open, with what is typed there, when «A che punto è» went elsewhere and came back
  const typed = typing.has(interviewForm(m));
  const [editing, setEditing] = useState(i !== null && typed);
  // The day it had when «Cambia» was pressed: a calendar may still have it
  const [before, setBefore] = useState(editing ? i?.at : undefined);
  const moved = before !== undefined && before !== i?.at && <Hint>Se l&apos;avevi già messo nel calendario, togli il giorno vecchio.</Hint>;
  // Saved or given up: the focus goes to what opens the form again
  const opener = useReturnFocus(editing || i === null);
  if (!i || editing) {
    return (
      <>
        {/* Its day taken away, it starts again empty, from «Giorno». Come back with its words, it leaves the focus alone */}
        <InterviewForm key={i ? 'change' : 'new'} m={m} was={i} telegram={telegram} autoFocus={(editing || before !== undefined) && !typed}
          onChange={onChange} onClose={i ? () => setEditing(false) : undefined} />
        {moved}
      </>
    );
  }
  if (!interviewOver(i)) {
    const left = remindersLeft(i);
    return (
      <Stack rowGap="m">
        <Words><Strong>Colloquio {fullWhen(i)}.</Strong> {interviewWhere(m, i)}.</Words>
        <Row>
          <CalendarMenu m={m} i={i} />
          <CallLink i={i} />
          <Button size="s" variant="flat" addon={<Icon d={ICON.pencil} />} ref={opener} onClick={() => {
            setBefore(i.at);
            setEditing(true);
          }}>Cambia</Button>
        </Row>
        {moved || (left && (
          <Hint>
            Te lo ricordo {left}{telegram ? ', anche su Telegram' : ''}, se Job Radar è acceso. Mettilo anche nel calendario: il telefono ti avvisa sempre.
          </Hint>
        ))}
      </Stack>
    );
  }
  const another = <Button variant="flat" ref={opener} onClick={() => setEditing(true)}>Ho un altro colloquio</Button>;
  if (i.waiting) {
    return (
      <Stack rowGap="m">
        <Words>Colloquio fatto {longDay(i)}: aspetti una risposta.</Words>
        <Row>{another}</Row>
      </Stack>
    );
  }
  return (
    <Notice tone="attention">
      <Words>{howItWent(i)}</Words>
      <Row>
        <Button variant="secondary" disabled={busy} onClick={() => onAnswer('offer')}>{APP_STAGE_LABEL.offer}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => onAnswer('no')}>{APP_STAGE_LABEL.no}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => onAnswer('waiting')}>Aspetto risposta</Button>
        {another}
      </Row>
    </Notice>
  );
}
