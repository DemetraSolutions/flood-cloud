import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { LinkButton } from '../../shared/ui/button/link-button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { CopyButton } from '../../shared/ui/copy-button/copy-button';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { TabItem, TabList } from '../../shared/ui/tab-list/tab-list';
import {
  ANTIGRAVITY_CHMOD_COMMAND,
  antigravityConfig,
  claudeCodeOAuthCommand,
  claudeCodeTokenCommand,
  codexConfig,
  codexEnvCommand,
  codexEnvCommandWindows,
} from './mcp-client-snippets';

/** The assistants of the guide, in tab order; the dictionary has `MCP_GUIDE.TAB.<ID>` for each. */
const CLIENTS = ['claude', 'codex', 'antigravity'] as const;
type Client = (typeof CLIENTS)[number];

/**
 * Step-by-step guide (`/profile/mcp-guide`, group administrators) to connect Claude, Codex or
 * Antigravity to the MCP server: requirements, the server address and one tab per assistant, each
 * with ready-to-copy commands and files. The snippets use the placeholder `<TOKEN>`: a real token
 * is shown only once, in the dialog that follows its creation. Without the server address (the API
 * base URL is unknown) no snippet is shown, only an error. The tab lives in the URL (`client`).
 */
@Component({
  selector: 'fc-mcp-guide',
  imports: [
    CopyButton,
    ErrorState,
    LinkButton,
    NgTemplateOutlet,
    PageHeader,
    RouterLink,
    TabList,
    TPipe,
  ],
  templateUrl: './mcp-guide.html',
  styleUrl: './mcp-guide.css',
})
export class McpGuide {
  private readonly config = inject(AppConfig);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);

  /** The `client` query parameter, bound by the router. */
  readonly client = input<string>();

  /** URL of the MCP endpoint: the API base URL plus `/mcp`; `null` while the base URL is unknown. */
  protected readonly endpoint = computed(() => {
    const base = this.config.apiBaseUrl();
    return base === null ? null : `${base}/mcp`;
  });

  protected readonly tabs = computed<TabItem[]>(() =>
    CLIENTS.map((id) => ({ id, label: this.i18n.t(`MCP_GUIDE.TAB.${id.toUpperCase()}`) })),
  );
  /** The tab of the URL when it is one of the assistants, Claude otherwise. */
  protected readonly active = computed<Client>(
    () => CLIENTS.find((id) => id === this.client()) ?? 'claude',
  );

  /** The texts to copy; `null` without the server address, which hides them all. */
  protected readonly snippets = computed(() => {
    const endpoint = this.endpoint();
    return endpoint === null
      ? null
      : {
          endpoint,
          claudeOAuth: claudeCodeOAuthCommand(endpoint),
          claudeToken: claudeCodeTokenCommand(endpoint),
          codexToml: codexConfig(endpoint),
          antigravity: antigravityConfig(endpoint),
        };
  });
  protected readonly codexEnv = codexEnvCommand();
  protected readonly codexEnvWindows = codexEnvCommandWindows();
  protected readonly antigravityChmod = ANTIGRAVITY_CHMOD_COMMAND;

  protected select(id: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { client: id === 'claude' ? null : id },
      queryParamsHandling: 'merge',
    });
  }
}
