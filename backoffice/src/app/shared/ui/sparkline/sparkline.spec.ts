import { TestBed } from '@angular/core/testing';
import { Sparkline } from './sparkline';

async function draw(
  values: readonly (number | null)[],
  reference: readonly (number | null)[] | null = null,
) {
  const fixture = TestBed.createComponent(Sparkline);
  fixture.componentRef.setInput('values', values);
  fixture.componentRef.setInput('reference', reference);
  fixture.componentRef.setInput('label', 'Incasso per giorno');
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  return {
    root,
    svg: root.querySelector('svg'),
    line: root.querySelector('path.line')?.getAttribute('d') ?? null,
    reference: root.querySelector('path.reference')?.getAttribute('d') ?? null,
  };
}

describe('Sparkline', () => {
  it('is an image named by its label that draws the line from the lowest to the highest value', async () => {
    const { svg, line, reference } = await draw([0, 10, 5]);
    expect(svg!.getAttribute('role')).toBe('img');
    expect(svg!.getAttribute('aria-label')).toBe('Incasso per giorno');
    expect(line).toBe('M2 26 L2 26 L50 2 L98 14');
    expect(reference).toBeNull();
  });

  it('draws the reference dashed on the same scale and positions', async () => {
    const { line, reference } = await draw([0, 10], [10, 20]);
    expect(line).toBe('M2 26 L2 26 L98 14');
    expect(reference).toBe('M2 14 L2 14 L98 2');
  });

  it('breaks the line where a value is missing and draws a lone value as a dot', async () => {
    const { line } = await draw([1, null, 3, null, 2]);
    expect(line).toBe('M2 26 L2 26 M50 2 L50 2 M98 14 L98 14');
  });

  it('draws a flat series in the middle and a single value in the center', async () => {
    expect((await draw([4, 4])).line).toBe('M2 14 L2 14 L98 14');
    expect((await draw([7])).line).toBe('M50 14 L50 14');
  });

  it('draws only the reference when the series has no value', async () => {
    const { line, reference } = await draw([null, null], [1, 2]);
    expect(line).toBeNull();
    expect(reference).toBe('M2 26 L2 26 L98 2');
  });

  it('draws only the line when the reference has no value', async () => {
    const { line, reference } = await draw([1, 2], [null]);
    expect(line).not.toBeNull();
    expect(reference).toBeNull();
  });

  it('draws nothing without a single value', async () => {
    expect((await draw([])).svg).toBeNull();
    expect((await draw([null], [null])).svg).toBeNull();
  });
});
