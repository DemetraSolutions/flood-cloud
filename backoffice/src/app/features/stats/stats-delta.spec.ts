import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StatsChange, StatsDelta } from './stats-delta';

@Component({
  imports: [StatsDelta],
  template: `<span fc-stats-delta [change]="change()"></span>`,
})
class Host {
  readonly change = signal<StatsChange>({ text: '+12,5%', glyph: '▲', tone: 'good' });
}

describe('StatsDelta', () => {
  it('writes the arrow and the change, toned by whether it is for the better', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root = (fixture.nativeElement as HTMLElement).querySelector('span')!;
    expect(root.getAttribute('data-tone')).toBe('good');
    expect(root.querySelector('[aria-hidden="true"]')!.textContent).toBe('▲');
    expect(root.textContent!.replace(/\s+/g, ' ').trim()).toBe('▲ +12,5%');
    fixture.componentInstance.change.set({ text: 'nuovo', glyph: '', tone: 'none' });
    await fixture.whenStable();
    expect(root.getAttribute('data-tone')).toBe('none');
    expect(root.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(root.textContent!.trim()).toBe('nuovo');
  });
});
