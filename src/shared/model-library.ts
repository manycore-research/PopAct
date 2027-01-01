import type { ModelAsset } from './model-generation';

export const meshIdPattern = /^[A-Za-z0-9_.-]+$/;

export type ModelLibraryRequest =
  | { kind: 'store-output'; id: string; name: string; bytes: Uint8Array }
  | { kind: 'list' }
  | { kind: 'render-mesh'; id: string; resourceId: string; account: string; siteKey: string; region: string }
  | { kind: 'read'; id: string } | { kind: 'exists'; id: string }
  | { kind: 'import'; id: string; name: string; bytes: Uint8Array };
export type ModelLibraryResult = string | boolean | ModelAsset[] | Uint8Array;
export type ModelLibraryImportResult = 'imported' | 'cancelled' | 'fileTooLarge' | 'invalidFile' | 'failed';

export interface AssetGeneration { id: string; startedAt?: number; provider?: string; busId?: string }

export interface GeneratingAsset extends AssetGeneration {
  name: string;
  expectedAssetId?: string;
  byteLength?: number;
  phase: 'submitting' | 'unconfirmed' | 'queued' | 'generating' | 'awaitingDownload' | 'importing' | 'retrying'
    | 'failed' | 'importFailed' | 'expired';
  progress?: number;
  retryTaskId?: string;
}

export interface ModelLibraryBridge {
  importModelToLibrary(): Promise<ModelLibraryImportResult>;
  listGeneratingAssets(): Promise<GeneratingAsset[]>;
  onGeneratingAssetsChanged(listener: () => void): () => void;
  retryAssetDownload(taskId: string): Promise<void>;
  onModelLibraryRequest(handler: (request: ModelLibraryRequest) => Promise<ModelLibraryResult>): () => void;
}

export type MeshImportStatus =
  | { taskId: string; status: 'PROCESSING' | 'FAILED' | 'UNKNOWN' | 'EXPIRED' }
  | { taskId: string; status: 'SUCCEEDED'; meshId: string };
