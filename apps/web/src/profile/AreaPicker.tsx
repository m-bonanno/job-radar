import { useEffect, useRef, useState } from 'react';
import { Button, Stack, Text, ToggleTextButton } from '@viraui/react';
import { PROFILE_LIMITS } from '../../../../shared/rules.ts';
import { api, type AreaPlaces, type NearPlace, type Profile } from '../api.ts';
import { Folded } from '../components/Folded.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { Group, Hint, Row } from '../components/Section.tsx';
import { focusTarget, nextInList } from '../lib/a11y.ts';
import { Columns } from './Columns.tsx';
import { Suggestion, TermsPicker } from './TermsPicker.tsx';

type Loc = Profile['location'];

const has = (list: string[], p: string) => list.some((x) => x.toLowerCase() === p.toLowerCase());
const without = (list: string[], p: string) => list.filter((x) => x.toLowerCase() !== p.toLowerCase());
const MAX_SEEN = 24;
const PLACES = PROFILE_LIMITS.places;
const km = (n: number) => `${n.toLocaleString('it-IT', { maximumFractionDigits: 1 })} km`;

/**
 * Accepted zones, in «Zone di lavoro»: one-tap chips for the districts and nearby towns of the profile's town
 * (OpenStreetMap), the places of the postings found so far (folded: up to 24 chips), plus free text. Excluded zones
 * are a separate list, behind «Escludi una zona» while there are none; a zone is never both.
 */
export function AreaPicker(props: {
  profileId: string;
  location: Loc;
  /** The saved home position, when known: the distances are measured from there */
  homeAt: string;
  /** The saved town and radius: the server answers for those, not for the draft being typed */
  town: string;
  radiusKm: number;
  seenPlaces: string[];
  onChange: (l: Loc) => void;
}) {
  const { profileId, location, homeAt, town, radiusKm, seenPlaces, onChange } = props;
  const allowed = location.allowedPlaces;
  const blocked = location.blockedPlaces ?? [];
  const [areas, setAreas] = useState<AreaPlaces | null | undefined>();
  const [showAll, setShowAll] = useState(false);
  // «Escludi una zona» opens the list (its field takes the focus); once shown it stays, even emptied
  const [excluding, setExcluding] = useState(blocked.length > 0);
  const excludedBox = useRef<HTMLElement>(null);
  const openExcluded = () => {
    setExcluding(true);
    requestAnimationFrame(() => excludedBox.current?.querySelector<HTMLInputElement>('input')?.focus());
  };

  // Asked again when the saved town, radius or home changes (the server caches the answer); the zones
  // shown so far stay until the new ones arrive
  useEffect(() => {
    let alive = true;
    api.areas(profileId).then((a) => alive && setAreas(a)).catch(() => alive && setAreas((prev) => prev ?? null));
    return () => {
      alive = false;
    };
  }, [profileId, town, radiusKm, homeAt]);

  const osmNames = [...(areas?.districts ?? []), ...(areas?.towns ?? [])].map((p) => p.name);
  const seen = seenPlaces.filter((p) => p.length <= PLACES.length && !has(allowed, p) && !has(blocked, p) && !has(osmNames, p))
    .slice(0, MAX_SEEN);
  const others = allowed.filter((p) => !has(osmNames, p));
  // A zone can be accepted while the list has room (the zones of the map count too)
  const canAdd = (p: string) => allowed.length < PLACES.items && p.length <= PLACES.length;
  // Completions: every name already known (OpenStreetMap and postings), spelled as they are
  const knownPlaces = [...new Set([...osmNames, ...seenPlaces])];

  const toggle = (p: string) => {
    if (has(allowed, p)) onChange({ ...location, allowedPlaces: without(allowed, p) });
    else if (canAdd(p)) onChange({ ...location, allowedPlaces: [...allowed, p], blockedPlaces: without(blocked, p) });
  };
  // A place accepted leaves the row, with its button: the focus goes to the next one
  const seenBox = useRef<HTMLElement>(null);
  const accept = (p: string) => {
    const next = nextInList(seen, seen.filter((x) => x !== p), p);
    toggle(p);
    requestAnimationFrame(() => focusTarget(seenBox.current, 'suggestion', next)?.focus());
  };
  const setOthers = (list: string[]) => {
    const kept = allowed.filter((p) => has(osmNames, p));
    const added = list.filter((p) => !has(kept, p));
    onChange({ ...location, allowedPlaces: [...kept, ...added], blockedPlaces: blocked.filter((b) => !has(added, b)) });
  };
  const setBlocked = (list: string[]) =>
    onChange({ ...location, blockedPlaces: list, allowedPlaces: allowed.filter((a) => !has(list, a)) });

  // Minor places (farmsteads and small clusters OSM tags as neighbourhoods) only on request,
  // unless already accepted or seen in a posting
  const visible = (places: NearPlace[]) => places.filter((p) => !has(blocked, p.name)
    && (showAll || p.major || has(allowed, p.name) || has(seenPlaces, p.name)));
  const hidden = [...(areas?.districts ?? []), ...(areas?.towns ?? [])].filter((p) => !has(blocked, p.name)).length
    - [...visible(areas?.districts ?? []), ...visible(areas?.towns ?? [])].length;

  const from = areas?.from === 'home' ? 'da casa' : `dal centro di ${areas?.town ?? ''}`;
  const group = (title: string, places: NearPlace[]) => visible(places).length > 0 && (
    <Group label={title}>
      <Row>
        {/* Excluded places are listed only under "Zone da escludere" */}
        {visible(places).map((p) => (
          <ToggleTextButton key={p.name} size="s" radius="pill" variant="secondary" pressedVariant="primary" pressed={has(allowed, p.name)}
            disabled={!has(allowed, p.name) && !canAdd(p.name)} aria-label={`${p.name}, ${km(p.km)} ${from}`} onPressedChange={() => toggle(p.name)}>
            {p.name} <Text size="xs" aria-hidden="true">{km(p.km)}</Text>
          </ToggleTextButton>
        ))}
      </Row>
    </Group>
  );

  return (
    <>
      <Hint>
        Tocca le zone in cui va bene lavorare. Gli annunci fuori da queste zone vengono scartati.
        {areas && (areas.districts.length > 0 || areas.towns.length > 0) && ` I km sono in linea d'aria ${from}.`}
      </Hint>
      {areas === undefined && <Hint>Cerco quartieri e paesi vicini a {town}…</Hint>}
      {areas?.note && <Hint>{areas.note}</Hint>}
      {areas && group(`Quartieri di ${areas.town}`, areas.districts)}
      {areas && group(`Paesi e frazioni vicini (entro ${radiusKm} km)`, areas.towns)}
      {(hidden > 0 || showAll) && (
        <Row>
          <Button size="s" variant="secondary" onClick={() => setShowAll((s) => !s)}>
            {showAll ? 'Mostra solo le zone principali' : `Mostra altre ${hidden} zone più piccole`}
          </Button>
        </Row>
      )}
      {seen.length > 0 && (
        <Folded title={`Mostra le zone trovate negli annunci (${seen.length})`}>
          <Row ref={seenBox}>
            {seen.map((p) => <Suggestion key={p} label={p} name={`Accetta ${p}`} disabled={!canAdd(p)} onAdd={() => accept(p)} />)}
          </Row>
        </Folded>
      )}
      <Columns>
        <Group label="Altre zone accettate">
          <TermsPicker terms={others} onChange={setOthers} label="Altre zone accettate" placeholder="Paese o quartiere"
            options={knownPlaces} limit={PLACES} elsewhere={allowed.length - others.length} />
        </Group>
        {blocked.length > 0 || excluding ? (
          <Stack ref={excludedBox}>
            <Group label="Zone da escludere" description={`Scartate anche quando l'annuncio dice solo «${town}» ma la descrizione le nomina.`}>
              <TermsPicker excluded terms={blocked} onChange={setBlocked} label="Zone da escludere"
                placeholder="Paese o quartiere" options={knownPlaces} limit={PLACES} />
            </Group>
          </Stack>
        ) : (
          <Row><Button size="s" variant="secondary" addon={<Icon d={ICON.plus} />} onClick={openExcluded}>Escludi una zona</Button></Row>
        )}
      </Columns>
    </>
  );
}
