import { BloomEffect, FramePass, type CameraFrameEffectContext, type CameraFrameEffectPasses,
  type CameraFrameEffectResources } from 'playcanvas';
import type { ViewportGraphicsDevice } from '../viewport/playcanvas-app';

// Both views use PlayCanvas bloom. Keep a separate pyramid of render targets
// for each view so switching dimensions doesn't rebuild every blur level.
export class ViewportBloom extends BloomEffect {
  private group?: FramePass;
  private editorPasses: FramePass[] = [];
  private shotPasses: FramePass[] = [];
  private shotBloom?: BloomEffect;

  override createPasses(resources: CameraFrameEffectResources, stages: CameraFrameEffectPasses) {
    super.createPasses(resources, { ...stages, postResolve: this.editorPasses });
    const shot = this.shotBloom = new BloomEffect(this.device);
    shot.cameraFrame = this.cameraFrame;
    shot.highQuality = this.highQuality;
    shot.setUniform = this.setUniform.bind(this);
    shot.createPasses(resources, { ...stages, postResolve: this.shotPasses });
    this.group = new FramePass(this.device);
    stages.postResolve.push(this.group);
  }

  override frameUpdate(frame: CameraFrameEffectContext) {
    if ((this.device as ViewportGraphicsDevice).shotTarget) {
      const shot = this.shotBloom!;
      shot.blurLevel = this.blurLevel;
      shot.intensity = this.intensity;
      shot.threshold = this.threshold;
      shot.update();
      shot.frameUpdate(frame);
      this.group!.beforePasses = this.shotPasses;
    } else {
      super.update();
      super.frameUpdate(frame);
      this.group!.beforePasses = this.editorPasses;
    }
  }

  override destroyPasses() {
    super.destroyPasses();
    this.shotBloom?.destroy();
    this.group?.destroy();
    this.shotBloom = undefined;
    this.group = undefined;
    this.editorPasses.length = 0;
    this.shotPasses.length = 0;
  }
}
