import { HttpClient, HttpHeaders, httpResource } from '@angular/common/http';
import { computed, inject, Injectable, resource, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { ReferenceItem } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { SessionService } from '../../core/session/session.service';
import { loadAll } from '../places/lookup-loader';
import { StatsFilters } from '../stats/stats-filters';
import {
  BulkTagged,
  CrmFilter,
  CrmPreview,
  CrmSegmentDefinition,
  CrmTag,
  CustomerTagged,
  LibraryResult,
  RuleCatalog,
  TagRule,
  Versioned,
} from './crm-definitions.types';
import { CrmStale } from './crm.types';

const EMPTY_TAGS: readonly CrmTag[] = [];
const EMPTY_SEGMENTS: readonly CrmSegmentDefinition[] = [];

/**
 * The definitions of the CRM of the group in view (`/v1/groups/{groupId}/crm/…`): the rule
 * catalog, the tags and the saved segments, read once and kept in memory only while the CRM is
 * open (the shell provides this service, so it is dropped with it on logout, and the reads follow
 * the group of the URL, so a change of group reads again). Nothing is stored in the browser and
 * only ids go in the URLs.
 *
 * It also keeps, for the tag and segment lists, what the last reads of the customers found
 * "stale" (a definition that names a place, product or tag that is gone), and does the writes:
 * creation (with `Idempotency-Key`), modification and deletion (with `If-Match`), the suggested
 * libraries, the previews and the manual tagging.
 */
@Injectable()
export class CrmDefinitions {
  private readonly http = inject(HttpClient);
  private readonly filters = inject(StatsFilters);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);

  private readonly catalogResource = httpResource<ApiData<RuleCatalog>>(() => this.url('rule-catalog'));
  private readonly tagsResource = httpResource<ApiData<readonly CrmTag[]>>(() => this.url('tags'));
  private readonly segmentsResource = httpResource<ApiData<readonly CrmSegmentDefinition[]>>(
    () => this.url('segments'),
  );
  private readonly placesResource = resource({
    params: () => this.filters.groupId() ?? undefined,
    loader: ({ params }) => loadAll(this.store, params, 'places'),
  });
  private readonly staleState = signal<{ groupId: string | null; list: readonly CrmStale[] }>({
    groupId: null,
    list: [],
  });

  /** The user may define tags and segments (`crm:manage`: the group administrator). */
  readonly canManage = computed(() => this.session.can('crm:manage'));
  /** The user may set and remove manual tags (`crm:tag`). */
  readonly canTag = computed(() => this.session.can('crm:tag'));

  /** The catalog of the conditions, `null` until it is read. */
  readonly catalog = computed(() =>
    this.catalogResource.hasValue() ? this.catalogResource.value().data : null,
  );
  /** The tags of the group (empty until read). */
  readonly tags = computed(() =>
    this.tagsResource.hasValue() ? this.tagsResource.value().data : EMPTY_TAGS,
  );
  /** The saved segments of the group (empty until read). */
  readonly segments = computed(() =>
    this.segmentsResource.hasValue() ? this.segmentsResource.value().data : EMPTY_SEGMENTS,
  );
  /** The stores the user may read (the server filters them to the perimeter). */
  readonly places = computed<readonly ReferenceItem[]>(() =>
    this.placesResource.hasValue() ? this.placesResource.value() : [],
  );
  /** The tags by id, to resolve the names and colors of the tags of a customer. */
  readonly tagsById = computed<ReadonlyMap<string, CrmTag>>(
    () => new Map(this.tags().map((tag) => [tag.id, tag])),
  );
  /** The manual tags, the ones a user may set on a customer. */
  readonly manualTags = computed(() => this.tags().filter((tag) => tag.kind === 'manual'));

  /** The lists are being read for the first time. */
  readonly loading = computed(
    () => this.tagsResource.isLoading() || this.segmentsResource.isLoading(),
  );
  /** The failure of a read of a list or of the catalog, `null` when there is none. */
  readonly error = computed<unknown>(
    () => this.tagsResource.error() ?? this.segmentsResource.error() ?? this.catalogResource.error() ?? null,
  );

  /** What the last reads of customers found stale in this group. */
  readonly stale = computed<readonly CrmStale[]>(() => {
    const state = this.staleState();
    return state.groupId === this.filters.groupId() ? state.list : [];
  });

  /**
   * The stores a rule is worked out over, as text parts: the names of the ones the user may read
   * and how many others there are (stores outside his perimeter are never named).
   *
   * @param placeIds The `placeIds` of a rule (empty: every store).
   */
  placesOf(placeIds: readonly string[]): { readonly names: readonly string[]; readonly others: number } {
    const known = new Map(this.places().map((place) => [place.id, place.name]));
    const names = placeIds.flatMap((id) => (known.has(id) ? [known.get(id) as string] : []));
    return { names, others: placeIds.length - names.length };
  }

  /**
   * Remembers what a read of the customers found stale: a definition that names something that
   * is gone. The answer replaces the previous one for the group.
   *
   * @param list The `stale` of an answer.
   */
  noteStale(list: readonly CrmStale[] | undefined): void {
    this.staleState.set({ groupId: this.filters.groupId(), list: list ?? [] });
  }

  /** Reads the tags again (after a write). */
  reloadTags(): void {
    this.tagsResource.reload();
  }

  /** Reads the segments again (after a write). */
  reloadSegments(): void {
    this.segmentsResource.reload();
  }

  /** Reads the lists and the catalog again (after a failure). */
  reload(): void {
    this.tagsResource.reload();
    this.segmentsResource.reload();
    this.catalogResource.reload();
  }

  /** One tag with its version. */
  readTag(id: string): Promise<Versioned<CrmTag>> {
    return this.read<CrmTag>(`tags/${encodeURIComponent(id)}`);
  }

  /** One segment with its version. */
  readSegment(id: string): Promise<Versioned<CrmSegmentDefinition>> {
    return this.read<CrmSegmentDefinition>(`segments/${encodeURIComponent(id)}`);
  }

  /** Creates a tag (`201`, idempotent with the key). */
  createTag(body: object, key: string): Promise<Versioned<CrmTag>> {
    return this.create<CrmTag>('tags', body, key);
  }

  /** Changes a tag; the version read goes in `If-Match`. */
  updateTag(id: string, body: object, etag: string | null): Promise<Versioned<CrmTag>> {
    return this.update<CrmTag>(`tags/${encodeURIComponent(id)}`, body, etag);
  }

  /** Deletes a tag and its assignments (`204`). */
  deleteTag(id: string, etag: string | null): Promise<void> {
    return this.remove(`tags/${encodeURIComponent(id)}`, etag);
  }

  /** Creates a segment. */
  createSegment(body: object, key: string): Promise<Versioned<CrmSegmentDefinition>> {
    return this.create<CrmSegmentDefinition>('segments', body, key);
  }

  /** Changes a segment. */
  updateSegment(
    id: string,
    body: object,
    etag: string | null,
  ): Promise<Versioned<CrmSegmentDefinition>> {
    return this.update<CrmSegmentDefinition>(`segments/${encodeURIComponent(id)}`, body, etag);
  }

  /** Deletes a segment. */
  deleteSegment(id: string, etag: string | null): Promise<void> {
    return this.remove(`segments/${encodeURIComponent(id)}`, etag);
  }

  /** Adds the suggested tags the group does not have yet. */
  async addTagLibrary(): Promise<LibraryResult<CrmTag>> {
    const added = await this.post<LibraryResult<CrmTag>>('tags/library', {});
    this.reloadTags();
    return added;
  }

  /** Adds the suggested segments the group does not have yet. */
  async addSegmentLibrary(): Promise<LibraryResult<CrmSegmentDefinition>> {
    const added = await this.post<LibraryResult<CrmSegmentDefinition>>('segments/library', {});
    this.reloadSegments();
    return added;
  }

  /** How many customers a rule would tag today, with a sample; nothing is written. */
  previewTag(rule: TagRule): Promise<CrmPreview> {
    return this.post<CrmPreview>('tags/preview', { rule });
  }

  /** The same for the filter of a segment. */
  previewSegment(filter: CrmFilter): Promise<CrmPreview> {
    return this.post<CrmPreview>('segments/preview', { filter });
  }

  /** Adds and removes manual tags on one customer. */
  tagCustomer(customerId: string, add: readonly string[], remove: readonly string[]): Promise<CustomerTagged> {
    return this.post<CustomerTagged>('customer/tags', { customerId, add, remove });
  }

  /** The same for up to 500 customers; the key makes a retry safe. */
  tagCustomers(
    customerIds: readonly string[],
    add: readonly string[],
    remove: readonly string[],
    key: string,
  ): Promise<BulkTagged> {
    return this.post<BulkTagged>('customers/tags', { customerIds, add, remove }, key);
  }

  private url(path: string): string | undefined {
    const groupId = this.filters.groupId();
    return groupId === null
      ? undefined
      : `/v1/groups/${encodeURIComponent(groupId)}/crm/${path}`;
  }

  private target(path: string): string {
    return this.url(path) as string;
  }

  private async read<T>(path: string): Promise<Versioned<T>> {
    const response = await firstValueFrom(
      this.http.get<ApiData<T>>(this.target(path), { observe: 'response' }),
    );
    return { item: (response.body as ApiData<T>).data, etag: response.headers.get('ETag') };
  }

  private async create<T>(path: string, body: object, key: string): Promise<Versioned<T>> {
    const response = await firstValueFrom(
      this.http.post<ApiData<T>>(this.target(path), body, {
        observe: 'response',
        headers: new HttpHeaders({ 'Idempotency-Key': key }),
      }),
    );
    return { item: (response.body as ApiData<T>).data, etag: response.headers.get('ETag') };
  }

  private async update<T>(path: string, body: object, etag: string | null): Promise<Versioned<T>> {
    const response = await firstValueFrom(
      this.http.patch<ApiData<T>>(this.target(path), body, {
        observe: 'response',
        headers: etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag }),
      }),
    );
    return { item: (response.body as ApiData<T>).data, etag: response.headers.get('ETag') };
  }

  private async remove(path: string, etag: string | null): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(this.target(path), {
        headers: etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag }),
      }),
    );
  }

  private async post<T>(path: string, body: object, key?: string): Promise<T> {
    const response = await firstValueFrom(
      this.http.post<ApiData<T>>(this.target(path), body, {
        headers: key === undefined ? new HttpHeaders() : new HttpHeaders({ 'Idempotency-Key': key }),
      }),
    );
    return response.data;
  }
}
