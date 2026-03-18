import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Role } from '../../common/enums/role.enum';
import { Transaction } from '../../transactions/entities/transaction.entity';
import { WalletBalance } from '../../wallet/entities/wallet-balance.entity';

const otpExpiresAtColumnType =
  process.env.NODE_ENV === 'test' ? 'datetime' : 'timestamptz';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ unique: true })
  email!: string;

  @Column({ name: 'password_hash' })
  passwordHash!: string;

  @Column({ name: 'is_verified', default: false })
  isVerified!: boolean;

  @Column({ type: 'simple-enum', enum: Role, default: Role.USER })
  role!: Role;

  @Column({ name: 'otp_code', type: 'varchar', nullable: true })
  otpCode!: string | null;

  @Column({
    name: 'otp_expires_at',
    type: otpExpiresAtColumnType as 'datetime' | 'timestamptz',
    nullable: true,
  })
  otpExpiresAt!: Date | null;

  @OneToMany(() => WalletBalance, (wallet) => wallet.user)
  wallets!: WalletBalance[];

  @OneToMany(() => Transaction, (transaction) => transaction.user)
  transactions!: Transaction[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
