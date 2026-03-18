import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsNumber, Min } from 'class-validator';
import { Currency } from '../../common/enums/currency.enum';

export class TransferWalletDto {
  @ApiProperty({ example: 'receiver@example.com' })
  @IsEmail()
  toEmail!: string;

  @ApiProperty({ enum: Currency, example: Currency.NGN })
  @IsEnum(Currency)
  currency!: Currency;

  @ApiProperty({ example: 100 })
  @IsNumber()
  @Min(0.0001)
  amount!: number;
}
