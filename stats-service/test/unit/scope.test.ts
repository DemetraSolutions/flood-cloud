import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import { DEFAULT_TIME_SLOTS, DEVICE_TERMINAL_PROJECTION, buildCalendars, parseTimeSlots, paymentTypesOf, resolveDays, terminalsOf } from '../../src/semantic/scope.ts';
import type { PlaceRecord } from '../../src/semantic/scope.ts';

test('the payment types of a place: valid entries only, names in the language asked for', () => {
  const id = new ObjectId();
  assert.deepEqual(
    paymentTypesOf([{ id: 'a', name: 'Sala' }, { id, name: { it: 'Asporto', en: 'Take away' } }, { id: 'c', name: { de: 'Nur' } }, { id: 'd', name: '' }, { id: 5, name: 'Cinque' }, { name: 'No id' }, { id: 'e' }, 'text', null, 7, []], 'en'),
    [
      { id: 'a', name: 'Sala' },
      { id: id.toHexString(), name: 'Take away' },
      { id: 'c', name: 'Nur' },
    ],
  );
  assert.deepEqual(paymentTypesOf(undefined, 'it'), []);
  assert.deepEqual(paymentTypesOf({ id: 'a', name: 'x' }, 'it'), []);
});

const place = (overrides: Partial<PlaceRecord> = {}): PlaceRecord => ({ id: '1'.repeat(24), name: 'Roma', companyId: null, timezone: 'Europe/Rome', operatingTime: '05:00', paymentTypes: [{ id: 'a', name: 'Sala' }], terminals: [], rooms: [], ...overrides });

test('the days of a request in a place: the days given, or the relative period around the accounting day of the place', () => {
  const at = Date.parse('2026-05-05T02:00:00Z'); // 04:00 in Rome
  assert.deepEqual(resolveDays({ from: '2026-05-01', to: '2026-05-02' }, 300, 'Europe/Rome', at), { from: '2026-05-01', to: '2026-05-02' });
  assert.deepEqual(resolveDays({ period: 'today' }, 300, 'Europe/Rome', at), { from: '2026-05-04', to: '2026-05-04' });
  assert.deepEqual(resolveDays({ period: 'today' }, 0, 'Europe/Rome', at), { from: '2026-05-05', to: '2026-05-05' });
});

test('the calendar of a place resolves the period with its own opening and keeps its payment types', () => {
  const at = Date.parse('2026-05-05T02:30:00Z'); // 04:30 in Rome, 22:30 on May 4 in New York
  const calendars = buildCalendars([place(), place({ id: '2'.repeat(24), timezone: 'America/New_York', operatingTime: null, paymentTypes: [] })], { openingTime: '03:00', timeSlots: [] }, { period: 'today' }, at);
  assert.deepEqual(calendars.map((calendar) => calendar.days), [{ from: '2026-05-04', to: '2026-05-04' }, { from: '2026-05-04', to: '2026-05-04' }]);
  assert.deepEqual(calendars[0]?.paymentTypes, [{ id: 'a', name: 'Sala' }]);
  assert.equal(calendars[0]?.interval?.start.toISOString(), '2026-05-04T03:00:00.000Z');
  assert.equal(calendars[1]?.interval?.start.toISOString(), '2026-05-04T07:00:00.000Z');
});

test('the POS terminals of a place: id and name of each device and configuration, empty ids and nameless terminals left out, nothing else read', () => {
  assert.deepEqual(
    terminalsOf([
      { password: 'SECRET', posProtocol17terminalId: 'p1', posProtocol17name: ' Nexi ', posDojoTerminalId: 'd1', posDojoName: 'Dojo' },
      { posProtocol17terminalId: '', posProtocol17name: 'Empty id', posDojoTerminalId: 'noName', posDojoName: '  ' },
      { multisafepayTerminals: [{ terminalId: 'm1', name: 'Msp', token: 'SECRET' }, { terminalId: '', name: 'x' }, { terminalId: 'm2' }, 'bad', null], posProtocol17Configs: [{ terminalId: 7, name: 'Seven' }, { terminalId: Number.NaN, name: 'NaN' }, { terminalId: true, name: 'bool' }] },
      { multisafepayTerminals: 'not a list', posProtocol17Configs: { terminalId: 'a', name: 'b' } },
      'bad',
      null,
      [],
    ]),
    [
      { id: 'p1', name: 'Nexi' },
      { id: 'd1', name: 'Dojo' },
      { id: '7', name: 'Seven' },
      { id: 'm1', name: 'Msp' },
    ],
  );
  assert.deepEqual(terminalsOf(undefined), []);
  assert.deepEqual(terminalsOf({ posProtocol17terminalId: 'x', posProtocol17name: 'y' }), []);
  // the projection names only terminal ids and names
  assert.ok(Object.keys(DEVICE_TERMINAL_PROJECTION).every((key) => /^devices\.(posProtocol17|posDojo|multisafepayTerminals|posProtocol17Configs)/.test(key) && /(terminalId|TerminalId|name|Name)$/.test(key)));
});

test('the default time slots are four of six hours; the stored slots are whole hours with the end included', () => {
  assert.deepEqual(DEFAULT_TIME_SLOTS, [{ start: 0, end: 5 }, { start: 6, end: 11 }, { start: 12, end: 17 }, { start: 18, end: 23 }]);
  assert.deepEqual(parseTimeSlots([{ start: 22, end: 2 }, { start: 9, end: 12 }, { start: 24, end: 1 }, 'x']), [{ start: 22, end: 2 }, { start: 9, end: 12 }]);
});
