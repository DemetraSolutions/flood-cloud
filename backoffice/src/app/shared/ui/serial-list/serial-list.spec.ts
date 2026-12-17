import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SerialList } from './serial-list';

@Component({
  imports: [SerialList],
  template: `<fc-serial-list label="Matricole" [hint]="hint()" [error]="error()" [max]="max()" [(serials)]="serials" />`,
})
class Host {
  readonly serials = signal<readonly string[]>([]);
  readonly hint = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly max = signal(3);
}

async function render(initial: readonly string[] = []) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.serials.set(initial);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  const input = () => root.querySelector<HTMLInputElement>('input')!;
  const status = () => root.querySelector('[role=status]')!.textContent!.replace(/\s+/g, ' ').trim();
  const message = () => root.querySelector('.status:not([role=status])')?.textContent?.trim() ?? null;
  const type = async (text: string) => {
    input().value = text;
    input().dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  const enter = async () => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await fixture.whenStable();
  };
  const paste = async (text: string | null) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: text === null ? null : { getData: () => text } });
    input().dispatchEvent(event);
    await fixture.whenStable();
    return event;
  };
  const items = () => [...root.querySelectorAll('li .number')].map((n) => n.textContent);
  return { fixture, host: fixture.componentInstance, root, input, status, message, type, enter, paste, items };
}

describe('SerialList', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the count, the default hint and no list while empty', async () => {
    const { root, status } = await render();
    expect(status()).toBe('SHARED.SERIALS.COUNT {"count":0,"max":3}');
    expect(root.textContent).toContain('SHARED.SERIALS.HINT');
    expect(root.querySelector('ul')).toBeNull();
  });

  it('shows a hint and an error of its own', async () => {
    const { fixture, host, root } = await render();
    host.hint.set('Scansiona');
    host.error.set('Servono matricole');
    await fixture.whenStable();
    expect(root.querySelector('.hint')!.textContent).toBe('Scansiona');
    expect(root.querySelector('.error')!.textContent).toContain('Servono matricole');
    expect(root.textContent).not.toContain('SHARED.SERIALS.HINT');
  });

  it('adds the number with Enter, clears the field and says it', async () => {
    const { host, input, type, enter, status, message, items } = await render();
    await type('  SN-1 ');
    await enter();
    expect(host.serials()).toEqual(['SN-1']);
    expect(input().value).toBe('');
    expect(items()).toEqual(['SN-1']);
    expect(status()).toBe('SHARED.SERIALS.COUNT {"count":1,"max":3}');
    expect(message()).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it('puts the focus back on the field after the Add button', async () => {
    const { root, type, input } = await render();
    await type('SN-3');
    root.querySelector<HTMLButtonElement>('.entry button')!.focus();
    root.querySelector<HTMLButtonElement>('.entry button')!.click();
    expect(document.activeElement).toBe(input());
  });

  it('adds a number when the field loses focus (a scanner that ends with Tab), without taking the focus', async () => {
    const { host, input, type, fixture, root } = await render();
    await type('SN-4');
    input().dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(host.serials()).toEqual(['SN-4']);
    expect(input().value).toBe('');
    expect(root.querySelector('[role=status]')!.textContent).toContain('"count":1');
    input().dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    expect(host.serials()).toEqual(['SN-4']);
  });

  it('adds once when the button blurs the field first', async () => {
    const { host, input, type, root, fixture, message } = await render();
    await type('SN-5');
    input().dispatchEvent(new Event('blur'));
    root.querySelector<HTMLButtonElement>('.entry button')!.click();
    await fixture.whenStable();
    expect(host.serials()).toEqual(['SN-5']);
    expect(message()).toBeNull();
  });

  it('prevents the default of Enter so the form is not sent', async () => {
    const { input, type } = await render();
    await type('a');
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('adds the number with the Add button', async () => {
    const { host, root, type } = await render();
    await type('SN-2');
    root.querySelector<HTMLButtonElement>('.entry button')!.click();
    expect(host.serials()).toEqual(['SN-2']);
  });

  it('does nothing when the field is empty or only spaces', async () => {
    const { host, type, enter, message } = await render();
    await enter();
    await type('   ');
    await enter();
    expect(host.serials()).toEqual([]);
    expect(message()).toBeNull();
  });

  it('says why a number with an invisible character is left out', async () => {
    const { host, type, enter, message } = await render();
    await type('a\u200Bb');
    await enter();
    expect(host.serials()).toEqual([]);
    expect(message()).toBe('SHARED.SERIALS.REJECTED_INVALID');
  });

  it('says why a repeated number is left out', async () => {
    const { host, type, enter, message } = await render(['a']);
    await type('a');
    await enter();
    expect(host.serials()).toEqual(['a']);
    expect(message()).toBe('SHARED.SERIALS.REJECTED_DUPLICATE');
  });

  it('says when the list is full', async () => {
    const { host, type, enter, message } = await render(['a', 'b', 'c']);
    await type('d');
    await enter();
    expect(host.serials()).toEqual(['a', 'b', 'c']);
    expect(message()).toBe('SHARED.SERIALS.REJECTED_LIMIT');
  });

  it('adds every line of a pasted block and keeps the browser out', async () => {
    const { host, paste, message, input } = await render();
    const event = await paste('a\nb\r\nb\nc\nd');
    expect(event.defaultPrevented).toBe(true);
    expect(host.serials()).toEqual(['a', 'b', 'c']);
    expect(message()).toBe('SHARED.SERIALS.ADDED_OTHER {"count":3} SHARED.SERIALS.REJECTED_DUPLICATE SHARED.SERIALS.REJECTED_LIMIT');
    expect(document.activeElement).toBe(input());
  });

  it('says a single number added next to a rejection with the singular text', async () => {
    const { paste, message } = await render(['x']);
    await paste('x\ny');
    expect(message()).toBe('SHARED.SERIALS.ADDED_ONE {"count":1} SHARED.SERIALS.REJECTED_DUPLICATE');
  });

  it('leaves a single pasted line to the field', async () => {
    const { host, paste } = await render();
    expect((await paste('only')).defaultPrevented).toBe(false);
    expect((await paste(null)).defaultPrevented).toBe(false);
    expect(host.serials()).toEqual([]);
  });

  it('removes a number, with an accessible name, and clears the message', async () => {
    const { fixture, host, root, items, status, message } = await render(['a', 'b']);
    const remove = root.querySelectorAll<HTMLButtonElement>('li button');
    expect(root.querySelector('ul')!.getAttribute('aria-label')).toBe('SHARED.SERIALS.LIST');
    expect(remove[1].getAttribute('aria-label')).toBe('SHARED.SERIALS.REMOVE_NAMED {"serial":"b"}');
    remove[0].click();
    await fixture.whenStable();
    expect(host.serials()).toEqual(['b']);
    expect(items()).toEqual(['b']);
    expect(status()).toBe('SHARED.SERIALS.COUNT {"count":1,"max":3}');
    expect(message()).toBeNull();
  });

  it('says nothing when there was nothing to add', async () => {
    const { fixture, status } = await render();
    const list = fixture.debugElement.children[0].componentInstance as { add(texts: readonly string[]): void };
    list.add([]);
    await fixture.whenStable();
    expect(status()).toBe('SHARED.SERIALS.COUNT {"count":0,"max":3}');
  });
});
