import { useRef, useState } from 'react';
import { Button, Stack, Surface, Textfield } from '@viraui/react';
import type { ApiBody } from '../../../../shared/api.ts';
import { dayIn, daysAway, interviewOver } from '../../../../shared/interview.ts';
import { APP_STAGE_LABEL, APP_STAGES, followUpDue, SNOOZE_DAYS } from '../../../../shared/rules.ts';
import { api, type Match } from '../api.ts';
import { Choice } from '../components/Choice.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { LongText } from '../components/LongText.tsx';
import { Notice, Row, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import { plural } from '../lib/format.ts';
import { notesToSave } from '../lib/interview.ts';
import { sentAgo } from '../lib/matches.ts';
import type { StateChange } from './CardActions.tsx';
import { NextInterview } from './NextInterview.tsx';

/**
 * An application in its open posting (Candidature): the day it was sent, where it stands, its interview, notes, and a
 * nudge to follow it up when it waits for an answer longer than the profile's follow-up days.
 */
export function ApplicationRow(props: {
  m: Match;
  followUpDays: number;
  /** Reminders go to Telegram too */
  telegram: boolean;
  onChange: StateChange;
  onFollowedUp?: (jobId: string) => void;
  /** «Preparati al colloquio» (#268): opens that part of the posting */
  onPrepare?: () => void;
}) {
  const { m, followUpDays, telegram, onChange, onFollowedUp, onPrepare } = props;
  const app = m.application;
  const [notes, setNotes] = useState('');
  // As they were when «Modifica la nota» was pressed
  const [noted, setNoted] = useState('');
  const [editing, setEditing] = useState(false);
  useDirty(`notes:${m.profileId}:${m.jobId}`, editing && notes !== noted);
  const save = useAction(3000);
  // «Inviata il» while it is changed. A day picked is saved at once, one typed with Enter or when the field is left: «1», on
  // its way to «15», is a day already. On its own: what is pressed next isn't switched off meanwhile, only the field
  const [day, setDay] = useState<string>();
  const typing = useRef(false);
  const dated = useAction();
  const sent = app ? dayIn(Date.parse(app.at)) : '';
  useDirty(`day:${m.profileId}:${m.jobId}`, Boolean(day) && day !== sent && !dated.busy);
  const followed = useAction(6000);
  // The buttons of a question go with it: the focus goes to «A che punto è», the next thing to keep up to date (#162)
  const stage = useRef<HTMLButtonElement>(null);
  // Saved or cancelled: the focus goes back to the button that opened it
  const opener = useReturnFocus(editing);
  if (!app) return null;

  const update = (patch: ApiBody<'PUT /api/matches/:profileId/:jobId/application'>, done?: string) => save.run(async () => {
    dated.clear();
    onChange(await api.setApplication(m, patch));
    if (patch.notes !== undefined) setEditing(false);
    return done;
  });
  const saveDay = async (d = day) => {
    if (dated.busy) return;
    if (d && d !== sent) {
      save.clear();
      await dated.run(async () => onChange(await api.setApplication(m, { at: new Date(`${d}T12:00:00`).toISOString() })));
    }
    // The day saved again, unless it was changed meanwhile
    setDay((now) => (now === d ? undefined : now));
  };
  const edit = () => {
    setNotes(app.notes);
    setNoted(app.notes);
    setEditing(true);
  };
  // Whether it is time goes by the hours, as the reminders do; how many days, by the calendar as in «8 giorni fa»
  const due = followUpDue(app, followUpDays) === null ? null : -daysAway(app.stage === 'sent' ? { at: app.at } : app.interview!);
  const over = app.stage === 'interview' && app.interview !== null && interviewOver(app.interview);
  const answer = (action: 'done' | 'later' | 'waiting' | 'offer' | 'no') => followed.run(async () => {
    const outcome = action === 'offer' || action === 'no';
    const next = await (outcome ? api.setApplication(m, { stage: action }) : api.followUp(m, action));
    onFollowedUp?.(m.jobId);
    onChange(next);
    stage.current?.focus();
    if (outcome) return;
    return action === 'later' ? `Va bene: te lo ricordo tra ${SNOOZE_DAYS} giorni.`
      : followUpDays > 0 ? `Bene. Se non rispondono, te lo ricordo tra ${plural(followUpDays, 'giorno', 'giorni')}.` : 'Bene.';
  });

  return (
    <Stack rowGap="m" render={(
      <Surface border="all" radius="m" color={app.stage === 'offer' ? 'var(--good-soft)' : app.stage === 'no' ? 1 : 2} hPadding="m" vPadding="m" />
    )}>
      <Row columnGap="m" rowGap="m" vAlign="start">
        <Textfield type="date" label="Inviata il" description={sentAgo(app.at)} value={day ?? sent} max={dayIn(Date.now())} readOnly={dated.busy}
          onKeyDown={(e) => {
            typing.current = true;
            if (e.key === 'Enter') void saveDay();
          }}
          onValueChange={(d) => {
            setDay(d);
            if (!typing.current) void saveDay(d);
          }}
          onBlur={() => {
            typing.current = false;
            void saveDay();
          }} />
        <Choice ref={stage} label="A che punto è" value={app.stage} disabled={save.busy} onChange={(s) => update({ stage: s })}
          options={APP_STAGES.map((s) => [s, s === 'interview' && over ? 'Colloquio fatto' : APP_STAGE_LABEL[s]])} minWidth="12rem" />
      </Row>
      {app.stage === 'interview' && <NextInterview m={m} telegram={telegram} busy={followed.busy} onChange={onChange} onAnswer={answer} />}
      {due !== null && (
        <Notice tone="attention">
          <Words>
            Nessuna risposta da {plural(due, 'giorno', 'giorni')}: un breve messaggio o una telefonata per chiedere a che punto
            sono mostra interesse.
          </Words>
          <Row>
            <Button variant="secondary" addon={<Icon d={ICON.check} />} disabled={followed.busy} onClick={() => answer('done')}>
              Ho sollecitato
            </Button>
            <Button variant="flat" disabled={followed.busy} onClick={() => answer('later')}>
              Ricordamelo tra {SNOOZE_DAYS} giorni
            </Button>
          </Row>
        </Notice>
      )}
      <StatusText msg={followed.msg} />
      {editing ? (
        <>
          <LongText label="Note" rows={3} value={notes} maxLength={4000} autoFocus
            placeholder="Es. ho parlato con la signora Rossi, richiamano dopo il 15" onValueChange={setNotes} />
          <Row>
            <Button variant="primary" disabled={save.busy} onClick={() => update({ notes: notesToSave(notes, noted, app.notes) }, 'Note salvate.')}>Salva le note</Button>
            <Button variant="flat" onClick={() => setEditing(false)}>Annulla</Button>
          </Row>
        </>
      ) : app.notes && <Words whiteSpace="pre-wrap">{app.notes}</Words>}
      <Row>
        {onPrepare && (
          // Once they answered or called for an interview it is the next thing to do: before that, a smaller button
          <Button size={app.stage === 'reply' || app.stage === 'interview' ? 'm' : 's'} variant="secondary" addon={<Icon d={ICON.briefcase} />}
            onClick={onPrepare}>Preparati al colloquio</Button>
        )}
        {!editing && (
          <Button size="s" variant="secondary" addon={<Icon d={ICON.pencil} />} ref={opener} onClick={edit}>
            {app.notes ? 'Modifica la nota' : 'Aggiungi una nota'}
          </Button>
        )}
      </Row>
      <StatusText msg={save.msg ?? dated.msg} />
    </Stack>
  );
}
