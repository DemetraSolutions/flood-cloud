import type { CrmFilter } from './crm.conditions.ts';

/** A suggested tag of the library (`POST .../crm/tags/library`): fixed in code, never health or allergy related. */
export interface TagTemplate {
  /** The stable code of the template: a library call adds only the templates whose code the group does not have yet. */
  readonly code: string;
  readonly name: string;
  readonly color: string;
  readonly description: string;
  readonly kind: 'manual' | 'automatic';
  /** The rule of an automatic tag: always over every place of the group. */
  readonly rule?: { readonly mode: 'dynamic' | 'earned'; readonly filter: CrmFilter };
}

/** A suggested segment of the library (`POST .../crm/segments/library`). */
export interface SegmentTemplate {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly filter: CrmFilter;
}

/** A filter of one group with one condition. */
const single = (condition: CrmFilter['groups'][number]['conditions'][number]): CrmFilter => ({ match: 'all', groups: [{ match: 'all', conditions: [condition] }] });

/** The suggested tags (names in Italian, the language of the product). Every rule stays inside the closed catalog and inside any profiling window (`window` is the whole of it). */
export const TAG_LIBRARY: readonly TagTemplate[] = Object.freeze([
  { code: 'newCustomer', name: 'Nuovo cliente', color: 'green', description: 'Primo acquisto negli ultimi 30 giorni', kind: 'automatic', rule: { mode: 'dynamic', filter: single({ measure: 'daysSinceFirstVisit', operator: 'lte', value: 30 }) } },
  { code: 'regular', name: 'Abituale', color: 'blue', description: 'Almeno 12 visite nel periodo di profilazione', kind: 'automatic', rule: { mode: 'dynamic', filter: single({ measure: 'visits', operator: 'gte', value: 12, window: 'window' }) } },
  { code: 'bigSpender', name: 'Alto spendente', color: 'purple', description: 'Almeno 500 euro spesi nel periodo di profilazione', kind: 'automatic', rule: { mode: 'dynamic', filter: single({ measure: 'revenue', operator: 'gte', value: 500, window: 'window' }) } },
  { code: 'winBack', name: 'Da riconquistare', color: 'amber', description: 'Ultima visita tra 60 e 120 giorni fa', kind: 'automatic', rule: { mode: 'dynamic', filter: single({ measure: 'daysSinceLastVisit', operator: 'between', value: 60, valueTo: 120 }) } },
  { code: 'lost', name: 'Perso', color: 'red', description: 'Ultima visita almeno 180 giorni fa', kind: 'automatic', rule: { mode: 'dynamic', filter: single({ measure: 'daysSinceLastVisit', operator: 'gte', value: 180 }) } },
  { code: 'milestone50', name: 'Traguardo 50 visite', color: 'teal', description: 'Ha raggiunto 50 visite: il tag resta una volta ottenuto', kind: 'automatic', rule: { mode: 'earned', filter: single({ measure: 'visits', operator: 'gte', value: 50, window: 'window' }) } },
  { code: 'friend', name: 'Amico', color: 'pink', description: 'Assegnato a mano', kind: 'manual' },
  { code: 'agreement', name: 'Convenzione', color: 'gray', description: 'Assegnato a mano', kind: 'manual' },
  { code: 'privateEvent', name: 'Evento privato', color: 'amber', description: 'Assegnato a mano', kind: 'manual' },
]);

/** The suggested segments (names in Italian). The RFM segments are available in segments only, never in a tag rule. */
export const SEGMENT_LIBRARY: readonly SegmentTemplate[] = Object.freeze([
  { code: 'champions', name: 'Campioni', description: 'I clienti migliori per recenza, frequenza e spesa', filter: single({ measure: 'rfmSegment', operator: 'in', value: ['champions'] }) },
  { code: 'atRisk', name: 'A rischio', description: 'Clienti che stanno per andare via', filter: single({ measure: 'rfmSegment', operator: 'in', value: ['aboutToSleep', 'atRisk', 'cantLoseThem'] }) },
  { code: 'lostCustomers', name: 'Persi', description: 'Clienti che non tornano da tempo', filter: single({ measure: 'rfmSegment', operator: 'in', value: ['hibernating', 'lost'] }) },
]);
