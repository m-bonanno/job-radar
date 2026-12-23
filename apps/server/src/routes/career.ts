import type { FastifyInstance } from 'fastify';
import type { ServerRoute } from '../../../../shared/api.ts';
import { cleanCareer, jobName } from '../../../../shared/career.ts';
import { careerFacts, localAi, tellCareer } from '../career.ts';
import { careerOf, cvDocOf, saveCareer } from '../db.ts';
import { getProfile } from '../profiles.ts';

/** «La mia carriera» (#338): the jobs of «Il tuo CV» and the pay written for each */
export function careerRoutes(app: FastifyInstance): void {
  app.get<ServerRoute<'GET /api/profiles/:id/career'>>('/api/profiles/:id/career', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    return { career: careerOf(profile.id), jobs: cvDocOf(profile.id)?.experiences ?? [], localAi: await localAi() };
  });

  app.put<ServerRoute<'PUT /api/profiles/:id/career'>>('/api/profiles/:id/career', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const sent = cleanCareer(req.body);
    // The whole of it is saved: from a page opened before another one saved, the pay written there would be lost
    if (sent.updatedAt !== careerOf(profile.id).updatedAt) {
      return reply.code(409).send({ error: 'Gli stipendi sono cambiati in un\'altra finestra o su un altro dispositivo: ricarica la pagina e riprova.' });
    }
    const names = new Map(cvDocOf(profile.id)?.experiences.map((e) => [e.id, jobName(e)]));
    // The job's name as the CV has it, or the last one it had there: it says whose the pay was
    const pay = sent.pay.map((r) => ({ ...r, jobName: names.get(r.jobId) ?? r.jobName }));
    const career = { ...sent, pay, updatedAt: new Date().toISOString() };
    saveCareer(profile.id, career);
    return { career };
  });

  // «Fatti raccontare la crescita dall'AI»: by the AI at home, whichever one the profile uses. What went wrong isn't said in
  // detail nor logged: it could hold the pay
  app.post<ServerRoute<'POST /api/profiles/:id/career/comment'>>('/api/profiles/:id/career/comment', async (req, reply) => {
    const profile = getProfile(req.params.id);
    if (!profile) return reply.code(404).send({ error: 'Profilo non trovato.' });
    const facts = careerFacts(careerOf(profile.id), cvDocOf(profile.id)?.experiences ?? []);
    if (!facts) return reply.code(400).send({ error: 'Servono almeno due stipendi, il primo di almeno un anno fa.' });
    if (!(await localAi())) return reply.code(503).send({ error: "L'AI di questo computer non è pronta: riprova più tardi." });
    try {
      return { text: await tellCareer(facts) };
    } catch {
      return reply.code(502).send({ error: "L'AI non ha risposto come doveva. Riprova." });
    }
  });
}
