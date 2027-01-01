import { ConfigModule } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { GoogleStrategy } from '../../auth/strategy/google.strategy';
import { KakaoStrategy } from '../../auth/strategy/kakao.strategy';
import { NaverStrategy } from '../../auth/strategy/naver.strategy';
import { setupAdmin } from '../admin.setup';
import { AdminAuthService } from '../service/admin-auth.service';
import { AdminAuthController } from './admin-auth.controller';

const providers = ['google', 'naver', 'kakao'];

describe('AdminAuthController', () => {
  const adminAuthService = { login: jest.fn(), verify: jest.fn() };

  let app: NestExpressApplication;
  let strategies: Record<string, any>;

  beforeAll(async () => {
    const env = Object.fromEntries(
      providers.flatMap((provider) => {
        const key = provider.toUpperCase();
        return [
          [`${key}_CLIENT_ID`, `${provider}-id`],
          [`${key}_CLIENT_SECRET`, `${provider}-secret`],
          [
            `${key}_CALLBACK_URL`,
            `https://api.test/auth/login/${provider}/redirect`,
          ],
        ];
      }),
    );

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => env],
        }),
      ],
      controllers: [AdminAuthController],
      providers: [
        { provide: AdminAuthService, useValue: adminAuthService },
        GoogleStrategy,
        NaverStrategy,
        KakaoStrategy,
      ],
    }).compile();

    strategies = {
      google: moduleRef.get(GoogleStrategy),
      naver: moduleRef.get(NaverStrategy),
      kakao: moduleRef.get(KakaoStrategy),
    };

    app = moduleRef.createNestApplication<NestExpressApplication>();
    setupAdmin(app);
    await app.init();
  });

  beforeEach(() => jest.resetAllMocks());

  afterAll(() => app.close());

  it('로그인 화면에 세 가지 로그인이 있고, 폼 저장과 캐시에 필요한 헤더를 보낸다', async () => {
    const res = await request(app.getHttpServer()).get('/admin/login');

    expect(res.status).toBe(200);
    for (const provider of providers) {
      expect(res.text).toContain(`href="/admin/login/${provider}"`);
    }
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it.each([
    ['get', 'same-site', 'cors'],
    ['post', 'same-site', 'cors'],
    ['post', 'same-site', 'navigate'],
    ['post', 'cross-site', 'navigate'],
  ] as const)(
    '다른 화면에서 보낸 요청은 막는다: %s %s %s',
    async (method, site, mode) => {
      const res = await request(app.getHttpServer())
        [method](method === 'get' ? '/admin/login' : '/admin/logout')
        .set('Sec-Fetch-Site', site)
        .set('Sec-Fetch-Mode', mode);

      expect(res.status).toBe(403);
    },
  );

  it.each([
    ['get', 'cross-site', 200],
    ['get', 'none', 200],
    ['post', 'same-origin', 302],
  ] as const)(
    '링크로 들어오거나 어드민 화면에서 보낸 요청은 받는다: %s %s',
    async (method, site, status) => {
      const res = await request(app.getHttpServer())
        [method](method === 'get' ? '/admin/login' : '/admin/logout')
        .set('Sec-Fetch-Site', site)
        .set('Sec-Fetch-Mode', 'navigate');

      expect(res.status).toBe(status);
    },
  );

  it.each(providers)(
    '%s 로그인은 어드민용 주소로 돌아온다',
    async (provider) => {
      const res = await request(app.getHttpServer()).get(
        `/admin/login/${provider}`,
      );

      expect(res.status).toBe(302);
      expect(
        new URL(res.headers.location).searchParams.get('redirect_uri'),
      ).toBe(`https://api.test/admin/login/${provider}/redirect`);
    },
  );

  describe('소셜 로그인에서 돌아왔을 때', () => {
    // 소셜 서버에 토큰과 프로필을 묻는 부분만 대신한다
    const answerAs = (provider: string, id: string) => {
      const strategy = strategies[provider];
      const exchange = jest
        .spyOn(strategy._oauth2, 'getOAuthAccessToken')
        .mockImplementation((_code: any, _params: any, done: any) =>
          done(null, 'access', 'refresh', {}),
        );
      jest
        .spyOn(strategy, 'userProfile')
        .mockImplementation((_token: any, done: any) =>
          done(null, { provider, id }),
        );
      return exchange;
    };

    it.each(providers)(
      '%s: admin 이면 어드민 쿠키를 준다',
      async (provider) => {
        const exchange = answerAs(provider, 'id-1');
        adminAuthService.login.mockResolvedValue('admin-token');

        const res = await request(app.getHttpServer()).get(
          `/admin/login/${provider}/redirect?code=abc`,
        );

        expect(adminAuthService.login.mock.calls[0][0]).toMatchObject({
          provider,
          providerId: 'id-1',
        });
        expect(exchange.mock.calls[0][1]).toMatchObject({
          redirect_uri: `https://api.test/admin/login/${provider}/redirect`,
        });
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/admin/churches');

        const [cookie] = res.headers['set-cookie'] as unknown as string[];
        expect(cookie).toMatch(/^adminToken=admin-token;/);
        expect(cookie).toContain('Path=/admin');
        expect(cookie).toContain('Max-Age=28800');
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('Secure');
        expect(cookie).toContain('SameSite=Lax');
        expect(cookie).not.toContain('Domain');
      },
    );

    it('admin 이 아니면 쿠키 없이 권한이 없다고 알려준다', async () => {
      answerAs('google', 'id-2');
      adminAuthService.login.mockResolvedValue(null);

      const res = await request(app.getHttpServer()).get(
        '/admin/login/google/redirect?code=abc',
      );

      expect(res.status).toBe(403);
      expect(res.text).toContain('어드민 권한이 없습니다');
      expect(res.text).toContain('href="/admin/login/google"');
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('로그인을 취소하면 로그인 화면으로 돌아간다', async () => {
      const res = await request(app.getHttpServer()).get(
        '/admin/login/google/redirect?error=access_denied',
      );

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin/login');
      expect(adminAuthService.login).not.toHaveBeenCalled();
    });

    it('소셜 서버 오류는 JSON 이 아니라 오류 화면으로 보여준다', async () => {
      jest
        .spyOn(strategies.google._oauth2, 'getOAuthAccessToken')
        .mockImplementation((_code: any, _params: any, done: any) =>
          done(new Error('secret detail')),
        );

      const res = await request(app.getHttpServer()).get(
        '/admin/login/google/redirect?code=abc',
      );

      expect(res.status).toBe(500);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.text).toContain('문제가 생겼습니다');
      expect(res.text).not.toContain('secret detail');
    });
  });

  it('로그아웃하면 쿠키를 지우고 로그인 화면으로 간다', async () => {
    const res = await request(app.getHttpServer()).post('/admin/logout');

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/admin/login');
    const [cookie] = res.headers['set-cookie'] as unknown as string[];
    expect(cookie).toMatch(/^adminToken=;/);
    expect(cookie).toContain('Path=/admin');
    expect(cookie).toContain('Expires=Thu, 01 Jan 1970');
  });
});
