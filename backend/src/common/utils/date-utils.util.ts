import { formatInTimeZone } from 'date-fns-tz';
import { TIME_ZONE } from '../const/time-zone.const';

export class DateUtils {
  static calculateExpiryDate(days: number) {
    return new Date(new Date().getTime() + days * 24 * 60 * 60 * 1000);
  }

  // 서버 시간대와 관계없이 한국 날짜로 비교한다
  static isNewDay(now: Date, lastRequest: Date) {
    if (!lastRequest) {
      return true;
    }
    return this.getSeoulDate(now) > this.getSeoulDate(lastRequest);
  }

  private static getSeoulDate(date: Date) {
    return formatInTimeZone(date, TIME_ZONE.SEOUL, 'yyyy-MM-dd');
  }
}
