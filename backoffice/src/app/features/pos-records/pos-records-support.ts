import { HttpClient, httpResource } from '@angular/common/http';
import { computed, inject, resource, Signal } from '@angular/core';
import { ApiData } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { SessionService } from '../../core/session/session.service';
import { SelectOption } from '../../shared/ui/select/select';
import { abbreviateId } from '../activity-log/activity-log.types';
import { FilterValues } from '../documents/documents-query';
import { DASH } from '../documents/documents-format';
import { loadAll } from '../places/lookup-loader';
import { loadSaleNames, SaleNames } from '../sales/sale-names';
import { loadOperators } from '../stats/operators/operators-users';
import { CashDesk, RecordOperator } from './pos-records.types';

/**
 * The currency of the group (the first one of its lookup), `EUR` while it is read or when it is
 * not known. Call it in a field initializer.
 *
 * @param groupId The group.
 */
export function groupCurrency(groupId: () => string): Signal<string> {
  const currencies = httpResource<ApiData<{ code: string }[]>>(() => `/v1/groups/${encodeURIComponent(groupId())}/lookup/currencies`);
  return computed(() => (currencies.hasValue() ? (currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
}

/**
 * The names of the companies and stores of some rows (`null` until they are read, empty when the
 * user cannot read them). Call it in a field initializer.
 *
 * @param groupId The group.
 * @param rows What carries a company and a store.
 */
export function recordNames(groupId: () => string, rows: () => readonly { readonly companyId: string | null; readonly placeId: string | null }[]): Signal<SaleNames | null> {
  const reference = inject(ReferenceApi);
  const read = resource({
    params: () => (rows().length === 0 ? undefined : { groupId: groupId(), rows: rows() }),
    loader: ({ params }) => loadSaleNames(reference, params.groupId, params.rows),
  });
  return computed(() => (read.hasValue() ? read.value() : null));
}

/**
 * The name of a company or a store, the short id while the user cannot read the names, `—` while
 * they are read or when the record has none.
 *
 * @param names The names read.
 * @param kind Companies or stores.
 * @param id The id.
 */
export function nameOf(names: SaleNames | null, kind: keyof SaleNames, id: string | null): string {
  if (id === null || names === null) {
    return DASH;
  }
  return names[kind][id] ?? abbreviateId(id);
}

/** The choices of the filters of a page: the companies and operators only for who may read them. */
export interface FilterOptions {
  readonly companyOptions: Signal<SelectOption[] | null>;
  readonly placeOptions: Signal<SelectOption[]>;
  readonly operatorOptions: Signal<SelectOption[] | null>;
}

/**
 * The choices of the company, store and operator filters of a page. Call it in a field initializer.
 *
 * @param groupId The group.
 * @param filters The valid filters (the stores offered are the ones of the company chosen).
 */
export function filterOptions(groupId: () => string, filters: () => FilterValues): FilterOptions {
  const http = inject(HttpClient);
  const store = inject(ReferenceStore);
  const session = inject(SessionService);
  const places = resource({ params: groupId, loader: ({ params }) => loadAll(store, params, 'places') });
  const companies = resource({ params: () => (session.can('companies:read') ? groupId() : undefined), loader: ({ params }) => loadAll(store, params, 'companies') });
  const operators = resource({ params: () => (session.can('users:read') ? groupId() : undefined), loader: ({ params }) => loadOperators(http, params) });
  return {
    companyOptions: computed(() => (session.can('companies:read') ? (companies.hasValue() ? companies.value() : []).map((company) => ({ value: company.id, label: company.name })) : null)),
    placeOptions: computed(() => {
      const company = filters()['companyId'];
      return (places.hasValue() ? places.value() : []).filter((place) => company === undefined || place.companyId === company).map((place) => ({ value: place.id, label: place.name }));
    }),
    operatorOptions: computed(() => (session.can('users:read') ? (operators.hasValue() ? operators.value() : []).map((operator) => ({ value: operator.id, label: operator.label })) : null)),
  };
}

/**
 * A duration in minutes as hours and minutes ("2 h 15 min"), `—` for a shift still open.
 *
 * @param i18n Translation service.
 * @param minutes The minutes, `null` when unknown or open.
 */
export function durationText(i18n: I18nService, minutes: number | null): string {
  if (minutes === null) {
    return DASH;
  }
  return i18n.t('POS.DURATION', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/**
 * The name of the operator of a record, the short id when the user is no longer in the group.
 *
 * @param operator The operator, `null` when the record names none.
 */
export function operatorText(operator: RecordOperator | null): string {
  if (operator === null) {
    return DASH;
  }
  return operator.name ?? abbreviateId(operator.id);
}

/**
 * The name of a cash desk, its serial number when it has no name.
 *
 * @param desk The cash desk, `null` when the record has none.
 */
export function cashDeskText(desk: CashDesk | null): string {
  return desk?.name ?? desk?.serialNumber ?? DASH;
}
