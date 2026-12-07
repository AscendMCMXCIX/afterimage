import "server-only";

/** A small in-memory TTL cache per server instance (short-lived; not persisted). */
export class TtlCache<V> {
  private map = new Map<string, { v: V; exp: number }>();
  constructor(private readonly max = 2000) {}
  get(key: string): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.exp < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, e);
    return e.v;
  }
  delete(key: string) {
    this.map.delete(key);
  }
  set(key: string, v: V, ttlMs: number) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value!);
    this.map.set(key, { v, exp: Date.now() + ttlMs });
  }
}
