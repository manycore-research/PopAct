import { poseHistory, samePoseSource, type WebPoseSource } from './web-pose-history';
import { webFrameMessage } from './web-frame-message';
import { webReply, type WebFrame, type WebPreviewSize, type WebReply } from './web-scene-protocol';

export class WebSession {
  private serial = 0;
  private pending?: { id: number; expected: string; resolve(value: WebReply): void; reject(error: Error): void };
  private closed = false;
  private needsHistory = false;
  private renderedSource?: WebPoseSource;
  private renderedFrame?: WebFrame;

  constructor(private session: string, private post: (data: unknown) => void, private timeout = 15000,
    private picked?: (id: string | null) => void, private failed?: (error: string) => void) {}

  async request(type: string, expected: WebReply['type'], fields = {}) {
    if (this.closed || this.pending) throw new Error('Web scene unavailable.');
    const id = ++this.serial;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<WebReply>((resolve, reject) => {
        this.pending = { id, expected, resolve, reject };
        timer = setTimeout(() => this.close('Web scene timeout.'), this.timeout);
        this.post({ ...fields, type, version: 1, session: this.session, requestId: id });
      });
    } finally {
      clearTimeout(timer);
      this.pending = undefined;
    }
  }

  hasPoseSource(source?: WebPoseSource) {
    return !this.needsHistory || samePoseSource(source, this.renderedSource);
  }

  async render(frame: WebFrame, previewSize?: WebPreviewSize, source?: WebPoseSource) {
    const reply = await this.request('frame.render', 'frame.ready', {
      ...webFrameMessage(frame, this.renderedFrame), realtime: true, ...(previewSize && { previewSize }),
      ...(source && !this.hasPoseSource(source) && { poseHistory: poseHistory(source) })
    });
    this.renderedFrame = frame;
    this.renderedSource = source;
    return reply;
  }

  receive(input: unknown) {
    const result = webReply.safeParse(input);
    if (!result.success || result.data.session !== this.session) return;
    const reply = result.data;
    if (reply.type === 'scene.picked' && reply.requestId === 0) return this.picked?.(reply.objectId ?? null);
    if (reply.type === 'scene.error' && reply.requestId === 0) {
      this.failed?.(reply.message ?? 'Web scene error.');
      return this.close(reply.message);
    }
    if (this.pending?.id !== reply.requestId) return;
    if (reply.type === 'scene.ready') this.needsHistory = reply.poseHistory === true;
    if (reply.type === 'scene.error') this.close(reply.message);
    else if (reply.type === this.pending.expected) this.pending.resolve(reply);
  }

  close(message = 'Web scene closed.') {
    this.closed = true;
    this.pending?.reject(new Error(message));
  }
}
