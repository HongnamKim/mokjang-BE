import { CookieOptions } from 'express';
import ms from 'ms';

export const ADMIN_COOKIE = 'adminToken';
export const ADMIN_TOKEN_TYPE = 'admin';
export const ADMIN_TOKEN_EXPIRES = '8h';

// sameSite lax: 다른 사이트에서 보낸 POST 에는 쿠키가 실리지 않는다
const COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/admin',
};

export const ADMIN_COOKIE_OPTIONS: CookieOptions = {
  ...COOKIE_OPTIONS,
  maxAge: ms(ADMIN_TOKEN_EXPIRES),
};

export const ADMIN_CLEAR_COOKIE_OPTIONS = COOKIE_OPTIONS;

export const ADMIN_PAGE_SIZE = 20;
export const ADMIN_MEMBER_LIMIT_MAX = 100_000;
export const ADMIN_REASON_MAX_LENGTH = 200;
