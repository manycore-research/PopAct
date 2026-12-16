import { app, dialog, net, type BrowserWindow } from 'electron';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { OfficialMediaGeneration, OfficialMediaError } from './official-media-generation';
import { officialMaterials } from './official-media-files';
import { galleryVideoMetadata } from './cloud-video-file';
import { saveMedia } from './media-provider';
import type { OfficialMediaConfirmations } from './official-media-confirmations';
import type { FrameRenders } from './frame-render';
import type { VideoGallery, VideoOwner } from './video-gallery';
import type { createLuxRealLogin } from './luxreal-login';

interface Services {
  owner(): VideoOwner | undefined;
  site(scope: VideoOwner): { login: ReturnType<typeof createLuxRealLogin>; frames: FrameRenders };
  gallery: VideoGallery;
  confirmations: OfficialMediaConfirmations;
  project(id: string): void;
}
export function createOfficialMedia(studioWindow: BrowserWindow, siteKey: string, services: Services) {
  function siteOwner() {
    const owner = services.owner();
    if (owner?.siteKey === siteKey) return owner;
  }
  function request(scope: VideoOwner, path: string, body?: unknown) {
    const { login } = services.site(scope);
    const owner = siteOwner();
    if (!owner) throw new Error('SIGN_IN_REQUIRED');
    return login.mediaRequest(path, body, scope.account, () => {
      if (siteOwner() !== owner) throw new Error('SIGN_IN_REQUIRED');
    });
  }
  return new OfficialMediaGeneration(join(app.getPath('userData'), 'official-media', siteKey), {
    owner: siteOwner,
    request,
    materials: (scope, input, model) => {
      if (input.importToProject) services.project(input.importToProject);
      return officialMaterials(input, model, {
        check: () => { services.site(scope); },
        request: (path, body) => request(scope, path, body),
        token: () => services.site(scope).login.requestUploadToken(scope.account),
        fetch: net.fetch.bind(net),
        frame: async ref => {
          const frame = await services.site(scope).frames.image(ref.id, false, ref.projectId);
          return { bytes: frame.bytes, name: ref.id + '.' + frame.format };
        },
        video: ref => { services.site(scope); return services.gallery.file(ref.id, ref.projectId, scope); },
        async pick(kind) {
          services.site(scope);
          const result = await dialog.showOpenDialog(studioWindow, {
            properties: kind === 'image' ? ['openFile', 'multiSelections'] : ['openFile'],
            filters: [{ name: kind, extensions: kind === 'image' ? ['png', 'jpeg', 'jpg', 'webp'] : ['mp4', 'mov'] }]
          });
          if (result.canceled || !result.filePaths.length) throw new Error('SELECTION_CANCELLED');
          services.site(scope);
          return result.filePaths;
        }
      });
    },
    async approve(scope, prompt, quote) {
      services.site(scope);
      const approved = await services.confirmations.request({
        prompt,
        amount: quote.charge.amount,
        expiresAt: quote.expires_at,
        parameters: Object.entries(quote.resolved).map(([key, value]) => [key, String(value)])
      });
      services.site(scope);
      return approved;
    },
    async deliver(scope, job, url) {
      const site = services.site(scope);
      const directory = join(app.getPath(job.kind === 'image' ? 'pictures' : 'videos'), 'PopAct', 'LuxReal',
        createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 20));
      const path = await saveMedia(directory, { provider: 'LuxReal', kind: job.kind, requestId: job.outputId }, { url }, '');
      services.site(scope);
      if (job.projectId) {
        services.project(job.projectId);
        if (job.kind === 'image') await site.frames.importGeneratedImage(scope.account, job.projectId, job.outputId, path);
        else {
          const metadata = await galleryVideoMetadata(path);
          services.site(scope);
          await services.gallery.addCloudVideo({ ...metadata, id: job.outputId, format: 'mp4', projectId: job.projectId, completedAt: Date.now() }, path, scope);
          studioWindow.webContents.send('studio:cloud-videos-changed', job.projectId);
        }
      }
      return path;
    }
  });
}

export async function officialResult(result: Promise<unknown>) {
  try { return await result; }
  catch (error) {
    if (!(error instanceof OfficialMediaError)) throw error;
    return { status: 'rejected', http_status: error.status, error: { code: error.code, details: error.details } };
  }
}
