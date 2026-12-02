import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActionBar, ActionBarMessageKind } from './action-bar';

@Component({
  imports: [ActionBar],
  template: `
    <fc-action-bar [message]="message()" [messageKind]="kind()">
      <span actionBarStatus class="custom">custom status</span>
      <button type="submit" class="save">Salva</button>
    </fc-action-bar>
  `,
})
class Host {
  readonly message = signal<string | null>(null);
  readonly kind = signal<ActionBarMessageKind>('info');
}

describe('ActionBar', () => {
  async function setup() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('always renders the live region and projects the buttons and the status slot', async () => {
    const { root } = await setup();
    const region = root.querySelector('.action-bar-message');
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(root.querySelector('.action-bar-status')).toBeNull();
    expect(root.querySelector('.action-bar-message .custom')?.textContent).toBe('custom status');
    expect(root.querySelector('.action-bar-actions .save')).not.toBeNull();
  });

  it('ignores a blank message', async () => {
    const { fixture, root } = await setup();
    fixture.componentInstance.message.set('   ');
    await fixture.whenStable();
    expect(root.querySelector('.action-bar-status')).toBeNull();
  });

  it.each([
    ['success', 'M5 12.5l4.5 4.5L19 7.5'],
    ['error', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9 9l6 6M15 9l-6 6'],
    ['info', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 7.5v.01'],
  ] as const)('shows a %s message with its icon', async (kind, path) => {
    const { fixture, root } = await setup();
    fixture.componentInstance.kind.set(kind);
    fixture.componentInstance.message.set('Esito');
    await fixture.whenStable();
    const pill = root.querySelector('.action-bar-status');
    expect(pill?.getAttribute('data-kind')).toBe(kind);
    expect(pill?.textContent).toContain('Esito');
    expect(pill?.querySelector('path')?.getAttribute('d')).toBe(path);
  });
});
