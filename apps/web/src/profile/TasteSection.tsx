import { useEffect, useState } from 'react';
import { Button, Stack, Text, Title } from '@viraui/react';
import { RELEARN_EVERY, TASTE_LIMITS } from '../../../../shared/rules.ts';
import { api, type Taste, type TasteSummary } from '../api.ts';
import { Choice } from '../components/Choice.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { LongText } from '../components/LongText.tsx';
import { Hint, Row, Section, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { Bullets } from '../components/Steps.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import { tasteHint } from '../lib/privacyHints.ts';
import { relearnOptions, SAVES_NOW } from '../lib/profileForm.ts';
import { agreementView, examplesText, fromLines, isEmptyTaste, NO_TASTE, tasteStatus, toLines } from '../lib/rating.ts';
import { Columns } from './Columns.tsx';

/** «Quanto l'AI ti capisce»: whether the scores agree with the stars, and whether that got better */
export function AgreementBox({ view }: { view: ReturnType<typeof agreementView> }) {
  return (
    <Stack rowGap="m">
      <Title size="6" render={<h3 />}>Quanto l&apos;AI ti capisce</Title>
      {view.share && <Text size="l" weight="semibold">{view.share}</Text>}
      <Hint>{view.text}</Hint>
      {view.before && <Hint>{view.before}</Hint>}
    </Stack>
  );
}

const LISTS: { key: keyof TasteSummary; title: string; hint: string }[] = [
  { key: 'likes', title: 'Ti piace', hint: 'es. Lavoro d’ufficio vicino a casa' },
  { key: 'dislikes', title: 'Non ti piace', hint: 'es. Turni nel weekend' },
  { key: 'dealBreakers', title: 'Da evitare sempre', hint: 'es. Contratti a chiamata' },
];

/**
 * Profilo, «Cosa l'AI ha imparato dai tuoi voti»: the summary the AI wrote from the stars and the postings hidden (what
 * it uses to fine-tune the scores), to correct or start over, and how often it is written again. Everything in it
 * saves on its own, apart from «Salva»: the summary here, how often through `onEvery` (the profile's relearnEvery).
 */
export function TasteSection({ profileId, every, onEvery, version, onDirty }: {
  profileId: string;
  /** «Impara dai tuoi voti», as saved (undefined: the default) */
  every: number | undefined;
  /** Saves a new choice at once (undefined: back to the default) */
  onEvery: (n: number | undefined) => Promise<void>;
  /** Bumped when the ratings or the summary change (live event): read again */
  version: number;
  /** «Correggi» has edits not saved yet: Profilo's index says so */
  onDirty?: (dirty: boolean) => void;
}) {
  const cloud = useCloudAi(profileId);
  const [taste, setTaste] = useState<Taste>();
  const [loadError, setLoadError] = useState<string>();
  useEffect(() => {
    let stale = false;
    api.taste(profileId).then((t) => {
      if (!stale) {
        setTaste(t);
        setLoadError(undefined);
      }
    }, (err: unknown) => {
      if (!stale) setLoadError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      stale = true;
    };
  }, [profileId, version]);

  // Correcting: one text box per list, one item a line
  const [editing, setEditing] = useState<Record<keyof TasteSummary, string> | null>(null);
  const editButton = useReturnFocus(editing !== null);
  const startEdit = () => {
    const s = taste?.summary ?? NO_TASTE;
    setEditing({ likes: toLines(s.likes), dislikes: toLines(s.dislikes), dealBreakers: toLines(s.dealBreakers) });
  };
  const edited: TasteSummary | null = editing && {
    likes: fromLines(editing.likes), dislikes: fromLines(editing.dislikes), dealBreakers: fromLines(editing.dealBreakers),
  };
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(taste?.summary ?? NO_TASTE);
  useDirty(`taste:${profileId}`, dirty);
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  const save = useAction(6000);
  const reset = useAction(6000);
  const relearn = useAction(6000);
  const [askingReset, setAskingReset] = useState(false);

  const n = every ?? RELEARN_EVERY;
  const summary = taste?.summary ?? null;

  return (
    <Section id="gusti" title="Cosa l'AI ha imparato dai tuoi voti" hint={<>{tasteHint(cloud)} {SAVES_NOW}</>}>
      {loadError && <Words color="var(--bad)" role="alert">{loadError}</Words>}
      {taste && <Hint role="status">{tasteStatus(taste, n)}</Hint>}

      {editing ? (
        <Stack rowGap="m">
          <Columns colMinWidth="15rem">
            {LISTS.map(({ key, title, hint }) => (
              <LongText key={key} label={title} description={`Una cosa per riga, al massimo ${TASTE_LIMITS[key]} (${hint}).`} rows={5}
                value={editing[key]} maxLength={TASTE_LIMITS[key] * (TASTE_LIMITS.length + 1)}
                onValueChange={(text) => setEditing({ ...editing, [key]: text })} />
            ))}
          </Columns>
          <Hint>Quello che scrivi tu resta anche quando l&apos;AI aggiorna il riassunto.</Hint>
          <Row>
            <Button variant="primary" disabled={save.busy} onClick={() => save.run(async () => {
              setTaste(await api.saveTaste(profileId, edited ?? NO_TASTE));
              setEditing(null);
              return n === 0 ? 'Salvato.' : "Salvato: i punteggi degli annunci da vedere e salvati si aggiornano appena l'AI è libera.";
            })}>Salva il riassunto</Button>
            <Button variant="flat" onClick={() => setEditing(null)}>Annulla</Button>
          </Row>
        </Stack>
      ) : (
        <>
          {!isEmptyTaste(summary) && (
            <Columns colMinWidth="12rem">
              {LISTS.filter(({ key }) => summary![key].length > 0).map(({ key, title }) => (
                <Stack key={key} rowGap="m">
                  <Title size="6" color={key === 'dealBreakers' ? 'var(--bad)' : undefined} render={<h3 />}>{title}</Title>
                  <Bullets items={summary![key]} />
                </Stack>
              ))}
            </Columns>
          )}
          {taste && (
            <Row>
              <Button variant="secondary" ref={editButton} disabled={taste.learning} onClick={startEdit}
                aria-describedby={taste.learning ? 'taste-edit-why' : undefined}>
                {isEmptyTaste(summary) ? 'Scrivilo tu' : 'Correggi'}
              </Button>
              {(taste.ratings > 0 || !isEmptyTaste(summary)) && (
                <Button variant="flat" onClick={() => setAskingReset(true)}>Ricomincia da zero</Button>
              )}
              {/* Why it can't be pressed, in view rather than in a tooltip (#166) */}
              {taste.learning && <Hint id="taste-edit-why">L&apos;AI lo sta aggiornando: si può correggere quando ha finito.</Hint>}
            </Row>
          )}
        </>
      )}
      <StatusText msg={save.msg ?? reset.msg} />
      <ConfirmDialog open={askingReset} title="Ricominciare da zero?"
        text={"Il riassunto si cancella e i voti dati finora non contano più: l'AI impara solo da quelli nuovi, e i punteggi tornano come senza "
          + 'voti. Le stelle restano sugli annunci.'}
        confirm="Sì, ricomincia" cancel="Annulla" back={editButton} onCancel={() => setAskingReset(false)}
        onConfirm={() => void reset.run(async () => {
          setTaste(await api.resetTaste(profileId));
          return 'Fatto: si riparte dai prossimi voti.';
        }).then(() => setAskingReset(false))} />

      {taste && taste.agreement.rated > 0 && <AgreementBox view={agreementView(taste.agreement)} />}
      {taste && taste.ratings > 0 && every !== 0 && <Hint>{examplesText(taste.examplesBy)}</Hint>}

      <Choice label="Impara dai tuoi voti" value={n} disabled={relearn.busy} options={relearnOptions(n).map((o) => [o.value, o.label])}
        onChange={(next) => void relearn.run(async () => {
          await onEvery(next === RELEARN_EVERY ? undefined : next);
          return 'Salvato.';
        })}
        description={n === 0
          ? 'Spento: i voti non cambiano i punteggi.'
          : `${n === 1 ? 'A ogni voto nuovo' : `Ogni ${n} voti nuovi`} l'AI aggiorna il riassunto, e i punteggi degli annunci da vedere e salvati lo seguono.`} />
      <StatusText msg={relearn.msg} />
    </Section>
  );
}
