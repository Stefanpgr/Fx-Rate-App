import {
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisCacheService } from '../cache/redis-cache.service';
import { Currency } from '../common/enums/currency.enum';

interface RatesCache {
  timestamp: number;
  rates: Record<string, number>;
}

@Injectable()
export class FxService {
  private readonly staleCache = new Map<string, RatesCache>();

  constructor(
    private readonly configService: ConfigService,
    private readonly redisCacheService: RedisCacheService,
  ) {}

  async getRate(from: Currency, to: Currency): Promise<number> {
    if (from === to) {
      return 1;
    }

    const rates = await this.getRatesForBase(from);
    const rate = rates[to];

    if (!rate || rate <= 0) {
      throw new ServiceUnavailableException('FX rate unavailable for currency pair');
    }

    return rate;
  }

  async getSupportedRates(base: Currency): Promise<Record<string, number>> {
    const allRates = await this.getRatesForBase(base);
    const supported = Object.values(Currency).reduce<Record<string, number>>(
      (acc, currency) => {
        acc[currency] = allRates[currency] ?? (currency === base ? 1 : 0);
        return acc;
      },
      {},
    );

    supported[base] = 1;
    return supported;
  }

  private async getRatesForBase(base: Currency): Promise<Record<string, number>> {
    const configuredTtl = Number(this.configService.get('FX_CACHE_TTL_SECONDS', '60'));
    const ttlSeconds =
      Number.isFinite(configuredTtl) && configuredTtl > 0 ? configuredTtl : 60;
    const cacheKey = `fx:rates:${base}`;
    const cacheEntry = this.staleCache.get(base);
    const now = Date.now();

    const cachedPayload = await this.redisCacheService.get(cacheKey);
    if (cachedPayload) {
      const parsed = this.parseRatesPayload(cachedPayload);
      if (parsed) {
        this.staleCache.set(base, { timestamp: now, rates: parsed });
        return parsed;
      }
    }

    if (cacheEntry && now - cacheEntry.timestamp <= ttlSeconds * 1000) {
      return cacheEntry.rates;
    }

    try {
      const rates = await this.fetchRates(base);
      this.staleCache.set(base, { timestamp: now, rates });
      await this.redisCacheService.set(cacheKey, JSON.stringify(rates), ttlSeconds);
      return rates;
    } catch (error) {
      if (cacheEntry) {
        return cacheEntry.rates;
      }

      if (error instanceof ServiceUnavailableException) {
        throw error;
      }

      throw new InternalServerErrorException('Failed to fetch FX rates');
    }
  }

  private parseRatesPayload(payload: string): Record<string, number> | null {
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }

      const entries = Object.entries(parsed as Record<string, unknown>).filter(
        ([, value]) => typeof value === 'number' && Number.isFinite(value) && value > 0,
      );

      if (!entries.length) {
        return null;
      }

      return entries.reduce<Record<string, number>>((acc, [code, value]) => {
        acc[code] = value as number;
        return acc;
      }, {});
    } catch {
      return null;
    }
  }

  private async fetchRates(base: Currency): Promise<Record<string, number>> {
    const endpoint = this.configService.get<string>(
      'FX_API_URL',
      'https://open.er-api.com/v6/latest',
    );
    const url = `${endpoint}/${base}`;

    let response = await fetch(url);
    if (!response.ok) {
      response = await fetch(url);
    }

    if (!response.ok) {
      throw new ServiceUnavailableException('FX provider currently unavailable');
    }

    const payload = (await response.json()) as {
      rates?: Record<string, number>;
    };

    if (!payload.rates) {
      throw new ServiceUnavailableException('Invalid FX provider response');
    }

    return payload.rates;
  }
}
