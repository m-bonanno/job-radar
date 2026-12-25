import { text as whole } from 'node:stream/consumers';
import { Worker } from 'node:worker_threads';
import type { CompanyInfo } from '../../../shared/types.ts';
import { loadPage } from './net.ts';
import { siteAddresses } from './site.ts';
import { offerState, parseListing, parseOffer } from './sources/cliclavoro-map.ts';
import { parsePosting, parseSearch } from './sources/linkedin-map.ts';
import { readJobPage } from './sources/page.ts';
import { fewMarks } from './text.ts';

// pages.ts's reader, in a process of its own: a page and what is wanted from it come in, plain data goes out, and
// pages.ts stops it when it takes too long or too much memory, so the server goes on answering. It has no database and
// no settings: never import config.ts or db.ts here, nor a module that does.

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** What an employer's home page says of it (about.ts) */
function site(html: string): Omit<NonNullable<CompanyInfo['site']>, 'url'> {
  const $ = loadPage(html);
  const meta = (name: string) => $(`meta[name="${name}"], meta[property="${name}"]`).attr('content')?.trim();
  $('script, style, noscript, svg, iframe').remove();
  // The address is mostly in the footer, one line per element: read before the footer goes
  $('br').replaceWith('\n');
  $('p, li, div, span, h1, h2, h3, h4, h5, h6, tr, td, address, section, article').append('\n');
  const addresses = siteAddresses($('body').text());
  $('nav, header, footer, form').remove();
  const text = $('main').first().text() || $('body').text();
  return {
    title: clip($('title').first().text().trim(), 160) || undefined,
    description: clip(meta('description') ?? meta('og:description') ?? '', 400) || undefined,
    text: clip(text.replace(/\s+/g, ' ').trim(), 1500) || undefined,
    addresses,
  };
}

/** The text of a posting's own page (workplace.ts) */
function posting(html: string): string {
  const $ = loadPage(html);
  $('script, style, noscript, svg, nav, footer, header').remove();
  // Paragraphs and list items stay on their own lines (the text may become the posting's description)
  $('br').replaceWith('\n');
  $('p, li, div, h1, h2, h3, h4, h5, tr, section, article').append('\n');
  return $('body').text().replace(/[ \t\r\f\v]+/g, ' ').replace(/ *\n[\s]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Brave's results, their HTML as plain text (about.ts) */
function results(found: { title: string; url: string; description?: string }[]): NonNullable<CompanyInfo['web']> {
  const text = (html: string) => loadPage(`<p>${html}</p>`).text();
  return found.map((r) => ({ title: clip(text(r.title), 160), url: r.url, snippet: clip(text(r.description ?? ''), 300) }));
}

const readers = {
  site, posting, results, job: readJobPage,
  cliclavoroListing: parseListing, cliclavoroOffer: parseOffer, cliclavoroState: offerState,
  linkedinSearch: parseSearch, linkedinPosting: parsePosting,
};
export type Readers = typeof readers;

// Once the server is gone nobody stops this process: after the ms pages.ts gave it, it does so by itself (from another
// thread: this one is busy with the page)
new Worker(`setTimeout(() => process.kill(process.pid, 'SIGKILL'), ${Number(process.argv[2])})`, { eval: true }).unref();

const { want, input } = JSON.parse(await whole(process.stdin)) as { want: keyof Readers; input: never };
let reply: { answer?: unknown; error?: string };
try {
  reply = { answer: readers[want](input) };
} catch (err) {
  reply = { error: err instanceof Error ? err.message : String(err) };
}
process.stdout.write(fewMarks(JSON.stringify(reply)));
