import type { Document, Filter } from 'mongodb';
import type { Feature } from '../groups/features.ts';
import type { ProductFamily } from './products.mapper.ts';

/**
 * The filter of the family a list of products shows: the products (ordinary, exempt and the ones with no type), the services, tobaccos-games-monopoly, or the modifiers (`variant.status` exactly `true`, whatever their type).
 *
 * @param family The family.
 */
export function familyFilter(family: ProductFamily): Filter<Document> {
  switch (family) {
    case 'products':
      return { 'variant.status': { $ne: true }, type: { $in: ['product', 'exempt', null] } };
    case 'services':
      return { 'variant.status': { $ne: true }, type: 'service' };
    case 'tgm':
      return { 'variant.status': { $ne: true }, type: { $in: ['tobaccos', 'games', 'monopoly'] } };
    case 'modifiers':
      return { 'variant.status': true };
  }
}

/** The feature of the group each family that is not the ordinary products needs: a family whose feature is off is not shown anywhere. */
export const FAMILY_FEATURES: Readonly<Record<Exclude<ProductFamily, 'products'>, Feature>> = Object.freeze({ services: 'services', modifiers: 'productsVariants', tgm: 'tobaccosGamesMonopoly' });
