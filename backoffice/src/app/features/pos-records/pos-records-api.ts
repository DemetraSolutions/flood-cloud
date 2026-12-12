import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';

/** Which file of the cash shifts to export: the sheets (CSV), the movements (CSV) or both in a workbook (XLSX). */
export type ShiftsFile = 'sheets' | 'movements' | 'workbook';

/** The exports of the closures (`GET …/closures.csv` and `.xlsx`) and of the cash shifts (`GET …/shifts.csv`, `…/shifts/movements.csv`, `…/shifts.xlsx`). */
@Service()
export class PosRecordsApi {
  private readonly http = inject(HttpClient);

  /**
   * The file of the closures with the filters of the list, whole and not by page.
   *
   * @param groupId The group.
   * @param filters The filters and the period of the list, without the page.
   * @param format `csv` or `xlsx`.
   * @throws ApiError `413` over 20 000 closures, `429` while another export runs or over the quota.
   */
  closuresFile(groupId: string, filters: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `/v1/groups/${encodeURIComponent(groupId)}/closures.${format}`, filters);
  }

  /**
   * A file of the cash shifts with the filters of the list, whole and not by page.
   *
   * @param groupId The group.
   * @param filters The filters and the period of the list, without the page.
   * @param file `sheets` (`shifts.csv`), `movements` (`shifts/movements.csv`) or `workbook` (`shifts.xlsx`, the two tables in two sheets).
   * @throws ApiError `413` over 20 000 shifts, `429` while another export runs or over the quota.
   */
  shiftsFile(groupId: string, filters: Readonly<Record<string, string>>, file: ShiftsFile): Promise<Download> {
    const path = { sheets: 'shifts.csv', movements: 'shifts/movements.csv', workbook: 'shifts.xlsx' }[file];
    return getFile(this.http, `/v1/groups/${encodeURIComponent(groupId)}/${path}`, filters);
  }
}
