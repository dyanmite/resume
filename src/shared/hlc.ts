/**
 * Hybrid Logical Clock (HLC).
 *
 * Why: device clocks drift. If Laptop A's clock is 2 minutes fast, plain
 * Date.now() ordering would make its edits "win" unfairly. An HLC combines
 * wall-clock time with a counter, and every time we receive a remote
 * timestamp we move our clock forward past it. Result: if event B was made
 * after the device saw event A, then hlc(B) > hlc(A), even with bad clocks.
 *
 * Encoded as a fixed-width string "ms:counter:node" so plain string
 * comparison (<, >) gives the correct order. That keeps storage and
 * comparisons trivial on both client and server.
 */
export type Hlc = string;

const pad = (n: number, width: number) => n.toString().padStart(width, '0');

export function encodeHlc(ms: number, counter: number, node: string): Hlc {
  return `${pad(ms, 15)}:${pad(counter, 5)}:${node}`;
}

export function decodeHlc(h: Hlc): { ms: number; counter: number; node: string } {
  const [ms, counter, node] = h.split(':');
  return { ms: Number(ms), counter: Number(counter), node };
}

export function hlcTime(h: Hlc | null | undefined): number {
  return h ? decodeHlc(h).ms : 0;
}

export function maxHlc(...hs: (Hlc | null | undefined)[]): Hlc | null {
  let best: Hlc | null = null;
  for (const h of hs) if (h && (best === null || h > best)) best = h;
  return best;
}

export class Clock {
  private ms = 0;
  private counter = 0;

  constructor(
    readonly node: string,
    private now: () => number = () => Date.now(),
  ) {}

  /** Timestamp for a new local event. */
  tick(): Hlc {
    const t = this.now();
    if (t > this.ms) {
      this.ms = t;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return encodeHlc(this.ms, this.counter, this.node);
  }

  /** Merge a timestamp we received from another device. */
  receive(remote: Hlc): void {
    const r = decodeHlc(remote);
    const t = this.now();
    const max = Math.max(t, this.ms, r.ms);
    if (max === this.ms && max === r.ms) this.counter = Math.max(this.counter, r.counter) + 1;
    else if (max === this.ms) this.counter += 1;
    else if (max === r.ms) this.counter = r.counter + 1;
    else this.counter = 0;
    this.ms = max;
  }
}
