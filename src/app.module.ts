import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AnalyticsModule } from './analytics/analytics.module';
import { AuthModule } from './auth/auth.module';
import { FxModule } from './fx/fx.module';
import { IdempotencyModule } from './idempotency/idempotency.module';
import { MailerModule } from './mailer/mailer.module';
import { TransactionsModule } from './transactions/transactions.module';
import { UsersModule } from './users/users.module';
import { WalletModule } from './wallet/wallet.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    EventEmitterModule.forRoot(),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const ttlMs = Number(configService.get('THROTTLE_TTL_MS', '60000'));
        const limit = Number(configService.get('THROTTLE_LIMIT', '120'));

        return [
          {
            ttl: Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 60000,
            limit: Number.isFinite(limit) && limit > 0 ? limit : 120,
          },
        ];
      },
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('DATABASE_HOST', 'localhost'),
        port: Number(configService.get<string>('DATABASE_PORT', '5432')),
        username: configService.get<string>('DATABASE_USER', 'postgres'),
        password: configService.get<string>('DATABASE_PASSWORD', 'postgres'),
        database: configService.get<string>('DATABASE_NAME', 'fx_rate'),
        autoLoadEntities: true,
        synchronize: true,
      }),
    }),
    UsersModule,
    MailerModule,
    AnalyticsModule,
    IdempotencyModule,
    AuthModule,
    FxModule,
    WalletModule,
    TransactionsModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
