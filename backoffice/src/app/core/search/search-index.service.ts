import { computed, inject, Service } from '@angular/core';
import { IconName } from '../../shared/ui/icon/icons';
import { GroupContext } from '../groups/group-context';
import { GroupFeatures } from '../groups/group-features';
import { I18nService } from '../i18n/i18n.service';
import { AccessContext, chooserQuery, isAllowed, menuLink } from '../layout/menu';
import { SessionService } from '../session/session.service';
import {
  buildSearchIndex,
  search,
  SearchDocument,
  SearchEntryKind,
  SearchIndex,
} from './search-engine';
import { SEARCH_ENTRIES, SearchEntry } from './search-entries';

/** Separator of the levels of a parent label ("Statistiche › Dashboard"). */
export const PARENT_SEPARATOR = ' › ';

/** Position of every entry in the list, the tie-break of equal scores. */
const ORDER: ReadonlyMap<string, number> = new Map(
  SEARCH_ENTRIES.map((entry, position) => [entry.id, position]),
);

/** A result of the search of the functions of the backoffice, ready to show and to open. */
export interface SearchResult {
  readonly id: string;
  /** Translated label. */
  readonly label: string;
  /** Translated path to the entry (menu group, page), when it has one. */
  readonly parentLabel?: string;
  /** Translated note on where the function is, for entries that cannot open the exact place. */
  readonly hint?: string;
  readonly kind: SearchEntryKind;
  readonly icon: IconName;
  /** Router link, resolved for the working group of the moment. */
  readonly link: string;
  /** Query parameters of the link (empty when none). */
  readonly queryParams: Readonly<Record<string, string>>;
}

/**
 * The searchable functions of the backoffice: the entries visible to the current user, indexed
 * for the search engine. The visibility is the one of the menu (`isAllowed`, with the permissions,
 * role, features and working group of the moment), so a hidden entry never reaches the engine
 * and nothing is revealed about it. The conditions of the manual (`manualOnly`) only decide what
 * the manual shows ({@link manualEntryIds}): they are never indexed, found or resolved. Everything is derived from signals: the results follow a
 * change of permissions, features, working group or language without a reload.
 */
@Service()
export class SearchIndexService {
  private readonly session = inject(SessionService);
  private readonly features = inject(GroupFeatures);
  private readonly groups = inject(GroupContext);
  private readonly i18n = inject(I18nService);

  /** Every entry the current user may use, the conditions of the manual included. */
  private readonly allowed = computed<readonly SearchEntry[]>(() => {
    const me = this.session.me();
    const context: AccessContext = {
      can: (permission) => this.session.can(permission),
      hasFeature: (feature) => this.features.enabled(feature),
      role: me?.role,
      hasGroup: this.groups.groupId() !== null,
      managesPermissions: me?.canManagePermissions === true,
    };
    return SEARCH_ENTRIES.filter((entry) => isAllowed(entry, context));
  });

  /** The searchable entries the current user may use: never the conditions of the manual. */
  readonly entries = computed<readonly SearchEntry[]>(() =>
    this.allowed().filter((entry) => entry.manualOnly !== true),
  );

  /**
   * The ids of every entry the current user may use, the conditions of the manual included
   * (`SearchEntry.manualOnly`): what decides the chapters and sections of the manual the user reads.
   */
  readonly manualEntryIds = computed<ReadonlySet<string>>(
    () => new Set(this.allowed().map((entry) => entry.id)),
  );

  private readonly byId = computed<ReadonlyMap<string, SearchEntry>>(
    () => new Map(this.entries().map((entry) => [entry.id, entry])),
  );

  private readonly index = computed<SearchIndex>(() =>
    buildSearchIndex(
      this.entries().map((entry): SearchDocument => {
        const parent = this.parentLabel(entry);
        return {
          id: entry.id,
          label: this.i18n.t(entry.labelKey),
          ...(parent === undefined ? {} : { parentLabel: parent }),
          keywords: entry.keywords,
          primaryFor: entry.primaryFor,
          kind: entry.kind,
          // The position in the list is the tie-break: the menu order first.
          order: ORDER.get(entry.id)!,
        };
      }),
    ),
  );

  /**
   * Searches the functions the user may use.
   *
   * @param query What the user typed or said.
   * @param limit Maximum number of results (the engine default when omitted).
   * @returns The results, best first; empty when nothing significant matches.
   */
  search(query: string, limit?: number): SearchResult[] {
    const groupId = this.groups.groupId();
    const entries = this.byId();
    // The index is built from the same entries, so every hit is one of them.
    return search(this.index(), query, limit).map(({ id }) =>
      this.toResult(entries.get(id)!, groupId),
    );
  }

  /**
   * The entry with the given id, resolved for the working group of the moment, when the user may
   * use it. Nothing is returned for an entry the user cannot see, so a caller cannot tell it
   * from one that does not exist.
   *
   * @param id Identifier of the entry.
   * @returns The result (link and query parameters included), or `undefined`.
   */
  resolve(id: string): SearchResult | undefined {
    const entry = this.byId().get(id);
    return entry === undefined ? undefined : this.toResult(entry, this.groups.groupId());
  }

  private toResult(entry: SearchEntry, groupId: string | null): SearchResult {
    const parent = this.parentLabel(entry);
    return {
      id: entry.id,
      label: this.i18n.t(entry.labelKey),
      ...(parent === undefined ? {} : { parentLabel: parent }),
      ...(entry.hintKey === undefined ? {} : { hint: this.i18n.t(entry.hintKey) }),
      kind: entry.kind,
      icon: entry.icon,
      link: menuLink(entry, groupId),
      queryParams: { ...chooserQuery(entry, groupId), ...entry.queryParams },
    };
  }

  private parentLabel(entry: SearchEntry): string | undefined {
    const keys = entry.parentLabelKey;
    if (keys === undefined) {
      return undefined;
    }
    return (typeof keys === 'string' ? [keys] : keys)
      .map((key) => this.i18n.t(key))
      .join(PARENT_SEPARATOR);
  }
}
