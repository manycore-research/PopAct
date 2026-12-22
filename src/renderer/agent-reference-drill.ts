import type { SceneReference } from './agent-references';

type Position = { clientX: number; clientY: number; pointerId: number };

function same(a: SceneReference, b: SceneReference) {
  return a.kind === b.kind && a.id === b.id && a.ownerId === b.ownerId;
}

// A double-click opens one branch. Siblings in that branch can then be picked,
// while another model still starts at its root.
export function referenceDrill(choose: (ref: SceneReference) => void, enter: (ref: SceneReference) => void,
  mode: 'pick' | 'preview' = 'pick') {
  let scope: readonly SceneReference[] = [];
  let pending: { ref: SceneReference; position: Position } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancelClick() {
    clearTimeout(timer);
    pending = undefined;
  }
  function level(path: readonly SceneReference[]) {
    let i = 0;
    while (i + 1 < path.length && i < scope.length && same(path[i], scope[i])) i++;
    return i;
  }
  function nearby(a: Position, b: Position) {
    return a.pointerId === b.pointerId && Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) <= 4;
  }
  return {
    current: (path: readonly SceneReference[]) => path[level(path)],
    down(position: Position) {
      if (pending && nearby(pending.position, position)) clearTimeout(timer);
      else cancelClick();
    },
    click(path: readonly SceneReference[], position: Position) {
      const index = level(path);
      const ref = path[index];
      if (!ref) { cancelClick(); return; }
      const again = pending && nearby(pending.position, position) && same(pending.ref, ref);
      cancelClick();
      const inside = scope[index] && same(scope[index], ref);
      const canEnter = index + 1 < path.length || (ref.hasChildren && !inside);
      if (again && canEnter) {
        scope = path.slice(0, index + 1);
        enter(path[index + 1] ?? ref);
      } else if (again || (ref.kind !== 'object' && ref.kind !== 'part' && ref.kind !== 'node')) {
        choose(ref);
      } else {
        pending = { ref, position };
        if (mode === 'preview') choose(ref);
        timer = setTimeout(() => {
          cancelClick();
          if (mode === 'pick') choose(ref);
        }, 500);
      }
    },
    up() {
      cancelClick();
      if (!scope.length) return false;
      scope = scope.slice(0, -1);
      return true;
    },
    cancelClick
  };
}
