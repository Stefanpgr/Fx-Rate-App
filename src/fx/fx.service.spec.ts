import { InternalServerErrorException, ServiceUnavailableException } from '@nestjs/common';
import { Currency } from '../common/enums/currency.enum';
import { FxService } from './fx.service';

describe('FxService', () => {
  const configService = {
    get: jest.fn(),
  };

  const redisCacheService = {
    get: jest.fn(),
    set: jest.fn(),
  };

  let service: FxService;
  const fetchMock = jest.fn();

  beforeAll(() => {
    (global as unknown as { fetch: typeof fetch }).fetch = fetchMock as unknown as typeof fetch;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    configService.get.mockImplementation((key: string, defaultValue?: string) => {
      if (key === 'FX_CACHE_TTL_SECONDS') return '60';
      if (key === 'FX_API_URL') return 'https://fake-fx.local/latest';
      return defaultValue;
    });

    service = new FxService(configService as never, redisCacheService as never);
  });

  it('returns 1 when converting same currency', async () => {
    const rate = await service.getRate(Currency.NGN, Currency.NGN);

    expect(rate).toBe(1);
    expect(redisCacheService.get).not.toHaveBeenCalled();
  });

  it('returns rate from redis cache without calling provider', async () => {
    redisCacheService.get.mockResolvedValue(JSON.stringify({ USD: 0.001, NGN: 1 }));

    const rate = await service.getRate(Currency.NGN, Currency.USD);

    expect(rate).toBe(0.001);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to provider when redis payload is malformed', async () => {
    redisCacheService.get.mockResolvedValue('{broken-json');
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ rates: { USD: 0.001, EUR: 0.0008, GBP: 0.0007, NGN: 1 } }),
    });

    const rate = await service.getRate(Currency.NGN, Currency.USD);

    expect(rate).toBe(0.001);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(redisCacheService.set).toHaveBeenCalledWith(
      'fx:rates:NGN',
      expect.any(String),
      60,
    );
  });

  it('normalizes invalid ttl config to default 60 seconds', async () => {
    configService.get.mockImplementation((key: string, defaultValue?: string) => {
      if (key === 'FX_CACHE_TTL_SECONDS') return '-99';
      if (key === 'FX_API_URL') return 'https://fake-fx.local/latest';
      return defaultValue;
    });

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ rates: { USD: 0.001, NGN: 1 } }),
    });

    await service.getRate(Currency.NGN, Currency.USD);

    expect(redisCacheService.set).toHaveBeenCalledWith(
      'fx:rates:NGN',
      expect.any(String),
      60,
    );
  });

  it('returns stale in-memory rates when provider fails', async () => {
    redisCacheService.get
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ rates: { USD: 0.001, NGN: 1 } }),
      })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: false });

    const first = await service.getRate(Currency.NGN, Currency.USD);
    const second = await service.getRate(Currency.NGN, Currency.USD);

    expect(first).toBe(0.001);
    expect(second).toBe(0.001);
  });

  it('throws ServiceUnavailableException when provider has no valid rates for pair', async () => {
    redisCacheService.get.mockResolvedValue(null);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ rates: { NGN: 1 } }),
    });

    await expect(service.getRate(Currency.NGN, Currency.USD)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('throws InternalServerErrorException when provider fails and stale cache is unavailable', async () => {
    redisCacheService.get.mockResolvedValue(null);
    fetchMock.mockRejectedValue(new Error('network-down'));

    await expect(service.getRate(Currency.NGN, Currency.USD)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('returns supported rates including base as 1', async () => {
    redisCacheService.get.mockResolvedValue(JSON.stringify({ USD: 0.001, NGN: 1 }));

    const supported = await service.getSupportedRates(Currency.NGN);

    expect(supported).toEqual({
      NGN: 1,
      USD: 0.001,
      EUR: 0,
      GBP: 0,
    });
  });
});
