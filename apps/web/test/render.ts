import { load, type CheerioAPI } from 'cheerio';
import type { PayNow } from '../../../shared/career.ts';
import type { Match, Profile } from '../../../shared/types.ts';

/** What only screen readers hear: ViraUI's SROnly, and the app's class for the same */
export const HEARD = '[class*="sr-only"]';

/**
 * A posting as the page shows it: its card in the list or, with `open`, the open posting beside it on a wide screen
 * (`phone`: in its sheet). The test registers tsx-loader.ts first. `telegram`: whether «Manda su Telegram» can answer
 */
export async function render(m: Match, profile: Profile, { open = false, phone = false, now = Date.now(), telegram, ...props }: {
  open?: boolean; phone?: boolean; now?: number; isNew?: boolean; noAi?: boolean; today?: PayNow | null; telegram?: { token: boolean; configured: boolean };
} = {}) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('./markup.ts');
  const { JobCard } = await import('../src/jobs/JobCard.tsx');
  const { Posting } = await import('../src/jobs/Posting.tsx');
  const { TelegramContext } = await import('../src/lib/telegramReach.ts');
  const noop = () => undefined;
  const shared = { m, profile, now, isNew: false, onChange: noop, onRated: noop, ...props };
  const el = open ? createElement(Posting, { ...shared, phone, onFollowedUp: noop })
    : createElement(JobCard, { ...shared, open: false, beside: false, onOpen: noop });
  return load(renderToStaticMarkup(telegram ? createElement(TelegramContext.Provider, { value: telegram }, el) : el));
}

/** What the eyes read in a part of it: nothing only for screen readers, and the dots the styles draw (.dots) */
export function seen($: CheerioAPI, selector: string): string {
  const part = $(selector).clone();
  part.find(HEARD).remove();
  part.filter('.dots').add(part.find('.dots')).children(':not(:first-child)').prepend(' · ');
  return part.text();
}

/** A folded part of the open posting by its name («Tutti i dati», «Azienda»): all it holds */
export const part = ($: CheerioAPI, name: string) =>
  $('.posting-body button[aria-expanded]').filter((_, b) => $(b).text().startsWith(name)).parent().next();

/** The title of a folded part (components/Folded.tsx): the button that opens it, and what it hides */
export const folded = ($: CheerioAPI, title: string, within = 'body') => {
  const button = $(within).find('button[aria-expanded]').filter((_, b) => $(b).text() === title);
  return { button, panel: button.next('[hidden]') };
};

/** A field of the page (ViraUI's Textfield and Textarea) by its label: where one types, and what it explains */
export const field = ($: CheerioAPI, label: string, within = 'body') => {
  const name = $(within).find('label').filter((_, l) => $(l).text() === label);
  return { input: $(`[id="${name.attr('for')}"]`), hint: name.nextAll('span').text() };
};

/** Controls under one name (components/Section.tsx, Group) */
export const group = ($: CheerioAPI, label: string, within = 'body') =>
  $(within).find('fieldset').filter((_, f) => $(f).children().first().children().first().text() === label);

/** A box to tick (components/Check.tsx) by its name: the box, and all it says */
export const tick = ($: CheerioAPI, name: string, within = 'body') => {
  const box = $(within).find('[role=checkbox]').filter((_, b) => $(`[id="${$(b).attr('aria-labelledby')}"]`).text() === name);
  return { box, on: box.attr('aria-checked') === 'true', text: box.closest('label').text() };
};

/** A menu of the page (ViraUI's Select, components/Choice.tsx) by its label or name: the button that opens it, and what it says */
export const menu = ($: CheerioAPI, name: string) => {
  const button = $('[role=combobox]').filter((_, b) => $(b).attr('aria-label') === name || $(b).prev('label').text() === name);
  return { button, chosen: button.children().first().text(), hint: button.nextAll('span').text() };
};
