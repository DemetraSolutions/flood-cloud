/**
 * The inert integration placeholder of the legacy POS.
 *
 * The product dropped one integration, but the legacy POS still reads, with no guard, `settings.integrations.<key>.status` of a group and `integrations.<key>.status` of a place. A new document therefore keeps being born with
 * the placeholder switched off, exactly in the shape the legacy writes it. Nothing else of the backend knows the integration: it is not a provider of the group, it is neither read nor written (not by `/v1` and not by the
 * context of the store), and the values already stored in existing documents are never touched, read or written.
 *
 * Remove this module, and the places that spread its constants into a new document, when the legacy POS is retired.
 */

/** The key of the inert integration inside the `integrations` containers of the documents the legacy POS reads. */
export const INERT_INTEGRATION_KEY = 'easyappear';

/** The capitalized spelling of the key that some legacy documents have instead of {@link INERT_INTEGRATION_KEY}: like the key itself, it is never read, never written and never removed. */
export const INERT_INTEGRATION_VARIANT_KEY = 'easyAppear';

/** The inert integration of a new group (`settings.integrations.<key>`): switched off, with no key. */
export const INERT_GROUP_INTEGRATION: Readonly<{ status: false; apiKey: null }> = Object.freeze({ status: false, apiKey: null });

/** The inert integration of a new place (`integrations.<key>`): switched off, with no token. */
export const INERT_PLACE_INTEGRATION: Readonly<{ status: false; appToken: null }> = Object.freeze({ status: false, appToken: null });

/** The inert integration flag of a new product or product category (`integrations.<key>`): `false`, never touched again. */
export const INERT_CATALOG_INTEGRATION_FLAG = false;

/** The dotted path of the inert flag inside a product or product category document. */
export const INERT_CATALOG_INTEGRATION_PATH = `integrations.${INERT_INTEGRATION_KEY}`;
