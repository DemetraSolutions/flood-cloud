import { httpResource } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { AppConfig } from '../../core/config/app-config';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { CopyButton } from '../../shared/ui/copy-button/copy-button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate, RowActionsTemplate } from '../../shared/ui/data-table/table-templates';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { BadgeTone, StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { McpTokenCreate } from './mcp-token-create';
import { McpTokenSecret } from './mcp-token-secret';
import { McpTokensApi } from './mcp-tokens-api';
import { CreatedMcpToken, McpToken, mcpTokenState, McpTokenState } from './mcp-tokens.types';
import { apiErrorOf } from './sessions';

const STATE_TONES: Readonly<Record<McpTokenState, BadgeTone>> = {
  active: 'success',
  expired: 'neutral',
  revoked: 'danger',
};

/**
 * Personal MCP tokens of the signed-in SA: the list, the creation (name, lifetime, password; the
 * secret is shown once in a dialog) and the revocation with confirmation. It also shows the server
 * address (with a copy button) and points to the connection guide. When the security policy has MCP tokens off (the server
 * answers `403 FEATURE_DISABLED` on creation) an explanation replaces the create button; the list
 * stays so that existing tokens can still be revoked.
 */
@Component({
  selector: 'fc-mcp-tokens',
  imports: [
    Button,
    CellTemplate,
    ConfirmDialog,
    CopyButton,
    DataTable,
    EmptyState,
    ErrorState,
    LinkButton,
    McpTokenCreate,
    McpTokenSecret,
    PageHeader,
    RouterLink,
    RowActionsTemplate,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './mcp-tokens.html',
  styleUrl: './mcp-tokens.css',
})
export class McpTokens {
  private readonly api = inject(McpTokensApi);
  private readonly config = inject(AppConfig);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly tokens = httpResource<ApiData<McpToken[]>>(() => '/v1/me/mcp-tokens');
  protected readonly rows = computed(() => this.tokens.value()?.data ?? []);
  protected readonly loadError = computed(() => apiErrorOf(this.tokens.error()));
  protected readonly requestId = computed(() => this.loadError()?.requestId ?? null);
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  /** Set when the server refused a creation because the security policy turned MCP tokens off. */
  protected readonly disabled = signal(false);
  protected readonly createOpen = signal(false);

  /** URL of the MCP endpoint: the API base URL plus `/mcp`; `null` while the base URL is unknown. */
  protected readonly endpoint = computed(() => {
    const base = this.config.apiBaseUrl();
    return base === null ? null : `${base}/mcp`;
  });

  protected readonly columns = computed<TableColumn<McpToken>[]>(() => [
    { key: 'name', header: this.i18n.t('MCP_TOKENS.NAME'), cell: (row) => row.name },
    { key: 'prefix', header: this.i18n.t('MCP_TOKENS.PREFIX'), cell: (row) => `${row.prefix}…` },
    {
      key: 'createdAt',
      header: this.i18n.t('MCP_TOKENS.CREATED'),
      cell: (row) => this.date(row.createdAt),
    },
    {
      key: 'expiresAt',
      header: this.i18n.t('MCP_TOKENS.EXPIRES'),
      cell: (row) => this.date(row.expiresAt),
    },
    {
      key: 'lastUsedAt',
      header: this.i18n.t('MCP_TOKENS.LAST_USED'),
      cell: (row) =>
        row.lastUsedAt === null ? this.i18n.t('MCP_TOKENS.NEVER') : this.date(row.lastUsedAt),
    },
    {
      key: 'access',
      header: this.i18n.t('MCP_TOKENS.ACCESS'),
      cell: (row) =>
        this.i18n.t(row.customerTrends ? 'MCP_TOKENS.ACCESS_TRENDS' : 'MCP_TOKENS.ACCESS_STATS'),
    },
    { key: 'state', header: this.i18n.t('MCP_TOKENS.STATE') },
  ]);
  protected readonly rowKey = (row: McpToken): string => row.id;

  protected readonly confirmOpen = signal(false);
  protected readonly target = signal<McpToken | null>(null);
  /** Name of the token to revoke, for the confirmation text. */
  protected readonly targetName = signal('');
  protected readonly busy = signal(false);

  protected isActive(row: McpToken): boolean {
    return mcpTokenState(row, new Date()) === 'active';
  }

  protected stateTone(row: McpToken): BadgeTone {
    return STATE_TONES[mcpTokenState(row, new Date())];
  }

  protected stateLabel(row: McpToken): string {
    return this.i18n.t(`MCP_TOKENS.STATE_${mcpTokenState(row, new Date()).toUpperCase()}`);
  }

  protected revokeLabel(row: McpToken): string {
    return this.i18n.t('MCP_TOKENS.REVOKE_LABEL', { name: row.name });
  }

  protected ask(row: McpToken): void {
    this.target.set(row);
    this.targetName.set(row.name);
    this.confirmOpen.set(true);
  }

  /** A token was created: its secret goes to the one-time dialog and the list is refreshed. */
  protected onCreated(created: CreatedMcpToken, secretDialog: McpTokenSecret): void {
    secretDialog.show(created.name, created.token);
    this.tokens.reload();
  }

  protected onDisabled(): void {
    this.disabled.set(true);
  }

  protected async revoke(): Promise<void> {
    const target = this.target() as McpToken;
    this.busy.set(true);
    try {
      await this.api.revoke(target.id);
      this.toast.success(this.i18n.t('MCP_TOKENS.REVOKED'));
      this.tokens.reload();
    } catch (error) {
      this.toast.error(failureMessage(this.i18n, error));
    } finally {
      this.busy.set(false);
      this.confirmOpen.set(false);
    }
  }

  private date(value: string): string {
    return formatDate(value, this.i18n.language() ?? DEFAULT_LANGUAGE, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }
}
