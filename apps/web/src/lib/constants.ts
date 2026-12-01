import type { SourceId } from '../api.ts';

export const SOURCE_LABEL: Record<SourceId, string> = { adzuna: 'Adzuna', jooble: 'Jooble', linkedin: 'LinkedIn' };

/** Default minimum score in the "Da vedere" list */
export const DEFAULT_MIN_SCORE = 50;

/** Districts of Perugia, west to east */
export const PERUGIA_DISTRICTS = [
  'Perugia', 'Centro storico', 'Elce', 'Montebello', 'Fontivegge', 'Madonna Alta', 'Prepo', 'Ferro di Cavallo',
  'Olmo', 'San Sisto', 'Lacugnano', 'Castel del Piano', 'Pila', "Sant'Andrea delle Fratte", 'San Marco', 'Monteluce',
  'Ponte Felcino', 'Ponte Valleceppi', 'Ponte Pattoli', 'Ponte San Giovanni', 'Collestrada', 'Balanzano',
  'San Martino in Campo', 'Pianello', 'Ripa', 'Casaglia',
];

/** Towns around Perugia */
export const NEARBY_TOWNS = [
  'Corciano', 'Ellera', 'Chiugiana', 'San Mariano', 'Mantignana', 'Taverne', 'Solomeo', 'Capocavallo',
  'Magione', 'Passignano sul Trasimeno', 'Torgiano', 'Deruta', 'Bastia Umbra', 'Assisi', 'Umbertide', 'Marsciano',
];
