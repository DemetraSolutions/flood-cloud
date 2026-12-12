import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { fakeOverview } from '../../../testing/home';
import { I18nService } from '../../core/i18n/i18n.service';
import { HomeLatestActivations } from './home-latest-activations';
import { LatestActivation } from './home.types';

function render(
  showDealer: boolean,
  activations: readonly LatestActivation[] = fakeOverview().latest,
) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(HomeLatestActivations);
  fixture.componentRef.setInput('activations', activations);
  fixture.componentRef.setInput('showDealer', showDealer);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('HomeLatestActivations', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists what was activated, when, for which company and group, with the dealer, the plan and the fee', () => {
    const items = [...render(true).querySelectorAll('li')];
    expect(items).toHaveLength(2);
    const place = items[0];
    expect(place.querySelector('.kind')!.textContent).toBe('HOME.ACTIVATIONS.KIND_PLACE');
    expect(place.querySelector('.name')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      'HOME.ACTIVATIONS.KIND_PLACE Bar Centrale',
    );
    expect(place.querySelector('time')!.getAttribute('datetime')).toBe('2026-12-11T10:00:00.000Z');
    expect(place.querySelector('time')!.textContent!.replace(/\s/g, ' ')).toBe('11 dic 2026, 11:00');
    const meta = place.querySelector('.meta')!.textContent!.replace(/\s+/g, ' ');
    expect(meta).toContain('Centrale Srl');
    expect(meta).toContain('HOME.ACTIVATIONS.DEALER {"name":"Dealer Nord"}');
    expect(meta).toContain('ACTIVATIONS.ITEM.PLAN {"plan":"basic"}');
    expect(place.querySelector('a')!.getAttribute('href')).toBe(
      '/groups/665f1c2e9b1d4a0012ab34a1/settings',
    );
    expect(place.querySelector('a')!.textContent).toBe('Gruppo Esempio');
    expect(place.querySelector('.fee')!.textContent!.replace(/\s/g, ' ')).toBe(
      'HOME.ACTIVATIONS.PER_MONTH {"amount":"20,00 €"}',
    );
  });

  it('has no link without a group, and no company or plan when there are none', () => {
    const flite = [...render(true).querySelectorAll('li')][1];
    expect(flite.querySelector('.kind')!.textContent).toBe('HOME.ACTIVATIONS.KIND_FLITE');
    expect(flite.querySelector('a')).toBeNull();
    expect(flite.querySelector('.meta')!.textContent).not.toContain('ACTIVATIONS.ITEM');
  });

  it('shows the names as text, never as markup, and a group with no name by its id', () => {
    const [place] = fakeOverview().latest;
    const hostile = '<img src=x onerror="alert(1)">';
    const page = render(true, [
      { ...place, name: hostile, companyName: hostile, groupName: hostile },
      { ...place, groupName: null },
    ]);
    expect(page.querySelector('img')).toBeNull();
    const links = page.querySelectorAll('a');
    expect(links[0].textContent).toBe(hostile);
    expect(links[1].textContent).toBe(place.groupId);
  });

  it('hides the dealer from a dealer', () => {
    expect(render(false).textContent).not.toContain('HOME.ACTIVATIONS.DEALER');
  });
});
