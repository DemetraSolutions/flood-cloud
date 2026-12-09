import { hasPermission } from './policy.ts';
import type { PermissionHolder } from './policy.ts';

/**
 * Whether a user may use the aggregated trends of the customers with an AI client (step ST23c): the same permission that opens the customers' section of the backoffice (`crm:read`, with the ceiling of the role and the matrix of the user). It is
 * asked in every place that offers the choice (the consent of an OAuth connection, the creation of a personal token), on every call of the tool and again, by the statistics module, before an answer goes out. The scope of the credential is the other half of the rule:
 * the permission alone is never enough, and the scope alone neither.
 *
 * @param principal Role and effective permissions of the user.
 * @returns `true` when the user may read the customers' section.
 */
export const canUseCustomerTrends = (principal: PermissionHolder): boolean => hasPermission(principal, 'crm:read');
