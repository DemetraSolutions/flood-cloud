/**
 * Whether the UM elevation of a session is active.
 *
 * The UM modality (`PUT /v1/me/stats-um`) is an elevation tied to the session that obtained it, granted with the PIN of the user: it shows the statistics and the sales of type `sType` (not fiscal) of the backoffice. This is the only
 * place that decides when it is active, shared by the statistics and the sales.
 *
 * @param until End of the elevation of the session of the request (`res.locals.statsUmUntil`), `null` or `undefined` when the session has none.
 * @param now The current instant, in epoch milliseconds.
 * @returns `true` while `until` is in the future.
 */
export function isUmActive(until: Date | null | undefined, now: number): until is Date {
  return until !== null && until !== undefined && until.getTime() > now;
}
