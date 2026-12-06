import { useRef, useState, type Ref } from 'react';
import { api, type Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { focusLost } from '../lib/a11y.ts';
import { addedText, canAdd } from '../lib/addJob.ts';

/**
 * The button in the list's toolbar that opens the form: «Aggiungi un annuncio», «Aggiungi» on a phone.
 * `ref`: where the focus goes back when the form closes (JobsView)
 */
export function AddJobButton(props: { open: boolean; onToggle: () => void; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button type="button" className="btn add-job-toggle" aria-expanded={props.open} aria-label="Aggiungi un annuncio"
      ref={props.ref} onClick={props.onToggle}>
      <Icon d={ICON.plus} /> <span>Aggiungi<span className="add-job-more"> un annuncio</span></span>
    </button>
  );
}

/**
 * "Aggiungi un annuncio": a posting found anywhere (Subito, Indeed, a Facebook group, a newspaper),
 * pasted as text and/or a link. The server reads the link's page once to check and complete it,
 * then the AI scores it like the others. `noAi`: the profile has no AI at all (#229): a link only, its
 * page's own data, and no score.
 */
export function AddJob(props: { profile: Profile; noAi?: boolean; onClose: () => void; onAdded: (jobId: string) => void }) {
  const { profile } = props;
  const noAi = props.noAi ?? false;
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const add = useAction();
  const textArea = useRef<HTMLTextAreaElement>(null);
  const link = useRef<HTMLInputElement>(null);

  return (
    <form className="add-job" aria-label="Aggiungi un annuncio" onSubmit={(e) => {
      e.preventDefault();
      setNotes([]);
      void add.run(async () => {
        const r = await api.addJob(profile.id, { text: text.trim(), url: url.trim() });
        setNotes(r.notes);
        setText('');
        setUrl('');
        // Kept in the list while it waits for the AI (not folded with the other postings in valutazione)
        props.onAdded(r.match.jobId);
        return addedText(r.match.title, r.match.status, noAi);
      }).then(() => {
        // «Aggiungi» was disabled while it worked, which drops the focus: back to the text (the link without an AI)
        if (focusLost(document.activeElement, document.body)) (noAi ? link : textArea).current?.focus();
      });
    }}>
      <h3>Aggiungi un annuncio trovato altrove</h3>
      {noAi ? (
        <p className="hint">
          Senza un'AI leggo solo i dati che la pagina dell'annuncio dichiara (titolo, azienda, luogo, descrizione): incolla
          qui il suo link, meglio quello sul sito dell'azienda o dell'agenzia. Per aggiungere un annuncio dal testo
          copiato serve un'AI.
        </p>
      ) : (
        <p className="hint">
          Da Subito, Indeed, un gruppo Facebook, un giornale… Copia tutto il testo dell'annuncio e incollalo qui; se c'è,
          aggiungi anche il link: controllo i dati sulla pagina.
        </p>
      )}
      {!noAi && (
        <label className="field">
          <span>Testo dell'annuncio</span>
          <textarea rows={6} value={text} maxLength={20000} placeholder="Incolla qui il testo (titolo, azienda, luogo, descrizione…)"
            ref={textArea} autoFocus onChange={(e) => setText(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>{noAi ? "Link dell'annuncio" : 'Link (facoltativo)'}</span>
        <input type="url" value={url} placeholder="https://…" required={noAi} autoFocus={noAi} ref={link}
          onChange={(e) => setUrl(e.target.value)} />
      </label>
      <div className="add-row">
        <button type="submit" className="btn primary" disabled={add.busy || !canAdd(text, url, noAi)}>
          {add.busy ? 'Leggo l\'annuncio…' : 'Aggiungi'}
        </button>
        <button type="button" className="btn ghost" onClick={props.onClose}>Chiudi</button>
        <StatusText msg={add.msg} />
      </div>
      {notes.length > 0 && <ul className="add-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </form>
  );
}
