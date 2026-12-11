/** `items` in the saved order, those it doesn't know yet (just made) on top, or at the end; save `order` so they stay there. */
export function arrange<T>(items: T[], key: (item: T) => string, saved: string[] = [], newAtEnd = false) {
  const byKey = new Map(items.map((item) => [key(item), item]));
  const known = saved.flatMap((k) => {
    const item = byKey.get(k);
    return item === undefined ? [] : [item];
  });
  const knownKeys = new Set(known.map(key));
  const fresh = items.filter((item) => !knownKeys.has(key(item)));
  const all = newAtEnd ? [...known, ...fresh] : [...fresh, ...known];
  return { items: all, order: all.map(key) };
}

let queue: Promise<unknown> = Promise.resolve();

/** Runs read-modify-write updates of the app's files one at a time. */
export function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}
