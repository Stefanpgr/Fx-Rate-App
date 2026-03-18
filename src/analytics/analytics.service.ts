import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TransactionType } from '../common/enums/transaction.enum';
import { Transaction } from '../transactions/entities/transaction.entity';
import { ActivityLog } from './entities/activity-log.entity';

export interface TrackParams {
  userId?: string | null;
  eventType: string;
  action: string;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);

  constructor(
    @InjectRepository(ActivityLog)
    private readonly activityRepository: Repository<ActivityLog>,
    @InjectRepository(Transaction)
    private readonly transactionsRepository: Repository<Transaction>,
  ) {}

  async track(params: TrackParams): Promise<void> {
    try {
      const log = this.activityRepository.create({
        userId: params.userId ?? null,
        eventType: params.eventType,
        action: params.action,
        metadata: params.metadata ? JSON.stringify(params.metadata) : null,
      });
      await this.activityRepository.save(log);
    } catch (error) {
      this.logger.warn(`Failed to store analytics event: ${String(error)}`);
    }
  }

  async getUserActivity(userId: string, limit = 50) {
    const logs = await this.activityRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: limit,
    });

    return {
      logs: logs.map((log) => ({
        ...log,
        metadata: log.metadata ? JSON.parse(log.metadata) : null,
      })),
    };
  }

  async getTradeAnalytics() {
    const qb = this.transactionsRepository
      .createQueryBuilder('t')
      .select('t.fromCurrency', 'fromCurrency')
      .addSelect('t.toCurrency', 'toCurrency')
      .addSelect('COUNT(*)', 'count')
      .addSelect('SUM(t.fromAmount)', 'fromVolume')
      .addSelect('SUM(t.toAmount)', 'toVolume')
      .where('t.type = :type', { type: TransactionType.TRADE })
      .groupBy('t.fromCurrency')
      .addGroupBy('t.toCurrency');

    const rows = await qb.getRawMany<{
      fromCurrency: string;
      toCurrency: string;
      count: string;
      fromVolume: string;
      toVolume: string;
    }>();

    return {
      pairs: rows.map((row) => ({
        fromCurrency: row.fromCurrency,
        toCurrency: row.toCurrency,
        trades: Number(row.count),
        fromVolume: Number(row.fromVolume),
        toVolume: Number(row.toVolume),
      })),
    };
  }
}
