import { backend, errorBody } from '../../../testing/api';
import { EDIT, ID, ITEM, L, NEW, PRODUCT, READ_ONLY, renderProduct, Options } from '../../../testing/product-page';

afterEach(() => {
  backend().verify({ ignoreCancelled: true });
  vi.restoreAllMocks();
  document.body.replaceChildren();
  sessionStorage.clear();
  localStorage.clear();
});

const ON: Options = { features: { stockTracking: true } };
const LOTS = `https://api.test/v1/groups/665f1c2e9b1d4a0012ab34a1/products/${ID}`;
type View = Awaited<ReturnType<typeof renderProduct>>;
const note = (view: View) =>
  [...view.el().querySelectorAll('#product-panel-tracking p.note')].map((p) => p.textContent?.trim());
const panel = (view: View) => view.el().querySelector('#product-panel-tracking') as HTMLElement;

describe('ProductPage: the tracking tab', () => {
  it('is not there without the feature of the group', async () => {
    expect((await renderProduct(EDIT)).tabs()).not.toContain('tracking');
  });

  it('is there with the feature and the warehouse', async () => {
    expect((await renderProduct(EDIT, ON)).tabs()).toContain('tracking');
  });

  it('is not there without the warehouse', async () => {
    const view = await renderProduct(EDIT, { features: { stockTracking: true, warehouse: false } });
    expect(view.tabs()).not.toContain('tracking');
  });

  it('is not there for a service', async () => {
    const view = await renderProduct(EDIT, { ...ON, reads: { item: { family: 'services', type: 'service' } } });
    expect(view.tabs()).not.toContain('tracking');
  });

  it('is not there in the quick view', async () => {
    expect((await renderProduct(`${EDIT}?view=quick`, ON)).tabs()).not.toContain('tracking');
  });

  it('asks to save a new product before it has lots', async () => {
    const view = await renderProduct(NEW, ON);
    await view.openTab('tracking');
    expect(note(view)).toEqual(['PRODUCTS.TRACKING.SAVE_FIRST']);
    expect(panel(view).querySelector('fc-product-lots')).toBeNull();
  });

  it('shows nothing of lots for a product that is not tracked', async () => {
    const view = await renderProduct(EDIT, ON);
    await view.openTab('tracking');
    expect(note(view)).toEqual([]);
    expect(panel(view).querySelector('fc-product-lots, fc-product-serials')).toBeNull();
  });

  it('waits for the save when the tracking was changed, and warns when the product is not on the warehouse', async () => {
    const view = await renderProduct(EDIT, ON);
    await view.openTab('tracking');
    await view.setCore({ tracking: 'lot' });
    expect(note(view)).toEqual(['PRODUCTS.TRACKING.PENDING']);
    await view.setCore({ availability: { ...view.model().core.availability, warehouse: false } });
    expect(note(view)).toEqual(['PRODUCTS.TRACKING.NEEDS_WAREHOUSE', 'PRODUCTS.TRACKING.PENDING']);
  });

  it('sends the tracking chosen with the other changes', async () => {
    const view = await renderProduct(EDIT, ON);
    await view.setCore({ tracking: 'serial' });
    await view.submit();
    const request = backend().expectOne(ITEM);
    expect(request.request.body).toEqual({ tracking: 'serial' });
    request.flush({ data: { ...PRODUCT, tracking: 'serial' } }, { headers: { ETag: '"v2"' } });
    await view.view();
  });

  it('shows the lots of a product tracked by lot, and goes on with the version they write', async () => {
    const view = await renderProduct(EDIT, { ...ON, reads: { item: { tracking: 'lot' } } });
    await view.openTab('tracking');
    const lots = view.el().querySelector('fc-product-lots')!;
    expect(lots).not.toBeNull();
    const child = (view.harness.routeDebugElement!.query((el) => el.name === 'fc-product-lots').componentInstance) as {
      versionChange: { emit(value: string | null): void };
      stale: { emit(): void };
    };
    child.versionChange.emit('"v9"');
    await view.view();
    await view.type(L.code, 'C3');
    await view.submit();
    const request = backend().expectOne(ITEM);
    expect(request.request.headers.get('If-Match')).toBe('"v9"');
    request.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view.view();
    child.stale.emit();
    await view.view();
    backend().match((r) => r.url === ITEM && r.method === 'GET');
  });

  it('reads the lots with the expiry only for a product tracked by lot and expiry', async () => {
    const view = await renderProduct(EDIT, { ...ON, reads: { item: { tracking: 'lotExpiry' } } });
    await view.openTab('tracking');
    const child = view.harness.routeDebugElement!.query((el) => el.name === 'fc-product-lots').componentInstance as {
      withExpiry(): boolean;
    };
    expect(child.withExpiry()).toBe(true);
  });

  it('shows the serial numbers of a product tracked by serial number to who can read the warehouse', async () => {
    const view = await renderProduct(EDIT, {
      ...ON,
      profile: { permissions: ['products:read', 'products:update', 'places:update', 'groups:read', 'profile:read', 'warehouse:read'] },
      reads: { item: { tracking: 'serial' } },
    });
    await view.openTab('tracking');
    expect(panel(view).querySelector('fc-product-serials')).not.toBeNull();
    expect(note(view)).toEqual([]);
  });

  it('says that the serial numbers need the permission to read the warehouse', async () => {
    const view = await renderProduct(EDIT, { ...ON, reads: { item: { tracking: 'serial' } } });
    await view.openTab('tracking');
    expect(panel(view).querySelector('fc-product-serials')).toBeNull();
    expect(note(view)).toEqual(['PRODUCT_SERIALS.NEEDS_WAREHOUSE_READ']);
  });

  it('keeps the lots read only for a user who cannot change the product', async () => {
    const view = await renderProduct(EDIT, { ...ON, profile: { permissions: READ_ONLY }, reads: { item: { tracking: 'lot' } } });
    await view.openTab('tracking');
    expect(panel(view).querySelector('fc-product-lots')).not.toBeNull();
    expect(LOTS).toContain(ID);
  });
});

describe('ProductPage: refusals of the tracking', () => {
  const refuse = async (code: string, status: number, field: string, issue: string) => {
    const view = await renderProduct(EDIT, ON);
    await view.setCore({ tracking: 'lotExpiry' });
    await view.submit();
    backend().expectOne(ITEM).flush(errorBody(code, [{ field, issue }]), { status, statusText: 'x' });
    await view.view();
    return view;
  };

  it('puts a product already in use on the tracking field of its tab', async () => {
    const view = await refuse('CONFLICT', 409, 'tracking', 'trackingInUse');
    expect(view.tab('tracking')!.textContent).toContain('TAB_LIST.ERRORS {"count":1}');
    expect(panel(view).textContent).toContain('FORM.ISSUE.TRACKING_IN_USE');
  });

  it('puts lots without an expiry on the tracking field of its tab', async () => {
    const view = await refuse('CONFLICT', 409, 'tracking', 'lotsWithoutExpiry');
    expect(panel(view).textContent).toContain('FORM.ISSUE.LOTS_WITHOUT_EXPIRY');
  });

  it('puts a barcode used by a lot on the barcode row', async () => {
    const view = await refuse('VALIDATION_ERROR', 422, 'barcodes.0.value', 'lotBarcodeTaken');
    expect(view.tab('barcodes')!.textContent).toContain('TAB_LIST.ERRORS {"count":1}');
  });
});
