import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { clearText } from '../contacts/contacts.document.ts';

/**
 * The names of the users who made a page of records (closures, shifts, sales paid with vouchers), read from the users of the group: a user of another group, or that does not exist, is not found, so a record that names one shows no name.
 *
 * @param databases Database accessor.
 * @param access Verified access to the group.
 * @param ids The users, at most a page; none gives no names without a read.
 * @returns The name (first name and surname in clear, else the user name) by hexadecimal id; a user with no name is absent.
 * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
 */
export async function readOperatorNames(databases: Databases, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>> {
  if (ids.length === 0) {
    return new Map();
  }
  const found = await bounded(() => databases.common().collection('users').find({ _id: { $in: [...ids] }, groupId: access.groupId }, { projection: { name: 1, surname: 1, userName: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
  const names = found.map((user): [string, string] => [(user['_id'] as ObjectId).toHexString(), `${clearText(user['name'])} ${clearText(user['surname'])}`.trim() || clearText(user['userName'])]);
  return new Map(names.filter(([, name]) => name !== ''));
}
