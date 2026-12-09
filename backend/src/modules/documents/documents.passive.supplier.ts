import type { Document } from 'mongodb';
import { INVALID, validate } from '../../shared/validation/schema.ts';
import type { Country } from '../companies/companies.repository.ts';
import { addressProblem } from '../companies/address.ts';
import { createContactBody } from '../contacts/contacts.schemas.ts';
import type { CreateContactBody } from '../contacts/contacts.schemas.ts';
import { vatNumberOf } from './documents.passive.parse.ts';
import type { PassiveParty } from './documents.passive.parse.ts';

/**
 * The supplier of a passive invoice (`doc/Tasks.md` step DOC6): the contact of the group it is matched to, or the contact that would be created from the data of the file. A contact that exists is **never changed**: it is matched on the VAT number (with the country) and, when
 * the file has none, on the tax code, and used as it is.
 *
 * @module
 */

/** What a supplier of a file is: a contact that exists, or the contact that is created when the invoice is confirmed. */
export type SupplierResolution =
  | { readonly kind: 'existing'; readonly contact: Document; readonly isSupplier: boolean; readonly ambiguous: boolean }
  | { readonly kind: 'create'; readonly body: CreateContactBody };

/**
 * Chooses the contact a file's supplier is matched to among the ones that have its VAT number or tax code (already ranked by the read: the VAT number first, then the age): a supplier is preferred to a contact that is not one.
 *
 * @param candidates The contacts found, at most five.
 * @returns The contact and whether more than one could have been chosen; `null` when there are none.
 */
export function chooseSupplier(candidates: readonly Document[]): { readonly contact: Document; readonly isSupplier: boolean; readonly ambiguous: boolean } | null {
  const suppliers = candidates.filter((contact) => contact['supplier'] === true);
  const pool = suppliers.length > 0 ? suppliers : candidates;
  const first = pool[0];
  return first === undefined ? null : { contact: first, isSupplier: first['supplier'] === true, ambiguous: pool.length > 1 };
}

/** The body of a contact, as complete as it can be: the address and the contact details only when the country and the province exist and the data are valid. */
async function bodyOf(party: PassiveParty, findCountry: (code: string) => Promise<Country | null>, complete: boolean): Promise<Document> {
  const vat = vatNumberOf(party.id) ?? undefined;
  const taxCode = party.id.taxCode ?? undefined;
  const country = party.address.country;
  let address: Document | undefined;
  if (complete) {
    const problem = country === null ? null : await addressProblem(findCountry, country, party.address.province ?? '', true);
    const known = country !== null && problem !== 'address.country';
    address = {
      ...(party.address.street === null ? {} : { street: party.address.street }),
      ...(party.address.postcode === null ? {} : { postcode: party.address.postcode }),
      ...(party.address.city === null ? {} : { city: party.address.city }),
      ...(known ? { countryCode: country } : {}),
      ...(known && problem === null && party.address.province !== null ? { areaCode: party.address.province } : {}),
    };
  }
  const details = complete ? { ...(party.phone === null ? {} : { phones: [party.phone] }), ...(party.email === null ? {} : { emails: [party.email] }) } : {};
  const common = { ...(address === undefined || Object.keys(address).length === 0 ? {} : { address }), ...details };
  return {
    supplier: true,
    customer: false,
    ...(party.companyName === null
      ? { person: { firstName: party.firstName ?? '', lastName: party.lastName ?? '', ...(taxCode === undefined ? {} : { taxCode }), ...common } }
      : { company: { name: party.companyName, ...(vat === undefined ? {} : { vatNumber: vat }), ...(taxCode === undefined ? {} : { taxCode }), ...common } }),
  };
}

/** Whether the contacts accept a body (nothing is thrown: the caller chooses what to do with a refusal). */
const accepted = (body: Document): boolean => createContactBody.parse(body, '', { report: () => INVALID }, 1) !== INVALID;

/**
 * The contact that would be created for a supplier that is not among the contacts: a supplier (not a customer), a company or a person as the file says, with its VAT number and tax code and, when they are valid, its address and contact details. The body is validated with the schema
 * of the contacts, so what the preview shows is **exactly** what the creation sends to the contacts service; a datum the contacts do not accept (an e-mail that is not one, a telephone number too long) leaves the address and the contact details out, never the cause of a refusal.
 *
 * @param party The supplier of the file.
 * @param findCountry Reads a country of the platform by its code.
 * @returns The validated body.
 * @throws {AppError} `VALIDATION_ERROR` (`422`) with the field `supplier` when even the names and the codes of the file are not accepted by the contacts.
 */
export async function supplierBodyOf(party: PassiveParty, findCountry: (code: string) => Promise<Country | null>): Promise<CreateContactBody> {
  const full = await bodyOf(party, findCountry, true);
  return validate(createContactBody, accepted(full) ? full : await bodyOf(party, findCountry, false), 'supplier');
}
