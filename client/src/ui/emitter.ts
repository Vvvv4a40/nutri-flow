// a plain observable for the ui services: react reads them through useSyncExternalStore, tests use them directly.
// version changes on every emit, so a component re-renders even when the same object changed inside
export class Emitter {
  private readonly listeners = new Set<() => void>();
  private versionNumber = 0;

  get version(): number {
    return this.versionNumber;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getVersion = (): number => this.versionNumber;

  protected emit(): void {
    this.versionNumber++;
    for (const listener of [...this.listeners]) listener();
  }
}
