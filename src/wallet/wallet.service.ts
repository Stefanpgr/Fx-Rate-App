import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Currency } from '../common/enums/currency.enum';
import {
  TransactionStatus,
  TransactionType,
} from '../common/enums/transaction.enum';
import {
  decimalToScaledInt,
  multiplyByRate,
  scaledIntToDecimal,
} from '../common/utils/money.util';
import { FxService } from '../fx/fx.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Transaction } from '../transactions/entities/transaction.entity';
import { UsersService } from '../users/users.service';
import { AnalyticsEvent } from '../analytics/analytics.events';
import { ConvertWalletDto } from './dto/convert-wallet.dto';
import { FundWalletDto } from './dto/fund-wallet.dto';
import { TransferWalletDto } from './dto/transfer-wallet.dto';
import { WalletBalance } from './entities/wallet-balance.entity';

@Injectable()
export class WalletService {
  constructor(
    @InjectRepository(WalletBalance)
    private readonly walletRepository: Repository<WalletBalance>,
    private readonly dataSource: DataSource,
    private readonly fxService: FxService,
    private readonly usersService: UsersService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async getWallet(userId: string) {
    const balances = await this.walletRepository.find({
      where: { userId },
      order: { currency: 'ASC' },
    });

    if (!balances.length) {
      throw new NotFoundException('Wallet not found');
    }

    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId,
      eventType: 'activity',
      action: 'wallet.get',
      metadata: { currencies: balances.length },
    });

    return {
      balances: balances.map((item) => ({
        currency: item.currency,
        balance: Number(item.balance),
      })),
    };
  }

  async fundWallet(userId: string, dto: FundWalletDto, idempotencyKey?: string) {
    const amount = decimalToScaledInt(dto.amount);

    const result = await this.dataSource.transaction(async (manager) => {
      const wallet = await this.lockWallet(manager, userId, dto.currency);
      const current = decimalToScaledInt(wallet.balance);
      wallet.balance = scaledIntToDecimal(current + amount);
      await manager.save(wallet);

      const transaction = manager.create(Transaction, {
        userId,
        type: TransactionType.FUND,
        status: TransactionStatus.SUCCESS,
        fromCurrency: dto.currency,
        toCurrency: dto.currency,
        fromAmount: scaledIntToDecimal(amount),
        toAmount: scaledIntToDecimal(amount),
        rate: '1.00000000',
        idempotencyKey: idempotencyKey ?? null,
        description: 'Wallet funding',
      });

      await manager.save(transaction);

      return {
        transactionId: transaction.id,
        currency: dto.currency,
        newBalance: Number(wallet.balance),
      };
    });

    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId,
      eventType: 'wallet',
      action: 'fund',
      metadata: {
        currency: dto.currency,
        amount: dto.amount,
      },
    });

    return result;
  }

  async convert(
    userId: string,
    dto: ConvertWalletDto,
    tradeMode: boolean,
    idempotencyKey?: string,
  ) {
    if (dto.fromCurrency === dto.toCurrency) {
      throw new BadRequestException('fromCurrency and toCurrency must be different');
    }

    if (tradeMode && dto.fromCurrency !== Currency.NGN && dto.toCurrency !== Currency.NGN) {
      throw new BadRequestException('Trade only supports NGN against other currencies');
    }

    const amount = decimalToScaledInt(dto.amount);
    const rate = await this.fxService.getRate(dto.fromCurrency, dto.toCurrency);

    const result = await this.dataSource.transaction(async (manager) => {
      const fromWallet = await this.lockWallet(manager, userId, dto.fromCurrency);
      const toWallet = await this.lockWallet(manager, userId, dto.toCurrency);

      const fromBalance = decimalToScaledInt(fromWallet.balance);
      if (fromBalance < amount) {
        throw new BadRequestException('Insufficient balance');
      }

      const converted = multiplyByRate(amount, rate);

      fromWallet.balance = scaledIntToDecimal(fromBalance - amount);
      toWallet.balance = scaledIntToDecimal(
        decimalToScaledInt(toWallet.balance) + converted,
      );

      await manager.save([fromWallet, toWallet]);

      const transaction = manager.create(Transaction, {
        userId,
        type: tradeMode ? TransactionType.TRADE : TransactionType.CONVERT,
        status: TransactionStatus.SUCCESS,
        fromCurrency: dto.fromCurrency,
        toCurrency: dto.toCurrency,
        fromAmount: scaledIntToDecimal(amount),
        toAmount: scaledIntToDecimal(converted),
        rate: rate.toFixed(8),
        idempotencyKey: idempotencyKey ?? null,
        description: tradeMode ? 'Wallet trade' : 'Wallet conversion',
      });

      await manager.save(transaction);

      return {
        transactionId: transaction.id,
        rate,
        debited: {
          currency: dto.fromCurrency,
          amount: Number(scaledIntToDecimal(amount)),
          newBalance: Number(fromWallet.balance),
        },
        credited: {
          currency: dto.toCurrency,
          amount: Number(scaledIntToDecimal(converted)),
          newBalance: Number(toWallet.balance),
        },
      };
    });

    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId,
      eventType: tradeMode ? 'trade' : 'conversion',
      action: tradeMode ? 'wallet.trade' : 'wallet.convert',
      metadata: {
        fromCurrency: dto.fromCurrency,
        toCurrency: dto.toCurrency,
        amount: dto.amount,
        rate,
      },
    });

    return result;
  }

  async transfer(userId: string, dto: TransferWalletDto, idempotencyKey?: string) {
    const recipient = await this.usersService.findByEmail(dto.toEmail);
    if (!recipient) {
      throw new NotFoundException('Recipient not found');
    }

    if (recipient.id === userId) {
      throw new BadRequestException('Cannot transfer to the same account');
    }

    const amount = decimalToScaledInt(dto.amount);

    const result = await this.dataSource.transaction(async (manager) => {
      const { senderWallet, recipientWallet } = await this.lockTransferWallets(
        manager,
        userId,
        recipient.id,
        dto.currency,
      );

      const senderBalance = decimalToScaledInt(senderWallet.balance);
      if (senderBalance < amount) {
        throw new BadRequestException('Insufficient balance');
      }

      senderWallet.balance = scaledIntToDecimal(senderBalance - amount);
      recipientWallet.balance = scaledIntToDecimal(
        decimalToScaledInt(recipientWallet.balance) + amount,
      );

      await manager.save([senderWallet, recipientWallet]);

      const senderTransaction = manager.create(Transaction, {
        userId,
        type: TransactionType.TRANSFER,
        status: TransactionStatus.SUCCESS,
        fromCurrency: dto.currency,
        toCurrency: dto.currency,
        fromAmount: scaledIntToDecimal(amount),
        toAmount: scaledIntToDecimal(amount),
        rate: '1.00000000',
        idempotencyKey: idempotencyKey ?? null,
        description: `Transfer sent to ${recipient.email}`,
      });

      const recipientTransaction = manager.create(Transaction, {
        userId: recipient.id,
        type: TransactionType.TRANSFER,
        status: TransactionStatus.SUCCESS,
        fromCurrency: dto.currency,
        toCurrency: dto.currency,
        fromAmount: scaledIntToDecimal(amount),
        toAmount: scaledIntToDecimal(amount),
        rate: '1.00000000',
        idempotencyKey: null,
        description: 'Transfer received',
      });

      await manager.save([senderTransaction, recipientTransaction]);

      return {
        transactionId: senderTransaction.id,
        recipient: recipient.email,
        currency: dto.currency,
        amount: Number(scaledIntToDecimal(amount)),
        senderNewBalance: Number(senderWallet.balance),
      };
    });

    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId,
      eventType: 'transfer',
      action: 'wallet.transfer',
      metadata: {
        toEmail: dto.toEmail.toLowerCase(),
        currency: dto.currency,
        amount: dto.amount,
      },
    });

    return result;
  }

  private async lockWallet(
    manager: EntityManager,
    userId: string,
    currency: Currency,
  ): Promise<WalletBalance> {
    const wallet = await manager.findOne(WalletBalance, {
      where: { userId, currency },
      lock: { mode: 'pessimistic_write' },
    });

    if (!wallet) {
      throw new NotFoundException(`Wallet for ${currency} not found`);
    }

    return wallet;
  }

  private async lockTransferWallets(
    manager: EntityManager,
    senderUserId: string,
    recipientUserId: string,
    currency: Currency,
  ): Promise<{ senderWallet: WalletBalance; recipientWallet: WalletBalance }> {
    const [firstUserId, secondUserId] = [senderUserId, recipientUserId].sort();

    const firstWallet = await this.lockWallet(manager, firstUserId, currency);
    const secondWallet = await this.lockWallet(manager, secondUserId, currency);

    if (firstUserId === senderUserId) {
      return { senderWallet: firstWallet, recipientWallet: secondWallet };
    }

    return { senderWallet: secondWallet, recipientWallet: firstWallet };
  }
}
