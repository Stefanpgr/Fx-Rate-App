import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AnalyticsEvent } from '../analytics/analytics.events';
import { CurrentUser, JwtUser } from '../common/decorators/current-user.decorator';
import { Currency } from '../common/enums/currency.enum';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { FxService } from './fx.service';

@ApiTags('fx')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('fx')
export class FxController {
  constructor(
    private readonly fxService: FxService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  @Get('rates')
  @ApiQuery({ name: 'base', enum: Currency, required: false })
  async rates(
    @CurrentUser() user: JwtUser,
    @Query('base') base: Currency = Currency.NGN,
  ) {
    const result = await this.fxService.getSupportedRates(base);
    this.eventEmitter.emit(AnalyticsEvent.Track, {
      userId: user.sub,
      eventType: 'activity',
      action: 'fx.rates',
      metadata: { base },
    });
    return result;
  }
}
