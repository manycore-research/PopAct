import type { DisplayedProject, ProjectSummary, SceneInteraction, StudioBridge } from './project';

function mergeInteraction(scene: DisplayedProject | null, state: SceneInteraction) {
  if (scene?.projectId === state.projectId && scene.revision === state.revision)
    return { ...scene, ...state, objectEdit: undefined };
  return null;
}

export function subscribeScene(studio: Pick<StudioBridge, 'onSceneChanged' | 'onSceneInteraction' | 'getActiveScene'>,
  apply: (scene: DisplayedProject | null, summary: ProjectSummary | null, openedTab?: string, background?: boolean) => void, onError: () => void) {
  let current: DisplayedProject | null = null;
  let live = true;
  let restored = false;
  let waiting: SceneInteraction | undefined;
  let fullEvents = 0;
  let pending: Promise<void> | undefined;

  // A full broadcast supersedes an outstanding read. Interactions arriving during a
  // read share the recovered geometry and only the most recent interaction is applied.
  async function readSnapshot() {
    while (live) {
      const before = waiting, generation = fullEvents;
      let scene: DisplayedProject | null;
      try { scene = await studio.getActiveScene(); }
      catch (error) {
        if (!live || (generation !== fullEvents && !waiting)) return;
        throw error;
      }
      if (!live) return;
      if (generation !== fullEvents) {
        if (waiting) continue;
        return;
      }
      if (waiting && waiting !== before) {
        const merged = mergeInteraction(scene, waiting);
        if (!merged) continue;
        scene = merged;
      }
      current = scene;
      if (scene || waiting) apply(scene, null, undefined, restored);
      restored = true;
      waiting = undefined;
      return;
    }
  }
  function refresh() {
    return pending ??= readSnapshot().finally(() => { pending = undefined; });
  }

  const offScene = studio.onSceneChanged((scene, summary, openedTab, background) => {
    fullEvents++;
    waiting = undefined;
    if (scene && (scene.requestedCameraSelection || scene.selectedObjectId) && current?.projectId === scene.projectId &&
      current.revision === scene.revision) scene = { ...scene, cinematography: current.cinematography };
    current = scene;
    apply(current, summary, openedTab, background);
  });
  const offInteraction = studio.onSceneInteraction(state => {
    current = mergeInteraction(current, state);
    if (!current) {
      waiting = state;
      if (!pending) void refresh().catch(() => { if (live) onError(); });
      return;
    }
    apply(current, null, undefined, true);
  });

  return { ready: refresh(), unsubscribe() { live = false; offInteraction(); offScene(); } };
}
