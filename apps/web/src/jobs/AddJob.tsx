import { useState } from 'react';
import { api, type Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { useAction } from '../hooks/useAction.ts';

/**
 * "Aggiungi un annuncio": a posting found anywhere (Subito, Indeed, a Facebook group, a newspaper),
 * pasted as text and/or a link. The server reads the link's page once to check and complete it,
 * then the AI scores it like the others.
 */
export function AddJob(props: { profile: Profile }) {
  const { profile } = props;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const add = useAction();

  if (!open) {
    return (
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        <Icon d={ICON.plus} /> Aggiungi un annuncio
      </button>
    );
  }
  return (
    <form className="add-job" aria-label="Aggiungi un annuncio" onSubmit={(e) => {
      e.preventDefault();
      setNotes([]);
      void add.run(async () => {
        const r = await api.addJob(profile.id, { text: text.trim(), url: url.trim() });
        setNotes(r.notes);
        setText('');
        setUrl('');
        return `Aggiunto: «${r.match.title}». L'AI lo sta valutando: lo trovi tra gli annunci.`;
      });
    }}>
      <h3>Aggiungi un annuncio trovato altrove</h3>
      <p className="hint">
        Da Subito, Indeed, un gruppo Facebook, un giornale… Copia tutto il testo dell'annuncio e incollalo qui; se c'è,
        aggiungi anche il link: controllo i dati sulla pagina.
      </p>
      <label className="field">
        <span>Testo dell'annuncio</span>
        <textarea rows={6} value={text} maxLength={20000} placeholder="Incolla qui il testo (titolo, azienda, luogo, descrizione…)"
          onChange={(e) => setText(e.target.value)} />
      </label>
      <label className="field">
        <span>Link (facoltativo)</span>
        <input type="url" value={url} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} />
      </label>
      <div className="add-row">
        <button type="submit" className="btn primary" disabled={add.busy || (!text.trim() && !url.trim())}>
          {add.busy ? 'Leggo l\'annuncio…' : 'Aggiungi'}
        </button>
        <button type="button" className="btn ghost" onClick={() => { setOpen(false); setNotes([]); }}>Chiudi</button>
      </div>
      {add.msg && <p className={`status-text ${add.msg.ok ? '' : 'bad'}`}>{add.msg.text}</p>}
      {notes.length > 0 && <ul className="add-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </form>
  );
}
