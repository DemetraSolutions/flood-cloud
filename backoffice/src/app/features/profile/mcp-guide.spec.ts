import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { McpGuide } from './mcp-guide';

async function render(url = '/profile/mcp-guide', base: string | null = 'https://api.test') {
  TestBed.configureTestingModule({
    providers: [
      { provide: AppConfig, useValue: { apiBaseUrl: signal(base) } },
      provideRouter(
        [{ path: 'profile/mcp-guide', component: McpGuide }],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const search = () => new URLSearchParams(TestBed.inject(Router).url.split('?')[1] ?? '');
  const view = async () => {
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  const activeTab = () => root.querySelector('[role=tab][aria-selected=true]')?.id;
  const shown = () =>
    [...root.querySelectorAll<HTMLElement>('[role=tabpanel]')]
      .filter((panel) => !panel.hidden)
      .map((panel) => panel.id);
  const codes = (scope: ParentNode = root) =>
    [...scope.querySelectorAll('.code-block code')].map((c) => c.textContent);
  return { root, search, view, activeTab, shown, codes };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('McpGuide', () => {
  it('has the title, a back link, the requirements and the links to tokens and apps', async () => {
    const { root } = await render();
    expect(root.querySelector('h1')?.textContent).toBe('MCP_GUIDE.TITLE');
    const back = root.querySelector<HTMLAnchorElement>('a[fc-button]')!;
    expect(back.getAttribute('href')).toBe('/profile');
    expect(back.textContent).toBe('MCP_GUIDE.BACK');
    const requirements = root.querySelector('[aria-labelledby=guide-requirements]')!;
    expect(requirements.querySelectorAll('li')).toHaveLength(3);
    expect([...requirements.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/profile/mcp-tokens',
      '/profile/mcp-grants',
    ]);
  });

  it('shows the endpoint with a copy button', async () => {
    const { root, codes } = await render();
    expect(codes(root.querySelector('[aria-labelledby=guide-endpoint]')!)).toEqual([
      'https://api.test/mcp',
    ]);
  });

  it('shows no endpoint, snippet or tab, only an error, while the API base URL is unknown', async () => {
    const { root } = await render('/profile/mcp-guide', null);
    expect(root.querySelector('fc-error-state')?.textContent).toContain(
      'MCP_GUIDE.NO_ENDPOINT.TITLE',
    );
    expect(root.querySelector('fc-error-state button')).toBeNull();
    expect(root.querySelector('.code-block')).toBeNull();
    expect(root.querySelector('fc-copy-button')).toBeNull();
    expect(root.querySelector('[role=tablist]')).toBeNull();
    expect(root.querySelector('[aria-labelledby=guide-requirements]')).not.toBeNull();
  });

  it('exposes labelled tabs and panels, with Claude open by default', async () => {
    const { root, activeTab, shown } = await render();
    const tabs = [...root.querySelectorAll('[role=tab]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      'MCP_GUIDE.TAB.CLAUDE',
      'MCP_GUIDE.TAB.CODEX',
      'MCP_GUIDE.TAB.ANTIGRAVITY',
    ]);
    expect(root.querySelector('[role=tablist]')?.getAttribute('aria-label')).toBe(
      'MCP_GUIDE.CLIENTS',
    );
    for (const tab of tabs) {
      const panel = root.querySelector(`#${tab.getAttribute('aria-controls')}`)!;
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
    }
    expect(activeTab()).toBe('mcp-guide-tab-claude');
    expect(shown()).toEqual(['mcp-guide-panel-claude']);
  });

  it('opens the tab of the URL and ignores an unknown one', async () => {
    const codex = await render('/profile/mcp-guide?client=codex');
    expect(codex.activeTab()).toBe('mcp-guide-tab-codex');
    expect(codex.shown()).toEqual(['mcp-guide-panel-codex']);
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const unknown = await render('/profile/mcp-guide?client=nope');
    expect(unknown.activeTab()).toBe('mcp-guide-tab-claude');
  });

  it('puts the tab in the URL when it changes, and drops it for Claude', async () => {
    const { root, search, view, activeTab, shown } = await render();
    root.querySelector<HTMLButtonElement>('#mcp-guide-tab-antigravity')!.click();
    await view();
    expect(search().get('client')).toBe('antigravity');
    expect(activeTab()).toBe('mcp-guide-tab-antigravity');
    expect(shown()).toEqual(['mcp-guide-panel-antigravity']);
    root.querySelector<HTMLButtonElement>('#mcp-guide-tab-claude')!.click();
    await view();
    expect(search().has('client')).toBe(false);
    expect(shown()).toEqual(['mcp-guide-panel-claude']);
  });

  it('shows the Claude steps and commands with the endpoint, never a real token', async () => {
    const { root, codes } = await render();
    const web = root.querySelector('[aria-labelledby=guide-claude-web]')!;
    expect(web.querySelectorAll('ol.step-list > li')).toHaveLength(4);
    expect(codes(web)).toEqual(['https://api.test/mcp']);
    expect(web.querySelector('a')?.getAttribute('href')).toBe('/profile/mcp-grants');
    const code = root.querySelector('[aria-labelledby=guide-claude-code]')!;
    expect(codes(code)).toEqual([
      "claude mcp add --transport http flood 'https://api.test/mcp'",
      `claude mcp add --transport http flood 'https://api.test/mcp' --header "Authorization: Bearer <TOKEN>"`,
    ]);
    expect(code.querySelector('.warning')?.textContent).toContain(
      'MCP_GUIDE.CLAUDE.CODE.STEP3_WARNING',
    );
  });

  it('shows the Codex file and both environment commands', async () => {
    const { root, codes } = await render('/profile/mcp-guide?client=codex');
    const panel = root.querySelector('#mcp-guide-panel-codex')!;
    expect(panel.querySelectorAll('ol.step-list > li')).toHaveLength(4);
    expect(codes(panel)).toEqual([
      '[mcp_servers.flood]\nurl = "https://api.test/mcp"\nbearer_token_env_var = "FLOOD_MCP_TOKEN"',
      'export FLOOD_MCP_TOKEN="<TOKEN>"',
      'setx FLOOD_MCP_TOKEN "<TOKEN>"',
    ]);
    expect(panel.querySelector('a')?.getAttribute('href')).toBe('/profile/mcp-tokens');
  });

  it('shows the Antigravity JSON with the placeholder', async () => {
    const { root, codes } = await render('/profile/mcp-guide?client=antigravity');
    const panel = root.querySelector('#mcp-guide-panel-antigravity')!;
    expect(panel.querySelectorAll('ol.step-list > li')).toHaveLength(5);
    expect(codes(panel)[1]).toBe('chmod 600 ~/.gemini/config/mcp_config.json');
    expect(JSON.parse(codes(panel)[0]!)).toEqual({
      mcpServers: {
        flood: {
          serverUrl: 'https://api.test/mcp',
          headers: { Authorization: 'Bearer <TOKEN>' },
        },
      },
    });
  });

  it('is accessible: numbers are decorative, code is focusable, every copy button is named', async () => {
    const { root } = await render();
    for (const number of root.querySelectorAll('.step-number')) {
      expect(number.getAttribute('aria-hidden')).toBe('true');
    }
    for (const pre of root.querySelectorAll('.code-block pre')) {
      expect(pre.getAttribute('tabindex')).toBe('0');
    }
    const copies = [...root.querySelectorAll('fc-copy-button button')];
    expect(copies).toHaveLength(9);
    for (const copy of copies) {
      expect(copy.hasAttribute('aria-label')).toBe(false);
      expect(copy.querySelector('.visually-hidden')?.textContent).toMatch(
        /^ MCP_GUIDE\.COPY|^ MCP_GUIDE\.ENDPOINT/,
      );
    }
    const ids = [...root.querySelectorAll('.code-block pre')].map((pre) =>
      pre.getAttribute('aria-labelledby'),
    );
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(root.querySelector(`#${id}`)?.textContent?.trim()).not.toBe('');
    }
    for (const section of root.querySelectorAll('section')) {
      expect(root.querySelector(`#${section.getAttribute('aria-labelledby')}`)).not.toBeNull();
    }
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('[aria-labelledby=guide-security]')?.textContent).toContain(
      'MCP_GUIDE.SECURITY.TEXT',
    );
  });
});
