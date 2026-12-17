import { HIDDEN_CHARACTERS, object, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { MAX_GS1_INPUT } from '../../shared/gs1/gs1.ts';

/** No control, format or invisible character ({@link HIDDEN_CHARACTERS}: C0 and C1 controls, line and paragraph separators, zero-width and bidirectional marks) except GS (`\x1d`), which a scanner sends for FNC1 in a GS1 string. */
const SCANNED = new RegExp(`^[^${HIDDEN_CHARACTERS.source.slice(1, -1).replace('\\u0000-\\u001F', '\\u0000-\\u001C\\u001E-\\u001F')}]+$`);

/**
 * The query of the scan of a code: the scanned text, 1 to {@link MAX_GS1_INPUT} characters, kept exactly as sent (no trim, no normalization: it is a barcode, not a text).
 */
export const scanQuery = object({ code: string({ min: 1, max: MAX_GS1_INPUT, normalize: false, pattern: SCANNED }) });

/** The validated query of the scan. */
export type ScanQuery = Infer<typeof scanQuery>;
