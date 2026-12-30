// Which of a save's own addresses another app is handed.
//
// A save's link is whatever the person pasted or a page said about itself. An AI client that is
// handed an address may fetch it, and it may do so from inside somebody's network. So only an
// address on the open web goes out: http or https, a name with a dot in it or a public IP, no
// user name or password. An address of this machine, of a private network or of a cloud's
// metadata service is dropped, however it is written.
//
// Nothing is looked up here. A public name can still point at a private address; the client that
// fetches is the one that can know, and the ranges below are the ones the link pipeline refuses
// for its own fetches (workers/src/links/ssrf.ts).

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

const BLOCKED_V6: [number[], number][] = [
  [[0x00, 0x64, 0xff, 0x9b, 0x00, 0x01], 48], // 64:ff9b:1::/48, local NAT64
  [[0x01, 0x00, 0, 0, 0, 0, 0, 0], 64], // 100::/64, discard
  [[0x20, 0x01, 0x0d, 0xb8], 32], // 2001:db8::/32, documentation
  [[0xfc], 7], // unique local, including the metadata service's fd00:ec2::254
  [[0xfe, 0x80], 10], // link-local
  [[0xff], 8], // multicast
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

function publicV6(bytes: number[]): boolean {
  const zeros = (from: number, to: number) => bytes.slice(from, to).every((byte) => byte === 0);
  // An address that carries an IPv4 address inside is judged by it.
  if (zeros(0, 10) && bytes[10] === 255 && bytes[11] === 255) return publicV4(bytes.slice(12)); // ::ffff:a.b.c.d
  if (zeros(0, 12)) return false; // ::, ::1 and ::a.b.c.d
  if (bytes[0] === 0 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && zeros(4, 12)) return publicV4(bytes.slice(12)); // 64:ff9b::/96
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return publicV4(bytes.slice(2, 6)); // 2002::/16, 6to4
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return false; // 2001::/32, Teredo
  return !BLOCKED_V6.some(([network, prefix]) => within(bytes, network, prefix));
}

/** Names that mean this machine or a network of one's own, whatever they resolve to. */
const PRIVATE_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa)$/;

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
  // A name: it needs a dot, a last part that is not a number, and no private ending.
  if (!host.includes('.') || PRIVATE_NAME.test(host)) return false;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(host);
}

/** A save's own address as it was stored, when it is an address on the open web. Otherwise null. */
export function publicWebAddress(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value === '' || value.length > MAX_CHARS || value !== value.trim()) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return publicHost(url.hostname) ? value : null;
}
