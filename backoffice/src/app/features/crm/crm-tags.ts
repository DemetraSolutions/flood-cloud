import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Can } from '../../core/auth/can';
import { apiErrorMessageKey } from '../../core/api/api-error';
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
import { CrmTag } from './crm-definitions.types';
import { placesText } from './crm-places-text';
import { CrmTagChip } from './crm-tag-chip';

/**
 * The tags of the CRM (`groups/:groupId/crm/tags`): name and color, whether the tag is set by
 * hand or automatic, the mode of an automatic one (computed at every read, or earned for good),
 * the stores its rule looks at and the badges "non disponibile" (the rule needs contact data the
 * reader may not read) and "da rivedere" (the last read found a place, product, tag or window of
 * the rule gone). The definitions are the group administrator's (`crm:manage`): only he sees
 * "Nuovo tag", "Modifica" and "Aggiungi tag suggeriti"; whoever reads the CRM reads the list.
 */
@Component({
  selector: 'fc-crm-tags',
  imports: [Button, Can, CellTemplate, CrmTagChip, DataTable, ErrorState, RouterLink, StatusBadge, TPipe],
  templateUrl: './crm-tags.html',
  styleUrl: './crm-tags.css',
})
export class CrmTags {
  protected readonly definitions = inject(CrmDefinitions);
  protected readonly filters = inject(StatsFilters);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);

  protected readonly adding = signal(false);
  protected readonly rows = this.definitions.tags;
  protected readonly failure = computed(() => {
    const error = this.definitions.error();
    return error === null
      ? null
      : this.i18n.t(apiErrorOf(error) === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(apiErrorOf(error)!));
  });
  protected readonly requestId = computed(() => apiErrorOf(this.definitions.error())?.requestId ?? null);

  protected readonly columns = computed<TableColumn<CrmTag>[]>(() => {
    const col = (key: string) => this.i18n.t(`CRM.TAGS.COLUMN.${key}`);
    return [
      { key: 'name', header: col('NAME') },
      { key: 'kind', header: col('KIND'), cell: (tag) => this.kindText(tag) },
      { key: 'places', header: col('PLACES'), hideNarrow: true, cell: (tag) => this.placesOf(tag) },
      { key: 'state', header: col('STATE') },
    ];
  });

  protected readonly rowKey = (tag: CrmTag): string => tag.id;

  protected editRoute(tag: CrmTag): string[] {
    return ['/groups', this.filters.groupId() as string, 'crm', 'tags', tag.id];
  }

  protected readonly newRoute = computed(() => [
    '/groups',
    this.filters.groupId() as string,
    'crm',
    'tags',
    'new',
  ]);

  /** The reasons the last reads found a tag stale, as texts. */
  protected staleOf(tag: CrmTag): string[] {
    return this.definitions
      .stale()
      .filter((entry) => entry.kind === 'tag' && entry.id === tag.id)
      .map((entry) => this.i18n.t(`CRM.STALE.${entry.reason}`));
  }

  protected async addLibrary(): Promise<void> {
    this.adding.set(true);
    try {
      const result = await this.definitions.addTagLibrary();
      this.toast.success(
        this.i18n.t('CRM.TAGS.LIBRARY_DONE', {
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

  private kindText(tag: CrmTag): string {
    return tag.rule === null
      ? this.i18n.t('CRM.TAGS.KIND.manual')
      : this.i18n.t(`CRM.TAGS.MODE.${tag.rule.mode}`);
  }

  private placesOf(tag: CrmTag): string {
    return tag.rule === null
      ? '–'
      : placesText(this.i18n, tag.rule.placeIds, this.definitions.placesOf(tag.rule.placeIds));
  }
}
