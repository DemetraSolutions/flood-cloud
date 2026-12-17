import { httpResource } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { GroupContext } from '../../core/groups/group-context';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Icon } from '../../shared/ui/icon/icon';
import { IntegratorGrant } from '../groups/integrator-grants/integrator-grant.types';
import { grantsUrl } from '../groups/integrator-grants/integrator-grants-api';

/**
 * Alert of the Home for the administrator of a group (SA, and only SA): a platform integrator was
 * authorized, changed or revoked on its behalf by Flood or by the dealer and it has not confirmed
 * it saw it. It links to the section where "Presa visione" is. PSA and dealers never see it. The
 * alert is a courtesy: if the check fails the page shows nothing rather than an error.
 */
@Component({
  selector: 'fc-home-integrator-alert',
  imports: [Icon, RouterLink, TPipe],
  templateUrl: './home-integrator-alert.html',
  styleUrl: './home-integrator-alert.css',
})
export class HomeIntegratorAlert {
  private readonly session = inject(SessionService);
  private readonly context = inject(GroupContext);

  /** The user is the administrator of a group who can read its grants. */
  protected readonly visible = computed(
    () =>
      this.session.me()?.role === 'SA' &&
      this.session.can('integratorGrants:read') &&
      this.context.groupId() !== null,
  );

  private readonly resource = httpResource<ApiPage<IntegratorGrant>>(() =>
    this.visible()
      ? {
          url: grantsUrl(this.context.groupId() as string),
          params: { pendingAcknowledgement: 'true', limit: 1 },
        }
      : undefined,
  );
  /** There is at least one change to see. */
  protected readonly pending = computed(
    () => this.resource.hasValue() && this.resource.value().data.length > 0,
  );
  protected readonly link = computed(() => [
    '/groups',
    this.context.groupId(),
    'settings',
    'integrator-grants',
  ]);
}
