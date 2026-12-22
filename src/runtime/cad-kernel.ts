type InitKernel = typeof import('replicad-opencascadejs').default;
type Kernel = Awaited<ReturnType<InitKernel>>;
type Replicad = typeof import('replicad');

let kernelLoad: Promise<{ oc: Kernel; cad: Replicad }> | undefined;

export function loadCadKernel() {
  if (!kernelLoad) {
    kernelLoad = Promise.resolve().then(async () => {
      const init: InitKernel = require('replicad-opencascadejs');
      const cad: Replicad = require('replicad');
      const oc = await init({ locateFile: () => require.resolve('replicad-opencascadejs/wasm') });
      cad.setOC(oc);
      return { oc, cad };
    }).catch(error => {
      kernelLoad = undefined;
      throw new Error('OpenCascade.js could not be loaded.', { cause: error });
    });
  }
  return kernelLoad;
}
