import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@viraui/react';

/** Longer texts start folded to their first lines (.description.is-clamped) */
const LONG_TEXT = 1000;

/**
 * «Testo dell'annuncio»: the posting's own words, in the details. Undefined while loading, null when
 * there is none.
 */
export function PostingText(props: { text: string | null | undefined; excerpt: boolean }) {
  const { text, excerpt } = props;
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  const long = (text?.length ?? 0) > LONG_TEXT;
  const folded = long && !expanded;

  // The button only when the fold hides something: a long text on a wide screen may fit anyway
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !folded) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, folded]);

  if (text === null || text === '') return null;
  const toggle = () => {
    setExpanded(!expanded);
    // Folding a long text back from far below: bring the folded box into view
    if (expanded) {
      requestAnimationFrame(() => {
        if ((box.current?.getBoundingClientRect().top ?? 0) < 0) box.current?.scrollIntoView({ block: 'center' });
      });
    }
  };

  return (
    <section ref={box} className="posting-part posting-text" aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>Testo dell'annuncio</h4>
      {text === undefined ? (
        <p className="hint">Caricamento del testo…</p>
      ) : (
        <>
          {excerpt && (
            <p className="hint">Qui c'è solo l'inizio: il testo completo è sulla pagina originale («Apri sul sito»).</p>
          )}
          <div ref={body} id={id} className={`description ${folded ? 'is-clamped' : ''}`}>{text}</div>
          {long && (expanded || cut) && (
            <Button size="s" variant="secondary" aria-expanded={expanded} aria-controls={id} onClick={toggle}>
              {expanded ? 'Mostra meno' : 'Mostra tutto il testo'}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
