// Studio's on-disk scene data blocks. Coordinates are Z-up, in scene units.
// Rotations are XZY Euler components in degrees; timeline times are milliseconds.
// Canvas timeline coordinates stay in top-left-origin viewport pixels.
// PART.scale sizes the render shape only. Its tip anchor drives attached children.
import type { CameraView, IslandScene, Vector3 } from './project';
import type { ModelAction, ModelGeometry, ModelObject, ModelPart, ModelScene } from './modeling';
import type { Cinematography, ShootingCamera } from './cinematography';

export type Table<T> = Record<string, T>;
type Material = { baseColor: string; surface?: ModelPart['material'] };
export type Mesh = Exclude<ModelGeometry, { kind: 'primitive' }> | { kind: 'primitive'; form: 'box' | 'sphere' | 'cylinder' };
export type Surface = { data: string; material: string; scale?: Vector3 };
type ObjectMetadata = { areaId?: string; parentObject?: string; frontDirection?: Vector3 };
export type Block =
  | ({ type: 'MESH'; rotation?: Vector3; name: string; location: Vector3 } & Surface & ObjectMetadata)
  | ({ type: 'PART'; name: string; parent: string; anchor: 'origin' | 'tip'; decal?: ModelPart['decal']; location?: Vector3; rotation?: Vector3 } & Surface)
  | ObjectMetadata & { type: 'EMPTY'; characterBinding?: ModelObject['characterBinding']; staticPoses?: ModelObject['staticPoses']; scale?: Vector3; name: string; role?: ModelObject['role']; smokeEmitter?: ModelObject['smokeEmitter']; particleField?: ModelObject['particleField']; location: Vector3; rotation: Vector3; parts: string[]; actions?: string[] }
  | ObjectMetadata & { type: 'INSTANCE'; scale?: Vector3; name: string; asset: 'beach-chair'; location: Vector3; rotation: Vector3 }
  | (Omit<ShootingCamera, 'id' | 'view'> & { type: 'CAMERA'; data: string; location: Vector3;
    rotationQuaternion: [number, number, number, number]; // Component order: W, X, Y, Z
    orbit: Pick<CameraView, 'target' | 'distance' | 'yaw' | 'pitch' | 'up'> });
type Lens = Omit<CameraView, 'target' | 'distance' | 'yaw' | 'pitch' | 'up'>;
export type Scene = {
  areas?: import('./object-hierarchy').SceneArea[];
  collection: string;
  environment: { kind: 'boxes' } | ({ kind: 'island' } & Omit<IslandScene, 'objects'>)
    | ({ kind: 'modeling' } & Omit<ModelScene, 'objects'>);
  timeline?: { canvas?: Cinematography['canvas']; objectOrder?: string[]; gazeVersion?: 1; shots: Cinematography['shots']; tracks?: Cinematography['objects'] };
};
export interface SceneFile {
  schemaVersion: 2; projectId: string; name: string; revision: number;
  activeScene: string; scenes: Table<Scene>; collections: Table<{ objects: string[] }>;
  objects: Table<Block>; meshes: Table<Mesh>; materials: Table<Material>;
  cameras: Table<Lens>; actions: Table<ModelAction>;
  extensions?: Record<string, unknown>;
}
