import { Component, computed, input } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { BadgeTone, StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { IntegratorStatus } from './integrator.types';

const TONES: Record<IntegratorStatus, BadgeTone> = {
  active: 'success',
  suspended: 'warning',
  revoked: 'danger',
};

/** The status of an integrator as a badge: active, suspended or revoked for good. */
@Component({
  selector: 'fc-integrator-status-badge',
  imports: [StatusBadge, TPipe],
  template: `<fc-status-badge [tone]="tone()">{{
    'INTEGRATORS.STATUS.' + status().toUpperCase() | t
  }}</fc-status-badge>`,
})
export class IntegratorStatusBadge {
  /** The status to show. */
  readonly status = input.required<IntegratorStatus>();
  protected readonly tone = computed(() => TONES[this.status()]);
}
