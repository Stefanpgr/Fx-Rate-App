import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { Currency } from '../src/common/enums/currency.enum';
import { FxModule } from '../src/fx/fx.module';
import { FxService } from '../src/fx/fx.service';
import { MailerModule } from '../src/mailer/mailer.module';
import { TransactionsModule } from '../src/transactions/transactions.module';
import { User } from '../src/users/entities/user.entity';
import { UsersModule } from '../src/users/users.module';
import { WalletModule } from '../src/wallet/wallet.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [
        () => ({
          JWT_SECRET: 'test-secret',
          OTP_TTL_MINUTES: 10,
        }),
      ],
    }),
    EventEmitterModule.forRoot(),
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.TEST_DATABASE_HOST ?? process.env.DATABASE_HOST ?? '127.0.0.1',
      port: Number(process.env.TEST_DATABASE_PORT ?? process.env.DATABASE_PORT ?? 5432),
      username: process.env.TEST_DATABASE_USER ?? process.env.DATABASE_USER ?? 'postgres',
      password: process.env.TEST_DATABASE_PASSWORD ?? process.env.DATABASE_PASSWORD ?? 'postgres',
      database: process.env.TEST_DATABASE_NAME ?? 'fx_rate_e2e',
      synchronize: true,
      dropSchema: true,
      autoLoadEntities: true,
    }),
    UsersModule,
    MailerModule,
    AuthModule,
    FxModule,
    WalletModule,
    TransactionsModule,
  ],
})
class TestAppModule {}

describe('FX Trading App (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [TestAppModule],
    })
      .overrideProvider(FxService)
      .useValue({
        getRate: async (from: Currency, to: Currency) => {
          if (from === to) return 1;
          if (from === Currency.NGN && to === Currency.USD) return 0.001;
          if (from === Currency.USD && to === Currency.NGN) return 1000;
          if (from === Currency.NGN && to === Currency.EUR) return 0.0006;
          if (from === Currency.EUR && to === Currency.NGN) return 1666.6667;
          return 1;
        },
        getSupportedRates: async () => ({
          NGN: 1,
          USD: 0.001,
          EUR: 0.0006,
          GBP: 0.0005,
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('registers, verifies, funds, converts, trades, and lists transactions', async () => {
    const email = 'e2e.user@example.com';
    const recipientEmail = 'receiver.user@example.com';
    const password = 'secure-pass-123';

    await request(app.getHttpServer()).post('/auth/register').send({
      email,
      password,
    });

    const usersRepository = app.get<{
      findOne: (options: { where: { email: string } }) => Promise<User | null>;
    }>(getRepositoryToken(User));

    const createdUser = await usersRepository.findOne({ where: { email } });
    expect(createdUser).toBeTruthy();
    expect(createdUser?.otpCode).toHaveLength(6);

    const verifyResponse = await request(app.getHttpServer())
      .post('/auth/verify')
      .send({ email, otp: createdUser?.otpCode });

    expect(verifyResponse.status).toBe(201);
    expect(verifyResponse.body.accessToken).toBeDefined();
    const token = verifyResponse.body.accessToken as string;

    await request(app.getHttpServer()).post('/auth/register').send({
      email: recipientEmail,
      password,
    });

    const recipient = await usersRepository.findOne({ where: { email: recipientEmail } });
    expect(recipient?.otpCode).toBeTruthy();

    const recipientVerify = await request(app.getHttpServer())
      .post('/auth/verify')
      .send({ email: recipientEmail, otp: recipient?.otpCode });
    expect(recipientVerify.status).toBe(201);
    const recipientToken = recipientVerify.body.accessToken as string;

    const fundResponse = await request(app.getHttpServer())
      .post('/wallet/fund')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'fund-key-1')
      .send({
        currency: Currency.NGN,
        amount: 1000,
      });

    expect(fundResponse.status).toBe(201);
    expect(fundResponse.body.currency).toBe(Currency.NGN);

    const fundDuplicate = await request(app.getHttpServer())
      .post('/wallet/fund')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'fund-key-1')
      .send({
        currency: Currency.NGN,
        amount: 1000,
      });

    expect(fundDuplicate.status).toBe(201);
    expect(fundDuplicate.body.transactionId).toBe(fundResponse.body.transactionId);

    const transferResponse = await request(app.getHttpServer())
      .post('/wallet/transfer')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'transfer-key-1')
      .send({
        toEmail: recipientEmail,
        currency: Currency.NGN,
        amount: 100,
      });

    expect(transferResponse.status).toBe(201);
    expect(transferResponse.body.recipient).toBe(recipientEmail);

    const convertResponse = await request(app.getHttpServer())
      .post('/wallet/convert')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'convert-key-1')
      .send({
        fromCurrency: Currency.NGN,
        toCurrency: Currency.USD,
        amount: 500,
      });

    expect(convertResponse.status).toBe(201);
    expect(convertResponse.body.credited.currency).toBe(Currency.USD);

    const tradeResponse = await request(app.getHttpServer())
      .post('/wallet/trade')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'trade-key-1')
      .send({
        fromCurrency: Currency.USD,
        toCurrency: Currency.NGN,
        amount: 0.2,
      });

    expect(tradeResponse.status).toBe(201);
    expect(tradeResponse.body.credited.currency).toBe(Currency.NGN);

    const walletResponse = await request(app.getHttpServer())
      .get('/wallet')
      .set('Authorization', `Bearer ${token}`);

    expect(walletResponse.status).toBe(200);
    const ngn = walletResponse.body.balances.find(
      (entry: { currency: Currency; balance: number }) =>
        entry.currency === Currency.NGN,
    );
    const usd = walletResponse.body.balances.find(
      (entry: { currency: Currency; balance: number }) =>
        entry.currency === Currency.USD,
    );

    expect(ngn.balance).toBe(600);
    expect(usd.balance).toBe(0.3);

    const recipientWallet = await request(app.getHttpServer())
      .get('/wallet')
      .set('Authorization', `Bearer ${recipientToken}`);

    expect(recipientWallet.status).toBe(200);
    const recipientNgn = recipientWallet.body.balances.find(
      (entry: { currency: Currency; balance: number }) =>
        entry.currency === Currency.NGN,
    );
    expect(recipientNgn.balance).toBe(100);

    const transactionsResponse = await request(app.getHttpServer())
      .get('/transactions')
      .set('Authorization', `Bearer ${token}`);

    expect(transactionsResponse.status).toBe(200);
    expect(transactionsResponse.body.data.length).toBe(4);
  });

  it('rejects invalid OTP, insufficient balance, and invalid trade pair', async () => {
    const email = 'negative.user@example.com';
    const password = 'secure-pass-123';

    const registerResponse = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password });

    expect(registerResponse.status).toBe(201);

    const badVerify = await request(app.getHttpServer()).post('/auth/verify').send({
      email,
      otp: '000000',
    });

    expect(badVerify.status).toBe(400);

    const usersRepository = app.get<{
      findOne: (options: { where: { email: string } }) => Promise<User | null>;
    }>(getRepositoryToken(User));
    const createdUser = await usersRepository.findOne({ where: { email } });
    expect(createdUser?.otpCode).toBeTruthy();

    const verifyResponse = await request(app.getHttpServer())
      .post('/auth/verify')
      .send({ email, otp: createdUser?.otpCode });

    expect(verifyResponse.status).toBe(201);
    const token = verifyResponse.body.accessToken as string;

    const insufficient = await request(app.getHttpServer())
      .post('/wallet/convert')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'negative-insufficient-1')
      .send({
        fromCurrency: Currency.NGN,
        toCurrency: Currency.USD,
        amount: 1,
      });

    expect(insufficient.status).toBe(400);
    expect(String(insufficient.body.message)).toContain('Insufficient balance');

    const invalidTradePair = await request(app.getHttpServer())
      .post('/wallet/trade')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'negative-trade-pair-1')
      .send({
        fromCurrency: Currency.USD,
        toCurrency: Currency.EUR,
        amount: 0.1,
      });

    expect(invalidTradePair.status).toBe(400);
    expect(String(invalidTradePair.body.message)).toContain(
      'Trade only supports NGN against other currencies',
    );
  });
});
