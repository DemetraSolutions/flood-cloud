import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GROUP_ID } from '../../../testing/search';
import { manualWorld, MANUAL_INDEX } from '../../../testing/manual';
import { ManualInlines } from './manual-inlines';
import { ManualService } from './manual.service';
import { ManualInline } from './manual.types';

afterEach(() => TestBed.resetTestingModule());

const text = (value: string): ManualInline => ({ type: 'text', text: value });

async function render(
  inlines: readonly ManualInline[],
  options: Parameters<typeof manualWorld>[0] = {},
) {
  const { http, world } = manualWorld(options, [
    provideRouter([{ path: '**', component: ManualInlines }]),
  ]);
  TestBed.inject(ManualService).request();
  (await vi.waitFor(() => http.expectOne('/manual/index.json'))).flush(MANUAL_INDEX);
  const fixture = TestBed.createComponent(ManualInlines);
  fixture.componentRef.setInput('inlines', inlines);
  await fixture.whenStable();
  return { root: fixture.nativeElement as HTMLElement, fixture, world };
}

describe('ManualInlines', () => {
  it('draws text, strong, emphasis, code and breaks, nested, with the spacing of the text', async () => {
    const { root } = await render([
      text('Un '),
      { type: 'strong', children: [text('forte '), { type: 'em', children: [text('corsivo')] }] },
      text(', '),
      { type: 'code', text: 'codice' },
      { type: 'break' },
      text('fine.'),
    ]);
    expect(root.querySelector('strong')?.textContent).toBe('forte corsivo');
    expect(root.querySelector('strong > fc-manual-inlines > em')?.textContent).toBe('corsivo');
    expect(root.querySelector('code')?.textContent).toBe('codice');
    expect(root.querySelectorAll('br')).toHaveLength(1);
    expect(root.textContent).toBe('Un forte corsivo, codicefine.');
  });

  it('draws a link to a visible chapter, section and entry as a router link', async () => {
    const { root } = await render(
      [
        {
          type: 'link',
          target: { kind: 'chapter', chapter: 'catalog' },
          children: [text('capitolo')],
        },
        {
          type: 'link',
          target: { kind: 'chapter', chapter: 'catalog', section: 'list' },
          children: [text('sezione')],
        },
        {
          type: 'link',
          target: { kind: 'entry', entry: 'products-list' },
          children: [{ type: 'strong', children: [text('voce')] }],
        },
      ],
      { role: 'CA', permissions: ['products:read'] },
    );
    const links = [...root.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/manual/catalog',
      '/manual/catalog#list',
      `/groups/${GROUP_ID}/products`,
    ]);
    expect(links[2].querySelector('strong')?.textContent).toBe('voce');
  });

  it('draws a link to something the user cannot see as its plain text, with no trace of a link', async () => {
    const { root } = await render(
      [
        text('A: '),
        { type: 'link', target: { kind: 'chapter', chapter: 'dealers' }, children: [text('capitolo')] },
        text(' B: '),
        {
          type: 'link',
          target: { kind: 'chapter', chapter: 'intro', section: 'admin' },
          children: [text('sezione')],
        },
        text(' C: '),
        { type: 'link', target: { kind: 'entry', entry: 'products-new' }, children: [text('voce')] },
        text(' D: '),
        { type: 'link', target: { kind: 'chapter', chapter: 'nowhere' }, children: [text('ignoto')] },
      ],
      { role: 'CA', permissions: ['products:read'] },
    );
    expect(root.querySelector('a')).toBeNull();
    expect(root.textContent).toBe('A: capitolo B: sezione C: voce D: ignoto');
    expect(root.innerHTML).not.toContain('href');
  });

  it('tells the page a section link was followed, so it scrolls again even on the same URL', async () => {
    const { root, fixture } = await render([
      {
        type: 'link',
        target: { kind: 'chapter', chapter: 'intro', section: 'general' },
        children: [text('sezione')],
      },
      {
        type: 'link',
        target: { kind: 'chapter', chapter: 'catalog' },
        children: [text('capitolo')],
      },
    ]);
    const manual = TestBed.inject(ManualService);
    const [section, chapter] = [...root.querySelectorAll('a')];
    chapter.click();
    expect(manual.jumps()).toBe(0);
    section.click();
    expect(manual.jumps()).toBe(1);
    await fixture.whenStable();
  });

  it('keeps a link as it is while the page is drawn again with the same data', async () => {
    const { root, fixture, world } = await render(
      [{ type: 'link', target: { kind: 'chapter', chapter: 'catalog' }, children: [text('c')] }],
      { role: 'CA', permissions: ['products:read'] },
    );
    const link = root.querySelector('a');
    world.language.update((n) => n + 1);
    fixture.detectChanges();
    expect(root.querySelector('a')).toBe(link);
  });
});
