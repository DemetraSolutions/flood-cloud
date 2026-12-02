import type { ObjectId } from 'mongodb';
import type { TestDatabases } from './mongo.ts';

/** An elevation that never ends in a test. */
export const UM_FOREVER = new Date('2100-01-01T00:00:00.000Z');
/** An elevation that has ended. */
export const UM_EXPIRED = new Date('2000-01-01T00:00:00.000Z');

/**
 * Controls the UM elevation (`sessions.statsUmUntil`) of the sessions of the users of a test file. By default every call of an actor is made with an active elevation (the tests of the sales that ask for `nonFiscal=include` need it);
 * a test turns it off or ends it for an actor with {@link UmControl.set} and gives the default back with {@link UmControl.reset}.
 */
export interface UmControl {
  /** Writes the elevation of the actor (the default one, or the one a test chose) in his sessions; call it before each request. */
  apply(actor: ObjectId): Promise<void>;
  /** Chooses the elevation of an actor from now on: `null` for none, a date for the end of it. */
  set(actor: ObjectId, until: Date | null): void;
  /** Gives the default (active) elevation back to every actor. */
  reset(): void;
}

/**
 * @param ctx The test databases.
 * @param tokenOf Makes sure the actor has a session (the login) and returns its token.
 */
export function createUmControl(ctx: TestDatabases, tokenOf: (actor: ObjectId) => Promise<string>): UmControl {
  const chosen = new Map<string, Date | null>();
  return {
    apply: async (actor) => {
      await tokenOf(actor);
      const key = actor.toHexString();
      await ctx.databases.common().collection('sessions').updateMany({ userId: actor }, { $set: { statsUmUntil: chosen.has(key) ? chosen.get(key)! : UM_FOREVER } });
    },
    set: (actor, until) => {
      chosen.set(actor.toHexString(), until);
    },
    reset: () => chosen.clear(),
  };
}
