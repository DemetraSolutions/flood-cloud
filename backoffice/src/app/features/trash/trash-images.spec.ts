import { API, backend } from '../../../testing/api';
import { fakeImage } from '../../../testing/companies';
import {
  COMPANY_ROW,
  finishTrash,
  GROUP,
  renderTrash,
  result,
  TRASH_ALL,
  TRASHED_AT,
} from '../../../testing/trash';
import { MediaImage } from '../companies/company.types';

const BULK = `${API}/v1/groups/${GROUP}/trash/images`;
const URL = `/groups/${GROUP}/trash?tab=images`;
const PSA = { permissions: [...TRASH_ALL, 'products:read', 'products:update', 'media:delete'] };
const ID_1 = '6734a1c2e9b1d4a0012ab3f1';
const ID_2 = '6734a1c2e9b1d4a0012ab3f2';
const ID_3 = '6734a1c2e9b1d4a0012ab3f3';

const trashedImage = (id: string, over: Partial<MediaImage> = {}): MediaImage =>
  fakeImage({ id, name: `Img ${id.slice(-1)}`, trashed: true, trashedAt: TRASHED_AT, ...over });

afterEach(finishTrash);

describe('TrashTab: images', () => {
  it('reads the trashed images of the library sorted by name', async () => {
    const { request, view } = await renderTrash(URL, PSA);
    const req = request('images');
    expect(req.request.params.get('sort')).toBe('name');
    expect(req.request.params.get('trashed')).toBe('true');
    req.flush({ data: [], page: { limit: 25, next: null } });
    await view();
  });

  it('shows the preview, the name, the owner and the date, with a link to the image', async () => {
    const { flush, cells, root, lookups } = await renderTrash(URL, PSA);
    await flush('images', [
      trashedImage(ID_1, { companyId: COMPANY_ROW.id }),
      trashedImage(ID_2),
      trashedImage(ID_3, { urls: null, trashedAt: null, companyId: '665f1c2e9b1d4a0012ab34ff' }),
    ]);
    await lookups();
    expect(cells(0)[2]).toBe('Img 1');
    expect(cells(0)[3]).toBe('Alfa Srl');
    expect(cells(1)[3]).toBe('MEDIA.SHARED');
    expect(cells(2)[3]).toBe('');
    expect(root.querySelectorAll('img.thumb')).toHaveLength(2);
    expect(root.querySelector<HTMLImageElement>('img.thumb')!.src).toBe(
      'https://files.test/xs/logo.png',
    );
    expect(
      [...root.querySelectorAll('tbody tr a')].map((a) => a.getAttribute('href')),
    ).toEqual([
      `/groups/${GROUP}/media/${ID_1}`,
      `/groups/${GROUP}/media/${ID_2}`,
      `/groups/${GROUP}/media/${ID_3}`,
    ]);
  });

  it('does not select the images the user does not manage', async () => {
    const { flush, checkboxes } = await renderTrash(URL, PSA);
    await flush('images', [trashedImage(ID_1), trashedImage(ID_2, { editable: false })]);
    expect(checkboxes().map((box) => box.disabled)).toEqual([false, true]);
  });

  it('restores the selected images and reports the skipped', async () => {
    const { flush, checkboxes, tick, button, view, request, openDialogs } = await renderTrash(
      URL,
      PSA,
    );
    await flush('images', [trashedImage(ID_1), trashedImage(ID_2)]);
    await tick(checkboxes()[0]);
    await tick(checkboxes()[1]);
    button('TRASH.RESTORE')!.click();
    await view();
    const req = backend().expectOne(`${BULK}/restore`);
    expect(req.request.body).toEqual({ ids: [ID_1, ID_2] });
    req.flush({
      data: { results: [result(ID_1, 'restored'), result(ID_2, 'skipped', 'notTrashed')] },
    });
    await view();
    expect(openDialogs()[0].textContent).toContain('TRASH.ISSUE.NOT_TRASHED');
    request('images').flush({ data: [], page: { limit: 25, next: null } });
    await view();
  });

  it('offers restore with companies:update alone, and deleting only with media:delete', async () => {
    const withUpdate = await renderTrash(URL, {
      permissions: [...TRASH_ALL, 'companies:read', 'companies:update'],
    });
    await withUpdate.flush('images', [trashedImage(ID_1)]);
    await withUpdate.tick(withUpdate.checkboxes()[0]);
    expect(withUpdate.button('TRASH.RESTORE')).toBeDefined();
    expect(withUpdate.button('TRASH.DELETE.ACTION')).toBeUndefined();
  });

  it('deletes for good, naming the images that are still in use', async () => {
    const { flush, selectAll, tick, button, view, request, openDialogs, dialogButton } =
      await renderTrash(URL, PSA);
    await flush('images', [trashedImage(ID_1), trashedImage(ID_2)]);
    await tick(selectAll());
    button('TRASH.DELETE.ACTION')!.click();
    await view();
    dialogButton('TRASH.DELETE.ACTION')!.click();
    await view();
    const req = backend().expectOne(`${BULK}/delete`);
    expect(req.request.body).toEqual({ ids: [ID_1, ID_2] });
    req.flush({
      data: { results: [result(ID_1, 'deleted'), result(ID_2, 'skipped', 'referenced')] },
    });
    await view();
    expect(openDialogs()[0].textContent).toContain('TRASH.ISSUE.REFERENCED_IMAGES');
    request('images').flush({ data: [], page: { limit: 25, next: null } });
    await view();
  });

  it('allows ten images at most', async () => {
    const { flush, selectAll, tick, button, root } = await renderTrash(URL, PSA);
    const rows = Array.from({ length: 11 }, (_, i) =>
      trashedImage(`6734a1c2e9b1d4a0012ab4${String(i).padStart(2, '0')}`),
    );
    await flush('images', rows);
    await tick(selectAll());
    expect(button('TRASH.DELETE.ACTION')!.disabled).toBe(true);
    expect(root.querySelector('.bulk')?.textContent).toContain(
      'TRASH.DELETE.LIMIT {"max":10,"count":11}',
    );
  });
});
