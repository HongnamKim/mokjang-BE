import { Response } from 'supertest';
import { AuthType } from '../../src/auth/const/enum/auth-type.enum';
import { ENV_VARIABLE_KEY } from '../../src/common/const/env.const';
import { TestContext } from './app';

interface TokenOptions {
  // 기본값: 앱(TokenService)과 같은 토큰 종류별 env 만료 시간
  expiresIn?: string | number;
}

const EXPIRES_ENV_KEY = {
  [AuthType.TEMP]: ENV_VARIABLE_KEY.JWT_EXPIRES_TEMP,
  [AuthType.ACCESS]: ENV_VARIABLE_KEY.JWT_EXPIRES_ACCESS,
  [AuthType.REFRESH]: ENV_VARIABLE_KEY.JWT_EXPIRES_REFRESH,
};

const COOKIE_ENV_KEY = {
  [AuthType.TEMP]: ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY,
  [AuthType.ACCESS]: ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY,
  [AuthType.REFRESH]: ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY,
};

// TokenService.signToken 과 같은 payload 를 전역 JWT_SECRET(JwtModule)으로 서명한다
export function signToken(
  ctx: TestContext,
  id: number,
  type: AuthType,
  opts: TokenOptions = {},
): string {
  return ctx.jwt.sign(
    { id, type },
    { expiresIn: opts.expiresIn ?? process.env[EXPIRES_ENV_KEY[type]] },
  );
}

// 가드(src/auth/guard/jwt.guard.ts)는 쿠키 값을 그대로 검증하므로 서명한 JWT 를 그대로 넣는다
function tokenCookie(
  ctx: TestContext,
  id: number,
  type: AuthType,
  opts?: TokenOptions,
): string {
  return `${process.env[COOKIE_ENV_KEY[type]]}=${signToken(ctx, id, type, opts)}`;
}

export function accessCookie(
  ctx: TestContext,
  userId: number,
  opts?: TokenOptions,
): string {
  return tokenCookie(ctx, userId, AuthType.ACCESS, opts);
}

export function tempCookie(
  ctx: TestContext,
  tempUserId: number,
  opts?: TokenOptions,
): string {
  return tokenCookie(ctx, tempUserId, AuthType.TEMP, opts);
}

export function refreshCookie(
  ctx: TestContext,
  userId: number,
  opts?: TokenOptions,
): string {
  return tokenCookie(ctx, userId, AuthType.REFRESH, opts);
}

type SetCookie = { value: string; attributes: Record<string, string | true> };

// Set-Cookie 헤더를 쿠키 이름별로 정리한다. 속성 이름은 소문자(path, httponly, samesite, expires, max-age …),
// 값이 없는 속성(HttpOnly, Secure)은 true. 같은 이름이 여러 번 오면 마지막 값.
export function parseSetCookies(res: Response): Record<string, SetCookie> {
  // @types/superagent 는 string 으로 정의하지만 Node 에서 set-cookie 는 배열이다
  const headers = (res.headers['set-cookie'] ?? []) as unknown as string[];
  const cookies: Record<string, SetCookie> = {};

  for (const header of headers) {
    const [pair, ...parts] = header.split(';').map((part) => part.trim());
    const eq = pair.indexOf('=');
    const attributes: Record<string, string | true> = {};
    for (const part of parts) {
      const attrEq = part.indexOf('=');
      if (attrEq === -1) {
        attributes[part.toLowerCase()] = true;
      } else {
        attributes[part.slice(0, attrEq).toLowerCase()] = part.slice(
          attrEq + 1,
        );
      }
    }
    cookies[pair.slice(0, eq)] = { value: pair.slice(eq + 1), attributes };
  }

  return cookies;
}
