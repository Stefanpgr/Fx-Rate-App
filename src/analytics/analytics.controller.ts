import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser, JwtUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums/role.enum';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AnalyticsService } from './analytics.service';

@ApiTags('analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('activity')
  @ApiQuery({ name: 'limit', required: false, example: 50 })
  getActivity(@CurrentUser() user: JwtUser, @Query('limit') limit?: number) {
    return this.analyticsService.getUserActivity(user.sub, Number(limit ?? 50));
  }

  @Get('trades')
  getTradesSummary() {
    return this.analyticsService.getTradeAnalytics();
  }
}
