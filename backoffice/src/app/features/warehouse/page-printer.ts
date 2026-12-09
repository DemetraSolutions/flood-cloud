import { Service } from '@angular/core';

/** The print dialog of the browser, behind a service so that a test can watch it. */
@Service()
export class PagePrinter {
  /** Opens the print dialog for the page on screen. */
  print(): void {
    window.print();
  }
}
