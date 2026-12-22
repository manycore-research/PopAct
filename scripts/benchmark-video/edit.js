// Time one delivered transform commit through the production editor's sync entry point.
import { openSceneEditor } from 'bench-renderer/island/editor';
import { characterAnimation } from '../../test/fixtures/character-animation.cjs';

const example = characterAnimation();

window.benchmark = async () => {
  const results = [];
  const template = example.modeling.objects[0];
  for (const count of [100,500]) {
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const editor = openSceneEditor(canvas, true, () => {}, () => {});
    const objects = Array.from({length:count}, (_,i) => ({
      ...template, objectId:'model-'+i, position:[i*2,0,0],
      parts: template.parts.map(part=>({...part, geometry:{kind:'primitive', form:'box', size:[.5,.5,.5]}}))
    }));
    let project = { ...example, cinematography: undefined, modeling: {...example.modeling, objects} };
    editor.sync(project);
    const centerX = () => editor.cameraPort.contentPoints()[8][0];
    const initial = centerX();
    const samples = [];
    const snapshots = [1, 2].map(x => {
      const snapshot = structuredClone(project);
      const position = [x, 0, 0];
      snapshot.modeling.objects[0].position = position;
      snapshot.objectEdit = {baseRevision: 0, indices: [0], transformsOnly: true};
      return snapshot;
    });
    let revision = project.revision;
    // Batch successive commits to resolve sub-millisecond updates with Chromium's timer.
    for (let batch=0; batch<9; batch++) {
      const start = performance.now();
      for (let i=0; i<20; i++) {
        project = snapshots[i%2];
        project.objectEdit.baseRevision = revision;
        project.revision = ++revision;
        editor.sync(project);
      }
      if (batch>=2) samples.push((performance.now()-start)/20);
    }
    if (Math.abs(centerX()-initial-2)>1e-4) throw Error('Committed transform missing');
    // A shape edit updates the touched object's bounds on the very next revision.
    objects[0].parts[0] = {...objects[0].parts[0], geometry:{kind:'primitive',form:'box',size:[60,60,60]}};
    project = structuredClone({...project,revision:project.revision+1,modeling:{...project.modeling,objects},
      objectEdit:{baseRevision:project.revision,indices:[0],transformsOnly:false}});
    editor.sync(project);
    const reshaped = editor.cameraPort.contentPoints();
    if (reshaped[7][0]-reshaped[0][0] < 59) throw Error('Shape edit did not reach the viewport');
    // Skip a revision: reconcile the snapshot including an unannounced geometry change.
    objects[0].parts[0] = {...objects[0].parts[0], geometry:{kind:'primitive',form:'box',size:[100,100,100]}};
    project = structuredClone({...project,revision:project.revision+2,modeling:{...project.modeling,objects},
      objectEdit:{baseRevision:project.revision+1,indices:[],transformsOnly:true}});
    editor.sync(project);
    const corners=editor.cameraPort.contentPoints();
    if (corners[7][0]-corners[0][0] < 99) throw Error('Missed revision did not restore geometry');
    results.push({count,medianMs:samples.toSorted((a,b)=>a-b)[Math.floor(samples.length/2)],samples});
    editor.destroy(); canvas.remove();
  }
  return results;
};
