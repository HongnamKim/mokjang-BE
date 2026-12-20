/**
 * auth 도메인 소셜 로그인: 콜백(google·naver·kakao) 처리와 로그인 시작 라우트.
 * 콜백은 OAuth 공급자 왕복 없이 가짜 가드(x-test-oauth-user 헤더)로, 시작 라우트는 실제 가드로 검증한다.
 * (테스트 로그인·모바일 로그인·토큰 재발급·로그아웃은 login.e2e-spec.ts 담당)
 */
import { useTestApp } from '../../support/app';
import { eventually } from '../../support/eventually';
import { createUser } from '../../support/fixtures';
import { http } from '../../support/http';
import { parseSetCookies } from '../../support/tokens';
import { AuthType } from '../../../src/auth/const/enum/auth-type.enum';
import { AuthException } from '../../../src/auth/const/exception/auth.exception';
import { SsoEnum } from '../../../src/auth/const/enum/sso.enum';
import { TempUserModel } from '../../../src/auth/entity/temp-user.entity';
import { ENV_VARIABLE_KEY } from '../../../src/common/const/env.const';

const env = (key: string) => process.env[key] as string;

const CLIENT_URL = `${env(ENV_VARIABLE_KEY.PROTOCOL)}://${env(ENV_VARIABLE_KEY.CLIENT_HOST)}:${env(ENV_VARIABLE_KEY.CLIENT_PORT)}`;

/**
 * GET /auth/login/{google|naver|kakao}/redirect  (콜백, 가짜 OAuth 가드)
 *
 * [접근 정책] AuthGuard(공급자) — 이 describe 에서는 가짜 가드로 대체하고, 헤더 x-test-oauth-user(JSON { provider, providerId })를 req.user 로 넣는다
 * [입력 검증] req.user 가 없으면 @OAuthUser 가 500 LOGIN_ERROR
 * [비즈니스 정책]
 * - 기존 회원: 기존 쿠키를 지우고 access·refresh 쿠키를 발급한 뒤 클라이언트 홈(`PROTOCOL://CLIENT_HOST:CLIENT_PORT`)으로 302
 * - 신규: TempUser 를 만들고 임시 쿠키를 발급한 뒤 클라이언트 `/register` 로 302
 * - 세 콜백 모두 @Res() 로 핸들러 안에서 직접 리다이렉트(res.redirect)하므로 응답이 나간 뒤에 TransactionInterceptor 가 커밋한다.
 *   그래서 응답 직후의 DB 읽기는 eventually 로 기다린다
 * [확인 필요] OAuth 콜백은 @Res()로 직접 리다이렉트해 커밋 전에 응답이 나간다 (커밋 실패 시 존재하지 않는 TempUser를 가리키는 임시 쿠키)
 *
 * [근거] src/auth/controller/auth.controller.ts(redirectGoogle·Naver·Kakao), src/auth/decorator/oauth.decorator.ts,
 *   src/auth/helper/auth-cookie.helper.ts(handleLoginResult·createRedirectURL)
 */
describe('OAuth 콜백 (가짜 가드)', () => {
  const getCtx = useTestApp({ fakeOAuth: true });

  const callback = (provider: string, oauthUser?: object) =>
    http(getCtx()).get(`/auth/login/${provider}/redirect`, {
      headers: oauthUser
        ? { 'x-test-oauth-user': JSON.stringify(oauthUser) }
        : undefined,
    });

  // 검증: 가입된 회원이 어느 공급자로 돌아오든 홈으로 리다이렉트되며 로그인 쿠키를 받는다
  // 준비: 공급자(google·naver·kakao)별로 같은 provider 값을 가진 회원 1명
  // 기대: 302, Location = 클라이언트 홈 URL, access·refresh 쿠키(디코드 id = user.id), 임시 쿠키는 삭제 형태
  it.each(Object.values(SsoEnum))(
    '기존 회원 %s → 302 홈, access·refresh 쿠키',
    async (provider) => {
      const user = await createUser(getCtx().dataSource, { provider });

      const res = await callback(provider, {
        provider,
        providerId: user.providerId,
      });

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(CLIENT_URL);
      const cookies = parseSetCookies(res);
      const decode = (token: string) => getCtx().jwt.verify(token);
      expect(
        decode(cookies[env(ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY)].value),
      ).toMatchObject({ id: user.id, type: AuthType.ACCESS });
      expect(
        decode(cookies[env(ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY)].value),
      ).toMatchObject({ id: user.id, type: AuthType.REFRESH });
      expect(cookies[env(ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY)].value).toBe('');
    },
  );

  // 검증: 가입하지 않은 계정은 가입 화면(/register)으로 보내고 임시 쿠키를 준다
  // 준비: 회원 없음, kakao 신규 계정
  // 기대: 302, Location = 클라이언트 홈 URL + '/register', 임시 쿠키(디코드 id = TempUser.id, type TEMP),
  //   TempUser 1행(응답이 커밋 전에 나가므로 eventually)
  it('신규 kakao → 302 /register, 임시 쿠키, TempUser 생성', async () => {
    const res = await callback('kakao', {
      provider: 'kakao',
      providerId: 'new-provider',
    });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${CLIENT_URL}/register`);
    const rows = await eventually(async () => {
      const found = await getCtx()
        .dataSource.getRepository(TempUserModel)
        .find();
      expect(found).toHaveLength(1);
      return found;
    });
    expect(rows[0]).toMatchObject({
      provider: 'kakao',
      providerId: 'new-provider',
    });
    const cookies = parseSetCookies(res);
    expect(
      getCtx().jwt.verify(
        cookies[env(ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY)].value,
      ),
    ).toMatchObject({ id: rows[0].id, type: AuthType.TEMP });
  });

  // 검증: OAuth 인증 결과(req.user)가 없으면 로그인 실패로 막힌다
  // 준비: x-test-oauth-user 헤더 없이 요청
  // 기대: 500 LOGIN_ERROR, TempUser 0행
  it('OAuth 사용자 정보 없음 → 500 LOGIN_ERROR', async () => {
    const res = await callback('kakao');

    expect(res.status).toBe(500);
    expect(res.body.message).toBe(AuthException.LOGIN_ERROR);
    expect(await getCtx().dataSource.getRepository(TempUserModel).count()).toBe(
      0,
    );
  });
});

/**
 * GET /auth/login/google  (로그인 시작, 실제 OAuth 가드)
 *
 * [접근 정책] AuthGuard('google') — 가짜 없이 실제 passport 전략을 쓴다
 * [입력 검증] 없음
 * [비즈니스 정책] 가드가 구글 인증 화면으로 리다이렉트한다. passport 가 응답을 직접 만들므로 외부 네트워크 호출은 일어나지 않는다
 *
 * [근거] src/auth/decorator/oauth.decorator.ts(OAuthLogin), src/auth/strategy/google.strategy.ts
 */
describe('OAuth 로그인 시작 (실제 가드)', () => {
  const getCtx = useTestApp();

  // 검증: 구글 로그인 시작 요청은 구글 계정 화면으로 보낸다
  // 준비: 가드 대체 없이 요청
  // 기대: 302, Location 호스트 accounts.google.com
  it('GET /auth/login/google → 302 accounts.google.com', async () => {
    const res = await http(getCtx()).get('/auth/login/google');

    expect(res.status).toBe(302);
    expect(new URL(res.headers.location).host).toBe('accounts.google.com');
  });
});
