/**
 * auth 도메인 가입 흐름: 임시 토큰 확인 → 문자 인증 요청 → 인증번호 검증 → 가입(sign-in) → TempUser 정리 크론.
 * 접근 정책 표(임시 토큰 가드)와 각 엔드포인트의 입력 검증·비즈니스 정책을 현재 동작 그대로 고정한다.
 * (소셜 로그인 시작·콜백, 토큰 재발급, 로그아웃은 다른 파일 담당 / 문자 발송 자체는 FakeSmsClient 로 대체한다)
 */
import ms from 'ms';
import { addDays, subDays } from 'date-fns';
import { useTestApp } from '../../support/app';
import { asProduction } from '../../support/as-production';
import { describeAccessPolicy } from '../../support/access-policy';
import { freezeTime } from '../../support/clock';
import { createTempUser, createUser } from '../../support/fixtures';
import { http } from '../../support/http';
import { expectStoredPhone } from '../../support/stored-phone';
import { parseSetCookies, tempCookie } from '../../support/tokens';
import { AuthType } from '../../../src/auth/const/enum/auth-type.enum';
import { TestEnvironment } from '../../../src/auth/const/enum/test-environment.enum';
import {
  SignInException,
  TempUserException,
  VerifyException,
} from '../../../src/auth/const/exception/auth.exception';
import { BetaVerificationMessage } from '../../../src/auth/const/verification-message.const';
import { TempUserModel } from '../../../src/auth/entity/temp-user.entity';
import { AuthService } from '../../../src/auth/service/auth.service';
import { ENV_VARIABLE_KEY } from '../../../src/common/const/env.const';
import { VERIFICATION_CODE_LENGTH } from '../../../src/mobile-verification/const/verification.constraint';
import { UserRole } from '../../../src/user/const/user-role.enum';
import { UserException } from '../../../src/user/const/exception/user.exception';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

// 일일 한도·만료·크론 기준일이 결과에 영향을 주므로 실제 오늘이 아닌 날의 KST 정오(UTC 03:00)로 시각을 고정한다
const NOW = '2025-06-15T03:00:00Z';

const env = (key: string) => process.env[key] as string;
const envNumber = (key: string) => Number(env(key));

const MOBILE_PHONE = '01012341234';
const CODE = '1234567890'.slice(0, VERIFICATION_CODE_LENGTH);
const WRONG_CODE = '0000000000'.slice(0, VERIFICATION_CODE_LENGTH);

const tempUsers = () => getCtx().dataSource.getRepository(TempUserModel);
const findTempUser = (id: number) => tempUsers().findOneByOrFail({ id });

// 문자 발송 인자에서 카카오 템플릿 변수(인증번호 자리)를 꺼낸다
const verificationVariable = (message: unknown) =>
  (message as { kakaoOptions: { variables: Record<string, string> } })
    .kakaoOptions.variables['#{인증번호}'];

// 인증 요청을 마친 임시 사용자 (코드 CODE, 만료 시각 미래)
const createRequestedTempUser = (overrides: Partial<TempUserModel> = {}) =>
  createTempUser(getCtx().dataSource, {
    name: '홍길동',
    mobilePhone: MOBILE_PHONE,
    verificationCode: CODE,
    codeExpiresAt: addDays(new Date(), 1),
    requestAttempts: 1,
    requestedAt: new Date(),
    ...overrides,
  });

/**
 * /auth 가입 흐름 — 임시 토큰(TemporalTokenGuard)을 쓰는 4개 엔드포인트
 *
 * [접근 정책]
 * - 4개 모두 TemporalTokenGuard: 임시(temporal) 쿠키의 JWT 가 있고 유효하며 type 이 TEMP 여야 한다
 *   (쿠키 없음·만료·서명 불일치·다른 타입은 401)
 *
 * [근거] src/auth/controller/auth.controller.ts, src/auth/guard/jwt.guard.ts
 */
describeAccessPolicy('auth 가입 흐름 접근 정책', getCtx, [
  {
    method: 'get',
    path: '/auth/temporal-token',
    guards: ['temporal'],
    note: '임시 토큰 보유 여부 확인',
  },
  {
    method: 'post',
    path: '/auth/verification/request',
    guards: ['temporal'],
    note: '인증번호 요청은 임시 토큰 필요',
  },
  {
    method: 'post',
    path: '/auth/verification/verify',
    guards: ['temporal'],
    note: '인증번호 검증은 임시 토큰 필요',
  },
  {
    method: 'post',
    path: '/auth/sign-in',
    guards: ['temporal'],
    note: '가입은 임시 토큰 필요',
  },
]);

/**
 * GET /auth/temporal-token
 *
 * [접근 정책] TemporalTokenGuard (위 접근 정책 표)
 * [입력 검증] 없음
 * [비즈니스 정책] 가드를 통과하면 payload 가 있으므로 항상 true 를 돌려준다. 임시 사용자 존재 여부는 확인하지 않는다.
 *
 * [근거] src/auth/controller/auth.controller.ts
 */
describe('GET /auth/temporal-token', () => {
  // 검증: 유효한 임시 토큰이면 true 를 돌려준다
  // 준비: 임시 사용자와 그 임시 토큰 쿠키
  // 기대: 200, 본문 'true'(text)
  it('유효한 임시 토큰 → 200 true', async () => {
    const ctx = getCtx();
    const temp = await createTempUser(ctx.dataSource);

    const res = await http(ctx).get('/auth/temporal-token', {
      cookies: [tempCookie(ctx, temp.id)],
    });

    expect(res.status).toBe(200);
    expect(res.text).toBe('true');
  });
});

/**
 * POST /auth/verification/request  body { name, mobilePhone, isTest? }
 *
 * [접근 정책] TemporalTokenGuard (위 접근 정책 표)
 * [입력 검증] name 필수, mobilePhone 10~11자, isTest 는 TestEnvironment 값만, 정의되지 않은 필드 거부(whitelist·forbidNonWhitelisted)
 * [비즈니스 정책]
 * - 임시 사용자(토큰 id)가 없으면 404
 * - 하루 요청 한도(DAILY_VERIFY_REQUEST_LIMITS): 마지막 요청(requestedAt)이 오늘이고 requestAttempts 가 한도 이상이면 400.
 *   마지막 요청 날짜가 지났으면 횟수를 0으로 초기화하고 다시 받는다. 날짜는 서버 시간대와 관계없이 한국 시간으로 비교한다
 * - 요청 성공 시 TempUser 에 코드·이름·휴대폰·만료 시각(VERIFY_EXPIRES_MINUTES 분 뒤)을 저장하고 인증 상태·시도 횟수를 초기화, 요청 횟수 +1
 * - isTest 기본값 internalTest: 문자를 보내지 않고 코드를 응답 본문으로 돌려준다 / production: 사용자에게 1건 발송 /
 *   betaTest: 관리자(BETA_TEST_TO_NUMBER)와 사용자에게 2건 발송
 * - 운영(NODE_ENV=production)에서는 internalTest(생략 포함)도 production 과 같이 문자를 보내고 코드를 응답에 싣지 않는다
 * - 발송이 실패하면 502, 트랜잭션이 롤백돼 TempUser 는 변경되지 않는다
 *
 * [근거] src/auth/controller/auth.controller.ts, src/auth/service/auth.service.ts(requestVerificationCode),
 *   src/auth/dto/request-verification-code.dto.ts, src/common/service/message.service.ts, src/common/utils/date-utils.util.ts
 */
describe('POST /auth/verification/request', () => {
  const request = async (temp: TempUserModel, body: object) => {
    const ctx = getCtx();
    return http(ctx).post('/auth/verification/request', body, {
      cookies: [tempCookie(ctx, temp.id)],
    });
  };
  const validBody = { name: '홍길동', mobilePhone: MOBILE_PHONE };

  // 검증: isTest 를 생략하면 internalTest 라서 문자 없이 코드가 응답 본문에 실린다
  // 준비: 시각 고정, 새 임시 사용자
  // 기대: 201, 본문 = VERIFICATION_CODE_LENGTH 자리 숫자 문자열이고 TempUser.verificationCode 와 같다.
  //   name·mobilePhone 저장, isVerified false, verificationAttempts 0, requestAttempts 1, requestedAt = 지금,
  //   codeExpiresAt = 지금 + VERIFY_EXPIRES_MINUTES 분, 문자 발송 0건
  it('isTest 생략(기본 internalTest) → 201, 코드가 본문에 실리고 문자는 보내지 않는다', async () => {
    freezeTime(NOW);
    const temp = await createTempUser(getCtx().dataSource);

    const res = await request(temp, validBody);

    expect(res.status).toBe(201);
    expect(res.text).toMatch(new RegExp(`^\\d{${VERIFICATION_CODE_LENGTH}}$`));
    const saved = await findTempUser(temp.id);
    expect(saved).toMatchObject({
      verificationCode: res.text,
      name: validBody.name,
      mobilePhone: validBody.mobilePhone,
      isVerified: false,
      verificationAttempts: 0,
      requestAttempts: 1,
    });
    expect(saved.requestedAt).toEqual(new Date(NOW));
    expect(saved.codeExpiresAt).toEqual(
      new Date(
        new Date(NOW).getTime() +
          envNumber('VERIFY_EXPIRES_MINUTES') * 60 * 1000,
      ),
    );
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 운영에서는 isTest 를 생략하거나 internalTest 로 보내도 코드가 응답에 실리지 않고 문자로 나간다
  // 준비: 새 임시 사용자, NODE_ENV=production
  // 기대: 201, 본문 { success: true, timestamp }(코드 없음), 발송 1건(to = mobilePhone, 변수 '#{인증번호}' = 저장된 코드)
  it.each([
    ['생략', {}],
    ['internalTest', { isTest: TestEnvironment.InternalTest }],
  ])(
    '운영 환경, isTest %s → 201, 코드 없이 문자 1건 발송',
    async (_label, isTest) => {
      const temp = await createTempUser(getCtx().dataSource);

      const res = await asProduction(() =>
        request(temp, { ...validBody, ...isTest }),
      );

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      const { verificationCode } = await findTempUser(temp.id);
      expect(res.text).not.toContain(verificationCode);
      const { sent } = getCtx().sms;
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ to: MOBILE_PHONE });
      expect(verificationVariable(sent[0])).toBe(verificationCode);
    },
  );

  // 검증: production 이면 사용자 휴대폰으로 인증번호 문자를 1건 보낸다
  // 준비: 새 임시 사용자, isTest production
  // 기대: 201, 본문 { success: true, timestamp }, 발송 1건(to = mobilePhone, from = FROM_NUMBER, 변수 '#{인증번호}' = 저장된 코드)
  it('isTest production → 201, 사용자에게 문자 1건 발송', async () => {
    const temp = await createTempUser(getCtx().dataSource);

    const res = await request(temp, {
      ...validBody,
      isTest: TestEnvironment.Production,
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const saved = await findTempUser(temp.id);
    const { sent } = getCtx().sms;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: MOBILE_PHONE,
      from: env(ENV_VARIABLE_KEY.FROM_NUMBER),
    });
    expect(verificationVariable(sent[0])).toBe(saved.verificationCode);
    expect(saved.requestAttempts).toBe(1);
  });

  // 검증: betaTest 면 관리자 번호와 사용자 번호로 2건 보낸다
  // 준비: 새 임시 사용자, isTest betaTest
  // 기대: 201, 본문은 길이 2 배열(각 success true), 발송 2건: [0] to = BETA_TEST_TO_NUMBER·변수 = 요청자 정보가 담긴 안내문,
  //   [1] to = mobilePhone·변수 = 저장된 코드
  it('isTest betaTest → 201, 관리자와 사용자에게 문자 2건 발송', async () => {
    const temp = await createTempUser(getCtx().dataSource);

    const res = await request(temp, {
      ...validBody,
      isTest: TestEnvironment.BetaTest,
    });

    expect(res.status).toBe(201);
    expect(res.body).toHaveLength(2);
    expect(res.body.map((r: { success: boolean }) => r.success)).toEqual([
      true,
      true,
    ]);
    const saved = await findTempUser(temp.id);
    const { sent } = getCtx().sms;
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      to: env(ENV_VARIABLE_KEY.BETA_TEST_TO_NUMBER),
    });
    expect(verificationVariable(sent[0])).toBe(
      BetaVerificationMessage(
        saved.verificationCode,
        validBody.name,
        validBody.mobilePhone,
      ),
    );
    expect(sent[1]).toMatchObject({ to: MOBILE_PHONE });
    expect(verificationVariable(sent[1])).toBe(saved.verificationCode);
  });

  // 검증: 문자 발송이 실패하면 502 이고 TempUser 는 바뀌지 않는다(트랜잭션 롤백)
  // 준비: 이미 요청 1회·기존 코드가 있는 임시 사용자, production, sms.failNext()
  // 기대: 502 '인증번호 전송 실패. 잠시후 다시 시도해주세요.', requestAttempts·verificationCode·name 그대로, 발송 0건
  it('production 발송 실패 → 502, TempUser 변경 없음', async () => {
    const temp = await createRequestedTempUser({ name: '기존이름' });
    getCtx().sms.failNext();

    const res = await request(temp, {
      ...validBody,
      isTest: TestEnvironment.Production,
    });

    expect(res.status).toBe(502);
    expect(res.body.message).toBe(
      '인증번호 전송 실패. 잠시후 다시 시도해주세요.',
    );
    const saved = await findTempUser(temp.id);
    expect(saved).toMatchObject({
      requestAttempts: 1,
      verificationCode: CODE,
      name: '기존이름',
    });
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 오늘 이미 하루 한도만큼 요청했으면 막는다
  // 준비: 시각 고정(KST 정오), requestAttempts = DAILY_VERIFY_REQUEST_LIMITS, requestedAt = 지금
  // 기대: 400 VerifyException.DAILY_LIMIT_EXCEEDED(한도), requestAttempts 그대로, 기존 코드 그대로
  it('하루 요청 한도 도달 → 400 DAILY_LIMIT_EXCEEDED', async () => {
    freezeTime(NOW);
    const limit = envNumber('DAILY_VERIFY_REQUEST_LIMITS');
    const temp = await createRequestedTempUser({
      requestAttempts: limit,
      requestedAt: new Date(NOW),
    });

    const res = await request(temp, validBody);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(VerifyException.DAILY_LIMIT_EXCEEDED(limit));
    const saved = await findTempUser(temp.id);
    expect(saved).toMatchObject({
      requestAttempts: limit,
      verificationCode: CODE,
    });
  });

  // 검증: 마지막 요청 날짜가 지났으면 요청 횟수를 초기화하고 다시 받는다
  // 준비: 위와 같은 상태에서 requestedAt 만 하루 전
  // 기대: 201, requestAttempts 1, requestedAt = 지금, 코드 갱신
  it('마지막 요청이 어제 → 201, 요청 횟수 초기화 후 1', async () => {
    freezeTime(NOW);
    const limit = envNumber('DAILY_VERIFY_REQUEST_LIMITS');
    const temp = await createRequestedTempUser({
      requestAttempts: limit,
      requestedAt: subDays(new Date(NOW), 1),
    });

    const res = await request(temp, validBody);

    expect(res.status).toBe(201);
    const saved = await findTempUser(temp.id);
    expect(saved.requestAttempts).toBe(1);
    expect(saved.requestedAt).toEqual(new Date(NOW));
    expect(saved.verificationCode).toBe(res.text);
  });

  // 검증: 하루의 경계는 서버 시간대(테스트는 UTC)가 아니라 한국 시간 자정이다
  // 준비: 한도까지 요청한 임시 사용자. 마지막 요청과 지금이
  //   (1) UTC 로는 같은 날, 한국 시간으로는 23:59 와 다음 날 00:01
  //   (2) UTC 로는 다른 날, 한국 시간으로는 같은 날 08:59 와 09:01
  // 기대: (1) 201 이고 요청 횟수 1, (2) 400 DAILY_LIMIT_EXCEEDED 이고 요청 횟수 그대로
  it.each([
    ['한국 자정을 넘김', '2025-06-14T14:59:00Z', '2025-06-14T15:01:00Z', 201],
    ['한국 09시를 넘김', '2025-06-14T23:59:00Z', '2025-06-15T00:01:00Z', 400],
  ])(
    '한도 도달 뒤 %s (%s → %s) → %i',
    async (_label, requestedAt, now, status) => {
      freezeTime(now);
      const limit = envNumber('DAILY_VERIFY_REQUEST_LIMITS');
      const temp = await createRequestedTempUser({
        requestAttempts: limit,
        requestedAt: new Date(requestedAt),
      });

      const res = await request(temp, validBody);

      expect(res.status).toBe(status);
      expect((await findTempUser(temp.id)).requestAttempts).toBe(
        status === 201 ? 1 : limit,
      );
    },
  );

  // 검증: 토큰은 유효하지만 임시 사용자가 이미 삭제됐으면 404
  // 준비: 임시 사용자를 만들어 토큰을 받고 행 삭제
  // 기대: 404 TempUserException.NOT_FOUND, 발송 0건
  it('임시 사용자가 삭제됨(토큰만 유효) → 404 NOT_FOUND', async () => {
    const temp = await createTempUser(getCtx().dataSource);
    await tempUsers().delete(temp.id);

    const res = await request(temp, {
      ...validBody,
      isTest: TestEnvironment.Production,
    });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(TempUserException.NOT_FOUND);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 잘못된 body 는 파이프에서 400 으로 막히고 TempUser 는 바뀌지 않는다
  // 준비: 임시 사용자, 항목별로 어긋난 body
  // 기대: 400, requestAttempts 0 그대로, 발송 0건
  it.each([
    ['mobilePhone 9자리', { ...validBody, mobilePhone: '010123412' }],
    ['name 누락', { mobilePhone: MOBILE_PHONE }],
    ['isTest 가 enum 밖의 값', { ...validBody, isTest: 'foo' }],
    ['정의되지 않은 필드', { ...validBody, extra: 'x' }],
  ])('입력 검증: %s → 400', async (_title, body) => {
    const temp = await createTempUser(getCtx().dataSource);

    const res = await request(temp, body);

    expect(res.status).toBe(400);
    expect((await findTempUser(temp.id)).requestAttempts).toBe(0);
    expect(getCtx().sms.sent).toHaveLength(0);
  });
});

/**
 * POST /auth/verification/verify  body { code }
 *
 * [접근 정책] TemporalTokenGuard (위 접근 정책 표)
 * [입력 검증] code 는 정확히 VERIFICATION_CODE_LENGTH 자(발급하는 코드와 같은 상수)
 * [비즈니스 정책] 검사 순서: 이미 인증됨 → 시도 횟수 한도(VERIFY_LIMITS) → 만료(codeExpiresAt) → 코드 일치.
 *   불일치면 verificationAttempts 를 1 올려 바로 저장하고(트랜잭션 없이 실행되어 400 이어도 남는다) 400, 일치하면 isVerified 를 true 로 저장
 *
 * [근거] src/auth/service/auth.service.ts(verifyCode·validateVerificationAttempts), src/auth/dto/verify-code.dto.ts,
 *   src/auth/temp-user-domain/service/temp-user-domain.service.ts
 */
describe('POST /auth/verification/verify', () => {
  const verify = (temp: TempUserModel, body: object) => {
    const ctx = getCtx();
    return http(ctx).post('/auth/verification/verify', body, {
      cookies: [tempCookie(ctx, temp.id)],
    });
  };

  // 검증: 코드가 맞으면 인증 완료로 저장한다
  // 준비: 코드 요청을 마친 임시 사용자
  // 기대: 201 { verified: true }, isVerified true, verificationAttempts 0
  it('코드 일치 → 201 verified, isVerified true', async () => {
    const temp = await createRequestedTempUser();

    const res = await verify(temp, { code: CODE });

    expect(res.status).toBe(201);
    expect(res.body.verified).toBe(true);
    expect(await findTempUser(temp.id)).toMatchObject({
      isVerified: true,
      verificationAttempts: 0,
    });
  });

  // 검증: 코드가 틀리면 시도 횟수가 올라가고 그 값이 DB 에 남는다
  // 준비: 코드 요청을 마친 임시 사용자, 다른 코드
  // 기대: 400 VerifyException.CODE_NOT_MATCH, verificationAttempts 1, isVerified false
  it('코드 불일치 → 400 CODE_NOT_MATCH, 시도 횟수 +1', async () => {
    const temp = await createRequestedTempUser();

    const res = await verify(temp, { code: WRONG_CODE });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(VerifyException.CODE_NOT_MATCH);
    expect(await findTempUser(temp.id)).toMatchObject({
      isVerified: false,
      verificationAttempts: 1,
    });
  });

  // 검증: 만료 시각이 지났으면 맞는 코드도 거부한다
  // 준비: codeExpiresAt 이 1초 전
  // 기대: 400 CODE_EXPIRED, isVerified false
  it('만료된 코드 → 400 CODE_EXPIRED', async () => {
    const temp = await createRequestedTempUser({
      codeExpiresAt: new Date(Date.now() - 1000),
    });

    const res = await verify(temp, { code: CODE });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(VerifyException.CODE_EXPIRED);
    expect((await findTempUser(temp.id)).isVerified).toBe(false);
  });

  // 검증: 코드를 요청한 적 없는 임시 사용자는 만료로 취급한다
  // 준비: codeExpiresAt null 인 새 임시 사용자
  // 기대: 400 CODE_EXPIRED
  // [확인 필요] 코드 요청 이력이 없는 경우에도 "인증번호가 만료되었습니다" 메시지가 나간다(null 이 Date 비교에서 0 으로 취급됨)
  it('코드 요청 이력 없음(codeExpiresAt null) → 400 CODE_EXPIRED', async () => {
    const temp = await createTempUser(getCtx().dataSource);

    const res = await verify(temp, { code: CODE });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(VerifyException.CODE_EXPIRED);
  });

  // 검증: 시도 횟수가 한도에 이르면 맞는 코드도 거부한다
  // 준비: verificationAttempts = VERIFY_LIMITS, 맞는 코드
  // 기대: 400 EXCEED_VERIFY_LIMITS, isVerified false, 시도 횟수 그대로
  it('시도 횟수 한도 도달 → 400 EXCEED_VERIFY_LIMITS', async () => {
    const limit = envNumber('VERIFY_LIMITS');
    const temp = await createRequestedTempUser({ verificationAttempts: limit });

    const res = await verify(temp, { code: CODE });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(VerifyException.EXCEED_VERIFY_LIMITS);
    expect(await findTempUser(temp.id)).toMatchObject({
      isVerified: false,
      verificationAttempts: limit,
    });
  });

  // 검증: 이미 인증된 임시 사용자는 다시 검증할 수 없다
  // 준비: isVerified true
  // 기대: 400 ALREADY_VERIFIED
  it('이미 인증됨 → 400 ALREADY_VERIFIED', async () => {
    const temp = await createRequestedTempUser({ isVerified: true });

    const res = await verify(temp, { code: CODE });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(VerifyException.ALREADY_VERIFIED);
  });

  // 검증: code 자리 수가 맞지 않으면 파이프에서 막힌다
  // 준비: 코드 요청을 마친 임시 사용자, 한 자리 짧은 코드
  // 기대: 400, 시도 횟수 0 그대로
  it('입력 검증: code 한 자리 짧음 → 400', async () => {
    const temp = await createRequestedTempUser();

    const res = await verify(temp, { code: CODE.slice(0, -1) });

    expect(res.status).toBe(400);
    expect((await findTempUser(temp.id)).verificationAttempts).toBe(0);
  });
});

/**
 * POST /auth/sign-in  body { privacyPolicyAgreed }
 *
 * [접근 정책] TemporalTokenGuard (위 접근 정책 표)
 * [입력 검증] privacyPolicyAgreed 는 boolean 필수('true'·'false' 같은 문자열은 거부)
 * [비즈니스 정책]
 * - 휴대폰 인증을 마친(isVerified) 임시 사용자만 가입 가능, 개인정보 동의 true 필요
 * - 가입하면 TempUser 값으로 User 를 만들고(role none) TempUser 행을 지우며, access·refresh 쿠키를 발급하고 임시 쿠키를 지운다
 * - 같은 provider·providerId 사용자가 이미 있으면 400
 *
 * [근거] src/auth/controller/auth.controller.ts(signIn), src/auth/service/auth.service.ts(signIn),
 *   src/user/user-domain/service/user-domain.service.ts(createUser), src/auth/const/token-cookie-option.const.ts
 */
describe('POST /auth/sign-in', () => {
  const signIn = (temp: TempUserModel, body: object) => {
    const ctx = getCtx();
    return http(ctx).post('/auth/sign-in', body, {
      cookies: [tempCookie(ctx, temp.id)],
    });
  };
  const users = () => getCtx().dataSource.getRepository(UserModel);

  // 검증: 인증을 마친 임시 사용자가 동의하면 가입되고 로그인 쿠키가 발급된다
  // 준비: isVerified true 임시 사용자, privacyPolicyAgreed true
  // 기대: 201 'sign-in success', User 1건(provider·providerId·name·mobilePhone = TempUser 값(DB 에는 암호문과 해시), mobilePhoneVerified true,
  //   privacyPolicyAgreed true, role none, hasUsedFreeTrial false), TempUser 행 삭제,
  //   access·refresh 쿠키(HttpOnly·Secure·SameSite=None·Path=/·Max-Age=14일(초)·Domain 없음, 값은 그 User 의 해당 타입 토큰),
  //   (Max-Age 14일·Domain 없음은 테스트의 NODE_ENV=development 기준. production 에서는 access 쿠키가 30분이고
  //    두 쿠키 모두 Domain=.ekkly.life — token-cookie-option.const.ts)
  //   임시 쿠키는 만료 시각이 1970 년인 삭제 쿠키
  it('인증 완료 + 동의 → 201, User 생성·TempUser 삭제·로그인 쿠키 발급', async () => {
    const ctx = getCtx();
    const temp = await createRequestedTempUser({ isVerified: true });

    const res = await signIn(temp, { privacyPolicyAgreed: true });

    expect(res.status).toBe(201);
    expect(res.text).toBe('sign-in success');

    const created = await users().findOneByOrFail({
      provider: temp.provider,
      providerId: temp.providerId,
    });
    expect(created).toMatchObject({
      name: temp.name,
      mobilePhone: temp.mobilePhone,
      mobilePhoneVerified: true,
      privacyPolicyAgreed: true,
      role: UserRole.NONE,
      hasUsedFreeTrial: false,
    });
    await expectStoredPhone(
      ctx.dataSource,
      UserModel,
      created.id,
      MOBILE_PHONE,
    );
    expect(await tempUsers().countBy({ id: temp.id })).toBe(0);

    const cookies = parseSetCookies(res);
    const issued = [
      [ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY, AuthType.ACCESS],
      [ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY, AuthType.REFRESH],
    ] as const;
    for (const [key, type] of issued) {
      const cookie = cookies[env(key)];
      expect(cookie.attributes).toMatchObject({
        httponly: true,
        secure: true,
        samesite: 'None',
        path: '/',
        'max-age': String(ms('14d') / 1000),
      });
      expect(cookie.attributes).not.toHaveProperty('domain');
      expect(ctx.jwt.verify(cookie.value)).toMatchObject({
        id: created.id,
        type,
      });
    }

    const cleared = cookies[env(ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY)];
    expect(cleared.value).toBe('');
    expect(new Date(cleared.attributes.expires as string).getTime()).toBe(0);
  });

  // 검증: 휴대폰 인증 전에는 가입할 수 없다
  // 준비: isVerified false 임시 사용자
  // 기대: 400 SignInException.PHONE_VERIFICATION_REQUIRED, User 0건, TempUser 유지
  it('미인증 → 400 PHONE_VERIFICATION_REQUIRED', async () => {
    const temp = await createRequestedTempUser();

    const res = await signIn(temp, { privacyPolicyAgreed: true });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(SignInException.PHONE_VERIFICATION_REQUIRED);
    expect(await users().count()).toBe(0);
    expect(await tempUsers().countBy({ id: temp.id })).toBe(1);
  });

  // 검증: 개인정보 동의가 false 면 가입할 수 없다
  // 준비: 인증 완료 임시 사용자, privacyPolicyAgreed false
  // 기대: 400 SignInException.PRIVACY_POLICY_REQUIRED, User 0건, TempUser 유지
  it('privacyPolicyAgreed false → 400 PRIVACY_POLICY_REQUIRED', async () => {
    const temp = await createRequestedTempUser({ isVerified: true });

    const res = await signIn(temp, { privacyPolicyAgreed: false });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(SignInException.PRIVACY_POLICY_REQUIRED);
    expect(await users().count()).toBe(0);
    expect(await tempUsers().countBy({ id: temp.id })).toBe(1);
  });

  // 검증: boolean 이 아닌 값은 동의로 바뀌지 않고 거부된다 (전역 파이프의 암묵 변환은 비어 있지 않은 문자열을 모두 true 로 바꾼다)
  // 준비: 인증 완료 임시 사용자, privacyPolicyAgreed 가 문자열이나 숫자
  // 기대: 400, User 0건, TempUser 유지
  it.each(['false', 'true', 1])(
    '입력 검증: privacyPolicyAgreed %j → 400',
    async (privacyPolicyAgreed) => {
      const temp = await createRequestedTempUser({ isVerified: true });

      const res = await signIn(temp, { privacyPolicyAgreed });

      expect(res.status).toBe(400);
      expect(await users().count()).toBe(0);
      expect(await tempUsers().countBy({ id: temp.id })).toBe(1);
    },
  );

  // 검증: 같은 소셜 계정으로 가입한 사용자가 이미 있으면 가입할 수 없다
  // 준비: 인증 완료 임시 사용자와 같은 provider·providerId 의 User
  // 기대: 400 UserException.ALREADY_EXIST, User 1건 그대로, TempUser 유지(트랜잭션 롤백)
  it('같은 provider·providerId 사용자 존재 → 400 ALREADY_EXIST', async () => {
    const temp = await createRequestedTempUser({ isVerified: true });
    await createUser(getCtx().dataSource, {
      provider: temp.provider,
      providerId: temp.providerId,
    });

    const res = await signIn(temp, { privacyPolicyAgreed: true });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(UserException.ALREADY_EXIST);
    expect(await users().count()).toBe(1);
    expect(await tempUsers().countBy({ id: temp.id })).toBe(1);
  });

  // 검증: privacyPolicyAgreed 가 없으면 파이프에서 막힌다
  // 준비: 인증 완료 임시 사용자, 빈 body
  // 기대: 400, User 0건, TempUser 유지
  it('입력 검증: privacyPolicyAgreed 누락 → 400', async () => {
    const temp = await createRequestedTempUser({ isVerified: true });

    const res = await signIn(temp, {});

    expect(res.status).toBe(400);
    expect(await users().count()).toBe(0);
    expect(await tempUsers().countBy({ id: temp.id })).toBe(1);
  });
});

/**
 * 크론 AuthService.cleanUpTempUsers (매일 04:00 KST)
 *
 * [접근 정책] HTTP 엔드포인트 없음 — 테스트 앱은 크론을 멈추고 서비스 메서드를 직접 호출한다
 * [입력 검증] 없음
 * [비즈니스 정책] createdAt 이 지금으로부터 1주일보다 오래된 TempUser 를 삭제한다(가입 진행 여부와 무관)
 *
 * [근거] src/auth/service/auth.service.ts(cleanUpTempUsers), src/auth/temp-user-domain/service/temp-user-domain.service.ts(cleanUp)
 */
describe('cleanUpTempUsers 크론', () => {
  // 검증: 8일 지난 TempUser 만 지우고 1일 지난 것은 남긴다
  // 준비: 시각 고정, TempUser 2건의 createdAt 을 update 로 각각 8일 전·1일 전으로 설정
  // 기대: 8일 전 행 삭제, 1일 전 행 유지
  it('8일 전 TempUser 삭제, 1일 전 TempUser 유지', async () => {
    const ctx = getCtx();
    freezeTime(NOW);
    const old = await createTempUser(ctx.dataSource);
    const recent = await createTempUser(ctx.dataSource);
    await tempUsers().update(old.id, { createdAt: subDays(new Date(NOW), 8) });
    await tempUsers().update(recent.id, {
      createdAt: subDays(new Date(NOW), 1),
    });

    await ctx.moduleRef.get(AuthService).cleanUpTempUsers();

    expect(await tempUsers().countBy({ id: old.id })).toBe(0);
    expect(await tempUsers().countBy({ id: recent.id })).toBe(1);
  });
});
