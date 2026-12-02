import type { RfmSegment } from './rfm.ts';
import type { Status } from './profile.ts';

/** The texts a CRM file writes by itself. */
export interface CrmTexts {
  readonly customersTitle: string;
  readonly overviewTitle: string;
  readonly birthdaysTitle: string;
  readonly window: (from: string, to: string, months: number) => string;
  readonly windowLabel: string;
  readonly since: string;
  readonly columns: Readonly<Record<string, string>>;
  readonly status: Readonly<Record<Status, string>>;
  readonly segment: Readonly<Record<RfmSegment, string>>;
  readonly sections: Readonly<Record<string, string>>;
  readonly labels: Readonly<Record<string, string>>;
  readonly noName: string;
}

const it: CrmTexts = {
  customersTitle: 'Clienti',
  overviewTitle: 'CRM - Panoramica',
  birthdaysTitle: 'Compleanni',
  window: (from, to, months) => `${from} - ${to} (${String(months)} mesi)`,
  windowLabel: 'Finestra di profilazione',
  since: 'Dati dal',
  columns: {
    name: 'Cliente', status: 'Stato', segment: 'Segmento RFM', visits: 'Visite (finestra)', visitsInPeriod: 'Visite (periodo)', sales: 'Vendite', revenue: 'Ricavi (finestra)', revenueInPeriod: 'Ricavi (periodo)',
    averageTicket: 'Scontrino medio', averagePerVisit: 'Medio per visita', firstVisit: 'Prima visita', lastVisit: 'Ultima visita', daysSinceLastVisit: 'Giorni dall\'ultima visita', margin: 'Margine', coverage: 'Copertura costi',
    customers: 'Clienti', share: 'Quota', month: 'Mese', cohort: 'Coorte', returned: 'Tornati', rate: 'Percentuale', complete: 'Completo', salesCount: 'Vendite', identified: 'Vendite con cliente', identifiedRevenue: 'Ricavi con cliente',
    salesShare: 'Quota vendite', revenueShare: 'Quota ricavi', copies: 'Cliente senza anagrafica', bucket: 'Visite nel periodo', day: 'Giorno', inDays: 'Tra giorni', pointsEarned: 'Punti accumulati', pointsUsed: 'Punti usati',
    creditLoaded: 'Credito caricato', creditUsed: 'Credito usato', metric: 'Voce', value: 'Valore',
  },
  status: { new: 'Nuovo', returning: 'Di ritorno', dormant: 'Dormiente' },
  segment: {
    champions: 'Campioni', loyal: 'Fedeli', potentialLoyalist: 'Potenzialmente fedeli', newCustomers: 'Nuovi', promising: 'Promettenti', needAttention: 'Da attenzionare', aboutToSleep: 'Quasi inattivi', atRisk: 'A rischio',
    cantLoseThem: 'Da non perdere', hibernating: 'In letargo', lost: 'Persi',
  },
  sections: {
    summary: 'Clienti del periodo', frequency: 'Frequenza delle visite', concentration: 'Concentrazione dei ricavi', rfm: 'Segmenti RFM', cohorts: 'Coorti di ritorno', identification: 'Vendite con cliente identificato', loyalty: 'Fedeltà',
  },
  labels: {
    active: 'Clienti attivi', new: 'Nuovi', returning: 'Di ritorno', dormant: 'Dormienti', top10: 'Primi 10 clienti', top10Percent: 'Primo 10% dei clienti', birthdays: 'Compleanni in arrivo', activeCards: 'Carte attive', prepaid: 'Credito in circolazione', pointsHeld: 'Punti detenuti',
  },
  noName: '(senza nome)',
};

const en: CrmTexts = {
  customersTitle: 'Customers',
  overviewTitle: 'CRM - Overview',
  birthdaysTitle: 'Birthdays',
  window: (from, to, months) => `${from} - ${to} (${String(months)} months)`,
  windowLabel: 'Profiling window',
  since: 'Data since',
  columns: {
    name: 'Customer', status: 'Status', segment: 'RFM segment', visits: 'Visits (window)', visitsInPeriod: 'Visits (period)', sales: 'Sales', revenue: 'Revenue (window)', revenueInPeriod: 'Revenue (period)',
    averageTicket: 'Average ticket', averagePerVisit: 'Average per visit', firstVisit: 'First visit', lastVisit: 'Last visit', daysSinceLastVisit: 'Days since last visit', margin: 'Margin', coverage: 'Cost coverage',
    customers: 'Customers', share: 'Share', month: 'Month', cohort: 'Cohort', returned: 'Returned', rate: 'Rate', complete: 'Complete', salesCount: 'Sales', identified: 'Sales with customer', identifiedRevenue: 'Revenue with customer',
    salesShare: 'Sales share', revenueShare: 'Revenue share', copies: 'Customer without record', bucket: 'Visits in the period', day: 'Day', inDays: 'In days', pointsEarned: 'Points earned', pointsUsed: 'Points used',
    creditLoaded: 'Credit loaded', creditUsed: 'Credit used', metric: 'Item', value: 'Value',
  },
  status: { new: 'New', returning: 'Returning', dormant: 'Dormant' },
  segment: {
    champions: 'Champions', loyal: 'Loyal', potentialLoyalist: 'Potential loyalists', newCustomers: 'New customers', promising: 'Promising', needAttention: 'Need attention', aboutToSleep: 'About to sleep', atRisk: 'At risk',
    cantLoseThem: "Can't lose them", hibernating: 'Hibernating', lost: 'Lost',
  },
  sections: {
    summary: 'Customers of the period', frequency: 'Visit frequency', concentration: 'Revenue concentration', rfm: 'RFM segments', cohorts: 'Return cohorts', identification: 'Sales with an identified customer', loyalty: 'Loyalty',
  },
  labels: {
    active: 'Active customers', new: 'New', returning: 'Returning', dormant: 'Dormant', top10: 'Top 10 customers', top10Percent: 'Top 10% of customers', birthdays: 'Upcoming birthdays', activeCards: 'Active cards', prepaid: 'Prepaid in circulation', pointsHeld: 'Points held',
  },
  noName: '(no name)',
};

/**
 * The texts of a language.
 *
 * @param lang Two-letter language of the token.
 * @returns The Italian texts for `it`, the English ones for anything else.
 */
export function textsOf(lang: string): CrmTexts {
  return lang === 'it' ? it : en;
}
