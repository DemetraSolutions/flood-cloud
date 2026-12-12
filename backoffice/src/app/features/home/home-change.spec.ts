import { changeOf } from './home-change';

const t = (key: string, params?: Record<string, string | number>) =>
  params === undefined ? key : `${key} ${JSON.stringify(params)}`;
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('changeOf', () => {
  it('shows a rise as arrow and percentage, a fall as arrow and minus', () => {
    expect(changeOf(15, 10, 'count', t, 'it')).toEqual({ text: '+50%', glyph: '▲', tone: 'good' });
    expect(changeOf(5, 10, 'count', t, 'it')).toEqual({ text: '-50%', glyph: '▼', tone: 'bad' });
    expect(changeOf(1001, 1000, 'money', t, 'it').text).toBe('+0,1%');
  });

  it('says there is no change, with a mark that is not an arrow', () => {
    expect(changeOf(7, 7, 'count', t, 'it')).toEqual({
      text: 'HOME.CHANGE.NONE',
      glyph: '●',
      tone: 'none',
    });
    expect(changeOf(0, 0, 'money', t, 'it').text).toBe('HOME.CHANGE.NONE');
  });

  it('gives the absolute difference, not a percentage, when the reference is zero', () => {
    const count = changeOf(5, 0, 'count', t, 'it');
    expect(count.text).toBe('HOME.CHANGE.FROM_ZERO {"value":"+5"}');
    expect(count.glyph).toBe('▲');
    expect(count.tone).toBe('good');
    expect(plain(changeOf(2500, 0, 'money', t, 'it').text)).toBe(
      'HOME.CHANGE.FROM_ZERO {"value":"+25,00 €"}',
    );
  });
});
