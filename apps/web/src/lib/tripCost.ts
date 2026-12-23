import { writtenPay } from '../../../../shared/pay.ts';
import { TRIP_COST } from '../../../../shared/rules.ts';
import type { Match, Profile } from '../api.ts';
import { travelOf } from './matches.ts';

/** Working days in a month, at 5 a week: the trips there and back the cost and the hours count */
const DAYS_A_MONTH = (5 * 52) / 12;
/** Roads are about 1.3 times the straight line (as travelMinutes in shared/rules.ts) */
const ROAD = 1.3;
/** The line comes on the card when the trip takes this share of the take-home, or this many hours a month */
const COST_SHARE = 0.08;
const HOURS = 30;

const eur = (n: number) => n.toLocaleString('it-IT', { useGrouping: 'always', maximumFractionDigits: 0 });
const cents = (c: number) => (c / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What is left of the take-home pay once the trip to work is paid for, and the hours it takes (#267) */
export interface LeftOver {
  /** The take-home a month it starts from (the card's net, its middle when a range) */
  net: number;
  /** What getting there costs a month */
  cost: number;
  /** net − cost, rounded to 10 € */
  left: number;
  /** Hours a month spent going and coming back */
  hours: number;
  /** For the card: «circa 1.090 € tolto il viaggio» */
  short: string;
  /** The details' line: «circa 1.090 € al mese: 1.190 € netti meno 100 € di auto» */
  text: string;
  /** How it was worked out, with the assumptions and where to change them */
  detail: string;
  /** The trip changes the picture: shown on the card too, not only in «Tutti i dati» */
  matters: boolean;
}

/** The take-home a month a posting's card shows: the net estimate's middle, else a monthly net figure it writes */
function netOf(m: Match): number | null {
  if (m.pay?.netMonthly) return (m.pay.netMonthly[0] + m.pay.netMonthly[1]) / 2;
  const pay = writtenPay(m);
  return pay?.net === true && pay.period === 'month' ? (pay.min + pay.max) / 2 : null;
}

/**
 * «Quanto ti resta davvero» (#267): the take-home pay less the cost of getting to work, by the way the card shows the
 * trip (the bus when it has a bus time, else the car, else the bike), and the hours it takes, 5 days a week there and
 * back. Null for remote work, without a take-home figure or without a trip to count. Worked out here, from what the
 * posting and the profile already hold: nothing is asked of anyone
 */
export function leftOver(m: Match, profile: Pick<Profile, 'travel' | 'home' | 'location'>): LeftOver | null {
  if (m.workMode === 'remoto') return null;
  const net = netOf(m);
  if (net === null) return null;
  const t = travelOf(m, profile);
  const pass = profile.travel?.busPass ?? TRIP_COST.busPass;
  const perKm = profile.travel?.carCents ?? TRIP_COST.carCents;
  let trip: { minutes: number; cost: number; what: string; how: string } | null = null;
  if (t.bus && m.busMinutes !== null) {
    trip = m.busWalk
      ? { minutes: m.busMinutes, cost: 0, what: 'a piedi', how: 'A piedi non costa niente' }
      : {
        minutes: m.busMinutes, cost: pass, what: 'di abbonamento',
        how: `L'abbonamento del bus o del treno: ${eur(pass)} € al mese${profile.travel?.busPass === undefined ? ' (una cifra media: metti la tua in Profilo → Dove)' : ''}`,
      };
  } else if (t.car !== null && t.km !== null) {
    const km = t.km * ROAD * 2 * DAYS_A_MONTH;
    trip = {
      minutes: t.car, cost: (km * perKm) / 100, what: "d'auto",
      how: `In auto circa ${eur(km)} km di strada al mese, a ${cents(perKm)} € al km tra carburante e usura`
        + `${profile.travel?.carCents === undefined ? ' (una cifra media: metti la tua in Profilo → Dove)' : ''}`,
    };
  } else if (t.bike !== null) {
    trip = { minutes: t.bike, cost: 0, what: 'in bici', how: 'In bici non costa niente' };
  }
  if (!trip) return null;
  const cost = Math.round(trip.cost / 5) * 5;
  const left = Math.round((net - trip.cost) / 10) * 10;
  const hours = Math.round((trip.minutes * 2 * DAYS_A_MONTH) / 60);
  const netText = `${eur(Math.round(net / 10) * 10)} € netti`;
  return {
    net, cost, left, hours,
    short: `circa ${eur(left)} € tolto il viaggio`,
    text: cost > 0 ? `circa ${eur(left)} € al mese: ${netText} meno ${eur(cost)} € ${trip.what}` : `${netText} al mese: il viaggio ${trip.what} non costa`,
    detail: `${trip.how}. Andata e ritorno 5 giorni a settimana, circa ${Math.round(DAYS_A_MONTH)} giorni al mese: `
      + `${hours} ore di viaggio al mese (${trip.minutes} minuti ogni viaggio). Il netto è una stima, come sulla scheda.`,
    matters: trip.cost >= net * COST_SHARE || hours >= HOURS,
  };
}
