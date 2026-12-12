import {
  ActivationFigure,
  ActivationsOverview,
  GroupCounters,
  PlatformCounters,
} from '../app/features/home/home.types';

/** The activations of a period for tests; `total` and the fee are derived from the parts. */
export function fakeFigure(places = 0, fliteAccounts = 0, monthlyCents = 0): ActivationFigure {
  return {
    places,
    fliteAccounts,
    total: places + fliteAccounts,
    monthlyCents,
    fliteMonthlyCents: fliteAccounts * 1000,
  };
}

/** An overview of 12 December 2026 for tests (November 2026 has 30 days, December 31). */
export function fakeOverview(overrides: Partial<ActivationsOverview> = {}): ActivationsOverview {
  return {
    generatedAt: '2026-12-12T09:30:00.000Z',
    today: '2026-12-12',
    month: {
      current: fakeFigure(6, 2, 24000),
      previousToDate: fakeFigure(4, 0, 16000),
      previous: fakeFigure(10, 1, 41000),
    },
    year: {
      current: fakeFigure(40, 5, 180000),
      previousToDate: fakeFigure(0, 0, 0),
      previous: fakeFigure(30, 4, 130000),
    },
    daily: {
      currentMonth: '2026-12',
      previousMonth: '2026-11',
      points: Array.from({ length: 31 }, (_, index) => ({
        day: index + 1,
        current: index < 12 ? (index === 2 ? 2 : 0) : null,
        previous: index < 30 ? 1 : null,
      })),
    },
    monthly: {
      currentYear: 2026,
      previousYear: 2025,
      points: Array.from({ length: 12 }, (_, index) => ({
        month: index + 1,
        current: { places: 3, fliteAccounts: 1, monthlyCents: 12000 },
        previous: { places: 2, fliteAccounts: 1, monthlyCents: 9000 },
      })),
    },
    plans: [
      { plan: 'basic', places: 3, monthlyCents: 6000 },
      { plan: null, places: 1, monthlyCents: 0 },
    ],
    byDealer: [
      { dealerId: '665f1c2e9b1d4a0012ab34d1', dealerName: 'Dealer Nord', places: 3, fliteAccounts: 1, monthlyCents: 9000 },
    ],
    latest: [
      {
        kind: 'place',
        activatedAt: '2026-12-11T10:00:00.000Z',
        name: 'Bar Centrale',
        companyName: 'Centrale Srl',
        groupId: '665f1c2e9b1d4a0012ab34a1',
        groupName: 'Gruppo Esempio',
        dealerName: 'Dealer Nord',
        plan: 'basic',
        monthlyCents: 2000,
      },
      {
        kind: 'flite',
        activatedAt: '2026-12-10T08:00:00.000Z',
        name: 'Cliente fLite',
        companyName: null,
        groupId: null,
        groupName: null,
        dealerName: 'Dealer Sud',
        plan: null,
        monthlyCents: 1000,
      },
    ],
    ...overrides,
  };
}

/** Counters of the platform for tests. */
export function fakePlatformCounters(overrides: Partial<PlatformCounters> = {}): PlatformCounters {
  return {
    groups: 12,
    demoGroups: 2,
    companies: 20,
    places: 30,
    users: 40,
    fliteAccounts: 5,
    dealers: 3,
    ...overrides,
  };
}

/** Counters of a group for tests. */
export function fakeGroupCounters(overrides: Partial<GroupCounters> = {}): GroupCounters {
  return {
    companies: 2,
    places: 3,
    users: 4,
    products: 500,
    contacts: 600,
    capped: [],
    ...overrides,
  };
}
