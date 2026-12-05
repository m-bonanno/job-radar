import { useEffect, useRef, useState } from 'react';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { api, type Contacts, type CoverLetter, type LetterStyle, type Match } from '../api.ts';
import { Segmented, type SegmentedOption } from '../components/Segmented.tsx';
import { CopyButton } from '../components/CopyButton.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useDirty } from '../lib/dirty.ts';
import { isDirty, syncLetter } from '../lib/letter.ts';
import { letterHint } from '../lib/privacyHints.ts';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';

type Kind = 'email' | 'message';

const TONES: SegmentedOption<LetterStyle['tone']>[] = [{ id: 'formal', label: 'Formale' }, { id: 'warm', label: 'Cordiale' }];
const LENGTHS: SegmentedOption<LetterStyle['length']>[] = [
  { id: 'short', label: 'Breve' }, { id: 'normal', label: 'Normale' }, { id: 'detailed', label: 'Dettagliata' },
];

// The last style chosen, for the next letters on this device (without storage: the default)
const STYLE_KEY = 'job-radar:letter-style';
function readStyle(): LetterStyle {
  try {
    const s = JSON.parse(localStorage.getItem(STYLE_KEY) ?? '{}') as Partial<LetterStyle>;
    return { tone: s.tone === 'warm' ? 'warm' : 'formal', length: s.length === 'short' || s.length === 'detailed' ? s.length : 'normal' };
  } catch {
    return { tone: 'formal', length: 'normal' };
  }
}
function keepStyle(style: LetterStyle): void {
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(style));
  } catch {
    // Not kept: it still applies to this letter
  }
}

/** Tone and length of the letter, before writing it or writing it again */
function StyleChoice({ style, onChange }: { style: LetterStyle; onChange: (s: LetterStyle) => void }) {
  return (
    <div className="letter-style">
      <span className="small muted">Tono</span>
      <Segmented label="Tono della lettera" options={TONES} value={style.tone} onChange={(tone) => onChange({ ...style, tone })} />
      <span className="small muted">Lunghezza</span>
      <Segmented label="Lunghezza della lettera" options={LENGTHS} value={style.length} onChange={(length) => onChange({ ...style, length })} />
    </div>
  );
}

const mailto = (to: string, subject: string, body: string) =>
  `mailto:${encodeURIComponent(to)}?${new URLSearchParams({ subject, body }).toString().replace(/\+/g, '%20')}`;

/**
 * "Candidatura": the contacts written in the posting, and a cover letter the local AI writes from the
 * CV (email with subject, or a short message), editable, saved with the job, one click to copy. Last,
 * «Ho inviato la candidatura».
 */
export function ApplyPanel(props: {
  m: Match;
  contacts: Contacts | undefined;
  letter: CoverLetter | null | undefined;
  onChange: (m: Match) => void;
}) {
  const { m, contacts, onChange } = props;
  // Written by this computer's AI or by Claude on the internet, as the profile chose: the hint says which (#168)
  const cloud = useCloudAi(m.profileId);
  const [letter, setLetter] = useState<CoverLetter | null>(props.letter ?? null);
  const [draft, setDraft] = useState(props.letter ?? null);
  const [kind, setKind] = useState<Kind>('email');
  const [style, setStyle] = useState<LetterStyle>(readStyle);
  const chooseStyle = (s: LetterStyle) => {
    setStyle(s);
    keepStyle(s);
  };
  const write = useAction();
  // «Riscrivi» over the person's own edits asks first, in place; «Annulla» gives the focus back to it
  const [askRewrite, setAskRewrite] = useState(false);
  const rewriteButton = useReturnFocus(askRewrite);
  const save = useAction(4000);
  const sent = useAction(4000);
  // The posting is loaded again when it gets scored: its letter replaces the one on screen only when
  // nothing would be lost
  useEffect(() => {
    const next = syncLetter({ letter, draft }, props.letter ?? null);
    if (next.letter === letter) return;
    setLetter(next.letter);
    setDraft(next.draft);
  }, [props.letter]);

  const dirty = isDirty({ letter, draft });
  useDirty(`letter:${m.profileId}:${m.jobId}`, Boolean(dirty));
  // «Scrivi la lettera» goes once the letter is there: the focus goes to its text, to read it (#166)
  const text = useRef<HTMLTextAreaElement>(null);
  const toText = useRef(false);
  useEffect(() => {
    if (!toText.current || !draft) return;
    toText.current = false;
    text.current?.focus();
  }, [draft]);
  const generate = () => write.run(async () => {
    const fresh = await api.writeLetter(m, style);
    toText.current = !draft;
    setLetter(fresh);
    setDraft(fresh);
    return 'Lettera pronta: rileggila e correggila se serve.';
  });
  const emails = contacts?.emails ?? [];
  const phones = contacts?.phones ?? [];
  const body = draft ? (kind === 'email' ? draft.email : draft.message) : '';

  return (
    <section className="detail-box apply" aria-label="Candidatura">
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
          <p className="hint">{letterHint(cloud)}</p>
          <StyleChoice style={style} onChange={chooseStyle} />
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
            <textarea ref={text} rows={kind === 'email' ? 12 : 6} value={body}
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
          </div>
          <details className="rewrite">
            <summary>Riscrivi con un altro tono o lunghezza</summary>
            <StyleChoice style={style} onChange={chooseStyle} />
          </details>
          {askRewrite ? (
            <div className="field">
              <span>Riscrivere la lettera?</span>
              <small className="hint">Le correzioni che hai fatto si perdono: l&apos;AI ne scrive una nuova dal CV.</small>
              <div className="add-row">
                <button type="button" className="btn danger" onClick={() => {
                  setAskRewrite(false);
                  void generate();
                }}>Sì, riscrivi</button>
                <button type="button" className="btn ghost" autoFocus onClick={() => setAskRewrite(false)}>Annulla</button>
              </div>
            </div>
          ) : (
            <div className="add-row">
              <span className="spacer" />
              <button type="button" className="btn ghost" ref={rewriteButton} disabled={write.busy}
                onClick={() => (letter?.edited || dirty ? setAskRewrite(true) : void generate())}>
                <Icon d={ICON.refresh} /> {write.busy ? 'Sto riscrivendo…' : 'Riscrivi'}
              </button>
            </div>
          )}
          <StatusText msg={save.msg} />
        </div>
      )}
      <StatusText msg={write.msg} />
      {(m.userState === 'new' || m.userState === 'saved') && (
        <div className="apply-sent">
          <button type="button" className="btn" disabled={sent.busy}
            onClick={() => sent.run(async () => onChange(await api.setState(m, 'applied')))}>
            <Icon d={ICON.check} /> Ho inviato la candidatura
          </button>
          <StatusText msg={sent.msg} />
        </div>
      )}
    </section>
  );
}
