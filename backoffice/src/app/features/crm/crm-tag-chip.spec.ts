import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { CrmTagChip } from './crm-tag-chip';
import { CrmTagOrigin } from './crm.types';

function render(name: string, color: string, origin?: CrmTagOrigin | null) {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(CrmTagChip);
  fixture.componentRef.setInput('name', name);
  fixture.componentRef.setInput('color', color);
  if (origin !== undefined) {
    fixture.componentRef.setInput('origin', origin);
  }
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  return { host, text: host.textContent!.replace(/\s+/g, ' ').trim() };
}

describe('CrmTagChip', () => {
  it('shows the name as text on the color of its key', () => {
    const { host, text } = render('<b>Abituale</b>', 'blue');
    expect(text).toBe('<b>Abituale</b>');
    expect(host.querySelector('b')).toBeNull();
    expect(host.getAttribute('data-color')).toBe('blue');
  });

  it('draws a color the palette does not know gray', () => {
    expect(render('Amico', '#ff0000').host.getAttribute('data-color')).toBe('gray');
  });

  it('says where an automatic tag of a customer comes from', () => {
    expect(render('Abituale', 'blue', 'dynamic').text).toBe('Abituale(CRM.TAGS.ORIGIN.dynamic)');
    expect(render('Fedele', 'green', 'earned').text).toBe('Fedele(CRM.TAGS.ORIGIN.earned)');
  });

  it('says nothing for a manual tag or an unknown origin', () => {
    expect(render('Amico', 'pink', 'manual').text).toBe('Amico');
    expect(render('Amico', 'pink', null).text).toBe('Amico');
  });
});
