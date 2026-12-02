import type { ObjectId } from 'mongodb';
import { fixtureId, legacyPermissions } from './legacy-fixtures.ts';
import type { OAuthWorld } from './mcp-oauth.ts';

/** One way a user stops being allowed to use an MCP credential, and how to undo it. */
export interface Harm {
  readonly label: string;
  /** The reason the credential is refused with. */
  readonly reason: string;
  /** The status `/mcp` answers. */
  readonly status: 401 | 403;
  readonly harm: (id: ObjectId) => Promise<unknown>;
  readonly heal: (id: ObjectId) => Promise<unknown>;
}

/**
 * The changes of a user (made behind the back of the hooks, straight in the database) that the checks of every use of a credential must see.
 *
 * @param w The world.
 */
export function harmsOf(w: OAuthWorld): Harm[] {
  const users = () => w.ctx.databases.common().collection('users');
  const groups = () => w.ctx.databases.common().collection('groups');
  const set = (id: ObjectId, fields: object) => users().updateOne({ _id: id }, { $set: fields });
  const groupId = w.world.group(0).groupId;
  const stats = (read: boolean) => legacyPermissions({ status: true, modules: { stats: { r: read, w: false } }, sub: {}, options: {} });
  return [
    { label: 'disabled', reason: 'userDenied', status: 401, harm: (id) => set(id, { status: false }), heal: (id) => set(id, { status: true }) },
    { label: 'in the trash', reason: 'userDenied', status: 401, harm: (id) => set(id, { trash: true }), heal: (id) => users().updateOne({ _id: id }, { $unset: { trash: '' } }) },
    { label: 'of a suspended group', reason: 'userDenied', status: 401, harm: () => groups().updateOne({ _id: groupId }, { $set: { status: false } }), heal: () => groups().updateOne({ _id: groupId }, { $set: { status: true } }) },
    { label: 'a role that is not SA', reason: 'roleNotAllowed', status: 401, harm: (id) => set(id, { role: 'CA', companyId: fixtureId('company', 1) }), heal: (id) => set(id, { role: 'SA' }) },
    { label: 'without stats:read', reason: 'scopeMissing', status: 403, harm: (id) => set(id, { permissions: stats(false) }), heal: (id) => set(id, { permissions: stats(true) }) },
  ];
}
