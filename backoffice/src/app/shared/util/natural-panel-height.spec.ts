import { measureNaturalPanelHeight } from './natural-panel-height';

describe('measureNaturalPanelHeight', () => {
  it('restores the previous max-height after measuring', () => {
    const panel = document.createElement('div');
    panel.style.maxHeight = '150px';
    document.body.appendChild(panel);

    measureNaturalPanelHeight(panel);

    expect(panel.style.maxHeight).toBe('150px');
    panel.remove();
  });

  it('leaves no max-height when the panel had none', () => {
    const panel = document.createElement('div');
    document.body.appendChild(panel);

    measureNaturalPanelHeight(panel);

    expect(panel.style.maxHeight).toBe('');
    panel.remove();
  });

  it('answers a valid number (jsdom has no layout: it is always 0)', () => {
    const panel = document.createElement('div');
    document.body.appendChild(panel);

    expect(measureNaturalPanelHeight(panel)).toBe(0);
    panel.remove();
  });

  it('restores the constraint even for an element that is not in the document', () => {
    const panel = document.createElement('div');
    panel.style.maxHeight = '75px';

    expect(measureNaturalPanelHeight(panel)).toBe(0);
    expect(panel.style.maxHeight).toBe('75px');
  });
});
