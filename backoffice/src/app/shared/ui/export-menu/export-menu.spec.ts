import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ApiError } from '../../../core/api/api-error';
import { I18nService } from '../../../core/i18n/i18n.service';
import { DownloadSpy, spyOnDownloads } from '../../../../testing/documents';
import { ToastService } from '../toast/toast.service';
import { ExportMenu, exportFailureKey } from './export-menu';
import { ExportChoice, ExportFormat, formatChoices } from './export-file';

type Result = { blob: Blob; fileName: string | null };

function failure(status: number, code: 'PAYLOAD_TOO_LARGE' | 'RATE_LIMITED' | 'VALIDATION_ERROR' | 'INTERNAL_ERROR') {
  return new ApiError({ status, code, message: code });
}

function setup(request: (format: ExportFormat) => Promise<Result>, disabled = false, failureText: ((error: unknown) => string) | null = null) {
  const saved = spyOnDownloads();
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(ExportMenu);
  fixture.componentRef.setInput('choices', formatChoices(request, 'report'));
  fixture.componentRef.setInput('disabled', disabled);
  fixture.componentRef.setInput('failureText', failureText);
  fixture.detectChanges();
  return { fixture, saved, toast: TestBed.inject(ToastService) };
}

const root = (fixture: ComponentFixture<ExportMenu>) => fixture.nativeElement as HTMLElement;
const trigger = (fixture: ComponentFixture<ExportMenu>) => root(fixture).querySelector('button')!;
const items = (fixture: ComponentFixture<ExportMenu>) =>
  Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('.entries button'));

function openMenu(fixture: ComponentFixture<ExportMenu>): void {
  trigger(fixture).click();
  fixture.detectChanges();
}

const ok = (fileName: string | null = null): Promise<Result> => Promise.resolve({ blob: new Blob(['x']), fileName });

describe('ExportMenu', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows a closed button and, once open, one entry per format', () => {
    const { fixture } = setup(() => ok());
    expect(trigger(fixture).textContent).toContain('SHARED.EXPORT.LABEL');
    expect(trigger(fixture).getAttribute('aria-expanded')).toBe('false');
    expect(root(fixture).querySelector('.entries')).toBeNull();
    openMenu(fixture);
    expect(trigger(fixture).getAttribute('aria-expanded')).toBe('true');
    expect(items(fixture).map((item) => item.textContent)).toEqual(['SHARED.EXPORT.CSV', 'SHARED.EXPORT.XLSX']);
  });

  it('is disabled while the page has nothing to export', () => {
    expect(trigger(setup(() => ok(), true).fixture).disabled).toBe(true);
  });

  it.each([
    [0, 'csv'],
    [1, 'xlsx'],
  ])('asks for the format of entry %i (%s) and saves it with the name of the server', async (index, format) => {
    const request = vi.fn((_: ExportFormat) => ok(`server.${format}`));
    const { fixture, saved } = setup(request);
    openMenu(fixture);
    items(fixture)[index].click();
    await fixture.whenStable();
    expect(request).toHaveBeenCalledExactlyOnceWith(format);
    expect(saved.names).toEqual([`server.${format}`]);
    expect(root(fixture).querySelector('.entries')).toBeNull();
  });

  it('uses the fallback name when the server proposes none', async () => {
    const { fixture, saved } = setup(() => ok());
    openMenu(fixture);
    items(fixture)[1].click();
    await fixture.whenStable();
    expect(saved.names).toEqual(['report.xlsx']);
  });

  it('is busy while the server works and ignores a second export', async () => {
    let finish!: (value: Result) => void;
    const request = vi.fn(() => new Promise<Result>((resolve) => (finish = resolve)));
    const { fixture, saved } = setup(request);
    openMenu(fixture);
    items(fixture)[0].click();
    fixture.detectChanges();
    expect(trigger(fixture).getAttribute('aria-busy')).toBe('true');
    expect(root(fixture).querySelector('[role="status"]')!.textContent).toBe('SHARED.EXPORT.WORKING');
    // The button is disabled while busy, so the second run is a direct call of the entry.
    const choice = (fixture.componentInstance as unknown as { run(c: ExportChoice): Promise<void> });
    await choice.run(formatChoices(request, 'x')[0]);
    expect(request).toHaveBeenCalledTimes(1);
    finish({ blob: new Blob(['x']), fileName: 'a.csv' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(saved.names).toEqual(['a.csv']);
    expect(trigger(fixture).getAttribute('aria-busy')).toBeNull();
    expect(root(fixture).querySelector('[role="status"]')!.textContent).toBe('');
  });

  it.each([
    [413, 'PAYLOAD_TOO_LARGE', 'SHARED.EXPORT.TOO_MANY_ROWS'],
    [409, 'PAYLOAD_TOO_LARGE', 'SHARED.EXPORT.TOO_MANY_ROWS'],
    [429, 'RATE_LIMITED', 'SHARED.EXPORT.IN_PROGRESS'],
    [422, 'VALIDATION_ERROR', 'SHARED.EXPORT.NOT_VALID'],
  ] as const)('tells a %i failure with a toast and saves nothing', async (status, code, key) => {
    const { fixture, saved, toast } = setup(() => Promise.reject(failure(status, code)));
    openMenu(fixture);
    items(fixture)[0].click();
    await fixture.whenStable();
    expect(toast.toasts().map((item) => [item.kind, item.message])).toEqual([['error', key]]);
    expect(saved.names).toEqual([]);
    expect(trigger(fixture).getAttribute('aria-busy')).toBeNull();
  });

  it('tells any other failure in the central words', async () => {
    const { fixture, toast } = setup(() => Promise.reject(failure(500, 'INTERNAL_ERROR')));
    openMenu(fixture);
    items(fixture)[0].click();
    await fixture.whenStable();
    expect(toast.toasts()).toHaveLength(1);
    expect(toast.toasts()[0].kind).toBe('error');
    expect(toast.toasts()[0].message).not.toContain('SHARED.EXPORT');
  });

  it('tells a failure in the words the page gives', async () => {
    const own = vi.fn(() => 'the words of the page');
    const { fixture, toast } = setup(() => Promise.reject(failure(413, 'PAYLOAD_TOO_LARGE')), false, own);
    openMenu(fixture);
    items(fixture)[0].click();
    await fixture.whenStable();
    expect(own).toHaveBeenCalledOnce();
    expect(toast.toasts().map((item) => item.message)).toEqual(['the words of the page']);
  });

  it('closes on Esc giving the focus back to the button', () => {
    const { fixture } = setup(() => ok());
    openMenu(fixture);
    root(fixture).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(root(fixture).querySelector('.entries')).toBeNull();
    expect(document.activeElement).toBe(trigger(fixture));
  });

  it('ignores Esc when the menu is closed', () => {
    const { fixture } = setup(() => ok());
    root(fixture).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(root(fixture).querySelector('.entries')).toBeNull();
  });

  it('closes when the focus leaves and stays open when it moves inside', () => {
    const { fixture } = setup(() => ok());
    openMenu(fixture);
    root(fixture).dispatchEvent(new FocusEvent('focusout', { relatedTarget: items(fixture)[0], bubbles: true }));
    fixture.detectChanges();
    expect(root(fixture).querySelector('.entries')).not.toBeNull();
    root(fixture).dispatchEvent(new FocusEvent('focusout', { relatedTarget: null, bubbles: true }));
    fixture.detectChanges();
    expect(root(fixture).querySelector('.entries')).toBeNull();
  });
});

describe('exportFailureKey', () => {
  it('has no text of its own for other errors', () => {
    expect(exportFailureKey(new Error('x'))).toBeNull();
    expect(exportFailureKey(failure(500, 'INTERNAL_ERROR'))).toBeNull();
  });
});
