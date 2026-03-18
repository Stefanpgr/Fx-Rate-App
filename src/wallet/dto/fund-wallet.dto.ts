import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNumber, Min } from 'class-validator';
import { Currency } from '../../common/enums/currency.enum';

export class FundWalletDto {
  @ApiProperty({ enum: Currency, example: Currency.NGN })
  @IsEnum(Currency)
  currency!: Currency;

  @ApiProperty({ example: 1000 })
  @IsNumber()
  @Min(0.0001)
  amount!: number;
}
