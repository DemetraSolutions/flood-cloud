import { CanDeactivateFn } from '@angular/router';
import type { DocumentEditor } from './document-editor';

/** Route guard of the editor of a document: leaving with unsaved changes asks the user to confirm (the page owns the dialog). */
export const leaveDocumentEditor: CanDeactivateFn<DocumentEditor> = (page) => page.confirmLeave();
