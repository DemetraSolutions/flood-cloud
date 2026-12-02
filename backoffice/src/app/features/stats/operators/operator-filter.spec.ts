import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { OperatorFilter } from './operator-filter';
import { Operator } from './operators-users';

@Component({
  imports: [OperatorFilter],
  template: `<fc-stats-operator-filter
    [operators]="operators"
    [chosen]="chosen()"
    [state]="state()"
    (chosenChange)="changes.push($event)"
    (retry)="retries = retries + 1"
  />`,
})
class Host {
  readonly operators: Operator[] = [
    { id: 'u1', label: 'Rossi Mario' },
    { id: 'u2', label: 'Bianchi' },
  ];
  readonly chosen = signal<string[]>([]);
  readonly state = signal<'loading' | 'ready' | 'error'>('ready');
  readonly changes: (readonly string[])[] = [];
  retries = 0;
}

function render() {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
}

describe('OperatorFilter', () => {
  it('says all the operators are chosen when none is, and lists them as checkboxes', () => {
    const { root } = render();
    expect(root.querySelector('.caption')!.textContent).toBe('STATS.OPERATORS.FILTER');
    expect(root.querySelector('.summary-text')!.textContent!.trim()).toBe('STATS.OPERATORS.ALL');
    expect(
      [...root.querySelectorAll('fc-checkbox label')].map((label) => label.textContent!.trim()),
    ).toEqual(['Rossi Mario', 'Bianchi']);
    expect(root.querySelector('.panel button')).toBeNull();
  });

  it('counts the chosen ones, checks them and offers to go back to all', () => {
    const { fixture, host, root } = render();
    host.chosen.set(['u2']);
    fixture.detectChanges();
    expect(root.querySelector('.summary-text')!.textContent!.trim()).toBe(
      'STATS.OPERATORS.CHOSEN {"count":1}',
    );
    const boxes = [...root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
    expect(boxes.map((box) => box.checked)).toEqual([false, true]);
    root.querySelector<HTMLButtonElement>('.panel button')!.click();
    expect(host.changes).toEqual([[]]);
  });

  it('emits the new choice when an operator is checked or unchecked', () => {
    const { fixture, host, root } = render();
    const boxes = () => [...root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
    boxes()[0].click();
    expect(host.changes).toEqual([['u1']]);
    host.chosen.set(['u1', 'u2']);
    fixture.detectChanges();
    boxes()[0].click();
    expect(host.changes[1]).toEqual(['u2']);
  });

  it('says when the list is being read and, when it cannot be read, offers to retry', () => {
    const { fixture, host, root } = render();
    host.state.set('loading');
    fixture.detectChanges();
    expect(root.querySelector('[role=status]')!.textContent).toBe('COMMON.LOADING');
    host.state.set('error');
    fixture.detectChanges();
    expect(root.querySelector('[role=alert]')!.textContent).toBe('STATS.OPERATORS.ERROR');
    root.querySelector<HTMLButtonElement>('.panel button')!.click();
    expect(host.retries).toBe(1);
  });
});
