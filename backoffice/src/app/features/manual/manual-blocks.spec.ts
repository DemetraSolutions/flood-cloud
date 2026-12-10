import { TestBed } from '@angular/core/testing';
import { manualWorld, MANUAL_INDEX } from '../../../testing/manual';
import { ManualService } from './manual.service';
import { ManualBlocks } from './manual-blocks';
import { ManualBlock, ManualInline } from './manual.types';

afterEach(() => TestBed.resetTestingModule());

const text = (value: string): ManualInline => ({ type: 'text', text: value });

async function render(blocks: readonly ManualBlock[]) {
  const { http } = manualWorld();
  TestBed.inject(ManualService).request();
  (await vi.waitFor(() => http.expectOne('/manual/index.json'))).flush(MANUAL_INDEX);
  const fixture = TestBed.createComponent(ManualBlocks);
  fixture.componentRef.setInput('blocks', blocks);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('ManualBlocks', () => {
  it('draws headings of the three levels with their id, tabindex and an anchor to the section', async () => {
    const root = await render([
      { type: 'heading', level: 2, id: 'one', inlines: [text('Uno')], entries: [] },
      { type: 'heading', level: 3, id: 'two', inlines: [text('Due')], entries: [] },
      { type: 'heading', level: 4, id: 'three', inlines: [text('Tre')], entries: [] },
    ]);
    const headings = [...root.querySelectorAll('h2, h3, h4')];
    expect(headings.map((h) => [h.tagName, h.id, h.getAttribute('tabindex')])).toEqual([
      ['H2', 'one', '-1'],
      ['H3', 'two', '-1'],
      ['H4', 'three', '-1'],
    ]);
    const anchors = [...root.querySelectorAll('a.anchor')];
    expect(anchors.map((a) => a.getAttribute('aria-label'))).toEqual([
      'Link alla sezione «Uno»',
      'Link alla sezione «Due»',
      'Link alla sezione «Tre»',
    ]);
    expect(anchors[1].getAttribute('href')).toContain('#two');
  });

  it('draws paragraphs and nested bulleted and numbered lists', async () => {
    const paragraph = (value: string): ManualBlock => ({
      type: 'paragraph',
      inlines: [text(value)],
    });
    const root = await render([
      paragraph('Intro'),
      {
        type: 'list',
        ordered: false,
        items: [
          [paragraph('Primo'), { type: 'list', ordered: true, items: [[paragraph('Uno')]] }],
          [paragraph('Secondo')],
        ],
      },
    ]);
    expect(root.querySelector(':scope > p')?.textContent).toBe('Intro');
    const outer = root.querySelector(':scope > ul') as HTMLElement;
    expect(outer.querySelectorAll(':scope > li')).toHaveLength(2);
    expect(outer.querySelector('ol > li p')?.textContent).toBe('Uno');
  });

  it('draws a code block verbatim, focusable to scroll it', async () => {
    const root = await render([{ type: 'code', text: '<b>x</b>\n  y' }]);
    const pre = root.querySelector('pre') as HTMLElement;
    expect(pre.getAttribute('tabindex')).toBe('0');
    expect(pre.querySelector('code')?.textContent).toBe('<b>x</b>\n  y');
    expect(pre.querySelector('b')).toBeNull();
  });

  it('draws a table with column headers, alignment and a named scrollable region', async () => {
    const root = await render([
      {
        type: 'table',
        align: ['left', 'right', null],
        header: [[text('A')], [text('B')], [text('C')]],
        rows: [[[text('1')], [text('2')], [text('3')]]],
      },
    ]);
    const region = root.querySelector('[role=region]') as HTMLElement;
    expect(region.getAttribute('aria-label')).toBe('Tabella');
    expect(region.getAttribute('tabindex')).toBe('0');
    const headers = [...root.querySelectorAll<HTMLElement>('th')];
    expect(headers.map((th) => th.getAttribute('scope'))).toEqual(['col', 'col', 'col']);
    expect(headers.map((th) => th.style.textAlign)).toEqual(['left', 'right', '']);
    const cells = [...root.querySelectorAll<HTMLElement>('td')];
    expect(cells.map((td) => [td.textContent?.trim(), td.style.textAlign])).toEqual([
      ['1', 'left'],
      ['2', 'right'],
      ['3', ''],
    ]);
  });

  it.each([
    ['note', 'Nota'],
    ['tip', 'Suggerimento'],
    ['warning', 'Attenzione'],
  ] as const)('draws a %s callout with its label and its blocks', async (kind, label) => {
    const root = await render([
      { type: 'callout', kind, blocks: [{ type: 'paragraph', inlines: [text('Dentro')] }] },
    ]);
    const callout = root.querySelector('[role=note]') as HTMLElement;
    expect(callout.getAttribute('aria-label')).toBe(label);
    expect(callout.getAttribute('data-kind')).toBe(kind);
    expect(callout.querySelector('.callout-title')?.textContent).toBe(label);
    expect(callout.querySelector('p:not(.callout-title)')?.textContent).toBe('Dentro');
  });

  it('draws an image from the manual folder, lazy, with its alt text and caption', async () => {
    const root = await render([
      { type: 'image', src: 'images/a.png', alt: 'Una schermata', caption: 'La schermata' },
      { type: 'image', src: 'images/b.png', alt: 'Senza didascalia' },
    ]);
    const images = [...root.querySelectorAll('img')];
    expect(
      images.map((img) => [img.getAttribute('src'), img.alt, img.getAttribute('loading')]),
    ).toEqual([
      ['/manual/images/a.png', 'Una schermata', 'lazy'],
      ['/manual/images/b.png', 'Senza didascalia', 'lazy'],
    ]);
    expect([...root.querySelectorAll('figcaption')].map((c) => c.textContent)).toEqual([
      'La schermata',
    ]);
    expect(root.querySelectorAll('figure')).toHaveLength(2);
  });

  it('never inserts HTML: markup in the text stays text', async () => {
    const root = await render([
      { type: 'paragraph', inlines: [text('<img src=x onerror=alert(1)><script>1</script>')] },
    ]);
    expect(root.querySelector('img, script')).toBeNull();
    expect(root.querySelector('p')?.textContent).toContain('<script>1</script>');
  });
});
