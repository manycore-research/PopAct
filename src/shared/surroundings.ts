import type { ModelObject } from './modeling';

// Landscape-only projects can still be framed when every model is scenery.
export function framingModels(models: ModelObject[]) {
  const subjects = models.filter(model => model.role !== 'surroundings');
  return subjects.length ? subjects : models;
}
