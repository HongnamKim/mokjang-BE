/**
 * churches 도메인의 문자 인증 삭제 흐름(POST /churches/:churchId/delete/phone-verification/requests,
 * DELETE /churches/:churchId/delete/phone-verification/confirm)과 삭제된 교회 영구 삭제 크론(ChurchesService.cleanUpChurch)을
 * 현재 동작 그대로 고정한다.
 * (두 엔드포인트의 가드 구성은 churches-access-policy.e2e-spec.ts 의 접근 정책 표가 다루므로 이 파일은 가드를 통과한 뒤의 동작만 다룬다.
 *  소유자 직접 삭제(DELETE /churches/:churchId)는 churches-update.e2e-spec.ts 담당 / 문자 발송은 FakeSmsClient 로 대체한다)
 */
import { addMinutes, subMinutes, subMonths } from 'date-fns';
import { useTestApp } from '../../support/app';
import { asProduction } from '../../support/as-production';
import { freezeTime } from '../../support/clock';
import {
  createChurchMemberUser,
  createChurchWithOwner,
  createManager,
  createMobileVerification,
} from '../../support/fixtures';
import { http } from '../../support/http';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { ChurchesService } from '../../../src/churches/service/churches.service';
import { VerificationType } from '../../../src/mobile-verification/const/verification-type.enum';
import {
  MAX_VERIFICATION_REQUEST,
  VERIFICATION_CODE_EXPIRE_TIME,
  VERIFICATION_CODE_LENGTH,
} from '../../../src/mobile-verification/const/verification.constraint';
import { MobileVerificationModel } from '../../../src/mobile-verification/entity/mobile-verification.entity';
import { MobileVerificationException } from '../../../src/mobile-verification/exception/mobile-verification.exception';
import { MemberModel } from '../../../src/members/entity/member.entity';
import { SubscriptionStatus } from '../../../src/subscription/const/subscription-status.enum';
import { SubscriptionModel } from '../../../src/subscription/entity/subscription.entity';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

// 일일 한도·만료·크론 기준일이 결과에 영향을 주므로 KST 정오(UTC 03:00)로 시각을 고정한다.
// freezeTime 은 JS Date 만 고정하므로, 한도 계산에 쓰이는 createdAt 은 픽스처에서 NOW 로 직접 지정한다
// (API 가 만든 행의 createdAt 은 DB now() 라서 고정 시각과 다를 수 있다)
const NOW = '2025-06-15T03:00:00Z';

const CODE = '123456'.slice(0, VERIFICATION_CODE_LENGTH);
const WRONG_CODE = '000000'.slice(0, VERIFICATION_CODE_LENGTH);
// 코드에 상수가 없고 `attemptCount >= 5` 로 박혀 있는 인증 확인 횟수 한도
const MAX_VERIFICATION_ATTEMPTS = 5;

const verifications = () =>
  getCtx().dataSource.getRepository(MobileVerificationModel);
const findVerification = (id: number) =>
  verifications().findOneByOrFail({ id });
// ChurchModel 은 @DeleteDateColumn 이라 soft delete 된 교회도 읽으려면 withDeleted 가 필요하다
const findChurch = (id: number) =>
  getCtx()
    .dataSource.getRepository(ChurchModel)
    .findOneOrFail({ where: { id }, withDeleted: true });
const findUser = (id: number) =>
  getCtx().dataSource.getRepository(UserModel).findOneByOrFail({ id });
const findSubscription = (id: number) =>
  getCtx().dataSource.getRepository(SubscriptionModel).findOneByOrFail({ id });
const churchUsersOf = (churchId: number) =>
  getCtx()
    .dataSource.getRepository(ChurchUserModel)
    .find({ where: { churchId }, order: { id: 'ASC' } });
const countMembers = (churchId: number) =>
  getCtx().dataSource.getRepository(MemberModel).countBy({ churchId });

// 문자 발송 인자에서 카카오 템플릿 변수(인증번호 자리)를 꺼낸다
const verificationVariable = (message: unknown) =>
  (message as { kakaoOptions: { variables: Record<string, string> } })
    .kakaoOptions.variables['#{인증번호}'];

/**
 * POST /churches/:churchId/delete/phone-verification/requests  body { isTest }
 *
 * [접근 정책] ChurchWriteGuard = AccessTokenGuard → UserGuard → ChurchOwnerGuard → SubscriptionGuard (churches-access-policy.e2e-spec.ts 표 참고)
 * [입력 검증] isTest 필수 boolean(문자열은 거부), 정의되지 않은 필드 거부(whitelist·forbidNonWhitelisted)
 * [비즈니스 정책]
 * - 인증 대상 번호는 요청한 소유자의 현재 휴대폰 번호이며, 요청 행은 유형 DELETE_CHURCH 로 저장된다
 * - 오늘(KST 하루, createdAt 기준) 같은 유형·같은 사용자의 요청이 MAX_VERIFICATION_REQUEST 건 이상이면 409 EXCEED_MAX_VERIFICATION_REQUEST
 * - isTest false: 소유자 번호로 문자 1건 발송, 응답 { timestamp, success: true }. isTest true: 문자 없이 코드를 응답 본문으로 돌려준다
 * - 운영(NODE_ENV=production)에서는 isTest 를 무시하고 항상 문자를 보낸다
 * - 발송이 실패하면 502 이고 트랜잭션이 롤백돼 요청 행이 남지 않는다
 *
 * [근거] src/churches/controller/churches.controller.ts(deleteChurchVerificationRequests), src/churches/service/churches.service.ts(deleteChurchVerificationRequest),
 *   src/churches/dto/request/delete-church-verification-request.dto.ts, src/mobile-verification/mobile-verification-domain/service/mobile-verification-domain.service.ts(createMobileVerification),
 *   src/mobile-verification/exception/mobile-verification.exception.ts, src/common/service/message.service.ts, src/app.setup.ts
 */
describe('POST /churches/:churchId/delete/phone-verification/requests', () => {
  beforeEach(() => freezeTime(NOW));

  const request = (churchId: number, ownerId: number, body: object) =>
    http(getCtx()).post(
      `/churches/${churchId}/delete/phone-verification/requests`,
      body,
      { as: ownerId },
    );

  // 검증: 문자 발송 요청이 소유자 번호로 문자를 보내고 DELETE_CHURCH 요청 행을 저장한다
  // 준비: 시각 고정, 교회 + 소유자
  // 기대: 201 success true, 발송 1건(to 소유자 번호·인증번호 변수 = 저장된 코드), 요청 행(유형 DELETE_CHURCH·번호 소유자 번호·코드 자리수·만료 시각·attemptCount 0·isActive true·isVerified false)
  it('isTest false → 201, 소유자 번호로 문자 1건 발송, 요청 행 저장', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await request(church.id, owner.id, { isTest: false });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const rows = await verifications().find({ where: { userId: owner.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      verificationType: VerificationType.DELETE_CHURCH,
      mobilePhone: owner.mobilePhone,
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
    expect(sent[0]).toMatchObject({ to: owner.mobilePhone });
    expect(verificationVariable(sent[0])).toBe(rows[0].verificationCode);
  });

  // 검증: isTest true 면 문자를 보내지 않고 코드를 응답 본문으로 돌려준다
  // 준비: 교회 + 소유자
  // 기대: 201, 본문 = 저장된 코드, 발송 0건
  it('isTest true → 201, 본문이 코드이고 문자 발송 없음', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await request(church.id, owner.id, { isTest: true });

    expect(res.status).toBe(201);
    const rows = await verifications().find({ where: { userId: owner.id } });
    expect(rows).toHaveLength(1);
    expect(res.text).toBe(rows[0].verificationCode);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 운영에서는 isTest true 여도 코드가 응답에 실리지 않고 소유자 번호로 문자가 나간다
  // 준비: 교회 + 소유자, NODE_ENV=production
  // 기대: 201 success true, 본문에 코드 없음, 발송 1건(to 소유자 번호·인증번호 변수 = 저장된 코드)
  it('운영 환경, isTest true → 201, 코드 없이 문자 1건 발송', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await asProduction(() =>
      request(church.id, owner.id, { isTest: true }),
    );

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    const rows = await verifications().find({ where: { userId: owner.id } });
    expect(rows).toHaveLength(1);
    expect(res.text).not.toContain(rows[0].verificationCode);
    const { sent } = getCtx().sms;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: owner.mobilePhone });
    expect(verificationVariable(sent[0])).toBe(rows[0].verificationCode);
  });

  // 검증: 오늘 같은 유형 요청이 한도 직전 건수면 아직 허용된다
  // 준비: 한도 - 1 건을 DELETE_CHURCH 유형·createdAt 오늘로 심기
  // 기대: 201, 행 수는 한도, 발송 1건
  it('오늘 한도 직전 건수 → 201', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);
    for (let i = 0; i < MAX_VERIFICATION_REQUEST - 1; i++) {
      await createMobileVerification(getCtx().dataSource, owner, {
        verificationType: VerificationType.DELETE_CHURCH,
        isActive: false,
        createdAt: new Date(NOW),
      });
    }

    const res = await request(church.id, owner.id, { isTest: false });

    expect(res.status).toBe(201);
    expect(await verifications().count()).toBe(MAX_VERIFICATION_REQUEST);
    expect(getCtx().sms.sent).toHaveLength(1);
  });

  // 검증: 오늘 DELETE_CHURCH 요청이 한도에 도달하면 막힌다
  // 준비: 한도 건을 DELETE_CHURCH 유형·createdAt 오늘로 심기
  // 기대: 409 EXCEED_MAX_VERIFICATION_REQUEST, 행 수 그대로, 발송 0건
  it('오늘 한도 도달 → 409 EXCEED_MAX_VERIFICATION_REQUEST', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);
    for (let i = 0; i < MAX_VERIFICATION_REQUEST; i++) {
      await createMobileVerification(getCtx().dataSource, owner, {
        verificationType: VerificationType.DELETE_CHURCH,
        isActive: false,
        createdAt: new Date(NOW),
      });
    }

    const res = await request(church.id, owner.id, { isTest: false });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      MobileVerificationException.EXCEED_MAX_VERIFICATION_REQUEST,
    );
    expect(await verifications().count()).toBe(MAX_VERIFICATION_REQUEST);
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: 다른 유형(휴대폰 번호 변경) 요청은 삭제 요청 한도에 세지 않는다
  // 준비: UPDATE_MOBILE_PHONE 유형 한도 건을 createdAt 오늘로 심기
  // 기대: 201
  it('다른 유형의 오늘 요청은 한도에 불포함 → 201', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);
    for (let i = 0; i < MAX_VERIFICATION_REQUEST; i++) {
      await createMobileVerification(getCtx().dataSource, owner, {
        verificationType: VerificationType.UPDATE_MOBILE_PHONE,
        isActive: false,
        createdAt: new Date(NOW),
      });
    }

    const res = await request(church.id, owner.id, { isTest: false });

    expect(res.status).toBe(201);
  });

  // 검증: 문자 발송이 실패하면 502 이고 롤백돼 하루 한도를 소모하지 않는다
  // 준비: 교회 + 소유자, 이전 active 요청 1건, 다음 발송 실패 예약
  // 기대: 502 '인증번호 전송 실패. 잠시후 다시 시도해주세요.', 새 요청 행 없음, 이전 요청은 isActive true 그대로, 발송 0건
  it('발송 실패 → 502, 요청 행 롤백', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);
    const previous = await createMobileVerification(
      getCtx().dataSource,
      owner,
      {
        verificationType: VerificationType.DELETE_CHURCH,
        createdAt: new Date(NOW),
      },
    );
    getCtx().sms.failNext();

    const res = await request(church.id, owner.id, { isTest: false });

    expect(res.status).toBe(502);
    expect(res.body.message).toBe(
      '인증번호 전송 실패. 잠시후 다시 시도해주세요.',
    );
    const rows = await verifications().find({ where: { userId: owner.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: previous.id, isActive: true });
    expect(getCtx().sms.sent).toHaveLength(0);
  });

  // 검증: isTest 는 필수이고 문자열은 true 로 바뀌지 않고 거부된다
  // 준비: 빈 body, 문자열 'false'
  // 기대: 400, 요청 행 없음
  it.each([
    ['누락', {}],
    ['문자열 "false"', { isTest: 'false' }],
  ])('isTest %s → 400', async (_label, body) => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await request(church.id, owner.id, body);

    expect(res.status).toBe(400);
    expect(await verifications().count()).toBe(0);
  });
});

/**
 * DELETE /churches/:churchId/delete/phone-verification/confirm  body { inputCode }
 *
 * [접근 정책] ChurchWriteGuard = AccessTokenGuard → UserGuard → ChurchOwnerGuard → SubscriptionGuard (churches-access-policy.e2e-spec.ts 표 참고)
 * [입력 검증] inputCode 문자열 정확히 6자, 정의되지 않은 필드 거부(whitelist·forbidNonWhitelisted)
 * [비즈니스 정책] 소유자의 DELETE_CHURCH active 요청 1건을 대상으로 아래 순서로 검사한다
 *   (없음 404 NOT_FOUND → 만료 409 EXPIRED_CODE → 확인 횟수 5회 이상 409 EXCEED_MAX_VERIFICATION_ATTEMPTS → 이미 인증 409 ALREADY_VERIFIED → 코드 비교)
 * - 코드 일치(한 트랜잭션): 요청 행 attemptCount +1·isVerified true, 교회의 leftAt 없는 모든 ChurchUser 에 leftAt 설정(role 은 그대로),
 *   그 사용자들의 user.role 을 none 으로, 구독 status 를 pending 으로, 교회는 deletedAt 설정·joinCode/subscriptionId/ownerUserId 를 null 로(soft delete). Member 는 그대로
 *   응답은 { timestamp, id: 교회 id, success: true }
 * - 코드 불일치: 409 WRONG_CODE. 서비스가 ConflictException 이면 트랜잭션을 커밋하므로 attemptCount +1 이 DB 에 남는다
 *
 * [근거] src/churches/controller/churches.controller.ts(deleteChurchVerificationConfirm), src/churches/service/churches.service.ts(deleteChurchVerificationConfirm),
 *   src/churches/dto/request/delete-church-verification-confirm.dto.ts, src/mobile-verification/mobile-verification-domain/service/mobile-verification-domain.service.ts(verifyMobileVerification),
 *   src/churches/churches-domain/service/churhes-domain.service.ts(deleteChurch), src/church-user/church-user-domain/service/church-user-domain.service.ts(leaveAllChurchUsers),
 *   src/user/user-domain/service/user-domain.service.ts(bulkUpdateUserRole), src/mobile-verification/exception/mobile-verification.exception.ts
 */
describe('DELETE /churches/:churchId/delete/phone-verification/confirm', () => {
  beforeEach(() => freezeTime(NOW));

  const confirm = (churchId: number, ownerId: number, body: object) =>
    http(getCtx()).delete(
      `/churches/${churchId}/delete/phone-verification/confirm`,
      body,
      { as: ownerId },
    );

  // 소유자가 삭제 인증 요청을 마친 상태 (코드 CODE, 만료 시각 미래)
  const requested = async (
    overrides: Partial<MobileVerificationModel> = {},
  ) => {
    const base = await createChurchWithOwner(getCtx().dataSource);
    const verification = await createMobileVerification(
      getCtx().dataSource,
      base.owner,
      {
        verificationType: VerificationType.DELETE_CHURCH,
        verificationCode: CODE,
        createdAt: new Date(NOW),
        ...overrides,
      },
    );
    return { ...base, verification };
  };

  // 검증: 코드가 일치하면 교회가 soft delete 되고 모든 가입 정보가 정리된다
  // 준비: 소유자 + 관리자 + 일반 교인(각각 ChurchUser·Member), 삭제 요청 행(코드 CODE)
  // 기대: 200 { success true, id 교회 id }, 교회(deletedAt NOW·joinCode/subscriptionId/ownerUserId null), 모든 ChurchUser leftAt NOW·role 그대로,
  //   세 사용자 role none, 구독 pending, 요청 행 isVerified true·attemptCount 1, Member 3명 그대로
  it('코드 일치 → 200, 교회 soft delete·가입 정보 정리', async () => {
    const { owner, church, subscription, verification } = await requested();
    const manager = await createManager(getCtx().dataSource, church);
    const member = await createChurchMemberUser(getCtx().dataSource, church);

    const res = await confirm(church.id, owner.id, { inputCode: CODE });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, id: church.id });
    expect(await findChurch(church.id)).toMatchObject({
      deletedAt: new Date(NOW),
      joinCode: null,
      subscriptionId: null,
      ownerUserId: null,
    });
    const churchUsers = await churchUsersOf(church.id);
    expect(churchUsers).toHaveLength(3);
    expect(churchUsers.map((cu) => cu.role)).toEqual([
      ChurchUserRole.OWNER,
      ChurchUserRole.MANAGER,
      ChurchUserRole.MEMBER,
    ]);
    for (const cu of churchUsers) {
      expect(cu.leftAt).toEqual(new Date(NOW));
    }
    for (const user of [owner, manager.user, member.user]) {
      expect((await findUser(user.id)).role).toBe(UserRole.NONE);
    }
    expect((await findSubscription(subscription.id)).status).toBe(
      SubscriptionStatus.PENDING,
    );
    expect(await findVerification(verification.id)).toMatchObject({
      isVerified: true,
      attemptCount: 1,
    });
    // 소유자 + 관리자 + 일반 교인
    expect(await countMembers(church.id)).toBe(3);
  });

  // 검증: 이미 탈퇴한(leftAt 있는) ChurchUser 는 다시 건드리지 않는다
  // 준비: 이전에 탈퇴한 일반 교인(leftAt 과거 시각), 삭제 요청 행
  // 기대: 200, 그 ChurchUser 의 leftAt 은 원래 값 그대로
  it('이미 탈퇴한 ChurchUser → leftAt 그대로', async () => {
    const { owner, church } = await requested();
    const leftAt = new Date('2025-01-01T00:00:00Z');
    const left = await createChurchMemberUser(getCtx().dataSource, church);
    await getCtx()
      .dataSource.getRepository(ChurchUserModel)
      .update({ id: left.churchUser.id }, { leftAt });

    const res = await confirm(church.id, owner.id, { inputCode: CODE });

    expect(res.status).toBe(200);
    const churchUsers = await churchUsersOf(church.id);
    expect(
      churchUsers.find((cu) => cu.id === left.churchUser.id)?.leftAt,
    ).toEqual(leftAt);
  });

  // 검증: 코드가 틀리면 409 이고 시도 횟수 증가가 롤백되지 않고 남는다
  // 준비: 삭제 요청 행(attemptCount 0)
  // 기대: 409 WRONG_CODE, attemptCount 1, isVerified false, 교회·소유자 role·구독 그대로
  it('코드 불일치 → 409 WRONG_CODE, attemptCount +1 유지', async () => {
    const { owner, church, subscription, verification } = await requested();

    const res = await confirm(church.id, owner.id, { inputCode: WRONG_CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MobileVerificationException.WRONG_CODE);
    expect(await findVerification(verification.id)).toMatchObject({
      isVerified: false,
      attemptCount: 1,
    });
    expect((await findChurch(church.id)).deletedAt).toBeNull();
    expect((await findUser(owner.id)).role).toBe(UserRole.OWNER);
    expect((await findSubscription(subscription.id)).status).toBe(
      SubscriptionStatus.ACTIVE,
    );
  });

  // 검증: 삭제 요청이 없으면 404
  // 준비: 요청 행 없이 교회 + 소유자
  // 기대: 404 NOT_FOUND, 교회 그대로
  it('active 요청 없음 → 404 NOT_FOUND', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await confirm(church.id, owner.id, { inputCode: CODE });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(MobileVerificationException.NOT_FOUND);
    expect((await findChurch(church.id)).deletedAt).toBeNull();
  });

  // 검증: 휴대폰 번호 변경용 요청은 삭제 확정의 대상이 아니다
  // 준비: UPDATE_MOBILE_PHONE 유형 active 요청만 있음
  // 기대: 404 NOT_FOUND, 교회 그대로
  it('다른 유형의 요청만 있음 → 404 NOT_FOUND', async () => {
    const { owner, church } = await requested({
      verificationType: VerificationType.UPDATE_MOBILE_PHONE,
    });

    const res = await confirm(church.id, owner.id, { inputCode: CODE });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(MobileVerificationException.NOT_FOUND);
    expect((await findChurch(church.id)).deletedAt).toBeNull();
  });

  // 검증: 만료된 요청은 올바른 코드여도 거부된다
  // 준비: expiresAt 이 지금보다 1분 전인 요청 행
  // 기대: 409 EXPIRED_CODE, 교회 그대로, attemptCount 0
  it('만료 → 409 EXPIRED_CODE', async () => {
    const { owner, church, verification } = await requested({
      expiresAt: subMinutes(new Date(NOW), 1),
    });

    const res = await confirm(church.id, owner.id, { inputCode: CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MobileVerificationException.EXPIRED_CODE);
    expect((await findVerification(verification.id)).attemptCount).toBe(0);
    expect((await findChurch(church.id)).deletedAt).toBeNull();
  });

  // 검증: 확인 횟수를 모두 쓴 요청은 올바른 코드여도 거부된다
  // 준비: attemptCount 가 한도(5)인 요청 행
  // 기대: 409 EXCEED_MAX_VERIFICATION_ATTEMPTS, 교회 그대로, attemptCount 그대로
  it('확인 횟수 한도 도달 → 409 EXCEED_MAX_VERIFICATION_ATTEMPTS', async () => {
    const { owner, church, verification } = await requested({
      attemptCount: MAX_VERIFICATION_ATTEMPTS,
    });

    const res = await confirm(church.id, owner.id, { inputCode: CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      MobileVerificationException.EXCEED_MAX_VERIFICATION_ATTEMPTS,
    );
    expect((await findVerification(verification.id)).attemptCount).toBe(
      MAX_VERIFICATION_ATTEMPTS,
    );
    expect((await findChurch(church.id)).deletedAt).toBeNull();
  });

  // 검증: 이미 인증된 요청은 다시 쓸 수 없다
  // 준비: isVerified true·attemptCount 1 인 active 요청 행
  // 기대: 409 ALREADY_VERIFIED, 교회 그대로
  it('이미 인증됨 → 409 ALREADY_VERIFIED', async () => {
    const { owner, church } = await requested({
      isVerified: true,
      attemptCount: 1,
    });

    const res = await confirm(church.id, owner.id, { inputCode: CODE });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(MobileVerificationException.ALREADY_VERIFIED);
    expect((await findChurch(church.id)).deletedAt).toBeNull();
  });

  // 검증: inputCode 는 정확히 6자여야 한다
  // 준비: 5자 코드
  // 기대: 400, attemptCount 그대로 0
  it('inputCode 5자 → 400', async () => {
    const { owner, church, verification } = await requested();

    const res = await confirm(church.id, owner.id, { inputCode: '12345' });

    expect(res.status).toBe(400);
    expect((await findVerification(verification.id)).attemptCount).toBe(0);
  });

  // 검증: inputCode 는 필수다
  // 준비: 빈 body
  // 기대: 400, 교회 그대로
  it('inputCode 누락 → 400', async () => {
    const { owner, church } = await requested();

    const res = await confirm(church.id, owner.id, {});

    expect(res.status).toBe(400);
    expect((await findChurch(church.id)).deletedAt).toBeNull();
  });
});

/**
 * ChurchesService.cleanUpChurch (매일 03:00 KST 크론, 테스트에서는 직접 호출)
 *
 * [접근 정책] HTTP 엔드포인트가 아니라 스케줄러가 호출하는 서비스 메서드
 * [입력 검증] 없음
 * [비즈니스 정책]
 * - 기준일은 JS 시계로 계산한 '지금 - 3개월'(subMonths(new Date(), 3))이며, deletedAt 이 기준일보다 이전인 교회만 hard delete 한다
 * - 교회가 삭제되면 그 교회의 ChurchUser·Member 행도 함께 삭제된다(FK cascade). deletedAt 이 없는 교회와 기준일 이후 삭제된 교회는 유지된다
 *
 * [근거] src/churches/service/churches.service.ts(cleanUpChurch), src/churches/churches-domain/service/churhes-domain.service.ts(cleanUpChurch)
 */
describe('ChurchesService.cleanUpChurch', () => {
  beforeEach(() => freezeTime(NOW));

  const cleanUp = () => getCtx().moduleRef.get(ChurchesService).cleanUpChurch();
  const churchExists = (id: number) =>
    getCtx()
      .dataSource.getRepository(ChurchModel)
      .exists({ where: { id }, withDeleted: true });

  // soft delete 된 교회 (ChurchesDomainService.deleteChurch 와 같은 상태, 삭제 시각만 지정)
  const createDeletedChurch = async (deletedAt: Date) => {
    const base = await createChurchWithOwner(getCtx().dataSource);
    await getCtx()
      .dataSource.getRepository(ChurchModel)
      .update(
        { id: base.church.id },
        { deletedAt, joinCode: null, subscriptionId: null, ownerUserId: null },
      );
    return base;
  };

  // 검증: 삭제 후 오래된 교회만 영구 삭제되고 그 ChurchUser·Member 도 함께 지워진다
  // 준비: 4개월 전 삭제 교회, 1개월 전 삭제 교회, 삭제되지 않은 교회 (각각 소유자 ChurchUser·Member)
  // 기대: 4개월 전 교회·ChurchUser·Member 행 없음, 나머지 두 교회와 그 ChurchUser·Member 는 그대로
  it('3개월 지난 삭제 교회만 hard delete, ChurchUser·Member 포함', async () => {
    const old = await createDeletedChurch(subMonths(new Date(NOW), 4));
    const recent = await createDeletedChurch(subMonths(new Date(NOW), 1));
    const alive = await createChurchWithOwner(getCtx().dataSource);

    await cleanUp();

    expect(await churchExists(old.church.id)).toBe(false);
    expect(await churchUsersOf(old.church.id)).toHaveLength(0);
    expect(await countMembers(old.church.id)).toBe(0);
    for (const kept of [recent, alive]) {
      expect(await churchExists(kept.church.id)).toBe(true);
      expect(await churchUsersOf(kept.church.id)).toHaveLength(1);
      expect(await countMembers(kept.church.id)).toBe(1);
    }
  });

  // 검증: 기준일(지금 - 3개월) 경계에서 삭제 여부가 갈린다
  // 준비: 삭제 시각이 기준일보다 1분 전인 교회와 1분 후인 교회
  // 기대: 1분 전 교회는 삭제, 1분 후 교회는 유지
  it('기준일 1분 전 삭제 / 1분 후 유지', async () => {
    const pivot = subMonths(new Date(NOW), 3);
    const before = await createDeletedChurch(subMinutes(pivot, 1));
    const after = await createDeletedChurch(addMinutes(pivot, 1));

    await cleanUp();

    expect(await churchExists(before.church.id)).toBe(false);
    expect(await churchExists(after.church.id)).toBe(true);
  });
});
