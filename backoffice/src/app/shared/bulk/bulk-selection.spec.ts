import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { createBulkSelection } from './bulk-selection';

interface Row {
  readonly id: string;
  readonly locked?: boolean;
}

const A: Row = { id: 'a' };
const B: Row = { id: 'b' };
const C: Row = { id: 'c', locked: true };

function make(initial: readonly Row[], canSelect?: (row: Row) => boolean) {
  const rows = signal<readonly Row[]>(initial);
  const selection = TestBed.runInInjectionContext(() =>
    createBulkSelection(rows, (row) => row.id, canSelect),
  );
  return { rows, selection };
}

describe('createBulkSelection', () => {
  it('starts empty and selects and deselects single rows, listing them in the order of the list', () => {
    const { selection } = make([A, B]);
    expect(selection.selectedRows()).toEqual([]);
    selection.toggle(B, true);
    selection.toggle(A, true);
    expect(selection.selectedRows()).toEqual([A, B]);
    expect(selection.isSelected(A)).toBe(true);
    selection.toggle(A, false);
    expect(selection.isSelected(A)).toBe(false);
    expect(selection.selectedRows()).toEqual([B]);
  });

  it('selects every selectable row and none', () => {
    const { selection } = make([A, B, C], (row) => row.locked !== true);
    expect(selection.selectable()).toEqual([A, B]);
    expect(selection.allSelected()).toBe(false);
    selection.toggleAll(true);
    expect(selection.selectedRows()).toEqual([A, B]);
    expect(selection.allSelected()).toBe(true);
    selection.toggleAll(false);
    expect(selection.selectedRows()).toEqual([]);
    expect(selection.allSelected()).toBe(false);
  });

  it('is not "all selected" when only some are, nor when there is nothing to select', () => {
    const { selection } = make([A, B]);
    selection.toggle(A, true);
    expect(selection.allSelected()).toBe(false);
    expect(make([]).selection.allSelected()).toBe(false);
  });

  it('ignores a row that cannot be selected', () => {
    const { selection } = make([A, C], (row) => row.locked !== true);
    selection.toggle(C, true);
    expect(selection.selectedRows()).toEqual([]);
  });

  it('starts again from nothing when the rows change', () => {
    const { rows, selection } = make([A, B]);
    selection.toggleAll(true);
    expect(selection.selectedRows()).toEqual([A, B]);
    rows.set([A, B]);
    expect(selection.selectedRows()).toEqual([]);
  });
});
