import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { BulkBar } from './bulk-bar';

@Component({
  imports: [BulkBar],
  template: `<fc-bulk-bar
    [total]="total()"
    [selected]="selected()"
    [allSelected]="all()"
    (toggleAll)="toggles.push($event)"
    ><button type="button">Elimina</button></fc-bulk-bar
  >`,
})
class Host {
  readonly total = signal(3);
  readonly selected = signal(0);
  readonly all = signal(false);
  readonly toggles: boolean[] = [];
}

function render() {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

afterEach(() => vi.restoreAllMocks());

describe('BulkBar', () => {
  it('shows nothing when there is nothing to select', () => {
    const { fixture, root } = render();
    fixture.componentInstance.total.set(0);
    fixture.detectChanges();
    expect(root.querySelector('fc-checkbox')).toBeNull();
  });

  it('shows only the select-all box while nothing is selected', () => {
    const { root } = render();
    expect(root.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(root.textContent).toContain('BULK.SELECT_ALL');
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(root.querySelector('button')).toBeNull();
  });

  it('shows the count and the projected actions once there is a selection', () => {
    const { fixture, root } = render();
    fixture.componentInstance.selected.set(2);
    fixture.detectChanges();
    expect(root.querySelector('[role="status"]')?.textContent).toBe('BULK.SELECTED {"count":2}');
    expect(root.querySelector('button')?.textContent).toBe('Elimina');
  });

  it('emits the choice of the select-all box', () => {
    const { fixture, root } = render();
    const box = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(fixture.componentInstance.toggles).toEqual([true]);
  });

  it('reflects whether all rows are selected', () => {
    const { fixture, root } = render();
    fixture.componentInstance.all.set(true);
    fixture.detectChanges();
    expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
  });
});
