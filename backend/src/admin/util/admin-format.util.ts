import { formatInTimeZone } from 'date-fns-tz';
import { TIME_ZONE } from '../../common/const/time-zone.const';

// 주소와 폼에서 온 값. 같은 이름을 여러 번 보내면 배열이 되므로 문자열만 쓴다
export const toText = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';

export const toPage = (value: unknown) =>
  Math.max(1, Number.parseInt(toText(value), 10) || 1);

export const toHref = (
  path: string,
  query: Record<string, string | number | undefined>,
) => {
  const search = Object.entries(query)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${encodeURIComponent(value!)}`)
    .join('&');

  return search ? `${path}?${search}` : path;
};

export const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

export const formatNumber = (value: number) => value.toLocaleString('ko-KR');

export const formatPhone = (value: string) =>
  value.replace(/^(02|\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');

export const formatDate = (date: Date) =>
  formatInTimeZone(date, TIME_ZONE.SEOUL, 'yyyy-MM-dd');

export const formatDateTime = (date: Date) =>
  formatInTimeZone(date, TIME_ZONE.SEOUL, 'yyyy-MM-dd HH:mm');
