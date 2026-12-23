import { useEffect, useId, useRef, useState } from 'react';
import { Button, Textfield } from '@viraui/react';
import { RATING_NOTE_MAX, RATING_REASON_LABEL, STARS } from '../../../../shared/rules.ts';
import { api, type Match, type RatingReason } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import {
  chipsFor, draftOf, latestOnly, offersSave, panelOpened, reasonGiven, sameDraft, starsText, toggleReason, withStars,
  type RatingDraft,
} from '../lib/rating.ts';
import type { StateChange } from './CardActions.tsx';
import { useAction } from '../hooks/useAction.ts';
import { StatusText } from '../components/Status.tsx';

/**
 * Sends a rating, the newest one only (latestOnly); `null` takes the stars back, in the same line, so it can't land
 * before a rating sent just earlier. `onSaved` gets each answer.
 */
function useRatingSender(m: Match, onSaved: (m: Match) => void) {
  const [draft, setDraft] = useState<RatingDraft | null>(null);
  const [error, setError] = useState<string>();
  const latest = useRef({ m, onSaved });
  latest.current = { m, onSaved };
  const queue = useRef<((wish: RatingDraft | null) => void) | null>(null);
  queue.current ??= latestOnly<RatingDraft | null>(async (wish) => {
    const { m: at, onSaved: saved } = latest.current;
    saved(wish ? await api.rate(at, wish) : await api.unrate(at));
  }, (err) => {
    setDraft(null);
    if (err) setError(err instanceof Error ? err.message : String(err));
  });
  const send = (wish: RatingDraft | null) => {
    setDraft(wish ?? draftOf(null));
    setError(undefined);
    queue.current!(wish);
  };
  return { draft, error, send };
}

/**
 * «Ti piace?»: 1 to 5 stars on a card (a radio group: arrow keys move, each star says what it means), then, without
 * stopping anything, «Perché? (facoltativo)» with the chips that fit the stars and a short note. The AI learns from
 * them (Profilo, «Cosa Job Radar ha imparato dai tuoi voti»). Many stars on a posting not saved yet: the panel
 * offers «Salva» too (`onState`, with the undo toast), as stars alone don't keep it. One panel is open at a time:
 * rating another card, or moving the focus to it, closes this one.
 */
export function RateRow({ m, onChange, onState, onPicked, startOpen = 0 }: {
  m: Match; onChange: (m: Match) => void; onState?: StateChange;
  /** In the list beside the open posting: the stars alone, «Perché?» opens there */
  onPicked?: () => void;
  /** In the open posting, stars given from the list (a count: each time «Perché?» opens again) */
  startOpen?: number;
}) {
  const name = useId();
  const panelId = useId();
  const { draft, error, send } = useRatingSender(m, onChange);
  const shown = draft ?? draftOf(m.rating);
  const stars = shown.stars;
  const [open, setOpen] = useState(startOpen > 0);
  useEffect(() => {
    if (startOpen) setOpen(true);
  }, [startOpen]);
  // «Fatto», Enter or «Perché?» again close the panel: the focus goes back to «Perché?»
  const toggleButton = useReturnFocus(open);
  const starsBox = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState(shown.note);
  // A note changed elsewhere (another page, the phone) shows here unless one is being written
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setNote(m.rating?.note ?? '');
  }, [m.rating?.note]);
  const [hover, setHover] = useState<number | null>(null);
  const lit = hover ?? stars ?? 0;

  const pick = (n: number) => {
    send(withStars({ ...shown, note }, n));
    if (onPicked) onPicked();
    else setOpen(true);
  };
  const toggle = (r: RatingReason) => send({ ...shown, note, reasons: toggleReason(shown.reasons, r) });
  const saveNote = () => {
    typing.current = false;
    const next = { ...shown, note: note.trim() };
    if (stars !== null && !sameDraft(next, shown)) send(next);
  };
  const close = () => {
    saveNote();
    setOpen(false);
  };
  const remove = () => {
    setOpen(false);
    typing.current = false;
    send(null);
    // «Perché?» goes with the stars: the focus goes to the first star
    requestAnimationFrame(() => starsBox.current?.querySelector('input')?.focus());
  };
  const why = shown.reasons.map((r) => RATING_REASON_LABEL[r]).join(', ');
  const closeLatest = useRef(close);
  closeLatest.current = close;
  useEffect(() => (open ? panelOpened(panelId, () => closeLatest.current()) : undefined), [open, panelId]);
  // The posting closed from the keyboard, or by «Indietro», with the note still in its field: saved too
  useEffect(() => () => closeLatest.current(), []);
  const saving = useAction(4000);
  const save = () => saving.run(async () => {
    if (onState) onState(await api.setState(m, 'saved'), m.userState);
  });

  return (
    <div className="rate" onBlur={(e) => {
      // The focus went on to another card (not to nothing: a click on the page, another window): the panel closes.
      // The note was saved as its field lost the focus
      const to = e.relatedTarget as Node | null;
      if (open && to && !(e.currentTarget.closest('[data-job], [data-posting]') ?? e.currentTarget).contains(to)) setOpen(false);
    }}>
      <div className="rate-row" role="radiogroup" aria-labelledby={`${panelId}-label`} ref={starsBox} onMouseLeave={() => setHover(null)}>
        <span className="rate-label" id={`${panelId}-label`}>Ti piace?</span>
        <span className="stars">
          {STARS.map((n) => (
            <label key={n} className={`star${n <= lit ? ' on' : ''}`} title={starsText(n)} onMouseEnter={() => setHover(n)}>
              <input type="radio" className="sr-only" name={name} value={n} checked={stars === n} onChange={() => pick(n)} />
              <Icon d={ICON.star} />
              <span className="sr-only">{starsText(n)}</span>
            </label>
          ))}
        </span>
        {stars !== null && !onPicked && (
          <Button size="s" variant="secondary" className="rate-why" ref={toggleButton} aria-expanded={open} aria-controls={panelId}
            onClick={() => (open ? close() : setOpen(true))}
            title={why || shown.note ? `Perché: ${why || `«${shown.note}»`}. Premi per cambiare` : 'Perché? Scegli i motivi o scrivi una nota'}>
            {!open && (why || shown.note) ? <span className="rate-reasons">{why || `«${shown.note}»`}</span> : 'Perché?'}
          </Button>
        )}
        {error && <span role="alert" className="status-text bad">{error}</span>}
      </div>
      {open && stars !== null && (
        <div className="rate-panel" id={panelId} role="group" aria-label="Perché? (facoltativo)">
          {onState && offersSave(m, stars) && (
            <p className="rate-save">
              Salvalo, così non si perde tra quelli da vedere.{' '}
              <Button variant="secondary" addon={<Icon d={ICON.bookmark} />} disabled={saving.busy} onClick={save}>Salva</Button>
            </p>
          )}
          <StatusText msg={saving.msg} />
          <span className="rate-panel-title">Perché? <span className="hint">(facoltativo)</span></span>
          <ReasonChips stars={stars} picked={shown.reasons} onToggle={toggle} />
          <div className="add-row">
            <div className="grow"><Textfield type="text" value={note} maxLength={RATING_NOTE_MAX} aria-label="Una nota (facoltativa)"
              placeholder="es. troppi turni" fullWidth
              onValueChange={(text) => {
                typing.current = true;
                setNote(text);
              }}
              onBlur={saveNote}
              onKeyDown={(e) => {
                if (e.key === 'Enter') close();
              }} /></div>
            <Button variant="secondary" onClick={close}>Fatto</Button>
            <Button size="s" variant="secondary" onClick={remove}>Togli il voto</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * «Perché?» in the toast after «Non mi interessa»: optional chips that tell the AI why (a hidden posting is a weak
 * low rating; stars given before stay). A posting that already has a reason (its rating's chips or note) isn't asked
 * again: the toast says it stands, and «Cambia» shows the chips (#210). Which of the two is decided when the toast
 * comes, so a chip picked here doesn't turn the chips into «Motivo già dato».
 */
export function HideWhy({ m, onChange }: { m: Match; onChange: (m: Match) => void }) {
  const { draft, error, send } = useRatingSender(m, onChange);
  const shown = draft ?? draftOf(m.rating);
  const [given] = useState(() => reasonGiven(m.rating));
  const [changing, setChanging] = useState(false);
  const chips = useRef<HTMLSpanElement>(null);
  // «Cambia» leaves with its line: the focus goes to the first chip
  useEffect(() => {
    if (changing) chips.current?.querySelector('button')?.focus();
  }, [changing]);
  if (given && !changing) {
    return (
      <span className="hide-why">
        <span>{given}</span>
        <Button size="s" variant="secondary" onClick={() => setChanging(true)}>Cambia</Button>
      </span>
    );
  }
  return (
    <span className="hide-why" role="group" aria-label="Perché? (facoltativo)" ref={chips}>
      <span className="hint">Perché? (facoltativo)</span>
      <ReasonChips stars={null} picked={shown.reasons} onToggle={(r) => send({ ...shown, reasons: toggleReason(shown.reasons, r) })} />
      {error && <span role="alert" className="status-text bad">{error}</span>}
    </span>
  );
}

/** The chips of «Perché?»: on/off pills for the stars given (null: a posting hidden with «Non mi interessa») */
export function ReasonChips({ stars, picked, onToggle }: {
  stars: number | null;
  picked: readonly RatingReason[];
  onToggle: (r: RatingReason) => void;
}) {
  return (
    <span className="reason-chips">
      {chipsFor(stars, picked).map((r) => (
        <button key={r} type="button" className="reason-chip" aria-pressed={picked.includes(r)} onClick={() => onToggle(r)}>
          {RATING_REASON_LABEL[r]}
        </button>
      ))}
    </span>
  );
}
