import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Icon } from '../../shared/ui/icon/icon';
import { planText } from '../activations/activations-stats.types';
import { formatCents } from '../activations/activations.types';
import { LatestActivation } from './home.types';

/** A latest activation ready to show. */
interface LatestRow {
  readonly key: string;
  readonly activation: LatestActivation;
  readonly kind: string;
  readonly when: string;
  readonly plan: string | null;
  readonly fee: string;
}

/**
 * The latest activations: what was activated (a place or an fLite account), when, for which
 * company and group (a link to the group when there is one), on which plan and with which fee.
 * Platform administrators also see the dealer.
 */
@Component({
  selector: 'fc-home-latest-activations',
  imports: [Icon, RouterLink, TPipe],
  templateUrl: './home-latest-activations.html',
  styleUrl: './home-latest-activations.css',
})
export class HomeLatestActivations {
  private readonly i18n = inject(I18nService);

  /** The activations, newest first. */
  readonly activations = input.required<readonly LatestActivation[]>();
  /** Whether the dealer of each activation is shown (platform administrators). */
  readonly showDealer = input(false);

  protected readonly rows = computed<LatestRow[]>(() =>
    this.activations().map((activation, index) => ({
      key: `${activation.activatedAt}-${index}`,
      activation,
      kind: this.i18n.t(
        activation.kind === 'place' ? 'HOME.ACTIVATIONS.KIND_PLACE' : 'HOME.ACTIVATIONS.KIND_FLITE',
      ),
      when: formatDate(activation.activatedAt, this.i18n.locale(), {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Europe/Rome',
      }),
      plan:
        activation.plan === null
          ? null
          : planText((key, params) => this.i18n.t(key, params), activation.plan),
      fee: formatCents(activation.monthlyCents, this.i18n.locale()),
    })),
  );
}
