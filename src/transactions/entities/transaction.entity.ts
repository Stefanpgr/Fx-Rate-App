import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Currency } from '../../common/enums/currency.enum';
import {
  TransactionStatus,
  TransactionType,
} from '../../common/enums/transaction.enum';
import { User } from '../../users/entities/user.entity';

@Entity('transactions')
export class Transaction {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id' })
  userId!: string;

  @ManyToOne(() => User, (user) => user.transactions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;

  @Column({
    type: 'simple-enum',
    enum: TransactionType,
  })
  type!: TransactionType;

  @Column({
    type: 'simple-enum',
    enum: TransactionStatus,
    default: TransactionStatus.SUCCESS,
  })
  status!: TransactionStatus;

  @Column({
    name: 'from_currency',
    type: 'simple-enum',
    enum: Currency,
    nullable: true,
  })
  fromCurrency!: Currency | null;

  @Column({
    name: 'to_currency',
    type: 'simple-enum',
    enum: Currency,
    nullable: true,
  })
  toCurrency!: Currency | null;

  @Column({ name: 'from_amount', type: 'decimal', precision: 18, scale: 4 })
  fromAmount!: string;

  @Column({ name: 'to_amount', type: 'decimal', precision: 18, scale: 4 })
  toAmount!: string;

  @Column({ type: 'decimal', precision: 18, scale: 8 })
  rate!: string;

  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    nullable: true,
  })
  idempotencyKey!: string | null;

  @Column({ type: 'varchar', nullable: true })
  description!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
