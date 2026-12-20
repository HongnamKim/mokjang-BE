/**
 * 공용 픽스처(test/support/fixtures) 자체 검증: 픽스처가 만든 상태가 실제 가드·도메인 서비스가 요구하는 조건과 맞는지,
 * resetState 가 가드 캐시까지 비워 테스트 사이에 상태가 새지 않는지 확인한다.
 * (가드별 차단 동작은 각 도메인의 접근 정책 표 테스트, 하네스 자체는 harness.e2e-spec.ts 에서 다룬다)
 */
import { differenceInYears } from 'date-fns';
import { resetState, useTestApp } from '../../support/app';
import { http } from '../../support/http';
import {
  createChurchWithOwner,
  createManager,
  createTrialSubscription,
  createUser,
} from '../../support/fixtures';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { ManagerException } from '../../../src/manager/exception/manager.exception';
import { DomainAction } from '../../../src/permission/const/domain-action.enum';
import { DomainType } from '../../../src/permission/const/domain-type.enum';
import { PermissionTemplateModel } from '../../../src/permission/entity/permission-template.entity';
import { PlanMemberSize } from '../../../src/subscription/const/plan-member-size.enum';
import { SubscriptionPlan } from '../../../src/subscription/const/subscription-plan.enum';
import { SubscriptionStatus } from '../../../src/subscription/const/subscription-status.enum';
import { SubscriptionModel } from '../../../src/subscription/entity/subscription.entity';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

/**
 * 공용 픽스처 — createChurchWithOwner / createManager / createTrialSubscription, resetState 의 가드 캐시 초기화
 *
 * [접근 정책]
 * - 확인 대상 라우트: GET /churches/:churchId (ChurchReadGuard = AccessTokenGuard → ChurchManagerGuard)
 * - ChurchManagerGuard 는 소유자도 예외 없이 role ∈ {owner, manager}, leftAt IS NULL, isPermissionActive = true,
 *   교인(Member)과 연결된 ChurchUser 를 요구한다 (ManagerDomainService.findManagerForPermissionCheck)
 * - ChurchManagerGuard 는 교회를 `church-<churchId>`, 관리자를 `manager-<userId>` 키로 캐시(TTL 5분)한다
 *
 * [비즈니스 정책]
 * - 소유자 픽스처는 POST /churches 결과와 같은 상태(구독 active, 교회 memberCount 1, 소유자 교인·ChurchUser(owner), user.role owner)
 * - 무료체험 구독 픽스처는 SubscriptionDomainService.createFreeTrial 과 같은 값
 *
 * [근거] test/support/fixtures/*.ts, src/permission/guard/church-manager.guard.ts,
 *   src/manager/manager-domain/service/manager-domain.service.ts, src/churches/service/churches.service.ts(createChurch),
 *   src/subscription/subscription-domain/service/subscription-domain.service.ts(createFreeTrial)
 */
describe('공용 픽스처', () => {
  // 검증: createChurchWithOwner 의 소유자가 관리자 가드 조건을 모두 갖추고, 저장 상태가 교회 생성 결과와 같다
  // 준비: createChurchWithOwner 기본값
  // 기대: GET /churches/:id 200, body.id·name 이 교회 값 / DB: 구독 active, 교회 memberCount 1, user.role owner,
  //       ChurchUser(owner, isPermissionActive, 소유자 교인과 연결)
  it('createChurchWithOwner의 소유자는 관리자 가드를 통과한다', async () => {
    const { dataSource } = getCtx();
    const { owner, church, subscription, ownerChurchUser, ownerMember } =
      await createChurchWithOwner(dataSource);

    const res = await http(getCtx()).get(`/churches/${church.id}`, {
      as: owner.id,
    });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(church.id);
    expect(res.body.name).toBe(church.name);

    const savedSubscription = await dataSource
      .getRepository(SubscriptionModel)
      .findOneByOrFail({ id: subscription.id });
    expect(savedSubscription.status).toBe(SubscriptionStatus.ACTIVE);
    const savedChurch = await dataSource
      .getRepository(ChurchModel)
      .findOneByOrFail({ id: church.id });
    expect(savedChurch).toMatchObject({
      memberCount: 1,
      ownerUserId: owner.id,
      subscriptionId: subscription.id,
    });
    expect(savedChurch.joinCode).toHaveLength(6);
    const savedOwner = await dataSource
      .getRepository(UserModel)
      .findOneByOrFail({ id: owner.id });
    expect(savedOwner.role).toBe(UserRole.OWNER);
    const savedChurchUser = await dataSource
      .getRepository(ChurchUserModel)
      .findOneByOrFail({ id: ownerChurchUser.id });
    expect(savedChurchUser).toMatchObject({
      churchId: church.id,
      userId: owner.id,
      memberId: ownerMember.id,
      role: ChurchUserRole.OWNER,
      isPermissionActive: true,
      leftAt: null,
    });
  });

  // 검증: createManager 기본값(권한 활성, 교인 연결)이 관리자 가드 조건을 모두 갖춘다
  // 준비: 소유자가 있는 교회, 기본값 관리자
  // 기대: 관리자 토큰으로 GET /churches/:id 200, body.id 가 교회 id / 관리자 user.role manager, ChurchUser role manager·memberId 연결
  it('createManager 기본값은 관리자 가드를 통과한다', async () => {
    const { dataSource } = getCtx();
    const { church } = await createChurchWithOwner(dataSource);
    const { user, churchUser, member } = await createManager(
      dataSource,
      church,
    );

    const res = await http(getCtx()).get(`/churches/${church.id}`, {
      as: user.id,
    });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(church.id);
    expect(user.role).toBe(UserRole.MANAGER);
    expect(member).not.toBeNull();
    expect(churchUser).toMatchObject({
      role: ChurchUserRole.MANAGER,
      isPermissionActive: true,
      memberId: member!.id,
    });
  });

  // 검증: linkMember:false 로 만든 관리자는 교인 미연결 상태라 관리자 가드에서 막힌다
  // 준비: 소유자가 있는 교회, linkMember:false 관리자
  // 기대: 403, message 가 ManagerException.NOT_LINKED, 반환된 member null·ChurchUser memberId null
  it('linkMember:false 관리자는 교인 미연결로 403', async () => {
    const { dataSource } = getCtx();
    const { church } = await createChurchWithOwner(dataSource);
    const { user, churchUser, member } = await createManager(
      dataSource,
      church,
      { linkMember: false },
    );

    const res = await http(getCtx()).get(`/churches/${church.id}`, {
      as: user.id,
    });

    expect(res.status).toBe(403);
    expect(res.body.message).toBe(ManagerException.NOT_LINKED);
    expect(member).toBeNull();
    expect(churchUser.memberId).toBeNull();
  });

  // 검증: createTrialSubscription 이 무료체험 생성(createFreeTrial)과 같은 값을 저장한다
  // 준비: 사용자 1명
  // 기대: DB 값 status pending, currentPlan freeTrial, isFreeTrial·paymentSuccess·isCurrent true,
  //       maxMembers = PlanMemberSize[freeTrial], userId, 기간 99년 이상
  it('createTrialSubscription은 무료체험 생성 값과 같다', async () => {
    const { dataSource } = getCtx();
    const user = await createUser(dataSource);

    const subscription = await createTrialSubscription(dataSource, user);

    const saved = await dataSource
      .getRepository(SubscriptionModel)
      .findOneByOrFail({ id: subscription.id });
    expect(saved).toMatchObject({
      userId: user.id,
      status: SubscriptionStatus.PENDING,
      currentPlan: SubscriptionPlan.FREE_TRIAL,
      isFreeTrial: true,
      paymentSuccess: true,
      isCurrent: true,
      maxMembers: PlanMemberSize[SubscriptionPlan.FREE_TRIAL],
    });
    expect(
      differenceInYears(saved.currentPeriodEnd, saved.currentPeriodStart),
    ).toBeGreaterThanOrEqual(99);
  });

  // 검증: units 를 주면 시드된 permission_unit 에서 해당 유닛을 찾아 권한 템플릿을 만들고 관리자에게 연결한다
  // 준비: 소유자가 있는 교회, units [[member, read]] 관리자
  // 기대: DB 의 템플릿 permissionUnits 1개(domain member, action read), ChurchUser.permissionTemplateId 가 템플릿 id
  it('createManager의 units는 시드된 permission_unit으로 템플릿을 만든다', async () => {
    const { dataSource } = getCtx();
    const { church } = await createChurchWithOwner(dataSource);

    const { churchUser, template } = await createManager(dataSource, church, {
      units: [[DomainType.MEMBER, DomainAction.READ]],
    });

    expect(template).not.toBeNull();
    const saved = await dataSource
      .getRepository(PermissionTemplateModel)
      .findOneOrFail({
        where: { id: template!.id },
        relations: { permissionUnits: true },
      });
    expect(saved.churchId).toBe(church.id);
    expect(saved.permissionUnits).toHaveLength(1);
    expect(saved.permissionUnits[0]).toMatchObject({
      domain: DomainType.MEMBER,
      action: DomainAction.READ,
    });
    const savedChurchUser = await dataSource
      .getRepository(ChurchUserModel)
      .findOneByOrFail({ id: churchUser.id });
    expect(savedChurchUser.permissionTemplateId).toBe(template!.id);
  });

  // 검증: resetState 가 가드 캐시(church-<id>, manager-<userId>)를 비워, ID 가 다시 1부터 시작하는 다음 테스트에서
  //   이전 테스트의 캐시가 쓰이지 않는다
  //   - 교회 A 를 조회하면 ChurchManagerGuard 가 church-1, manager-<A 소유자 id> 를 캐시한다
  //   - 초기화 후 A 소유자와 같은 id 의 사용자는 교회 B 에 속하지 않는다. manager-<id> 캐시가 남아 있으면 이 사용자가 통과(200)해 버린다
  //   - B 소유자의 조회 결과(name 'B')는 응답을 DB 에서 읽으므로 church-1 캐시가 남아도 같다. 캐시가 남았는지는 위 403 단언이 잡는다
  // 준비: 교회 A(name 'A') 소유자로 GET /churches/1 → resetState → 사용자 1명(A 소유자와 같은 id), 교회 B(name 'B', 같은 id 1)
  // 기대: 초기화 전 200 name 'A' / 초기화 후 A 소유자 id 의 사용자는 403 ManagerException.FORBIDDEN, B 소유자는 200 name 'B'
  it('resetState 후 같은 id의 교회·사용자에 이전 테스트의 가드 캐시가 쓰이지 않는다', async () => {
    const ctx = getCtx();
    const { owner: ownerA, church: churchA } = await createChurchWithOwner(
      ctx.dataSource,
      { church: { name: 'A' } },
    );
    const resA = await http(ctx).get(`/churches/${churchA.id}`, {
      as: ownerA.id,
    });
    expect(resA.status).toBe(200);
    expect(resA.body.name).toBe('A');

    await resetState(ctx);

    const stranger = await createUser(ctx.dataSource);
    const { owner: ownerB, church: churchB } = await createChurchWithOwner(
      ctx.dataSource,
      { church: { name: 'B' } },
    );
    expect(stranger.id).toBe(ownerA.id);
    expect(churchB.id).toBe(churchA.id);

    const resStranger = await http(ctx).get(`/churches/${churchB.id}`, {
      as: stranger.id,
    });
    expect(resStranger.status).toBe(403);
    expect(resStranger.body.message).toBe(ManagerException.FORBIDDEN);

    const resB = await http(ctx).get(`/churches/${churchB.id}`, {
      as: ownerB.id,
    });
    expect(resB.status).toBe(200);
    expect(resB.body.id).toBe(churchB.id);
    expect(resB.body.name).toBe('B');
  });
});
