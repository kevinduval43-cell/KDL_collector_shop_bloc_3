import dns, { type LookupAddress, type LookupAllOptions } from 'node:dns';

/**
 * Chromium résout lui-même *.localhost vers la machine locale (RFC 6761), mais Node interroge le
 * système, qui échoue sous Windows sans fichier hosts. Les appels d'API de Playwright passent par
 * `dns.promises.lookup` : on y applique la même règle, sans toucher aux autres noms.
 */
const original = dns.promises.lookup;

dns.promises.lookup = (async (hostname: string, options?: LookupAllOptions) => {
  if (!hostname.toLowerCase().endsWith('.localhost')) return original(hostname, options as LookupAllOptions);
  const addresses: LookupAddress[] = options?.family === 6 ? [] : [{ address: '127.0.0.1', family: 4 }];
  return options?.all ? addresses : addresses[0];
}) as typeof dns.promises.lookup;
