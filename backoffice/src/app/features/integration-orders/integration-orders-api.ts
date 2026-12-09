import { Service } from '@angular/core';

/** Paths of the orders of the integrations (`/v1/groups/{groupId}/integration-orders`), read only. */
@Service()
export class IntegrationOrdersApi {
  /**
   * Base path of the orders of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/integration-orders`;
  }

  /**
   * Path of one order.
   *
   * @param groupId The group.
   * @param orderId The order.
   */
  detailUrl(groupId: string, orderId: string): string {
    return `${this.baseUrl(groupId)}/${encodeURIComponent(orderId)}`;
  }
}
