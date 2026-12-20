// supertest 요청 도우미.
// - Nest 는 boolean·문자열 반환값을 text 로 보낸다 → res.text 로 단언한다(res.body 는 비어 있을 수 있음).
// - 쿠키 단언은 tokens.ts 의 parseSetCookies 를 쓴다. 속성 키는 소문자다(httponly, max-age, samesite, secure, path, expires, domain).
import request, { Response } from 'supertest';
import { TestContext } from './app';
import { accessCookie } from './tokens';

export interface RequestOptions {
  // 이 userId 의 access 토큰 쿠키를 붙인다
  as?: number;
  // "<이름>=<값>" 형식 쿠키
  cookies?: string[];
  headers?: Record<string, string>;
  query?: Record<string, string>;
}

type Method = 'get' | 'post' | 'patch' | 'delete';

export function http(ctx: TestContext) {
  const send = (
    method: Method,
    path: string,
    body: unknown,
    opts: RequestOptions = {},
  ): Promise<Response> => {
    const req = request(ctx.baseUrl)[method](path);

    const cookies = opts.as === undefined ? [] : [accessCookie(ctx, opts.as)];
    cookies.push(...(opts.cookies ?? []));
    if (cookies.length > 0) req.set('Cookie', cookies.join('; '));
    if (opts.headers) req.set(opts.headers);
    if (opts.query) req.query(opts.query);
    if (body !== undefined) req.send(body as object);

    return req;
  };

  return {
    get: (path: string, opts?: RequestOptions) =>
      send('get', path, undefined, opts),
    post: (path: string, body?: unknown, opts?: RequestOptions) =>
      send('post', path, body, opts),
    patch: (path: string, body?: unknown, opts?: RequestOptions) =>
      send('patch', path, body, opts),
    delete: (path: string, body?: unknown, opts?: RequestOptions) =>
      send('delete', path, body, opts),
  };
}
