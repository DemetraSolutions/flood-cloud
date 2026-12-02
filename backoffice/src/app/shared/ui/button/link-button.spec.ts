import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ButtonVariant } from './button';
import { LinkButton } from './link-button';

@Component({
  imports: [LinkButton],
  template: `<a fc-button href="/x" [variant]="variant()">Vai</a><a fc-button href="/y">Altro</a>`,
})
class Host {
  readonly variant = signal<ButtonVariant>('secondary');
}

describe('LinkButton', () => {
  it('keeps the link, exposes the variant and defaults to primary', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const links = (fixture.nativeElement as HTMLElement).querySelectorAll('a');
    expect(links[0].getAttribute('href')).toBe('/x');
    expect(links[0].textContent).toBe('Vai');
    expect(links[0].getAttribute('data-variant')).toBe('secondary');
    expect(links[1].getAttribute('data-variant')).toBe('primary');
    fixture.componentInstance.variant.set('ghost');
    await fixture.whenStable();
    expect(links[0].getAttribute('data-variant')).toBe('ghost');
  });
});
