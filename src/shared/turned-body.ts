import { z } from 'zod';
import { fixedArray } from './fixed-array';

const profileRing = fixedArray(z.number().min(-10000).max(10000), 2)
  .refine(([, radius]) => radius > 0, { path: [1], message: 'Radius must be positive.' })
  .describe('[height, radius] in metres. Radius must be positive.');

export const turnedParameters = z.strictObject({
  profile: z.array(profileRing).min(2).max(128),
  segments: z.number().int().min(3).max(256).default(64)
});

export const turnedBody = turnedParameters.extend({
  kind: z.literal('turned-body'),
  // Source local Y/X scale ratio after the X scale has been baked into the radii.
  depthRatio: z.number().positive().default(1)
}).refine(({ profile, depthRatio }) => {
  if (profile.at(-1)![0] <= profile[0][0]) return false;
  return profile.every(([height, radius], i) => {
    if (radius * depthRatio > 10000) return false;
    if (!i) return true;
    const [prevHeight, prevRadius] = profile[i - 1];
    if (height !== prevHeight) return height > prevHeight;
    if (radius === prevRadius) return false;
    // A radial reversal on a single plane would create overlapping annuli.
    return i < 2 || profile[i-2][0] !== height || (radius-prevRadius)*(prevRadius-profile[i-2][1]) > 0;
  });
}, 'Order the distinct profile rings from bottom to top without overlapping a horizontal shoulder.');
