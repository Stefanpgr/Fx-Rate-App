import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { AnalyticsEvent } from '../analytics/analytics.events';
import { Repository } from 'typeorm';
import { Transaction } from './entities/transaction.entity';

@Injectable()
export class TransactionsService {
  constructor(
    @InjectRepository(Transaction)
    private readonly transactionsRepository: Repository<Transaction>,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async listForUser(userId: string) {
    const transactions = await this.transactionsRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: 100,
    });

    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId,
      eventType: 'activity',
      action: 'transactions.list',
      metadata: { count: transactions.length },
    });

    return {
      data: transactions,
    };
  }
}
