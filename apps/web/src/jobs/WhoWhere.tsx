import { Chip, Stack } from '@viraui/react';
import { agencyHint, ASK_EMPLOYER, isAgencyPublisher, jobMapsUrl, trustLevelOf } from '../../../../shared/rules.ts';
import type { Match, Profile } from '../api.ts';
import { Tip } from '../components/Tip.tsx';
import { clipWords } from '../lib/format.ts';
import { cardCompany, distanceShort, distanceTip, travelOf } from '../lib/matches.ts';
import { missingOnCard } from '../lib/requirements.ts';
import { placeText, workTags } from '../lib/workTags.ts';

/** How far and how long, in words: the km, then one time (by bus when shown, else by car, else by bike), each with where it comes from */
export function wayThere(m: Match, profile: Profile): { key: string; text: string; tip: string }[] {
  const t = travelOf(m, profile);
  // The district the posting names, else its town
  const centre = m.workArea ?? m.location?.split(/[,(]/)[0]?.trim() ?? 'quel paese';
  const about = m.busApprox ? 'circa ' : '';
  return [
    ...(t.km !== null ? [{ key: 'km', text: distanceShort(t.km, m), tip: distanceTip(t.km, m) }] : []),
    ...(t.bus && m.busWalk ? [{
      key: 'bus', text: `${about}${m.busMinutes} min a piedi`,
      tip: `A piedi da casa ${m.busApprox ? `al centro di ${centre}` : 'alla sede'}: con i mezzi pubblici non si fa prima. Il percorso è in «Come arrivare».`,
    }] : t.bus ? [{
      key: 'bus', text: `${about}${m.busMinutes} min con i mezzi`,
      tip: m.busApprox
        ? `Con i mezzi pubblici fino al centro di ${centre}, con l'orario di lavoro abituale: l'annuncio non dice l'indirizzo, quindi è una stima.`
        : "Con i mezzi pubblici, da casa alla sede con l'orario di lavoro abituale. Il percorso è in «Come arrivare».",
    }] : t.car !== null ? [{
      key: 'car', text: `circa ${t.car} min in auto`,
      tip: "Stima in auto dalla distanza in linea d'aria, traffico e parcheggio esclusi: controlla sulla mappa.",
    }] : t.bike !== null ? [{
      key: 'bike', text: `circa ${t.bike} min in bici`, tip: "Stima in bici dalla distanza in linea d'aria: controlla il percorso sulla mappa.",
    }] : []),
  ];
}

/**
 * How the job is done (#212) and a must that «Cosa hai» lacks (#265), as chips on a row of their own: the same in the list
 * and in the open posting, where `tips` explains each. The tooltip goes around the chip, which cuts what is inside it
 */
export function TagRow({ m, profile, tips = false }: { m: Match; profile: Profile; tips?: boolean }) {
  const missing = missingOnCard(m.asked, profile);
  const tags = [...workTags(m), ...(missing ? [{ key: 'missing', text: missing.short, tip: missing.tip }] : [])];
  if (!tags.length) return null;
  return (
    <Stack direction="row" wrap columnGap="s" rowGap="s" hPadding={[0, 0]} minWidth="0" render={<ul />} className="work-chips">
      {tags.map((t) => {
        const chip = (
          <Chip variant={t.key === 'missing' ? 'yellow' : 'outline'} render={<span />} className="work-chip">{t.text}</Chip>
        );
        return <li key={t.key}>{tips ? <Tip text={t.tip} className="work-tag">{chip}</Tip> : chip}</li>;
      })}
    </Stack>
  );
}

/** Who hires and where, in the list: words only, as the whole card opens the posting */
export function WhoWhereLine({ m, profile }: { m: Match; profile: Profile }) {
  const { who, via } = cardCompany(m);
  const parts = [who, via, placeText(m.location, workTags(m)), ...wayThere(m, profile).map((w) => w.text)].filter(Boolean);
  return (
    <>
      {parts.length > 0 && <p className="card-facts dots">{parts.map((p, i) => <span key={i}>{p}</span>)}</p>}
      <TagRow m={m} profile={profile} />
    </>
  );
}

/**
 * Who hires and where, in the open posting: the employer with who it is, who publishes for it (#232), the place on the
 * map
 */
export function WhoWhere({ m, profile }: { m: Match; profile: Profile }) {
  const { who, via, about: said } = cardCompany(m);
  const about = m.employer && m.companyAbout ? clipWords(m.companyAbout, 80) : null;
  // A publisher that may not keep the name quiet: what to ask, in the tooltip and, for screen readers, in the line
  const unnamed = m.trust !== null && trustLevelOf({ trust: m.trust, anonymous: m.anonymous }) === 'unnamed';
  const ask = unnamed && !m.employer ? `${ASK_EMPLOYER.charAt(0).toUpperCase()}${ASK_EMPLOYER.slice(1)}.` : null;
  const whoTip = about ?? ([said && `L'annuncio dice: «${said}».`, ask].filter(Boolean).join(' ') || null);
  const whoText = <>{who}{ask && <span className="sr-only">: {ASK_EMPLOYER}</span>}</>;
  const place = placeText(m.location, workTags(m));
  const maps = jobMapsUrl(m);
  const parts = [
    who && (whoTip ? <Tip className="underlined" text={whoTip}>{whoText}</Tip> : whoText),
    via && (
      <Tip className="underlined" text={isAgencyPublisher(m.publisher)
        ? agencyHint(m.employer)
        : m.employer
          ? `Annuncio pubblicato da ${m.publisher} per conto di ${m.employer}.`
          : `L'annuncio non dice il nome dell'azienda: lo pubblica ${m.publisher} (agenzia o sito di annunci) per suo conto.`}>
        <span className="via">{via}</span>
      </Tip>
    ),
    place && (maps ? <a href={maps} target="_blank" rel="noreferrer" title="Apri in Google Maps">{place}</a> : place),
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <p className="card-facts">
      {parts.map((p, i) => <span key={i}>{i > 0 && <span className="sep" aria-hidden="true"> · </span>}{p}</span>)}
    </p>
  );
}
