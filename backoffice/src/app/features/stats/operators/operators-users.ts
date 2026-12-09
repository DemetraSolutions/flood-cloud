import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ApiPage } from '../../../core/api/api.types';
import { UserRecord } from '../../users/user.types';

/** An operator the statistics can be limited to. */
export interface Operator {
  readonly id: string;
  /** "Surname name", the username when the user has neither. */
  readonly label: string;
}

/** Pages of 100 users read at most: the list of operators is read whole, but never without a limit. */
export const MAX_OPERATOR_PAGES = 5;

/** The name of an operator the way the statistics write it: surname and name, or the username. */
export function operatorLabel(
  user: Pick<UserRecord, 'firstName' | 'lastName' | 'username'>,
): string {
  const name = [user.lastName, user.firstName]
    .filter((part) => part !== null && part !== '')
    .join(' ');
  return name === '' ? user.username : name;
}

/**
 * The users of a group who are not hidden from the statistics (the others are never offered as
 * a filter there), page by page up to {@link MAX_OPERATOR_PAGES} pages. It needs `users:read`.
 *
 * @param http The HTTP client.
 * @param groupId Group of the users.
 * @param includeHidden Whether the users hidden from the statistics are kept too: `true` only
 * for management control pages (the rooms log), which are not statistics and show every user.
 */
export async function loadOperators(
  http: HttpClient,
  groupId: string,
  includeHidden = false,
): Promise<Operator[]> {
  const operators: Operator[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const params: Record<string, string | number> = { limit: 100, sort: 'username' };
    if (cursor !== null) {
      params['cursor'] = cursor;
    }
    const page: ApiPage<UserRecord> = await firstValueFrom(
      http.get<ApiPage<UserRecord>>(`/v1/groups/${encodeURIComponent(groupId)}/users`, { params }),
    );
    operators.push(
      ...page.data
        .filter((user) => includeHidden || !user.hiddenInStats)
        .map((user) => ({ id: user.id, label: operatorLabel(user) })),
    );
    cursor = page.page.next;
    pages++;
  } while (cursor !== null && pages < MAX_OPERATOR_PAGES);
  return operators;
}
