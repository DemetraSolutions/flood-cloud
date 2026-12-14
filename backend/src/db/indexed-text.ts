/** The condition {@link indexedText} builds: the exact text, stated together with its type. */
export interface IndexedText {
  readonly $eq: string;
  readonly $type: 'string';
}

/**
 * The condition on a text field whose index is **partial on the texts** (`partialFilterExpression: { <field>: { $type: 'string' } }`). The server uses a partial index only when the filter states the condition of the index: the equality alone
 * is not enough, and the lookup would read the whole collection. It matches exactly the documents the equality matches, and an upsert still writes the text in the new document.
 *
 * @param value The text to look for.
 * @example
 * collection.findOne({ 'floodCloud.key': indexedText(key) });
 */
export const indexedText = (value: string): IndexedText => ({ $eq: value, $type: 'string' });
