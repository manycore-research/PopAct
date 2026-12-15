export const sidebarPages = ['home', 'plugins', 'api', 'assets', 'projects'] as const;
export type StudioPage = typeof sidebarPages[number];

export const pageLabels = {
  home: 'navigation.home', plugins: 'skills.title', api: 'navigation.api', assets: 'navigation.assets', projects: 'navigation.allProjects'
} as const satisfies Record<StudioPage, string>;

export interface PageRequest { id: string; page: StudioPage }
