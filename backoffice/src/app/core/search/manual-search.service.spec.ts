import { ErrorHandler } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ManualIndex, ManualSearchCorpus } from '../../features/manual/manual.types';
import { searchWorld, SearchWorld } from '../../../testing/search';
import { ManualSearchService } from './manual-search.service';

const INDEX: ManualIndex = {
  chapters: [
    {
      id: 'generale',
      title: 'Uso generale',
      order: 0,
      entries: [],
      sections: [
        { id: 'accesso', title: 'Accesso al sistema', level: 2, entries: [] },
        { id: 'riservata', title: 'Gestione riservata', level: 2, entries: ['trash'] },
        { id: 'dentro-riservata', title: 'Dettaglio riservato', level: 3, entries: [] },
        { id: 'finale', title: 'Sezione finale', level: 2, entries: [] },
      ],
    },
    {
      id: 'cestino',
      title: 'Il cestino',
      order: 1,
      entries: ['trash'],
      sections: [{ id: 'ripristino', title: 'Ripristinare un elemento', level: 2, entries: [] }],
    },
    {
      id: 'figlio',
      title: 'Capitolo figlio',
      order: 2,
      parent: 'cestino',
      entries: [],
      sections: [],
    },
  ],
};

const base = (chapter: string, chapterTitle: string) => ({ chapter, chapterTitle, entries: [] });
const CORPUS: ManualSearchCorpus = {
  records: [
    {
      ...base('generale', 'Uso generale'),
      title: 'Uso generale',
      text: 'Introduzione al sistema gestionale.',
    },
    {
      ...base('generale', 'Uso generale'),
      section: 'accesso',
      title: 'Accesso al sistema',
      text: 'Per entrare nel sistema usa nome utente e password.',
    },
    {
      ...base('generale', 'Uso generale'),
      section: 'riservata',
      title: 'Gestione riservata',
      text: 'Procedura segreta delle eliminazioni definitive.',
    },
    {
      ...base('generale', 'Uso generale'),
      section: 'dentro-riservata',
      title: 'Dettaglio riservato',
      text: 'Passaggio nascosto della procedura.',
    },
    {
      ...base('generale', 'Uso generale'),
      section: 'finale',
      title: 'Sezione finale',
      text: 'Conclusione del capitolo.',
    },
    {
      ...base('cestino', 'Il cestino'),
      title: 'Il cestino',
      text: 'Gli elementi eliminati restano nel cestino.',
    },
    {
      ...base('cestino', 'Il cestino'),
      section: 'ripristino',
      title: 'Ripristinare un elemento',
      text: 'Con Ripristina l’elemento torna dov’era.',
    },
    {
      ...base('figlio', 'Capitolo figlio'),
      title: 'Capitolo figlio',
      text: 'Testo del capitolo figlio.',
    },
  ],
};

let world: SearchWorld;
let http: HttpTestingController;
let service: ManualSearchService;
let handleError: ReturnType<typeof vi.fn>;

function setup(options?: Parameters<typeof searchWorld>[0]) {
  handleError = vi.fn();
  world = searchWorld(options, [{ provide: ErrorHandler, useValue: { handleError } }]);
  http = TestBed.inject(HttpTestingController);
  service = TestBed.inject(ManualSearchService);
}

/** Opens the panel's request and answers both files. */
async function load(
  index: ManualIndex = INDEX,
  corpus: ManualSearchCorpus = CORPUS,
): Promise<void> {
  service.request();
  TestBed.tick();
  http.expectOne('/manual/index.json').flush(index);
  http.expectOne('/manual/search.json').flush(corpus);
  await settle();
}

/** Lets the resources take the answers in. */
async function settle(): Promise<void> {
  await TestBed.inject(ApplicationRef).whenStable();
  TestBed.tick();
}

const titles = (query: string) => service.search(query, 10).map((r) => r.label);

afterEach(() => http.verify());

describe('ManualSearchService', () => {
  it('reads nothing until the first request, and then the corpus only once', async () => {
    setup();
    TestBed.tick();
    http.expectNone('/manual/index.json');
    http.expectNone('/manual/search.json');
    expect(titles('sistema')).toEqual([]);
    service.request();
    service.request();
    TestBed.tick();
    http.expectOne('/manual/index.json').flush(INDEX);
    http.expectOne('/manual/search.json').flush(CORPUS);
    await settle();
    service.request();
    TestBed.tick();
    http.expectNone('/manual/search.json');
    expect(titles('sistema').length).toBeGreaterThan(0);
  });

  it('finds sections by title and by text, with their chapter and fragment', async () => {
    setup();
    await load();
    expect(service.search('accesso', 5)[0]).toEqual({
      label: 'Accesso al sistema',
      parentLabel: 'Uso generale',
      chapter: 'generale',
      section: 'accesso',
    });
    // Words only in the text of a section find it too.
    expect(titles('password')).toEqual(['Accesso al sistema']);
  });

  it('returns the introduction of a chapter as the chapter itself, with no section', async () => {
    setup();
    await load();
    expect(service.search('cestino', 5)[0]).toEqual({ label: 'Il cestino', chapter: 'cestino' });
  });

  it('respects the limit', async () => {
    setup();
    await load();
    expect(service.search('sistema', 1)).toHaveLength(1);
  });

  it('never returns a hidden chapter or section, not even for its exact title or text', async () => {
    setup({ permissions: [] });
    await load();
    // The entry of the hidden parts is not visible to this user.
    expect(world.service.entries().some((entry) => entry.id === 'trash')).toBe(false);
    for (const query of [
      'Il cestino',
      'Ripristinare un elemento',
      'Ripristina l’elemento torna dov’era',
      'Gestione riservata',
      'Procedura segreta delle eliminazioni definitive',
      // The sub-section of a hidden section goes with it.
      'Dettaglio riservato',
      'Passaggio nascosto della procedura',
      // A chapter whose parent is hidden is hidden.
      'Capitolo figlio',
      'Testo del capitolo figlio',
    ]) {
      expect(titles(query), query).toEqual([]);
    }
    // What stays visible is still found, with what follows a hidden section.
    expect(titles('Accesso al sistema')).toEqual(['Accesso al sistema']);
    expect(titles('Sezione finale')).toEqual(['Sezione finale']);
  });

  it('shows the hidden parts as soon as the user can see their entries, and hides them again', async () => {
    setup({ permissions: [] });
    await load();
    expect(titles('Gestione riservata')).toEqual([]);
    world.permissions.set(new Set(['companies:read']));
    TestBed.tick();
    expect(world.service.entries().some((entry) => entry.id === 'trash')).toBe(true);
    expect(titles('Gestione riservata')[0]).toBe('Gestione riservata');
    expect(titles('Dettaglio riservato')[0]).toBe('Dettaglio riservato');
    expect(titles('Capitolo figlio')).toEqual(['Capitolo figlio']);
    world.permissions.set(new Set());
    TestBed.tick();
    expect(titles('Gestione riservata')).toEqual([]);
  });

  it('shows nothing of a chapter that is in the corpus but not in the index', async () => {
    setup();
    await load({ chapters: [] });
    expect(titles('sistema')).toEqual([]);
  });

  it('reports a failed load to the error handler with a fixed message, never the query', async () => {
    setup();
    service.request();
    TestBed.tick();
    http.expectOne('/manual/index.json').flush(INDEX);
    http
      .expectOne('/manual/search.json')
      .flush('boom', { status: 500, statusText: 'Server Error' });
    await settle();
    expect(handleError).toHaveBeenCalledTimes(1);
    const error = handleError.mock.calls[0][0] as Error;
    expect(error.message).toBe('The manual search corpus could not be loaded');
    expect(titles('sistema segreto')).toEqual([]);
    TestBed.tick();
    expect(handleError).toHaveBeenCalledTimes(1);
  });
});
