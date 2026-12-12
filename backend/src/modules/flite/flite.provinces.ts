import type { Document } from 'mongodb';

/** The country whose provinces an fLite account may be in: the fLite app is Italian. */
export const FLITE_COUNTRY = 'IT';

/**
 * Builds the reader of the provinces of the country of the fLite accounts, from the countries of the platform: the codes of the areas of the country, upper case. When the country or its areas are not there (an environment that has not
 * loaded them) the provinces are not known and the answer is `null`: only the format of the code is then checked.
 *
 * @param findCountry Reads a country with its areas by code.
 * @returns A function that gives the set of the codes, or `null` when they are not known.
 */
export function createProvinceReader(findCountry: (code: string) => Promise<Document | null>): () => Promise<ReadonlySet<string> | null> {
  return async () => {
    const areas: unknown = (await findCountry(FLITE_COUNTRY))?.['areas'];
    const codes = Array.isArray(areas) ? (areas as unknown[]).flatMap((area) => (typeof area === 'object' && area !== null && typeof (area as { code?: unknown }).code === 'string' ? [(area as { code: string }).code.toUpperCase()] : [])) : [];
    return codes.length === 0 ? null : new Set(codes);
  };
}
