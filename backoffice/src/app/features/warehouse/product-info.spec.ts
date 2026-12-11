import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { settle } from '../../../testing/api';
import { ProductInfo as Info, WarehouseApi } from './warehouse-api';
import { ProductInfo } from './product-info';

const INFO: Info = {
  stock: { p1: { s1: { quantity: 12.5, min: null, max: null, location: null }, s2: { quantity: null, min: null, max: null, location: null } } },
  price: 9.9,
  costs: { last: 1.5, average: null, weightedAverage: 2, lastSupplierId: null, bySupplier: {} },
};

@Component({
  imports: [ProductInfo],
  template: `<fc-product-info groupId="g1" [productId]="productId()" [placeId]="placeId()" [storageId]="storageId()" currency="EUR" />`,
})
class Host {
  readonly productId = signal('a');
  readonly placeId = signal('p1');
  readonly storageId = signal('s1');
}

async function render(read: (productId: string) => Promise<Info>) {
  const productInfo = vi.fn((_group: string, productId: string) => read(productId));
  TestBed.configureTestingModule({ providers: [{ provide: WarehouseApi, useValue: { productInfo } }] });
  const i18n = TestBed.inject(I18nService);
  vi.spyOn(i18n, 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(Host);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    await fixture.whenStable();
  };
  const facts = () => [...root.querySelectorAll('dl > div')].map((row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent?.replace(/ /g, ' ')]);
  return { fixture, host: fixture.componentInstance, root, view, facts, productInfo };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('ProductInfo', () => {
  it('says it is reading while the product is not read', async () => {
    const { root, fixture } = await render(() => new Promise(() => undefined));
    fixture.detectChanges();
    await settle();
    expect(root.querySelector('[role=status]')?.textContent).toBe('WAREHOUSE.INFO.LOADING');
  });

  it('shows the stock in the storage, the price and the costs, with a dash for the unknown ones', async () => {
    const { facts, view, productInfo } = await render(() => Promise.resolve(INFO));
    await view();
    expect(productInfo).toHaveBeenCalledWith('g1', 'a');
    expect(facts()).toEqual([
      ['WAREHOUSE.INFO.STOCK', '12,5'],
      ['WAREHOUSE.INFO.PRICE', '9,90 €'],
      ['WAREHOUSE.INFO.COST_LAST', '1,50 €'],
      ['WAREHOUSE.INFO.COST_AVERAGE', '—'],
      ['WAREHOUSE.INFO.COST_WEIGHTED', '2,00 €'],
    ]);
  });

  it('shows a dash for the stock of a storage that has none or while the storage is not chosen, following the choice', async () => {
    const { facts, view, host } = await render(() => Promise.resolve(INFO));
    await view();
    host.storageId.set('s2');
    await view();
    expect(facts()[0]).toEqual(['WAREHOUSE.INFO.STOCK', '—']);
    host.placeId.set('');
    host.storageId.set('');
    await view();
    expect(facts()[0]).toEqual(['WAREHOUSE.INFO.STOCK', '—']);
  });

  it('shows dashes for the price and the costs of a product that has none', async () => {
    const { facts, view } = await render(() => Promise.resolve({ stock: {}, price: null, costs: null }));
    await view();
    expect(facts().map((row) => row[1])).toEqual(['—', '—', '—', '—', '—']);
  });

  it('says so when the product cannot be read, and reads the new product when the line changes', async () => {
    const { root, view, host, productInfo, facts } = await render((id) => (id === 'a' ? Promise.reject(new Error('down')) : Promise.resolve(INFO)));
    await view();
    expect(root.querySelector('[role=status]')?.textContent).toBe('WAREHOUSE.INFO.ERROR');
    host.productId.set('b');
    await view();
    expect(productInfo).toHaveBeenLastCalledWith('g1', 'b');
    expect(facts()).toHaveLength(5);
  });
});
