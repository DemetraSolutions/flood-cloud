import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { StatsGuide } from './stats-guide';
import { Guide, StatsGuides } from './stats-guides';

const GUIDES = new Map<string, Guide>([
  [
    'dashboard.sales',
    {
      id: 'dashboard.sales',
      title: 'Venduto',
      text: 'Che cosa è.\n- **voce** uno',
      related: ['gloss.net', 'gloss.gone'],
    },
  ],
  ['gloss.net', { id: 'gloss.net', title: 'Netto', text: 'Il netto.', related: [] }],
  ['plain', { id: 'plain', title: 'Semplice', text: 'Solo testo.', related: [] }],
]);

/** What the shell would provide: the guides arrive when the signal says so. */
const loaded = signal(true);
const load = vi.fn();

@Component({
  imports: [StatsGuide],
  template: `<fc-stats-guide [guide]="id()" />`,
})
class Host {
  readonly id = signal('dashboard.sales');
}

function render() {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: StatsGuides,
        useValue: {
          load,
          guide: (id: string) => (loaded() ? GUIDES.get(id) : undefined),
        },
      },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  loaded.set(true);
  load.mockClear();
  vi.restoreAllMocks();
});

describe('StatsGuide', () => {
  it('asks the guides to load when drawn', () => {
    render();
    expect(load).toHaveBeenCalled();
  });

  it('draws the info button named "how to read: <title>"', () => {
    const { root } = render();
    const button = root.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('STATS.GUIDE.READ {"title":"Venduto"}');
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('draws nothing while the guide is absent, and the button when it arrives', () => {
    loaded.set(false);
    const { root, fixture } = render();
    expect(root.querySelector('button')).toBeNull();

    loaded.set(true);
    fixture.detectChanges();
    expect(root.querySelector('button')).not.toBeNull();
  });

  it('opens the guide in the panel: title, text and the related entries that exist', () => {
    const { root, fixture } = render();
    root.querySelector('button')!.click();
    fixture.detectChanges();

    const panel = document.querySelector('.info-tooltip-panel')!;
    expect(panel.querySelector('.info-tooltip-title')?.textContent).toBe('Venduto');
    expect(panel.querySelector('fc-info-content strong')?.textContent).toBe('voce');
    expect(panel.querySelector('.related h5')?.textContent).toBe('STATS.GUIDE.RELATED');
    const entries = [...panel.querySelectorAll('details')];
    expect(entries).toHaveLength(1);
    expect(entries[0].querySelector('summary')?.textContent).toBe('Netto');
    expect(entries[0].textContent).toContain('Il netto.');
  });

  it('has no related section for a guide without related entries', () => {
    const { root, fixture, host } = render();
    host.id.set('plain');
    fixture.detectChanges();
    root.querySelector('button')!.click();
    fixture.detectChanges();

    expect(document.querySelector('.info-tooltip-panel .related')).toBeNull();
  });
});
