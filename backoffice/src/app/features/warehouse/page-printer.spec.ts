import { TestBed } from '@angular/core/testing';
import { PagePrinter } from './page-printer';

describe('PagePrinter', () => {
  it('opens the print dialog of the browser', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    TestBed.inject(PagePrinter).print();
    expect(print).toHaveBeenCalledOnce();
    print.mockRestore();
  });
});
