/** The URL segment of the CRM under `/groups/{groupId}`. */
export const CRM_SEGMENT = 'crm';

/** The resources of the CRM: the directory of the customers, the card of one customer, the overview and the upcoming birthdays. */
export const CRM_RESOURCES = Object.freeze(['customers', 'customer', 'overview', 'birthdays'] as const);

/** A resource of the CRM. */
export type CrmResource = (typeof CRM_RESOURCES)[number];

/** The resources that can be exported (as CSV, XLSX or PDF): the directory, the overview and the birthdays. The card of a customer cannot. */
export type CrmExportResource = Exclude<CrmResource, 'customer'>;

/** What the paths of the CRM on the statistics service start with. Only this module builds them: the statistics module, the MCP server and every other one know nothing of them. */
const CRM_SERVICE_PREFIX = '/internal/v1/crm';

/** The paths a call of a resource goes to on the statistics service: the stream, and the streamed export of the resources that have one. */
export interface CrmPaths {
  /** The streamed query (a non-streamed query rides it too, as the statistics do). */
  readonly stream: string;
  /** The streamed export (a non-streamed export rides it too). The card of a customer has no export route, so its path is never used. */
  readonly exportStream: string;
}

/**
 * The paths of the statistics service of a resource, from a closed table: `/internal/v1/crm/<resource>/stream` and `/internal/v1/crm/<resource>/export/stream`. The path is signed into the token of the call, so the service refuses a token made for another route.
 *
 * @param resource The resource of the CRM.
 * @returns The paths of the stream and of the streamed export.
 */
export function crmPathsOf(resource: CrmResource): CrmPaths {
  return { stream: `${CRM_SERVICE_PREFIX}/${resource}/stream`, exportStream: `${CRM_SERVICE_PREFIX}/${resource}/export/stream` };
}

/** The calls of the CRM that are not a resource of the directory: the previews of a tag and of a segment, the check of which customers may be tagged and the aggregated trends (step ST23c, only for an AI client). */
export const CRM_CALLS = Object.freeze(['tags/preview', 'segments/preview', 'eligibility', 'trends'] as const);

/** A call of the CRM that is not a resource. */
export type CrmCall = (typeof CRM_CALLS)[number];

/**
 * The paths of the statistics service of a call that is not a resource: `/internal/v1/crm/<call>` (the one of the eligibility check, which has no stream) and `/internal/v1/crm/<call>/stream` (the streamed twin of the previews and of the trends). A preview, or a trends call, rides its stream path even when it is not streamed, as the resources do.
 *
 * @param call The call.
 * @returns The path of the call and, for the previews, the one of the stream; both are the same plain path for the eligibility.
 */
export function crmCallPathsOf(call: CrmCall): CrmPaths & { readonly plain: string } {
  const plain = `${CRM_SERVICE_PREFIX}/${call}`;
  const stream = call === 'eligibility' ? plain : `${plain}/stream`;
  return { plain, stream, exportStream: stream };
}
