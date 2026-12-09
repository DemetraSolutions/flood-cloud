import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import {
  detailLines,
  locationText,
  operationLabel,
  roomsLogErrorMessage,
} from './rooms-log-format';
import { RoomsLogRow } from './rooms-log.types';

function row(overrides: Partial<RoomsLogRow> = {}): RoomsLogRow {
  return {
    id: 'r1',
    date: null,
    operation: null,
    companyId: null,
    placeId: null,
    placeName: null,
    operator: null,
    table: null,
    total: null,
    totalWithoutDiscount: null,
    discountPercentage: null,
    discountValue: null,
    customerName: null,
    product: null,
    modification: null,
    message: null,
    move: null,
    reservation: null,
    delivery: null,
    ...overrides,
  };
}

const ref = (roomName: string | null, name: string | null) => ({
  id: 'x',
  name,
  roomId: 'y',
  roomName,
});

describe('rooms log formats', () => {
  let i18n: I18nService;

  beforeEach(() => {
    i18n = TestBed.inject(I18nService);
    vi.spyOn(i18n, 't').mockImplementation((key, params) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
    );
  });

  afterEach(() => vi.restoreAllMocks());

  describe('locationText', () => {
    it('writes room and table, with a dash for what is missing', () => {
      expect(
        locationText(
          row({ table: { id: 't', name: 'T1', roomId: 'r', roomName: 'Sala', status: null } }),
        ),
      ).toBe('Sala / T1');
      expect(
        locationText(
          row({ table: { id: 't', name: 'T1', roomId: 'r', roomName: null, status: null } }),
        ),
      ).toBe('T1');
      expect(
        locationText(
          row({ table: { id: 't', name: '', roomId: null, roomName: '', status: null } }),
        ),
      ).toBe('—');
      expect(locationText(row())).toBe('—');
    });

    it('writes a movement from one table to the other', () => {
      const move = (from: ReturnType<typeof ref> | null, to: ReturnType<typeof ref> | null) =>
        row({ move: { from, to, products: [], productsCount: 0 } });
      expect(locationText(move(ref('Sala', 'T1'), ref('Terrazza', 'T9')))).toBe(
        'Sala / T1 → Terrazza / T9',
      );
      expect(locationText(move(ref('Sala', 'T1'), null))).toBe('Sala / T1 → —');
      expect(locationText(move(null, ref(null, 'T9')))).toBe('— → T9');
      expect(
        locationText(
          row({
            table: { id: 't', name: 'T5', roomId: 'r', roomName: 'Sala', status: null },
            move: { from: null, to: null, products: [], productsCount: null },
          }),
        ),
      ).toBe('Sala / T5');
    });
  });

  describe('operationLabel', () => {
    it('names a known event, shows an unknown one as stored and says when there is none', () => {
      expect(operationLabel(i18n, 'price_change')).toBe('ROOMS_LOG.OPERATION.price_change');
      expect(operationLabel(i18n, 'brand_new_event')).toBe('brand_new_event');
      expect(operationLabel(i18n, null)).toBe('ROOMS_LOG.OPERATION.NONE');
      expect(operationLabel(i18n, '')).toBe('ROOMS_LOG.OPERATION.NONE');
    });
  });

  describe('detailLines', () => {
    it('has no line for a row without detail', () => {
      expect(detailLines(i18n, row(), 'EUR')).toEqual([]);
    });

    it('describes the product, sent or not', () => {
      const product = (sent: boolean | null, name: string | null = 'Birra') =>
        detailLines(i18n, row({ product: { name, quantity: 2, price: 5.5, sent } }), 'EUR');
      expect(product(true)).toEqual([
        expect.stringMatching(
          /^ROOMS_LOG\.DETAIL\.PRODUCT \{"name":"Birra","quantity":"2","price":"5,50.€"\} · ROOMS_LOG\.DETAIL\.SENT$/,
        ),
      ]);
      expect(product(false)[0]).toMatch(/ · ROOMS_LOG\.DETAIL\.NOT_SENT$/);
      expect(product(null)[0]).not.toContain(' · ');
      expect(product(null, null)[0]).toContain('ROOMS_LOG.DETAIL.NO_PRODUCT_NAME');
      expect(
        detailLines(
          i18n,
          row({ product: { name: 'X', quantity: null, price: null, sent: null } }),
          'EUR',
        )[0],
      ).toContain('"quantity":"—","price":"—"');
    });

    it('shows the modified value, a text or a number', () => {
      expect(detailLines(i18n, row({ modification: '4 -> 6' }), 'EUR')).toEqual([
        'ROOMS_LOG.DETAIL.MODIFICATION {"value":"4 -> 6"}',
      ]);
      expect(detailLines(i18n, row({ modification: 12 }), 'EUR')).toEqual([
        'ROOMS_LOG.DETAIL.MODIFICATION {"value":"12"}',
      ]);
      expect(detailLines(i18n, row({ modification: '' }), 'EUR')).toEqual([]);
      expect(detailLines(i18n, row({ modification: Number.NaN }), 'EUR')).toEqual([]);
    });

    it('shows the discount with what is known of it', () => {
      const [full] = detailLines(
        i18n,
        row({ discountPercentage: 10, discountValue: 5, totalWithoutDiscount: 50 }),
        'EUR',
      );
      expect(full).toContain('"percentage":"10%"');
      expect(full).toMatch(/"value":"5,00.€","total":"50,00.€"/);
      expect(detailLines(i18n, row({ discountValue: 5 }), 'EUR')[0]).toContain('"percentage":"—"');
      expect(detailLines(i18n, row({ discountPercentage: 10 }), 'EUR')[0]).toContain('"value":"—"');
    });

    it('lists the first moved products and counts the others', () => {
      const products: { name: string | null; quantity: number | null }[] = [1, 2, 3, 4].map(
        (n) => ({
          name: `P${n}`,
          quantity: n,
        }),
      );
      const move = (list: typeof products, productsCount: number | null) =>
        detailLines(
          i18n,
          row({ move: { from: null, to: null, products: list, productsCount } }),
          'EUR',
        );
      const [many] = move(products, 6);
      expect(many).toContain('P1');
      expect(many).toContain('P3');
      expect(many).not.toContain('P4');
      expect(many).toContain('ROOMS_LOG.DETAIL.MORE {\\"count\\":3}');
      expect(move(products.slice(0, 2), 2)[0]).not.toContain('MORE');
      expect(move(products.slice(0, 2), null)[0]).not.toContain('MORE');
      expect(move([{ name: null, quantity: null }], 1)[0]).toContain('NO_PRODUCT_NAME');
      expect(move([], 5)[0]).toContain('ROOMS_LOG.DETAIL.MORE');
      expect(move([], 0)).toEqual([]);
      expect(move([], null)).toEqual([]);
    });

    it('shows the reservation and the delivery', () => {
      expect(
        detailLines(
          i18n,
          row({ reservation: { dateFrom: '2026-12-09T19:30:00.000Z', seats: 4 } }),
          'EUR',
        )[0],
      ).toMatch(/^ROOMS_LOG\.DETAIL\.RESERVATION .*"seats":"4"/);
      expect(
        detailLines(i18n, row({ reservation: { dateFrom: null, seats: null } }), 'EUR')[0],
      ).toContain('"date":"—","seats":"—"');
      expect(
        detailLines(
          i18n,
          row({ delivery: { date: '2026-12-09T19:30:00.000Z', orderNumber: 12 } }),
          'EUR',
        )[0],
      ).toMatch(/"order":"12"/);
      expect(
        detailLines(i18n, row({ delivery: { date: null, orderNumber: null } }), 'EUR')[0],
      ).toContain('"date":"—","order":"—"');
    });
  });

  describe('roomsLogErrorMessage', () => {
    const error = (
      status: number,
      code: ApiError['code'],
      retryAfterSeconds: number | null = null,
    ) => new ApiError({ status, code, message: code, retryAfterSeconds });

    it('has its own text for a refused period and a slow server', () => {
      expect(roomsLogErrorMessage(i18n, error(422, 'VALIDATION_ERROR'))).toBe(
        'ROOMS_LOG.PERIOD.REFUSED',
      );
      expect(roomsLogErrorMessage(i18n, error(413, 'PAYLOAD_TOO_LARGE'))).toBe(
        'ROOMS_LOG.TOO_MANY_ROWS',
      );
      expect(roomsLogErrorMessage(i18n, error(503, 'SERVICE_UNAVAILABLE'))).toBe(
        'ROOMS_LOG.TOO_SLOW',
      );
    });

    it('follows the central mapping for the rest, the wait of a 429 included', () => {
      expect(roomsLogErrorMessage(i18n, error(403, 'FORBIDDEN'))).toBe('ERRORS.API.FORBIDDEN');
      expect(roomsLogErrorMessage(i18n, error(404, 'NOT_FOUND'))).toBe('ERRORS.API.NOT_FOUND');
      expect(roomsLogErrorMessage(i18n, error(429, 'RATE_LIMITED', 30))).toContain(
        'ERRORS.API.RATE_LIMITED_WAIT',
      );
      expect(roomsLogErrorMessage(i18n, null)).toBe('ERRORS.GENERIC.MESSAGE');
    });
  });
});
