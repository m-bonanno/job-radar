// The index of Impostazioni: its subjects, each with how it is going in a few words, so it is clear which one to open
// before opening it. No DOM here: tested in Node (apps/web/test).

import { aiState } from '../../../../shared/activity.ts';
import type { Activity, Status } from '../api.ts';
import { plural } from './format.ts';
import { settingsIndex, type SectionId } from './sections.ts';
import { allPaused, failingSources, isOn, sourcesCount } from './statusPage.ts';

export type Subject = 'stato' | SectionId;
export interface SubjectEntry {
  id: Subject;
  label: string;
  /** How it is going, with its dot; none for a choice of taste (Aspetto) */
  line?: { tone: 'good' | 'mid' | 'bad' | ''; text: string };
}

/**
 * `s`: none until the server answers, and then only the names; `todo`: how many steps still to take Stato lists;
 * `household` and `desktopApp` as in settingsIndex
 */
export function manageIndex(s: Status | undefined, activity: Activity | undefined, todo: number, household: boolean, desktopApp: boolean): SubjectEntry[] {
  const entries: SubjectEntry[] = [{ id: 'stato', label: 'Stato' }, ...settingsIndex(household, desktopApp)];
  if (!s) return entries;
  const ai = aiState((activity ?? s.activity).queue.phase, s.llm.healthy, s.llm.setup);
  const failing = failingSources(s.sources).length;
  const paused = allPaused(s.sources).length;
  const phone = desktopApp ? Boolean(s.desktop?.phone) : s.lanUrls.length > 0;
  const line: Partial<Record<Subject, SubjectEntry['line']>> = {
    stato: s.problems.length ? { tone: 'bad', text: plural(s.problems.length, 'problema', 'problemi') }
      : todo ? { tone: 'mid', text: plural(todo, 'cosa da completare', 'cose da completare') }
        : ai === 'down' ? { tone: 'bad', text: "L'AI non risponde" }
          : failing ? { tone: 'bad', text: plural(failing, 'fonte non funziona', 'fonti non funzionano') }
            : paused ? { tone: 'mid', text: plural(paused, 'fonte in pausa', 'fonti in pausa') } : { tone: 'good', text: 'Tutto funziona' },
    fonti: failing ? { tone: 'bad', text: plural(failing, 'non funziona', 'non funzionano') }
      : sourcesCount(s.sources) ?? { tone: 'mid', text: s.sources.some(isOn) ? '1 accesa, ma non cerca' : 'Nessuna accesa' },
    modello: ai === 'setup' ? { tone: 'mid', text: 'Da installare' } : ai === 'off' ? { tone: '', text: 'Spenta' } : ai === 'down' ? { tone: 'bad', text: 'Non risponde' } : { tone: 'good', text: 'Pronto' },
    'ai-internet': s.cloudAi.length ? { tone: 'good', text: `Per ${plural(s.cloudAi.length, 'profilo', 'profili')}` } : { tone: '', text: 'Non usata' },
    telegram: s.telegram.token ? { tone: 'good', text: 'Bot collegato' } : { tone: '', text: 'Non collegato' },
    aziende: { tone: '', text: s.usage.brave ? 'Con Brave Search' : 'Sito e Wikipedia' },
    autobus: s.transit.ended ? { tone: 'mid', text: 'Da aggiornare' } : s.transit.available ? { tone: 'good', text: 'Orari pronti' } : { tone: '', text: 'Nessun orario' },
    telefono: phone ? { tone: 'good', text: 'Aperto sul Wi-Fi di casa' } : { tone: '', text: 'Solo questo computer' },
  };
  return entries.map((e) => ({ ...e, line: line[e.id] }));
}
