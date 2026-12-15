const covers = new Map<string, string>();
const maxEntries = 32;

export function cachedCover(id: string) {
  const cover = covers.get(id);
  if (!cover) return;
  covers.delete(id);
  covers.set(id, cover);
  return cover;
}

export function cacheCover(id: string, image: string) {
  covers.delete(id);
  covers.set(id, image);
  if (covers.size > maxEntries) covers.delete(covers.keys().next().value!);
}

export function forgetCover(id: string) {
  covers.delete(id);
}
