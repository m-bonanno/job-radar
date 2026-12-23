/**
 * Print one part of the page alone («Stampa» of «Preparati al colloquio», the CV's «Stampa o salva in PDF»): a copy of
 * it at the end of the page is all that goes on paper (app.css, «print-this»), whatever box, column or sheet it was in;
 * the browser's print window can save it as a PDF
 */
export function printOnly(el: HTMLElement | null): void {
  if (!el) return;
  const copy = el.cloneNode(true) as HTMLElement;
  copy.classList.add('print-this');
  document.body.append(copy);
  window.addEventListener('afterprint', () => copy.remove(), { once: true });
  // The CV's photo is drawn before the sheet is printed
  const images = [...copy.querySelectorAll('img')];
  if (images.length) void Promise.allSettled(images.map((img) => img.decode())).then(() => window.print());
  else window.print();
}
