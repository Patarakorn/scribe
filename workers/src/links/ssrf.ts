// A guard around every address the pipeline fetches because a person pasted it (PRD 12).
//
// A link is somebody else's text. Fetched carelessly it can point this function at itself, at
// the private network behind it or at the cloud's metadata service. So:
//   * only http and https, on their usual ports, with no user name or password in the address;
//   * the name is looked up first and every address it has must be a public one;
//   * the connection then goes to the address that was checked, not to a second lookup;
//   * redirects are followed by hand, at most five, and each hop is checked the same way;
//   * the body is cut off at 5 MB and the whole fetch at 10 seconds.
// Nothing here sends cookies, credentials or anything about the person.
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import zlib from 'node:zlib';

export const MAX_LINK_BYTES = 5 * 1024 * 1024;
export const LINK_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 5;

/** A link that must not be fetched, or a body that is more than the pipeline will take. Never retried. */
export class BlockedLinkError extends Error {
  /** `address`: the link points somewhere it must not. `size` and `time`: the page itself was too much. */
  constructor(
    message: string,
    readonly kind: 'address' | 'size' | 'time' = 'address',
  ) {
    super(message);
    this.name = 'BlockedLinkError';
  }
}

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // this machine
  ['169.254.0.0', 16], // link-local, including the metadata service
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, including broadcast
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // this machine
  ['64:ff9b:1::', 48], // local NAT64
  ['100::', 64], // discard
  ['2001:db8::', 32], // documentation
  ['fc00::', 7], // unique local, including the metadata service's fd00:ec2::254
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** The sixteen bytes of an IPv6 address, or null when it is not one. */
function ipv6Bytes(address: string): number[] | null {
  let text = address;
  // A dotted tail ("::ffff:10.0.0.5") is the last four bytes written the IPv4 way.
  const dotted = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const parts = dotted[2].split('.').map(Number);
    if (parts.some((part) => part > 255)) return null;
    text = `${dotted[1]}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const groups = (half: string) => (half ? half.split(':') : []);
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...new Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const bytes: number[] = [];
  for (const group of all) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
    const value = parseInt(group, 16);
    bytes.push(value >> 8, value & 255);
  }
  return bytes;
}

/** True only for an address on the public internet. Anything unparseable is not public. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family !== 6) return false;
  const bytes = ipv6Bytes(address.replace(/%.*$/, ''));
  if (!bytes) return false;
  const v4 = (at: number) => bytes.slice(at, at + 4).join('.');
  // Addresses that carry an IPv4 address inside are judged by it: a mapped or translated
  // private address is still private.
  const zeros = (from: number, to: number) => bytes.slice(from, to).every((byte) => byte === 0);
  if (zeros(0, 10) && bytes[10] === 255 && bytes[11] === 255) return isPublicAddress(v4(12)); // ::ffff:a.b.c.d
  if (zeros(0, 12)) return false; // ::a.b.c.d (deprecated), :: and ::1
  if (bytes[0] === 0 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && zeros(4, 12)) return isPublicAddress(v4(12)); // 64:ff9b::/96
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return isPublicAddress(v4(2)); // 2002::/16 (6to4)
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return false; // 2001::/32 (Teredo)
  return !blocked.check(address.replace(/%.*$/, ''), 'ipv6');
}

export type Lookup = (hostname: string) => Promise<{ address: string; family: number }[]>;
export type TransportRequest = { url: URL; address: string; family: number; headers: Record<string, string>; signal: AbortSignal; maxBytes: number };
export type TransportResponse = { status: number; headers: Record<string, string>; body: Uint8Array };
/** Makes one request to `address`, for `url`'s host. Follows nothing and stops reading at `maxBytes`. */
export type Transport = (request: TransportRequest) => Promise<TransportResponse>;

export type GuardedResponse = { url: string; status: number; contentType: string | null; body: Uint8Array };
export type GuardedOptions = { maxBytes?: number; timeoutMs?: number; maxRedirects?: number; accept?: string };
export type GuardedFetch = (url: string, options?: GuardedOptions) => Promise<GuardedResponse>;

const systemLookup: Lookup = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

function decoded(body: Buffer, encoding: string | undefined, maxBytes: number): Buffer {
  const options = { maxOutputLength: maxBytes + 1 };
  try {
    if (encoding === 'gzip' || encoding === 'x-gzip') return zlib.gunzipSync(body, options);
    if (encoding === 'deflate') return zlib.inflateSync(body, options);
    if (encoding === 'br') return zlib.brotliDecompressSync(body, options);
  } catch {
    throw new BlockedLinkError('too large', 'size');
  }
  return body;
}

const nodeTransport: Transport = ({ url, address, family, headers, signal, maxBytes }) =>
  new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const request = (secure ? https : http).request(
      {
        protocol: url.protocol,
        host: url.hostname,
        servername: secure ? url.hostname : undefined,
        port: secure ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { ...headers, Host: url.host },
        signal,
        // The name was already looked up and checked. Connect to that address and no other.
        lookup: (_hostname: string, options: { all?: boolean }, callback: (error: Error | null, address: unknown, family?: number) => void) =>
          options?.all ? callback(null, [{ address, family }]) : callback(null, address, family),
      } as https.RequestOptions,
      (response) => {
        const parts: Buffer[] = [];
        let size = 0;
        response.on('data', (part: Buffer) => {
          size += part.length;
          if (size > maxBytes) {
            request.destroy(new BlockedLinkError('too large', 'size'));
            return;
          }
          parts.push(part);
        });
        response.on('error', reject);
        response.on('end', () => {
          try {
            const names: Record<string, string> = {};
            for (const [name, value] of Object.entries(response.headers)) if (value !== undefined) names[name.toLowerCase()] = Array.isArray(value) ? value[0] : value;
            resolve({ status: response.statusCode ?? 0, headers: names, body: decoded(Buffer.concat(parts), names['content-encoding'], maxBytes) });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    request.on('error', reject);
    request.end();
  });

/** The address of `url`, if it is one the pipeline may fetch. */
function allowedUrl(text: string): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new BlockedLinkError('not a web address');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedLinkError('not a web address');
  if (url.username || url.password) throw new BlockedLinkError('an address with credentials');
  // The URL parser leaves the port empty when it is the usual one for the scheme.
  if (url.port !== '') throw new BlockedLinkError('an unusual port');
  return url;
}

async function checkedAddress(url: URL, lookup: Lookup): Promise<{ address: string; family: number }> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new BlockedLinkError('a private address');
    return { address: host, family: isIP(host) };
  }
  if (!host.includes('.') || /\.(local|localhost|internal|lan|home|corp|intranet)$/i.test(host) || host.toLowerCase() === 'localhost') throw new BlockedLinkError('a private name');
  let found: { address: string; family: number }[];
  try {
    found = await lookup(host);
  } catch {
    throw new BlockedLinkError('no such host');
  }
  // One private address among the answers is enough to refuse: which one is used is not ours to choose later.
  if (found.length === 0 || found.some((entry) => !isPublicAddress(entry.address))) throw new BlockedLinkError('a private address');
  return found[0];
}

export function createGuardedFetch(deps: { lookup?: Lookup; transport?: Transport } = {}): GuardedFetch {
  const lookup = deps.lookup ?? systemLookup;
  const transport = deps.transport ?? nodeTransport;

  return async (start, options = {}) => {
    const maxBytes = options.maxBytes ?? MAX_LINK_BYTES;
    const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
    const abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, options.timeoutMs ?? LINK_TIMEOUT_MS);
    const headers = {
      Accept: options.accept ?? 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      'Accept-Encoding': 'gzip, br',
      'Accept-Language': 'en',
      'User-Agent': 'Mozilla/5.0 (compatible; LinkReader/1.0)',
    };
    try {
      let url = allowedUrl(start);
      for (let hop = 0; ; hop++) {
        const target = await checkedAddress(url, lookup);
        const response = await transport({ url, address: target.address, family: target.family, headers, signal: abort.signal, maxBytes });
        if (response.status >= 300 && response.status < 400 && response.headers.location) {
          if (hop >= maxRedirects) throw new BlockedLinkError('too many redirects');
          let next: string;
          try {
            next = new URL(response.headers.location, url).toString();
          } catch {
            throw new BlockedLinkError('not a web address');
          }
          url = allowedUrl(next);
          continue;
        }
        if (response.body.length > maxBytes) throw new BlockedLinkError('too large', 'size');
        return { url: url.toString(), status: response.status, contentType: response.headers['content-type'] ?? null, body: response.body };
      }
    } catch (error) {
      if (timedOut) throw new BlockedLinkError('took too long', 'time');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
}
