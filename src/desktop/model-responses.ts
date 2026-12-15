import { error, identifier, modelUrl, object, providerRequest, type Fields, type ProviderConfig, type RemoteModelStatus } from './provider-transport';
import { modelBusId } from '../shared/model-generation';

function base(config: Pick<ProviderConfig, 'endpoint' | 'apiKey'>) {
  const url = new URL(config.endpoint);
  const path = url.pathname.replace(/\/+$/, '') || '/v1';
  return { ...config, endpoint: url.origin + path.replace(/\/responses$/, '') };
}

export type ModelContent = { type: 'input_text'; text: string } | { type: 'input_image'; image_url: string };

function lux3dTaskNumber(model: string, response: Fields): { busId?: string } {
  if (!/^lux3d-g1(?:-turbo)?$/.test(model) || !Array.isArray(response.output)) return {};
  for (const call of response.output) {
    if (call?.type !== '3d_generation_call') continue;
    const id = Number.isSafeInteger(call.id) ? String(call.id) : call.id;
    const busId = modelBusId.safeParse(id).data;
    if (busId) return { busId };
  }
  return {};
}

export async function submitResponse(config: ProviderConfig, content: ModelContent | null, tool: Fields = {}) {
  const data = await providerRequest(base(config), '/responses', 'submit', JSON.stringify({
    model: config.model, background: true, input: content ? [{ role: 'user', type: 'message', content: [content] }] : [],
    tools: [{ type: '3d_generation', ...tool }]
  }));
  if (!identifier(data.id)) throw error('SUBMISSION_UNKNOWN');
  return { upstreamId: data.id, ...lux3dTaskNumber(config.model, data) };
}

// Upstream messages may include keys, source images or signed result URLs. Return only known categories.
function responseFailure(data: Fields) {
  const outputs = Array.isArray(data.output) ? data.output.map(object) : [];
  const issues = [data.error, data.incomplete_details, object(data.status_details)?.error,
    ...outputs.map(output => output?.error)].filter(Boolean);
  const detail = JSON.stringify(issues).toLowerCase().replace(/[_-]/g, ' ');
  if (/insufficient.{0,30}(credit|balance|fund|quota)|quota exceeded|余额不足|额度不足|欠费/.test(detail)) return 'PROVIDER_INSUFFICIENT_CREDIT';
  if (/unauthori[sz]ed|invalid api key|authentication failed|invalid credential|认证失败|鉴权失败/.test(detail)) return 'PROVIDER_AUTH_FAILED';
  if (/rate limit|too many requests|限流/.test(detail)) return 'PROVIDER_RATE_LIMITED';
  if (/failed to fetch or upload input image|download.{0,32}(image|input)|image.{0,32}(download|url required)|unsupported.{0,16}(url|scheme)|图片下载失败/.test(detail)) return 'PROVIDER_IMAGE_UNAVAILABLE';
  if (/image.{0,40}(invalid|unsupported|format|too large)|invalid.{0,16}(image|file type)|unsupported.image|图片格式/.test(detail)) return 'PROVIDER_INVALID_IMAGE';
  if (/content.policy|moderation|safety.filter|内容审核/.test(detail)) return 'PROVIDER_CONTENT_REJECTED';
  if (/model.{0,30}(unavailable|not found|not supported)|no available channel|no channel|渠道不可用/.test(detail)) return 'PROVIDER_MODEL_UNAVAILABLE';
  if (/timeout|timed out|service unavailable|overloaded|超时/.test(detail)) return 'PROVIDER_UNAVAILABLE';
  if (/invalid.request|invalid.argument|invalid.parameter|bad request|unsupported parameter|missing required|参数错误|参数不合法/.test(detail)) return 'PROVIDER_REQUEST_REJECTED';
  if (/server.error|internal.error|upstream.error|internal server|上游异常|系统错误/.test(detail)) return 'PROVIDER_UPSTREAM_ERROR';
  return 'PROVIDER_TASK_FAILED';
}

export async function pollResponse(config: ProviderConfig, taskId: string): Promise<RemoteModelStatus> {
  if (!identifier(taskId)) throw error('INVALID_INPUT');
  const data = await providerRequest(base(config), '/responses/' + taskId, 'poll');
  if (data.id !== taskId) throw error('PROVIDER_INVALID_RESPONSE');
  const taskNumber = lux3dTaskNumber(config.model, data);
  switch (data.status) {
    case 'queued': return { state: 'pending', ...taskNumber };
    case 'in_progress': return { state: 'running', ...taskNumber };
    case 'failed':
    case 'canceled':
    case 'cancelled':
    case 'incomplete': return { state: 'failed', errorCode: responseFailure(data), ...taskNumber };
    case 'completed':
      for (const output of Array.isArray(data.output) ? data.output : []) {
        if (output?.type !== '3d_generation_call' || !Array.isArray(output.content)) continue;
        const glb = output.content.find((asset: unknown) => {
          const file = object(asset);
          return typeof file?.type === 'string' && file.type.toUpperCase() === 'GLB' && typeof file.url === 'string' && file.url;
        });
        if (glb) return { state: 'succeeded', progress: 100, downloadUrl: modelUrl(glb.url), ...taskNumber };
      }
      throw error('PROVIDER_INVALID_OUTPUT');
    default: throw error('PROVIDER_STATUS_UNKNOWN');
  }
}
