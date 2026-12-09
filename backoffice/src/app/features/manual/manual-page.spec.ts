import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MANUAL_FILES, MANUAL_INDEX, manualWorld } from '../../../testing/manual';
import { GROUP_ID, WorldOptions } from '../../../testing/search';
import { ManualPage } from './manual-page';

afterEach(() => TestBed.resetTestingModule());

const CA: WorldOptions = { role: 'CA', permissions: ['products:read'] };

interface Opened {
  readonly harness: RouterTestingHarness;
  readonly http: HttpTestingController;
  readonly world: ReturnType<typeof manualWorld>['world'];
  readonly root: HTMLElement;
}

/** Opens the manual at `url`, answers the index and, unless told otherwise, the chapter file. */
async function open(
  url: string,
  options: WorldOptions = {},
  answer: { index?: unknown; chapter?: string } = {},
): Promise<Opened> {
  const { world, http } = manualWorld(options, [
    provideRouter(
      [
        { path: 'manual', component: ManualPage },
        { path: 'manual/:chapterId', component: ManualPage },
      ],
      withComponentInputBinding(),
    ),
  ]);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  (await request(http, '/manual/index.json')).flush(answer.index ?? MANUAL_INDEX);
  const root = harness.fixture.nativeElement as HTMLElement;
  await indexDrawn(harness, root);
  // A pending request keeps the fixture unstable: answer the chapter file first, then settle.
  if (answer.chapter !== undefined) {
    (await request(http, `/manual/${answer.chapter}.json`)).flush(MANUAL_FILES[answer.chapter]);
    await harness.fixture.whenStable();
  }
  return { harness, http, world, root };
}

/** Waits until the page has read the index and drew what it says (the page level skeleton is gone). */
const indexDrawn = (harness: RouterTestingHarness, root: HTMLElement) =>
  vi.waitFor(() => {
    harness.detectChanges();
    expect(root.querySelector('.content > fc-skeleton')).toBeNull();
  });

/** The request for `url`, waiting for the resource to issue it. */
const request = (http: HttpTestingController, url: string) => vi.waitFor(() => http.expectOne(url));

const links = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll<HTMLAnchorElement>(selector)].map((a) => a.getAttribute('href'));
const navTitles = (root: HTMLElement) =>
  [...root.querySelectorAll('#manual-index a')].map((a) => a.textContent?.trim());
const headingIds = (root: HTMLElement) =>
  [...root.querySelectorAll('article h2, article h3, article h4')].map((h) => h.id);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe('ManualPage', () => {
  describe('states', () => {
    it('shows a loading skeleton while the index is read, and no index of chapters yet', async () => {
      const { http } = manualWorld({}, [
        provideRouter([{ path: 'manual', component: ManualPage }], withComponentInputBinding()),
      ]);
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/manual');
      const root = harness.fixture.nativeElement as HTMLElement;
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      expect(root.querySelector('h1')?.textContent).toBe('Manuale');
      expect(root.querySelector('#manual-index')).toBeNull();
      http.expectOne('/manual/index.json');
    });

    it('shows the first chapter at /manual, loading only its file, with title, page contents and no other chapter', async () => {
      const { root, http } = await open('/manual', {}, { chapter: 'intro' });
      expect(root.querySelector('h1')?.textContent).toBe('Introduzione');
      expect(root.querySelector('article')?.textContent).toContain('Apertura del manuale.');
      http.expectNone('/manual/catalog.json');
    });

    it('shows a skeleton under the title while the chapter file is read', async () => {
      const { root, http } = await open('/manual/catalog');
      expect(root.querySelector('article h1')?.textContent).toBe('Catalogo');
      expect(root.querySelector('article fc-skeleton')).not.toBeNull();
      await request(http, '/manual/catalog.json');
    });

    it('offers a retry when the index cannot be read', async () => {
      const { http } = manualWorld({}, [
        provideRouter([{ path: 'manual', component: ManualPage }], withComponentInputBinding()),
      ]);
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/manual');
      (await request(http, '/manual/index.json')).flush('x', {
        status: 500,
        statusText: 'Server Error',
      });
      const root = harness.fixture.nativeElement as HTMLElement;
      await indexDrawn(harness, root);
      expect(root.querySelector('[role=alert]')?.textContent).toContain(
        'Si è verificato un errore',
      );
      expect(root.querySelector('#manual-index')).toBeNull();
      expect(root.querySelector('h1')?.textContent).toBe('Manuale');
      root.querySelector<HTMLButtonElement>('[role=alert] button')!.click();
      (await request(http, '/manual/index.json')).flush(MANUAL_INDEX);
      (await request(http, '/manual/intro.json')).flush(MANUAL_FILES['intro']);
      await harness.fixture.whenStable();
      expect(root.querySelector('[role=alert]')).toBeNull();
      expect(root.querySelector('h1')?.textContent).toBe('Introduzione');
    });

    it('offers a retry when a chapter file cannot be read, keeping the chapter title and index', async () => {
      const { http, harness, root } = await open('/manual/catalog');
      (await request(http, '/manual/catalog.json')).flush('x', {
        status: 500,
        statusText: 'Server Error',
      });
      await harness.fixture.whenStable();
      expect(root.querySelector('article h1')?.textContent).toBe('Catalogo');
      expect(root.querySelector('article [role=alert]')).not.toBeNull();
      expect(navTitles(root)).toContain('Catalogo');
      root.querySelector<HTMLButtonElement>('[role=alert] button')!.click();
      (await request(http, '/manual/catalog.json')).flush(MANUAL_FILES['catalog']);
      await harness.fixture.whenStable();
      expect(root.querySelector('[role=alert]')).toBeNull();
      expect(root.querySelector('article')?.textContent).toContain('Il catalogo.');
    });

    it('shows "not found" when there is no chapter to show', async () => {
      const { root } = await open('/manual', {}, { index: { chapters: [] } });
      expect(root.querySelector('h1')?.textContent).toBe('Manuale');
      expect(root.querySelector('fc-empty-state')?.textContent).toContain('Capitolo non trovato');
      expect(root.querySelector('fc-empty-state a')?.getAttribute('href')).toBe('/manual');
    });
  });

  describe('layout', () => {
    it('lists the chapters as a tree and marks the open one as the current page', async () => {
      const { root } = await open('/manual/catalog-new', {}, { chapter: 'catalog-new' });
      expect(navTitles(root)).toEqual(['Introduzione', 'Catalogo', 'Nuovo prodotto', 'Dealer']);
      expect(links(root, '#manual-index a')).toEqual([
        '/manual/intro',
        '/manual/catalog',
        '/manual/catalog-new',
        '/manual/dealers',
      ]);
      expect(root.querySelector('#manual-index ul ul a')?.textContent).toBe('Nuovo prodotto');
      const current = [...root.querySelectorAll('#manual-index [aria-current=page]')];
      expect(current.map((a) => a.textContent?.trim())).toEqual(['Nuovo prodotto']);
      expect(root.querySelector('nav#manual-index')?.getAttribute('aria-label')).toBe(
        'Capitoli del manuale',
      );
    });

    it('lists the sections of levels 2 and 3 in "In questa pagina", never the deepest', async () => {
      const { root } = await open('/manual/intro', {}, { chapter: 'intro' });
      const toc = root.querySelector('aside nav') as HTMLElement;
      expect(toc.getAttribute('aria-label')).toBe('In questa pagina');
      expect([...toc.querySelectorAll('a')].map((a) => a.textContent?.trim())).toEqual([
        'Per tutti',
        'Un dettaglio',
        'Solo per i dealer',
        'Dettaglio dei dealer',
        'Dopo i dealer',
      ]);
      expect(links(toc, 'a')[1]).toBe('/manual/intro#general-detail');
      expect(toc.querySelectorAll('li.sub')).toHaveLength(2);
    });

    it('shows no "In questa pagina" for a chapter without sections', async () => {
      const { root } = await open('/manual/dealers', {}, { chapter: 'dealers' });
      expect(root.querySelector('aside')).toBeNull();
    });

    it('draws headings with an id and an anchor, and links the previous and next chapters in reading order', async () => {
      const { root } = await open('/manual/catalog', {}, { chapter: 'catalog' });
      expect(headingIds(root)).toEqual(['list']);
      const pager = root.querySelector('nav.pager') as HTMLElement;
      expect(links(pager, 'a')).toEqual(['/manual/intro', '/manual/catalog-new']);
      expect(pager.querySelector('.previous')?.textContent).toContain('Precedente');
      expect(pager.querySelector('.next')?.textContent).toContain('Nuovo prodotto');
    });

    it('has no previous link on the first chapter and no next link on the last', async () => {
      const first = await open('/manual/intro', {}, { chapter: 'intro' });
      expect(links(first.root, 'nav.pager a')).toEqual(['/manual/catalog']);
      TestBed.resetTestingModule();
      const last = await open('/manual/dealers', {}, { chapter: 'dealers' });
      expect(links(last.root, 'nav.pager a')).toEqual(['/manual/catalog-new']);
    });

    it('opens and closes the chapter index with its toggle (small screens), and closes it when a chapter opens', async () => {
      const { root, harness, http } = await open('/manual/intro', {}, { chapter: 'intro' });
      const toggle = root.querySelector('.index-toggle') as HTMLButtonElement;
      const nav = root.querySelector('#manual-index') as HTMLElement;
      expect(toggle.getAttribute('aria-controls')).toBe('manual-index');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(nav.classList.contains('open')).toBe(false);
      toggle.click();
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(nav.classList.contains('open')).toBe(true);
      toggle.click();
      await harness.fixture.whenStable();
      expect(nav.classList.contains('open')).toBe(false);
      toggle.click();
      await harness.fixture.whenStable();
      await harness.navigateByUrl('/manual/catalog');
      (await request(http, '/manual/catalog.json')).flush(MANUAL_FILES['catalog']);
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    });
  });

  describe('what the user may read', () => {
    it('shows a user without the permissions only the chapters and sections for them', async () => {
      const { root, http } = await open('/manual/intro', CA, { chapter: 'intro' });
      expect(navTitles(root)).toEqual(['Introduzione', 'Catalogo']);
      expect(headingIds(root)).toEqual(['general', 'general-detail', 'deep', 'after']);
      const article = root.querySelector('article')?.textContent as string;
      expect(article).toContain('Testo per tutti.');
      expect(article).not.toContain('SEGRETO');
      const toc = [...root.querySelectorAll('aside a')].map((a) => a.textContent?.trim());
      expect(toc).toEqual(['Per tutti', 'Un dettaglio', 'Dopo i dealer']);
      expect(root.textContent).not.toContain('Solo per i dealer');
      expect(root.textContent).not.toContain('Dettaglio dei dealer');
      http.expectNone('/manual/dealers.json');
    });

    it('turns the links to what the user cannot see into plain text, and keeps the others', async () => {
      const { root } = await open('/manual/intro', CA, { chapter: 'intro' });
      const paragraph = [...root.querySelectorAll('article p')].find((p) =>
        p.textContent?.startsWith('Vedi'),
      ) as HTMLElement;
      expect(links(paragraph, 'a')).toEqual([
        '/manual/intro#general',
        `/groups/${GROUP_ID}/products`,
      ]);
      expect(paragraph.textContent).toBe(
        'Vedi come si crea un prodotto, la parte per i dealer, la parte per tutti e l’elenco dei prodotti o il nuovo prodotto.',
      );
    });

    it('shows everything, with all the links, to a user who can see it all', async () => {
      const { root } = await open('/manual/intro', {}, { chapter: 'intro' });
      expect(navTitles(root)).toHaveLength(4);
      expect(headingIds(root)).toEqual([
        'general',
        'general-detail',
        'deep',
        'admin',
        'admin-detail',
        'after',
      ]);
      const paragraph = [...root.querySelectorAll('article p')].find((p) =>
        p.textContent?.startsWith('Vedi'),
      ) as HTMLElement;
      expect(links(paragraph, 'a')).toEqual([
        '/manual/catalog-new',
        '/manual/intro#admin',
        '/manual/intro#general',
        `/groups/${GROUP_ID}/products`,
        `/groups/${GROUP_ID}/products/new`,
      ]);
    });

    it('answers the same to a chapter that exists but is hidden and to one that does not exist, and never asks for the hidden file', async () => {
      const hidden = await open('/manual/dealers', CA);
      const hiddenHtml = hidden.root.innerHTML;
      expect(hidden.root.querySelector('fc-empty-state')?.textContent).toContain(
        'Capitolo non trovato',
      );
      hidden.http.expectNone('/manual/dealers.json');
      TestBed.resetTestingModule();
      const missing = await open('/manual/dealers-nope', CA);
      missing.http.expectNone('/manual/dealers-nope.json');
      expect(missing.root.innerHTML).toBe(hiddenHtml);
      expect(hiddenHtml).not.toContain('Dealer');
    });

    it('never builds a request from an id that is not in the index', async () => {
      const { http } = await open('/manual/..%2Fv1%2Fusers', {});
      http.expectNone(() => true);
    });

    it('follows a change of permissions without a reload: chapters, sections and links appear and disappear', async () => {
      const { root, world, harness, http } = await open('/manual/intro', CA, {
        chapter: 'intro',
      });
      expect(navTitles(root)).toEqual(['Introduzione', 'Catalogo']);
      world.permissions.set(new Set(['products:read', 'products:update']));
      await harness.fixture.whenStable();
      expect(navTitles(root)).toEqual(['Introduzione', 'Catalogo', 'Nuovo prodotto']);
      expect(links(root, 'article p a')).toContain('/manual/catalog-new');
      world.role.set('PSA');
      world.permissions.set(new Set(['products:read', 'products:update', 'dealers:read']));
      await harness.fixture.whenStable();
      expect(headingIds(root)).toContain('admin');
      // The section appeared with no new request: the file was read once.
      http.expectNone('/manual/intro.json');
      world.role.set('CA');
      world.permissions.set(new Set(['products:read']));
      await harness.fixture.whenStable();
      expect(headingIds(root)).not.toContain('admin');
      expect(navTitles(root)).toEqual(['Introduzione', 'Catalogo']);
    });

    it('turns the open chapter into "not found" when the user loses the right to read it', async () => {
      const { root, world, harness } = await open(
        '/manual/catalog-new',
        { role: 'CA', permissions: ['products:read', 'products:update'] },
        { chapter: 'catalog-new' },
      );
      expect(root.querySelector('article h1')?.textContent).toBe('Nuovo prodotto');
      world.permissions.set(new Set(['products:read']));
      await harness.fixture.whenStable();
      expect(root.querySelector('article')).toBeNull();
      expect(root.querySelector('fc-empty-state')).not.toBeNull();
      expect(root.textContent).not.toContain('Nuovo prodotto');
    });

    it('shows the steps marked with a condition of the manual only to who meets it, and never links to it', async () => {
      const chapter = {
        id: 'users',
        title: 'Utenti',
        entries: ['users'],
        blocks: [
          {
            type: 'heading' as const,
            level: 2 as const,
            id: 'list',
            entries: [],
            inlines: [{ type: 'text' as const, text: 'Elenco' }],
          },
          {
            type: 'paragraph' as const,
            inlines: [
              {
                type: 'link' as const,
                target: { kind: 'entry' as const, entry: 'users-update' },
                children: [{ type: 'text' as const, text: 'Modifica' }],
              },
            ],
          },
          {
            type: 'heading' as const,
            level: 2 as const,
            id: 'edit',
            entries: ['users-update'],
            inlines: [{ type: 'text' as const, text: 'Modificare' }],
          },
          {
            type: 'heading' as const,
            level: 3 as const,
            id: 'matrix',
            entries: ['users-permissions'],
            inlines: [{ type: 'text' as const, text: 'Permessi' }],
          },
        ],
      };
      const index = {
        chapters: [
          {
            id: 'users',
            title: 'Utenti',
            order: 0,
            entries: ['users'],
            sections: [
              { id: 'list', title: 'Elenco', level: 2, entries: [] },
              { id: 'edit', title: 'Modificare', level: 2, entries: ['users-update'] },
              { id: 'matrix', title: 'Permessi', level: 3, entries: ['users-permissions'] },
            ],
          },
        ],
      };
      const { root, http, harness, world } = await open(
        '/manual/users',
        { role: 'CA', permissions: ['users:read'] },
        { index },
      );
      (await request(http, '/manual/users.json')).flush(chapter);
      await harness.fixture.whenStable();
      expect(headingIds(root)).toEqual(['list']);
      world.permissions.set(new Set(['users:read', 'users:update']));
      await harness.fixture.whenStable();
      expect(headingIds(root)).toEqual(['list', 'edit', 'matrix']);
      world.managesPermissions.set(false);
      await harness.fixture.whenStable();
      expect(headingIds(root)).toEqual(['list', 'edit']);
      // A condition of the manual is never a destination: the link is drawn as text.
      expect(links(root, 'article p a')).toEqual([]);
      expect(root.querySelector('article p')?.textContent).toBe('Modifica');
    });

    it('follows the working group in the links to the entries', async () => {
      const { root, world, harness } = await open('/manual/intro', CA, { chapter: 'intro' });
      world.groupId.set('665f1c2e9b1d4a0012ab34ff');
      await harness.fixture.whenStable();
      expect(links(root, 'article p a')).toContain('/groups/665f1c2e9b1d4a0012ab34ff/products');
    });
  });

  describe('sections in the URL', () => {
    it('scrolls to the section of the fragment once the chapter is drawn, and moves the focus to it', async () => {
      const { root } = await open('/manual/intro#after', {}, { chapter: 'intro' });
      const target = root.querySelector('#after') as HTMLElement;
      expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
      const calls = vi.mocked(Element.prototype.scrollIntoView).mock.contexts;
      expect(calls).toContain(target);
      expect(document.activeElement).toBe(target);
    });

    it('scrolls to the top of the chapter, with no fragment', async () => {
      const { root } = await open('/manual/intro', {}, { chapter: 'intro' });
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(
        root.querySelector('article h1'),
      );
    });

    it('does nothing for a fragment that names no visible section', async () => {
      await open('/manual/intro#admin', CA, { chapter: 'intro' });
      const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts;
      expect(scrolled).toHaveLength(0);
      expect(document.activeElement).toBe(document.body);
    });

    it('scrolls on a click on a link of the contents, also to the section it is already at', async () => {
      const { root, harness } = await open('/manual/intro#general', {}, { chapter: 'intro' });
      const scroll = vi.mocked(Element.prototype.scrollIntoView);
      scroll.mockClear();
      const link = root.querySelector('aside a') as HTMLAnchorElement;
      link.click();
      await harness.fixture.whenStable();
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts[0]).toBe(root.querySelector('#general'));
      // Another section: the URL changes and the page follows.
      (root.querySelectorAll('aside a')[4] as HTMLAnchorElement).click();
      await harness.fixture.whenStable();
      expect(scroll.mock.contexts.at(-1)).toBe(root.querySelector('#after'));
    });

    it('scrolls to a section from a link in the text and from the anchor of a heading', async () => {
      const { root, harness } = await open('/manual/intro', {}, { chapter: 'intro' });
      const scroll = vi.mocked(Element.prototype.scrollIntoView);
      scroll.mockClear();
      const inText = [...root.querySelectorAll<HTMLAnchorElement>('article p a')].find(
        (a) => a.getAttribute('href') === '/manual/intro#general',
      )!;
      inText.click();
      await harness.fixture.whenStable();
      expect(scroll.mock.contexts.at(-1)).toBe(root.querySelector('#general'));
      root.querySelector<HTMLAnchorElement>('#after a.anchor')!.click();
      await harness.fixture.whenStable();
      expect(scroll.mock.contexts.at(-1)).toBe(root.querySelector('#after'));
    });

    it('opens the section of another chapter once that chapter is loaded', async () => {
      const { root, harness, http } = await open('/manual/intro', {}, { chapter: 'intro' });
      await harness.navigateByUrl('/manual/catalog#list');
      (await request(http, '/manual/catalog.json')).flush(MANUAL_FILES['catalog']);
      await harness.fixture.whenStable();
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(
        root.querySelector('#list'),
      );
    });
  });
});
