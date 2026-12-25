import { parentPort, workerData } from 'node:worker_threads';
import { extractImages, getResolvedPDFJS } from 'unpdf';

// pdf.ts's reader, in a thread of its own: pdf.js reads a PDF here, and pdf.ts stops this thread when it takes too
// long or too much memory, so the server goes on answering. Gets the PDF's bytes and what is wanted from them.

/** A picture's points, four bytes each (red, green, blue, opacity) */
export interface PdfPicture { width: number; height: number; rgba: Uint8Array }
export interface PdfAnswer { text?: string; pictures?: PdfPicture[]; error?: string }

/** Pages read: a CV has a few; only its beginning reaches the AI */
const MAX_PAGES = 20;
/** Characters kept, well above what the AI is given (6000) */
const MAX_CHARS = 50_000;
/** Points of the largest picture decoded: a bigger one is skipped */
const MAX_POINTS = 25_000_000;
/** Longest side of a picture given back: the photo kept is no larger (PHOTO in shared/rules.ts) */
const MAX_SIDE = 512;
const MAX_PICTURES = 3;

type Pdf = Awaited<ReturnType<Awaited<ReturnType<typeof getResolvedPDFJS>>['getDocument']>['promise']>;

/** One page's text, its lines kept, then what was typed over it: the fields of a form, text added with a PDF program */
async function pageText(pdf: Pdf, n: number) {
  const page = await pdf.getPage(n);
  const content = await page.getTextContent();
  const text = content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('');
  const typed = (await page.getAnnotations().catch(() => [])).flatMap((a) =>
    (a.subtype === 'FreeText' ? a.contentsObj?.str : a.fieldType !== 'Btn' && a.fieldValue));
  return [text, ...typed].filter(Boolean).join('\n').replace(/\r\n?/g, '\n');
}

async function textOf(pdf: Pdf): Promise<string> {
  const pages: string[] = [];
  let chars = 0;
  let failed = 0;
  // A damaged page loses only itself
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES) && chars < MAX_CHARS; n++) {
    try {
      const text = await pageText(pdf, n);
      pages.push(text);
      chars += text.length;
    } catch {
      failed++;
    }
  }
  if (failed && !pages.length) throw new Error('no page of the PDF could be read');
  // Spaces tidied, lines and one blank line between paragraphs kept (as unpdf's extractText)
  const text = pages.join('\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');
  return text.slice(0, MAX_CHARS);
}

/**
 * Could be a portrait: a shape near a square, and as many colours as a photo has. Measured on real CVs: a portrait has
 * about 200 of these colours and none on more than a quarter of it, a logo about 50 and one on most of it. A wrong
 * guess costs nothing, as no picture is used without a yes.
 */
function maybePortrait({ width, height, rgba }: PdfPicture): boolean {
  const shape = width / height;
  if (Math.min(width, height) < 80 || shape < 0.6 || shape > 1.35) return false;
  const seen = new Map<number, number>();
  let grey = true;
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b] = [rgba[i]! >> 4, rgba[i + 1]! >> 4, rgba[i + 2]! >> 4];
    if (r !== g || g !== b) grey = false;
    const colour = r * 256 + g * 16 + b;
    seen.set(colour, (seen.get(colour) ?? 0) + 1);
  }
  return seen.size >= (grey ? 10 : 100) && Math.max(...seen.values()) <= 0.6 * width * height;
}

/** The picture with its longest side within MAX_SIDE, each point the average of a block */
function shrink(picture: PdfPicture): PdfPicture {
  const step = Math.ceil(Math.max(picture.width, picture.height) / MAX_SIDE);
  // A copy also when it is small enough: what leaves the thread is only the picture
  if (step === 1) return { ...picture, rgba: new Uint8Array(picture.rgba) };
  const [width, height] = [Math.floor(picture.width / step), Math.floor(picture.height / step)];
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
    let sum = 0;
    for (let dy = 0; dy < step; dy++) for (let dx = 0; dx < step; dx++) {
      sum += picture.rgba[((y * step + dy) * picture.width + x * step + dx) * 4 + c]!;
    }
    rgba[(y * width + x) * 4 + c] = Math.round(sum / step ** 2);
  }
  return { width, height, rgba };
}

async function picturesOf(pdf: Pdf): Promise<PdfPicture[]> {
  // One painted twice comes twice, with the same key
  const byKey = new Map<unknown, PdfPicture>();
  for (const { key, width, height, data } of await extractImages(pdf, 1)) {
    if (!byKey.has(key ?? data)) byKey.set(key ?? data, { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  }
  return [...byKey.values()].filter(maybePortrait).slice(0, MAX_PICTURES).map(shrink);
}

const { want, data } = workerData as { want: 'text' | 'pictures'; data: Uint8Array };
const { getDocument } = await getResolvedPDFJS();
// Quiet (no console warnings), without WebAssembly (only some images need it, not the text)
const task = getDocument({
  data, verbosity: 0, useSystemFonts: true, useWasm: false,
  ...(want === 'pictures' && { maxImageSize: MAX_POINTS, isOffscreenCanvasSupported: false, isImageDecoderSupported: false }),
});
try {
  const pdf = await task.promise;
  const answer: PdfAnswer = want === 'text' ? { text: await textOf(pdf) } : { pictures: await picturesOf(pdf) };
  parentPort!.postMessage(answer);
} catch (err) {
  parentPort!.postMessage({ error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) } satisfies PdfAnswer);
} finally {
  await task.destroy();
}
