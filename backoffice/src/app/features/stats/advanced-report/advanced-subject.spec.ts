import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { StatsFormat } from '../stats-format';
import { AdvancedSubject } from './advanced-subject';

function setup(opened: boolean) {
  TestBed.configureTestingModule({ providers: [{ provide: StatsFormat, useValue: {} }] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(AdvancedSubject);
  fixture.componentRef.setInput('title', 'Bar Roma');
  fixture.componentRef.setInput('items', []);
  fixture.componentRef.setInput('opened', opened);
  fixture.detectChanges();
  const details = (fixture.nativeElement as HTMLElement).querySelector('details')!;
  return {
    fixture,
    details,
    body: () => (fixture.nativeElement as HTMLElement).querySelector('.body'),
  };
}

describe('AdvancedSubject', () => {
  it('starts open and drawn when it is asked to', () => {
    const { details, body } = setup(true);
    expect(details.open).toBe(true);
    expect(body()).not.toBeNull();
  });

  it('draws its items the first time it is opened, and keeps them when it is closed', () => {
    const { fixture, details, body } = setup(false);
    expect(body()).toBeNull();
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(body()).toBeNull();
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(body()).not.toBeNull();
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(body()).not.toBeNull();
  });
});
