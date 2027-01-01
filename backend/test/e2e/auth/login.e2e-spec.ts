/**
 * auth 도메인 로그인·토큰: 개발용 테스트 로그인, 모바일 로그인, 쿠키 확인, 토큰 재발급(rotate), 로그아웃.
 * 접근 정책 표(refresh·access 가드)와 각 엔드포인트의 입력 검증·비즈니스 정책을 현재 동작 그대로 고정한다.
 * (소셜 로그인 시작·콜백은 oauth.e2e-spec.ts, 가입 흐름은 sign-up.e2e-spec.ts 담당)
 */
import { randomUUID } from 'crypto';
import { useTestApp } from '../../support/app';
import { asProduction } from '../../support/as-production';
import { describeAccessPolicy } from '../../support/access-policy';
import { createUser, withdrawUser } from '../../support/fixtures';
import { http } from '../../support/http';
import {
  accessCookie,
  parseSetCookies,
  refreshCookie,
} from '../../support/tokens';
import { AuthType } from '../../../src/auth/const/enum/auth-type.enum';
import { AuthException } from '../../../src/auth/const/exception/auth.exception';
import { TempUserModel } from '../../../src/auth/entity/temp-user.entity';
import { ENV_VARIABLE_KEY } from '../../../src/common/const/env.const';
import { DeviceModel } from '../../../src/notification/entity/device.entity';
import {
  IDEVICE_DOMAIN_SERVICE,
  IDeviceDomainService,
} from '../../../src/notification/notification-domain/interface/device-domain.service.interface';

const getCtx = useTestApp();

const env = (key: string) => process.env[key] as string;

const tempUsers = () => getCtx().dataSource.getRepository(TempUserModel);
const devices = () => getCtx().dataSource.getRepository(DeviceModel);

// 토큰을 앱 비밀키로 검증하고 payload 를 꺼낸다
const decode = (token: string) =>
  getCtx().jwt.verify(token) as { id: number; type: AuthType };

// 삭제 쿠키(clearCookie)는 값이 비고 만료 시각이 1970 년이다
const EXPIRED_AT = 'Thu, 01 Jan 1970';

// 디바이스 한 행 (soft delete 확인을 위해 withDeleted 로 조회한다)
const createDevice = (userId: number, deviceId: string) =>
  devices().save({
    userId,
    deviceId,
    token: `fcm-${deviceId}`,
    platform: 'android',
    isActive: true,
  });
const findDevice = (id: number) =>
  devices().findOneOrFail({ where: { id }, withDeleted: true });

/**
 * 로그인·토큰 엔드포인트 접근 정책
 *
 * [접근 정책]
 * - POST /auth/token/rotate: RefreshTokenGuard — refresh 쿠키의 JWT 가 있고 유효하며 type 이 REFRESH 여야 한다
 * - POST /auth/logout: AccessTokenGuard — access 쿠키의 JWT 가 있고 유효하며 type 이 ACCESS 여야 한다
 *   (두 엔드포인트 모두 UserGuard 가 없어 사용자 존재 여부는 가드에서 확인하지 않는다)
 *
 * [근거] src/auth/controller/auth.controller.ts, src/auth/guard/jwt.guard.ts
 */
describeAccessPolicy('auth 로그인·토큰 접근 정책', getCtx, [
  {
    method: 'post',
    path: '/auth/token/rotate',
    guards: ['refresh'],
    note: 'access 토큰 재발급은 refresh 토큰 필요',
  },
  {
    method: 'post',
    path: '/auth/logout',
    guards: ['access'],
    body: {},
    note: '로그아웃은 access 토큰 필요',
  },
]);

/**
 * POST /auth/test/sign-in?provider&providerId&loginOption  (개발용)
 *
 * [접근 정책] 가드 없음 — 인증 없이 아무 계정으로 로그인할 수 있는 개발용 엔드포인트다. 운영(NODE_ENV=production)에서는 404
 * [입력 검증] provider·providerId 는 query 로 받으며 둘 중 하나라도 비면 loginUser 가 400(MISSING_OAUTH_DATA).
 *   loginOption 은 기본 'test', 'mobile' 외의 값은 400(INVALID_LOGIN_OPTION)
 * [비즈니스 정책]
 * - 기존 회원: 먼저 access·refresh·임시 쿠키를 모두 지운 뒤 access·refresh 쿠키를 발급하고 본문 'login success'
 * - 미가입: TempUser 를 만들고 임시(temporal) 쿠키를 발급
 * - loginOption=mobile: 쿠키 없이 토큰을 본문 JSON 으로 돌려준다
 * - 로그인 처리 전에 loginOption 을 검사하므로, 잘못된 옵션이면 400 이고 TempUser 를 만들지 않는다
 *
 * [근거] src/auth/controller/auth.controller.ts(loginTestAuth), src/auth/service/auth.service.ts(loginUser),
 *   src/auth/helper/auth-cookie.helper.ts, src/auth/const/enum/login-option.enum.ts
 */
describe('POST /auth/test/sign-in', () => {
  const signIn = (query: Record<string, string>) =>
    http(getCtx()).post('/auth/test/sign-in', undefined, { query });

  // 검증: 운영에서는 없는 주소로 응답하고 로그인시키지 않는다
  // 준비: 회원 1명, NODE_ENV=production
  // 기대: loginOption test·mobile 모두 404, 쿠키 없음
  it.each(['test', 'mobile'])(
    '운영 환경, loginOption %s → 404, 쿠키 없음',
    async (loginOption) => {
      const user = await createUser(getCtx().dataSource);

      const res = await asProduction(() =>
        signIn({
          provider: user.provider,
          providerId: user.providerId,
          loginOption,
        }),
      );

      expect(res.status).toBe(404);
      expect(res.body).not.toHaveProperty('accessToken');
      expect(parseSetCookies(res)).toEqual({});
    },
  );

  // 검증: 가입된 회원이 provider·providerId 로 로그인하면 access·refresh 쿠키가 발급된다
  // 준비: 회원 1명
  // 기대: 201, 본문 'login success', access·refresh 쿠키 값이 user.id 의 해당 타입 토큰, 임시 쿠키는 삭제 형태
  it('기존 회원 → 201 login success, access·refresh 쿠키 발급', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await signIn({
      provider: user.provider,
      providerId: user.providerId,
    });

    expect(res.status).toBe(201);
    expect(res.text).toBe('login success');
    const cookies = parseSetCookies(res);
    const access = decode(
      cookies[env(ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY)].value,
    );
    const refresh = decode(
      cookies[env(ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY)].value,
    );
    expect(access).toMatchObject({ id: user.id, type: AuthType.ACCESS });
    expect(refresh).toMatchObject({ id: user.id, type: AuthType.REFRESH });
    expect(cookies[env(ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY)].value).toBe('');
  });

  // 검증: 가입하지 않은 계정이면 TempUser 가 만들어지고 임시 쿠키가 발급된다
  // 준비: 회원·TempUser 없음
  // 기대: 201, 본문 'login success', 임시 쿠키 값이 TempUser.id 의 TEMP 토큰, access·refresh 쿠키는 삭제 형태, TempUser 1행(provider·providerId 일치)
  it('미가입 → 201, TempUser 생성·임시 쿠키 발급', async () => {
    const res = await signIn({ provider: 'kakao', providerId: 'new-provider' });

    expect(res.status).toBe(201);
    expect(res.text).toBe('login success');
    const rows = await tempUsers().find();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      provider: 'kakao',
      providerId: 'new-provider',
    });
    const cookies = parseSetCookies(res);
    expect(
      decode(cookies[env(ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY)].value),
    ).toMatchObject({ id: rows[0].id, type: AuthType.TEMP });
    expect(cookies[env(ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY)].value).toBe('');
    expect(cookies[env(ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY)].value).toBe('');
  });

  // 검증: loginOption=mobile 이면 토큰을 쿠키가 아닌 본문으로 돌려준다
  // 준비: 회원 1명
  // 기대: 201, 본문 { accessToken, refreshToken }(user.id 의 ACCESS·REFRESH), Set-Cookie 헤더 없음
  it('loginOption=mobile → 본문 JSON 토큰, Set-Cookie 없음', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await signIn({
      provider: user.provider,
      providerId: user.providerId,
      loginOption: 'mobile',
    });

    expect(res.status).toBe(201);
    expect(decode(res.body.accessToken)).toMatchObject({
      id: user.id,
      type: AuthType.ACCESS,
    });
    expect(decode(res.body.refreshToken)).toMatchObject({
      id: user.id,
      type: AuthType.REFRESH,
    });
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  // 검증: 허용되지 않은 loginOption 은 로그인 처리 전에 400 으로 막힌다
  // 준비: 미가입 계정, loginOption=wrong
  // 기대: 400 INVALID_LOGIN_OPTION, TempUser 0행
  it('loginOption=wrong → 400 INVALID_LOGIN_OPTION, TempUser 생성 안 됨', async () => {
    const res = await signIn({
      provider: 'kakao',
      providerId: 'new-provider',
      loginOption: 'wrong',
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(AuthException.INVALID_LOGIN_OPTION);
    expect(await tempUsers().count()).toBe(0);
  });

  // 검증: provider·providerId 가 없으면 로그인 처리 전에 막힌다
  // 준비: query 없이 요청
  // 기대: 400 MISSING_OAUTH_DATA, TempUser 0행
  it('provider·providerId 없음 → 400 MISSING_OAUTH_DATA', async () => {
    const res = await signIn({});

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(AuthException.MISSING_OAUTH_DATA);
    expect(await tempUsers().count()).toBe(0);
  });
});

/**
 * POST /auth/mobile-login  body { provider, token }
 *
 * [접근 정책] 가드 없음
 * [입력 검증] provider 는 SsoEnum 값, token 은 빈 문자열이 아닌 문자열, 정의되지 않은 필드 거부
 * [비즈니스 정책]
 * - 앱이 보낸 소셜 토큰을 제공사에 확인해 얻은 회원 번호(providerId)로만 로그인한다. 클라이언트가 providerId 를 직접 보낼 수 없다
 * - 기존 회원: access·refresh 토큰을 본문 JSON 으로 돌려주며 쿠키는 쓰지 않는다
 * - 미가입: 본문 { temporal } 토큰을 돌려주고 TempUser 를 만든다. 같은 계정으로 다시 요청하면 기존 TempUser 를 재사용한다(1행 유지)
 * - 제공사가 토큰을 거부하면 401 TOKEN_INVALID, 로그인·TempUser 생성 없음
 * - 제공사 응답은 카카오 하나로만 흉내 낸다. 제공사별 확인 방식은 social-token.service.spec.ts 가 다룬다
 *
 * [근거] src/auth/controller/auth.controller.ts(mobileLoginAuth), src/auth/dto/mobile-login.dto.ts,
 *   src/auth/service/social-token.service.ts(verify), src/auth/service/auth.service.ts(loginUser·handleNewUser)
 */
describe('POST /auth/mobile-login', () => {
  const KAKAO_ID = 12345;
  let fetchMock: jest.SpyInstance;

  // 실제 카카오로 요청이 나가지 않도록 항상 가짜 응답을 준다 (기본값: 우리 앱에서 발급된 유효한 토큰)
  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () =>
      Response.json({
        id: KAKAO_ID,
        app_id: Number(env(ENV_VARIABLE_KEY.KAKAO_APP_ID)),
      }),
    );
  });
  afterEach(() => fetchMock.mockRestore());

  const login = (body: object) =>
    http(getCtx()).post('/auth/mobile-login', body);

  // 검증: 가입된 회원은 토큰 2개를 본문으로 받고, 앱이 보낸 토큰이 카카오 확인에 쓰인다
  // 준비: 카카오 회원 번호가 KAKAO_ID 인 회원 1명
  // 기대: 201, 본문 { accessToken, refreshToken }(디코드 id = user.id, type ACCESS·REFRESH), Set-Cookie 없음,
  //   카카오 요청 1회(Authorization: Bearer 앱이 보낸 토큰)
  it('기존 회원 → 201 { accessToken, refreshToken }, Set-Cookie 없음', async () => {
    const user = await createUser(getCtx().dataSource, {
      provider: 'kakao',
      providerId: String(KAKAO_ID),
    });

    const res = await login({ provider: 'kakao', token: 'kakao-token' });

    expect(res.status).toBe(201);
    expect(decode(res.body.accessToken)).toMatchObject({
      id: user.id,
      type: AuthType.ACCESS,
    });
    expect(decode(res.body.refreshToken)).toMatchObject({
      id: user.id,
      type: AuthType.REFRESH,
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: 'Bearer kakao-token',
    });
  });

  // 검증: 가입하지 않은 계정은 임시 토큰과 TempUser 를 받고, 반복 요청해도 TempUser 는 늘지 않는다
  // 준비: 회원·TempUser 없음, 같은 body 를 두 번 요청
  // 기대: 두 번 모두 201 { temporal }(디코드 type TEMP, id = TempUser.id), TempUser 1행(카카오가 준 회원 번호)
  it('미가입 → { temporal }, 같은 요청 반복해도 TempUser 1행', async () => {
    const body = { provider: 'kakao', token: 'kakao-token' };

    const first = await login(body);
    const second = await login(body);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const rows = await tempUsers().find();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      provider: 'kakao',
      providerId: String(KAKAO_ID),
    });
    for (const res of [first, second]) {
      expect(decode(res.body.temporal)).toMatchObject({
        id: rows[0].id,
        type: AuthType.TEMP,
      });
    }
  });

  // 검증: 카카오가 거부한 토큰으로는 로그인할 수 없다
  // 준비: 카카오 회원 1명, 카카오 응답 401
  // 기대: 401 TOKEN_INVALID, 본문에 토큰 없음, TempUser 0행
  it('제공사가 거부한 토큰 → 401 TOKEN_INVALID', async () => {
    await createUser(getCtx().dataSource, {
      provider: 'kakao',
      providerId: String(KAKAO_ID),
    });
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }));

    const res = await login({ provider: 'kakao', token: 'bad-token' });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe(AuthException.TOKEN_INVALID);
    expect(res.body).not.toHaveProperty('accessToken');
    expect(await tempUsers().count()).toBe(0);
  });

  // 검증: 형식이 맞지 않는 요청은 카카오에 확인하기 전에 막힌다
  // 준비: provider 누락, SsoEnum 에 없는 provider, 빈 token, 예전 방식(providerId 직접 전송), 올바른 요청에 providerId 추가
  // 기대: 400, 카카오 요청 0회, TempUser 0행
  it.each([
    ['provider 누락', { token: 'kakao-token' }],
    ['없는 provider', { provider: 'facebook', token: 'kakao-token' }],
    ["token ''", { provider: 'kakao', token: '' }],
    ['예전 방식 providerId', { provider: 'kakao', providerId: 'p-1' }],
    [
      'token 과 providerId 함께',
      { provider: 'kakao', token: 'kakao-token', providerId: 'p-1' },
    ],
  ])('%s → 400', async (_title, body) => {
    const res = await login(body);

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await tempUsers().count()).toBe(0);
  });
});

/**
 * GET /auth/cookie-test  (개발용)
 *
 * [접근 정책] 가드 없음
 * [입력 검증] 없음
 * [비즈니스 정책] 요청에 실린 쿠키를 파싱한 객체를 그대로 돌려준다
 *
 * [근거] src/auth/controller/auth.controller.ts(cookieTest), src/app.setup.ts(cookie-parser)
 */
describe('GET /auth/cookie-test', () => {
  // 검증: 보낸 쿠키가 그대로 본문으로 돌아온다
  // 준비: 쿠키 a=1
  // 기대: 200, 본문 { a: '1' }
  it('쿠키 a=1 → 200 { a: "1" }', async () => {
    const res = await http(getCtx()).get('/auth/cookie-test', {
      cookies: ['a=1'],
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ a: '1' });
  });
});

/**
 * POST /auth/token/rotate
 *
 * [접근 정책] RefreshTokenGuard (위 접근 정책 표)
 * [입력 검증] 없음
 * [비즈니스 정책]
 * - refresh 토큰의 id 로 새 access 토큰만 발급해 access 쿠키로 내려준다. refresh 쿠키는 다시 발급하지 않는다
 * - 탈퇴해 행이 없는 사용자면 401(AuthException.USER_NOT_FOUND). 404 가 아닌 것은 앱이 401·403 에서만 로그아웃하기 때문이다
 *
 * [근거] src/auth/controller/auth.controller.ts(rotateToken), src/auth/service/auth.service.ts(rotateToken), src/auth/service/token.service.ts(rotateToken),
 *   src/auth/helper/auth-cookie.helper.ts(setTokenCookie)
 */
describe('POST /auth/token/rotate', () => {
  const rotate = (userId: number) =>
    http(getCtx()).post('/auth/token/rotate', undefined, {
      cookies: [refreshCookie(getCtx(), userId)],
    });

  // 검증: 유효한 refresh 쿠키로 access 쿠키만 새로 발급된다
  // 준비: 회원 1명, 그 회원의 refresh 쿠키
  // 기대: 201 'refresh access_token success', access 쿠키(디코드 id = user.id, type ACCESS), refresh 쿠키 없음
  it('refresh 쿠키 → 201, 새 access 쿠키만 발급', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await rotate(user.id);

    expect(res.status).toBe(201);
    expect(res.text).toBe('refresh access_token success');
    const cookies = parseSetCookies(res);
    expect(
      decode(cookies[env(ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY)].value),
    ).toMatchObject({ id: user.id, type: AuthType.ACCESS });
    expect(cookies[env(ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY)]).toBeUndefined();
  });

  // 검증: 탈퇴한 사용자는 만료 전 refresh 토큰으로도 access 토큰을 받지 못한다
  // 준비: 탈퇴한 회원의 refresh 쿠키
  // 기대: 401 AuthException.USER_NOT_FOUND, 쿠키 없음
  it('탈퇴한 사용자의 refresh 토큰 → 401 USER_NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);
    await withdrawUser(getCtx().dataSource, user);

    const res = await rotate(user.id);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe(AuthException.USER_NOT_FOUND);
    expect(parseSetCookies(res)).toEqual({});
  });
});

/**
 * POST /auth/logout  body { deviceId? }
 *
 * [접근 정책] AccessTokenGuard (위 접근 정책 표)
 * [입력 검증] deviceId 는 생략 가능하지만 값이 있으면 UUID 여야 한다(null 도 거부)
 * [비즈니스 정책]
 * - 토큰의 사용자를 조회하고(없으면 404), 항상 access·refresh·임시 쿠키 3개를 삭제(만료 시각 1970 년)한다
 * - deviceId 가 있으면 그 사용자·디바이스의 DeviceModel 을 soft delete 한 뒤 응답한다. 삭제가 실패하면 로그아웃도 실패한다(500)
 *
 * [근거] src/auth/controller/auth.controller.ts(logOut), src/auth/dto/logout.dto.ts,
 *   src/auth/service/auth.service.ts(logoutUser), src/notification/notification-domain/service/device-domain.service.ts(deleteDeviceToken),
 *   src/user/user-domain/service/user-domain.service.ts(findUserById)
 */
describe('POST /auth/logout', () => {
  const logout = (userId: number, body?: object) =>
    http(getCtx()).post('/auth/logout', body, {
      cookies: [accessCookie(getCtx(), userId)],
    });

  // 검증: body 없이 로그아웃하면 쿠키 3개가 삭제된다
  // 준비: 회원 1명
  // 기대: 201 'logout success', access·refresh·임시 쿠키 모두 값 '' 이고 expires 가 1970 년
  it('body 없음 → 201 logout success, 쿠키 3개 삭제', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await logout(user.id);

    expect(res.status).toBe(201);
    expect(res.text).toBe('logout success');
    const cookies = parseSetCookies(res);
    for (const key of [
      ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY,
      ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY,
      ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY,
    ]) {
      const cookie = cookies[env(key)];
      expect(cookie.value).toBe('');
      expect(cookie.attributes.expires).toContain(EXPIRED_AT);
    }
  });

  // 검증: deviceId 를 주면 그 사용자의 해당 디바이스만 soft delete 된다
  // 준비: 회원 1명의 디바이스 2개(대상·다른 deviceId), 다른 회원의 같은 deviceId 디바이스 1개
  // 기대: 201, 응답 직후 대상 디바이스 deletedAt 설정, 나머지 2개는 deletedAt null
  it('deviceId 지정 → 해당 사용자·디바이스만 soft delete', async () => {
    const ctx = getCtx();
    const user = await createUser(ctx.dataSource);
    const other = await createUser(ctx.dataSource);
    const deviceId = randomUUID();
    const target = await createDevice(user.id, deviceId);
    const sameUserOtherDevice = await createDevice(user.id, randomUUID());
    const otherUserSameDeviceId = await createDevice(other.id, deviceId);

    const res = await logout(user.id, { deviceId });

    expect(res.status).toBe(201);
    expect((await findDevice(target.id)).deletedAt).not.toBeNull();
    expect((await findDevice(sameUserOtherDevice.id)).deletedAt).toBeNull();
    expect((await findDevice(otherUserSameDeviceId.id)).deletedAt).toBeNull();
  });

  // 검증: 디바이스 삭제가 실패하면 로그아웃이 성공한 것처럼 응답하지 않는다
  // 준비: 회원 1명, 디바이스 삭제가 한 번 실패하도록 설정
  // 기대: 500, 쿠키 삭제 없음
  it('디바이스 삭제 실패 → 500', async () => {
    const ctx = getCtx();
    const user = await createUser(ctx.dataSource);
    const deleteDeviceToken = jest
      .spyOn(
        ctx.moduleRef.get<IDeviceDomainService>(IDEVICE_DOMAIN_SERVICE, {
          strict: false,
        }),
        'deleteDeviceToken',
      )
      .mockRejectedValueOnce(new Error('삭제 실패'));

    const res = await logout(user.id, { deviceId: randomUUID() });
    deleteDeviceToken.mockRestore();

    expect(res.status).toBe(500);
    expect(parseSetCookies(res)).toEqual({});
  });

  // 검증: deviceId 를 null 로 보내면 막힌다 (생략은 허용, null 은 거부)
  // 준비: 회원 1명, deviceId null
  // 기대: 400
  it('deviceId null → 400', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await logout(user.id, { deviceId: null });

    expect(res.status).toBe(400);
  });

  // 검증: UUID 형식이 아닌 deviceId 는 막히고 디바이스는 그대로다
  // 준비: 회원 1명과 디바이스 1개, deviceId 'not-a-uuid'
  // 기대: 400, 디바이스 deletedAt null
  it('deviceId 가 UUID 아님 → 400', async () => {
    const ctx = getCtx();
    const user = await createUser(ctx.dataSource);
    const device = await createDevice(user.id, randomUUID());

    const res = await logout(user.id, { deviceId: 'not-a-uuid' });

    expect(res.status).toBe(400);
    expect((await findDevice(device.id)).deletedAt).toBeNull();
  });

  // 검증: 탈퇴한 사용자는 access 토큰이 유효해도 로그아웃 처리에서 404 가 난다 (쿠키 삭제도 일어나지 않는다)
  // 준비: 탈퇴한 회원의 access 쿠키
  // 기대: 404 '유저 정보 없음'(상수 없이 문자열로 던짐), Set-Cookie 없음
  it('탈퇴한 사용자 → 404 유저 정보 없음', async () => {
    const user = await createUser(getCtx().dataSource);
    await withdrawUser(getCtx().dataSource, user);

    const res = await logout(user.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('유저 정보 없음');
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
