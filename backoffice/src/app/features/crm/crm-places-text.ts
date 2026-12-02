import { I18nService } from '../../core/i18n/i18n.service';

/**
 * The text of the stores a rule is worked out over: "Tutti i punti vendita" for none, otherwise
 * the names of the ones the user may read and "altri n punti vendita" for the rest (the stores
 * outside his perimeter are never named).
 *
 * @param i18n Translation service.
 * @param placeIds The `placeIds` of the rule.
 * @param parts What `CrmDefinitions.placesOf` found.
 */
export function placesText(
  i18n: I18nService,
  placeIds: readonly string[],
  parts: { readonly names: readonly string[]; readonly others: number },
): string {
  if (placeIds.length === 0) {
    return i18n.t('CRM.TAGS.PLACES_ALL');
  }
  const names = parts.names.join(', ');
  if (parts.others === 0) {
    return names;
  }
  const others = i18n.t('CRM.TAGS.PLACES_OTHERS', { count: parts.others });
  return names === '' ? others : `${names} + ${others}`;
}
