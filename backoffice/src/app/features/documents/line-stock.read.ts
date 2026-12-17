import { inject, resource, ResourceRef } from '@angular/core';
import { DocumentEditorApi } from './editor/editor-api';
import { ProductTracking } from './lot-serials';

/** What to read: the group and the products (ids, sorted, separated by commas). */
export interface TrackingTarget {
  readonly groupId: string;
  readonly ids: string;
}

/**
 * Reads how some products are tracked and their lots (`GET …/products/{id}` and `…/lots`), once
 * for each product while the owner of the resource lives. A product that could not be read makes the
 * resource fail (a later read asks for it again). Call it in an injection context.
 *
 * @param target What to read, `undefined` to read nothing.
 */
export function trackedProductsRead(target: () => TrackingTarget | undefined): ResourceRef<ReadonlyMap<string, ProductTracking> | undefined> {
  const api = inject(DocumentEditorApi);
  const cache = new Map<string, Promise<ProductTracking>>();
  return resource({
    params: target,
    loader: async ({ params }): Promise<ReadonlyMap<string, ProductTracking>> => {
      const ids = params.ids.split(',');
      const infos = await Promise.all(
        ids.map((id) => {
          const known = cache.get(id) ?? api.tracking(params.groupId, id);
          cache.set(id, known);
          known.catch(() => cache.delete(id));
          return known;
        }),
      );
      return new Map(ids.map((id, at) => [id, infos[at]]));
    },
  });
}
