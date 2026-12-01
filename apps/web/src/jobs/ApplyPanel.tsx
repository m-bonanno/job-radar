import { useEffect, useState } from 'react';
import { api, type Contacts, type CoverLetter, type Match } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useDirty } from '../lib/dirty.ts';
import { useAction } from '../hooks/useAction.ts';

type Kind = 'email' | 'message';

const mailto = (to: string, subject: string, body: string) =>
  `mailto:${encodeURIComponent(to)}?${new URLSearchParams({ subject, body }).toString().replace(/\+/g, '%20')}`;

/**
 * "Candidatura": the contacts written in the posting, and a cover letter the local AI writes from the
 * CV (email with subject, or a short message), editable, saved with the job, one click to copy.
 */
export function ApplyPanel(props: { m: Match; contacts: Contacts | undefined; letter: CoverLetter | null | undefined }) {
  const { m, contacts } = props;
  const [letter, setLetter] = useState<CoverLetter | null>(props.letter ?? null);
  const [draft, setDraft] = useState(props.letter ?? null);
  const [kind, setKind] = useState<Kind>('email');
  const write = useAction();
  const save = useAction(4000);
  useEffect(() => {
    setLetter(props.letter ?? null);
    setDraft(props.letter ?? null);
  }, [props.letter]);

  const dirty = draft && letter
    && (draft.subject !== letter.subject || draft.email !== letter.email || draft.message !== letter.message);
  useDirty(`letter:${m.profileId}:${m.jobId}`, Boolean(dirty));
  const generate = () => write.run(async () => {
    const fresh = await api.writeLetter(m);
    setLetter(fresh);
    setDraft(fresh);
    return 'Lettera pronta: rileggila e correggila se serve.';
  });
  const emails = contacts?.emails ?? [];
  const phones = contacts?.phones ?? [];
  const body = draft ? (kind === 'email' ? draft.email : draft.message) : '';

  return (
    <section className="apply" aria-label="Candidatura">
      <h4>Candidatura</h4>
      {(emails.length > 0 || phones.length > 0) && (
        <ul className="contacts" aria-label="Contatti nell'annuncio">
          {emails.map((e) => (
            <li key={e}>
              <Icon d={ICON.mail} /> <span className="contact-value">{e}</span>
              <CopyButton text={e} className="ghost" />
              {draft && (
                <a className="btn ghost" href={mailto(e, draft.subject, draft.email)}>
                  <Icon d={ICON.send} /> Email pronta
                </a>
              )}
            </li>
          ))}
          {phones.map((p) => (
            <li key={p}>
              <Icon d={ICON.phone} /> <span className="contact-value">{p}</span>
              <CopyButton text={p} className="ghost" />
              <a className="btn ghost" href={`tel:${p.replace(/[^\d+]/g, '')}`}>Chiama</a>
            </li>
          ))}
        </ul>
      )}
      {emails.length === 0 && phones.length === 0 && (
        <p className="muted small">L'annuncio non riporta email o telefono: candidati dal sito con «Apri annuncio».</p>
      )}

      {!draft ? (
        <div className="stack">
          <p className="hint">
            L'AI scrive una lettera di presentazione partendo dal CV e da questo annuncio, sul tuo computer. Usa solo
            quello che c'è nel CV: rileggila sempre prima di inviarla.
          </p>
          <div>
            <button type="button" className="btn primary" disabled={write.busy} onClick={generate}>
              <Icon d={ICON.pencil} /> {write.busy ? "L'AI sta scrivendo… (fino a un minuto)" : 'Scrivi la lettera di presentazione'}
            </button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <div className="segmented" role="group" aria-label="Versione">
            <button type="button" aria-pressed={kind === 'email'} onClick={() => setKind('email')}>Email</button>
            <button type="button" aria-pressed={kind === 'message'} onClick={() => setKind('message')}>Messaggio breve</button>
          </div>
          {kind === 'email' && (
            <label className="field">
              <span>Oggetto</span>
              <input type="text" value={draft.subject} maxLength={200} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
            </label>
          )}
          <label className="field">
            <span>{kind === 'email' ? 'Testo dell\'email' : 'Messaggio (LinkedIn, WhatsApp, modulo del sito)'}</span>
            <textarea rows={kind === 'email' ? 12 : 6} value={body}
              onChange={(e) => setDraft({ ...draft, [kind]: e.target.value })} />
          </label>
          <div className="add-row">
            <CopyButton text={kind === 'email' ? `${draft.subject}\n\n${draft.email}` : draft.message}
              label={kind === 'email' ? 'Copia oggetto e testo' : 'Copia il messaggio'} />
            {dirty && (
              <button type="button" className="btn primary" disabled={save.busy}
                onClick={() => save.run(async () => {
                  const saved = await api.saveLetter(m, draft);
                  setLetter(saved);
                  setDraft(saved);
                  return 'Modifiche salvate.';
                })}>Salva le modifiche</button>
            )}
            <span className="spacer" />
            <button type="button" className="btn ghost" disabled={write.busy}
              onClick={() => {
                if (!letter?.edited || window.confirm('Riscrivere la lettera? Le tue modifiche andranno perse.')) void generate();
              }}>
              <Icon d={ICON.refresh} /> {write.busy ? 'Sto riscrivendo…' : 'Riscrivi'}
            </button>
          </div>
          <StatusText msg={save.msg} />
        </div>
      )}
      <StatusText msg={write.msg} />
    </section>
  );
}
