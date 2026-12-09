import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { emulateNativeDialog } from '../../../testing/dialog';
import { GROUP_ID, searchWorld, SearchWorld } from '../../../testing/search';
import { DATA_DEBOUNCE_MS } from './data-search.service';
import { DataSearchAnswer, DataSearchItem } from './data-search.types';
import { GlobalSearch } from './global-search';
import { SearchLauncher } from './search-launcher';

let world: SearchWorld;
@Component({ imports: [GlobalSearch], template: '<fc-global-search />' })
class Host {}

let fixture: ComponentFixture<Host>;
let root: HTMLElement;
let launcher: SearchLauncher;
let http: HttpTestingController;
let navigate: ReturnType<typeof vi.spyOn>;

beforeAll(() => emulateNativeDialog());
beforeEach(() => vi.useFakeTimers());

function setup(options?: Parameters<typeof searchWorld>[0]): void {
  world = searchWorld(options);
  navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  Element.prototype.scrollIntoView = vi.fn();
  http = TestBed.inject(HttpTestingController);
  launcher = TestBed.inject(SearchLauncher);
  fixture = TestBed.createComponent(Host);
  root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  launcher.open();
  flush();
}

function flush(): void {
  fixture.detectChanges();
  TestBed.tick();
  fixture.detectChanges();
}

afterEach(() => {
  root.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The requests of the data search (the manual has its own). */
const isData = (r: { url: string }) => r.url.startsWith('/v1/');
const field = () => root.querySelector<HTMLInputElement>('input')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role=option]')];
const titles = () => [...root.querySelectorAll('.group-title')].map((e) => e.textContent!.trim());
const labels = () => options().map((o) => o.querySelector('.label')!.textContent!.trim());
const status = () => root.querySelector('[role=status]')!.textContent!.trim();
const active = () => options().findIndex((o) => o.classList.contains('active'));

function type(text: string): void {
  field().value = text;
  field().dispatchEvent(new Event('input'));
  flush();
}

function press(key: string): void {
  field().dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true }));
  flush();
}

/** Lets the pause of typing pass, so the request goes out. */
function pause(): void {
  vi.advanceTimersByTime(DATA_DEBOUNCE_MS);
  flush();
}

function answer(body: Partial<DataSearchAnswer> = {}): void {
  http
    .expectOne((r) => r.url.endsWith('/search'))
    .flush({ data: { sections: [], partial: [], ...body } });
  flush();
}

const ID = (n: number) => `665f1c2e9b1d4a0012ab34f${n}`;
function item(n: number, extra: Partial<DataSearchItem> = {}): DataSearchItem {
  return { id: ID(n), title: `Caffè ${n}`, subtitle: `COD${n}`, match: 'name', ...extra };
}

const PRODUCTS = {
  type: 'products' as const,
  more: true,
  items: [item(1, { family: 'products' }), item(2, { family: 'products' })],
};
/** Products of two families: "Vedi tutti" depends on the ones the user can open. */
const MIXED = {
  type: 'products' as const,
  more: true,
  items: [item(1, { family: 'products' }), item(2, { family: 'services' })],
};
const CONTACTS = { type: 'contacts' as const, more: false, items: [item(3)] };

describe('GlobalSearch, data sections', () => {
  it('shows one section per type after the functions, with the secondary text and a "Vedi tutti"', () => {
    setup();
    type('depositi');
    pause();
    answer({ sections: [PRODUCTS, CONTACTS] });
    expect(titles()).toEqual(['Funzioni', 'Prodotti', 'Contatti']);
    const all = options();
    expect(labels().slice(-4)).toEqual(['Caffè 1', 'Caffè 2', 'Vedi tutti', 'Caffè 3']);
    expect(all.at(-4)!.querySelector('.parent')!.textContent).toBe('COD1');
    expect(root.querySelector('[role=listbox]')!.getAttribute('aria-busy')).toBe('false');
    expect(status()).toBe(`${all.length} risultati`);
  });

  it('shows a record without secondary text with its name alone', () => {
    setup();
    type('depositi');
    pause();
    answer({
      sections: [
        { type: 'groups', more: false, items: [] },
        { type: 'contacts', more: false, items: [item(3, { subtitle: null })] },
      ],
    });
    const option = options().at(-1)!;
    expect(option.querySelector('.parent')).toBeNull();
    expect(titles().at(-1)).toBe('Contatti');
  });

  it('shows what the backend sends as plain text, never as HTML', () => {
    setup();
    type('depositi');
    pause();
    answer({
      sections: [
        {
          type: 'contacts',
          more: false,
          items: [item(3, { title: '<b>x</b>', subtitle: '<i>y</i>' })],
        },
      ],
    });
    const option = options().at(-1)!;
    expect(option.querySelector('b, i')).toBeNull();
    expect(option.textContent).toContain('<b>x</b>');
    expect(option.textContent).toContain('<i>y</i>');
  });

  it('shows the functions at once and a discreet loading row while the data come', () => {
    setup();
    type('depositi');
    expect(options().length).toBeGreaterThan(0);
    const list = root.querySelector('[role=listbox]')!;
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('.data-note')!.textContent).toBe('Cerco nei dati…');
    pause();
    expect(root.querySelector('.data-note')).not.toBeNull();
    answer({ sections: [CONTACTS] });
    expect(root.querySelector('.data-note')).toBeNull();
  });

  it('waits for the data instead of saying "no results" when no function matches', () => {
    setup();
    type('zzzzqqqq');
    expect(root.querySelector('[role=listbox]')).toBeNull();
    expect(root.querySelector('.note')!.textContent!.trim()).toBe('Cerco nei dati…');
    expect(root.textContent).not.toContain('Nessun risultato per');
    expect(status()).toBe('Cerco nei dati…');
    expect(field().getAttribute('aria-expanded')).toBe('false');
    pause();
    answer({ sections: [CONTACTS] });
    expect(options().map((o) => o.querySelector('.label')!.textContent)).toEqual(['Caffè 3']);
    expect(field().getAttribute('aria-expanded')).toBe('true');
  });

  it('says there is nothing only once the data have answered empty', () => {
    setup();
    type('zzzzqqqq');
    pause();
    answer();
    expect(root.querySelector('.note')!.textContent).toContain('Nessun risultato per «zzzzqqqq»');
    expect(status()).toBe('Nessun risultato');
  });

  it('keeps the keyboard sequence over every section, wrapping, and opens "Vedi tutti" with the text', () => {
    setup();
    type('depositi');
    pause();
    answer({ sections: [PRODUCTS, CONTACTS] });
    const total = options().length;
    expect(active()).toBe(0);
    press('ArrowUp');
    expect(active()).toBe(total - 1);
    press('ArrowUp');
    expect(labels()[active()]).toBe('Vedi tutti');
    press('Enter');
    expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/products`], {
      queryParams: { q: 'depositi' },
    });
    expect(launcher.isOpen()).toBe(false);
  });

  it('opens the page of a record and closes the panel', () => {
    setup();
    type('depositi');
    pause();
    answer({ sections: [CONTACTS] });
    options().at(-1)!.click();
    expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/contacts/${ID(3)}`], {
      queryParams: {},
    });
    expect(launcher.isOpen()).toBe(false);
  });

  it('keeps the option the user moved to when the data arrive, and the first one otherwise', () => {
    setup();
    type('depositi');
    press('ArrowDown');
    press('ArrowDown');
    const chosen = labels()[2];
    pause();
    answer({ sections: [PRODUCTS] });
    expect(labels()[active()]).toBe(chosen);
    expect(active()).toBe(2);

    // Not moved: the first option stays the first one.
    type('statistiche');
    pause();
    answer({ sections: [CONTACTS] });
    expect(active()).toBe(0);
  });

  it('goes back to the first option when the option the user moved to disappears', () => {
    setup();
    type('depositi');
    pause();
    answer({ sections: [CONTACTS] });
    press('ArrowUp');
    expect(labels()[active()]).toBe('Caffè 3');
    // The group changes: the data are forgotten while the functions stay.
    world.groupId.set('665f1c2e9b1d4a0012ab34a9');
    flush();
    expect(active()).toBe(0);
  });

  it('shows only the records whose page the user can open, and nothing of the others', () => {
    setup({ features: [] });
    type('depositi');
    pause();
    answer({
      sections: [MIXED, { type: 'fidelityCards', more: true, items: [item(5, { id: 'x' })] }],
    });
    // The service is off: the product of the services family is hidden (the products left are of
    // one family, so their list is offered), and so is the whole
    // fidelity section (no record is valid), together with its "Vedi tutti".
    expect(titles()).toEqual(['Funzioni', 'Prodotti']);
    expect(labels().slice(-2)).toEqual(['Caffè 1', 'Vedi tutti']);
  });

  it('tells how many options there are, data included', () => {
    setup();
    type('depositi');
    pause();
    const before = options().length;
    answer({ sections: [CONTACTS] });
    expect(status()).toBe(`${before + 1} risultati`);
    expect(options().length).toBe(before + 1);
  });

  it('says "1 risultato" for a single option', () => {
    setup();
    type('zzzzqqqq');
    pause();
    answer({ sections: [CONTACTS] });
    expect(status()).toBe('1 risultato');
  });

  it('tells a partial answer', () => {
    setup();
    type('depositi');
    pause();
    answer({ sections: [CONTACTS], partial: ['products'] });
    expect(root.querySelector('.data-note')!.textContent).toBe(
      'Alcuni risultati non sono arrivati in tempo',
    );
    expect(status()).toContain('Alcuni risultati non sono arrivati in tempo');
  });

  it('tells too many searches, and any other failure without a detail, keeping the functions', () => {
    setup();
    type('depositi');
    pause();
    const functions = options().length;
    http
      .expectOne(isData)
      .flush({ error: { message: 'secret detail' } }, { status: 429, statusText: 'x' });
    flush();
    expect(root.querySelector('.data-note')!.textContent).toBe('Troppe ricerche: riprova tra poco');
    expect(options().length).toBe(functions);
    type('depositi ');
    type('depositi x');
    pause();
    http.expectOne(isData).flush('boom', { status: 500, statusText: 'secret' });
    flush();
    expect(root.querySelector('.data-note')!.textContent).toBe('Ricerca nei dati non disponibile');
    expect(root.textContent).not.toContain('secret');
    expect(status()).toContain('Ricerca nei dati non disponibile');
  });

  it('shows the failure under "no results" when no function matches', () => {
    setup();
    type('zzzzqqqq');
    pause();
    http.expectOne(isData).flush({}, { status: 500, statusText: 'x' });
    flush();
    const note = root.querySelector('.note')!;
    expect(note.textContent).toContain('Nessun risultato per «zzzzqqqq»');
    expect(note.textContent).toContain('Ricerca nei dati non disponibile');
  });

  it('asks nothing when the user cannot search data or the text is too short', () => {
    setup({ role: 'SA', groupId: null });
    type('depositi');
    pause();
    http.expectNone(isData);
    expect(root.querySelector('.data-note')).toBeNull();
  });

  it('forgets the data when the panel closes and does not ask for them again', () => {
    setup();
    type('depositi');
    pause();
    answer({ sections: [CONTACTS] });
    launcher.close();
    flush();
    http.expectNone(isData);
    launcher.open();
    flush();
    expect(field().value).toBe('');
    expect(root.querySelector('[role=option]')).toBeNull();
    pause();
    http.expectNone(isData);
  });

  describe('with the name of a tab in the text', () => {
    const PLACES = {
      type: 'places' as const,
      more: true,
      items: [
        item(4, { title: 'Bar centrale', subtitle: 'Milano' }),
        item(5, { title: 'Bar nord', subtitle: null }),
      ],
    };
    const dataOptions = () => options().slice(0, 3);

    it('asks for the record text and opens the tab of the record, naming it', () => {
      setup();
      type('bar centrale depositi');
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'bar centrale')
        .flush({
          data: { sections: [PLACES], partial: [] },
        });
      flush();
      expect(titles()).toContain('Punti vendita');
      const [first, second, all] = dataOptions();
      expect(first.querySelector('.label')!.textContent).toBe('Bar centrale');
      expect(first.querySelector('.parent')!.textContent).toBe('Depositi · Milano');
      expect(second.querySelector('.parent')!.textContent).toBe('Depositi');
      expect(all.querySelector('.label')!.textContent).toBe('Vedi tutti');
      options()
        .find((o) => o.textContent!.includes('Depositi · Milano'))!
        .click();
      expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/places/${ID(4)}/storages`], {
        queryParams: {},
      });
      expect(launcher.isOpen()).toBe(false);
    });

    it('opens "Vedi tutti" with the record text, not with the tab', () => {
      setup();
      type('depositi bar');
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'bar')
        .flush({
          data: { sections: [PLACES], partial: [] },
        });
      flush();
      options()
        .find((o) => o.textContent!.includes('Vedi tutti'))!
        .click();
      expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/places`], {
        queryParams: { q: 'bar' },
      });
    });

    it('opens the tab through the query parameter on the pages without a route per tab', () => {
      setup();
      type('rossi carte fedeltà');
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'rossi')
        .flush({
          data: { sections: [{ type: 'contacts', more: false, items: [item(3)] }], partial: [] },
        });
      flush();
      const option = options()[0];
      expect(option.querySelector('.parent')!.textContent).toBe('Carte fedeltà · COD3');
      option.click();
      expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/contacts/${ID(3)}`], {
        queryParams: { tab: 'fidelity' },
      });
    });

    it('opens the plain record, and says nothing of the tab, when the user cannot see it', () => {
      setup({ role: 'SA', features: [] });
      type('bar centrale sale');
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'bar centrale')
        .flush({
          data: { sections: [PLACES], partial: [] },
        });
      flush();
      // The statistics have a tab of the rooms too, which this user sees: the record is told by its place.
      const first = options().find((o) => o.querySelector('.parent')!.textContent === 'Milano')!;
      expect(first.textContent).not.toContain('Sale');
      first.click();
      expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/places/${ID(4)}`], {
        queryParams: {},
      });
    });

    it('shows the records of the types without that tab as usual', () => {
      setup();
      type('bar centrale depositi');
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'bar centrale')
        .flush({
          data: {
            sections: [
              { type: 'fidelityCards', more: false, items: [item(6, { subtitle: 'C6' })] },
            ],
            partial: [],
          },
        });
      flush();
      expect(options().at(-1)!.querySelector('.parent')!.textContent).toBe('C6');
    });

    const CONTACT = { type: 'contacts' as const, more: false, items: [item(3)] };

    it('puts the records opened on the named tab before the functions, and Enter opens the first', () => {
      setup();
      type('rossi carte fedeltà');
      expect(titles()).toEqual(['Funzioni']);
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'rossi')
        .flush({ data: { sections: [CONTACT], partial: [] } });
      flush();
      expect(titles()[0]).toBe('Contatti');
      expect(titles()).toContain('Funzioni');
      expect(active()).toBe(0);
      expect(options()[0].querySelector('.parent')!.textContent).toBe('Carte fedeltà · COD3');
      press('Enter');
      expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/contacts/${ID(3)}`], {
        queryParams: { tab: 'fidelity' },
      });
    });

    it('keeps the option the user moved to when the records come first', () => {
      setup();
      type('rossi carte fedeltà');
      press('ArrowDown');
      const moved = labels()[active()];
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'rossi')
        .flush({ data: { sections: [CONTACT], partial: [] } });
      flush();
      expect(labels()[active()]).toBe(moved);
      expect(active()).toBeGreaterThan(0);
    });

    it('keeps the usual order when the user cannot see the tab', () => {
      setup({ role: 'SA', permissions: ['contacts:read', 'products:read'] });
      type('rossi acquisti');
      pause();
      http
        .expectOne((r) => r.params.get('q') === 'rossi')
        .flush({ data: { sections: [CONTACT], partial: [] } });
      flush();
      expect(titles().at(-1)).toBe('Contatti');
      expect(options().at(-1)!.querySelector('.parent')!.textContent).toBe('COD3');
    });

    it('keeps the usual order when there is no split', () => {
      setup();
      type('depositi');
      pause();
      answer({ sections: [CONTACT] });
      expect(titles()).toEqual(['Funzioni', 'Contatti']);
    });
  });
});
