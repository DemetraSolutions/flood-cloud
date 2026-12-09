import { CanDeactivateFn } from '@angular/router';
import type { InventoryNew } from './inventory-new';

/** Route guard of the page that opens an inventory session: leaving with what was typed asks the user to confirm (the page owns the dialog). */
export const leaveInventoryNew: CanDeactivateFn<InventoryNew> = (page) => page.confirmLeave();
