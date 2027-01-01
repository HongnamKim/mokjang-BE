/**
 * user 도메인 휴대폰 번호 변경 문자 인증: 인증 요청(POST /users/verification/request), 인증 확인 및 번호 수정
 * (POST /users/verification/verify), 만료된 인증 요청 정리 크론(MobileVerificationService.callCleanUp).
 * 접근 정책 표와 각 엔드포인트의 입력 검증·비즈니스 정책을 현재 동작 그대로 고정한다.
 * (내 정보 조회·수정·탈퇴·교회 탈퇴는 me.e2e-spec.ts 담당 / 문자 발송 자체는 FakeSmsClient 로 대체한다)
 */
import { addMinutes, subMinutes } from 'date-fns';
import { useTestApp } from '../../support/app';
import { asProduction } from '../../support/as-production';
import { describeAccessPolicy } from '../../support/access-policy';
import { freezeTime } from '../../support/clock';
import { createMobileVerification, createUser } from '../../support/fixtures';
import { http } from '../../support/http';
import { expectStoredPhone } from '../../support/stored-phone';
import { VerificationType } from '../../../src/mobile-verification/const/verification-type.enum';
import {
  MAX_VERIFICATION_REQUEST,
  VERIFICATION_CODE_EXPIRE_TIME,
  VERIFICATION_CODE_LENGTH,
} from '../../../src/mobile-verification/const/verification.constraint';
import { MobileVerificationModel } from '../../../src/mobile-verification/entity/mobile-verification.entity';
import { MobileVerificationException } from '../../../src/mobile-verification/exception/mobile-verification.exception';
import { MobileVerificationService } from '../../../src/mobile-verification/service/mobile-verification.service';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

// 일일 한도·만료·크론 기준일이 결과에 영향을 주므로 KST 정오(UTC 03:00)로 시각을 고정한다.
// freezeTime 은 JS Date 만 고정하므로, 한도 계산에 쓰이는 createdAt 은 픽스처에서 NOW 로 직접 지정한다
// (API 가 만든 행의 createdAt 은 DB now() 라서 고정 시각과 다를 수 있다)
const NOW = '2025-06-15T03:00:00Z';

const NEW_MOBILE_PHONE = '01098765432';
const CODE = '123456'.slice(0, VERIFICATION_CODE_LENGTH);
const WRONG_CODE = '000000'.slice(0, VERIFICATION_CODE_LENGTH);
// 코드에 상수가 없고 `attemptCount >= 5` 로 박혀 있는 인증 확인 횟수 한도
const MAX_VERIFICATION_ATTEMPTS = 5;

const verifications = () =>
  getCtx().dataSource.getRepository(MobileVerificationModel);
const users = () => getCtx().dataSource.getRepository(UserModel);
const findVerification = (id: number) =>
  verifications().findOneByOrFail({ id });
const findUser = (id: number) => users().findOneByOrFail({ id });

// 문자 발송 인자에서 카카오 템플릿 변수(인증번호 자리)를 꺼낸다
const verificationVariable = (message: unknown) =>
  (message as { kakaoOptions: { variables: Record<string, string> } })
    .kakaoOptions.variables['#{인증번호}'];

/**
 * 휴대폰 번호 변경 인증 엔드포인트 접근 정책
 *
 * [접근 정책] 두 엔드포인트 모두 AccessTokenGuard → UserGuard
 *   (UserGuard 는 토큰의 사용자 id 로 사용자를 조회하며, 없거나 탈퇴한 사용자는 404)
 *
 * [근거] src/user/controller/user.controller.ts, src/auth/guard/jwt.guard.ts, src/user/guard/user.guard.ts
 */
describeAccessPolicy('user 휴대폰 번호 변경 인증 접근 정책', getCtx, [
  {
    method: 'post',
    path: '/users/verification/request',
    guards: ['access', 'user'],
    note: '인증 요청은 access 토큰과 존재하는 사용자 필요',
  },
  {
    method: 'post',
    path: '/users/verification/verify',
    guards: ['access', 'user'],
    note: '인증 확인은 access 토큰과 존재하는 사용자 필요',
  },
]);

/**
 * POST /users/verification/request  body { isTest, mobilePhone }
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] isTest 필수 boolean(문자열은 거부), mobilePhone 문자열 10~11자,
 *   정의되지 않은 필드 거부(whitelist·forbidNonWhitelisted)
 * [비즈니스 정책]
 * - 현재 번호와 같은 번호면 409 '기존과 동일한 휴대전화 번호입니다.'
 * - 오늘(KST 하루, createdAt 기준) 같은 유형·같은 사용자의 요청이 MAX_VERIFICATION_REQUEST 건 이상이면 409 EXCEED_MAX_VERIFICATION_REQUEST
 * - 새 요청을 만들기 전에 같은 사용자·유형의 active 요청을 모두 isActive false 로 바꾼다
 * - 새 요청은 VERIFICATION_CODE_LENGTH 자리 코드, 새 번호, 지금 + VERIFICATION_CODE_EXPIRE_TIME 분 만료로 저장된다
 * - isTest false: 새 번호로 문자 1건 발송(인증번호 변수에 코드). isTest true: 문자 없이 코드를 응답 본문으로 돌려준다
 * - 운영(NODE_ENV=production)에서는 isTest 를 무시하고 항상 문자를 보낸다
 * - 발송이 실패하면 502 이고 트랜잭션이 롤백돼 요청 행이 남지 않는다
 *
 * [근거] src/user/controller/user.controller.ts(requestMobileVerification), src/user/service/user.service.ts(updateUserMobilePhone),
 *   src/user/dto/request/update-user-mobile-phone.dto.ts, src/mobile-verification/mobile-verification-domain/service/mobile-verification-domain.service.ts(createMobileVerification),
 *   src/mobile-verification/const/verification.constraint.ts, src/common/service/message.service.ts, src/app.setup.ts
 */
describe('POST /users/verification/request', () => {
  beforeEach(() => freezeTime(NOW));

  const request = (user: UserModel, body: object) =>
    http(getCtx()).post('/users/verification/request', body, { as: user.id });
  const validBody = { isTest: false, mobilePhone: NEW_MOBILE_PHONE };

  // 검증: 문자 발송 요청이 새 번호로 문자를 보내고 요청 행을 저장한다
  // 준비: 시각 고정, 사용자 1명
  // 기대: 201 success true, 발송 1건(to 새 번호·인증번호 변수 = 저장된 코드), 요청 행(유형·코드 자리수·번호·만료 시각·attemptCount 0·isActive true·isVerified false)
  it('isTest false → 201, 새 번호로 문자 1건 발송, 요청 행 저장', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await request(user, validBody);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const rows = await verifications().find({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      verificationType: VerificationType.UPDATE_MOBILE_PHONE,
      mobilePhone: NEW_MOBILE_PHONE,
      attemptCount: 0,
      isActive: true,
      isVerified: false,
    });
    expect(rows[0].verificationCode).toMatch(
      new RegExp(`^\\d{${VERIFICATION_CODE_LENGTH}}$`),
    );
    expect(rows[0].expiresAt).toEqual(
      addMinutes(new Date(NOW), VERIFICATION_CODE_EXPIRE_TIME),
    );
    const { sent } = getCtx().sms;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: NEW_MOBILE_PHONE });
    expect(verificationVariable(sent[0])).toBe(rows[0].verificationCode);
  });

  // 검증: isTest true 면 문자를 보내지 않고 코드를 응답 본문으로 돌려준다
  // 준비: 사용자 1명
  // 기대: 201, 본문 = 저장된 코드, 발송 0건
  it('isTest true → 201, 본문이 코드이고 문자 발송 없음', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await request(user, { ...validBody, isTest: true });

    expect(res.status).toBe(201);
    const rows = await verifications().find({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(res.text).toBe(rows[0].verificationCode);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 운영에서는 isTest true 여도 코드가 응답에 실리지 않고 새 번호로 문자가 나간다
  // 준비: 사용자 1명, NODE_ENV=production
  // 기대: 201 success true, 본문에 코드 없음, 발송 1건(to 새 번호·인증번호 변수 = 저장된 코드)
  it('운영 환경, isTest true → 201, 코드 없이 문자 1건 발송', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await asProduction(() =>
      request(user, { ...validBody, isTest: true }),
    );

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const rows = await verifications().find({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(res.text).not.toContain(rows[0].verificationCode);
    const { sent } = getCtx().sms;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: NEW_MOBILE_PHONE });
    expect(verificationVariable(sent[0])).toBe(rows[0].verificationCode);
  });

  // 검증: isTest 가 문자열이면 true 로 바뀌지 않고 거부된다 (전역 파이프의 암묵 변환은 비어 있지 않은 문자열을 모두 true 로 바꾼다)
  // 준비: 사용자 1명, body isTest 를 문자열 'false' 로
  // 기대: 400, 요청 행·발송 없음
  it('isTest "false"(문자열) → 400', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await request(user, { ...validBody, isTest: 'false' });

    expect(res.status).toBe(400);
    expect(await verifications().count()).toBe(0);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 현재 번호와 같은 번호로는 요청할 수 없다
  // 준비: 사용자 1명, 같은 번호로 요청
  // 기대: 409 '기존과 동일한 휴대전화 번호입니다.', 요청 행·발송 없음
  it('기존 번호와 동일 → 409', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await request(user, {
      ...validBody,
      mobilePhone: user.mobilePhone,
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe('기존과 동일한 휴대전화 번호입니다.');
    expect(await verifications().count()).toBe(0);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 새 요청을 만들면 이전 active 요청은 비활성화된다
  // 준비: active 요청 1건(createdAt 오늘)
  // 기대: 201, 이전 행 isActive false, 새 행 isActive true, 전체 2건
  it('이전 active 요청 → isActive false 로 변경', async () => {
    const user = await createUser(getCtx().dataSource);
    const previous = await createMobileVerification(getCtx().dataSource, user, {
      createdAt: new Date(NOW),
    });

    const res = await request(user, validBody);

    expect(res.status).toBe(201);
    expect((await findVerification(previous.id)).isActive).toBe(false);
    const actives = await verifications().find({
      where: { userId: user.id, isActive: true },
    });
    expect(actives).toHaveLength(1);
    expect(actives[0].id).not.toBe(previous.id);
    expect(await verifications().count()).toBe(2);
  });

  // 검증: 오늘 같은 유형 요청이 한도 직전 건수면 아직 허용된다
  // 준비: 한도 - 1 건을 createdAt 오늘로 심기
  // 기대: 201, 행 수는 한도, 발송 1건
  it('오늘 한도 직전 건수 → 201', async () => {
    const user = await createUser(getCtx().dataSource);
    for (let i = 0; i < MAX_VERIFICATION_REQUEST - 1; i++) {
      await createMobileVerification(getCtx().dataSource, user, {
        isActive: false,
        createdAt: new Date(NOW),
      });
    }

    const res = await request(user, validBody);

    expect(res.status).toBe(201);
    expect(await verifications().count()).toBe(MAX_VERIFICATION_REQUEST);
    expect(getCtx().sms.sent).toHaveLength(1);
  });

  // 검증: 오늘 같은 유형 요청이 한도에 도달하면 막힌다
  // 준비: 한도 건을 createdAt 오늘로 심기
  // 기대: 409 EXCEED_MAX_VERIFICATION_REQUEST, 행 수 그대로, 발송 0건
  it('오늘 한도 도달 → 409 EXCEED_MAX_VERIFICATION_REQUEST', async () => {
    const user = await createUser(getCtx().dataSource);
    for (let i = 0; i < MAX_VERIFICATION_REQUEST; i++) {
      await createMobileVerification(getCtx().dataSource, user, {
        isActive: false,
        createdAt: new Date(NOW),
      });
    }

    const res = await request(user, validBody);

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      MobileVerificationException.EXCEED_MAX_VERIFICATION_REQUEST,
    );
    expect(await verifications().count()).toBe(MAX_VERIFICATION_REQUEST);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 어제(KST) 만든 요청은 오늘 한도에 세지 않는다
  // 준비: 한도 건수를 KST 어제 23:59 (UTC 14:59, 전날)에 만든 것으로 심기
  // 기대: 201
  it('어제 만든 요청은 한도에 불포함 → 201', async () => {
    const user = await createUser(getCtx().dataSource);
    for (let i = 0; i < MAX_VERIFICATION_REQUEST; i++) {
      await createMobileVerification(getCtx().dataSource, user, {
        isActive: false,
        createdAt: new Date('2025-06-14T14:59:00Z'),
      });
    }

    const res = await request(user, validBody);

    expect(res.status).toBe(201);
  });

  // 검증: 문자 발송이 실패하면 502 이고 요청 행이 롤백된다
  // 준비: 이전 active 요청 1건(createdAt 오늘)이 있는 사용자, 다음 발송 실패 예약
  // 기대: 502 '인증번호 전송 실패. 잠시후 다시 시도해주세요.', 요청 행은 이전 1건뿐이고 isActive true 로 복원, 발송 0건
  it('발송 실패 → 502, 요청 행 롤백', async () => {
    const user = await createUser(getCtx().dataSource);
    const previous = await createMobileVerification(getCtx().dataSource, user, {
      createdAt: new Date(NOW),
    });
    getCtx().sms.failNext();

    const res = await request(user, validBody);

    expect(res.status).toBe(502);
    expect(res.body.message).toBe(
      '인증번호 전송 실패. 잠시후 다시 시도해주세요.',
    );
    expect(await verifications().count()).toBe(1);
    expect((await findVerification(previous.id)).isActive).toBe(true);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: mobilePhone 이 10자 미만이면 거부된다
  // 준비: 9자리 번호
  // 기대: 400, 요청 행 없음
  it('mobilePhone 9자리 → 400', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await request(user, { ...validBody, mobilePhone: '010123456' });

    expect(res.status).toBe(400);
    expect(await verifications().count()).toBe(0);
  });

  // 검증: isTest 는 필수다
  // 준비: isTest 없는 body
  // 기대: 400, 요청 행 없음
  it('isTest 누락 → 400', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await request(user, { mobilePhone: NEW_MOBILE_PHONE });

    expect(res.status).toBe(400);
    expect(await verifications().count()).toBe(0);
  });
});

/**
 * POST /users/verification/verify  body { inputCode }
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] inputCode 문자열 정확히 6자, 정의되지 않은 필드 거부(whitelist·forbidNonWhitelisted)
 * [비즈니스 정책] 사용자·유형의 active 요청 1건을 대상으로 아래 순서로 검사한다
 *   (없음 404 NOT_FOUND → 만료 409 EXPIRED_CODE → 확인 횟수 5회 이상 409 EXCEED_MAX_VERIFICATION_ATTEMPTS → 이미 인증 409 ALREADY_VERIFIED → 코드 비교)
 * - 코드 일치: attemptCount +1·isVerified true, 사용자 mobilePhone 을 요청의 번호로 변경(mobilePhoneVerified 는 그대로),
 *   응답 data 는 갱신된 사용자
 * - 코드 불일치: 409 WRONG_CODE. 서비스가 ConflictException 이면 트랜잭션을 커밋하므로 attemptCount +1 이 DB 에 남는다
 *
 * [근거] src/user/controller/user.controller.ts(verifyMobileVerification), src/user/service/user.service.ts(verifyMobilePhone),
 *   src/user/dto/request/verify-user-mobile-phone.dto.ts, src/mobile-verification/mobile-verification-domain/service/mobile-verification-domain.service.ts(verifyMobileVerification),
 *   src/mobile-verification/exception/mobile-verification.exception.ts
 */
describe('POST /users/verification/verify', () => {
  beforeEach(() => freezeTime(NOW));

  const verify = (user: UserModel, body: object) =>
    http(getCtx()).post('/users/verification/verify', body, { as: user.id });

  // 새 번호로 인증 요청을 마친 상태 (코드 CODE, 만료 시각 미래)
  const requested = async (
    overrides: Partial<MobileVerificationModel> = {},
  ) => {
    const user = await createUser(getCtx().dataSource);
    const verification = await createMobileVerification(
      getCtx().dataSource,
      user,
      {
        verificationCode: CODE,
        mobilePhone: NEW_MOBILE_PHONE,
        createdAt: new Date(NOW),
        ...overrides,
      },
    );
    return { user, verification };
  };

  // 검증: 코드가 일치하면 번호가 바뀐다
  // 준비: 요청 행(코드 CODE)
  // 기대: 201 data.mobilePhone 새 번호, 요청 행 isVerified true·attemptCount 1, users.mobilePhone 새 번호(DB 에는 암호문과 새 번호의 해시),
  //   mobilePhoneVerified 그대로
  it('코드 일치 → 201, 번호 변경, isVerified true', async () => {
    const { user, verification } = await requested();

    const res = await verify(user, { inputCode: CODE });

    expect(res.status).toBe(201);
    expect(res.body.data.mobilePhone).toBe(NEW_MOBILE_PHONE);
    expect(await findVerification(verification.id)).toMatchObject({
      isVerified: true,
      attemptCount: 1,
    });
    expect(await findUser(user.id)).toMatchObject({
      mobilePhone: NEW_MOBILE_PHONE,
      mobilePhoneVerified: user.mobilePhoneVerified,
    });
    await expectStoredPhone(
      getCtx().dataSource,
      UserModel,
      user.id,
      NEW_MOBILE_PHONE,
    );
  });

  // 검증: 코드가 틀리면 409 이고 시도 횟수 증가가 롤백되지 않고 남는다
  // 준비: 요청 행(attemptCount 0)
  // 기대: 409 WRONG_CODE, attemptCount 1, isVerified false, 사용자 번호 그대로
  it('코드 불일치 → 409 WRONG_CODE, attemptCount +1 유지', async () => {
    const { user, verification } = await requested();

    const res = await verify(user, { inputCode: WRONG_CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MobileVerificationException.WRONG_CODE);
    expect(await findVerification(verification.id)).toMatchObject({
      isVerified: false,
      attemptCount: 1,
    });
    expect((await findUser(user.id)).mobilePhone).toBe(user.mobilePhone);
  });

  // 검증: active 요청이 없으면 404
  // 준비: 요청 행 없이 사용자만
  // 기대: 404 NOT_FOUND
  it('active 요청 없음 → 404 NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await verify(user, { inputCode: CODE });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(MobileVerificationException.NOT_FOUND);
  });

  // 검증: 비활성(isActive false) 요청만 있으면 대상이 아니다
  // 준비: isActive false 요청 행
  // 기대: 404 NOT_FOUND, 사용자 번호 그대로
  it('비활성 요청만 있음 → 404 NOT_FOUND', async () => {
    const { user } = await requested({ isActive: false });

    const res = await verify(user, { inputCode: CODE });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(MobileVerificationException.NOT_FOUND);
    expect((await findUser(user.id)).mobilePhone).toBe(user.mobilePhone);
  });

  // 검증: 만료된 요청은 올바른 코드여도 거부된다
  // 준비: expiresAt 이 지금보다 1분 전인 요청 행
  // 기대: 409 EXPIRED_CODE, 사용자 번호 그대로, attemptCount 0
  it('만료 → 409 EXPIRED_CODE', async () => {
    const { user, verification } = await requested({
      expiresAt: subMinutes(new Date(NOW), 1),
    });

    const res = await verify(user, { inputCode: CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MobileVerificationException.EXPIRED_CODE);
    expect((await findVerification(verification.id)).attemptCount).toBe(0);
    expect((await findUser(user.id)).mobilePhone).toBe(user.mobilePhone);
  });

  // 검증: 확인 횟수를 모두 쓴 요청은 올바른 코드여도 거부된다
  // 준비: attemptCount 가 한도(5)인 요청 행
  // 기대: 409 EXCEED_MAX_VERIFICATION_ATTEMPTS, 사용자 번호 그대로, attemptCount 그대로
  it('확인 횟수 초과 → 409 EXCEED_MAX_VERIFICATION_ATTEMPTS', async () => {
    const { user, verification } = await requested({
      attemptCount: MAX_VERIFICATION_ATTEMPTS,
    });

    const res = await verify(user, { inputCode: CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      MobileVerificationException.EXCEED_MAX_VERIFICATION_ATTEMPTS,
    );
    expect((await findVerification(verification.id)).attemptCount).toBe(
      MAX_VERIFICATION_ATTEMPTS,
    );
    expect((await findUser(user.id)).mobilePhone).toBe(user.mobilePhone);
  });

  // 검증: 이미 인증이 끝난 요청은 다시 확인할 수 없다
  // 준비: isVerified true 요청 행(attemptCount 1)
  // 기대: 409 ALREADY_VERIFIED, 사용자 번호 그대로, attemptCount 그대로
  it('이미 인증됨 → 409 ALREADY_VERIFIED', async () => {
    const { user, verification } = await requested({
      isVerified: true,
      attemptCount: 1,
    });

    const res = await verify(user, { inputCode: CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MobileVerificationException.ALREADY_VERIFIED);
    expect((await findVerification(verification.id)).attemptCount).toBe(1);
    expect((await findUser(user.id)).mobilePhone).toBe(user.mobilePhone);
  });

  // 검증: inputCode 는 6자여야 한다
  // 준비: 5자리 코드
  // 기대: 400, 요청 행 attemptCount 그대로
  it('inputCode 5자리 → 400', async () => {
    const { user, verification } = await requested();

    const res = await verify(user, { inputCode: CODE.slice(0, 5) });

    expect(res.status).toBe(400);
    expect((await findVerification(verification.id)).attemptCount).toBe(0);
  });
});

/**
 * MobileVerificationService.callCleanUp (크론, 매일 23:00 KST)
 *
 * [접근 정책] 없음 (HTTP 엔드포인트 아님, 스케줄러가 호출)
 * [입력 검증] 없음
 * [비즈니스 정책] expiresAt 이 "KST 오늘 00:00 - 1일" 보다 엄격히 이전인 요청 행을 삭제한다. 그 시각 이후(같은 시각 포함) 행은 유지한다.
 *   active·인증 여부·사용자와 무관하게 만료 시각만 본다
 *
 * [근거] src/mobile-verification/service/mobile-verification.service.ts,
 *   src/mobile-verification/mobile-verification-domain/service/mobile-verification-domain.service.ts(cleanUp)
 */
describe('MobileVerificationService.callCleanUp', () => {
  // 검증: 기준 시각보다 이전에 만료된 행만 삭제된다
  // 준비: 시각 고정(KST 2025-06-15 정오 → 기준 = KST 06-14 00:00 = UTC 06-13 15:00), 기준 1초 전·기준 정각·기준 1초 후 만료 행
  // 기대: 1초 전 행만 삭제, 나머지 2건 유지
  it('기준(KST 어제 00:00)보다 이전 만료 행만 삭제', async () => {
    freezeTime(NOW);
    const user = await createUser(getCtx().dataSource);
    const old = await createMobileVerification(getCtx().dataSource, user, {
      expiresAt: new Date('2025-06-13T14:59:59Z'),
    });
    const boundary = await createMobileVerification(getCtx().dataSource, user, {
      expiresAt: new Date('2025-06-13T15:00:00Z'),
    });
    const recent = await createMobileVerification(getCtx().dataSource, user, {
      expiresAt: new Date('2025-06-13T15:00:01Z'),
    });

    await getCtx().moduleRef.get(MobileVerificationService).callCleanUp();

    const remainIds = (await verifications().find()).map((v) => v.id).sort();
    expect(remainIds).toEqual([boundary.id, recent.id].sort());
    expect(remainIds).not.toContain(old.id);
  });
});
