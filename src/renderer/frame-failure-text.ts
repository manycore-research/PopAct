import { frameReasonCode, type GalleryItem } from '../shared/frame-render';
import type { FailedRenderItem } from '../shared/failed-render-item';
import type { Message } from './i18n/locale';

const stages = {
  preparing: 'frameFailure.prepare', uploading: 'frameFailure.upload', importing: 'frameFailure.import',
  submitting: 'frameFailure.submit', rendering: 'frameFailure.render', saving: 'frameFailure.save',
} as const;

const reasons: Partial<Record<string, Message>> = {
  RENDER_INTERRUPTED: 'frameFailure.interrupted', MODEL_IMPORT_TIMEOUT: 'frameFailure.importTimeout',
  MODEL_IMPORT_FAILED: 'frameFailure.importRejected', MODEL_IMPORT_UNAVAILABLE: 'frameFailure.importUnavailable',
  FILE_NOT_FOUND: 'frameFailure.missingFile', INVALID_MODEL_FILE: 'frameFailure.invalidFile',
  SIGN_IN_REQUIRED: 'frameFailure.signIn', REQUEST_TIMEOUT: 'frameFailure.timeout',
  EXPORT_CONFLICT: 'video.waitForExport', RENDER_TIMEOUT: 'frameFailure.timeout', FRAME_DOWNLOAD_TIMEOUT: 'frameFailure.downloadTimeout',
  NETWORK_ERROR: 'frameFailure.network', UNEXPECTED_ERROR: 'frameFailure.unknown',
  CLOUD_RENDER_FAILED: 'frameFailure.unknown', INVALID_DATA: 'frameFailure.invalidData',
  INVALID_SCENE: 'frameFailure.invalidScene', DISK_FULL: 'frameFailure.diskFull',
  MISSING_RENDER_RECEIPT: 'frameFailure.receipt', INVALID_RESULT_IMAGE: 'frameFailure.invalidImage',
};

type Translate = (key: Message, params?: Record<string, string>) => string;

function frameFailureText(item: GalleryItem, t: Translate) {
  let stage = item.failureStage;
  const legacyResources = stage === 'uploading' && !item.reasonCode;
  if (legacyResources && (item.vasTaskId || item.message?.startsWith('VAS '))) stage = 'importing';
  let stageLabel = stage ? t(stages[stage]) : t('frameFailure.unknownStage');
  if (stage === 'uploading' && legacyResources && !item.message?.startsWith('OUS ')) stageLabel = t('frameFailure.resources');
  const code = item.reasonCode ?? frameReasonCode(item.message);
  const reason = reasons[code];
  const detail = reason ? t(reason) : t('frameFailure.service', { detail: item.message ?? code });
  const canQuery = stage === 'importing' && !!item.vasTaskId && code !== 'MODEL_IMPORT_FAILED' && code !== 'MODEL_IMPORT_UNAVAILABLE';
  const canRetry = !!(item.retryable && item.operationId) && (stage === 'saving' || stage === 'rendering');
  const action = canQuery ? 'frameFailure.queryImport' : canRetry ? (stage === 'saving' ? 'frameFailure.retrySave' : 'frameFailure.queryRender') : undefined;
  let next = t('frameFailure.resubmit');
  if (action) next = t(action);
  else if (code === 'SIGN_IN_REQUIRED') next = t('frameFailure.signInNext');
  else if (stage === 'preparing' && code === 'FILE_NOT_FOUND' && item.failedModelName)
    next = t('frameFailure.reimportModel', { model: item.failedModelName });
  else if (stage === 'uploading' && (code === 'NETWORK_ERROR' || code === 'REQUEST_TIMEOUT'))
    next = t('frameFailure.checkConnection');
  else if (['INVALID_MODEL_FILE', 'FILE_NOT_FOUND', 'INVALID_SCENE'].includes(code)) next = t('frameFailure.checkScene');
  else if (stage === 'submitting' && !item.operationId && !item.message?.includes('HTTP 4')) next = t('frameFailure.verifySubmission');
  return { stage: stageLabel, detail: item.failedModelName ? t('frameFailure.modelDescription', { model: item.failedModelName, detail }) : detail,
    next, action };
}

export function renderFailureText(item: FailedRenderItem, t: Translate): ReturnType<typeof frameFailureText> {
  if ('cameraName' in item) return frameFailureText(item, t);
  let stage: Message = 'frameFailure.unknownStage';
  let detail = t('frameFailure.unknown');
  let next = t('frameFailure.videoNext');
  if ('requestId' in item) {
    const message = item.reason || item.message;
    const status = item.failureDetails?.httpStatus;
    const reason = reasons[frameReasonCode(message)];
    if (message && reason) detail = t(reason);
    else if (message && /^[A-Z0-9_.-]{1,256}$/.test(message)) detail = t('frameFailure.service', { detail: message });
    else if (status) detail = t('frameFailure.service', { detail: 'HTTP ' + status });
    const failureStage = item.failureDetails?.stage;
    if (failureStage) stage = stages[failureStage];
    else if (message === 'LOCAL_EXPORT_FAILED') stage = 'frameFailure.prepare';
    else if (message === 'VIDEO_SAVE_FAILED' || message === 'INVALID_VIDEO_MP4' || message === 'INCOMPLETE_VIDEO_MP4') stage = 'frameFailure.save';
    else if (item.operationId) stage = 'frameFailure.render';
    else if (status || message === 'VIDEO_SUBMISSION_FAILED') stage = 'frameFailure.submit';
    if (!item.operationId && stage === 'frameFailure.submit' && (!status || status >= 500)) next = t('frameFailure.verifySubmission');
  } else if (item.refunded) {
    detail += ' ' + t('gallery.refunded');
  }
  return { stage: t(stage), detail, next, action: undefined };
}
