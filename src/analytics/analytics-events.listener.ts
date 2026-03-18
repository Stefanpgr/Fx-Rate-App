import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  AnalyticsEvent,
  AnalyticsTrackEvent,
} from './analytics.events';
import { AnalyticsService } from './analytics.service';

@Injectable()
export class AnalyticsEventsListener {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @OnEvent(AnalyticsEvent.Track, { async: true })
  async handleTrackEvent(payload: AnalyticsTrackEvent): Promise<void> {
    await this.analyticsService.track(payload);
  }
}
