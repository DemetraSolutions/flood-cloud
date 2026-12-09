import { Component, computed, inject, input } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { SessionService } from '../../core/session/session.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { Icon } from '../../shared/ui/icon/icon';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { GroupActions } from './group-actions';
import { GROUP_SECTIONS } from './group.types';
import { GroupSettingsState } from './group-settings-state';

export { GROUP_SECTIONS };

/**
 * Record of a group (`/groups/:groupId/settings`): the name, the state, a banner for a
 * suspended or trashed group, the actions on its state (platform administrator) and the
 * navigation between the sections, which are the child routes (general data, features,
 * integrations and the six catalogs). Sections are routes so that each can be linked, loaded on
 * demand and saved on its own.
 */
@Component({
  selector: 'fc-group-settings',
  imports: [
    Button,
    Can,
    ErrorState,
    GroupActions,
    Icon,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    StatusBadge,
    TPipe,
  ],
  providers: [GroupSettingsState],
  templateUrl: './group-settings.html',
  styleUrl: './group-settings.css',
})
export class GroupSettings {
  protected readonly state = inject(GroupSettingsState);
  protected readonly i18n = inject(I18nService);

  /** Route parameter. */
  readonly groupId = input.required<string>();

  private readonly session = inject(SessionService);
  protected readonly sections = computed(() =>
    GROUP_SECTIONS.filter(
      (section) => !('permission' in section) || this.session.can(section.permission),
    ),
  );
  /** PSA and dealers reach the record from the groups list; an SA has no list to go back to. */
  protected readonly hasList = computed(() => {
    const role = this.session.me()?.role;
    return role === 'PSA' || role === 'D';
  });
  protected readonly errorMessage = computed(() => {
    const error = this.state.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  constructor() {
    this.state.attach(this.groupId);
  }
}
