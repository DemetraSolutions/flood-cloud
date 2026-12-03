/**
 * What the statistics service and the backend share about the guides, with no dependency at all (the backend type-checks and tests this file without the packages of the service).
 *
 * @module
 */

/** Path of the route that answers every guide in the language of the token (a plain JSON call, `POST` with the empty object as body). */
export const GUIDES_PATH = '/internal/v1/guides';

/** The identifier of a guide: a family (`glossary` for the shared concepts, otherwise the page) and one to four dot-separated names, e.g. `glossary.revenue` or `dashboard.byHour`. */
export const GUIDE_ID_PATTERN = /^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+){1,4}$/;

/** The longest identifier of a guide, in characters. */
export const GUIDE_ID_MAX_LENGTH = 80;

/** The longest text of a guide in one language, in characters. */
export const GUIDE_TEXT_MAX_LENGTH = 6000;

/** The family of the guides that explain a concept shared by many statistics. */
export const GLOSSARY_FAMILY = 'glossary';
