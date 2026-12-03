import { TestBed } from '@angular/core/testing';
import { InfoContent } from './info-content';

async function render(text: string): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(InfoContent);
  fixture.componentRef.setInput('text', text);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('InfoContent', () => {
  it('draws headings, paragraphs, lists and bold spans as real elements', async () => {
    const root = await render(
      'Intro **bold** end.\n**Section**\n- plain item\n- **bold** item\n<b>not markup</b>',
    );

    expect(root.querySelector('h5')?.textContent).toBe('Section');
    expect(root.querySelector('p strong')?.textContent).toBe('bold');
    expect(root.querySelectorAll('li')).toHaveLength(2);
    expect(root.querySelector('li strong')?.textContent).toBe('bold');
    expect(root.textContent).toContain('plain item');
    // Text is text: a tag typed in it is shown, never parsed.
    expect(root.querySelector('b')).toBeNull();
    expect(root.textContent).toContain('<b>not markup</b>');
  });

  it('draws nothing for an empty text', async () => {
    const root = await render('');
    expect(root.children).toHaveLength(0);
  });
});
