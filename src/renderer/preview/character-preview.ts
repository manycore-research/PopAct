import type { ModelObject } from '../../shared/modeling';
import type { ObjectPose, ObjectTrack } from '../../shared/object-animation';

export interface CharacterPreview {
  id: string;
  tracks?: ObjectTrack[];
  model?: ModelObject;
  pose?: ObjectPose;
  time?: number;
}
export type PreviewCharacter = (draft?: CharacterPreview) => void;
