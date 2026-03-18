import { TrackParams } from './analytics.service';

export const AnalyticsEvent = {
  Track: 'analytics.track',
} as const;

export type AnalyticsTrackEvent = TrackParams;
