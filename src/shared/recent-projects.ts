import type { ProjectSummary } from './project';

export function recentProjects(projects: readonly ProjectSummary[], lastUsed: ReadonlyMap<string, number>) {
  return [...projects].sort((a, b) =>
    (lastUsed.get(b.projectId) ?? 0) - (lastUsed.get(a.projectId) ?? 0) ||
    b.updatedAt - a.updatedAt || a.projectId.localeCompare(b.projectId)
  ).slice(0, 5);
}
