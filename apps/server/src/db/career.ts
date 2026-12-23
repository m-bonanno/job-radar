import { emptyCareer } from '../../../../shared/career.ts';
import type { Career } from '../../../../shared/types.ts';
import { db } from './connection.ts';

// The pay of «La mia carriera» (#338). Only the page's route and the local AI's comment read it: never what goes to an AI
// on the internet, the CSV or Telegram

export function careerOf(profileId: string): Career {
  const row = db.prepare('SELECT doc FROM career WHERE profile_id = ?').get(profileId) as { doc: string } | undefined;
  return row ? (JSON.parse(row.doc) as Career) : emptyCareer();
}

export function saveCareer(profileId: string, career: Career): void {
  db.prepare(
    `INSERT INTO career (profile_id, doc, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (profile_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`,
  ).run(profileId, JSON.stringify(career), career.updatedAt);
}
