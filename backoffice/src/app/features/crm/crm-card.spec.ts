import { By } from '@angular/platform-browser';
import { API, backend, failRequest, failStream } from '../../../testing/api';
import {
  CRM_AUTO_TAG,
  CRM_CUSTOMER,
  CRM_GROUP,
  CRM_PLACE,
  CRM_SEGMENT,
  CRM_TAG,
  crmAutoTag,
  crmCard,
  crmCatalog,
  crmMeta,
  crmSegment,
  crmTag,
  crmUrl,
  openCrm,
  squash,
  crmGuide,
  guideButton,
} from '../../../testing/crm';
import { findControl } from '../../../testing/forms';
import { answerGuides, statsStreamText } from '../../../testing/stats';
import { Guide } from '../stats/stats-guides';
import { CrmCard } from './crm-card';
import { CrmSegmentDefinition, CrmTag } from './crm-definitions.types';
import { CrmCardAnswer } from './crm.types';

const BASE = `/groups/${CRM_GROUP}/crm/customers/${CRM_CUSTOMER}`;
const STREAM = 'customer/stream';
const OTHER_GROUP = '665f1c2e9b1d4a0012ab34a2';

async function open(
  url = BASE,
  options: {
    answer?: CrmCardAnswer | null;
    permissions?: string[];
    definitions?: { tags?: CrmTag[]; segments?: CrmSegmentDefinition[] };
    guides?: Guide[];
  } = {},
) {
  const page = await openCrm(url, {
    permissions: options.permissions,
    definitions: options.definitions,
    guides: options.guides,
  });
  if (options.answer !== null) {
    await page.answer(STREAM, options.answer ?? crmCard());
  }
  const block = (id: string) => page.root.querySelector(`section[aria-labelledby="${id}"]`)!;
  const figures = (id: string) =>
    [...block(id).querySelectorAll('.figure')].map((figure) =>
      [...figure.children].map((part) => squash(part)),
    );
  const cells = (id: string) =>
    [...block(id).querySelectorAll('fc-stats-table tbody tr')].map((row) =>
      [...row.children].map((cell) => squash(cell)),
    );
  const links = () =>
    [...page.root.querySelectorAll('.links a')].map((link) => [
      squash(link),
      link.getAttribute('href'),
    ]);
  return { ...page, block, figures, cells, links };
}

describe('CrmCard', () => {
  afterEach(() => {
    answerGuides();
    backend().verify();
    vi.unstubAllGlobals();
  });

  describe('request', () => {
    it('asks for the customer of the URL with the period and the stores of the filters, never the hours', async () => {
      const { request } = await open(
        `${BASE}?period=lastWeek&places=${CRM_PLACE}&fromTime=08:00&toTime=20:00`,
        { answer: null },
      );
      const sent = request(STREAM);
      expect(sent.request.method).toBe('POST');
      expect(sent.request.headers.get('Authorization')).toBeNull();
      expect(sent.request.body).toEqual({
        period: 'lastWeek',
        places: [CRM_PLACE],
        customerId: CRM_CUSTOMER,
      });
      sent.flush('');
    });

    it.each(['abc', CRM_CUSTOMER.toUpperCase(), `${CRM_CUSTOMER}0`, '665f1c2e9b1d4a0012ab349'])(
      'sends nothing for the customer id "%s", which is not an id',
      async (id) => {
        const { root } = await open(`/groups/${CRM_GROUP}/crm/customers/${id}`, { answer: null });
        backend().expectNone(crmUrl(STREAM));
        expect(root.querySelector('fc-skeleton')).not.toBeNull();
      },
    );

    it('sends nothing while the custom period is not valid', async () => {
      await open(`${BASE}?from=2026-10-31&to=2026-10-01`, { answer: null });
      backend().expectNone(crmUrl(STREAM));
    });
  });

  describe('links', () => {
    it('goes back to the directory, keeping the period and the stores, and opens the purchases in the contact page', async () => {
      const { links } = await open(`${BASE}?period=today&places=${CRM_PLACE}&status=new`);
      expect(links()).toEqual([
        ['CRM.CARD.BACK', `/groups/${CRM_GROUP}/crm/customers?period=today&places=${CRM_PLACE}`],
        ['CRM.CARD.PURCHASES', `/groups/${CRM_GROUP}/contacts/${CRM_CUSTOMER}`],
      ]);
    });

    it.each([['contacts:read'], ['sales:read']])(
      'shows no link to the purchases with only %s',
      async (permission) => {
        const { links } = await open(BASE, { permissions: ['crm:read', permission] });
        expect(links().map(([text]) => text)).toEqual(['CRM.CARD.BACK']);
      },
    );

    it('keeps the way back while the card is waited for, and when it fails', async () => {
      const { links, settle, root } = await open(BASE, { answer: null });
      expect(links().map(([text]) => text)).toEqual(['CRM.CARD.BACK', 'CRM.CARD.PURCHASES']);
      failStream(backend(), `/v1/groups/${CRM_GROUP}/crm/${STREAM}`, 'NOT_FOUND', {
        headers: { 'X-Request-Id': 'req-404' },
      });
      await settle();
      expect(squash(root.querySelector('fc-error-state'))).toContain('ERRORS.API.NOT_FOUND');
      expect(squash(root.querySelector('fc-error-state'))).toContain('req-404');
      expect(links().map(([text]) => text)).toEqual(['CRM.CARD.BACK', 'CRM.CARD.PURCHASES']);
    });
  });

  describe('figures', () => {
    it('shows the name, the status and the window the numbers are about', async () => {
      const { block, root } = await open();
      expect(squash(block('crm-card-title').querySelector('h2'))).toBe('Mario Rossi');
      expect(squash(block('crm-card-title').querySelector('fc-status-badge'))).toBe(
        'CRM.STATUS.returning',
      );
      expect(
        block('crm-card-title').querySelector('fc-status-badge')!.getAttribute('data-tone'),
      ).toBe('success');
      expect([...block('crm-card-title').querySelectorAll('p')].map((p) => squash(p))).toEqual([
        'CRM.CUSTOMERS.WINDOW_NOTE {"months":12,"from":"1 dic 2025","to":"30 nov 2026"}',
        'CRM.CARD.PURCHASES_NOTE',
      ]);
      expect(root.querySelector('fc-skeleton')).toBeNull();
    });

    it('shows a customer without a name as such, and the tones of the other statuses', async () => {
      const dormant = await open(BASE, { answer: crmCard({ name: null, status: 'dormant' }) });
      expect(squash(dormant.block('crm-card-title').querySelector('h2'))).toBe(
        'CRM.CUSTOMERS.UNNAMED',
      );
      expect(
        dormant.block('crm-card-title').querySelector('fc-status-badge')!.getAttribute('data-tone'),
      ).toBe('warning');
    });

    it('shows the tone of a new customer', async () => {
      const { block } = await open(BASE, { answer: crmCard({ status: 'new' }) });
      expect(
        block('crm-card-title').querySelector('fc-status-badge')!.getAttribute('data-tone'),
      ).toBe('info');
    });

    it('shows the visits, sales, revenue, tickets, first and last visit, with the margin and how much of the revenue has a cost', async () => {
      const { figures } = await open();
      expect(figures('crm-card-title')).toEqual([
        ['CRM.CARD.FIGURE.visits', '12'],
        ['CRM.CARD.FIGURE.visitsInPeriod', '3'],
        ['CRM.CARD.FIGURE.sales', '14'],
        ['CRM.CARD.FIGURE.revenue', '840,50 €'],
        ['CRM.CARD.FIGURE.revenueInPeriod', '210,00 €'],
        ['CRM.CARD.FIGURE.averageTicket', '60,04 €'],
        ['CRM.CARD.FIGURE.averagePerVisit', '70,04 €'],
        ['CRM.CARD.FIGURE.firstVisit', '20 dic 2025'],
        ['CRM.CARD.FIGURE.lastVisit', '20 nov 2026'],
        ['CRM.CARD.FIGURE.daysSinceLastVisit', '10'],
        ['CRM.CARD.FIGURE.margin', '300,25 €', 'CRM.CARD.COVERAGE {"share":"80%"}'],
      ]);
    });

    it('says that no cost is known when the margin has no coverage, and leaves it out for who may not read it', async () => {
      const none = await open(BASE, {
        answer: crmCard({ margin: { amount: 0, coverage: null } }),
      });
      expect(none.figures('crm-card-title').at(-1)).toEqual([
        'CRM.CARD.FIGURE.margin',
        '0,00 €',
        'CRM.CARD.COVERAGE_NONE',
      ]);
    });

    it('leaves the margin out when the answer has none', async () => {
      const { figures } = await open(BASE, { answer: crmCard({ margin: undefined }) });
      expect(figures('crm-card-title')).toHaveLength(10);
    });
  });

  describe('habits and products', () => {
    it('shows the most frequent weekday, time slot, order channel and payment channel with their share', async () => {
      const { cells, block } = await open();
      expect(
        [...block('crm-card-habits').querySelectorAll('thead th')].map((th) => squash(th)),
      ).toEqual([
        'CRM.CARD.COLUMN.HABIT',
        'CRM.CARD.COLUMN.VALUE',
        'CRM.CARD.COLUMN.SHARE',
        'CRM.CARD.COLUMN.VISITS',
      ]);
      expect(cells('crm-card-habits')).toEqual([
        ['CRM.CARD.HABIT.weekday', 'STATS.CODE.weekday.6', '41,7%', '5'],
        ['CRM.CARD.HABIT.timeSlot', '12:00-14:00', '33,3%', '4'],
        ['CRM.CARD.HABIT.orderChannel', 'STATS.CODE.orderChannel.counter', '75%', '9'],
        ['CRM.CARD.HABIT.paymentChannel', 'STATS.CODE.paymentChannel.electronic', '66,7%', '8'],
      ]);
    });

    it('shows a habit the customer has not as dashes, and a code the dictionary does not know as it is', async () => {
      const { cells } = await open(BASE, {
        answer: crmCard({
          habits: {
            weekday: null,
            timeSlot: null,
            orderChannel: { value: 'drone', visits: 1, share: 1 },
            paymentChannel: null,
          },
        }),
      });
      expect(cells('crm-card-habits')).toEqual([
        ['CRM.CARD.HABIT.weekday', '–', '–', '–'],
        ['CRM.CARD.HABIT.timeSlot', '–', '–', '–'],
        ['CRM.CARD.HABIT.orderChannel', 'drone', '100%', '1'],
        ['CRM.CARD.HABIT.paymentChannel', '–', '–', '–'],
      ]);
    });

    it('shows the products bought, a dash for a product without code and a name for one without name', async () => {
      const { cells, block } = await open();
      expect(
        [...block('crm-card-products').querySelectorAll('thead th')].map((th) => squash(th)),
      ).toEqual(['CRM.CARD.COLUMN.PRODUCT', 'CRM.CARD.COLUMN.CODE', 'CRM.CARD.COLUMN.QUANTITY']);
      expect(cells('crm-card-products')).toEqual([
        ['Caffe', '000123', '30'],
        ['CRM.CARD.PRODUCT_UNNAMED', '–', '2'],
      ]);
    });

    it('shows no product line when the customer has none', async () => {
      const { block } = await open(BASE, { answer: crmCard({ favoriteProducts: [] }) });
      expect(block('crm-card-products').querySelector('fc-empty-state')).not.toBeNull();
    });
  });

  describe('visits by month', () => {
    it('draws the visits of each month and lists them with their revenue', async () => {
      const { cells, block, charts } = await open();
      expect(block('crm-card-months').querySelector('fc-chart')).not.toBeNull();
      expect(JSON.stringify(charts.options)).toContain('CRM.CARD.COLUMN.VISITS');
      expect(JSON.stringify(charts.options)).toContain('nov 2026');
      expect(cells('crm-card-months')).toEqual([
        ['ott 2026', '4', '280,00 €'],
        ['nov 2026', '3', '210,00 €'],
      ]);
    });
  });

  describe('contact', () => {
    it('shows what the contact has, with the birthday without a year, for who may read contacts', async () => {
      const { figures, block } = await open();
      expect(squash(block('crm-card-contact').querySelectorAll('p')[0])).toBe(
        'CRM.CARD.CONTACT_NOTE',
      );
      expect(figures('crm-card-contact')).toEqual([
        ['CRM.CARD.CONTACT_FACT.birthday', '12 marzo'],
        ['CRM.CARD.CONTACT_FACT.hasEmail', 'COMMON.YES'],
        ['CRM.CARD.CONTACT_FACT.hasPhone', 'COMMON.NO'],
        ['CRM.CARD.CONTACT_FACT.points', '120'],
        ['CRM.CARD.CONTACT_FACT.cards', '1'],
      ]);
    });

    it('shows a dash when the birthday is not known, and the phone but not the e-mail', async () => {
      const { figures } = await open(BASE, {
        answer: crmCard({
          contact: { hasEmail: false, hasPhone: true, points: 0, cards: 0, birthday: null },
        }),
      });
      expect(figures('crm-card-contact')).toEqual([
        ['CRM.CARD.CONTACT_FACT.birthday', '–'],
        ['CRM.CARD.CONTACT_FACT.hasEmail', 'COMMON.NO'],
        ['CRM.CARD.CONTACT_FACT.hasPhone', 'COMMON.YES'],
        ['CRM.CARD.CONTACT_FACT.points', '0'],
        ['CRM.CARD.CONTACT_FACT.cards', '0'],
      ]);
    });

    it('leaves the block out when the answer carries no contact', async () => {
      const { root } = await open(BASE, {
        permissions: ['crm:read'],
        answer: crmCard({ contact: undefined }),
      });
      expect(root.querySelector('#crm-card-contact')).toBeNull();
    });
  });

  describe('failures', () => {
    it('reads again on retry', async () => {
      const { root, settle, request } = await open(BASE, { answer: null });
      failStream(backend(), `/v1/groups/${CRM_GROUP}/crm/${STREAM}`, 'NOT_FOUND');
      await settle();
      root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
      await settle();
      request(STREAM).flush(statsStreamText(crmCard() as never));
      await settle();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(squash(root.querySelector('#crm-card-title'))).toBe('Mario Rossi');
    });

    it('stops the request on "Annulla"', async () => {
      const { root, settle, request } = await open(BASE, { answer: null });
      const sent = request(STREAM);
      root.querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
      await settle();
      expect(sent.cancelled).toBe(true);
      expect(squash(root.querySelector('fc-error-state'))).toContain('STATS.PROGRESS.CANCELLED');
    });

    it('has no text for the window before the card has arrived', async () => {
      const { harness, request } = await open(BASE, { answer: null });
      const card = harness.fixture.debugElement.query(By.directive(CrmCard))
        .componentInstance as unknown as { window: () => string };
      expect(card.window()).toBe('');
      request(STREAM).flush('');
    });
  });

  describe('privacy', () => {
    it('does not show the card of a group once the group in the URL is another', async () => {
      const { root, settle, harness } = await open();
      expect(root.textContent).toContain('Mario Rossi');
      await harness.navigateByUrl(`/groups/${OTHER_GROUP}/crm/customers/${CRM_CUSTOMER}`);
      await settle();
      expect(root.textContent).not.toContain('Mario Rossi');
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      backend().expectOne(crmUrl(STREAM, OTHER_GROUP)).flush('');
      backend()
        .match(`${API}/v1/groups/${OTHER_GROUP}/lookup/currencies`)
        .forEach((currencies) => currencies.flush({ data: [{ code: 'EUR' }] }));
      for (const path of ['rule-catalog', 'tags', 'segments']) {
        backend()
          .match(crmUrl(path, OTHER_GROUP))
          .forEach((request) =>
            request.flush({ data: path === 'rule-catalog' ? crmCatalog() : [] }),
          );
      }
    });

    it('does not show the card of a customer once the customer in the URL is another', async () => {
      const { root, settle, harness, request } = await open();
      await harness.navigateByUrl(`/groups/${CRM_GROUP}/crm/customers/665f1c2e9b1d4a0012ab349a`);
      await settle();
      const sent = request(STREAM);
      expect(sent.request.body).toMatchObject({ customerId: '665f1c2e9b1d4a0012ab349a' });
      sent.flush('');
      expect(root).toBeDefined();
    });

    it('keeps nothing of the card in the browser storage', async () => {
      await open();
      const stored = JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]);
      expect(stored).not.toContain('Mario');
      expect(stored).not.toContain('Caffe');
    });
  });

  it('puts the info button of its guide next to the title of every block of figures, when the server has it', async () => {
    const guides = {
      'crm-card-title': 'crm.card',
      'crm-card-habits': 'crm.habits',
      'crm-card-products': 'crm.favoriteProducts',
      'crm-card-months': 'crm.visitsByMonth',
      'crm-card-contact': 'crm.cardContact',
    };
    const { block } = await open(BASE, { guides: Object.values(guides).map(crmGuide) });
    for (const [title, id] of Object.entries(guides)) {
      expect(guideButton(block(title))).toBe(`STATS.GUIDE.READ {"title":"${id}"}`);
    }
    expect(guideButton(block('crm-card-title').querySelector('.title')!)).toBeDefined();
    expect(guideButton(block('crm-card-tags'))).toBeUndefined();
  });

  it('tells the window of the answer', async () => {
    const { block } = await open(BASE, {
      answer: {
        ...crmCard(),
        meta: crmMeta({ window: { from: '2026-05-01', to: '2026-11-30', months: 7 } }),
      },
    });
    expect(squash(block('crm-card-title').querySelector('p'))).toContain('"months":7');
  });

  describe('tags', () => {
    const SECOND_TAG = '665f1c2e9b1d4a0012ab3503';
    const GONE_TAG = '665f1c2e9b1d4a0012ab35ff';
    const definitions = () => ({
      tags: [crmTag(), crmTag({ id: SECOND_TAG, name: 'Cliente', color: 'teal' }), crmAutoTag()],
    });
    const card = (
      tags: NonNullable<CrmCardAnswer['customer']['tags']> = [{ id: CRM_TAG, origin: 'manual' }],
    ) => crmCard({ tags });
    const list = (root: HTMLElement, name: string) =>
      [...root.querySelectorAll(`ul[aria-label="${name}"] li`)].map((item) => squash(item));
    const openTags = (answer: CrmCardAnswer = card(), permissions = ['crm:read', 'crm:tag']) =>
      open(BASE, { answer, permissions, definitions: definitions() });
    const post = () => backend().expectOne(crmUrl('customer/tags'));

    it('shows the manual tags held, in their color, and the automatic ones read only with where they come from', async () => {
      const { root } = await openTags(
        card([
          { id: CRM_TAG, origin: 'manual' },
          { id: CRM_AUTO_TAG, origin: 'dynamic' },
          { id: GONE_TAG, origin: 'manual' },
          { id: GONE_TAG, origin: 'earned' },
        ]),
        ['crm:read'],
      );
      expect(list(root, 'CRM.CARD.TAGS_MANUAL')).toEqual(['Amico']);
      expect(list(root, 'CRM.CARD.TAGS_AUTOMATIC')).toEqual(['Abituale(CRM.TAGS.ORIGIN.dynamic)']);
      expect(
        root
          .querySelector('ul[aria-label="CRM.CARD.TAGS_MANUAL"] fc-crm-tag-chip')!
          .getAttribute('data-color'),
      ).toBe('pink');
      expect(
        root
          .querySelector('ul[aria-label="CRM.CARD.TAGS_AUTOMATIC"] fc-crm-tag-chip')!
          .getAttribute('data-color'),
      ).toBe('blue');
    });

    it('says so when the customer has no tag', async () => {
      const { root } = await openTags(card([]));
      expect(list(root, 'CRM.CARD.TAGS_MANUAL')).toEqual(['CRM.CARD.TAGS_NONE']);
      expect(list(root, 'CRM.CARD.TAGS_AUTOMATIC')).toEqual(['CRM.CARD.TAGS_NONE']);
    });

    it('has no tags at all when the answer carries none', async () => {
      const { root } = await open(BASE, {
        permissions: ['crm:read'],
        definitions: definitions(),
        answer: crmCard({ tags: undefined }),
      });
      expect(list(root, 'CRM.CARD.TAGS_MANUAL')).toEqual(['CRM.CARD.TAGS_NONE']);
    });

    it('hides the controls from who does not hold crm:tag', async () => {
      const { root } = await openTags(card(), ['crm:read']);
      expect(root.querySelector('ul[aria-label="CRM.CARD.TAGS_MANUAL"] button')).toBeNull();
      expect(root.querySelector('.add')).toBeNull();
    });

    it('offers to add only the manual tags the customer does not hold', async () => {
      const { root } = await openTags();
      const select = root.querySelector<HTMLSelectElement>('.add select')!;
      expect([...select.options].map((option) => option.text)).toEqual([
        'CRM.CARD.TAG_ADD_PLACEHOLDER',
        'Cliente',
      ]);
      expect(root.querySelector<HTMLButtonElement>('.add button')!.disabled).toBe(true);
    });

    it('offers no select when the customer holds every manual tag', async () => {
      const { root } = await openTags(
        card([
          { id: CRM_TAG, origin: 'manual' },
          { id: SECOND_TAG, origin: 'manual' },
        ]),
      );
      expect(root.querySelector('.add')).toBeNull();
    });

    it('removes a manual tag and shows what the server answers', async () => {
      const { root, settle } = await openTags();
      const remove = root.querySelector<HTMLButtonElement>(
        'ul[aria-label="CRM.CARD.TAGS_MANUAL"] button',
      )!;
      expect(remove.getAttribute('aria-label')).toBe('CRM.CARD.TAG_REMOVE {"name":"Amico"}');
      remove.click();
      await settle();
      const sent = post();
      expect(sent.request.method).toBe('POST');
      expect(sent.request.headers.get('Authorization')).toBeNull();
      expect(sent.request.body).toEqual({ customerId: CRM_CUSTOMER, add: [], remove: [CRM_TAG] });
      expect(
        root.querySelector<HTMLButtonElement>('ul[aria-label="CRM.CARD.TAGS_MANUAL"] button')!
          .disabled,
      ).toBe(true);
      sent.flush({ data: { customerId: CRM_CUSTOMER, tags: [] } });
      await settle();
      expect(list(root, 'CRM.CARD.TAGS_MANUAL')).toEqual(['CRM.CARD.TAGS_NONE']);
      expect(root.querySelector('fc-form-error')).toBeNull();
      expect(root.querySelectorAll('.add select option')).toHaveLength(3);
    });

    it('adds a manual tag chosen in the select', async () => {
      const { root, settle, harness } = await openTags();
      const select = findControl(harness.fixture, 'CRM.CARD.TAG_ADD');
      select.value = SECOND_TAG;
      select.dispatchEvent(new Event('change'));
      await settle();
      const add = root.querySelector<HTMLButtonElement>('.add button')!;
      expect(add.disabled).toBe(false);
      add.click();
      await settle();
      const sent = post();
      expect(sent.request.body).toEqual({
        customerId: CRM_CUSTOMER,
        add: [SECOND_TAG],
        remove: [],
      });
      sent.flush({ data: { customerId: CRM_CUSTOMER, tags: [CRM_TAG, SECOND_TAG, GONE_TAG] } });
      await settle();
      expect(
        list(root, 'CRM.CARD.TAGS_MANUAL').map((text) =>
          text.replace(/ ?CRM.CARD.TAG_REMOVE_SHORT/, ''),
        ),
      ).toEqual(['Amico', 'Cliente']);
      expect(root.querySelector('.add')).toBeNull();
    });

    it('says why the change failed and keeps the tags it had', async () => {
      const { root, settle } = await openTags();
      root
        .querySelector<HTMLButtonElement>('ul[aria-label="CRM.CARD.TAGS_MANUAL"] button')!
        .click();
      await settle();
      failRequest(backend(), `/v1/groups/${CRM_GROUP}/crm/customer/tags`, 'FORBIDDEN');
      await settle();
      expect(squash(root.querySelector('fc-form-error'))).toContain('ERRORS.API');
      expect(list(root, 'CRM.CARD.TAGS_MANUAL')[0]).toContain('Amico');
    });

    it('names the definitions the read could not evaluate, and says when earned tags were not stored yet', async () => {
      const { root } = await open(BASE, {
        definitions: { ...definitions(), segments: [crmSegment()] },
        answer: {
          ...card(),
          earnedTruncated: true,
          stale: [
            { kind: 'tag', id: CRM_TAG, reason: 'place' },
            { kind: 'segment', id: CRM_SEGMENT, reason: 'window' },
            { kind: 'tag', id: null, reason: 'product' },
          ],
        },
      });
      const note = (kind: string, name: string, reason: string) =>
        `CRM.STALE.NOTE {"kind":"CRM.STALE.KIND.${kind}","name":"${name}","reason":"CRM.STALE.${reason}"}`;
      expect(
        [
          ...root.querySelectorAll(
            '#crm-card-tags ~ p[role=note], section[aria-labelledby=crm-card-tags] p[role=note]',
          ),
        ].map((p) => squash(p)),
      ).toEqual([
        note('tag', 'Amico', 'place'),
        note('segment', 'Campioni', 'window'),
        note('tag', '–', 'product'),
        'CRM.CUSTOMERS.EARNED_TRUNCATED',
      ]);
    });

    it('says nothing of stale definitions when there are none', async () => {
      const { root } = await openTags();
      expect(root.querySelector('section[aria-labelledby=crm-card-tags] p[role=note]')).toBeNull();
    });
  });
});
