import { deflateSync } from 'node:zlib';

// PDFs for the tests, written in the PDF format by hand: invented text, no program or file needed.

/** A PDF string's special characters, escaped */
const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

/** The file around numbered objects (from 1, the catalog first): offsets, cross-reference table, trailer */
function file(objs: string[]): Uint8Array {
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let n = 1; n < objs.length; n++) {
    offsets[n] = Buffer.byteLength(out, 'latin1');
    out += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
    + offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
    + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

const stream = (content: string, dict = '') => `<< ${dict}/Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;

/**
 * A PDF with one page per entry: its lines in Helvetica (latin-1: Italian accents work, ’ and € don't), a drawing
 * without text, or a damaged page (its object isn't a page)
 */
export function makePdf(pages: (string[] | 'drawing' | 'damaged')[]): Uint8Array {
  const objs: string[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pages.forEach((lines, i) => {
    const content = lines === 'drawing' || lines === 'damaged'
      ? '0 0 m 200 200 l S'
      : `BT /F1 12 Tf 14 TL 72 720 Td ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
    objs[4 + i * 2] = lines === 'damaged'
      ? '(not a page)'
      : `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = stream(content);
  });
  return file(objs);
}

/** A one-page form, filled in: `labels` on the page, `answers` in its text fields, `note` typed over it with a PDF program */
export function makeFormPdf(labels: string[], answers: string[], note: string): Uint8Array {
  const at = (i: number) => `/Rect [220 ${700 - i * 20} 500 ${718 - i * 20}] /DA (/F1 12 Tf 0 g) /P 3 0 R`;
  const ids = answers.map((_, i) => `${6 + i} 0 R`).join(' ');
  return file([
    '',
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${ids}] /DR << /Font << /F1 5 0 R >> >> >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R /Annots [${ids} ${6 + answers.length} 0 R] >>`,
    stream(`BT /F1 12 Tf 20 TL 72 704 Td ${labels.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ...answers.map((a, i) => `<< /Type /Annot /Subtype /Widget /FT /Tx /Ff 4096 /T (campo${i}) /V (${esc(a)}) ${at(i)} >>`),
    `<< /Type /Annot /Subtype /FreeText /Contents (${esc(note)}) ${at(answers.length)} >>`,
  ]);
}

/**
 * A one-page PDF as CV editors write them: a Type0 font (Identity-H, two bytes a character) with a ToUnicode map,
 * so any character works (’, €, «»). No font program: the text is read, not drawn.
 */
export function makeUnicodePdf(lines: string[]): Uint8Array {
  const chars = [...new Set(lines.join(''))];
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');
  const code = (c: string) => hex(chars.indexOf(c) + 1);
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def',
    '1 begincodespacerange <0000> <FFFF> endcodespacerange',
    `${chars.length} beginbfchar`,
    // Characters of the basic plane only (one UTF-16 unit each): enough for Italian text
    ...chars.map((c) => `<${code(c)}> <${hex(c.codePointAt(0)!)}>`),
    'endbfchar endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n');
  const content = `BT /F1 12 Tf 14 TL 72 720 Td ${lines.map((l) => `<${[...l].map(code).join('')}> Tj T*`).join(' ')} ET`;
  return file([
    '',
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    stream(content),
    '<< /Type /Font /Subtype /Type0 /BaseFont /CvFont /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 8 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /CvFont /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 7 0 R /CIDToGIDMap /Identity >>',
    '<< /Type /FontDescriptor /FontName /CvFont /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >>',
    stream(cmap),
  ]);
}

/**
 * A small PDF that keeps a reader busy: forms drawing the form below them ten times, `depth` levels down, with a word
 * at the bottom (10^depth words to read). How long it takes grows with how it is built, not with its size.
 */
export function makeBusyPdf(depth: number): Uint8Array {
  const objs: string[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /X ${6 + depth} 0 R >> >> /Contents 4 0 R >>`;
  objs[4] = stream('/X Do');
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  // Form 0 (object 6): the word; form k (object 6 + k): form k - 1 ten times
  objs[6] = stream('BT /F1 12 Tf 72 720 Td (parola) Tj ET', '/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> ');
  for (let k = 1; k <= depth; k++) {
    objs[6 + k] = stream(Array(10).fill('/X Do').join(' '), `/Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /XObject << /X ${5 + k} 0 R >> >> `);
  }
  return file(objs);
}

/**
 * A small PDF whose font program inflates to `mb` MB of zeros: pdf.js decodes it outside its JavaScript memory (an
 * inflate bomb, 64 MB in about 64 KB)
 */
export function makeInflatePdf(mb: number): Uint8Array {
  const font = deflateSync(Buffer.alloc(mb * 2 ** 20), { level: 9 }).toString('latin1');
  const content = 'BT /F1 12 Tf 72 720 Td (Alex Rossi) Tj ET';
  return file([
    '',
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    stream(content),
    '<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+Prova /FirstChar 32 /LastChar 126 /Widths [] /Encoding /WinAnsiEncoding /FontDescriptor 6 0 R >>',
    '<< /Type /FontDescriptor /FontName /ABCDEF+Prova /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 /FontFile3 7 0 R >>',
    stream(font, '/Subtype /Type1C /Filter /FlateDecode '),
  ]);
}

/** A one-page PDF with pictures, each painted by `paint(x, y)` (red, green, blue) and drawn once per `times` */
export function makePicturePdf(pictures: { width: number; height: number; paint: (x: number, y: number) => [number, number, number]; times?: number }[]): Uint8Array {
  const objs = [
    '',
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << ${pictures.map((_, i) => `/I${i} ${5 + i} 0 R`).join(' ')} >> >> /Contents 4 0 R >>`,
    stream(pictures.flatMap((p, i) => Array(p.times ?? 1).fill(`q 100 0 0 100 72 600 cm /I${i} Do Q`)).join('\n')),
  ];
  for (const { width, height, paint } of pictures) {
    const points = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) points.set(paint(x, y), (y * width + x) * 3);
    objs.push(stream(deflateSync(points).toString('latin1'),
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode `));
  }
  return file(objs);
}

/** Paint for makePicturePdf as varied as a photo: a gradient with noise (the same at every run) */
export const likeAPhoto = (x: number, y: number): [number, number, number] => {
  const noise = (x * 7919 + y * 104729) % 61;
  return [(x + noise) % 256, (y + noise) % 256, (x + y + noise) % 256];
};
