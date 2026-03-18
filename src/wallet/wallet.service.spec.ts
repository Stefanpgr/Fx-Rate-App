import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Currency } from '../common/enums/currency.enum';
import { TransactionType } from '../common/enums/transaction.enum';
import { AnalyticsEvent } from '../analytics/analytics.events';
import { WalletService } from './wallet.service';

describe('WalletService', () => {
  const walletRepository = {
    find: jest.fn(),
  };

  const dataSource = {
    transaction: jest.fn(),
  };

  const fxService = {
    getRate: jest.fn(),
  };

  const usersService = {
    findByEmail: jest.fn(),
  };

  const eventEmitter = {
    emit: jest.fn(),
  };

  let service: WalletService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new WalletService(
      walletRepository as never,
      dataSource as never,
      fxService as never,
      usersService as never,
      eventEmitter as never,
    );
  });

  it('returns wallet balances and emits wallet.get analytics', async () => {
    walletRepository.find.mockResolvedValue([
      { currency: Currency.NGN, balance: '100.0000' },
      { currency: Currency.USD, balance: '2.5000' },
    ]);

    const result = await service.getWallet('user-1');

    expect(result).toEqual({
      balances: [
        { currency: Currency.NGN, balance: 100 },
        { currency: Currency.USD, balance: 2.5 },
      ],
    });

    expect(eventEmitter.emit).toHaveBeenCalledWith(
      AnalyticsEvent.Track,
      expect.objectContaining({
        userId: 'user-1',
        action: 'wallet.get',
      }),
    );
  });

  it('throws when wallet does not exist', async () => {
    walletRepository.find.mockResolvedValue([]);

    await expect(service.getWallet('missing-user')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('funds wallet and writes FUND transaction', async () => {
    const wallet = {
      userId: 'user-1',
      currency: Currency.NGN,
      balance: '100.0000',
    };

    const manager = {
      connection: { options: { type: 'postgres' } },
      findOne: jest.fn().mockResolvedValue(wallet),
      create: jest.fn().mockImplementation((_entity: unknown, payload: Record<string, unknown>) => ({
        ...payload,
      })),
      save: jest.fn().mockImplementation(async (entity: Record<string, unknown>) => {
        if (!entity.id && entity.type === TransactionType.FUND) {
          entity.id = 'tx-fund-1';
        }
        return entity;
      }),
    };

    dataSource.transaction.mockImplementation(async (handler: (mgr: typeof manager) => Promise<unknown>) =>
      handler(manager),
    );

    const result = await service.fundWallet(
      'user-1',
      { currency: Currency.NGN, amount: 50 },
      'idemp-fund-1',
    );

    expect(result).toEqual({
      transactionId: 'tx-fund-1',
      currency: Currency.NGN,
      newBalance: 150,
    });

    expect(wallet.balance).toBe('150.0000');
    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TransactionType.FUND,
        idempotencyKey: 'idemp-fund-1',
      }),
    );
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      AnalyticsEvent.Track,
      expect.objectContaining({ action: 'fund' }),
    );
  });

  it('converts currency with live rate and writes CONVERT transaction', async () => {
    const fromWallet = {
      userId: 'user-1',
      currency: Currency.NGN,
      balance: '1000.0000',
    };
    const toWallet = {
      userId: 'user-1',
      currency: Currency.USD,
      balance: '0.0000',
    };

    const manager = {
      connection: { options: { type: 'postgres' } },
      findOne: jest
        .fn()
        .mockImplementation(async (_entity: unknown, opts: { where: { currency: Currency } }) => {
          if (opts.where.currency === Currency.NGN) return fromWallet;
          return toWallet;
        }),
      create: jest.fn().mockImplementation((_entity: unknown, payload: Record<string, unknown>) => ({
        ...payload,
      })),
      save: jest.fn().mockImplementation(async (entity: unknown) => {
        if (!Array.isArray(entity) && (entity as Record<string, unknown>).type === TransactionType.CONVERT) {
          (entity as Record<string, unknown>).id = 'tx-convert-1';
        }
        return entity;
      }),
    };

    fxService.getRate.mockResolvedValue(0.001);
    dataSource.transaction.mockImplementation(async (handler: (mgr: typeof manager) => Promise<unknown>) =>
      handler(manager),
    );

    const result = await service.convert(
      'user-1',
      {
        fromCurrency: Currency.NGN,
        toCurrency: Currency.USD,
        amount: 500,
      },
      false,
      'idemp-convert-1',
    );

    expect(result).toEqual(
      expect.objectContaining({
        transactionId: 'tx-convert-1',
        debited: expect.objectContaining({ newBalance: 500 }),
        credited: expect.objectContaining({ newBalance: 0.5 }),
      }),
    );
    expect(fromWallet.balance).toBe('500.0000');
    expect(toWallet.balance).toBe('0.5000');
    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TransactionType.CONVERT,
        idempotencyKey: 'idemp-convert-1',
      }),
    );
  });

  it('rejects trade pairs that do not include NGN', async () => {
    await expect(
      service.convert(
        'user-1',
        {
          fromCurrency: Currency.USD,
          toCurrency: Currency.EUR,
          amount: 1,
        },
        true,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects conversion with insufficient balance', async () => {
    const fromWallet = {
      userId: 'user-1',
      currency: Currency.NGN,
      balance: '10.0000',
    };
    const toWallet = {
      userId: 'user-1',
      currency: Currency.USD,
      balance: '0.0000',
    };

    const manager = {
      connection: { options: { type: 'postgres' } },
      findOne: jest
        .fn()
        .mockImplementation(async (_entity: unknown, opts: { where: { currency: Currency } }) => {
          if (opts.where.currency === Currency.NGN) return fromWallet;
          return toWallet;
        }),
      create: jest.fn(),
      save: jest.fn(),
    };

    fxService.getRate.mockResolvedValue(0.001);
    dataSource.transaction.mockImplementation(async (handler: (mgr: typeof manager) => Promise<unknown>) =>
      handler(manager),
    );

    await expect(
      service.convert(
        'user-1',
        {
          fromCurrency: Currency.NGN,
          toCurrency: Currency.USD,
          amount: 500,
        },
        false,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects conversion when from and to currencies are equal', async () => {
    await expect(
      service.convert(
        'user-1',
        {
          fromCurrency: Currency.NGN,
          toCurrency: Currency.NGN,
          amount: 10,
        },
        false,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects transfer when recipient is missing', async () => {
    usersService.findByEmail.mockResolvedValue(null);

    await expect(
      service.transfer(
        'user-1',
        {
          toEmail: 'missing@example.com',
          currency: Currency.NGN,
          amount: 5,
        },
        'idemp-transfer-missing',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects transfer to same account', async () => {
    usersService.findByEmail.mockResolvedValue({
      id: 'user-1',
      email: 'self@example.com',
    });

    await expect(
      service.transfer(
        'user-1',
        {
          toEmail: 'self@example.com',
          currency: Currency.NGN,
          amount: 5,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects transfer with insufficient balance', async () => {
    usersService.findByEmail.mockResolvedValue({
      id: 'user-2',
      email: 'receiver@example.com',
    });

    const senderWallet = {
      userId: 'user-1',
      currency: Currency.NGN,
      balance: '5.0000',
    };
    const recipientWallet = {
      userId: 'user-2',
      currency: Currency.NGN,
      balance: '0.0000',
    };

    const manager = {
      connection: { options: { type: 'postgres' } },
      findOne: jest
        .fn()
        .mockImplementation(async (_entity: unknown, opts: { where: { userId: string } }) => {
          if (opts.where.userId === 'user-1') return senderWallet;
          return recipientWallet;
        }),
      create: jest.fn(),
      save: jest.fn(),
    };

    dataSource.transaction.mockImplementation(async (handler: (mgr: typeof manager) => Promise<unknown>) =>
      handler(manager),
    );

    await expect(
      service.transfer(
        'user-1',
        {
          toEmail: 'receiver@example.com',
          currency: Currency.NGN,
          amount: 10,
        },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('transfers funds and writes sender + recipient transactions', async () => {
    usersService.findByEmail.mockResolvedValue({
      id: 'user-2',
      email: 'receiver@example.com',
    });

    const senderWallet = {
      userId: 'user-1',
      currency: Currency.NGN,
      balance: '100.0000',
    };
    const recipientWallet = {
      userId: 'user-2',
      currency: Currency.NGN,
      balance: '5.0000',
    };

    const manager = {
      connection: { options: { type: 'postgres' } },
      findOne: jest
        .fn()
        .mockImplementation(async (_entity: unknown, opts: { where: { userId: string } }) => {
          if (opts.where.userId === 'user-1') return senderWallet;
          return recipientWallet;
        }),
      create: jest.fn().mockImplementation((_entity: unknown, payload: Record<string, unknown>) => ({
        ...payload,
      })),
      save: jest.fn().mockImplementation(async (entity: unknown) => {
        if (Array.isArray(entity)) {
          for (const item of entity) {
            const row = item as Record<string, unknown>;
            if (row.type === TransactionType.TRANSFER && !row.id && row.userId === 'user-1') {
              row.id = 'tx-transfer-1';
            }
          }
          return entity;
        }

        if (
          (entity as Record<string, unknown>).type === TransactionType.TRANSFER &&
          !(entity as Record<string, unknown>).id &&
          (entity as Record<string, unknown>).userId === 'user-1'
        ) {
          (entity as Record<string, unknown>).id = 'tx-transfer-1';
        }
        return entity;
      }),
    };

    dataSource.transaction.mockImplementation(async (handler: (mgr: typeof manager) => Promise<unknown>) =>
      handler(manager),
    );

    const result = await service.transfer(
      'user-1',
      {
        toEmail: 'receiver@example.com',
        currency: Currency.NGN,
        amount: 20,
      },
      'idemp-transfer-1',
    );

    expect(result).toEqual(
      expect.objectContaining({
        transactionId: 'tx-transfer-1',
        senderNewBalance: 80,
      }),
    );
    expect(senderWallet.balance).toBe('80.0000');
    expect(recipientWallet.balance).toBe('25.0000');
    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TransactionType.TRANSFER,
        userId: 'user-1',
        idempotencyKey: 'idemp-transfer-1',
      }),
    );
    expect(manager.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: TransactionType.TRANSFER,
        userId: 'user-2',
        idempotencyKey: null,
      }),
    );
  });

  it('locks wallets with pessimistic_write on postgres', async () => {
    const wallet = {
      userId: 'user-1',
      currency: Currency.NGN,
      balance: '10.0000',
    };

    const manager = {
      connection: { options: { type: 'postgres' } },
      findOne: jest.fn().mockResolvedValue(wallet),
      create: jest.fn().mockImplementation((_entity: unknown, payload: Record<string, unknown>) => ({
        ...payload,
      })),
      save: jest.fn().mockImplementation(async (entity: Record<string, unknown>) => {
        if (!entity.id && entity.type === TransactionType.FUND) {
          entity.id = 'tx-fund-postgres-1';
        }
        return entity;
      }),
    };

    dataSource.transaction.mockImplementation(async (handler: (mgr: typeof manager) => Promise<unknown>) =>
      handler(manager),
    );

    await service.fundWallet('user-1', { currency: Currency.NGN, amount: 1 }, 'idemp-postgres-1');

    expect(manager.findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        where: { userId: 'user-1', currency: Currency.NGN },
        lock: { mode: 'pessimistic_write' },
      }),
    );
  });
});
