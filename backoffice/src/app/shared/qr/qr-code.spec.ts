import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { QrCode } from './qr-code';
import { MAX_QR_BYTES, encodeQr } from './qr-encoder';

@Component({
  imports: [QrCode],
  template: `<fc-qr-code [value]="value()" [label]="label()" [size]="size()" />`,
})
class Host {
  readonly value = signal('https://pay.example/t/abc');
  readonly label = signal('QR code of table 4');
  readonly size = signal(160);
}

function render() {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, root, view };
}

/** Rebuilds the modules from the path: one `M x y h n v1 h-n z` rectangle per run of dark modules. */
function modulesFromPath(path: string, side: number): boolean[][] {
  const modules = Array.from({ length: side - 8 }, () => new Array<boolean>(side - 8).fill(false));
  for (const match of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    const [x, y, length] = [Number(match[1]) - 4, Number(match[2]) - 4, Number(match[3])];
    expect(Number(match[4])).toBe(length);
    for (let i = 0; i < length; i++) {
      modules[y][x + i] = true;
    }
  }
  return modules;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('QrCode', () => {
  it('draws the symbol as one SVG path, named by the label and with the requested size', async () => {
    const { root, view } = render();
    await view();
    const svg = root.querySelector('svg')!;
    const expected = encodeQr('https://pay.example/t/abc').modules;
    const side = expected.length + 8;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('QR code of table 4');
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${side} ${side}`);
    expect(svg.getAttribute('width')).toBe('160');
    expect(svg.getAttribute('height')).toBe('160');
    expect(root.querySelectorAll('path').length).toBe(1);
    const path = root.querySelector('path')!.getAttribute('d')!;
    expect(path.startsWith('M4 4h7v1h-7z')).toBe(true);
    expect(modulesFromPath(path, side)).toEqual(expected);
    expect(root.querySelector('[role=alert]')).toBeNull();
  });

  it('builds no HTML from the value and sets no inline style or script', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.value.set('<img src=x onerror=alert(1)><script>1</script>');
    await view();
    expect(root.querySelector('img, script')).toBeNull();
    expect(root.querySelector('svg')!.hasAttribute('style')).toBe(false);
    expect(root.innerHTML).not.toContain('onerror');
  });

  it('follows the inputs', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.value.set('a');
    fixture.componentInstance.label.set('Other');
    fixture.componentInstance.size.set(96);
    await view();
    const svg = root.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 29 29');
    expect(svg.getAttribute('aria-label')).toBe('Other');
    expect(svg.getAttribute('width')).toBe('96');
  });

  it('says why there is no code when the text is too long, and draws nothing', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.value.set('a'.repeat(MAX_QR_BYTES + 1));
    await view();
    expect(root.querySelector('svg')).toBeNull();
    expect(root.querySelector('[role=alert]')!.textContent).toBe(
      `QR.ERROR.TOO_LONG {"max":${MAX_QR_BYTES}}`,
    );
  });
});
