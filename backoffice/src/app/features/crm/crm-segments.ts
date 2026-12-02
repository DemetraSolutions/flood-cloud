import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { apiErrorOf } from '../profile/sessions';
import { StatsFilters } from '../stats/stats-filters';
import { CrmDefinitions } from './crm-definitions';
import { CrmSegmentDefinition } from './crm-definitions.types';

/**
 * The saved segments of the CRM (`groups/:groupId/crm/segments`): a segment is a saved filter of
 * the customers, never stored on them. Each row has "Apri clienti", which opens the directory
 * with the segment applied (only its id goes in the URL), and, for the group administrator
 * (`crm:manage`), "Modifica", "Nuovo segmento" and "Aggiungi segmenti suggeriti". A segment
 * can be "non disponibile" (it needs contact data or the margin the reader may not read) or
 * "da rivedere" (the last read found something it names gone).
 */
@Component({
  selector: 'fc-crm-segments',
  imports: [Button, Can, CellTemplate, DataTable, ErrorState, RouterLink, StatusBadge, TPipe],
  templateUrl: './crm-segments.html',
  styleUrl: './crm-tags.css',
})
export class CrmSegments {
  protected readonly definitions = inject(CrmDefinitions);
  protected readonly filters = inject(StatsFilters);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);

  protected readonly adding = signal(false);
  protected readonly rows = this.definitions.segments;
  protected readonly failure = computed(() => {
    const error = this.definitions.error();
    if (error === null) {
      return null;
    }
    const known = apiErrorOf(error);
    return this.i18n.t(known === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(known));
  });
  protected readonly requestId = computed(() => apiErrorOf(this.definitions.error())?.requestId ?? null);

  protected readonly columns = computed<TableColumn<CrmSegmentDefinition>[]>(() => {
    const col = (key: string) => this.i18n.t(`CRM.SEGMENTS.COLUMN.${key}`);
    return [
      { key: 'name', header: col('NAME') },
      { key: 'description', header: col('DESCRIPTION'), hideNarrow: true, cell: (row) => row.description ?? '–' },
      { key: 'state', header: col('STATE') },
    ];
  });
  protected readonly rowKey = (segment: CrmSegmentDefinition): string => segment.id;

  protected readonly newRoute = computed(() => [
    '/groups',
    this.filters.groupId() as string,
    'crm',
    'segments',
    'new',
  ]);

  protected editRoute(segment: CrmSegmentDefinition): string[] {
    return ['/groups', this.filters.groupId() as string, 'crm', 'segments', segment.id];
  }

  /** The directory with the segment applied: only its id is in the URL. */
  protected customersRoute(): string[] {
    return ['/groups', this.filters.groupId() as string, 'crm', 'customers'];
  }

  protected staleOf(segment: CrmSegmentDefinition): string[] {
    return this.definitions
      .stale()
      .filter((entry) => entry.kind === 'segment' && entry.id === segment.id)
      .map((entry) => this.i18n.t(`CRM.STALE.${entry.reason}`));
  }

  protected async addLibrary(): Promise<void> {
    this.adding.set(true);
    try {
      const result = await this.definitions.addSegmentLibrary();
      this.toast.success(
        this.i18n.t('CRM.SEGMENTS.LIBRARY_DONE', {
          added: result.added.length,
          skipped: result.skipped.length,
        }),
      );
    } catch (error) {
      this.toast.error(failureMessage(this.i18n, error));
    } finally {
      this.adding.set(false);
    }
  }
}
