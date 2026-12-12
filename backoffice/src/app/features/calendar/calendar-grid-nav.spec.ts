import { moveOnDays } from './calendar-grid-nav';

describe('moveOnDays', () => {
  const always = () => true;

  it('moves one day or one week with the arrows', () => {
    expect(moveOnDays('ArrowLeft', '2027-03-15', always)).toBe('2027-03-14');
    expect(moveOnDays('ArrowRight', '2027-03-15', always)).toBe('2027-03-16');
    expect(moveOnDays('ArrowUp', '2027-03-15', always)).toBe('2027-03-08');
    expect(moveOnDays('ArrowDown', '2027-03-15', always)).toBe('2027-03-22');
  });

  it('goes to Monday with Home and to Sunday with End', () => {
    expect(moveOnDays('Home', '2027-03-18', always)).toBe('2027-03-15');
    expect(moveOnDays('End', '2027-03-18', always)).toBe('2027-03-21');
    expect(moveOnDays('Home', '2027-03-15', always)).toBe('2027-03-15');
    expect(moveOnDays('End', '2027-03-21', always)).toBe('2027-03-21');
  });

  it('ignores keys that are not a movement, including inherited property names', () => {
    expect(moveOnDays('a', '2027-03-15', always)).toBeNull();
    expect(moveOnDays('Enter', '2027-03-15', always)).toBeNull();
    expect(moveOnDays('toString', '2027-03-15', always)).toBeNull();
  });

  it('ignores a move that leaves the grid', () => {
    const inMarch = (date: string) => date.startsWith('2027-03');
    expect(moveOnDays('ArrowRight', '2027-03-31', inMarch)).toBeNull();
    expect(moveOnDays('ArrowLeft', '2027-03-02', inMarch)).toBe('2027-03-01');
    expect(moveOnDays('ArrowLeft', '2027-03-01', inMarch)).toBeNull();
    expect(moveOnDays('Home', '2027-03-03', (date) => date >= '2027-03-02')).toBeNull();
  });
});
