import { I18nService } from '../../core/i18n/i18n.service';
import { PLANS } from './place.types';

/**
 * The label of a plan; a value the interface does not know (a historical plan of the legacy
 * system, even an empty string) is shown as it is stored.
 *
 * @param i18n Translation service.
 * @param plan The plan as stored.
 */
export function planText(i18n: I18nService, plan: string): string {
  return (PLANS as readonly string[]).includes(plan)
    ? i18n.t(`PLACES.PLAN.${plan.toUpperCase().replace('-', '_')}`)
    : plan;
}
