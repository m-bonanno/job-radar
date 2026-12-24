import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Button, Dialog, IconButton, ScrollArea, SROnly, Stack, Surface, Text, Textfield } from '@viraui/react';
import { cleanPlace, displayTitle, searcher } from '../../../../shared/rules.ts';
import { useSearch } from '../hooks/useSearch.ts';
import { cardCompany } from '../lib/matches.ts';
import { postingHash } from '../lib/nav.ts';
import { focusPage } from '../lib/reveal.ts';
import { MORE, searchWords, SHOWN } from '../lib/search.ts';
import { Icon, ICON } from './Icon.tsx';
import { inPage } from './SectionNav.tsx';

const NAME = 'Cerca negli annunci';
const DOWN = 'La ricerca non risponde.';
/** What is over the page: another window, a question; not what opens beside a word or a button, on one of its sides */
const OVER = '[role=dialog]:not([data-side])';
/** The count is read out once the typing and the answers have settled */
const SAY_MS = 500;

/**
 * What the header's search found (#336), a list after the other: each posting a link to where it is, so that the browser's
 * own keys and menus work on it
 */
export function SearchResults({ words, found, onOpen }: {
  words: string;
  found: ReturnType<typeof useSearch>;
  onOpen: (hash: string) => void;
}) {
  const { waiting } = found;
  const rank = useMemo(() => searcher(found.foundFor), [found.foundFor]);
  const nothing = words !== '' && !waiting && !found.failed && found.total === 0;
  const [said, setSaid] = useState('');
  useEffect(() => {
    setSaid('');
    if (!words || waiting) return;
    const t = setTimeout(() => setSaid(found.failed ? DOWN : found.total === 1 ? '1 annuncio trovato' : `${found.total} annunci trovati`), SAY_MS);
    return () => clearTimeout(t);
  }, [words, waiting, found.failed, found.total]);
  return (
    <Stack rowGap="l" hPadding="xs" vPadding="m">
      <SROnly role="status">{said}</SROnly>
      {!words && <Text tone="muted" hPadding="s">Cerca in Da vedere, Salvati, Candidature e Archivio, anche nel testo degli annunci.</Text>}
      {nothing && <Text tone="muted" hPadding="s">Nessun annuncio con «{words}».</Text>}
      {found.groups.map((g) => (
        <Stack key={g.id} rowGap="s" render={<section aria-labelledby={`found-${g.id}`} />}>
          <Text size="s" tone="muted" weight="semibold" hPadding="s" render={<h3 id={`found-${g.id}`} />}>{g.label} · {g.total}</Text>
          <Stack hPadding={[0, 0]} render={<ul />}>
            {g.list.map((m) => {
              const hash = postingHash(g.id, m.jobId);
              const { who, via } = cardCompany(m);
              return (
                <li key={m.jobId}>
                  <Stack rowGap="s" hPadding="s" vPadding="s" render={(
                    <Surface color="transparent" hoverColor="2" radius="m" render={(
                      <a data-no-link-style="" href={hash} onClick={(e: MouseEvent) => {
                        if (!inPage(e)) return;
                        e.preventDefault();
                        onOpen(hash);
                      }} />
                    )} />
                  )}>
                    <Text weight="semibold">{displayTitle(m.title)}</Text>
                    {/* A line never starts with the dot */}
                    <Text size="s" tone="muted">{[who, via, cleanPlace(m.location), rank(m) === 0 && 'trovato nel testo'].filter(Boolean).join('\u00a0· ')}</Text>
                  </Stack>
                </li>
              );
            })}
          </Stack>
          {g.total > g.list.length && (g.list.length <= SHOWN ? (
            <Stack direction="row" hPadding="s"><Button size="s" variant="secondary" onClick={() => found.more(g.id)}>Mostra altri {Math.min(g.total, MORE) - g.list.length}</Button></Stack>
          ) : <Text size="s" tone="muted" hPadding="s">Ce ne sono altri {g.total - g.list.length}: scrivi un'altra parola.</Text>)}
        </Stack>
      ))}
      {words && waiting && <Text tone="muted" hPadding="s">Cerco…</Text>}
      {words && found.failed && (
        <Stack direction="row" vAlign="center" columnGap="m" hPadding="s" wrap>
          <Text>{DOWN}</Text>
          <Button size="s" variant="secondary" onClick={found.retry}>Riprova</Button>
        </Stack>
      )}
    </Stack>
  );
}

/** What the window holds: gone with it, so the words are forgotten */
function SearchPanel({ profileId, onOpen }: { profileId: string; onOpen: (hash: string) => void }) {
  const [typed, setTyped] = useState('');
  const words = searchWords(typed);
  const found = useSearch(profileId, words);
  const box = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The arrows go from the field to the results and back
  const onKeys = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' || (e.key === 'Enter' && e.target === field.current) ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step || e.nativeEvent.isComposing) return;
    const stops = [field.current, ...(box.current?.querySelectorAll<HTMLElement>('li > a') ?? [])];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    stops[at + step]?.focus();
  };
  return (
    <Stack ref={box} rowGap="s" hPadding="m" vPadding={['xs', 0]} onKeyDown={onKeys}>
      <Stack direction="row" vAlign="center" columnGap="s">
        {/* Not type="search": there the first Esc empties the field in some browsers, instead of closing */}
        <Textfield ref={field} inputMode="search" enterKeyHint="search" autoComplete="off" autoFocus fullWidth startAddon={<Icon d={ICON.search} />}
          aria-label={NAME} placeholder="Una parola, un'azienda, un luogo…" value={typed} onValueChange={setTyped} />
        <Dialog.Close render={<IconButton variant="flat" icon={<Icon d={ICON.x} />} aria-label="Chiudi la ricerca" />} />
      </Stack>
      {/* One height whatever is found: the field would move while typing */}
      <ScrollArea style={{ blockSize: '60dvh' }}>
        <SearchResults words={words} found={found} onOpen={onOpen} />
      </ScrollArea>
    </Stack>
  );
}

/** The lens in the header: one search over every list of the profile, also with Ctrl+K */
export function SearchBox({ onOpen, ...props }: Parameters<typeof SearchPanel>[0]) {
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      if (!document.querySelector(OVER)) setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={(o) => {
      if (o || !picked.current) return;
      picked.current = false;
      // The sheet gives the focus back to the lens: it goes on to the posting, unless that has a sheet of its own (a phone)
      window.setTimeout(() => {
        if (document.querySelector(OVER)) return;
        const title = document.querySelector<HTMLElement>('.posting-title');
        if (title) title.focus({ preventScroll: true });
        else focusPage();
      }, 50);
    }}>
      <Dialog.Trigger render={(
        <IconButton variant="flat" className="search-button" icon={<Icon d={ICON.search} />} aria-label={NAME} title="Cerca (Ctrl+K)"
          aria-keyshortcuts="Control+K Meta+K" />
      )} />
      <Dialog.Sheet title={NAME} maxContentWidth="640px" fitContent>
        <SearchPanel {...props} onOpen={(hash) => {
          picked.current = true;
          setOpen(false);
          onOpen(hash);
        }} />
      </Dialog.Sheet>
    </Dialog>
  );
}
