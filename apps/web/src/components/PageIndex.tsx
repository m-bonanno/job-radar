import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { ButtonLink, Grid, Stack, Surface, Text, Title } from '@viraui/react';
import { focusLost } from '../lib/a11y.ts';
import type { SubjectEntry } from '../lib/managePage.ts';
import { focusPage } from '../lib/reveal.ts';
import { Icon, ICON } from './Icon.tsx';
import { Row } from './Section.tsx';
import { inPage } from './SectionNav.tsx';

/**
 * A page in parts (Impostazioni, Profilo): its index at the left, each entry with how it is going, and the chosen one at
 * the right. On a phone the index comes first, then the entry opened, with the way back
 */
export function PageIndex<Id extends string>({ label, hrefOf, entries, shown, wide, known, maxWidth, onOpen, children, foot }: {
  label: string;
  /** The address of an entry; without one, the index's own */
  hrefOf: (id?: Id) => string;
  /** Each with how it is going, in a line with its dot; none for a choice of taste */
  entries: readonly { id: Id; label: string; line?: SubjectEntry['line'] }[];
  /** The entry on screen; none: only the index (on a phone) */
  shown: Id | undefined;
  /** Room for both, side by side (useBreakpoints) */
  wide: boolean;
  /** The lines are all there: until then one still missing keeps its place, so nothing moves */
  known: boolean;
  /** Of the entry; without one, all the page has */
  maxWidth?: string;
  /** An entry, or none for the index */
  onOpen: (id?: Id) => void;
  /** What the entry shows */
  children: ReactNode;
  /** What stays in reach at the bottom, over the index too: a form's «Salva» */
  foot?: ReactNode;
}) {
  const index = useRef<HTMLElement>(null);
  // On a phone the index and the entry take each other's place, with what had the focus: it goes to the page opened, and
  // back to the entry it came from
  const before = useRef(shown);
  useEffect(() => {
    const left = before.current;
    before.current = shown;
    // On a low screen the index scrolls: the one on screen is never out of its sight
    index.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    if (left === shown || !focusLost(document.activeElement, document.body)) return;
    if (shown) focusPage();
    else index.current?.querySelector<HTMLElement>(`[data-subject="${left}"]`)?.focus();
  }, [shown]);

  const link = (id?: Id) => ({
    href: hrefOf(id),
    onClick: (e: MouseEvent) => {
      if (!inPage(e)) return;
      e.preventDefault();
      onOpen(id);
    },
  });

  return (
    <Grid templateColumns={wide ? '280px minmax(0, 1fr)' : 'minmax(0, 1fr)'} columnGap="l" rowGap="m" vPadding={[wide ? 'l' : 'm', 0]} className="manage">
      {(wide || !shown) && (
        <nav className="manage-index" aria-label={label} ref={index}>
          <Title size="5" lineHeight="s" render={<h2 />}>{label}</Title>
          <Stack rowGap="2xs" hPadding={[0, 0]} render={<ul />}>
            {entries.map((e) => (
              <li key={e.id}>
                <Surface color={shown === e.id ? 1 : undefined} hoverColor={2} border={shown === e.id ? 'all' : undefined} radius="m" overflow="hidden">
                  <Stack hPadding="m" vPadding="m" rowGap="s" className="manage-link"
                    render={<a {...link(e.id)} data-subject={e.id} aria-current={shown === e.id ? 'page' : undefined} />}>
                    <Text weight="semibold">{e.label}</Text>
                    {e.line && <Text size="s" tone="muted"><span className={`dot ${e.line.tone}`} aria-hidden="true" /> {e.line.text}</Text>}
                    {!e.line && !known && <Text size="s" aria-hidden="true">&nbsp;</Text>}
                  </Stack>
                </Surface>
              </li>
            ))}
          </Stack>
        </nav>
      )}
      {children && (
        <Stack rowGap="m" minWidth="0" maxWidth={maxWidth} className="manage-page">
          {!wide && shown && (
            <Row><ButtonLink size="s" variant="flat" className="manage-back" addon={<Icon d={ICON.back} />} {...link()}>{label}</ButtonLink></Row>
          )}
          {children}
        </Stack>
      )}
      {foot}
    </Grid>
  );
}
