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

/** Who hires and where, in the list: words only, as the whole card opens the posting */
export function WhoWhereLine({ m, profile }: { m: Match; profile: Profile }) {
  const { who, via } = cardCompany(m);
  const tags = workTags(m);
  const missing = missingOnCard(m.asked, profile);
  const parts = [who, via, placeText(m.location, tags), ...wayThere(m, profile).map((w) => w.text), ...tags.map((t) => t.text)].filter(Boolean);
  if (!parts.length && !missing) return null;
  return (
    <p className="card-facts dots">
      {parts.map((p, i) => <span key={i}>{p}</span>)}
      {missing && <span className="work-tag is-missing">{missing.short}</span>}
    </p>
  );
}

/**
 * Who hires and where, in the open posting: the employer with who it is, who publishes for it (#232), the place on the
 * map, how the job is done (#212), a must that «Cosa hai» lacks (#265)
 */
export function WhoWhere({ m, profile }: { m: Match; profile: Profile }) {
  const { who, via, about: said } = cardCompany(m);
  const about = m.employer && m.companyAbout ? clipWords(m.companyAbout, 80) : null;
  // A publisher that may not keep the name quiet: what to ask, in the tooltip and, for screen readers, in the line
  const unnamed = m.trust !== null && trustLevelOf({ trust: m.trust, anonymous: m.anonymous }) === 'unnamed';
  const ask = unnamed && !m.employer ? `${ASK_EMPLOYER.charAt(0).toUpperCase()}${ASK_EMPLOYER.slice(1)}.` : null;
  const whoTip = about ?? ([said && `L'annuncio dice: «${said}».`, ask].filter(Boolean).join(' ') || null);
  const whoText = <>{who}{ask && <span className="sr-only">: {ASK_EMPLOYER}</span>}</>;
  const tags = workTags(m);
  const missing = missingOnCard(m.asked, profile);
  const place = placeText(m.location, tags);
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
  if (!parts.length && !tags.length && !missing) return null;
  return (
    <p className="card-facts">
      {parts.map((p, i) => <span key={i}>{i > 0 && <span className="sep" aria-hidden="true"> · </span>}{p}</span>)}
      {tags.map((t) => <Tip key={t.key} text={t.tip} className="work-tag">{t.text}</Tip>)}
      {missing && <Tip text={missing.tip} className="work-tag is-missing">{missing.short}</Tip>}
    </p>
  );
}
