import { BlockList, isIP } from 'node:net';

/** Most entries of an allowlist of addresses. */
export const MAX_ALLOWLIST_ENTRIES = 20;

const ENTRY = /^([0-9A-Fa-f:.]+)(?:\/(\d{1,3}))?$/;

/**
 * Reads one entry of an allowlist: an IPv4 or IPv6 address, alone or with a prefix length (`203.0.113.0/24`, `2001:db8::/32`).
 *
 * @param text The entry as written.
 * @returns The address, the family and the prefix length (the whole address when none is written), or `null` when the entry is not valid.
 */
export function parseAllowlistEntry(text: string): { readonly address: string; readonly family: 'ipv4' | 'ipv6'; readonly prefix: number } | null {
  const match = ENTRY.exec(text);
  const version = match === null ? 0 : isIP(match[1]!);
  if (match === null || version === 0) {
    return null;
  }
  const family = version === 4 ? 'ipv4' : 'ipv6';
  const widest = version === 4 ? 32 : 128;
  const prefix = match[2] === undefined ? widest : Number(match[2]);
  return prefix > widest ? null : { address: match[1]!, family, prefix };
}

/**
 * Tells whether a client address is inside an allowlist (`null` means no restriction). An IPv4 address that arrives as IPv4-mapped IPv6 (`::ffff:203.0.113.7`) is judged as the IPv4 address. A client address that is missing or
 * not an address is refused, and so is every address of an allowlist whose entries do not parse (a stored list is checked when it is written, so this never happens for a list the server wrote).
 *
 * @param allowlist The entries, or `null` for no restriction.
 * @param ip The address of the client as Express resolves it (`req.ip`).
 * @returns `true` when the client may go on.
 */
export function ipAllowed(allowlist: readonly string[] | null, ip: string | undefined): boolean {
  if (allowlist === null) {
    return true;
  }
  const version = ip === undefined ? 0 : isIP(ip);
  if (ip === undefined || version === 0) {
    return false;
  }
  const list = new BlockList();
  for (const entry of allowlist) {
    const parsed = parseAllowlistEntry(entry);
    if (parsed !== null) {
      list.addSubnet(parsed.address, parsed.prefix, parsed.family);
    }
  }
  return list.check(ip, version === 4 ? 'ipv4' : 'ipv6');
}
