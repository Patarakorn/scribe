// Which of a save's own addresses another app is handed.
//
// A save's link is whatever the person pasted or a page said about itself. An AI client that is
// handed an address may fetch it, and it may do so from inside somebody's network. So only an
// address on the open web goes out: http or https, a name with a dot in it or a public IP, no
// user name or password. An address of this machine, of a private network or of a cloud's
// metadata service is dropped, however it is written.
//
// Nothing is looked up here. A public name can still point at a private address; the client that
// fetches is the one that can know. The IPv4 ranges below are the ones the link pipeline refuses
// for its own fetches (workers/src/links/ssrf.ts).
//
// What is handed on is never the stored text. It is the address as this parser read it, written
// out again, and a stored text that another parser could read differently is refused outright.

/** Longer than any address a person would follow. */
const MAX_CHARS = 2048;

// Network and prefix length, as in workers/src/links/ssrf.ts.
const BLOCKED_V4: [number, number, number, number, number][] = [
  [0, 0, 0, 0, 8], // "this network"
  [10, 0, 0, 0, 8], // private
  [100, 64, 0, 0, 10], // carrier-grade NAT
  [127, 0, 0, 0, 8], // this machine
  [169, 254, 0, 0, 16], // link-local, including the metadata service
  [172, 16, 0, 0, 12], // private
  [192, 0, 0, 0, 24], // protocol assignments
  [192, 0, 2, 0, 24], // documentation
  [192, 88, 99, 0, 24], // 6to4 relay
  [192, 168, 0, 0, 16], // private
  [198, 18, 0, 0, 15], // benchmarking
  [198, 51, 100, 0, 24], // documentation
  [203, 0, 113, 0, 24], // documentation
  [224, 0, 0, 0, 4], // multicast
  [240, 0, 0, 0, 4], // reserved, including broadcast
];

function within(bytes: number[], network: number[], prefix: number): boolean {
  for (let bit = 0; bit < prefix; bit += 8) {
    const width = Math.min(8, prefix - bit);
    const mask = (0xff << (8 - width)) & 0xff;
    if (((bytes[bit / 8] ?? 0) & mask) !== ((network[bit / 8] ?? 0) & mask)) return false;
  }
  return true;
}

function publicV4(bytes: number[]): boolean {
  return !BLOCKED_V4.some(([a, b, c, d, prefix]) => within(bytes, [a, b, c, d], prefix));
}

/** The sixteen bytes of an IPv6 address as the URL parser writes it, or null when it is not one. */
function v6Bytes(address: string): number[] | null {
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const groups = (half: string) => (half ? half.split(':') : []);
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const bytes: number[] = [];
  for (const group of [...head, ...new Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail]) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
    const value = parseInt(group, 16);
    bytes.push(value >> 8, value & 255);
  }
  return bytes;
}

// IPv6 is judged the other way round from IPv4: an address counts only when it is in the one
// block the open internet uses, 2000::/3, and not in a part of it set aside for something else.
// Everything outside that block (this machine, link-local, site-local, unique local, multicast,
// and every way of writing an IPv4 address inside an IPv6 one) is dropped without a list that
// could miss one. Stricter than the link pipeline, which has to fetch what people really paste.
const SET_ASIDE_V6: [number[], number][] = [
  [[0x20, 0x01, 0x00], 23], // 2001::/23, protocol assignments, Teredo among them
  [[0x20, 0x01, 0x0d, 0xb8], 32], // 2001:db8::/32, documentation
  [[0x3f, 0xff, 0x00], 20], // 3fff::/20, documentation
];

function publicV6(bytes: number[]): boolean {
  if (!within(bytes, [0x20], 3)) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return publicV4(bytes.slice(2, 6)); // 2002::/16, 6to4: judged by the IPv4 address inside
  return !SET_ASIDE_V6.some(([network, prefix]) => within(bytes, network, prefix));
}

/**
 * Last parts of a name that mean this machine, a network of one's own or a cluster, or that no
 * public name server answers, whatever they resolve to where the client runs.
 */
const PRIVATE_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|private|lan|home|corp|svc|consul|arpa|test|invalid|example|onion)$/;
/** A name the public DNS could hold: parts of letters, digits and hyphens, the last one a top-level domain. */
const PUBLIC_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

function publicHost(hostname: string): boolean {
  // The URL parser has already made the host lower case, turned "127.1", "2130706433" and
  // "0x7f.0.0.1" into four plain numbers, and put an IPv6 address in brackets.
  const host = hostname.replace(/\.$/, '');
  if (host.startsWith('[')) {
    const bytes = v6Bytes(host.slice(1, -1));
    return bytes !== null && publicV6(bytes);
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const bytes = host.split('.').map(Number);
    return bytes.every((byte) => byte <= 255) && publicV4(bytes);
  }
  return PUBLIC_NAME.test(host) && !PRIVATE_NAME.test(host);
}

/**
 * A backslash, a space, a tab, a line break, a control character or a character nobody sees.
 * Parsers disagree about an address that holds one: this one reads the host of
 * "http://public.example.com\\@169.254.169.254/" as public.example.com, and curl and Python read
 * 169.254.169.254; a tab inside a host is dropped by some and ends the host for others.
 */
const READ_DIFFERENTLY = /[\\\s\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff9-\ufffb]/;

/**
 * A save's own address, when it is an address on the open web: as it was read here, not as it was
 * stored, so that whoever reads it next reads the same host. Otherwise null.
 */
export function publicWebAddress(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value === '' || value.length > MAX_CHARS || READ_DIFFERENTLY.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (!publicHost(url.hostname)) return null;
  return url.href.length > MAX_CHARS ? null : url.href;
}
