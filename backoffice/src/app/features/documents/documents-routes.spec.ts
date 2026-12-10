import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { routes } from '../../app.routes';
import { DocumentDetailPage } from './document-detail';
import { DocumentsList } from './documents-list';
import { DOCUMENT_KINDS } from './documents.types';
import { DocumentEditor } from './editor/document-editor';
import { confirmLeaveGuard } from '../../shared/util/leave-confirmation';

const GROUP = '665f1c2e9b1d4a0012ab34a2';

function route(path: string): Route | undefined {
  const find = (list: readonly Route[]): Route | undefined => {
    for (const item of list) {
      if (item.path === path) {
        return item;
      }
      const found = find(item.children ?? []);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  return find(routes);
}

async function matches(path: string, permissions: string[]): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA', permissions });
  const found = route(path) as Route;
  const segments = path
    .replace(':groupId', GROUP)
    .split('/')
    .map((part) => new UrlSegment(part, {}));
  for (const guard of found.canMatch as CanMatchFn[]) {
    const result = await TestBed.runInInjectionContext(() => guard(found, segments, {} as never));
    if (result instanceof UrlTree || result !== true) {
      return false;
    }
  }
  return true;
}

const EDITABLE = DOCUMENT_KINDS.filter((kind) => kind.type !== 'passive-invoice');

describe('the routes of the documents', () => {
  it.each(DOCUMENT_KINDS.map((kind) => [kind.slug, kind] as const))('reads %s with documents:read', async (_slug, kind) => {
    const list = `groups/:groupId/documents/${kind.slug}`;
    const detail = `${list}/:documentId`;
    expect(route(list)?.data).toEqual({ kind: kind.slug });
    expect(await route(list)?.loadComponent?.()).toBe(DocumentsList);
    expect(await route(detail)?.loadComponent?.()).toBe(DocumentDetailPage);
    expect(route(detail)?.canDeactivate).toBeUndefined();
    expect(await matches(list, ['documents:read'])).toBe(true);
    expect(await matches(detail, ['documents:read'])).toBe(true);
    expect(await matches(detail, ['documents:write'])).toBe(false);
  });

  it.each(EDITABLE.map((kind) => [kind.slug, kind] as const))('opens the editor of %s to who writes documents, and asks before leaving it', async (_slug, kind) => {
    for (const path of [`groups/:groupId/documents/${kind.slug}/new`, `groups/:groupId/documents/${kind.slug}/:documentId/edit`]) {
      const found = route(path) as Route;
      expect(found.data).toEqual({ kind: kind.slug });
      expect(found.canDeactivate).toEqual([confirmLeaveGuard]);
      expect(await found.loadComponent?.()).toBe(DocumentEditor);
      expect(await matches(path, ['documents:write'])).toBe(true);
      expect(await matches(path, ['documents:read'])).toBe(false);
    }
  });

  it('has no editor for the passive invoices, which are registered from a file', () => {
    expect(route('groups/:groupId/documents/passive-invoices/new')).toBeUndefined();
    expect(route('groups/:groupId/documents/passive-invoices/:documentId/edit')).toBeUndefined();
  });

  it('titles the pages of the editor', () => {
    expect(route('groups/:groupId/documents/invoices/new')?.title).toBe('DOCUMENTS.EDITOR.NEW_PAGE_TITLE');
    expect(route('groups/:groupId/documents/invoices/:documentId/edit')?.title).toBe('DOCUMENTS.EDITOR.EDIT_PAGE_TITLE');
  });
});
