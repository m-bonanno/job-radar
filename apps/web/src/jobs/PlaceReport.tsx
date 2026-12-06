import { useEffect, useRef, useState } from 'react';
import { PLACE_REPORT_LIMITS } from '../../../../shared/rules.ts';
import { api, type Match } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { anyWrong, REPORT_HINT, reportSent, WRONG_LABEL, wrongChoices, type Wrong } from '../lib/placeReport.ts';

const NONE: Wrong = { place: false, km: false, bus: false };

/**
 * «Posizione sbagliata?» (#110): the person says what is wrong (the workplace, the km, the time to get there) and,
 * if they know it, the right address. The report stays on this computer, for whoever manages Job Radar (Stato); the
 * address becomes the job's workplace at once, as «Scrivi l'indirizzo giusto». Opened from «Dettagli» only (the card's
 * flag went with #248); `startOpen` shows the form from the start.
 */
export function PlaceReport(props: { m: Match; busShown: boolean; startOpen?: boolean; onChange: (m: Match) => void }) {
  const { m, busShown, onChange } = props;
  const [open, setOpen] = useState(props.startOpen ?? false);
  const [wrong, setWrong] = useState<Wrong>(NONE);
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const send = useAction(10_000);
  const opener = useReturnFocus(open);
  const form = useRef<HTMLFormElement>(null);

  // Opened: into view, the first choice ready for the keyboard
  useEffect(() => {
    if (!open) return;
    form.current?.scrollIntoView({ block: 'nearest' });
    form.current?.querySelector('input')?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    setWrong(NONE);
    setAddress('');
    setNote('');
  };
  const submit = () => send.run(async () => {
    const typed = address.trim();
    // The report first: it keeps what the app used before the address changes it
    await api.reportPlace(m, { ...wrong, address: typed, note: note.trim() });
    let addressError: string | undefined;
    if (typed) {
      try {
        onChange(await api.setWorkplace(m, typed));
      } catch (err) {
        addressError = err instanceof Error ? err.message : String(err);
      }
    }
    close();
    const text = reportSent(Boolean(typed), addressError);
    if (addressError) throw new Error(text);
    return text;
  });

  return (
    <div className="place-report">
      {open ? (
        <form ref={form} className="place-report-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <fieldset className="field">
            <legend>Cosa non torna?</legend>
            {wrongChoices(m, busShown).map((k) => (
              <label key={k} className="check">
                <input type="checkbox" checked={wrong[k]} onChange={(e) => setWrong({ ...wrong, [k]: e.target.checked })} />
                {WRONG_LABEL[k]}
              </label>
            ))}
          </fieldset>
          <label className="field">
            <span>Indirizzo giusto, se lo sai</span>
            <input type="text" value={address} maxLength={PLACE_REPORT_LIMITS.address} placeholder="Via, numero civico, città"
              onChange={(e) => setAddress(e.target.value)} />
          </label>
          <label className="field">
            <span>Altro da dire (facoltativo)</span>
            <textarea rows={2} value={note} maxLength={PLACE_REPORT_LIMITS.note} placeholder="Per esempio: a piedi ci vogliono 2 minuti"
              onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="hint">{REPORT_HINT}</p>
          <div className="add-row">
            <button type="submit" className="btn primary" disabled={send.busy || !anyWrong(wrong)}>
              {send.busy ? 'Invio…' : 'Segnala'}
            </button>
            <button type="button" className="btn ghost" disabled={send.busy} onClick={close}>Annulla</button>
          </div>
        </form>
      ) : (
        <button type="button" className="link" ref={opener} onClick={() => setOpen(true)}>Posizione sbagliata?</button>
      )}
      <StatusText msg={send.msg} />
    </div>
  );
}
