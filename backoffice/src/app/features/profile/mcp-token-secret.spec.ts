import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { emulateNativeDialog } from '../../../testing/dialog';
import { AppConfig } from '../../core/config/app-config';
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

  describe('ready configuration', () => {
    const copyOf = (root: HTMLElement, panel: string, index = 0) =>
      root.querySelectorAll<HTMLButtonElement>(`#mcp-secret-panel-${panel} fc-copy-button button`)[
        index
      ];
    const codeOf = (root: HTMLElement, panel: string) =>
      [...root.querySelectorAll(`#mcp-secret-panel-${panel} code`)].map((c) => c.textContent);

    async function open(writeText = vi.fn().mockResolvedValue(undefined)) {
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      TestBed.configureTestingModule({
        providers: [{ provide: AppConfig, useValue: { apiBaseUrl: signal('https://api.test') } }],
      });
      const ctx = render();
      ctx.instance.show('Claude', SECRET);
      await ctx.view();
      return { ...ctx, writeText };
    }

    it('shows the snippets of the three assistants with the real token', async () => {
      const { root } = await open();
      expect(root.querySelector('#mcp-secret-config')?.textContent).toBe(
        'MCP_TOKENS.SECRET.CONFIG_TITLE',
      );
      expect(
        [...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent?.trim()),
      ).toEqual([
        'MCP_TOKENS.SECRET.CONFIG_CLAUDE_CODE',
        'MCP_TOKENS.SECRET.CONFIG_CODEX',
        'MCP_TOKENS.SECRET.CONFIG_ANTIGRAVITY',
      ]);
      expect(codeOf(root, 'claude-code')).toEqual([
        "claude mcp add --transport http flood 'https://api.test/mcp'",
        `claude mcp add --transport http flood 'https://api.test/mcp' --header "Authorization: Bearer ${SECRET}"`,
      ]);
      expect(codeOf(root, 'codex')).toEqual([
        '[mcp_servers.flood]\nurl = "https://api.test/mcp"\nbearer_token_env_var = "FLOOD_MCP_TOKEN"',
        `export FLOOD_MCP_TOKEN="${SECRET}"`,
        `setx FLOOD_MCP_TOKEN "${SECRET}"`,
      ]);
      expect(JSON.parse(codeOf(root, 'antigravity')[0]!)).toEqual({
        mcpServers: {
          flood: {
            serverUrl: 'https://api.test/mcp',
            headers: { Authorization: `Bearer ${SECRET}` },
          },
        },
      });
    });

    it('mentions the guide as plain text, with no link that would leave the dialog', async () => {
      const { root } = await open();
      expect(root.querySelector('.config a')).toBeNull();
      expect(root.querySelector('.config')?.textContent).toContain(
        'MCP_TOKENS.SECRET.CONFIG_GUIDE_TEXT',
      );
    });

    it('warns about the shell history and the shell files', async () => {
      const { root } = await open();
      expect(root.querySelector('#mcp-secret-panel-claude-code .warning')?.textContent).toContain(
        'CONFIG_CLAUDE_CODE_WARNING',
      );
      expect(root.querySelector('#mcp-secret-panel-codex .warning')?.textContent).toContain(
        'CONFIG_CODEX_WARNING',
      );
    });

    it('hides the whole section, not the secret, while the API base URL is unknown', async () => {
      vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() } });
      const ctx = render();
      ctx.instance.show('Claude', SECRET);
      await ctx.view();
      expect(ctx.root.querySelector('.config')).toBeNull();
      expect(ctx.root.querySelector('fc-copy-button')).toBeNull();
      expect(ctx.root.querySelector('.secret code')?.textContent).toBe(SECRET);
    });

    it('switches between the assistants and starts again from Claude Code', async () => {
      const { root, instance, view } = await open();
      const shown = () =>
        [...root.querySelectorAll<HTMLElement>('.config [role=tabpanel]')]
          .filter((panel) => !panel.hidden)
          .map((panel) => panel.id);
      expect(shown()).toEqual(['mcp-secret-panel-claude-code']);
      root.querySelector<HTMLButtonElement>('#mcp-secret-tab-antigravity')!.click();
      await view();
      expect(shown()).toEqual(['mcp-secret-panel-antigravity']);
      instance.show('Other', SECRET);
      await view();
      expect(shown()).toEqual(['mcp-secret-panel-claude-code']);
    });

    it('counts a copy of a snippet with the token as having saved it', async () => {
      const { root, view, button, writeText } = await open();
      expect(button('COMMON.CLOSE').disabled).toBe(true);
      copyOf(root, 'claude-code', 1).click();
      await view();
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining(SECRET));
      expect(button('COMMON.CLOSE').disabled).toBe(false);
    });

    it.each([
      ['codex', 1],
      ['codex', 2],
      ['antigravity', 0],
    ])('counts a copy of the %s block with the token as saved', async (panel, index) => {
      const { root, view, button } = await open();
      root.querySelector<HTMLButtonElement>(`#mcp-secret-tab-${panel}`)!.click();
      await view();
      copyOf(root, panel, index).click();
      await view();
      expect(button('COMMON.CLOSE').disabled).toBe(false);
    });

    it('does not count a copy of the browser authorization command, which has no token', async () => {
      const { root, view, button } = await open();
      copyOf(root, 'claude-code', 0).click();
      await view();
      expect(button('COMMON.CLOSE').disabled).toBe(true);
    });

    it('does not count a copy of the Codex file, which has no token', async () => {
      const { root, view, button, writeText } = await open();
      root.querySelector<HTMLButtonElement>('#mcp-secret-tab-codex')!.click();
      await view();
      copyOf(root, 'codex', 0).click();
      await view();
      expect(writeText).toHaveBeenCalledWith(expect.not.stringContaining(SECRET));
      expect(button('COMMON.CLOSE').disabled).toBe(true);
    });

    it('keeps the acknowledgment closed when the clipboard refuses a snippet', async () => {
      const { root, view, button } = await open(vi.fn().mockRejectedValue(new Error('denied')));
      copyOf(root, 'claude-code', 1).click();
      await view();
      expect(root.querySelectorAll('fc-copy-button [role=status]')[1]?.textContent?.trim()).toBe(
        'COMMON.COPY_FAILED',
      );
      expect(button('COMMON.CLOSE').disabled).toBe(true);
    });

    it('is accessible: labelled tabs and panels, focusable code, named copy buttons', async () => {
      const { root } = await open();
      expect(root.querySelector('.config')?.getAttribute('aria-labelledby')).toBe(
        'mcp-secret-config',
      );
      for (const tab of root.querySelectorAll('.config [role=tab]')) {
        const panel = root.querySelector(`#${tab.getAttribute('aria-controls')}`)!;
        expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
      }
      for (const pre of root.querySelectorAll('.config pre')) {
        expect(pre.getAttribute('tabindex')).toBe('0');
      }
      const ids = [...root.querySelectorAll('.config pre')].map((pre) =>
        pre.getAttribute('aria-labelledby'),
      );
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(root.querySelector(`#${id}`)?.tagName).toBe('P');
      }
      for (const copy of root.querySelectorAll('.config fc-copy-button button')) {
        expect(copy.hasAttribute('aria-label')).toBe(false);
        expect(copy.querySelector('.visually-hidden')?.textContent).toMatch(
          /^ MCP_(TOKENS\.SECRET|GUIDE)\./,
        );
      }
    });

    it('removes the snippets, and every trace of the token, when the secret is forgotten', async () => {
      const { root, view, instance } = await open();
      root.querySelector('dialog')!.close();
      await view();
      expect(root.querySelector('.config')).toBeNull();
      expect(root.textContent).not.toContain(SECRET);
      expect((instance as unknown as { snippets(): unknown }).snippets()).toBeNull();
    });
  });
});
