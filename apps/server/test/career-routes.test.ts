import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { cleanCv, emptyCv } from '../../../shared/cv.ts';
import type { Career, CvDoc, CvExperience, PayRow } from '../../../shared/types.ts';

// «La mia carriera» (#338): the pay kept apart from the CV and the profile, and in nothing Job Radar writes, sends or logs.
// Every AI is a fake: no request leaves the test. Invented data only.
process.env.PORT = '4317';
process.env.AUTH_MODE = 'none';

const { buildApp } = await import('../src/app.ts');
const { cvDocFromCv, cvForJob } = await import('../src/cvDoc.ts');
const db = await import('../src/db.ts');
const { deepseek } = await import('../src/deepseek.ts');
const { matchesCsv } = await import('../src/export.ts');
const { writeInterviewPrep } = await import('../src/interview.ts');
const { writeLetter } = await import('../src/letter.ts');
const { jobMessage } = await import('../src/messages.ts');
const { addCv, createProfile } = await import('../src/profiles.ts');
const { scoreJob, withProfileLlm } = await import('../src/scorer.ts');
const { seal } = await import('../src/secretBox.ts');
const { makePdf } = await import('./pdfs.ts');

const app = await buildApp();
await app.ready();
const [realFetch, realDeepSeek, realLog] = [globalThis.fetch, deepseek.fetch, console.log];
after(async () => {
  [globalThis.fetch, deepseek.fetch, console.log] = [realFetch, realDeepSeek, realLog];
  await app.close();
});
const call = async <T>(method: 'GET' | 'PUT', url: string, body?: object): Promise<T> => {
  const r = await app.inject({ method, url, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, ...(body && { payload: body }) });
  assert.equal(r.statusCode, 200, r.body);
  return r.json<T>();
};

const created = createProfile({ name: 'Alex Prova', town: 'Borgo Inventato', queries: ['segretario'] });
assert.ok(typeof created !== 'string');
let profile = created;
const URL_ = `/api/profiles/${profile.id}/career`;
const experience = (id: string, more: Partial<CvExperience> = {}): CvExperience =>
  ({ id, role: 'Segretario/a', employer: 'Studio Prova', place: 'Borgo Inventato', from: 'marzo 2019', to: 'oggi', points: [{ text: 'Agenda' }], ...more });
const cv = (experiences: CvExperience[]): CvDoc => cleanCv({ ...emptyCv('Alex Prova'), experiences });
const pay = (id: string, jobId: string, more: Partial<PayRow> = {}): PayRow =>
  ({ id, jobId, jobName: '', from: '2019-03', gross: 22_000, net: null, hours: 40, ...more });

describe('the pay of a career', () => {
  it('is empty at first, then comes back as it was written, each with the name of its job', async () => {
    assert.deepEqual(await call('GET', URL_), { career: { pay: [], group: null, age: null, updatedAt: '' }, jobs: [] });
    db.saveCvDoc(profile.id, cv([experience('exp-1'), experience('exp-2', { employer: 'Bar Prova', role: 'Barista', from: '2015', to: '2018', hidden: true })]));
    const sent = { pay: [pay('a', 'exp-1'), pay('b', 'exp-2', { gross: null, net: { monthly: 1100, payments: 14 }, hours: 30 }), pay('c', 'exp-1', { gross: 5 })], group: 'OC4', age: null };
    const { career } = await call<{ career: Career }>('PUT', URL_, sent);
    assert.deepEqual(career.pay.map((r) => [r.id, r.jobName, r.gross, r.net?.monthly ?? null, r.hours]), [
      ['a', 'Segretario/a · Studio Prova', 22_000, null, 40], ['b', 'Barista · Bar Prova', null, 1100, 30],
    ]);
    const read = await call<{ career: Career; jobs: CvExperience[] }>('GET', URL_);
    assert.deepEqual(read.career, career);
    // Those hidden in the CV too: they were jobs all the same
    assert.deepEqual(read.jobs.map((j) => j.id), ['exp-1', 'exp-2']);
  });

  it('keeps the name of a job that is gone from the CV', async () => {
    db.saveCvDoc(profile.id, cv([experience('exp-1', { role: 'Impiegato/a' })]));
    const { career } = await call<{ career: Career }>('GET', URL_);
    const again = await call<{ career: Career }>('PUT', URL_, career);
    assert.deepEqual(again.career.pay.map((r) => r.jobName), ['Impiegato/a · Studio Prova', 'Barista · Bar Prova']);
  });

  it('is not lost to a page opened before another one saved', async () => {
    const { career: old } = await call<{ career: Career }>('GET', URL_);
    await new Promise((done) => setTimeout(done, 2));
    const { career } = await call<{ career: Career }>('PUT', URL_, { ...old, pay: [...old.pay, pay('late', 'exp-1', { from: '2023-01' })] });
    const r = await app.inject({ method: 'PUT', url: URL_, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' }, payload: { ...old, age: 'Y30-49' } });
    assert.equal(r.statusCode, 409);
    assert.match(r.json<{ error: string }>().error, /ricarica la pagina e riprova/);
    assert.deepEqual((await call<{ career: Career }>('GET', URL_)).career, career);
  });
});

/** The answer of every AI of the test: the fields of a CV, or something for each of the other questions below */
function reply(body: unknown): Response {
  const line = { role: '', employer: '', place: '', from: '', to: '', points: [] };
  const answer = String(body).includes('You copy a CV into fields') ? {
    headline: '', email: '', phone: '', town: '', summary: '', education: [], languages: [], certificates: [], availability: '',
    experiences: [{ ...line, role: 'Segretaria', employer: 'STUDIO PROVA SRL', from: '03/2019', to: 'in corso' }, { ...line, role: 'Barista', employer: 'Bar Nuovo', from: '2012', to: '2013' }],
  } : {
    experiences: ['exp-1'], points: {}, subject: 'Candidatura', email: 'Buongiorno.', message: 'Buongiorno.', questions: [{ question: 'Come va?', hint: 'Bene.' }],
    toAsk: ['Orari?'],
  };
  return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }], usage: {} }), { status: 200 });
}

describe('what is written, sent and logged', () => {
  it('never holds the pay: the CV, the letter, the interview, the CSV, the alerts, the log, the requests to any AI', async () => {
    const seen: string[] = [];
    const asked = { local: 0, cloud: 0 };
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith('/api/version')) return new Response('', { status: 404 });
      asked.local++;
      seen.push(`${String(url)} ${String(init?.body)}`);
      return reply(init?.body);
    }) as typeof fetch;
    deepseek.fetch = async (url, init) => {
      asked.cloud++;
      seen.push(`${url} ${String(init.body)}`);
      return reply(init.body);
    };
    console.log = (...args: unknown[]) => void seen.push(args.join(' '));

    const data = Buffer.from(makePdf([['Alex Prova', 'Segretaria allo Studio Prova dal 2019: agenda, telefono e accoglienza']])).toString('base64');
    const added = addCv(profile, { fileName: 'cv.pdf', data });
    assert.ok(typeof added !== 'string', String(added));
    profile = added;
    db.saveCvDoc(profile.id, cv([experience('exp-1')]));
    const secret = [pay('a', 'exp-1', { gross: 43_217 }), pay('b', 'exp-1', { gross: null, net: { monthly: 2389, payments: 13 }, from: '2021-03' })];
    const saved = await call<{ career: Career }>('PUT', URL_, { pay: secret, group: null, age: null, updatedAt: db.careerOf(profile.id).updatedAt });
    assert.deepEqual(saved.career.pay.map((r) => r.gross ?? r.net?.monthly), [43_217, 2389]);

    const { row: job } = db.upsertJob({ source: 'freehire', sourceId: 'x1', title: 'Segretario/a', company: 'Altro Studio', location: 'Rho', description: 'Agenda e telefono, tempo pieno.', url: 'https://example.com/x1' });
    db.createMatch(job.id, profile.id, 'segretario', null);
    const everything = async () => {
      const doc = db.cvDocOf(profile.id)!;
      const made = [await cvForJob(doc, job), await cvDocFromCv(profile, doc), await writeLetter(job, profile), await writeInterviewPrep(job, profile)];
      // Only what it is asked matters here: the answer isn't a score
      await scoreJob(job, profile, '', '').catch(() => {});
      seen.push(JSON.stringify(made), JSON.stringify(doc), JSON.stringify(profile));
    };
    await everything();
    db.saveProfileAi(profile.id, 'deepseek', 'deepseek-flash', { sealed: seal(`sk-${'d'.repeat(28)}Wxyz`), hint: 'Wxyz' });
    await withProfileLlm(profile.id, { priority: 'user' }, everything);
    const match = db.listMatches(profile.id)[0]!;
    seen.push(jobMessage(match, profile), matchesCsv([match], ['new']), JSON.stringify(match));

    assert.ok(asked.local >= 5 && asked.cloud >= 5, JSON.stringify(asked));
    const all = seen.join('\n');
    assert.match(all, /Studio Prova/);
    assert.doesNotMatch(all, /43[.,\s]?217|2[.,\s]?389/);
  });

  it('keeps a job\'s id when the CV is read again, so its pay stays with it', async () => {
    const doc = db.cvDocOf(profile.id)!;
    const again = await cvDocFromCv(profile, doc);
    assert.equal(again.experiences[0]!.id, 'exp-1');
    assert.match(again.experiences[1]!.id, /^exp-[a-z0-9]{6}$/);
  });
});
