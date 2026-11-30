import type { RecoveryIntent } from '../recovery/local-recovery';

type RecoveryOwnership = {
  readonly record?: { terminal?: boolean };
  claim(): Promise<void>;
  releaseClaim(): void;
  update(intent: RecoveryIntent | undefined): Promise<void>;
};
type Host = {
  restore(isCurrent: () => boolean): Promise<void>;
  reconnect(): void;
  pause(): void;
  offline(): void;
  warning(error: unknown): void;
};

/** Coordinates browser events, restoration, and ownership of asynchronous work. */
export class SessionLifecycle {
  private mounted = 0;
  private restoring?: Promise<void>;
  private restoringFiles = false;
  private wakeRevision = 0;
  private suspended = false;
  private epoch = 0;

  constructor(
    private recovery: RecoveryOwnership,
    private intent: () => RecoveryIntent | undefined,
    private host: Host,
  ) {}

  get generation() { return this.epoch; }
  get isSuspended() { return this.suspended; }
  activate() { this.suspended = false; }

  /** Ending/replacing a room invalidates restores and wake continuations together. */
  invalidate() {
    this.epoch++; this.wakeRevision++;
    this.restoringFiles = false;
  }

  /** Attaching is separate from room creation and is safe under React StrictMode replay. */
  attach() {
    const mount = ++this.mounted;
    this.activate(); this.listen(true);
    if (!this.restoring) this.startRestore();
    return () => queueMicrotask(() => {
      if (this.mounted !== mount) return;
      this.listen(false); this.freeze();
    });
  }

  private startRestore() {
    const epoch = this.epoch;
    this.restoringFiles = true;
    const current = () => epoch === this.epoch && !this.suspended;
    this.restoring = this.host.restore(current).finally(() => {
      // A suspended restore is unfinished. Wake must restart it after it exits.
      if (current()) this.restoringFiles = false;
    });
  }

  private visible = () => { if (document.visibilityState === 'visible') this.wake(); };

  private wake = () => {
    if (this.restoringFiles && !this.suspended) return;
    const wake = ++this.wakeRevision, epoch = this.epoch;
    if (this.restoringFiles) {
      // Let the suspended verification exit before reclaiming and restoring again.
      void (this.restoring ?? Promise.resolve()).then(() => {
        if (wake !== this.wakeRevision || epoch !== this.epoch) return;
        this.activate(); this.startRestore();
      });
      return;
    }
    this.activate();
    if (!this.recovery.record) return;
    void this.recovery.claim().then(() => {
      if (this.suspended || epoch !== this.epoch || wake !== this.wakeRevision) return;
      this.host.reconnect();
    }).catch(error => {
      if (epoch === this.epoch && wake === this.wakeRevision) this.host.warning(error);
    });
  };

  private offline = () => { if (this.recovery.record) this.host.offline(); };

  private freeze = () => {
    this.wakeRevision++;
    if (this.recovery.record && !this.recovery.record.terminal) void this.recovery.update(this.intent());
    this.suspended = true;
    this.host.pause(); this.recovery.releaseClaim();
  };

  private listen(attach: boolean) {
    if (typeof window.addEventListener !== 'function') return;
    const method = attach ? 'addEventListener' : 'removeEventListener';
    window[method]('online', this.wake); window[method]('offline', this.offline);
    window[method]('pageshow', this.wake); window[method]('pagehide', this.freeze);
    document[method]('visibilitychange', this.visible);
    document[method]('freeze', this.freeze); document[method]('resume', this.wake);
  }
}
