import { fileSafe, qrFileName } from './table-qr.types';

describe('fileSafe', () => {
  it('drops accents, separators and reserved characters', () => {
    expect(fileSafe('Sala Più / Terrazza')).toBe('Sala-Piu-Terrazza');
    expect(fileSafe('  ../tavolo 4  ')).toBe('tavolo-4');
  });

  it('keeps at most 60 characters', () => {
    expect(fileSafe('a'.repeat(100))).toHaveLength(60);
  });
});

describe('qrFileName', () => {
  it('joins the room and the table', () => {
    expect(qrFileName({ roomName: 'Sala 1', tableName: 'T 12' })).toBe('Sala-1_T-12.svg');
  });

  it('falls back when nothing is left of a name', () => {
    expect(qrFileName({ roomName: '///', tableName: '' })).toBe('sala_tavolo.svg');
  });
});
