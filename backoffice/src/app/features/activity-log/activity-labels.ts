import type { I18nService } from '../../core/i18n/i18n.service';
import type { BadgeTone } from '../../shared/ui/status-badge/status-badge';
import {
  abbreviateId,
  actionLabelKey,
  ACTIVITY_ACTIONS,
  ActivityActor,
  ActivityCategory,
  ActivityOutcome,
  otherActorLabel,
} from './activity-log.types';

/** What the labels need from the translation service. */
type Translator = Pick<I18nService, 't'>;

/** Tone of the badge of each category. */
export const CATEGORY_TONES: Readonly<Record<ActivityCategory, BadgeTone>> = {
  data: 'info',
  security: 'warning',
  error: 'danger',
};

/** Tone of the badge of each outcome. */
export const OUTCOME_TONES: Readonly<Record<ActivityOutcome, BadgeTone>> = {
  success: 'success',
  failure: 'danger',
  denied: 'warning',
};

/**
 * The label of an action; an action that is not in the catalog is shown as it is.
 *
 * @param i18n Translation service.
 * @param action Action code as the backend sends it (`auth.loginSucceeded`).
 */
export function activityActionLabel(i18n: Translator, action: string): string {
  return ACTIVITY_ACTIONS.includes(action) ? i18n.t(actionLabelKey(action)) : action;
}

/** The label of a category (`Dati`, `Sicurezza`, `Errori`). */
export function activityCategoryLabel(i18n: Translator, category: ActivityCategory): string {
  return i18n.t(`ACTIVITY.CATEGORY.${category.toUpperCase()}`);
}

/** The label of an outcome (`Riuscita`, `Fallita`, `Negata`). */
export function activityOutcomeLabel(i18n: Translator, outcome: ActivityOutcome): string {
  return i18n.t(`ACTIVITY.OUTCOME.${outcome.toUpperCase()}`);
}

/**
 * Who did it: the user name, or only the role when a higher-ranked actor is hidden by the server,
 * or the abbreviated id when the name is unknown; the other kinds of actor have their own label.
 *
 * @param i18n Translation service.
 * @param actor The actor of the entry.
 */
export function activityActorName(i18n: Translator, actor: ActivityActor): string {
  const { kind, username, id, role } = actor;
  if (kind !== 'user') {
    return otherActorLabel(i18n, actor);
  }
  return (
    username ?? (id === null ? (role === null ? '' : i18n.t(`ROLE.${role}`)) : abbreviateId(id))
  );
}
