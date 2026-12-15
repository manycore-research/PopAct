import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable, pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { z } from 'zod';
import { ModelGenerationError } from '../shared/model-generation';

const reserved = new BlockList();
for (const cidr of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [address, prefix] = cidr.split('/');
  reserved.addSubnet(address, Number(prefix), 'ipv4');
}
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  reserved.addSubnet(address, prefix, 'ipv6');

function publicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !reserved.check(address, 'ipv4');
  return family === 6 && /^[23]/i.test(address) && !reserved.check(address, 'ipv6');
}

type HostCheck = 'url' | 'host' | 'port' | 'dns';

export class DownloadHostError extends ModelGenerationError {
  constructor(readonly check: HostCheck, readonly host?: string) {
    super('DOWNLOAD_HOST_DENIED', 'The download host did not pass the ' + check + ' check.');
  }
}

async function resolveHost(host: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (isIP(host)) return [{ address: host, family: isIP(host) }];
  const addresses = lookup(host, { all: true, verbatim: true });
  return new Promise<Awaited<typeof addresses>>((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    addresses.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

const modelCdns = new Set(['openapi.cdn.tripo3d.com', 'assets.meshy.ai', 'assets.meshy.cn', 'v3b.fal.media']);
const cdnDnsAnswer = z.object({
  Status: z.literal(0), Answer: z.array(z.object({ type: z.number(), data: z.string() })).max(64)
});

async function resolveModelCdn(host: string, signal: AbortSignal) {
  // Some desktop tunnels synthesize 198.18/15 for every A lookup. Resolve only the
  // provider's fixed CDN name. The resolver receives no asset path, query string or key.
  const response = await fetch('https://dns.alidns.com/resolve?name=' + host + '&type=A', {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('CDN DNS lookup failed');
  }
  const answer = cdnDnsAnswer.parse(await response.json());
  const addresses = answer.Answer.filter(record => record.type === 1);
  if (addresses.some(record => isIP(record.data) !== 4)) throw new DownloadHostError('dns', host);
  return addresses.map(record => ({ address: record.data, family: 4 }));
}

// Providers can use rotating asset domains. Pin a verified public address to this connection
// while keeping the original hostname for TLS and Host. No browser session or API key is involved.
export async function fetchProviderResult(url: URL, signal: AbortSignal): Promise<Response> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let ips = await resolveHost(host, signal);
  if (modelCdns.has(host) && ips.length && ips.every(ip => ip.family === 4 && /^198\.(18|19)\./.test(ip.address))) {
    ips = await resolveModelCdn(host, signal);
  }
  if (!ips.length || ips.some(ip => !publicAddress(ip.address))) throw new DownloadHostError('dns', host);
  signal.throwIfAborted();
  const ip = ips.find(item => item.family === 4) ?? ips[0];
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET', signal, agent: false, family: ip.family,
      lookup: (_host, _options, done) => done(null, ip.address, ip.family), headers: { 'Accept-Encoding': 'identity' }
    }, res => {
      const headers = new Headers();
      for (const [key, values] of Object.entries(res.headers)) {
        if (typeof values === 'string') headers.set(key, values);
        else for (const value of values ?? []) headers.append(key, value);
      }
      const status = res.statusCode ?? 502;
      if ([204, 205, 304].includes(status)) {
        res.resume();
        resolve(new Response(null, { status, headers }));
      } else {
        const encoding = headers.get('content-encoding')?.trim().toLowerCase();
        let stream: Readable = res;
        if (encoding && encoding !== 'identity') {
          const decoder = encoding === 'gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() :
            encoding === 'deflate' ? createInflate() : undefined;
          if (!decoder) {
            res.destroy();
            reject(new ModelGenerationError('DOWNLOAD_UNAVAILABLE', 'Unsupported response encoding.'));
            return;
          }
          stream = pipeline(res, decoder, () => {});
        }
        resolve(new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers }));
      }
    });
    req.on('error', reject);
    req.end();
  });
}
