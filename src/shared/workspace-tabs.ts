import type { StudioPage } from './navigation';
import type { DisplayedProject, StudioProject } from './project';

export type TabProject = Pick<StudioProject, 'projectId' | 'name'>;
export const projectOpenRequestPrefix = 'open-project:';
export interface WorkspaceTab {
  key: string;
  project: TabProject | null;
  openFailed?: boolean;
}
interface WorkspaceView {
  page: StudioPage;
  scene: DisplayedProject | null;
  active: string | null;
  tabs: WorkspaceTab[];
  openingProject?: string;
}

type TabAction =
  | { type: 'page'; page: StudioPage }
  | { type: 'draft'; key: string }
  | { type: 'openProject'; project: TabProject; requestId: string; draftTabKey?: string }
  | { type: 'openProjectFailed'; requestId: string }
  | { type: 'scene'; scene: DisplayedProject | null; openedTab?: string; background?: boolean }
  | { type: 'renameProject'; project: TabProject }
  | { type: 'remove'; key: string }
  | { type: 'deleteProject'; projectId: string };

export function initialView(page: StudioPage): WorkspaceView {
  return { page, scene: null, active: null, tabs: [] };
}

// Selecting a project tab leaves the pinned workbench tab on its current page.
export function workbenchPage(state: WorkspaceView): StudioPage {
  return state.page;
}

function projectTab(state: WorkspaceView, project: TabProject, draftTabKey?: string) {
  const existing = state.tabs.find(tab => tab.project?.projectId === project.projectId);
  const draft = state.tabs.find(tab => tab.key === draftTabKey && !tab.project);
  const tab: WorkspaceTab = { key: existing?.key ?? 'project:' + project.projectId, project };
  const replaced = existing ?? draft;
  const tabs = replaced ? state.tabs.filter(item => item !== draft || item === replaced)
    .map(item => item === replaced ? tab : item) : [...state.tabs, tab];
  return { tabs, active: tab.key };
}

export function workspaceView(state: WorkspaceView, action: TabAction): WorkspaceView {
  switch (action.type) {
    case 'page':
      return { ...state, page: action.page, scene: null, active: null, openingProject: undefined };
    case 'draft':
      return { ...state, scene: null, active: action.key, openingProject: undefined, tabs: state.tabs.some(tab => tab.key === action.key)
        ? state.tabs : [...state.tabs, { key: action.key, project: null }] };
    case 'openProject':
      return { ...state, ...projectTab(state, action.project, action.draftTabKey), scene: null, openingProject: action.requestId };
    case 'openProjectFailed':
      if (state.openingProject !== action.requestId) return state;
      return { ...state, openingProject: undefined,
        tabs: state.tabs.map(tab => tab.key === state.active ? { ...tab, openFailed: true } : tab) };
    case 'remove':
      // A later activation may have selected the same tab while its neighbour was opening.
      return state.active === action.key ? state : { ...state, tabs: state.tabs.filter(tab => tab.key !== action.key) };
    case 'renameProject': {
      const { projectId, name } = action.project;
      const tab = state.tabs.find(item => item.project?.projectId === projectId && item.project.name !== name);
      if (!tab) return state;
      return { ...state, tabs: state.tabs.map(item => item === tab ? { ...item, project: { projectId, name } } : item) };
    }
    case 'deleteProject': {
      const tabs = state.tabs.filter(tab => tab.project?.projectId !== action.projectId);
      return state.active && !tabs.some(tab => tab.key === state.active)
        ? { ...state, tabs, scene: null, active: null, openingProject: undefined } : { ...state, tabs };
    }
    case 'scene': {
      const { scene, openedTab, background } = action;
      if (!scene) return state.scene ? { ...state, scene: null, active: null } : state;
      if (openedTab?.startsWith(projectOpenRequestPrefix) && state.openingProject !== openedTab) return state;
      // Client edits and open_project must not replace the page the user is on.
      if (background && state.scene?.projectId !== scene.projectId) return state;
      const { projectId, name } = scene;
      // Editing, camera and selection broadcasts update the current tab without opening one.
      if (!openedTab && state.scene?.projectId === projectId && state.scene.name === name) return { ...state, scene };
      return { ...state, ...projectTab(state, { projectId, name }, openedTab), scene, openingProject: undefined };
    }
  }
}
