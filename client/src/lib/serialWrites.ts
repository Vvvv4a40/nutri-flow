// one write after another: a slow answer to an older value cannot land after the newer one.
// a failed write is dropped and does not stop the next
export function serialWrites<T>(write: (value: T) => Promise<void>): (value: T) => void {
  let queue: Promise<void> = Promise.resolve();
  return value => {
    queue = queue.then(() => write(value)).catch(() => undefined);
  };
}
