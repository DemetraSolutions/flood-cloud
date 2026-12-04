import type { Bilingual } from '../catalog/texts.ts';

/** The title and the description of a view, in the two languages of the catalog. */
export interface ViewText {
  readonly title: Bilingual;
  readonly description: Bilingual;
}

const t = (titleIt: string, titleEn: string, it: string, en: string): ViewText => ({ title: { it: titleIt, en: titleEn }, description: { it, en } });

/** The texts of the views, by id. */
export const VIEW_TEXTS = Object.freeze({
  abc: t(
    'Analisi ABC dei prodotti',
    'ABC analysis of the products',
    'Classifica i prodotti del periodo in classi A, B e C per venduto, quantità o margine: A fino all\'80% cumulato del totale, B fino al 95%, C il resto. Le righe di testo libero sono escluse. Per il margine contano solo i prodotti con il costo medio noto su tutte le righe; quelli in perdita sono elencati a parte, gli altri senza costo sono contati come esclusi con la loro quota del venduto.',
    'Ranks the products of the period in classes A, B and C by revenue, quantity or margin: A up to 80% of the cumulative total, B up to 95%, C the rest. Free-text lines are left out. For the margin only the products with the average cost known on every line count; those at a loss are listed apart, the others without a cost are counted as excluded with their share of the revenue.',
  ),
  margins: t(
    'Margini dei prodotti',
    'Margins of the products',
    'I prodotti del periodo con il costo medio noto su tutte le righe, ciascuno con venduto, margine e marginalità (margine sul netto), le mediane, l\'ordine per margine e i dieci con la marginalità più bassa tra i cinquanta più venduti. I prodotti senza costo pieno sono contati come esclusi con la loro quota del venduto.',
    'The products of the period with the average cost known on every line, each with revenue, margin and marginality (margin over net), the medians, the order by margin and the ten with the lowest marginality among the fifty best sellers. The products without a full cost are counted as excluded with their share of the revenue.',
  ),
  growth: t(
    'Prodotti in crescita e in calo',
    'Products growing and declining',
    'I dieci prodotti che hanno venduto di più e i dieci che hanno venduto di meno rispetto al periodo di riferimento (precedente o anno precedente), per differenza in valuta del venduto. Le righe di testo libero sono escluse.',
    'The ten products that sold more and the ten that sold less than in the reference period (previous or previous year), by the difference in currency of the revenue. Free-text lines are left out.',
  ),
  compareWaterfalls: t(
    'Cascate del confronto',
    'Waterfalls of the comparison',
    'Dal venduto del lato A a quello del lato B: per effetto del numero di scontrini e dello scontrino medio, per contributo delle categorie e per contributo dei punti vendita (le dieci righe che cambiano di più e il resto). I due lati hanno periodo, orari, punti vendita e operatori propri; A può essere il periodo di riferimento di B.',
    'From the revenue of side A to that of side B: by the effect of the number of sales and of the average ticket, by contribution of the categories and by contribution of the stores (the ten rows that change the most and the rest). The two sides have their own period, hours, stores and operators; A may be the reference period of B.',
  ),
} satisfies Readonly<Record<string, ViewText>>);
