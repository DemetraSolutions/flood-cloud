import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { encryptLegacy, legacyEncryptionKey } from '../helpers/legacy-fixtures.ts';
import { cardItem, companyItem, contactItem, dealerItem, groupItem, idOf, placeItem, productItem, userItem } from '../../src/modules/search/search.mapper.ts';

const id = new ObjectId();
const hex = id.toHexString();
const group = new ObjectId();
const encrypted = encryptLegacy('Segreto', legacyEncryptionKey());

describe('the items of the global search', () => {
  it('reads the id of a document as hexadecimal text', () => {
    assert.equal(idOf({ _id: id }), hex);
  });

  it('shows a product by its computed name, else its code, else its id, with the code and the family', () => {
    assert.deepEqual(productItem({ _id: id, __title: ' Caffè ', code: 'CAF1', type: 'product' }, 'name'), { id: hex, title: 'Caffè', subtitle: 'CAF1', match: 'name', family: 'products' });
    assert.deepEqual(productItem({ _id: id, __title: '', code: 'CAF1', type: 'service' }, 'code'), { id: hex, title: 'CAF1', subtitle: 'CAF1', match: 'code', family: 'services' });
    assert.deepEqual(productItem({ _id: id, __title: null, code: 7, variant: { status: true } }, 'name'), { id: hex, title: hex, subtitle: null, match: 'name', family: 'modifiers' });
    assert.equal(productItem({ _id: id, type: 'games' }, 'name').family, 'tgm');
  });

  it('shows a contact by its company name, else first name and surname, and by what the text matched, else its codes', () => {
    assert.deepEqual(contactItem({ _id: id, companyName: 'Rossi Srl', name: 'Mario', surname: 'Rossi', contactCode: 'C-1' }, 'name', 'ross'), { id: hex, title: 'Rossi Srl', subtitle: 'C-1', match: 'name' });
    assert.deepEqual(contactItem({ _id: id, name: 'Mario', surname: 'Rossi', companyCode: '01234567890' }, 'name', 'mar'), { id: hex, title: 'Mario Rossi', subtitle: '01234567890', match: 'name' });
    assert.deepEqual(contactItem({ _id: id, name: 'Mario', contactCode: 'C-1', companyCode: 'V' }, 'name', 'mar'), { id: hex, title: 'Mario', subtitle: 'C-1', match: 'name' });
    assert.deepEqual(contactItem({ _id: id, name: 'Mario', surname: 'Rossi' }, 'name', 'mar'), { id: hex, title: 'Mario Rossi', subtitle: null, match: 'name' });
  });

  it('finds out which code a contact matched, in every stored form, without regard to case, and never in a personal text in the legacy encrypted format', () => {
    const base = { _id: id, contactCode: 'C-1', companyCode: 'VAT1' };
    assert.equal(contactItem({ ...base, email: 'Mario@Example.test' }, 'code', 'mario@example.TEST').subtitle, 'Mario@Example.test');
    assert.equal(contactItem({ ...base, email: ['a@example.test', 'b@example.test'] }, 'code', 'b@example.test').subtitle, 'b@example.test');
    assert.equal(contactItem({ ...base, fidelities: [{ code: 'CARD1' }, 'junk', ['nested'], { code: 7 }, { code: ' CARD2 ' }] }, 'code', 'card2').subtitle, 'CARD2');
    assert.equal(contactItem({ ...base, fidelities: 'not a list' }, 'code', 'card1').subtitle, 'C-1');
    assert.equal(contactItem({ ...base, code: 'RSSMRA80A01H501U' }, 'code', 'rssmra80a01h501u').subtitle, 'RSSMRA80A01H501U');
    // Nothing matches (the match came from a field the answer does not know): the codes of the contact.
    assert.equal(contactItem(base, 'code', 'zzz').subtitle, 'C-1');
    // A personal text in the legacy encrypted format is never shown, as a title, a code or a name.
    const hidden = contactItem({ _id: id, name: encrypted, surname: encrypted, companyName: encrypted, contactCode: encrypted, companyCode: encrypted, email: encrypted }, 'code', encrypted);
    assert.deepEqual(hidden, { id: hex, title: hex, subtitle: null, match: 'code' });
    // A contact found by a code that has no name is titled by the code.
    assert.deepEqual(contactItem({ _id: id, email: 'x@example.test' }, 'code', 'x@example.test'), { id: hex, title: 'x@example.test', subtitle: 'x@example.test', match: 'code' });
  });

  it('shows a card by its code and the name of its holder', () => {
    assert.deepEqual(cardItem({ _id: id, code: 'CARD1' }, 'code', 'Mario Rossi'), { id: hex, title: 'CARD1', subtitle: 'Mario Rossi', match: 'code' });
    assert.deepEqual(cardItem({ _id: id, code: 5 }, 'name', null), { id: hex, title: hex, subtitle: null, match: 'name' });
  });

  it('shows a company by its name, else its VAT number, with the group only when it was found across groups', () => {
    assert.deepEqual(companyItem({ _id: id, name: 'Bar Centrale', code: '012', groupId: group }, 'name', false), { id: hex, title: 'Bar Centrale', subtitle: '012', match: 'name' });
    assert.deepEqual(companyItem({ _id: id, name: ' ', code: '012', groupId: group }, 'code', true), { id: hex, groupId: group.toHexString(), title: '012', subtitle: '012', match: 'code' });
    assert.deepEqual(companyItem({ _id: id, groupId: ['x'] }, 'name', true), { id: hex, groupId: null, title: hex, subtitle: null, match: 'name' });
  });

  it('shows a place by its name, else its city, with the city as the secondary text', () => {
    assert.deepEqual(placeItem({ _id: id, name: 'Sede', city: 'Roma', groupId: group }, 'name', true), { id: hex, groupId: group.toHexString(), title: 'Sede', subtitle: 'Roma', match: 'name' });
    assert.deepEqual(placeItem({ _id: id, name: 4, city: 'Roma' }, 'name', false), { id: hex, title: 'Roma', subtitle: 'Roma', match: 'name' });
  });

  it('shows a user by his names, else his user name, with the user name as the secondary text; a user of the platform has no group', () => {
    assert.deepEqual(userItem({ _id: id, name: 'Anna', surname: 'Bianchi', userName: 'anna', groupId: group }, 'name', true), { id: hex, groupId: group.toHexString(), title: 'Anna Bianchi', subtitle: 'anna', match: 'name' });
    assert.deepEqual(userItem({ _id: id, name: 'Anna', userName: 'anna', groupId: null }, 'code', true), { id: hex, groupId: null, title: 'Anna', subtitle: 'anna', match: 'code' });
    assert.deepEqual(userItem({ _id: id, name: '', surname: 7, userName: 'anna' }, 'name', false), { id: hex, title: 'anna', subtitle: 'anna', match: 'name' });
  });

  it('shows a group by its name and a dealer by its business name and VAT number', () => {
    assert.deepEqual(groupItem({ _id: id, name: 'Gruppo' }, 'name'), { id: hex, title: 'Gruppo', subtitle: null, match: 'name' });
    assert.deepEqual(groupItem({ _id: id }, 'name'), { id: hex, title: hex, subtitle: null, match: 'name' });
    assert.deepEqual(dealerItem({ _id: id, businessName: 'Dealer', vatNumber: 'IT1' }, 'code'), { id: hex, title: 'Dealer', subtitle: 'IT1', match: 'code' });
    assert.deepEqual(dealerItem({ _id: id, vatNumber: 'IT1' }, 'code'), { id: hex, title: 'IT1', subtitle: 'IT1', match: 'code' });
  });
});
