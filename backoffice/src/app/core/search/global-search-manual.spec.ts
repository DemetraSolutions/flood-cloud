import { HttpTestingController } from '@angular/common/http/testing';
import { ApplicationRef, Component, ErrorHandler } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { emulateNativeDialog } from '../../../testing/dialog';
import { searchWorld } from '../../../testing/search';
import { ManualService } from '../../features/manual/manual.service';
import { ManualIndex, ManualSearchCorpus } from '../../features/manual/manual.types';
import { GlobalSearch } from './global-search';
import { SearchLauncher } from './search-launcher';

@Component({ imports: [GlobalSearch], template: '<fc-global-search />' })
class Host {}

const record = (title: string, section?: string, chapter = 'generale') => ({
  chapter,
  chapterTitle: 'Uso generale',
  ...(section === undefined ? {} : { section }),
  title,
  entries: [],
  text: '',
});

const INDEX: ManualIndex = {
  chapters: [
    {
      id: 'generale',
      title: 'Uso generale',
      order: 0,
      entries: [],
      sections: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
        id: `cestino-${n}`,
        title: `Cestino ${n}`,
        level: 2 as const,
        entries: [],
      })),
    },
  ],
};

const CORPUS: ManualSearchCorpus = {
  records: [
    { ...record('Uso generale'), text: 'Il cestino conserva gli elementi eliminati.' },
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => record(`Cestino ${n}`, `cestino-${n}`)),
  ],
};

let fixture: ComponentFixture<Host>;
let root: HTMLElement;
let launcher: SearchLauncher;
let http: HttpTestingController;
let navigate: ReturnType<typeof vi.spyOn>;
let handleError: ReturnType<typeof vi.fn>;

beforeAll(() => emulateNativeDialog());

function setup(): void {
  handleError = vi.fn();
  searchWorld({}, [{ provide: ErrorHandler, useValue: { handleError } }]);
  navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  Element.prototype.scrollIntoView = vi.fn();
  http = TestBed.inject(HttpTestingController);
  launcher = TestBed.inject(SearchLauncher);
  fixture = TestBed.createComponent(Host);
  root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
}

function flush(): void {
  fixture.detectChanges();
  TestBed.tick();
  fixture.detectChanges();
}

async function settle(): Promise<void> {
  await TestBed.inject(ApplicationRef).whenStable();
  flush();
}

/** Opens the panel and answers the two manual files. */
async function openWithManual(): Promise<void> {
  launcher.open();
  flush();
  http.expectOne('/manual/index.json').flush(INDEX);
  http.expectOne('/manual/search.json').flush(CORPUS);
  await settle();
}

const field = () => root.querySelector<HTMLInputElement>('input')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role=option]')];
const groups = () => [...root.querySelectorAll('[role=group]')];
const status = () => root.querySelector('[role=status]')!.textContent!.trim();

function type(text: string): void {
  field().value = text;
  field().dispatchEvent(new Event('input'));
  flush();
}

function press(keyName: string): void {
  field().dispatchEvent(
    new KeyboardEvent('keydown', { key: keyName, cancelable: true, bubbles: true }),
  );
  flush();
}

afterEach(() => {
  http.verify();
  root.remove();
  vi.restoreAllMocks();
});

describe('GlobalSearch, the manual section', () => {
  it('reads the manual only when the panel first opens, and once', async () => {
    setup();
    flush();
    http.expectNone('/manual/search.json');
    await openWithManual();
    launcher.close();
    flush();
    launcher.open();
    flush();
    http.expectNone('/manual/search.json');
  });

  it('shows "Funzioni" (at most 6) then "Manuale" (at most 5) as two groups', async () => {
    setup();
    await openWithManual();
    type('cestino');
    const titles = groups().map((group) =>
      group.querySelector('.group-title')!.textContent!.trim(),
    );
    expect(titles).toEqual(['Funzioni', 'Manuale']);
    const functions = groups()[0].querySelectorAll('[role=option]');
    const manual = groups()[1].querySelectorAll('[role=option]');
    expect(functions.length).toBeGreaterThan(0);
    expect(functions.length).toBeLessThanOrEqual(6);
    expect(manual).toHaveLength(5);
    for (const group of groups()) {
      expect(group.getAttribute('aria-labelledby')).toBe(group.querySelector('.group-title')!.id);
    }
  });

  it('draws a manual result with the book icon, the section title and "Manuale › capitolo"', async () => {
    setup();
    await openWithManual();
    type('cestino 3');
    const option = groups()[groups().length - 1].querySelector('[role=option]')!;
    expect(option.querySelector('.label')?.textContent).toBe('Cestino 3');
    expect(option.querySelector('.parent')?.textContent).toBe('Manuale › Uso generale');
    const icon = option.querySelector('fc-icon svg path')!.getAttribute('d')!;
    expect(icon.startsWith('M5 5a2 2 0 0 1 2-2h12')).toBe(true);
  });

  it('shows a chapter introduction with just "Manuale" as its path', async () => {
    setup();
    await openWithManual();
    type('uso generale');
    const option = groups()[groups().length - 1].querySelector('[role=option]')!;
    expect(option.querySelector('.label')?.textContent).toBe('Uso generale');
    expect(option.querySelector('.parent')?.textContent).toBe('Manuale');
  });

  it('is one sequence for the keyboard across the sections, wrapping around', async () => {
    setup();
    await openWithManual();
    type('cestino');
    const all = options();
    const functions = groups()[0].querySelectorAll('[role=option]').length;
    expect(all.length).toBe(functions + 5);
    expect(new Set(all.map((o) => o.id)).size).toBe(all.length);
    expect(field().getAttribute('aria-activedescendant')).toBe(all[0].id);
    for (let step = 0; step < functions; step++) {
      press('ArrowDown');
    }
    // The next option after the last function is the first of the manual.
    expect(field().getAttribute('aria-activedescendant')).toBe(all[functions].id);
    expect(options()[functions].closest('[role=group]')).toBe(groups()[1]);
    press('ArrowUp');
    expect(field().getAttribute('aria-activedescendant')).toBe(all[functions - 1].id);
    press('ArrowUp');
    for (let step = 0; step < functions - 1; step++) {
      press('ArrowUp');
    }
    expect(field().getAttribute('aria-activedescendant')).toBe(all[all.length - 1].id);
    press('ArrowDown');
    expect(field().getAttribute('aria-activedescendant')).toBe(all[0].id);
  });

  it('counts both sections in the live region', async () => {
    setup();
    await openWithManual();
    type('cestino');
    expect(status()).toBe(`${options().length} risultati`);
    type('cestino 3');
    expect(status()).toMatch(/risultat/);
    expect(options().length).toBeGreaterThan(1);
  });

  it('opens a manual result at its chapter and section, and asks the page to scroll', async () => {
    setup();
    await openWithManual();
    const jump = vi.spyOn(TestBed.inject(ManualService), 'jump');
    type('cestino 3');
    const manualOptions = [
      ...groups()[groups().length - 1].querySelectorAll<HTMLElement>('[role=option]'),
    ];
    manualOptions[0].click();
    flush();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/manual/generale'], {
      queryParams: {},
      fragment: 'cestino-3',
    });
    expect(jump).toHaveBeenCalledTimes(1);
    expect(launcher.isOpen()).toBe(false);
  });

  it('opens a chapter introduction with no fragment', async () => {
    setup();
    await openWithManual();
    const jump = vi.spyOn(TestBed.inject(ManualService), 'jump');
    type('uso generale');
    const manualOptions = [
      ...groups()[groups().length - 1].querySelectorAll<HTMLElement>('[role=option]'),
    ];
    manualOptions.find((o) => o.querySelector('.label')?.textContent === 'Uso generale')!.click();
    flush();
    expect(navigate).toHaveBeenCalledWith(['/manual/generale'], { queryParams: {} });
    expect(jump).toHaveBeenCalledTimes(1);
  });

  it('opens a function without a fragment and without touching the manual', async () => {
    setup();
    await openWithManual();
    const jump = vi.spyOn(TestBed.inject(ManualService), 'jump');
    type('nuovo prodotto');
    press('Enter');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0][1]).not.toHaveProperty('fragment');
    expect(jump).not.toHaveBeenCalled();
  });

  it('shows only the functions while the corpus loads', async () => {
    setup();
    launcher.open();
    flush();
    type('cestino');
    expect(groups().map((g) => g.querySelector('.group-title')!.textContent!.trim())).toEqual([
      'Funzioni',
    ]);
    const before = options().length;
    http.expectOne('/manual/index.json').flush(INDEX);
    http.expectOne('/manual/search.json').flush(CORPUS);
    await settle();
    // The manual joins the list as soon as it is there.
    expect(options().length).toBeGreaterThan(before);
    expect(groups()).toHaveLength(2);
  });

  it('keeps showing the functions, silently, when the corpus fails, and reports it without the query', async () => {
    setup();
    launcher.open();
    flush();
    type('cestino segreto');
    http.expectOne('/manual/index.json').flush(INDEX);
    http.expectOne('/manual/search.json').flush('x', { status: 500, statusText: 'Server Error' });
    await settle();
    type('cestino');
    expect(groups().map((g) => g.querySelector('.group-title')!.textContent!.trim())).toEqual([
      'Funzioni',
    ]);
    expect(root.textContent).not.toMatch(/errore|impossibile|manuale/i);
    expect(handleError).toHaveBeenCalledTimes(1);
    const message = (handleError.mock.calls[0][0] as Error).message;
    expect(message).not.toContain('cestino');
    expect(message).not.toContain('segreto');
  });
});
