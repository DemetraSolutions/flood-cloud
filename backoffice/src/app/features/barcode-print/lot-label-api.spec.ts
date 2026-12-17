import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { LotLabelApi } from './lot-label-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PRODUCT = '665f1c2e9b1d4a0012ab3701';

afterEach(() => backend().verify());

describe('LotLabelApi', () => {
  it('reads the lots of a product', async () => {
    TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
    const lots = [{ id: 'l1', code: 'A', expiry: null, barcode: 'LT7K3M9Q0ZXA' }];
    const reading = TestBed.inject(LotLabelApi).read(GROUP, PRODUCT);
    const request = backend().expectOne(`${API}/v1/groups/${GROUP}/products/${PRODUCT}/lots`);
    expect(request.request.method).toBe('GET');
    request.flush({ data: lots });
    expect(await reading).toEqual({ data: lots });
  });

  it('encodes the ids', async () => {
    TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
    const reading = TestBed.inject(LotLabelApi).read('a/b', 'c?d');
    backend().expectOne(`${API}/v1/groups/a%2Fb/products/c%3Fd/lots`).flush({ data: [] });
    expect(await reading).toEqual({ data: [] });
  });
});
