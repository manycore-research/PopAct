import { z } from 'zod';

type FixedArrays<T> = {
  2: [T, T];
  3: [T, T, T];
  4: [T, T, T, T];
};

// A fixed-length array publishes one items schema to MCP clients while retaining tuple types in Studio.
export function fixedArray<T, N extends keyof FixedArrays<T>>(item: z.ZodType<T, T>, length: N) {
  const schema: z.ZodType<T[], T[]> = z.array(item).length(length);
  return schema as z.ZodType<FixedArrays<T>[N], FixedArrays<T>[N]>;
}
