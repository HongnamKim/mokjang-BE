/**
 * subscription 도메인: 현재 구독 조회(GET /subscribe/current), 무료체험 신청(POST /subscribe/trial),
 * 폐기되어 410 을 돌려주는 7개 엔드포인트, 인증 없는 만료 무료체험 정리(DELETE /subscribe/cleanup/manual/expired-trials)와
 * 같은 로직의 크론 메서드(SubscriptionCronService.cleanupExpiredTrialsAuto)를 현재 동작 그대로 고정한다.
 * (구독 가드(SubscriptionGuard)의 만료 판정은 접근 정책 표가 교회 하위 엔드포인트마다 다루므로 이 파일이 다루지 않는다)
 */
import { addYears } from 'date-fns';
import { useTestApp } from '../../support/app';
import { asProduction } from '../../support/as-production';
import { describeAccessPolicy } from '../../support/access-policy';
import { freezeTime } from '../../support/clock';
import {
  createChurchWithOwner,
  createJoinRequest,
  createManager,
  createTrialSubscription,
  createUser,
} from '../../support/fixtures';
import { http } from '../../support/http';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { BillingCycle } from '../../../src/subscription/const/billing-cycle.enum';
import { PlanMemberSize } from '../../../src/subscription/const/plan-member-size.enum';
import { SubscriptionPlan } from '../../../src/subscription/const/subscription-plan.enum';
import { SubscriptionStatus } from '../../../src/subscription/const/subscription-status.enum';
import { SubscriptionModel } from '../../../src/subscription/entity/subscription.entity';
import { SubscriptionException } from '../../../src/subscription/exception/subscription.exception';
import { SubscriptionCronService } from '../../../src/subscription/service/subscription-cron.service';
import { UserRole } from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

// 실제 오늘이 아닌 날(KST 정오). DB now() 에 의존하지 않도록 구독 날짜 계산에 쓰이는 JS Date 만 고정한다
const NOW = '2025-06-15T03:00:00Z';
const DAY_MS = 24 * 60 * 60 * 1000;

// 이 파일의 문구 중 코드가 상수 없이 직접 쓰는 것(SubscriptionService.startFreeTrial)
const TRIAL_FORBIDDEN_MESSAGE =
  '교회에 가입된 사용자는 무료체험을 신청할 수 없습니다.';
const TRIAL_JOIN_REQUEST_MESSAGE = '대기중인 교회 가입 신청 이력이 있습니다.';
const TRIAL_ALREADY_USED_MESSAGE = '현재 진행중인 구독이 있습니다.';

const subscriptions = () =>
  getCtx().dataSource.getRepository(SubscriptionModel);
const findSubscription = (id: number) =>
  subscriptions().findOneOrFail({ where: { id } });
const findUser = (id: number) =>
  getCtx().dataSource.getRepository(UserModel).findOneOrFail({ where: { id } });
const findChurch = (id: number) =>
  getCtx().dataSource.getRepository(ChurchModel).findOne({ where: { id } });

/**
 * /subscribe 엔드포인트 접근 정책
 *
 * [접근 정책]
 * - GET /subscribe/current, POST /subscribe/trial: AccessTokenGuard → UserGuard
 * - 폐기된 7개(subscribe·restore·retry·upgrade·downgrade·cancel·expire): AccessTokenGuard → UserGuard 를 모두 통과해야 410
 *   (POST /subscribe/subscribe 는 body 검증 파이프가 410 보다 먼저 돈다 — 유효한 body 필요)
 * - DELETE /subscribe/cleanup/manual/expired-trials: 가드가 없다
 *
 * [근거] src/subscription/controller/subscription.controller.ts
 */
describeAccessPolicy('subscription 접근 정책', getCtx, [
  {
    method: 'get',
    path: '/subscribe/current',
    guards: ['access', 'user'],
    note: '현재 구독 조회는 access 토큰과 존재하는 사용자 필요',
  },
  {
    method: 'post',
    path: '/subscribe/trial',
    guards: ['access', 'user'],
    note: '무료체험 신청은 access 토큰과 존재하는 사용자 필요',
  },
  {
    method: 'post',
    path: '/subscribe/subscribe',
    guards: ['access', 'user'],
    gone: true,
    body: { plan: SubscriptionPlan.BASIC, billingCycle: BillingCycle.MONTHLY },
    note: '구독 신청은 폐기됨(410)',
  },
  {
    method: 'post',
    path: '/subscribe/restore',
    guards: ['access', 'user'],
    gone: true,
    note: '구독 복구는 폐기됨(410)',
  },
  {
    method: 'post',
    path: '/subscribe/retry',
    guards: ['access', 'user'],
    gone: true,
    note: '결제 재시도는 폐기됨(410)',
  },
  {
    method: 'patch',
    path: '/subscribe/upgrade',
    guards: ['access', 'user'],
    gone: true,
    note: '플랜 업그레이드는 폐기됨(410)',
  },
  {
    method: 'patch',
    path: '/subscribe/downgrade',
    guards: ['access', 'user'],
    gone: true,
    note: '플랜 다운그레이드는 폐기됨(410)',
  },
  {
    method: 'delete',
    path: '/subscribe/cancel',
    guards: ['access', 'user'],
    gone: true,
    note: '구독 취소는 폐기됨(410)',
  },
  {
    method: 'delete',
    path: '/subscribe/expire',
    guards: ['access', 'user'],
    gone: true,
    note: '구독 즉시 만료는 폐기됨(410)',
  },
  {
    method: 'delete',
    path: '/subscribe/cleanup/manual/expired-trials',
    guards: [],
    note: '개발용. 인증 없이 호출되며 운영에서는 404',
  },
]);

/**
 * GET /subscribe/current
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] 없음 (토큰의 사용자만 사용)
 * [비즈니스 정책]
 * - 사용자의 구독 중 status 가 expired 가 아니고 isCurrent 인 1건을 돌려준다
 * - 연결된 교회가 있으면 church 에 id·name·memberCount 만 담고, 없으면 church 는 null
 * - 해당 구독이 없으면 404(SubscriptionException.NOT_FOUND())
 *
 * [근거] src/subscription/controller/subscription.controller.ts(getSubscription),
 *   src/subscription/subscription-domain/service/subscription-domain.service.ts(findSubscriptionByUser)
 */
describe('GET /subscribe/current', () => {
  // 검증: 교회가 아직 없는 무료체험 구독 조회
  // 준비: 교회 미소속 사용자 + 무료체험 구독(pending)
  // 기대: 200, 구독 필드(status·currentPlan·isFreeTrial·isCurrent·paymentSuccess·maxMembers·currentPeriodEnd), church null
  it('무료체험 구독(교회 없음) → 200, church null', async () => {
    const user = await createUser(getCtx().dataSource);
    const subscription = await createTrialSubscription(
      getCtx().dataSource,
      user,
    );

    const res = await http(getCtx()).get('/subscribe/current', { as: user.id });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: subscription.id,
      userId: user.id,
      status: SubscriptionStatus.PENDING,
      currentPlan: SubscriptionPlan.FREE_TRIAL,
      isFreeTrial: true,
      isCurrent: true,
      paymentSuccess: true,
      maxMembers: PlanMemberSize[SubscriptionPlan.FREE_TRIAL],
      church: null,
    });
    expect(res.body.currentPeriodEnd).toBe(
      subscription.currentPeriodEnd.toISOString(),
    );
  });

  // 검증: 교회가 연결된 구독 조회 시 교회는 3개 필드만 담긴다
  // 준비: 교회 + 소유자(구독 active, memberCount 1)
  // 기대: 200, church 가 { id, name, memberCount } 만 가짐
  it('교회 연결 구독 → church: { id, name, memberCount }', async () => {
    const { owner, church, subscription } = await createChurchWithOwner(
      getCtx().dataSource,
    );

    const res = await http(getCtx()).get('/subscribe/current', {
      as: owner.id,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: subscription.id,
      status: SubscriptionStatus.ACTIVE,
    });
    expect(res.body.church).toEqual({
      id: church.id,
      name: church.name,
      memberCount: church.memberCount,
    });
  });

  // 검증: expired 구독만 있으면 조회되지 않는다
  // 준비: 사용자 + status expired 구독(isCurrent true)
  // 기대: 404, 메시지 SubscriptionException.NOT_FOUND()
  it('expired 구독만 있음 → 404', async () => {
    const user = await createUser(getCtx().dataSource);
    await createTrialSubscription(getCtx().dataSource, user, {
      status: SubscriptionStatus.EXPIRED,
    });

    const res = await http(getCtx()).get('/subscribe/current', { as: user.id });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(SubscriptionException.NOT_FOUND());
  });
});

/**
 * POST /subscribe/trial
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] 없음 (body 없음)
 * [비즈니스 정책]
 * - role 이 none 이 아니면(교회 가입자) 403
 * - 대기(pending) 중인 교회 가입 신청이 있으면 409
 * - hasUsedFreeTrial 이 true 면 409
 * - 통과하면 무료체험 구독(status pending, 플랜 freeTrial, paymentSuccess true, maxMembers 는 PlanMemberSize[freeTrial],
 *   currentPeriodEnd 는 지금 + 100년, isCurrent true, trialEndsAt 없음)을 만들고 사용자의 hasUsedFreeTrial 을 true 로 바꾼다 (한 트랜잭션)
 *
 * [근거] src/subscription/service/subscription.service.ts(startFreeTrial),
 *   src/subscription/subscription-domain/service/subscription-domain.service.ts(createFreeTrial),
 *   src/user/user-domain/service/user-domain.service.ts(startFreeTrial)
 */
describe('POST /subscribe/trial', () => {
  // 검증: 체험 이력이 없는 교회 미소속 사용자의 무료체험 신청
  // 준비: 시각 고정(NOW), role none·hasUsedFreeTrial false 사용자
  // 기대: 201, 응답 구독 필드, DB 구독 행(pending·freeTrial·+100년·trialEndsAt null), 사용자 hasUsedFreeTrial true·role none
  it('role none, 사용 이력 없음 → 201, pending 무료체험 구독 생성·hasUsedFreeTrial true', async () => {
    freezeTime(NOW);
    const user = await createUser(getCtx().dataSource);

    const res = await http(getCtx()).post('/subscribe/trial', undefined, {
      as: user.id,
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      userId: user.id,
      status: SubscriptionStatus.PENDING,
      currentPlan: SubscriptionPlan.FREE_TRIAL,
      isFreeTrial: true,
      paymentSuccess: true,
      isCurrent: true,
      maxMembers: PlanMemberSize[SubscriptionPlan.FREE_TRIAL],
    });

    const saved = await findSubscription(res.body.id);
    expect(saved).toMatchObject({
      userId: user.id,
      status: SubscriptionStatus.PENDING,
      currentPlan: SubscriptionPlan.FREE_TRIAL,
      isFreeTrial: true,
      paymentSuccess: true,
      isCurrent: true,
      maxMembers: PlanMemberSize[SubscriptionPlan.FREE_TRIAL],
      trialEndsAt: null,
    });
    expect(saved.currentPeriodStart).toEqual(new Date(NOW));
    expect(saved.currentPeriodEnd).toEqual(addYears(new Date(NOW), 100));

    const savedUser = await findUser(user.id);
    expect(savedUser.hasUsedFreeTrial).toBe(true);
    expect(savedUser.role).toBe(UserRole.NONE);
  });

  // 검증: 교회에 가입된 사용자는 신청할 수 없다
  // 준비: 교회 관리자(role manager)
  // 기대: 403, 문구는 코드에 직접 적힌 문자열, 구독 행 늘지 않음(소유자 구독 1건 그대로)
  it('role manager → 403, 구독 생성 안 됨', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const { user } = await createManager(getCtx().dataSource, church);

    const res = await http(getCtx()).post('/subscribe/trial', undefined, {
      as: user.id,
    });

    expect(res.status).toBe(403);
    expect(res.body.message).toBe(TRIAL_FORBIDDEN_MESSAGE);
    expect(await subscriptions().count()).toBe(1);
    expect((await findUser(user.id)).hasUsedFreeTrial).toBe(false);
  });

  // 검증: 대기 중인 가입 신청이 있으면 신청할 수 없다
  // 준비: role none 사용자, 어느 교회에 대한 pending 가입 신청
  // 기대: 409, 문구는 코드에 직접 적힌 문자열, hasUsedFreeTrial 그대로 false
  it('pending 가입 신청 있음 → 409', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const user = await createUser(getCtx().dataSource);
    await createJoinRequest(getCtx().dataSource, church, user);

    const res = await http(getCtx()).post('/subscribe/trial', undefined, {
      as: user.id,
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(TRIAL_JOIN_REQUEST_MESSAGE);
    expect(await subscriptions().count()).toBe(1);
    expect((await findUser(user.id)).hasUsedFreeTrial).toBe(false);
  });

  // 검증: 이미 무료체험을 쓴 사용자는 신청할 수 없다
  // 준비: role none, hasUsedFreeTrial true 사용자
  // 기대: 409, 문구는 코드에 직접 적힌 문자열, 구독 행 없음
  // [확인 필요] 체험 이력이 있다는 상황인데 문구는 "현재 진행중인 구독이 있습니다." 라 상황과 다르다(주석 처리된 "이미 무료체험 이력이 있습니다." 가 맞는 문구)
  it('hasUsedFreeTrial true → 409', async () => {
    const user = await createUser(getCtx().dataSource, {
      hasUsedFreeTrial: true,
    });

    const res = await http(getCtx()).post('/subscribe/trial', undefined, {
      as: user.id,
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(TRIAL_ALREADY_USED_MESSAGE);
    expect(await subscriptions().count()).toBe(0);
  });
});

/**
 * POST /subscribe/subscribe 입력 검증
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] plan 은 SubscriptionPlan 값이면서 freeTrial·enterprise 가 아니어야 한다(IsAvailablePlan)
 * [비즈니스 정책] 검증을 통과해도 핸들러가 항상 410 을 던진다 (접근 정책 표에서 확인)
 *
 * [근거] src/subscription/dto/request/subscribe-plan.dto.ts, src/subscription/decorator/is-available-plan.decorator.ts
 */
describe('POST /subscribe/subscribe 입력 검증', () => {
  // 검증: 신청할 수 없는 플랜은 410 이 아니라 파이프 단계에서 400
  // 준비: 사용자, body { plan: freeTrial, billingCycle: monthly }
  // 기대: 400, 메시지 목록에 SubscriptionException.UNAVAILABLE_PLAN
  it('plan freeTrial → 400 UNAVAILABLE_PLAN (파이프가 410 보다 먼저)', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await http(getCtx()).post(
      '/subscribe/subscribe',
      { plan: SubscriptionPlan.FREE_TRIAL, billingCycle: BillingCycle.MONTHLY },
      { as: user.id },
    );

    expect(res.status).toBe(400);
    expect([res.body.message].flat()).toContain(
      SubscriptionException.UNAVAILABLE_PLAN,
    );
  });
});

/**
 * DELETE /subscribe/cleanup/manual/expired-trials, SubscriptionCronService.cleanupExpiredTrialsAuto()
 *
 * [접근 정책] 가드 없음 — 인증 없이 호출되는 개발용 엔드포인트다. 운영(NODE_ENV=production)에서는 404 이고, 크론은 환경과 관계없이 돈다
 * [입력 검증] 없음
 * [비즈니스 정책]
 * - 대상은 isFreeTrial true, trialEndsAt 이 지금보다 과거, status active 인 구독 (교회 연결 여부와 무관하게 조회)
 * - 대상의 사용자(userId)는 role none 으로, 연결된 교회는 행 자체를 삭제(hard delete), 구독은 status expired·isCurrent false 로 바꾼다
 * - 응답은 { expiredCount, timestamp }
 * - 크론 메서드는 같은 처리를 새 트랜잭션으로 돌리고, 예외가 나면 롤백한 뒤 삼킨다
 *
 * [근거] src/subscription/service/subscription-cron.service.ts, src/subscription/subscription-domain/service/subscription-domain.service.ts(findExpiredTrials, expireTrialSubscriptions),
 *   src/user/user-domain/service/user-domain.service.ts(expireTrials), src/churches/churches-domain/service/churhes-domain.service.ts(cleanupExpiredTrials)
 */
describe('만료된 무료체험 정리', () => {
  // 대상: 필터 3조건(isFreeTrial·trialEndsAt 과거·active)을 모두 만족하는 교회 소유 구독
  // 비대상: 대상과 같은 모양에서 필터 조건을 하나씩만 어긴 교회 소유 구독 3건
  //   (trialEndsAt 미래 / isFreeTrial false / status expired) — 조건 하나가 빠지면 그 조건을 어긴 비대상이 정리돼 드러난다
  async function seedTargetAndNonTargets() {
    const past = new Date(Date.now() - DAY_MS);
    const target = await createChurchWithOwner(getCtx().dataSource, {
      subscription: { trialEndsAt: past },
    });
    const nonTargets = [
      await createChurchWithOwner(getCtx().dataSource, {
        subscription: { trialEndsAt: new Date(Date.now() + DAY_MS) },
      }),
      await createChurchWithOwner(getCtx().dataSource, {
        subscription: { isFreeTrial: false, trialEndsAt: past },
      }),
      await createChurchWithOwner(getCtx().dataSource, {
        subscription: { status: SubscriptionStatus.EXPIRED, trialEndsAt: past },
      }),
    ];
    return { target, nonTargets };
  }

  // 대상 1건만 정리되고 비대상 3건은 그대로인지 확인하는 공통 단언
  async function expectOnlyTargetCleaned({
    target,
    nonTargets,
  }: Awaited<ReturnType<typeof seedTargetAndNonTargets>>) {
    expect(await findChurch(target.church.id)).toBeNull();
    expect((await findUser(target.owner.id)).role).toBe(UserRole.NONE);
    expect(await findSubscription(target.subscription.id)).toMatchObject({
      status: SubscriptionStatus.EXPIRED,
      isCurrent: false,
    });

    for (const nonTarget of nonTargets) {
      expect(await findChurch(nonTarget.church.id)).not.toBeNull();
      expect((await findUser(nonTarget.owner.id)).role).toBe(UserRole.OWNER);
      expect(await findSubscription(nonTarget.subscription.id)).toMatchObject({
        status: nonTarget.subscription.status,
        isCurrent: true,
      });
    }
  }

  // 검증: 대상이 없으면 아무것도 바꾸지 않는다
  // 준비: 시각 고정, 필터 조건을 모두 만족하지 않는 구독(trialEndsAt 없음)의 교회 1개
  // 기대: 200, expiredCount 0, 교회·사용자·구독 그대로
  it('대상 없음 → 200 { expiredCount: 0 }', async () => {
    freezeTime(NOW);
    const { owner, church, subscription } = await createChurchWithOwner(
      getCtx().dataSource,
    );

    const res = await http(getCtx()).delete(
      '/subscribe/cleanup/manual/expired-trials',
    );

    expect(res.status).toBe(200);
    expect(res.body.expiredCount).toBe(0);
    expect(await findChurch(church.id)).not.toBeNull();
    expect((await findUser(owner.id)).role).toBe(UserRole.OWNER);
    expect((await findSubscription(subscription.id)).status).toBe(
      SubscriptionStatus.ACTIVE,
    );
  });

  // 검증: 운영에서는 없는 주소로 응답하고 아무것도 정리하지 않는다
  // 준비: 시각 고정, 정리 대상(trialEndsAt 하루 전) 1건, NODE_ENV=production
  // 기대: 404, 교회 그대로·소유자 role owner·구독 active
  it('운영 환경 → 404, 대상이 있어도 그대로', async () => {
    freezeTime(NOW);
    const { target } = await seedTargetAndNonTargets();

    const res = await asProduction(() =>
      http(getCtx()).delete('/subscribe/cleanup/manual/expired-trials'),
    );

    expect(res.status).toBe(404);
    expect(await findChurch(target.church.id)).not.toBeNull();
    expect((await findUser(target.owner.id)).role).toBe(UserRole.OWNER);
    expect((await findSubscription(target.subscription.id)).status).toBe(
      SubscriptionStatus.ACTIVE,
    );
  });

  // 검증: 대상 교회가 삭제되고 사용자·구독이 정리된다
  // 준비: 시각 고정, 대상(trialEndsAt 하루 전) 1건 + 필터 조건을 하나씩 어긴 비대상 3건
  //   (trialEndsAt 하루 뒤 / isFreeTrial false / status expired)
  // 기대: 200 expiredCount 1, 대상 교회 행 없음·소유자 role none·구독 expired(isCurrent false),
  //   비대상 3건은 교회·소유자 role owner·구독 status 그대로
  // (trialEndsAt 에 값을 채우는 코드가 없어 실제 운영에서는 대상이 생기지 않는다)
  it('대상 1건·비대상 3건 → expiredCount 1, 대상만 정리', async () => {
    freezeTime(NOW);
    const seeded = await seedTargetAndNonTargets();

    const res = await http(getCtx()).delete(
      '/subscribe/cleanup/manual/expired-trials',
    );

    expect(res.status).toBe(200);
    expect(res.body.expiredCount).toBe(1);
    expect(typeof res.body.timestamp).toBe('string');
    await expectOnlyTargetCleaned(seeded);
  });

  // 검증: 크론 메서드도 같은 대상만 같은 방식으로 정리한다
  // 준비: 시각 고정, 위와 같은 대상 1건·비대상 3건, 모듈에서 꺼낸 SubscriptionCronService 직접 호출
  // 기대: 반환값 없이 끝나고(void) 대상 교회 삭제·소유자 role none·구독 expired, 비대상 3건은 그대로
  it('cleanupExpiredTrialsAuto() 직접 호출 → 같은 결과', async () => {
    freezeTime(NOW);
    const seeded = await seedTargetAndNonTargets();

    const result = await getCtx()
      .moduleRef.get(SubscriptionCronService)
      .cleanupExpiredTrialsAuto();

    expect(result).toBeUndefined();
    await expectOnlyTargetCleaned(seeded);
  });
});
