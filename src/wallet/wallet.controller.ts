import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, JwtUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { Idempotent } from '../idempotency/idempotent.decorator';
import { IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { ConvertWalletDto } from './dto/convert-wallet.dto';
import { FundWalletDto } from './dto/fund-wallet.dto';
import { TransferWalletDto } from './dto/transfer-wallet.dto';
import { WalletService } from './wallet.service';

@ApiTags('wallet')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('wallet')
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  getWallet(@CurrentUser() user: JwtUser) {
    return this.walletService.getWallet(user.sub);
  }

  @Post('fund')
  @UseInterceptors(IdempotencyInterceptor)
  @Idempotent('wallet.fund')
  fund(
    @CurrentUser() user: JwtUser,
    @Body() dto: FundWalletDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.walletService.fundWallet(user.sub, dto, idempotencyKey);
  }

  @Post('convert')
  @UseInterceptors(IdempotencyInterceptor)
  @Idempotent('wallet.convert')
  convert(
    @CurrentUser() user: JwtUser,
    @Body() dto: ConvertWalletDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.walletService.convert(user.sub, dto, false, idempotencyKey);
  }

  @Post('trade')
  @UseInterceptors(IdempotencyInterceptor)
  @Idempotent('wallet.trade')
  trade(
    @CurrentUser() user: JwtUser,
    @Body() dto: ConvertWalletDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.walletService.convert(user.sub, dto, true, idempotencyKey);
  }

  @Post('transfer')
  @UseInterceptors(IdempotencyInterceptor)
  @Idempotent('wallet.transfer')
  transfer(
    @CurrentUser() user: JwtUser,
    @Body() dto: TransferWalletDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.walletService.transfer(user.sub, dto, idempotencyKey);
  }
}
