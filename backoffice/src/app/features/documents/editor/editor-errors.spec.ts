import { readFileSync } from 'node:fs';
import { flattenDictionary } from '../../../core/i18n/dictionary';
import { I18nService } from '../../../core/i18n/i18n.service';
import { EDITOR_ISSUES, isStockRefusal, issueText, problemText } from './editor-errors';

const dictionary = flattenDictionary(JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')));
const i18n = { t: (key: string, params?: object) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`) } as unknown as I18nService;

describe('issueText', () => {
  it('uses the text of the editor for the reasons it explains', () => {
    expect(issueText(i18n, 'numberTaken')).toBe('DOCUMENTS.EDITOR.ISSUE.NUMBER_TAKEN');
    expect(issueText(i18n, 'paid')).toBe('DOCUMENTS.EDITOR.ISSUE.PAID');
  });

  it('has a text in the dictionary for each of them', () => {
    for (const issue of EDITOR_ISSUES) {
      const key = issueText(i18n, issue);
      expect(dictionary.has(key), key).toBe(true);
    }
  });

  it('uses the common text of the forms for any other reason', () => {
    expect(issueText(i18n, 'required')).toBe('FORM.ISSUE.REQUIRED');
    expect(issueText(i18n, 'neverSeen')).toBe('FORM.ISSUE.INVALID');
  });
});

describe('problemText', () => {
  it('names a line by its position', () => {
    expect(problemText(i18n, { field: 'lines.2.qt', issue: 'minimum' })).toBe('DOCUMENTS.EDITOR.PROBLEM.LINE {"position":3,"text":"FORM.ISSUE.MINIMUM"}');
    expect(problemText(i18n, { field: 'lines.0', issue: 'required' })).toContain('"position":1');
  });

  it('names the anomaly of the electronic invoice by its last field', () => {
    expect(problemText(i18n, { field: 'xml.header.transmission', issue: 'missing' })).toBe('DOCUMENTS.EDITOR.PROBLEM.XML {"text":"transmission (missing)"}');
  });

  it('names any other field by its name in the request', () => {
    expect(problemText(i18n, { field: 'payments', issue: 'underTotal' })).toBe('DOCUMENTS.EDITOR.PROBLEM.FIELD {"field":"payments","text":"DOCUMENTS.EDITOR.ISSUE.UNDER_TOTAL"}');
  });
});

describe('isStockRefusal', () => {
  it('recognizes the refusals of the warehouse for the lot or the serial numbers of the lines', () => {
    expect(isStockRefusal([{ field: 'lines.0.lots', issue: 'lotInsufficient' }, { field: 'lines.3.serials', issue: 'serialNotInStock' }])).toBe(true);
    expect(isStockRefusal([{ field: 'data.lines.1.serials', issue: 'serialInStock' }])).toBe(true);
  });

  it('is not one when there is no detail, or one is about something else', () => {
    expect(isStockRefusal([])).toBe(false);
    expect(isStockRefusal([{ field: 'lines.0.lots', issue: 'lotInsufficient' }, { field: 'number', issue: 'numberTaken' }])).toBe(false);
    expect(isStockRefusal([{ field: 'lines.0.lots', issue: 'incorrect' }])).toBe(false);
  });
});
