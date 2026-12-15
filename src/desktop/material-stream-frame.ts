import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';

export const streamConnection = z.object({
  host: z.string().max(260).regex(/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/),
  nodeId: z.string().min(1), streamId: z.string().min(1), token: z.string().min(1)
});
type Connection = z.infer<typeof streamConnection>;

export async function captureMaterialFrame(connection: Connection, directory: string,
  connect = (url: URL) => new WebSocket(url)) {
  const url = new URL('/streaming/ws/session', 'wss://' + connection.host);
  url.searchParams.set('nid', connection.nodeId);
  url.searchParams.set('token', connection.token);
  const socket = connect(url);
  socket.binaryType = 'arraybuffer';
  try {
    const image = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => fail('Timed out waiting for a stream image.'), 30_000);
      function fail(message: string) { clearTimeout(timer); reject(new Error(message)); }
      socket.onopen = () => {
        try {
          socket.send(JSON.stringify({ type: 3, slaveInit: { masterStreamingId: connection.streamId, receiveImage: true } }));
        } catch { fail('Stream handshake failed.'); }
      };
      socket.onerror = () => fail('Stream connection failed.');
      socket.onclose = () => fail('Stream closed before sending an image.');
      socket.onmessage = ({ data }) => {
        if (typeof data === 'string') {
          try {
            const { code } = JSON.parse(data);
            if (['1000', '1001', '1003', '2001', '2002'].includes(code)) fail('Stream reported ' + code);
          } catch { fail('Invalid stream status message.'); }
          return;
        }
        if (!(data instanceof ArrayBuffer) || data.byteLength > 32 * 1024 * 1024) return fail('Invalid stream image.');
        clearTimeout(timer);
        resolve(Buffer.from(data));
      };
    });
    const metadata = await sharp(image, { limitInputPixels: 4500 * 4500 }).metadata();
    if (metadata.format !== 'jpeg' || !metadata.width || !metadata.height) throw new Error('Expected a JPEG from the material stream.');
    await mkdir(directory, { recursive: true });
    const path = join(directory, randomUUID() + '.jpg');
    await writeFile(path, image, { mode: 0o600, flag: 'wx' });
    return { path, width: metadata.width, height: metadata.height, frameAssociation: 'unassociated' };
  } finally {
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    socket.close();
  }
}
