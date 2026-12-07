/**
 * Print one part of the page alone («Stampa» of «Preparati al colloquio», the CV's «Stampa o salva in PDF»): everything
 * else is hidden while printing (app.css, «print-one»); the browser's print window can save it as a PDF
 */
export function printOnly(el: HTMLElement | null): void {
  if (!el) return;
  const done = () => {
    document.body.classList.remove('print-one');
    el.classList.remove('print-this');
    window.removeEventListener('afterprint', done);
  };
  document.body.classList.add('print-one');
  el.classList.add('print-this');
  window.addEventListener('afterprint', done);
  window.print();
}
