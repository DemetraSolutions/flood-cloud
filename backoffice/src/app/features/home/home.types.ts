/** Counters of the platform (`GET /v1/home/counters`, platform administrators and dealers). */
export interface PlatformCounters {
  /** Groups, the demo ones included. */
  readonly groups: number;
  readonly demoGroups: number;
  readonly companies: number;
  readonly places: number;
  readonly users: number;
  readonly fliteAccounts: number;
  /** `null` for a dealer. */
  readonly dealers: number | null;
}

/**
 * Counters of a group (`GET /v1/groups/:groupId/counters`): each one is `null` when the user
 * cannot read the matching list; `capped` names the ones that stopped at the counting limit.
 */
export interface GroupCounters {
  readonly companies: number | null;
  readonly places: number | null;
  readonly users: number | null;
  readonly products: number | null;
  readonly contacts: number | null;
  readonly capped: readonly string[];
}

/** Activations of a period: places and fLite accounts, with the monthly fee they bring (cents). */
export interface ActivationFigure {
  readonly places: number;
  readonly fliteAccounts: number;
  readonly total: number;
  readonly monthlyCents: number;
  readonly fliteMonthlyCents: number;
}

/** A period, the same period of the previous one up to the same moment, and the whole previous one. */
export interface PeriodFigures {
  readonly current: ActivationFigure;
  readonly previousToDate: ActivationFigure;
  readonly previous: ActivationFigure;
}

/** One day of the month chart; a value is `null` for a day that does not exist or is still to come. */
export interface DailyPoint {
  readonly day: number;
  readonly current: number | null;
  readonly previous: number | null;
}

/** Activations and fee of one month of the year chart. */
export interface MonthFigure {
  readonly places: number;
  readonly fliteAccounts: number;
  readonly monthlyCents: number;
}

/** One month of the year chart; `current` is `null` for a month still to come. */
export interface MonthlyPoint {
  readonly month: number;
  readonly current: MonthFigure | null;
  readonly previous: MonthFigure;
}

/** Places activated this year on a plan (`null` is no plan) and the fee of the whole line. */
export interface PlanFigure {
  readonly plan: string | null;
  readonly places: number;
  readonly monthlyCents: number;
}

/** What a dealer activated this year. */
export interface DealerFigure {
  readonly dealerId: string | null;
  readonly dealerName: string;
  readonly places: number;
  readonly fliteAccounts: number;
  readonly monthlyCents: number;
}

/** One of the latest activations. */
export interface LatestActivation {
  readonly kind: 'place' | 'flite';
  readonly activatedAt: string;
  readonly name: string;
  readonly companyName: string | null;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly dealerName: string;
  readonly plan: string | null;
  readonly monthlyCents: number;
}

/** `GET /v1/activations/overview`: the activations of this and last month and year. */
export interface ActivationsOverview {
  readonly generatedAt: string;
  /** Today in Italy (`YYYY-MM-DD`). */
  readonly today: string;
  readonly month: PeriodFigures;
  readonly year: PeriodFigures;
  readonly daily: {
    readonly currentMonth: string;
    readonly previousMonth: string;
    readonly points: readonly DailyPoint[];
  };
  readonly monthly: {
    readonly currentYear: number;
    readonly previousYear: number;
    readonly points: readonly MonthlyPoint[];
  };
  readonly plans: readonly PlanFigure[];
  /** `null` unless the caller is a platform administrator. */
  readonly byDealer: readonly DealerFigure[] | null;
  readonly latest: readonly LatestActivation[];
}

/** Envelope of a response with one object. */
export interface DataResponse<T> {
  readonly data: T;
}
