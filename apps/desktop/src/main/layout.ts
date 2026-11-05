/**
 * Puts `items` in the saved order. Items the saved order doesn't know yet (just created)
 * go on top, in the order given; the returned `order` should be saved so they stay there.
 */
export function arrange<T>(items: T[], key: (item: T) => string, saved: string[] = []) {
  const byKey = new Map(items.map((item) => [key(item), item]));
  const known = saved.filter((k) => byKey.has(k));
  const knownSet = new Set(known);
  const order = [...items.map(key).filter((k) => !knownSet.has(k)), ...known];
  return { items: order.map((k) => byKey.get(k)!), order };
}

export const sameList = (a: readonly string[] | undefined, b: readonly string[]) =>
  !!a && a.length === b.length && a.every((v, i) => v === b[i]);

let queue: Promise<unknown> = Promise.resolve();

/** Runs read-modify-write updates of the layout one at a time. */
export function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}
