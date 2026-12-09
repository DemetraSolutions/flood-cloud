import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { WidgetCard, WidgetCardState } from './widget-card';

@Component({
  imports: [WidgetCard],
  template: `
    <fc-widget-card
      [title]="title()"
      [subtitle]="subtitle()"
      [headingLevel]="level()"
      [state]="state()"
      [skeletonLines]="5"
      [emptyTitle]="emptyTitle()"
      [emptyMessage]="emptyMessage()"
      [errorMessage]="errorMessage()"
      [requestId]="requestId()"
      [exportable]="exportable()"
      [exporting]="exporting()"
      (export)="exports = exports + 1"
      (retry)="retries = retries + 1"
    >
      @if (withSlots()) {
        <button type="button" cardInfo class="info-button">i</button>
      }
      @if (withSlots()) {
        <label cardActions class="own-control">Misura</label>
      }
      @if (withSlots()) {
        <a cardEmptyActions href="/somewhere">Configura</a>
      }
      <p class="content">Contenuto</p>
    </fc-widget-card>
  `,
})
class Host {
  readonly title = signal('Venduto');
  readonly subtitle = signal<string | null>(null);
  readonly level = signal<2 | 3>(3);
  readonly state = signal<WidgetCardState>('ready');
  readonly emptyTitle = signal<string | null>(null);
  readonly emptyMessage = signal<string | null>(null);
  readonly errorMessage = signal<string | null>(null);
  readonly requestId = signal<string | null>(null);
  readonly exportable = signal(false);
  readonly exporting = signal(false);
  readonly withSlots = signal(true);
  exports = 0;
  retries = 0;
}

async function render() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const host = fixture.componentInstance;
  const settle = () => fixture.whenStable();
  return { root, host, settle };
}

describe('WidgetCard', () => {
  it('is a section labelled by its title, with the info slot in the corner and the content in the body', async () => {
    const { root, host, settle } = await render();
    const heading = root.querySelector('h3')!;
    expect(heading.textContent).toBe('Venduto');
    expect(root.querySelector('section')!.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(root.querySelector('.subtitle')).toBeNull();
    expect(root.querySelector('.info .info-button')).not.toBeNull();
    expect(root.querySelector('.actions .own-control')).not.toBeNull();
    expect(root.querySelector('.body .content')!.textContent).toBe('Contenuto');
    expect(root.querySelector('[cardEmptyActions]')).toBeNull();

    host.subtitle.set('Ultimi 7 giorni');
    host.level.set(2);
    await settle();
    expect(root.querySelector('h3')).toBeNull();
    expect(root.querySelector('h2')!.textContent).toBe('Venduto');
    expect(root.querySelector('.subtitle')!.textContent).toBe('Ultimi 7 giorni');
  });

  it('offers "Esporta CSV" only when exportable, busy while exporting', async () => {
    const { root, host, settle } = await render();
    expect(root.querySelector('.actions button')).toBeNull();
    host.exportable.set(true);
    await settle();
    const button = root.querySelector<HTMLButtonElement>('.actions button')!;
    expect(button.textContent).toContain('SHARED.WIDGET_CARD.EXPORT_CSV');
    button.click();
    expect(host.exports).toBe(1);
    host.exporting.set(true);
    await settle();
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('shows a skeleton while loading', async () => {
    const { root, host, settle } = await render();
    host.state.set('loading');
    await settle();
    const skeleton = root.querySelector('fc-skeleton')!;
    expect(skeleton.getAttribute('role')).toBe('status');
    expect(skeleton.querySelectorAll('.line').length).toBe(5);
    expect(root.querySelector('.content')).toBeNull();
  });

  it('shows the empty state with its own words or the generic ones, and its actions', async () => {
    const { root, host, settle } = await render();
    host.state.set('empty');
    await settle();
    const state = root.querySelector('.state')!;
    expect(state.getAttribute('role')).toBe('status');
    expect(state.querySelector('.title')!.textContent).toContain('SHARED.WIDGET_CARD.EMPTY');
    expect(state.querySelector('.message')).toBeNull();
    expect(state.querySelector('a')!.textContent).toBe('Configura');
    host.emptyTitle.set('Nessuna vendita');
    host.emptyMessage.set('Cambia il periodo.');
    await settle();
    expect(state.querySelector('.title')!.textContent).toBe('Nessuna vendita');
    expect(state.querySelector('.message')!.textContent).toBe('Cambia il periodo.');
    expect(root.querySelector('.content')).toBeNull();
  });

  it('shows the error with its message or the generic one, the request id and "Riprova"', async () => {
    const { root, host, settle } = await render();
    host.state.set('error');
    await settle();
    const state = root.querySelector('.state')!;
    expect(state.getAttribute('role')).toBe('status');
    expect(state.querySelector('.error-text')!.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    expect(state.querySelector('.request-id')).toBeNull();
    host.errorMessage.set('Riprova tra poco.');
    host.requestId.set('req-1');
    await settle();
    expect(state.querySelector('.error-text')!.textContent).toBe('Riprova tra poco.');
    expect(state.querySelector('.request-id')!.textContent).toContain('ERRORS.REQUEST_ID');
    state.querySelector<HTMLButtonElement>('button')!.click();
    expect(host.retries).toBe(1);
  });

  it('has no info corner nor actions row without content for them', async () => {
    const { root, host, settle } = await render();
    host.withSlots.set(false);
    await settle();
    expect(root.querySelector('.info')!.children.length).toBe(0);
    expect(root.querySelector('.actions')!.children.length).toBe(0);
  });

  it('takes half of the row of the grid unless it asks for the whole row', async () => {
    const fixture = TestBed.createComponent(WidgetCard);
    fixture.componentRef.setInput('title', 'Venduto');
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('data-span')).toBe('half');
    fixture.componentRef.setInput('span', 'full');
    await fixture.whenStable();
    expect(host.getAttribute('data-span')).toBe('full');
  });
});
