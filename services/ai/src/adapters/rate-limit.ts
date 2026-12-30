import { Redis } from 'ioredis';

export type RateLimitStore = {
  increment(key: string, windowMs: number): Promise<number>;
  close(): Promise<void>;
};

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly entries = new Map<string, { count: number; resetAt: number }>();

  async increment(key: string, windowMs: number): Promise<number> {
    const now = Date.now();
    const current = this.entries.get(key);
    if (!current || current.resetAt <= now) {
      this.entries.set(key, { count: 1, resetAt: now + windowMs });
      return 1;
    }
    current.count += 1;
    return current.count;
  }

  async close() {}
}

export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly redis: Redis, private readonly prefix = 'arcade:ai:rate-limit') {}

  async increment(key: string, windowMs: number): Promise<number> {
    const redisKey = `${this.prefix}:${key}`;
    const count = await this.redis.incr(redisKey);
    if (count === 1) await this.redis.pexpire(redisKey, windowMs);
    return count;
  }

  async close() {
    await this.redis.quit().catch(() => this.redis.disconnect());
  }
}

export async function createRateLimitStore(redisUrl: string): Promise<RateLimitStore> {
  if (!redisUrl) return new MemoryRateLimitStore();
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableReadyCheck: true });
  try {
    await redis.connect();
    return new RedisRateLimitStore(redis);
  } catch {
    redis.disconnect();
    return new MemoryRateLimitStore();
  }
}
