import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Currency } from '../common/enums/currency.enum';
import { Role } from '../common/enums/role.enum';
import { WalletBalance } from '../wallet/entities/wallet-balance.entity';
import { User } from './entities/user.entity';

interface CreateUserInput {
  email: string;
  passwordHash: string;
  otp: string;
  otpExpiresAt: Date;
  role: Role;
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly dataSource: DataSource,
  ) {}

  findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { email: email.toLowerCase() } });
  }

  async create(input: CreateUserInput): Promise<User> {
    return this.dataSource.transaction(async (manager) => {
      const user = manager.create(User, {
        email: input.email.toLowerCase(),
        passwordHash: input.passwordHash,
        otpCode: input.otp,
        otpExpiresAt: input.otpExpiresAt,
        isVerified: false,
        role: input.role,
      });

      const saved = await manager.save(user);

      const wallets = Object.values(Currency).map((currency) =>
        manager.create(WalletBalance, {
          userId: saved.id,
          currency,
          balance: '0.0000',
        }),
      );

      await manager.save(wallets);
      return saved;
    });
  }

  updateOtp(
    userId: string,
    passwordHash: string,
    otp: string,
    otpExpiresAt: Date,
  ): Promise<void> {
    return this.usersRepository
      .update(
        { id: userId },
        {
          passwordHash,
          otpCode: otp,
          otpExpiresAt,
        },
      )
      .then(() => undefined);
  }

  markVerified(userId: string): Promise<void> {
    return this.usersRepository
      .update(
        { id: userId },
        {
          isVerified: true,
          otpCode: null,
          otpExpiresAt: null,
        },
      )
      .then(() => undefined);
  }
}
