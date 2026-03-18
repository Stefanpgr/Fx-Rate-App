import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RolesGuard } from '../common/guards/roles.guard';
import { Transaction } from '../transactions/entities/transaction.entity';
import { AnalyticsEventsListener } from './analytics-events.listener';
import { ActivityLog } from './entities/activity-log.entity';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [TypeOrmModule.forFeature([ActivityLog, Transaction])],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AnalyticsEventsListener, RolesGuard],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
