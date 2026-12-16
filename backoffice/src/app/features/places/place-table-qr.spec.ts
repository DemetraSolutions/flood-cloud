import { TestBed } from '@angular/core/testing';
import { TableQrApi } from './table-qr-api';
import { Profile } from '../../core/session/session.types';
import { backend, errorBody } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { GROUP, PLACE_PERMISSIONS, PLACE_URL, ROOM_ID, renderPlace } from '../../../testing/places';
import { TableQrData, TableQrPage, TableQrRow } from './table-qr.types';

const BASE = `${PLACE_URL}/table-qr`;
const LIST = `${BASE}/tables?limit=50`;
const READ = [...PLACE_PERMISSIONS, 'tableCodes:read'];
const MANAGE = [...READ, 'tableCodes:manage'];
const ALL = MANAGE;

const row = (n: number, overrides: Partial<TableQrRow> = {}): TableQrRow => ({
  roomId: ROOM_ID,
  roomName: 'Sala Più',
  tableId: `t${n}`,
  tableName: `Tavolo ${n}`,
  url: `https://pay.example/t/code${n}`,
  ...overrides,
});

const data = (overrides: Partial<TableQrData> = {}): TableQrData => ({
  keyState: 'ready',
  createdAt: '2026-12-01T10:00:00.000Z',
  rotatedAt: null,
  mode: 'static',
  enabled: true,
  rotationAdvised: false,
  tables: [row(1), row(2)],
  ...overrides,
});

const page = (overrides: Partial<TableQrData> = {}, next: string | null = null): TableQrPage => ({
  data: data(overrides),
  page: { limit: 50, next },
});

const ORIGINAL = {
  create: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
  revoke: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
};

afterEach(() => {
  for (const [name, saved] of [
    ['createObjectURL', ORIGINAL.create],
    ['revokeObjectURL', ORIGINAL.revoke],
  ] as const) {
    if (saved === undefined) {
      Reflect.deleteProperty(URL, name);
    } else {
      Object.defineProperty(URL, name, saved);
    }
  }
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function render(
  answer: TableQrPage | null = page(),
  permissions = ALL,
  features?: string[],
  profile?: Partial<Profile>,
) {
  emulateNativeDialog();
  const view = await renderPlace({
    path: 'settings/rooms-settings',
    permissions,
    ...(profile === undefined ? {} : { profile }),
    ...(features === undefined ? {} : { features }),
  });
  if (answer !== null) {
    backend().expectOne(LIST).flush(answer);
    await view.view();
  }
  return view;
}

type View = Awaited<ReturnType<typeof render>>;

const inDialog = (view: View, text: string) =>
  [...view.root.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
    (b) => b.textContent?.trim() === text,
  ) as HTMLButtonElement;

const outside = (view: View, text: string) =>
  view.buttons().find((b) => b.textContent?.trim() === text && b.closest('dialog') === null);

async function press(view: View, button: HTMLButtonElement) {
  button.click();
  await view.view();
}

async function typePassword(view: View, value: string) {
  const field = view.root.querySelector('dialog[open] input[type=password]') as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(new Event('input'));
  await view.view();
}

describe('PlaceTableQr', () => {
  it('closes each dialog without doing anything', async () => {
    const view = await render();
    const close = async () => {
      (
        view.root.querySelector('dialog[open] button[aria-label="COMMON.CLOSE"]') as HTMLButtonElement
      ).click();
      await view.view();
      expect(view.root.querySelector('dialog[open]')).toBeNull();
    };
    await view.click('PLACES.TABLE_QR.REGENERATE');
    await close();
    await view.click('PLACES.TABLE_QR.ROTATE');
    await close();
    await view.click('PLACES.TABLE_QR.ROTATE');
    await press(view, inDialog(view, 'PLACES.TABLE_QR.ROTATE_CONTINUE'));
    await close();
  });

  it('is not offered without the permission', async () => {
    const view = await render(null, PLACE_PERMISSIONS);
    expect(view.text()).not.toContain('PLACES.TABLE_QR.TITLE');
  });

  it('is not offered without the rooms module', async () => {
    const view = await render(null, READ, ['customersApp']);
    expect(view.text()).not.toContain('PLACES.TABLE_QR.TITLE');
  });

  it('says the codes are off and links to the Flood Pay settings, listing nothing', async () => {
    const view = await render(page({ enabled: false, tables: [] }));
    expect(view.text()).toContain('PLACES.TABLE_QR.OFF');
    const link = view.root.querySelector('fc-place-table-qr a');
    expect(link?.textContent).toContain('PLACES.TABLE_QR.OFF_LINK');
    expect(view.text()).not.toContain('PLACES.TABLE_QR.PRINT');
    expect(outside(view, 'PLACES.TABLE_QR.ROTATE')).toBeUndefined();
  });

  it('explains the variable mode, with nothing to print', async () => {
    const view = await render(page({ mode: 'dynamic', tables: [] }));
    expect(view.text()).toContain('PLACES.TABLE_QR.MODE_DYNAMIC');
    expect(view.text()).toContain('PLACES.TABLE_QR.DYNAMIC_HINT');
    expect(view.root.querySelector('table')).toBeNull();
    expect(view.button('PLACES.TABLE_QR.PRINT')).toBeUndefined();
    expect(outside(view, 'PLACES.TABLE_QR.ROTATE')).toBeDefined();
  });

  it('only tells who cannot manage the codes that they are not active', async () => {
    const view = await render(page({ keyState: 'missing', createdAt: null, tables: [] }), READ);
    expect(view.text()).toContain('PLACES.TABLE_QR.KEY_MISSING');
    expect(view.button('PLACES.TABLE_QR.ACTIVATE')).toBeUndefined();
  });

  it('offers to activate the fixed codes to who manages them', async () => {
    const view = await render(page({ keyState: 'missing', createdAt: null, tables: [] }), MANAGE);
    await view.click('PLACES.TABLE_QR.ACTIVATE');
    const post = backend().expectOne(`${BASE}/key`);
    expect(post.request.method).toBe('POST');
    post.flush({ data: { keyState: 'ready', createdAt: '2026-12-16T10:00:00.000Z', rotatedAt: null } });
    await view.view();
    backend().expectOne(LIST).flush(page());
    await view.view();
    expect(view.toasts()).toEqual(['PLACES.TABLE_QR.ACTIVATED']);
    expect(view.root.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('reports an error that is not an answer of the server in the common words', async () => {
    const view = await render(page({ keyState: 'missing', createdAt: null, tables: [] }), MANAGE);
    vi.spyOn(TestBed.inject(TableQrApi), 'createKey').mockRejectedValue(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await view.click('PLACES.TABLE_QR.ACTIVATE');
    expect(view.toasts()).toEqual(['ERRORS.GENERIC.MESSAGE']);
  });

  it('reports a key that could not be made, and a server without the service', async () => {
    const view = await render(page({ keyState: 'missing', createdAt: null, tables: [] }), MANAGE);
    await view.click('PLACES.TABLE_QR.ACTIVATE');
    backend().expectOne(`${BASE}/key`).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    await view.view();
    expect(view.toasts()).toEqual(['PLACES.TABLE_QR.UNAVAILABLE']);
  });

  it('lists the tables with their QR, the dates of the key and the advice to rotate', async () => {
    const view = await render(page({ rotationAdvised: true, rotatedAt: '2026-12-10T10:00:00.000Z' }));
    expect(view.root.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(view.root.querySelectorAll('tbody svg')).toHaveLength(2);
    const text = view.text();
    expect(text).toContain('Tavolo 1');
    expect(text).toContain('Sala Più');
    expect(text).toContain('PLACES.TABLE_QR.KEY_CREATED');
    expect(text).toContain('PLACES.TABLE_QR.KEY_ROTATED');
    expect(text).toContain('PLACES.TABLE_QR.ROTATION_ADVISED');
    expect(text).not.toContain('kid');
  });

  it('shows a key with no date and no advice, and an empty list', async () => {
    const view = await render(page({ createdAt: null, tables: [] }));
    expect(view.text()).toContain('PLACES.TABLE_QR.EMPTY');
    expect(view.text()).not.toContain('PLACES.TABLE_QR.ROTATION_ADVISED');
    expect(view.text()).not.toContain('PLACES.TABLE_QR.KEY_ROTATED');
    expect(view.button('PLACES.TABLE_QR.PRINT')?.disabled).toBe(true);
  });

  it('filters by room, pages with the cursor and changes the page size', async () => {
    const view = await render(page({}, '50'));
    await view.type('PLACES.TABLE_QR.ROOM', ROOM_ID);
    backend().expectOne(`${BASE}/tables?limit=50&roomId=${ROOM_ID}`).flush(page({}, '50'));
    await view.view();
    await view.click('PAGINATION.NEXT');
    backend().expectOne(`${BASE}/tables?limit=50&roomId=${ROOM_ID}&cursor=50`).flush(page());
    await view.view();
    await view.click('PAGINATION.PREVIOUS');
    backend().expectOne(`${BASE}/tables?limit=50&roomId=${ROOM_ID}`).flush(page());
    await view.view();
    await view.type('PAGINATION.PER_PAGE', '25');
    backend().expectOne(`${BASE}/tables?limit=25&roomId=${ROOM_ID}`).flush(page());
    await view.view();
    await view.type('PLACES.TABLE_QR.ROOM', '');
    backend().expectOne(`${BASE}/tables?limit=25`).flush(page());
    await view.view();
  });

  describe('download', () => {
    it('saves the SVG of a table under a sanitized name and releases the address', async () => {
      const view = await render();
      const create = vi.fn().mockReturnValue('blob:x');
      const revoke = vi.fn();
      Object.defineProperty(URL, 'createObjectURL', { value: create, configurable: true });
      Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true });
      const names: string[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        names.push(this.download);
      });
      await view.click('PLACES.TABLE_QR.DOWNLOAD');
      expect(names).toEqual(['Sala-Piu_Tavolo-1.svg']);
      const blob = create.mock.calls[0][0] as Blob;
      expect(blob.type).toBe('image/svg+xml');
      expect(await blob.text()).toContain('<svg');
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(revoke).toHaveBeenCalledWith('blob:x');
    });

    it('says so when the address does not fit in a code', async () => {
      const view = await render(
        page({ tables: [row(1, { url: `https://pay.example/${'x'.repeat(400)}` })] }),
      );
      await view.click('PLACES.TABLE_QR.DOWNLOAD');
      expect(view.toasts()).toHaveLength(1);
    });
  });

  describe('print', () => {
    it('draws the sheet with the names under each QR, prints, and removes it afterwards', async () => {
      const view = await render();
      const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
      await view.click('PLACES.TABLE_QR.PRINT');
      expect(print).toHaveBeenCalledTimes(1);
      const sheet = view.root.querySelector('.sheet') as HTMLElement;
      expect(sheet.classList.contains('qr-printing')).toBe(true);
      expect(sheet.querySelectorAll('figure')).toHaveLength(2);
      expect(sheet.querySelector('figcaption')?.textContent).toContain('Tavolo 1');
      window.dispatchEvent(new Event('afterprint'));
      await view.view();
      expect(view.root.querySelector('.sheet')).toBeNull();
    });
  });

  describe('regeneration of a table', () => {
    const ask = async (permissions = ALL) => {
      const view = await render(page(), permissions);
      await view.click('PLACES.TABLE_QR.REGENERATE');
      return view;
    };
    const REGEN = `${BASE}/tables/t1/regeneration`;

    it('is offered only to who manages the codes', async () => {
      const view = await render(page(), READ);
      expect(outside(view, 'PLACES.TABLE_QR.REGENERATE')).toBeUndefined();
    });

    it('warns that the printed code stops working, then regenerates and reloads', async () => {
      const view = await ask();
      expect(view.root.textContent).toContain('PLACES.TABLE_QR.REGENERATE_MESSAGE');
      await press(view, inDialog(view, 'PLACES.TABLE_QR.REGENERATE'));
      const post = backend().expectOne(REGEN);
      expect(post.request.method).toBe('POST');
      post.flush({ data: { url: 'https://pay.example/t/new', storeNotified: true } });
      await view.view();
      backend().expectOne(LIST).flush(page());
      await view.view();
      expect(view.toasts()).toEqual(['PLACES.TABLE_QR.REGENERATED']);
      expect(view.text()).not.toContain('PLACES.TABLE_QR.STORE_NOT_NOTIFIED');
    });

    it('warns when the till was not told', async () => {
      const view = await ask();
      await press(view, inDialog(view, 'PLACES.TABLE_QR.REGENERATE'));
      backend().expectOne(REGEN).flush({ data: { url: 'https://pay.example/t/new', storeNotified: false } });
      await view.view();
      backend().expectOne(LIST).flush(page());
      await view.view();
      expect(view.root.querySelector('[role=alert]')?.textContent).toContain(
        'PLACES.TABLE_QR.STORE_NOT_NOTIFIED',
      );
    });

    it.each([
      ['incorrect', 'PLACES.TABLE_QR.ERROR_MODE'],
      ['tooMany', 'PLACES.TABLE_QR.ERROR_TOO_MANY'],
    ])('explains the conflict %s', async (issue, message) => {
      const view = await ask();
      await press(view, inDialog(view, 'PLACES.TABLE_QR.REGENERATE'));
      backend()
        .expectOne(REGEN)
        .flush(errorBody('CONFLICT', [{ field: 'x', issue }]), { status: 409, statusText: 'x' });
      await view.view();
      expect(view.toasts()).toEqual([message]);
    });

    it('reports any other refusal in the common words', async () => {
      const view = await ask();
      await press(view, inDialog(view, 'PLACES.TABLE_QR.REGENERATE'));
      backend()
        .expectOne(REGEN)
        .flush(errorBody('CONFLICT'), { status: 409, statusText: 'x' });
      await view.view();
      expect(view.toasts()).toHaveLength(1);
      expect(view.toasts()[0]).not.toContain('PLACES.TABLE_QR');
    });
  });

  describe('rotation of the key', () => {
    const ROTATE = `${BASE}/key/rotation`;
    const start = async (permissions = ALL) => {
      const view = await render(page(), permissions);
      await view.click('PLACES.TABLE_QR.ROTATE');
      return view;
    };
    const toPassword = async (view: View) => {
      await press(view, inDialog(view, 'PLACES.TABLE_QR.ROTATE_CONTINUE'));
      await typePassword(view, 'Secret-1234');
    };

    it.each([
      ['PSA', null, true],
      ['SA', GROUP, true],
      ['D', null, false],
      ['CA', GROUP, false],
      ['PA', GROUP, false],
    ] as const)('is offered to %s (%s): %s', async (role, groupId, offered) => {
      const view = await render(page(), MANAGE, undefined, { role, groupId });
      expect(outside(view, 'PLACES.TABLE_QR.ROTATE') !== undefined).toBe(offered);
    });

    it('is not offered without the permission to manage', async () => {
      const view = await render(page(), READ);
      expect(outside(view, 'PLACES.TABLE_QR.ROTATE')).toBeUndefined();
    });

    it('explains the consequences, asks the password and sends only that', async () => {
      const view = await start();
      expect(view.root.textContent).toContain('PLACES.TABLE_QR.ROTATE_MESSAGE');
      backend().expectNone(ROTATE);
      await toPassword(view);
      expect(view.root.textContent).toContain('PLACES.TABLE_QR.ROTATE_PASSWORD_MESSAGE');
      await press(view, inDialog(view, 'PLACES.TABLE_QR.ROTATE'));
      const post = backend().expectOne(ROTATE);
      expect(post.request.body).toEqual({ password: 'Secret-1234' });
      post.flush({
        data: { keyState: 'ready', createdAt: '2026-12-16T10:00:00.000Z', rotatedAt: '2026-12-16T10:00:00.000Z', storeNotified: true },
      });
      await view.view();
      backend().expectOne(LIST).flush(page());
      await view.view();
      expect(view.toasts()).toEqual(['PLACES.TABLE_QR.ROTATED']);
      expect(view.text()).not.toContain('PLACES.TABLE_QR.STORE_NOT_NOTIFIED');
      expect(JSON.stringify(sessionStorage)).not.toContain('Secret-1234');
    });

    it('warns when the till was not told', async () => {
      const view = await start();
      await toPassword(view);
      await press(view, inDialog(view, 'PLACES.TABLE_QR.ROTATE'));
      backend().expectOne(ROTATE).flush({
        data: { keyState: 'ready', createdAt: null, rotatedAt: null, storeNotified: false },
      });
      await view.view();
      backend().expectOne(LIST).flush(page());
      await view.view();
      expect(view.text()).toContain('PLACES.TABLE_QR.STORE_NOT_NOTIFIED');
    });

    it('shows a wrong password under the field and keeps the dialog open', async () => {
      const view = await start();
      await toPassword(view);
      await press(view, inDialog(view, 'PLACES.TABLE_QR.ROTATE'));
      backend().expectOne(ROTATE).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
      await view.view();
      expect(view.root.querySelector('dialog[open]')).not.toBeNull();
      expect(view.root.querySelector('dialog[open] [role=alert], dialog[open] .error')).not.toBeNull();
    });

    it('shows any other refusal for the whole dialog, and a missing service in its own words', async () => {
      const view = await start();
      await toPassword(view);
      await press(view, inDialog(view, 'PLACES.TABLE_QR.ROTATE'));
      backend().expectOne(ROTATE).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view.view();
      expect(view.root.querySelector('dialog[open]')?.textContent).toContain(
        'PLACES.TABLE_QR.UNAVAILABLE',
      );
    });

    it('can be abandoned at the first confirmation', async () => {
      const view = await start();
      await press(view, inDialog(view, 'COMMON.CANCEL'));
      expect(view.root.querySelector('dialog[open]')).toBeNull();
      backend().expectNone(ROTATE);
    });
  });

  describe('loading', () => {
    it('says a server without the service in its own words and retries', async () => {
      emulateNativeDialog();
      const view = await renderPlace({ path: 'settings/rooms-settings', permissions: READ });
      backend().expectOne(LIST).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view.view();
      expect(view.text()).toContain('PLACES.TABLE_QR.UNAVAILABLE');
      await view.click('COMMON.RETRY');
      backend().expectOne(LIST).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view.view();
      expect(view.text()).toContain('ERRORS.API.INTERNAL_ERROR');
    });

    it('shows the loading state while the page is read', async () => {
      const view = await render(null);
      expect(view.text()).toContain('COMMON.LOADING');
      backend().expectOne(LIST).flush(page());
      await view.view();
    });
  });
});
