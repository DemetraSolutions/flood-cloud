import { ComponentFixture, TestBed } from '@angular/core/testing';
import { fakeFigure } from '../../../testing/home';
import { I18nService } from '../../core/i18n/i18n.service';
import { HomePeriodCard } from './home-period-card';

function render(inputs: Record<string, unknown>): ComponentFixture<HomePeriodCard> {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(HomePeriodCard);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  return fixture;
}

const plain = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

describe('HomePeriodCard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the activations split in places and fLite accounts, the fee and the change against the reference', () => {
    const root = render({
      title: 'Mese in corso',
      subtitle: 'dicembre 2026, fino al 12',
      figure: fakeFigure(6, 2, 24000),
      reference: fakeFigure(4, 0, 16000),
      referenceName: 'stesso periodo di novembre 2026',
    }).nativeElement as HTMLElement;
    expect(root.querySelector('h3')!.textContent).toBe('Mese in corso');
    expect(root.querySelector('article')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('h3')!.id,
    );
    expect(root.querySelector('.subtitle')!.textContent).toBe('dicembre 2026, fino al 12');
    const figures = [...root.querySelectorAll('.figure')];
    expect(plain(figures[0].querySelector('.value')!.textContent)).toBe('8');
    expect(figures[0].querySelector('.split')!.textContent!.trim()).toBe(
      'HOME.ACTIVATIONS.SPLIT {"places":"6","flite":"2"}',
    );
    expect(plain(figures[0].querySelector('.change')!.textContent)).toBe('▲ +100%');
    expect(figures[0].querySelector('.change')!.getAttribute('data-tone')).toBe('good');
    expect(plain(figures[1].querySelector('.value')!.textContent)).toBe('240,00 €');
    expect(plain(figures[1].querySelector('.change')!.textContent)).toBe('▲ +50%');
    expect(root.querySelector('.reference')!.textContent).toContain(
      'HOME.ACTIVATIONS.COMPARED_WITH {"reference":"stesso periodo di novembre 2026"}',
    );
  });

  it('shows a fall with its arrow and its sign', () => {
    const root = render({
      title: 'Anno',
      subtitle: '2026',
      figure: fakeFigure(1, 0, 1000),
      reference: fakeFigure(4, 0, 4000),
      referenceName: 'x',
    }).nativeElement as HTMLElement;
    expect(plain(root.querySelector('.change')!.textContent)).toBe('▼ -75%');
    expect(root.querySelector('.change')!.getAttribute('data-tone')).toBe('bad');
  });

  it('shows the absolute difference when the reference is zero', () => {
    const root = render({
      title: 'Anno',
      subtitle: '2026',
      figure: fakeFigure(5, 0, 5000),
      reference: fakeFigure(0, 0, 0),
      referenceName: 'x',
    }).nativeElement as HTMLElement;
    const changes = [...root.querySelectorAll('.change')].map((c) => plain(c.textContent));
    expect(changes[0]).toContain('HOME.CHANGE.FROM_ZERO {"value":"+5"}');
    expect(changes[1]).toContain('+50,00');
  });

  it('shows no change and no reference for a period that is not compared', () => {
    const root = render({
      title: 'Mese scorso',
      subtitle: 'novembre 2026',
      figure: fakeFigure(10, 1, 41000),
    }).nativeElement as HTMLElement;
    expect(root.querySelector('.change')).toBeNull();
    expect(root.querySelector('.reference')).toBeNull();
  });
});
