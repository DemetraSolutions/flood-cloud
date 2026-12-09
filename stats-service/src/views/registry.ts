import { ABC_VIEW } from './abc.ts';
import { ATTENTION_VIEW } from './attention.ts';
import { CATEGORY_ATTACH_VIEW } from './category-attach.ts';
import { DAILY_VIEW } from './daily.ts';
import { GROWTH_VIEW } from './growth.ts';
import { HEAT_VIEW } from './heat.ts';
import { MARGINS_VIEW } from './margins.ts';
import { PLACE_HOURS_VIEW } from './place-hours.ts';
import { PLACES_PROFILE_VIEW } from './places-profile.ts';
import { PRODUCT_PAIRS_VIEW } from './product-pairs.ts';
import { PRICE_TREND_VIEW } from './product-price-trend.ts';
import { PRODUCTS_BY_PLACE_VIEW } from './products-places.ts';
import type { ViewDefinition } from './registry-types.ts';
import { SHARE_VIEW } from './shares.ts';
import { STOPPED_PRODUCTS_VIEW } from './stopped-products.ts';
import { BALANCE_VIEW, TREND_VIEW } from './tgm.ts';
import { TODAY_PACE_VIEW } from './today-pace.ts';
import { WATERFALLS_VIEW } from './waterfall.ts';
import { YEAR_SEASONALITY_VIEW } from './year-seasonality.ts';

/**
 * The registry of the named views: the derived figures the pages of the backoffice computed from the answers, now computed here once for the backoffice and the
 * MCP. A view fixes its queries and its filters; the client gives only the perimeter, the parameters of the view and, for a view of two free sides, the
 * operators of each side. A new view is one more entry: the executor and the routes do not change.
 */
export const VIEWS: readonly ViewDefinition[] = [ABC_VIEW, MARGINS_VIEW, GROWTH_VIEW, WATERFALLS_VIEW, ATTENTION_VIEW, HEAT_VIEW, PLACE_HOURS_VIEW, SHARE_VIEW, DAILY_VIEW, BALANCE_VIEW, TREND_VIEW, TODAY_PACE_VIEW, PLACES_PROFILE_VIEW, YEAR_SEASONALITY_VIEW, PRODUCTS_BY_PLACE_VIEW, PRICE_TREND_VIEW, STOPPED_PRODUCTS_VIEW, CATEGORY_ATTACH_VIEW, PRODUCT_PAIRS_VIEW];

/**
 * The view of an id.
 *
 * @param id The id a request names.
 * @param registry The views (the registry by default).
 * @returns The view, `undefined` for an unknown id.
 */
export function viewOf(id: unknown, registry: readonly ViewDefinition[] = VIEWS): ViewDefinition | undefined {
  return registry.find((view) => view.id === id);
}
