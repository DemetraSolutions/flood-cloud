import { httpResource } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate, RowActionsTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { redirectTitleKey } from '../oauth-consent/oauth-consent.types';
import { McpGrantsApi } from './mcp-grants-api';
import { McpGrant } from './mcp-grants.types';
import { apiErrorOf } from './sessions';

/**
 * Apps connected to the data of the signed-in user through OAuth ("App collegate"): the list and
 * the revocation with confirmation. The title of an app derives from where it was authorized to
 * go back to; the name it declared is shown apart, marked as not verified.
 */
@Component({
  selector: 'fc-mcp-grants',
  imports: [
    Button,
    CellTemplate,
    ConfirmDialog,
    DataTable,
    ErrorState,
    PageHeader,
    RouterLink,
    RowActionsTemplate,
    TPipe,
  ],
  templateUrl: './mcp-grants.html',
  styleUrl: './mcp-grants.css',
})
export class McpGrants {
  private readonly api = inject(McpGrantsApi);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);

  protected readonly grants = httpResource<ApiData<McpGrant[]>>(() => '/v1/me/mcp-oauth-grants');
  protected readonly rows = computed(() => this.grants.value()?.data ?? []);
  protected readonly loadError = computed(() => apiErrorOf(this.grants.error()));
  protected readonly requestId = computed(() => this.loadError()?.requestId ?? null);
  protected readonly errorMessage = computed(() => {
    // Shown only on a failure, and every failure of an API call reaches here as an ApiError.
    return this.i18n.t(apiErrorMessageKey(this.loadError() as ApiError));
  });

  protected readonly columns = computed<TableColumn<McpGrant>[]>(() => [
    { key: 'app', header: this.i18n.t('MCP_GRANTS.APP') },
    { key: 'host', header: this.i18n.t('MCP_GRANTS.HOST'), cell: (row) => row.redirect.host },
    {
      key: 'createdAt',
      header: this.i18n.t('MCP_GRANTS.CREATED'),
      cell: (row) => this.date(row.createdAt),
    },
    {
      key: 'lastUsedAt',
      header: this.i18n.t('MCP_GRANTS.LAST_USED'),
      cell: (row) =>
        row.lastUsedAt === null ? this.i18n.t('MCP_GRANTS.NEVER') : this.date(row.lastUsedAt),
    },
    {
      key: 'expiresAt',
      header: this.i18n.t('MCP_GRANTS.EXPIRES'),
      cell: (row) => this.date(row.expiresAt),
    },
    {
      key: 'access',
      header: this.i18n.t('MCP_GRANTS.ACCESS'),
      cell: (row) =>
        this.i18n.t(row.customerTrends ? 'MCP_GRANTS.ACCESS_TRENDS' : 'MCP_GRANTS.ACCESS_STATS'),
    },
  ]);
  protected readonly rowKey = (row: McpGrant): string => row.id;

  protected readonly confirmOpen = signal(false);
  protected readonly target = signal<McpGrant | null>(null);
  protected readonly targetName = signal('');
  protected readonly busy = signal(false);

  protected appTitle(row: McpGrant): string {
    return this.i18n.t(redirectTitleKey(row.redirect), { host: row.redirect.host });
  }

  protected revokeLabel(row: McpGrant): string {
    return this.i18n.t('MCP_GRANTS.REVOKE_LABEL', { name: this.appTitle(row) });
  }

  protected ask(row: McpGrant): void {
    this.target.set(row);
    this.targetName.set(this.appTitle(row));
    this.confirmOpen.set(true);
  }

  protected async revoke(): Promise<void> {
    const target = this.target() as McpGrant;
    this.busy.set(true);
    try {
      await this.api.revoke(target.id);
      this.toast.success(this.i18n.t('MCP_GRANTS.REVOKED'));
      this.grants.reload();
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
