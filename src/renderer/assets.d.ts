declare module '*.css' {}
declare module '*.glb' { const url: string; export default url; }
declare module '*.md' { const markdown: string; export default markdown; }
declare module 'playcanvas/scripts/esm/water.mjs' {
  import { Script } from 'playcanvas';
  export class Water extends Script {
    refraction: boolean;
    depthEffects: boolean;
  }
}
declare module 'playcanvas/scripts/esm/camera-controls.mjs' {
  import { Script, Vec2, Vec3 } from 'playcanvas';
  export class CameraControls extends Script {
    focusPoint: Vec3;
    leftButton: 'orbit' | 'look' | 'pan' | 'none';
    zoomRange: Vec2;
  }
}
