import type { McpLanguage } from './mcp.types.ts';

/**
 * The language of the fixed texts of the MCP server for the language of a user: Italian when it is Italian (`it`, `it-IT`...) or when he has none, English for every other language.
 *
 * @param language The `language` of the user, `undefined` when he cannot be read.
 * @returns `it` or `en`.
 */
export function mcpLanguageOf(language: string | undefined): McpLanguage {
  return language === undefined || language.toLowerCase().startsWith('it') ? 'it' : 'en';
}
