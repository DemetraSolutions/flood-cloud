import { formatNumber } from '../../core/i18n/format';
import { Language } from '../../core/i18n/language';
import { Translate } from '../activations/activations.types';
import { GroupCounters, PlatformCounters } from './home.types';

/** The most a counter of a group counts (the server stops there and says so). */
export const COUNTER_CAP = 100_000;

/** A counter of the Home: what it counts, its value and, when the user can open the list, where it leads. */
export interface CounterTile {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /** Short remark under the value ("di cui 2 demo"), `null` when there is none. */
  readonly note: string | null;
  /** Router link of the list; `null` when the user cannot open it. */
  readonly link: string | null;
}

/** What the tiles are built with: the user's permissions, the texts and the language. */
export interface TileContext {
  readonly can: (permission: string) => boolean;
  readonly t: Translate;
  readonly language: Language;
}

interface TileDefinition {
  readonly id: string;
  readonly label: string;
  readonly permission: string;
}

/** The counters of a group: the key of the answer, the list it counts and the permission to read it. */
export const GROUP_TILES = [
  { id: 'companies', label: 'HOME.COUNTERS.COMPANIES', permission: 'companies:read' },
  { id: 'places', label: 'HOME.COUNTERS.PLACES', permission: 'places:read' },
  { id: 'users', label: 'HOME.COUNTERS.USERS', permission: 'users:read' },
  { id: 'products', label: 'HOME.COUNTERS.PRODUCTS', permission: 'products:read' },
  { id: 'contacts', label: 'HOME.COUNTERS.CONTACTS', permission: 'contacts:read' },
] as const satisfies readonly (TileDefinition & { id: keyof GroupCounters })[];

/** The counters of the platform, with the list each one leads to (it does not depend on a group). */
const PLATFORM_TILES = [
  { id: 'groups', label: 'HOME.COUNTERS.GROUPS', permission: 'groups:read', link: '/groups/list' },
  { id: 'companies', label: 'HOME.COUNTERS.COMPANIES', permission: 'companies:read', link: '/companies' },
  { id: 'places', label: 'HOME.COUNTERS.PLACES', permission: 'places:read', link: '/places' },
  { id: 'users', label: 'HOME.COUNTERS.USERS', permission: 'users:read', link: '/users' },
  { id: 'fliteAccounts', label: 'HOME.COUNTERS.FLITE', permission: 'flite:read', link: '/flite' },
  { id: 'dealers', label: 'HOME.COUNTERS.DEALERS', permission: 'dealers:read', link: '/dealers' },
] as const satisfies readonly (TileDefinition & { id: keyof PlatformCounters; link: string })[];

/**
 * The tiles of the platform counters, in reading order. A counter that is `null` is not shown;
 * the groups tile says how many of them are demo groups.
 *
 * @param counters The counters.
 * @param context Permissions, texts and language.
 */
export function platformTiles(counters: PlatformCounters, context: TileContext): CounterTile[] {
  return PLATFORM_TILES.flatMap((tile) => {
    const value = counters[tile.id];
    if (value === null) {
      return [];
    }
    return [
      {
        id: tile.id,
        label: context.t(tile.label),
        value: formatNumber(value, context.language),
        note:
          tile.id === 'groups' && counters.demoGroups > 0
            ? context.t('HOME.COUNTERS.DEMO', {
                count: formatNumber(counters.demoGroups, context.language),
              })
            : null,
        link: context.can(tile.permission) ? tile.link : null,
      },
    ];
  });
}

/**
 * The tiles of the counters of a group. A counter that is `null` is not shown; one that stopped
 * at the limit reads "oltre 100.000".
 *
 * @param counters The counters.
 * @param groupId The group, for the links.
 * @param context Permissions, texts and language.
 */
export function groupTiles(
  counters: GroupCounters,
  groupId: string,
  context: TileContext,
): CounterTile[] {
  return GROUP_TILES.flatMap((tile) => {
    const value = counters[tile.id];
    if (value === null) {
      return [];
    }
    const text = formatNumber(value, context.language);
    return [
      {
        id: tile.id,
        label: context.t(tile.label),
        value: counters.capped.includes(tile.id) ? context.t('HOME.COUNTERS.OVER', { value: text }) : text,
        note: null,
        link: context.can(tile.permission) ? `/groups/${groupId}/${tile.id}` : null,
      },
    ];
  });
}
