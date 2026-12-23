import { useRef, useState } from 'react';
import { Button, Textfield } from '@viraui/react';
import { APP_STAGE_LABEL, APP_STAGES, followUpDue, SNOOZE_DAYS } from '../../../../shared/rules.ts';
import { api, type AppStage, type Match } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import { plural } from '../lib/format.ts';
import { sentAgo } from '../lib/matches.ts';

/** "2026-12-01" for a date input, in local time */
const dayValue = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * An application in its open posting (Candidature): the day it was sent, where it stands, notes, and a
 * nudge to follow it up when it waits for an answer longer than the profile's follow-up days.
 */
export function ApplicationRow(props: {
  m: Match;
  followUpDays: number;
  onChange: (m: Match) => void;
  onFollowedUp?: (jobId: string) => void;
  /** «Preparati al colloquio» (#268): opens that part of the posting */
  onPrepare?: () => void;
}) {
  const { m, followUpDays, onChange, onFollowedUp, onPrepare } = props;
  const app = m.application;
  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState(false);
  useDirty(`notes:${m.profileId}:${m.jobId}`, editing && notes !== app?.notes);
  const save = useAction(3000);
  const followed = useAction(6000);
  // The nudge's buttons go with it: the focus goes to «A che punto è», the next thing to keep up to date (#162)
  const stage = useRef<HTMLSelectElement>(null);
  // Saved or cancelled: the focus goes back to «modifica» / «Aggiungi una nota»
  const opener = useReturnFocus(editing);
  if (!app) return null;

  const update = (patch: { at?: string; stage?: AppStage; notes?: string }, done?: string) => save.run(async () => {
    onChange(await api.setApplication(m, { at: app.at, stage: app.stage, notes: app.notes, ...patch }));
    if (patch.notes !== undefined) setEditing(false);
    return done;
  });
  const edit = () => {
    setNotes(app.notes);
    setEditing(true);
  };
  const due = followUpDue(app, followUpDays);
  const putOff = (action: 'done' | 'later') => followed.run(async () => {
    const next = await api.followUp(m, action);
    onFollowedUp?.(m.jobId);
    onChange(next);
    stage.current?.focus();
    return action === 'done'
      ? `Bene. Se non rispondono, te lo ricordo tra ${plural(followUpDays, 'giorno', 'giorni')}.`
      : `Va bene: te lo ricordo tra ${SNOOZE_DAYS} giorni.`;
  });

  return (
    <div className={`application stage-${app.stage}`}>
      <div className="application-row">
        <label className="field compact">
          <span>Inviata il</span>
          <Textfield type="date" value={dayValue(app.at)} max={dayValue(new Date().toISOString())} disabled={save.busy}
            onValueChange={(day) => day && update({ at: new Date(`${day}T12:00:00`).toISOString() })} />
        </label>
        <label className="field compact">
          <span>A che punto è</span>
          <select ref={stage} value={app.stage} disabled={save.busy} onChange={(e) => update({ stage: e.target.value as AppStage })}>
            {APP_STAGES.map((s) => <option key={s} value={s}>{APP_STAGE_LABEL[s]}</option>)}
          </select>
        </label>
        <span className="muted small application-age">{sentAgo(app.at)}</span>
        {onPrepare && (
          // Once they answered or called for an interview it is the next thing to do: a button, else a link
          app.stage === 'reply' || app.stage === 'interview'
            ? <Button variant="secondary" addon={<Icon d={ICON.briefcase} />} onClick={onPrepare}>Preparati al colloquio</Button>
            : <button type="button" className="link small" onClick={onPrepare}><Icon d={ICON.briefcase} /> Preparati al colloquio</button>
        )}
      </div>
      {due !== null && (
        <div className="application-nudge">
          <p>
            <Icon d={ICON.clock} /> Nessuna risposta da {plural(due, 'giorno', 'giorni')}: un breve messaggio o una telefonata
            per chiedere a che punto sono mostra interesse.
          </p>
          <div className="add-row">
            <Button variant="secondary" addon={<Icon d={ICON.check} />} disabled={followed.busy} onClick={() => putOff('done')}>
              Ho sollecitato
            </Button>
            <Button variant="flat" disabled={followed.busy} onClick={() => putOff('later')}>
              Ricordamelo tra {SNOOZE_DAYS} giorni
            </Button>
          </div>
        </div>
      )}
      <StatusText msg={followed.msg} />
      {editing ? (
        <div className="stack">
          <label className="field">
            <span>Note</span>
            <textarea rows={3} value={notes} maxLength={4000} autoFocus
              placeholder="Es. ho parlato con la signora Rossi, richiamano dopo il 15"
              onChange={(e) => setNotes(e.target.value)} />
          </label>
          <div className="add-row">
            <Button variant="primary" disabled={save.busy}
              onClick={() => update({ notes }, 'Note salvate.')}>Salva le note</Button>
            <Button variant="flat" onClick={() => setEditing(false)}>Annulla</Button>
          </div>
        </div>
      ) : app.notes ? (
        <p className="application-notes">
          {app.notes}{' '}
          <button type="button" className="link" ref={opener} onClick={edit}>modifica</button>
        </p>
      ) : (
        <button type="button" className="link small" ref={opener} onClick={edit}>
          <Icon d={ICON.pencil} /> Aggiungi una nota
        </button>
      )}
      <StatusText msg={save.msg} />
    </div>
  );
}
