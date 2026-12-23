import { cloneElement, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Button, ClampText, Stack, Text, Title } from '@viraui/react';
import { Hint, Row } from '../components/Section.tsx';

/** Longer texts start folded to their first lines */
const LONG_TEXT = 1000;

/** A part of the open posting always in sight, under its name and no wider than reads well */
export function PostingPart({ title, ref, children }: { title: string; ref?: Ref<HTMLElement>; children: ReactNode }) {
  const id = useId();
  return (
    <Stack rowGap="m" maxWidth="72ch" render={<section ref={ref} aria-labelledby={id} />}>
      <Title size="6" lineHeight="s" id={id} render={<h4 />}>{title}</Title>
      {children}
    </Stack>
  );
}

/**
 * «Testo dell'annuncio»: the posting's own words, in the details. Undefined while loading, null when
 * there is none.
 */
export function PostingText(props: { text: string | null | undefined; excerpt: boolean }) {
  const { text, excerpt } = props;
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const body = useRef<HTMLElement>(null);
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
  // The line breaks are the posting's own
  const words = <Text id={id} whiteSpace="pre-wrap" trim={false} />;

  return (
    <PostingPart title="Testo dell'annuncio" ref={box}>
      {text === undefined ? <Hint>Caricamento del testo…</Hint> : (
        <>
          {excerpt && <Hint>Qui c'è solo l'inizio: il testo completo è sulla pagina originale («Apri sul sito»).</Hint>}
          {folded ? <ClampText rows={12} ref={body} render={words}>{text}</ClampText> : cloneElement(words, {}, text)}
          {long && (expanded || cut) && (
            <Row>
              <Button size="s" variant="secondary" aria-expanded={expanded} aria-controls={id} onClick={toggle}>
                {expanded ? 'Mostra meno' : 'Mostra tutto il testo'}
              </Button>
            </Row>
          )}
        </>
      )}
    </PostingPart>
  );
}
