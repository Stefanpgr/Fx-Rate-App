import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisCacheService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisCacheService.name);
  private readonly inMemory = new Map<string, { value: string; expiresAt: number }>();
  private readonly enabled: boolean;
  private client: Redis | null = null;

  constructor(private readonly configService: ConfigService) {
    this.enabled =
      String(this.configService.get<string>('REDIS_ENABLED', 'false')).toLowerCase() ===
      'true';

    if (this.enabled) {
      const host = this.configService.get<string>('REDIS_HOST', '127.0.0.1');
      const port = Number(this.configService.get<string>('REDIS_PORT', '6379'));
      const password = this.configService.get<string>('REDIS_PASSWORD');
      const db = Number(this.configService.get<string>('REDIS_DB', '0'));

      this.client = new Redis({
        host,
        port,
        password,
        db,
        maxRetriesPerRequest: 2,
        enableOfflineQueue: false,
      });

      this.client.on('error', (error: unknown) => {
        this.logger.warn(`Redis connection error: ${String(error)}`);
      });
    }
  }

  async get(key: string): Promise<string | null> {
    if (this.client) {
      return this.client.get(key);
    }

    const item = this.inMemory.get(key);
    if (!item) {
      return null;
    }

    if (Date.now() > item.expiresAt) {
      this.inMemory.delete(key);
      return null;
    }

    return item.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (this.client) {
      await this.client.set(key, value, 'EX', ttlSeconds);
      return;
    }

    this.inMemory.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit();
    }
  }
}
