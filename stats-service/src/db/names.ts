import type { AppEnv } from '../config.ts';

/** What every database name depends on: the configured prefix and the execution environment. */
export interface DatabaseNameContext {
  /** Value of `DB_NAME_PREFIX` (possibly empty). */
  readonly prefix: string;
  /** Value of `APP_ENV`. */
  readonly appEnv: AppEnv;
}

/** Exactly 24 lowercase hexadecimal characters: the only accepted textual id. */
export const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/;

/**
 * Name of the common database. This module is the only place that builds database names.
 *
 * @param context Prefix and environment.
 * @returns `<prefix><appEnv>_common`.
 * @example
 * commonDatabaseName({ prefix: '', appEnv: 'development' }); // 'development_common'
 */
export function commonDatabaseName(context: DatabaseNameContext): string {
  return `${context.prefix}${context.appEnv}_common`;
}

/**
 * Name of the operational database of a group.
 *
 * @param context Prefix and environment.
 * @param groupId The group id as exactly 24 lowercase hex characters.
 * @returns `<prefix><appEnv>_<groupId>`.
 * @throws {Error} If `groupId` is not 24 lowercase hex characters.
 */
export function groupDatabaseName(context: DatabaseNameContext, groupId: string): string {
  if (!OBJECT_ID_PATTERN.test(groupId)) {
    throw new Error('Invalid group id: expected 24 lowercase hexadecimal characters');
  }
  return `${context.prefix}${context.appEnv}_${groupId}`;
}
