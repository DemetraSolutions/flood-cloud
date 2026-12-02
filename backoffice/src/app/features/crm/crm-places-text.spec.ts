import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { placesText } from './crm-places-text';

describe('placesText', () => {
  const i18n = () => {
    const service = TestBed.inject(I18nService);
    vi.spyOn(service, 't').mockImplementation((key, params) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
    );
    return service;
  };

  it('says every store when the rule names none', () => {
    expect(placesText(i18n(), [], { names: [], others: 0 })).toBe('CRM.TAGS.PLACES_ALL');
  });

  it('lists the names of the stores the user may read', () => {
    expect(placesText(i18n(), ['a', 'b'], { names: ['Bar Roma', 'Bar Milano'], others: 0 })).toBe(
      'Bar Roma, Bar Milano',
    );
  });

  it('adds how many other stores there are', () => {
    expect(placesText(i18n(), ['a', 'b', 'c'], { names: ['Bar Roma'], others: 2 })).toBe(
      'Bar Roma + CRM.TAGS.PLACES_OTHERS {"count":2}',
    );
  });

  it('says only the others when no store is readable', () => {
    expect(placesText(i18n(), ['a'], { names: [], others: 1 })).toBe(
      'CRM.TAGS.PLACES_OTHERS {"count":1}',
    );
  });
});
