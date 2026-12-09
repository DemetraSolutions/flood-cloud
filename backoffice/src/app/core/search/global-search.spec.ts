import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { emulateNativeDialog } from '../../../testing/dialog';
import { GROUP_ID, searchWorld, SearchWorld } from '../../../testing/search';
import { GlobalSearch } from './global-search';
import { SearchLauncher } from './search-launcher';

let world: SearchWorld;
@Component({ imports: [GlobalSearch], template: '<fc-global-search />' })
class Host {}

let fixture: ComponentFixture<Host>;
let root: HTMLElement;
let launcher: SearchLauncher;
let navigate: ReturnType<typeof vi.spyOn>;

beforeAll(() => emulateNativeDialog());

function setup(options?: Parameters<typeof searchWorld>[0]) {
  world = searchWorld({ data: false, ...options });
  navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  Element.prototype.scrollIntoView = vi.fn();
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

function openPanel(): void {
  launcher.open();
  flush();
}

const dialog = () => root.querySelector('dialog')!;
const field = () => root.querySelector<HTMLInputElement>('input')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role=option]')];
const helpButton = () => root.querySelector<HTMLButtonElement>('button[aria-controls]')!;
const closeButton = () => [...root.querySelectorAll<HTMLButtonElement>('button')].at(-1)!;
const status = () => root.querySelector('[role=status]')!.textContent!.trim();

function type(text: string): void {
  field().value = text;
  field().dispatchEvent(new Event('input'));
  flush();
}

function press(keyName: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: keyName, cancelable: true, bubbles: true });
  field().dispatchEvent(event);
  flush();
  return event;
}

afterEach(() => {
  root.remove();
  vi.restoreAllMocks();
});

describe('GlobalSearch', () => {
  it('stays closed until requested, then opens as a modal dialog with the focus in the field', () => {
    setup();
    flush();
    expect(dialog().open).toBe(false);
    openPanel();
    expect(dialog().open).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(dialog().getAttribute('aria-label')).toBe('Cerca nel backoffice');
  });

  it('opens at once when it is created after the request (deferred loading)', () => {
    world = searchWorld();
    TestBed.inject(SearchLauncher).open();
    fixture = TestBed.createComponent(Host);
    root = fixture.nativeElement as HTMLElement;
    document.body.appendChild(root);
    launcher = TestBed.inject(SearchLauncher);
    flush();
    expect(dialog().open).toBe(true);
    expect(document.activeElement).toBe(field());
  });

  it('is a combobox with a collapsed popup while there is nothing to show', () => {
    setup();
    openPanel();
    expect(field().getAttribute('role')).toBe('combobox');
    expect(field().getAttribute('aria-autocomplete')).toBe('list');
    expect(field().getAttribute('aria-expanded')).toBe('false');
    expect(field().hasAttribute('aria-controls')).toBe(false);
    expect(field().hasAttribute('aria-activedescendant')).toBe(false);
    expect(root.querySelector('[role=listbox]')).toBeNull();
  });

  it('limits the length of the text and marks its dialog as the search panel', () => {
    setup();
    expect(field().maxLength).toBe(100);
    expect(dialog().hasAttribute('data-search-panel')).toBe(true);
  });

  it('explains how to search when the text is empty, with examples as plain text', () => {
    setup();
    openPanel();
    const help = root.querySelector('.note')!;
    expect(help.textContent).toContain('Scrivi dove vuoi andare');
    expect(help.textContent).toContain('«nuovo prodotto»');
    expect(field().getAttribute('aria-describedby')).toBe(help.id);
    expect(status()).toBe('');
    type('   ');
    expect(root.querySelector('.note')!.textContent).toContain('Scrivi dove vuoi andare');
  });

  it('shows grouped results with icon, path and hint, and announces their number', () => {
    setup();
    openPanel();
    type('depositi');
    const groups = root.querySelectorAll('[role=group]');
    expect(groups.length).toBe(1);
    const title = groups[0].querySelector('.group-title')!;
    expect(title.textContent!.trim()).toBe('Funzioni');
    expect(groups[0].getAttribute('aria-labelledby')).toBe(title.id);
    const list = root.querySelector('[role=listbox]')!;
    expect(list.getAttribute('aria-label')).toBe('Risultati della ricerca');
    expect(field().getAttribute('aria-expanded')).toBe('true');
    expect(field().getAttribute('aria-controls')).toBe(list.id);
    expect(options().length).toBeGreaterThan(0);
    expect(options()[0].querySelector('fc-icon')).not.toBeNull();
    expect(root.textContent).toContain('Si trova nella scheda di un punto vendita');
    expect(root.querySelector('.parent')).not.toBeNull();
    expect(status()).toBe(`${options().length} risultati`);
  });

  it('announces a single result in the singular', () => {
    setup();
    openPanel();
    for (const text of [
      'nuovo prodotto',
      'cestino',
      'profilo',
      'password',
      'scontrini',
      'tag',
      'listini',
      'fatture elettroniche',
      'iva',
      'fedelta',
      'sessioni',
      'permessi',
      'api key',
      'webhook',
    ]) {
      type(text);
      if (options().length === 1) {
        expect(status()).toBe('1 risultato');
        return;
      }
    }
    throw new Error('no sample search returned exactly one result');
  });

  it('highlights the first result and moves with the arrows, wrapping around', () => {
    setup();
    openPanel();
    type('prodotto');
    const all = options();
    expect(all.length).toBeGreaterThan(1);
    expect(all[0].getAttribute('aria-selected')).toBe('true');
    expect(field().getAttribute('aria-activedescendant')).toBe(all[0].id);
    expect(press('ArrowDown').defaultPrevented).toBe(true);
    expect(field().getAttribute('aria-activedescendant')).toBe(all[1].id);
    expect(options()[1].getAttribute('aria-selected')).toBe('true');
    expect(options()[0].getAttribute('aria-selected')).toBe('false');
    press('ArrowUp');
    press('ArrowUp');
    expect(field().getAttribute('aria-activedescendant')).toBe(all[all.length - 1].id);
    press('ArrowDown');
    expect(field().getAttribute('aria-activedescendant')).toBe(all[0].id);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('goes back to the first result when the text changes', () => {
    setup();
    openPanel();
    type('prodotto');
    press('ArrowDown');
    type('prodotti');
    expect(field().getAttribute('aria-activedescendant')).toBe(options()[0].id);
  });

  it('opens the highlighted result with Enter, with its query parameters, and closes and clears', () => {
    setup();
    openPanel();
    type('depositi');
    press('ArrowDown');
    const expected = options()[1].querySelector('.label')!.textContent;
    const event = press('Enter');
    expect(event.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledTimes(1);
    const [commands, extras] = navigate.mock.calls[0] as [string[], { queryParams: object }];
    expect(commands[0].startsWith('/')).toBe(true);
    expect(extras.queryParams).toBeDefined();
    expect(expected).toBeTruthy();
    expect(launcher.isOpen()).toBe(false);
    flush();
    expect(dialog().open).toBe(false);
    expect(field().value).toBe('');
  });

  it('opens the first result with Enter by default', () => {
    setup();
    openPanel();
    type('nuovo prodotto');
    press('Enter');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0][0][0]).toContain(GROUP_ID);
  });

  it('opens a result with a click', () => {
    setup();
    openPanel();
    type('prodotto');
    options()[2].click();
    flush();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(launcher.isOpen()).toBe(false);
  });

  it('keeps the focus in the field when the list is pressed', () => {
    setup();
    openPanel();
    type('prodotto');
    const down = new MouseEvent('mousedown', { cancelable: true, bubbles: true });
    root.querySelector('[role=listbox]')!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it('ignores the other keys and Enter or arrows without results', () => {
    setup();
    openPanel();
    expect(press('ArrowDown').defaultPrevented).toBe(false);
    expect(press('Enter').defaultPrevented).toBe(false);
    type('prodotto');
    expect(press('a').defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says there is nothing for a text that matches no function, and quotes it safely', () => {
    setup();
    openPanel();
    type('zzzzqqqq <b>x</b>');
    expect(root.querySelector('[role=listbox]')).toBeNull();
    const note = root.querySelector('.note')!;
    expect(note.textContent).toBe('Nessun risultato per «zzzzqqqq <b>x</b>»');
    expect(note.querySelector('b')).toBeNull();
    expect(status()).toBe('Nessun risultato');
    expect(field().getAttribute('aria-expanded')).toBe('false');
    expect(field().hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('shows nothing about what the user cannot use', () => {
    setup({ permissions: [], role: 'SA' });
    openPanel();
    type('nuovo prodotto');
    expect(root.textContent).not.toContain('Nuovo prodotto');
    expect(root.textContent).not.toMatch(/permess|nascost|accesso/i);
  });

  it('closes with the backdrop, forgets the text and returns the focus to the opener', () => {
    setup();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    openPanel();
    type('prodotto');
    dialog().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    flush();
    expect(launcher.isOpen()).toBe(false);
    expect(dialog().open).toBe(false);
    expect(field().value).toBe('');
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('does not close when the click is inside the panel', () => {
    setup();
    openPanel();
    root.querySelector<HTMLElement>('.panel')!.click();
    flush();
    expect(launcher.isOpen()).toBe(true);
  });

  it('closes when the dialog itself closes (Escape) and reopens with an empty field', () => {
    setup();
    openPanel();
    type('prodotto');
    dialog().close();
    flush();
    expect(launcher.isOpen()).toBe(false);
    openPanel();
    expect(dialog().open).toBe(true);
    expect(field().value).toBe('');
    expect(options().length).toBe(0);
  });

  it('has a quick help next to the close button that does not take the focus from the field', () => {
    setup();
    openPanel();
    expect(document.activeElement).toBe(field());
    expect(helpButton().getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('.quick-help')).toBeNull();
    helpButton().click();
    flush();
    const panel = root.querySelector('.quick-help')!;
    expect(helpButton().getAttribute('aria-expanded')).toBe('true');
    expect(helpButton().getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(panel.querySelector('h2')!.id);
    expect(panel.textContent).toContain('La casella di ricerca');
    expect(panel.querySelector('a')!.getAttribute('href')).toBe('/manual/ricerca');
    helpButton().click();
    flush();
    expect(root.querySelector('.quick-help')).toBeNull();
  });

  it('closes the dialog from the help link and forgets the open help', () => {
    setup();
    openPanel();
    const navigateByUrl = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    helpButton().click();
    flush();
    root.querySelector<HTMLAnchorElement>('.quick-help a')!.click();
    expect(navigateByUrl).toHaveBeenCalledOnce();
    flush();
    expect(dialog().open).toBe(false);
    openPanel();
    expect(root.querySelector('.quick-help')).toBeNull();
  });

  it('closes with its close button', () => {
    setup();
    openPanel();
    closeButton().click();
    flush();
    expect(dialog().open).toBe(false);
  });

  it('takes the focus back into the field when asked again while open', () => {
    setup();
    openPanel();
    const other = document.createElement('button');
    dialog().appendChild(other);
    other.focus();
    expect(document.activeElement).toBe(other);
    launcher.open();
    flush();
    expect(document.activeElement).toBe(field());
    expect(dialog().open).toBe(true);
    other.remove();
  });

  it('closes and clears when the session ends', () => {
    setup();
    openPanel();
    type('prodotto');
    world.status.set('anonymous');
    flush();
    expect(launcher.isOpen()).toBe(false);
    expect(dialog().open).toBe(false);
    expect(field().value).toBe('');
  });

  it('never stores the text', () => {
    setup();
    const local = vi.spyOn(Storage.prototype, 'setItem');
    openPanel();
    type('prodotto');
    expect(local).not.toHaveBeenCalled();
  });

  it('follows a change of the working group while open', () => {
    setup();
    openPanel();
    type('nuovo prodotto');
    const before = options().length;
    world.groupId.set(null);
    flush();
    expect(options().length).not.toBe(before);
  });
});
