import type { Line } from './activations.types.ts';
import { daysInMonth, periodOf, previousMonth, romeClock } from './activations.period.ts';
import type { RomeClock, YearMonth } from './activations.period.ts';

/** Most plans of the overview. */
export const MAX_OVERVIEW_PLANS = 20;

/** Most dealers of the overview ranking. */
export const MAX_OVERVIEW_DEALERS = 10;

/** How many of the latest activations the overview shows. */
export const OVERVIEW_LATEST = 5;

/** The activations of a span of time: the places and the fLite accounts, apart and together. Amounts are integer cents. */
export interface OverviewFigures {
  readonly places: number;
  readonly fliteAccounts: number;
  /** `places` plus `fliteAccounts`. */
  readonly total: number;
  /** The monthly fee of the places and of the fLite accounts together. */
  readonly monthlyCents: number;
  /** The share of the fLite accounts in `monthlyCents`. */
  readonly fliteMonthlyCents: number;
}

/** The activations of a calendar month (or of a month of the year trend), the fLite accounts included in `monthlyCents`. */
export interface OverviewMonth {
  readonly places: number;
  readonly fliteAccounts: number;
  readonly monthlyCents: number;
}

/** One day of the comparison of the two months: `null` when that month has no such day, or (the current month) the day is still to come. */
export interface OverviewDay {
  readonly day: number;
  readonly current: number | null;
  readonly previous: number | null;
}

/** One month of the comparison of the two years: `current` is `null` for the months still to come. */
export interface OverviewYearMonth {
  readonly month: number;
  readonly current: OverviewMonth | null;
  readonly previous: OverviewMonth;
}

/** The places activated in the current year with a plan, and the fee of their lines. `plan` is `null` for the places with no plan. */
export interface OverviewPlan {
  readonly plan: string | null;
  readonly places: number;
  readonly monthlyCents: number;
}

/** One dealer of the ranking: `dealerId` is `null` for the groups with no dealer. */
export interface OverviewDealer {
  readonly dealerId: string | null;
  readonly dealerName: string;
  readonly places: number;
  readonly fliteAccounts: number;
  readonly monthlyCents: number;
}

/** One of the latest activations: a place (`kind: 'place'`) or an fLite account (`kind: 'flite'`, with no group). */
export interface OverviewLatest {
  readonly kind: 'place' | 'flite';
  /** ISO instant of the activation. */
  readonly activatedAt: string;
  readonly name: string;
  readonly companyName: string | null;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly dealerName: string;
  readonly plan: string | null;
  readonly monthlyCents: number;
}

/** What `GET /v1/activations/overview` answers. */
export interface ActivationOverview {
  /** ISO instant of the computation. */
  readonly generatedAt: string;
  /** The day of the computation in Rome, `YYYY-MM-DD`. */
  readonly today: string;
  readonly month: { readonly current: OverviewFigures; readonly previousToDate: OverviewFigures; readonly previous: OverviewFigures };
  readonly year: { readonly current: OverviewFigures; readonly previousToDate: OverviewFigures; readonly previous: OverviewFigures };
  readonly daily: { readonly currentMonth: string; readonly previousMonth: string; readonly points: readonly OverviewDay[] };
  readonly monthly: { readonly currentYear: number; readonly previousYear: number; readonly points: readonly OverviewYearMonth[] };
  readonly plans: readonly OverviewPlan[];
  /** The dealers of the year by activations; `null` unless the caller asked for the ranking (the platform administrator with no dealer chosen). */
  readonly byDealer: readonly OverviewDealer[] | null;
  readonly latest: readonly OverviewLatest[];
}

/** What the accumulator needs to close the answer. */
export interface OverviewContext {
  /** Name of the dealer of a dealer key (`none` for the groups with no dealer). */
  readonly dealerName: (key: string) => string;
  /** The ranking of the dealers is built only when `true`. */
  readonly ranking: boolean;
}

/** Collects the overview line by line: it holds counters and the few latest lines, never the lines. */
export interface OverviewAccumulator {
  /** Takes in a place that counts, with its dealer key. */
  add(line: Line, dealerKey: string): void;
  /** Takes in an fLite account that is billed, with its dealer key. */
  addFlite(line: Line, dealerKey: string): void;
  /** Closes the answer. */
  finish(context: OverviewContext): ActivationOverview;
}

/** The counters of a span: the places and the fLite accounts with their fees. */
interface Tally {
  places: number;
  fliteAccounts: number;
  monthlyCents: number;
  fliteMonthlyCents: number;
}

const tally = (): Tally => ({ places: 0, fliteAccounts: 0, monthlyCents: 0, fliteMonthlyCents: 0 });

/** Adds an activation to a tally. */
function take(into: Tally, flite: boolean, monthlyCents: number): void {
  if (flite) {
    into.fliteAccounts += 1;
    into.fliteMonthlyCents += monthlyCents;
  } else {
    into.places += 1;
  }
  into.monthlyCents += monthlyCents;
}

const figuresOf = (value: Tally): OverviewFigures => ({ places: value.places, fliteAccounts: value.fliteAccounts, total: value.places + value.fliteAccounts, monthlyCents: value.monthlyCents, fliteMonthlyCents: value.fliteMonthlyCents });

const monthOf = (value: Tally): OverviewMonth => ({ places: value.places, fliteAccounts: value.fliteAccounts, monthlyCents: value.monthlyCents });

/** The time of the day on the wall, in milliseconds since midnight. */
const timeOfDay = (clock: RomeClock): number => ((clock.hour * 60 + clock.minute) * 60 + clock.second) * 1000 + clock.millisecond;

/** The day and the time of a month, as one number that orders them. */
const dayTime = (clock: RomeClock): number => clock.day * 86_400_000 + timeOfDay(clock);

/** The month, the day and the time of a year, as one number that orders them. */
const yearTime = (clock: RomeClock): number => (clock.month * 32 + clock.day) * 86_400_000 + timeOfDay(clock);

/** A latest activation as kept while reading, with what orders it. */
interface Candidate {
  readonly at: number;
  readonly id: string;
  readonly dealerKey: string;
  readonly line: Line;
  readonly kind: 'place' | 'flite';
}

/** Newest first, ties by the id of the place (the account) in descending order (ids are unique, so two candidates never compare equal). */
const newer = (a: Candidate, b: Candidate): number => b.at - a.at || (a.id < b.id ? 1 : -1);

/** The text of a day, `YYYY-MM-DD`. */
const dayText = (clock: RomeClock): string => `${periodOf(clock)}-${String(clock.day).padStart(2, '0')}`;

/**
 * Builds the accumulator of the overview of the activations for an instant. The lines come from the activations engine, so the fees are exactly the ones the billing and the statistics compute (the same items, the same prices of the dealer):
 * nothing is estimated here. An activation is placed in a month and a day by the clock on the wall in Rome, and "up to the same day and time of the previous month (year)" is a comparison of those parts, never a subtraction of milliseconds,
 * so a change of the clocks never moves it. A previous month that has no such day (the 31st against a month of 30 days, the 29th of February against a year that is not a leap one) is simply taken whole, because none of its days is later.
 *
 * An activation dated after `now`, or before January of the previous year, is ignored (the window of the read already leaves them out).
 *
 * @param now The instant of the computation.
 */
export function createOverviewAccumulator(now: Date): OverviewAccumulator {
  const today = romeClock(now);
  const currentMonth: YearMonth = { year: today.year, month: today.month };
  const before = previousMonth(currentMonth);
  const currentLength = daysInMonth(currentMonth);
  const beforeLength = daysInMonth(before);
  const nowDayTime = dayTime(today);
  const nowYearTime = yearTime(today);

  const month = { current: tally(), previousToDate: tally(), previous: tally() };
  const year = { current: tally(), previousToDate: tally(), previous: tally() };
  const dailyCurrent = new Array<number>(32).fill(0);
  const dailyPrevious = new Array<number>(32).fill(0);
  const monthlyCurrent = Array.from({ length: 13 }, tally);
  const monthlyPrevious = Array.from({ length: 13 }, tally);
  const plans = new Map<string | null, { places: number; monthlyCents: number }>();
  const dealers = new Map<string, { places: number; fliteAccounts: number; monthlyCents: number }>();
  const latest: Candidate[] = [];

  const record = (line: Line, dealerKey: string, kind: 'place' | 'flite'): void => {
    const instant = line.activatedAt.getTime();
    if (instant > now.getTime()) {
      return;
    }
    const clock = romeClock(line.activatedAt);
    const flite = kind === 'flite';
    const cents = line.monthlyCents;
    if (clock.year === today.year) {
      take(year.current, flite, cents);
      take(monthlyCurrent[clock.month]!, flite, cents);
      const dealer = dealers.get(dealerKey) ?? { places: 0, fliteAccounts: 0, monthlyCents: 0 };
      dealer[flite ? 'fliteAccounts' : 'places'] += 1;
      dealer.monthlyCents += cents;
      dealers.set(dealerKey, dealer);
      if (!flite) {
        const plan = plans.get(line.plan) ?? { places: 0, monthlyCents: 0 };
        plan.places += 1;
        plan.monthlyCents += cents;
        plans.set(line.plan, plan);
      }
    } else if (clock.year === today.year - 1) {
      take(year.previous, flite, cents);
      take(monthlyPrevious[clock.month]!, flite, cents);
      if (yearTime(clock) <= nowYearTime) {
        take(year.previousToDate, flite, cents);
      }
    } else {
      return;
    }
    if (clock.year === currentMonth.year && clock.month === currentMonth.month) {
      take(month.current, flite, cents);
      dailyCurrent[clock.day]! += 1;
    } else if (clock.year === before.year && clock.month === before.month) {
      take(month.previous, flite, cents);
      dailyPrevious[clock.day]! += 1;
      if (dayTime(clock) <= nowDayTime) {
        take(month.previousToDate, flite, cents);
      }
    }
    const candidate: Candidate = { at: instant, id: line.placeId.toHexString(), dealerKey, line, kind };
    latest.push(candidate);
    latest.sort(newer);
    latest.length = Math.min(latest.length, OVERVIEW_LATEST);
  };

  return {
    add: (line, dealerKey) => record(line, dealerKey, 'place'),
    addFlite: (line, dealerKey) => record(line, dealerKey, 'flite'),

    finish: (context) => {
      const days = Math.max(currentLength, beforeLength);
      const ranking: OverviewDealer[] | null = context.ranking
        ? [...dealers]
            .sort(([keyA, a], [keyB, b]) => b.places + b.fliteAccounts - (a.places + a.fliteAccounts) || b.monthlyCents - a.monthlyCents || keyA.localeCompare(keyB))
            .slice(0, MAX_OVERVIEW_DEALERS)
            .map(([key, entry]) => ({ dealerId: key === 'none' ? null : key, dealerName: context.dealerName(key), places: entry.places, fliteAccounts: entry.fliteAccounts, monthlyCents: entry.monthlyCents }))
        : null;
      return {
        generatedAt: now.toISOString(),
        today: dayText(today),
        month: { current: figuresOf(month.current), previousToDate: figuresOf(month.previousToDate), previous: figuresOf(month.previous) },
        year: { current: figuresOf(year.current), previousToDate: figuresOf(year.previousToDate), previous: figuresOf(year.previous) },
        daily: {
          currentMonth: periodOf(currentMonth),
          previousMonth: periodOf(before),
          points: Array.from({ length: days }, (_, index) => {
            const day = index + 1;
            return { day, current: day > currentLength || day > today.day ? null : dailyCurrent[day]!, previous: day > beforeLength ? null : dailyPrevious[day]! };
          }),
        },
        monthly: {
          currentYear: today.year,
          previousYear: today.year - 1,
          points: Array.from({ length: 12 }, (_, index) => {
            const number = index + 1;
            return { month: number, current: number > today.month ? null : monthOf(monthlyCurrent[number]!), previous: monthOf(monthlyPrevious[number]!) };
          }),
        },
        plans: [...plans]
          .sort(([planA, a], [planB, b]) => b.places - a.places || b.monthlyCents - a.monthlyCents || (planA ?? '').localeCompare(planB ?? ''))
          .slice(0, MAX_OVERVIEW_PLANS)
          .map(([plan, entry]) => ({ plan, places: entry.places, monthlyCents: entry.monthlyCents })),
        byDealer: ranking,
        latest: latest.map((candidate) => latestOf(candidate, context.dealerName)),
      };
    },
  };
}

/** The view of a latest activation. */
function latestOf(candidate: Candidate, dealerName: (key: string) => string): OverviewLatest {
  const { line } = candidate;
  const flite = candidate.kind === 'flite';
  return {
    kind: candidate.kind,
    activatedAt: line.activatedAt.toISOString(),
    name: flite && line.placeName === '' ? (line.email ?? '') : line.placeName,
    companyName: line.companyName === '' ? null : line.companyName,
    groupId: flite ? null : line.groupId.toHexString(),
    groupName: flite || line.groupName === '' ? null : line.groupName,
    dealerName: dealerName(candidate.dealerKey),
    plan: line.plan,
    monthlyCents: line.monthlyCents,
  };
}
