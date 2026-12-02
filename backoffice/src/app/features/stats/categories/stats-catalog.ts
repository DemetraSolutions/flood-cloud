import { httpResource } from '@angular/common/http';
import { computed, inject, Injectable } from '@angular/core';
import { ApiData } from '../../../core/api/api.types';
import { Group } from '../../groups/group.types';
import { CATEGORIES_SEGMENT, CategoryNode } from '../../product-categories/category.types';
import { StatsFilters } from '../stats-filters';

/**
 * What the page of the categories reads besides the statistics: the tree of the categories of the
 * catalog (the rows of the statistics are by id, the names and the structure come from here) and
 * whether the group wants the tree closed at the start (`compressProductsCategories`). It is
 * provided by the page, below the shell of the statistics.
 *
 * Neither read is required: a user who may read the statistics but not the catalog gets
 * `nodes` as `null` (the table then lists the roots the statistics name) and the tree open.
 */
@Injectable()
export class StatsCatalog {
  private readonly filters = inject(StatsFilters);
  private readonly groupUrl = computed(
    () => `/v1/groups/${encodeURIComponent(this.filters.groupId()!)}`,
  );

  private readonly tree = httpResource<ApiData<CategoryNode[]>>(
    () => `${this.groupUrl()}/${CATEGORIES_SEGMENT}/tree`,
  );
  private readonly group = httpResource<ApiData<Group>>(() => this.groupUrl());

  /** The roots of the catalog, `null` while it is read and when it cannot be read. */
  readonly nodes = computed<readonly CategoryNode[] | null>(() =>
    this.tree.hasValue() ? this.tree.value().data : null,
  );
  /** The tree of the catalog is being read. */
  readonly loading = computed(() => this.tree.isLoading());
  /** The group asks for the categories closed at the start. */
  readonly compress = computed(
    () => this.group.hasValue() && this.group.value().data.statsSettings.compressProductsCategories,
  );
}
