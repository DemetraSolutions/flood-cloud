import { TestBed } from '@angular/core/testing';
import { emulateNativeDialog } from '../../../testing/dialog';
import { I18nService } from '../../core/i18n/i18n.service';
import { McpTokenSecret } from './mcp-token-secret';

const SECRET = 'fc_mcp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE'; // gitleaks:allow (fake test value)

function render() {
  emulateNativeDialog();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(McpTokenSecret);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const instance = fixture.componentInstance;
  const view = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const button = (text: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
  const secretOf = () => (instance as unknown as { secret(): string | null }).secret();
  return { fixture, root, instance, view, button, secretOf };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('McpTokenSecret', () => {
  it('shows nothing until a secret is given, and copying then does nothing', async () => {
    const { root, view, instance } = render();
    await view();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    expect(root.textContent).not.toContain('fc_mcp_');
    await (instance as unknown as { copy(): Promise<void> }).copy();
  });

  it('shows the secret once, with the token name and the warning', async () => {
    const { root, instance, view } = render();
    instance.show('Claude', SECRET);
    await view();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(root.querySelector('code')?.textContent).toBe(SECRET);
    expect(root.textContent).toContain('MCP_TOKENS.SECRET.INTRO {"name":"Claude"}');
    expect(root.querySelector('[role=note]')?.textContent).toContain('MCP_TOKENS.SECRET.WARNING');
  });

  it('copies the secret, announces it and only then allows closing', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { root, instance, view, button } = render();
    instance.show('Claude', SECRET);
    await view();
    expect(button('COMMON.CLOSE').disabled).toBe(true);
    button('MCP_TOKENS.SECRET.COPY').click();
    await view();
    expect(writeText).toHaveBeenCalledWith(SECRET);
    expect(root.querySelector('[role=status]')?.textContent).toBe('MCP_TOKENS.SECRET.COPIED');
    expect(button('COMMON.CLOSE').disabled).toBe(false);
  });

  it('says so when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    const { root, instance, view, button } = render();
    instance.show('Claude', SECRET);
    await view();
    button('MCP_TOKENS.SECRET.COPY').click();
    await view();
    expect(root.querySelector('[role=status]')?.textContent).toBe('MCP_TOKENS.SECRET.COPY_FAILED');
    expect(button('COMMON.CLOSE').disabled).toBe(true);
  });

  it('forgets the secret when the dialog is closed after acknowledging', async () => {
    const { root, instance, view, button, secretOf } = render();
    instance.show('Claude', SECRET);
    await view();
    const box = root.querySelector<HTMLInputElement>('fc-checkbox input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await view();
    button('COMMON.CLOSE').click();
    await view();
    expect(secretOf()).toBeNull();
    expect(root.textContent).not.toContain(SECRET);
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('forgets the secret when the dialog closes with Esc', async () => {
    const { root, instance, view, secretOf } = render();
    instance.show('Claude', SECRET);
    await view();
    root.querySelector('dialog')!.close();
    await view();
    expect(secretOf()).toBeNull();
  });

  it('forgets the secret when the component is destroyed', async () => {
    const { fixture, instance, view, secretOf } = render();
    instance.show('Claude', SECRET);
    await view();
    fixture.destroy();
    expect(secretOf()).toBeNull();
  });
});
