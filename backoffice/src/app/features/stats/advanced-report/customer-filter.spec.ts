import { By } from '@angular/platform-browser';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CustomerFilter } from './customer-filter';

const C1 = '665f1c2e9b1d4a0012ab3701';
const C2 = '665f1c2e9b1d4a0012ab3702';

function setup(inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(CustomerFilter);
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const search = vi.fn(async () => []);
  for (const [name, value] of Object.entries({
    chosen: [],
    names: {},
    search,
    ...inputs,
  })) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  const add = vi.fn();
  const remove = vi.fn();
  fixture.componentInstance.add.subscribe(add);
  fixture.componentInstance.remove.subscribe(remove);
  return { fixture, add, remove, root: fixture.nativeElement as HTMLElement };
}

describe('CustomerFilter', () => {
  it('offers the search and no list while no customer is chosen', () => {
    const { root } = setup();
    expect(root.querySelector('fc-search-combobox')).not.toBeNull();
    expect(root.querySelector('.chosen')).toBeNull();
  });

  it('adds the customer chosen in the search, and ignores the search being cleared', () => {
    const { fixture, add } = setup();
    const combobox = fixture.debugElement.query(By.css('fc-search-combobox'));
    combobox.triggerEventHandler('choice', { value: C1, label: 'Mario Rossi' });
    combobox.triggerEventHandler('choice', null);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith({ value: C1, label: 'Mario Rossi' });
  });

  it('lists the customers chosen by name, "Cliente selezionato" for one the name of is not known, and removes them', () => {
    const { root, remove } = setup({ chosen: [C1, C2], names: { [C1]: 'Mario Rossi' } });
    const names = [...root.querySelectorAll('.chosen li > span')].map((node) => node.textContent);
    expect(names).toEqual(['Mario Rossi', 'STATS.ADVANCED.CUSTOMER_UNKNOWN']);
    root.querySelectorAll<HTMLElement>('.chosen button')[1]!.click();
    expect(remove).toHaveBeenCalledWith(C2);
  });

  it('says the list is full instead of offering the search', () => {
    const { root } = setup({ chosen: [C1], canAdd: false });
    expect(root.querySelector('fc-search-combobox')).toBeNull();
    expect(root.querySelector('.full')!.textContent).toContain('STATS.ADVANCED.CUSTOMERS_FULL');
  });
});
