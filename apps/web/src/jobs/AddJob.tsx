import { useRef, useState, type Ref } from 'react';
import { Button, Textfield } from '@viraui/react';
import { api, type Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { LongText } from '../components/LongText.tsx';
import { Row, Section } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { Bullets } from '../components/Steps.tsx';
import { useAction } from '../hooks/useAction.ts';
import { focusLost } from '../lib/a11y.ts';
import { addedText, canAdd } from '../lib/addJob.ts';

/** The button by the list's search that opens the form. `ref`: where the focus goes back when it closes (JobsView) */
export function AddJobButton(props: { open: boolean; onToggle: () => void; ref?: Ref<HTMLButtonElement> }) {
  return (
    <Button variant="secondary" addon={<Icon d={ICON.plus} />} aria-expanded={props.open} aria-label="Aggiungi un annuncio"
      ref={props.ref} onClick={props.onToggle}>
      Aggiungi
    </Button>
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
    <form aria-label="Aggiungi un annuncio" onSubmit={(e) => {
      e.preventDefault();
      setNotes([]);
      void add.run(async () => {
        const r = await api.addJob(profile.id, { text: text.trim(), url: url.trim() });
        setNotes(r.notes);
        setText('');
        setUrl('');
        // Kept in the list while it waits for the AI (not folded with the other postings in valutazione)
        props.onAdded(r.match.jobId);
        return addedText(r.match, noAi);
      }).then(() => {
        // «Aggiungi» was disabled while it worked, which drops the focus: back to the text (the link without an AI)
        if (focusLost(document.activeElement, document.body)) (noAi ? link : textArea).current?.focus();
      });
    }}>
      <Section level={3} title="Aggiungi un annuncio trovato altrove" hint={noAi
        ? "Senza un'AI leggo solo i dati che la pagina dell'annuncio dichiara (titolo, azienda, luogo, descrizione): incolla qui il suo link, "
          + "meglio quello sul sito dell'azienda o dell'agenzia. Per aggiungere un annuncio dal testo copiato serve un'AI."
        : "Da Subito, Indeed, un gruppo Facebook, un giornale… Copia tutto il testo dell'annuncio e incollalo qui; se c'è, aggiungi anche il link: "
          + 'controllo i dati sulla pagina.'}>
        {!noAi && (
          <LongText label="Testo dell'annuncio" rows={6} value={text} maxLength={20000} placeholder="Incolla qui il testo (titolo, azienda, luogo, descrizione…)"
            ref={textArea} autoFocus onValueChange={setText} />
        )}
        <Textfield label={noAi ? "Link dell'annuncio" : 'Link (facoltativo)'} type="url" value={url} placeholder="https://…" required={noAi} autoFocus={noAi} ref={link}
          onValueChange={setUrl} />
        <Row>
          <Button type="submit" variant="primary" disabled={add.busy || !canAdd(text, url, noAi)}>
            {add.busy ? 'Leggo l\'annuncio…' : 'Aggiungi'}
          </Button>
          <Button variant="flat" onClick={props.onClose}>Chiudi</Button>
          <StatusText msg={add.msg} />
        </Row>
        {notes.length > 0 && <Bullets items={notes} />}
      </Section>
    </form>
  );
}
