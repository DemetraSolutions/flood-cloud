import { httpResource } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import { GroupContext } from '../../core/groups/group-context';
import { I18nService } from '../../core/i18n/i18n.service';
import { SessionService } from '../../core/session/session.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { WidgetCard } from '../../shared/ui/widget-card/widget-card';
import { HomeCounterList } from './home-counter-list';
import { boxError, boxState } from './home-box';
import { CounterTile, groupTiles, GROUP_TILES, platformTiles, TileContext } from './home-counter-tiles';
import { DataResponse, GroupCounters, PlatformCounters } from './home.types';

/**
 * The counters of the Home, in a compact row of tiles. Platform administrators and dealers see
 * the counters of the platform and, once they work on a group, those of the group under its
 * name; the users of a group see their group's. A tile is a link to its list only when the user
 * can open it. Each row loads, fails (with a retry) and is empty on its own, and nothing is
 * requested for a row nobody would see.
 */
@Component({
  selector: 'fc-home-counters',
  imports: [HomeCounterList, TPipe, WidgetCard],
  templateUrl: './home-counters.html',
  styleUrl: './home-counters.css',
})
export class HomeCounters {
  private readonly session = inject(SessionService);
  private readonly context = inject(GroupContext);
  private readonly i18n = inject(I18nService);

  /** Platform administrators and dealers who can read the groups see the counters of the platform. */
  readonly showPlatform = computed(
    () => this.context.canChoose() && this.session.can('groups:read'),
  );
  /** The counters of a group need a group and at least one of the lists they count. */
  readonly showGroup = computed(
    () =>
      this.context.groupId() !== null && GROUP_TILES.some((tile) => this.session.can(tile.permission)),
  );

  protected readonly platform = httpResource<DataResponse<PlatformCounters>>(() =>
    this.showPlatform() ? '/v1/home/counters' : undefined,
  );
  protected readonly group = httpResource<DataResponse<GroupCounters>>(() => {
    const groupId = this.context.groupId();
    return this.showGroup() ? `/v1/groups/${groupId}/counters` : undefined;
  });

  private readonly tileContext = computed<TileContext>(() => ({
    can: (permission) => this.session.can(permission),
    t: (key, params) => this.i18n.t(key, params),
    language: this.i18n.locale(),
  }));
  protected readonly platformTiles = computed<CounterTile[]>(() =>
    this.platform.hasValue() ? platformTiles(this.platform.value().data, this.tileContext()) : [],
  );
  protected readonly groupTiles = computed<CounterTile[]>(() =>
    this.group.hasValue()
      ? groupTiles(this.group.value().data, this.context.groupId()!, this.tileContext())
      : [],
  );

  protected readonly platformState = boxState(this.platform, () => this.platformTiles().length === 0);
  protected readonly groupState = boxState(this.group, () => this.groupTiles().length === 0);
  protected readonly platformError = boxError(this.platform, this.i18n);
  protected readonly groupError = boxError(this.group, this.i18n);

  protected readonly platformTitle = computed(() =>
    this.i18n.t(
      this.session.me()?.role === 'PSA' ? 'HOME.COUNTERS.PLATFORM' : 'HOME.COUNTERS.PORTFOLIO',
    ),
  );
  /** The group's name, or a generic title while only its id is known. */
  protected readonly groupTitle = computed(
    () => this.context.groupName() || this.i18n.t('HOME.COUNTERS.GROUP'),
  );
}
