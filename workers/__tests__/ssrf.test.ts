// The guard around every address the pipeline fetches on a person's behalf (PRD 12): a pasted
// link must never reach this machine, the private network or a cloud metadata service.
import { describe, expect, it, vi } from 'vitest';

import { BlockedLinkError, createGuardedFetch, isPublicAddress, type Lookup, type Transport } from '../src/links/ssrf';

const PUBLIC = '93.184.216.34';
const bytes = (text: string) => new TextEncoder().encode(text);
const page = (body = 'hello', headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' }) => ({ status: 200, headers, body: bytes(body) });

function guarded(answers: Record<string, string[]> = {}, respond: Transport = async () => page()) {
  const lookup = vi.fn<Lookup>(async (host) => (answers[host] ?? [PUBLIC]).map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  const transport = vi.fn<Transport>(respond);
  return { fetch: createGuardedFetch({ lookup, transport }), lookup, transport };
}

describe('isPublicAddress', () => {
  it('accepts ordinary public addresses', () => {
    for (const address of ['93.184.216.34', '8.8.8.8', '172.15.255.255', '172.32.0.1', '2606:2800:220:1:248:1893:25c8:1946', '2001:4860:4860::8888']) expect(isPublicAddress(address), address).toBe(true);
  });

  it('refuses this machine, private networks, link-local and metadata addresses', () => {
    const refused = [
      '127.0.0.1', '127.8.9.10', '0.0.0.0', '10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.1', '169.254.169.254', '169.254.170.2', '100.64.0.1', '100.127.255.255',
      '192.0.0.8', '192.0.2.1', '198.18.0.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '240.0.0.1', '255.255.255.255',
      '::', '::1', 'fc00::1', 'fd12:3456:789a::1', 'fe80::1', 'ff02::1', '2001:db8::1', 'fd00:ec2::254',
      '::ffff:127.0.0.1', '::ffff:10.0.0.5', '::ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe', '2002:7f00:1::1',
      'not-an-address', '',
    ];
    for (const address of refused) expect(isPublicAddress(address), address).toBe(false);
  });
});

describe('guarded fetch', () => {
  it('fetches a public page from the address it checked', async () => {
    const g = guarded({ 'example.com': [PUBLIC] });
    const response = await g.fetch('https://example.com/a?b=1');
    expect(response).toMatchObject({ url: 'https://example.com/a?b=1', status: 200, contentType: 'text/html; charset=utf-8' });
    expect(new TextDecoder().decode(response.body)).toBe('hello');
    // The connection goes to the checked address, so a second DNS answer cannot swap it.
    expect(g.transport.mock.calls[0][0]).toMatchObject({ address: PUBLIC, family: 4 });
    expect(g.transport.mock.calls[0][0].url.hostname).toBe('example.com');
    expect(g.lookup).toHaveBeenCalledTimes(1);
  });

  it('refuses anything that is not plain http or https on the usual ports, before looking anything up', async () => {
    const g = guarded();
    for (const url of ['ftp://example.com/a', 'file:///etc/passwd', 'gopher://example.com/', 'javascript:alert(1)', 'https://user:pass@example.com/', 'https://example.com:8443/', 'http://example.com:22/', 'not a url']) {
      await expect(g.fetch(url), url).rejects.toBeInstanceOf(BlockedLinkError);
    }
    expect(g.lookup).not.toHaveBeenCalled();
    expect(g.transport).not.toHaveBeenCalled();
  });

  it('refuses addresses written as numbers, however they are spelled', async () => {
    const g = guarded();
    for (const url of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://017700000001/', 'http://[::ffff:10.0.0.5]/', 'http://10.0.0.5/', 'http://printer.local/', 'http://metadata.google.internal/']) {
      await expect(g.fetch(url), url).rejects.toBeInstanceOf(BlockedLinkError);
    }
    expect(g.transport).not.toHaveBeenCalled();
  });

  it('refuses a name that resolves to a private address, even beside a public one', async () => {
    const g = guarded({ 'rebind.example': ['10.0.0.5'], 'mixed.example': [PUBLIC, '127.0.0.1'], 'six.example': ['fd00::1'], 'nowhere.example': [] });
    for (const host of ['rebind.example', 'mixed.example', 'six.example', 'nowhere.example']) await expect(g.fetch(`https://${host}/`), host).rejects.toBeInstanceOf(BlockedLinkError);
    expect(g.transport).not.toHaveBeenCalled();
  });

  it('follows redirects, checking every hop', async () => {
    const hops: Record<string, { status: number; headers: Record<string, string>; body: Uint8Array }> = {
      'https://a.example/start': { status: 302, headers: { location: '/next' }, body: bytes('') },
      'https://a.example/next': { status: 301, headers: { location: 'https://b.example/final' }, body: bytes('') },
      'https://b.example/final': page('arrived'),
      'https://a.example/inside': { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' }, body: bytes('') },
      'https://a.example/rebind': { status: 307, headers: { location: 'https://internal.example/' }, body: bytes('') },
      'https://a.example/scheme': { status: 302, headers: { location: 'file:///etc/passwd' }, body: bytes('') },
    };
    const g = guarded({ 'internal.example': ['192.168.1.10'] }, async ({ url }) => hops[url.toString()]);
    const response = await g.fetch('https://a.example/start');
    expect(response.url).toBe('https://b.example/final');
    expect(new TextDecoder().decode(response.body)).toBe('arrived');
    expect(g.lookup).toHaveBeenCalledTimes(3);
    for (const path of ['inside', 'rebind', 'scheme']) await expect(g.fetch(`https://a.example/${path}`), path).rejects.toBeInstanceOf(BlockedLinkError);
  });

  it('gives up after five redirects', async () => {
    let count = 0;
    const g = guarded({}, async () => ({ status: 302, headers: { location: `/hop-${++count}` }, body: bytes('') }));
    await expect(g.fetch('https://loop.example/')).rejects.toThrow('too many redirects');
    expect(g.transport).toHaveBeenCalledTimes(6);
  });

  it('refuses a body over the limit and tells the transport where to stop', async () => {
    const g = guarded({}, async () => page('x'.repeat(2000)));
    await expect(g.fetch('https://big.example/', { maxBytes: 1000 })).rejects.toThrow('too large');
    expect(g.transport.mock.calls[0][0].maxBytes).toBe(1000);
    const usual = guarded();
    await usual.fetch('https://example.com/');
    expect(usual.transport.mock.calls[0][0].maxBytes).toBe(5 * 1024 * 1024);
  });

  it('gives up on a server that never answers', async () => {
    const g = guarded({}, ({ signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
    await expect(g.fetch('https://slow.example/', { timeoutMs: 20 })).rejects.toThrow('took too long');
  });

  it('hands back an error status for the caller to judge, and sends no cookies or credentials', async () => {
    const g = guarded({}, async () => ({ status: 404, headers: {}, body: bytes('gone') }));
    expect((await g.fetch('https://example.com/missing')).status).toBe(404);
    const sent = g.transport.mock.calls[0][0].headers;
    expect(Object.keys(sent).map((name) => name.toLowerCase()).sort()).toEqual(['accept', 'accept-encoding', 'accept-language', 'user-agent']);
  });
});
