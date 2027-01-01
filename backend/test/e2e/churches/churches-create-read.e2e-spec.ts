/**
 * churches 도메인의 목록 조회(GET /churches), 생성(POST /churches), 단건 조회(GET /churches/:churchId),
 * 구독 조회(GET /churches/:churchId/subscription)를 현재 동작 그대로 고정한다.
 * (가드 구성은 churches-access-policy.e2e-spec.ts 의 접근 정책 표가 다루므로 이 파일은 가드를 통과한 뒤의 동작만 다룬다.
 *  단, 표가 잡지 못하는 "구독 검사 없음"은 이 파일의 "구독 만료여도 200" 케이스가 고정한다)
 */
import { useTestApp } from '../../support/app';
import { freezeTime } from '../../support/clock';
import {
  createChurchWithOwner,
  createManager,
  createTrialSubscription,
  createUser,
} from '../../support/fixtures';
import { http } from '../../support/http';
import { expectStoredPhone } from '../../support/stored-phone';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchException } from '../../../src/churches/const/exception/church.exception';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { MemberModel } from '../../../src/members/entity/member.entity';
import { SubscriptionStatus } from '../../../src/subscription/const/subscription-status.enum';
import { SubscriptionModel } from '../../../src/subscription/entity/subscription.entity';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

// 실제 오늘이 아닌 날(KST 정오). 무료체험 구독 기간(currentPeriodStart ≤ now ≤ currentPeriodEnd) 판정에 쓰이는 JS Date 만 고정한다
const NOW = '2025-06-15T03:00:00Z';
const DAY_MS = 24 * 60 * 60 * 1000;

// ChurchesService.createChurch 가 상수 없이 직접 쓰는 문구
const HAS_CHURCH_MESSAGE =
  '소속된 교회가 있는 사용자는 교회를 생성할 수 없습니다.';
// SubscriptionDomainService.findTrialSubscription 이 상수 없이 직접 쓰는 문구
const SUBSCRIPTION_NOT_FOUND_MESSAGE = '구독 정보를 찾을 수 없습니다.';
// ChurchesDomainService.generateChurchJoinCode 의 문자 집합(헷갈리는 0·O·1·I 제외) 6자
const JOIN_CODE_PATTERN = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

const churches = () => getCtx().dataSource.getRepository(ChurchModel);
const findChurch = (id: number) => churches().findOneOrFail({ where: { id } });
const findUser = (id: number) =>
  getCtx().dataSource.getRepository(UserModel).findOneOrFail({ where: { id } });
const findSubscription = (id: number) =>
  getCtx()
    .dataSource.getRepository(SubscriptionModel)
    .findOneOrFail({ where: { id } });

// CreateChurchDto 를 만족하는 body (detailAddress 는 선택)
const validBody = (overrides: Record<string, unknown> = {}) => ({
  name: '새로운교회',
  denomination: '장로교',
  identifyNumber: '123-45-67890',
  phone: '02-123-4567',
  address: '서울시 어딘구 어딘로 1',
  pastor: '김목사',
  ...overrides,
});

/**
 * GET /churches
 *
 * [접근 정책] 가드 없음 — 인증 없이 호출된다 (접근 정책 표 참고)
 * [입력 검증] 없음
 * [비즈니스 정책]
 * - 삭제(soft delete)되지 않은 교회를 최대 5개까지 돌려준다(정렬 지정 없음)
 * - 각 항목은 id·createdAt 과 구독 전체(subscription)만 담는다
 *
 * [근거] src/churches/controller/churches.controller.ts(getAllChurches),
 *   src/churches/churches-domain/service/churhes-domain.service.ts(findAllChurches)
 */
describe('GET /churches', () => {
  // 검증: 목록은 5개까지만, 삭제된 교회는 빠지고, 각 항목은 { id, createdAt, subscription } 이다
  // 준비: 교회 7개를 만들고 그중 1개를 soft delete (살아 있는 교회가 6개라 take: 5 가 없으면 6개가 나온다)
  // 기대: 인증 없이 200, 5개(정렬 지정이 없어 어느 5개인지는 단언하지 않음), 삭제된 교회 id 없음,
  //   항목 키가 id·createdAt·subscription, subscription 에 구독 id·status
  it('교회 7개(1개 soft delete) → 200, 삭제된 교회 제외 최대 5개, { id, createdAt, subscription }', async () => {
    const scenes: Awaited<ReturnType<typeof createChurchWithOwner>>[] = [];
    for (let i = 0; i < 7; i++) {
      scenes.push(await createChurchWithOwner(getCtx().dataSource));
    }
    const deleted = scenes[2].church;
    await churches().softDelete(deleted.id);

    const res = await http(getCtx()).get('/churches');

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(5);
    expect(res.body.map((c: { id: number }) => c.id)).not.toContain(deleted.id);
    const subscriptionByChurchId = new Map(
      scenes.map((s) => [s.church.id, s.subscription]),
    );
    for (const item of res.body) {
      expect(Object.keys(item).sort()).toEqual(
        ['createdAt', 'id', 'subscription'].sort(),
      );
      expect(item.subscription).toMatchObject({
        id: subscriptionByChurchId.get(item.id)!.id,
        status: SubscriptionStatus.ACTIVE,
      });
    }
  });
});

/**
 * POST /churches
 *
 * [접근 정책] AccessTokenGuard → UserGuard (접근 정책 표 참고)
 * [입력 검증] CreateChurchDto — name·denomination·identifyNumber·phone·address 는 문자열·비어 있지 않음·50자 이하,
 *   pastor 는 문자열·30자 이하(빈 문자열 허용), detailAddress 는 생략 가능하되 null 은 불가(문자열·비어 있지 않음·50자 이하)
 * [비즈니스 정책]
 * - 사용자 role 이 none 이 아니면(교회 소속) 409
 * - 사용자의 무료체험 구독(isFreeTrial, 기간 안)이 없으면 404
 * - 같은 name + identifyNumber 의 (삭제되지 않은) 교회가 있으면 409
 * - 통과하면 한 트랜잭션에서: 교회 생성(고유 6자 joinCode, ownerUserId, subscriptionId) → 구독 status active →
 *   소유자 교인(Member, 사용자의 이름·휴대폰) 생성 → 교회 memberCount +1 → ChurchUser(owner) 생성 → users.role owner
 *
 * [근거] src/churches/service/churches.service.ts(createChurch), src/churches/churches-domain/service/churhes-domain.service.ts(createChurch),
 *   src/subscription/subscription-domain/service/subscription-domain.service.ts(findTrialSubscription),
 *   src/churches/dto/request/create-church.dto.ts
 */
describe('POST /churches', () => {
  // role none + 무료체험 구독(pending)을 가진 사용자
  async function createTrialUser() {
    const user = await createUser(getCtx().dataSource);
    const subscription = await createTrialSubscription(
      getCtx().dataSource,
      user,
    );
    return { user, subscription };
  }

  // 검증: 정상 생성 흐름 전체와 부수 효과
  // 준비: 시각 고정, role none 사용자 + 무료체험 구독(pending)
  // 기대: 201, 응답은 저장이 끝난 교회(joinCode·memberCount 1, 내부 값 dailyRequestAttempts·lastRequestDate 없음). DB 교회(입력값·ownerUserId·subscriptionId·joinCode 형식·memberCount 1),
  //   구독 active, Member(사용자의 name·mobilePhone, DB 에는 암호문과 해시), ChurchUser(owner·권한 활성·memberId), users.role owner
  it('role none + 무료체험 구독 → 201, 교회·구독 active·교인·ChurchUser(owner)·role owner', async () => {
    freezeTime(NOW);
    const { user, subscription } = await createTrialUser();
    const body = validBody({ detailAddress: '3층' });

    const res = await http(getCtx()).post('/churches', body, { as: user.id });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      ...body,
      ownerUserId: user.id,
      subscriptionId: subscription.id,
      memberCount: 1,
    });
    expect(res.body.joinCode).toMatch(JOIN_CODE_PATTERN);
    expect(res.body).not.toHaveProperty('dailyRequestAttempts');
    expect(res.body).not.toHaveProperty('lastRequestDate');

    const church = await findChurch(res.body.id);
    expect(church).toMatchObject({
      ...body,
      ownerUserId: user.id,
      subscriptionId: subscription.id,
      memberCount: 1,
    });
    expect(church.joinCode).toBe(res.body.joinCode);
    expect(church.joinCode).toMatch(JOIN_CODE_PATTERN);

    expect((await findSubscription(subscription.id)).status).toBe(
      SubscriptionStatus.ACTIVE,
    );

    const members = await getCtx()
      .dataSource.getRepository(MemberModel)
      .find({ where: { churchId: church.id } });
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      name: user.name,
      mobilePhone: user.mobilePhone,
    });
    await expectStoredPhone(
      getCtx().dataSource,
      MemberModel,
      members[0].id,
      user.mobilePhone,
    );

    const churchUsers = await getCtx()
      .dataSource.getRepository(ChurchUserModel)
      .find({ where: { churchId: church.id } });
    expect(churchUsers).toHaveLength(1);
    expect(churchUsers[0]).toMatchObject({
      userId: user.id,
      role: ChurchUserRole.OWNER,
      isPermissionActive: true,
      memberId: members[0].id,
    });

    expect((await findUser(user.id)).role).toBe(UserRole.OWNER);
  });

  // 검증: 이미 교회에 소속된 사용자는 만들 수 없다
  // 준비: 교회 관리자(role manager)
  // 기대: 409 와 코드에 직접 적힌 문구, 교회 수 그대로(소유자의 교회 1개)
  it('role manager → 409, 교회 생성 안 됨', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const { user } = await createManager(getCtx().dataSource, church);

    const res = await http(getCtx()).post('/churches', validBody(), {
      as: user.id,
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(HAS_CHURCH_MESSAGE);
    expect(await churches().count()).toBe(1);
  });

  // 검증: 무료체험 구독이 없으면 만들 수 없다
  // 준비: role none 사용자, 구독 없음
  // 기대: 404 와 코드에 직접 적힌 문구, 교회·사용자 role 그대로
  it('무료체험 구독 없음 → 404, 교회 생성 안 됨', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await http(getCtx()).post('/churches', validBody(), {
      as: user.id,
    });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(SUBSCRIPTION_NOT_FOUND_MESSAGE);
    expect(await churches().count()).toBe(0);
    expect((await findUser(user.id)).role).toBe(UserRole.NONE);
  });

  // 검증: 기간이 끝난 무료체험 구독은 쓸 수 없다 (findTrialSubscription 의 currentPeriodEnd ≥ 지금 조건)
  // 준비: 시각 고정, 무료체험 구독의 currentPeriodEnd 를 하루 전으로
  // 기대: 404 같은 문구, 교회 없음, 구독 status 그대로 pending
  it('currentPeriodEnd 지난 무료체험 → 404', async () => {
    freezeTime(NOW);
    const user = await createUser(getCtx().dataSource);
    const subscription = await createTrialSubscription(
      getCtx().dataSource,
      user,
      { currentPeriodEnd: new Date(Date.now() - DAY_MS) },
    );

    const res = await http(getCtx()).post('/churches', validBody(), {
      as: user.id,
    });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(SUBSCRIPTION_NOT_FOUND_MESSAGE);
    expect(await churches().count()).toBe(0);
    expect((await findSubscription(subscription.id)).status).toBe(
      SubscriptionStatus.PENDING,
    );
  });

  // 검증: 같은 이름 + 고유번호 교회가 있으면 만들 수 없다
  // 준비: 시각 고정, 같은 name·identifyNumber 교회가 이미 있고, 새 사용자는 무료체험 구독 보유
  // 기대: 409 ChurchException.ALREADY_EXIST, 교회 수 그대로(1), 구독 status 그대로 pending, 사용자 role none
  it('같은 name + identifyNumber 교회 존재 → 409', async () => {
    freezeTime(NOW);
    const body = validBody();
    await createChurchWithOwner(getCtx().dataSource, {
      church: { name: body.name, identifyNumber: body.identifyNumber },
    });
    const { user, subscription } = await createTrialUser();

    const res = await http(getCtx()).post('/churches', body, { as: user.id });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(ChurchException.ALREADY_EXIST);
    expect(await churches().count()).toBe(1);
    expect((await findSubscription(subscription.id)).status).toBe(
      SubscriptionStatus.PENDING,
    );
    expect((await findUser(user.id)).role).toBe(UserRole.NONE);
  });
});

/**
 * POST /churches 입력 검증
 *
 * [접근 정책] AccessTokenGuard → UserGuard (접근 정책 표 참고)
 * [입력 검증] 위 POST /churches 의 입력 검증 참고. 검증 실패는 서비스 실행 전 400 이라 교회가 만들어지지 않는다
 * [비즈니스 정책] 검증을 통과하면 위 POST /churches 와 같다
 *
 * [근거] src/churches/dto/request/create-church.dto.ts, src/common/decorator/validator/is-optional-not.null.validator.ts
 */
describe('POST /churches 입력 검증', () => {
  // 검증용 사용자: role none + 기간 안의 무료체험 구독
  async function createTrialUserId() {
    const user = await createUser(getCtx().dataSource);
    await createTrialSubscription(getCtx().dataSource, user);
    return user.id;
  }

  // 검증: name 은 50자까지
  // 준비: name 51자
  // 기대: 400, 교회 없음
  it('name 51자 → 400', async () => {
    freezeTime(NOW);
    const userId = await createTrialUserId();

    const res = await http(getCtx()).post(
      '/churches',
      validBody({ name: '가'.repeat(51) }),
      { as: userId },
    );

    expect(res.status).toBe(400);
    expect(await churches().count()).toBe(0);
  });

  // 검증: pastor 는 30자까지
  // 준비: pastor 31자
  // 기대: 400, 교회 없음
  it('pastor 31자 → 400', async () => {
    freezeTime(NOW);
    const userId = await createTrialUserId();

    const res = await http(getCtx()).post(
      '/churches',
      validBody({ pastor: '가'.repeat(31) }),
      { as: userId },
    );

    expect(res.status).toBe(400);
    expect(await churches().count()).toBe(0);
  });

  // 검증: pastor 는 IsNotEmpty 가 없어 빈 문자열이 허용된다
  // 준비: pastor ''
  // 기대: 201, DB 교회 pastor ''
  it("pastor '' → 201", async () => {
    freezeTime(NOW);
    const userId = await createTrialUserId();

    const res = await http(getCtx()).post(
      '/churches',
      validBody({ pastor: '' }),
      { as: userId },
    );

    expect(res.status).toBe(201);
    expect((await findChurch(res.body.id)).pastor).toBe('');
  });

  // 검증: detailAddress 는 생략은 되지만 null 은 안 된다 (IsOptionalNotNull)
  // 준비: detailAddress null
  // 기대: 400, 교회 없음
  it('detailAddress null → 400', async () => {
    freezeTime(NOW);
    const userId = await createTrialUserId();

    const res = await http(getCtx()).post(
      '/churches',
      validBody({ detailAddress: null }),
      { as: userId },
    );

    expect(res.status).toBe(400);
    expect(await churches().count()).toBe(0);
  });

  // 검증: address 는 필수
  // 준비: address 없는 body
  // 기대: 400, 교회 없음
  it('address 누락 → 400', async () => {
    freezeTime(NOW);
    const userId = await createTrialUserId();
    const { address: _address, ...body } = validBody();

    const res = await http(getCtx()).post('/churches', body, { as: userId });

    expect(res.status).toBe(400);
    expect(await churches().count()).toBe(0);
  });
});

/**
 * GET /churches/:churchId
 *
 * [접근 정책] AccessTokenGuard → ChurchManagerGuard (접근 정책 표 참고. 구독은 검사하지 않는다)
 * [입력 검증] churchId 가 숫자가 아니면 400. ParseIntPipe 보다 먼저 도는 가드가 같은 검사를 한다
 * [비즈니스 정책]
 * - 교회 필드(@Exclude 가 붙은 dailyRequestAttempts·lastRequestDate 는 제외)와 구독의 일부 필드(status·currentPeriodStart·currentPeriodEnd·nextBillingDate·isFreeTrial·trialEndsAt)를 돌려준다
 * - 구독이 만료돼도 조회된다
 *
 * [근거] src/churches/controller/churches.controller.ts(getChurchById), src/churches/service/churches.service.ts(getChurchById),
 *   src/churches/churches-domain/service/churhes-domain.service.ts(findChurchById), src/permission/guard/church-manager.guard.ts
 */
describe('GET /churches/:churchId', () => {
  // 검증: 관리자가 조회하면 교회 필드와 구독 일부 필드가 온다
  // 준비: 교회 + 소유자, 관리자 1명(manager 토큰으로 조회)
  // 기대: 200, 교회 id·name·joinCode·ownerUserId·memberCount, subscription 은 6개 키만(id 없음),
  //   내부 값 dailyRequestAttempts·lastRequestDate 는 없음
  it('관리자 → 200, 교회 필드 + 구독 6개 필드', async () => {
    const { church, subscription } = await createChurchWithOwner(
      getCtx().dataSource,
    );
    const { user: manager } = await createManager(getCtx().dataSource, church);

    const res = await http(getCtx()).get(`/churches/${church.id}`, {
      as: manager.id,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: church.id,
      name: church.name,
      joinCode: church.joinCode,
      ownerUserId: church.ownerUserId,
      memberCount: church.memberCount,
    });
    expect(Object.keys(res.body.subscription).sort()).toEqual(
      [
        'currentPeriodEnd',
        'currentPeriodStart',
        'isFreeTrial',
        'nextBillingDate',
        'status',
        'trialEndsAt',
      ].sort(),
    );
    expect(res.body.subscription).toMatchObject({
      status: SubscriptionStatus.ACTIVE,
      isFreeTrial: true,
      currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
    });
    expect(res.body).not.toHaveProperty('dailyRequestAttempts');
    expect(res.body).not.toHaveProperty('lastRequestDate');
  });

  // 검증: 구독 검사가 없어 만료된 교회도 소유자가 조회할 수 있다 (표가 잡지 못하는 "SubscriptionGuard 없음")
  // 준비: 구독 status expired 교회, 소유자 토큰
  // 기대: 200, 응답 subscription.status expired
  it('구독 만료(status expired)여도 200', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource, {
      subscription: { status: SubscriptionStatus.EXPIRED },
    });

    const res = await http(getCtx()).get(`/churches/${church.id}`, {
      as: owner.id,
    });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(church.id);
    expect(res.body.subscription.status).toBe(SubscriptionStatus.EXPIRED);
  });

  // 검증: 숫자가 아닌 churchId 는 DB 를 조회하기 전에 가드에서 거부된다 (ChurchManagerGuard·ChurchOwnerGuard 둘 다)
  // 준비: 소유자 토큰, 숫자로 시작하는 값('1abc')도 포함
  // 기대: 400, ParseIntPipe 와 같은 메시지('데이터베이스 에러'가 아님)
  it.each([
    ['ChurchManagerGuard', '/churches/abc'],
    ['ChurchManagerGuard', '/churches/1abc'],
    ['ChurchOwnerGuard', '/churches/abc/subscription'],
    ['ChurchOwnerGuard', '/churches/1abc/subscription'],
  ])('숫자가 아닌 churchId (%s) GET %s → 400', async (_guard, path) => {
    const { owner } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).get(path, { as: owner.id });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      message: 'Validation failed (numeric string is expected)',
      statusCode: 400,
    });
  });
});

/**
 * GET /churches/:churchId/subscription
 *
 * [접근 정책] AccessTokenGuard → ChurchOwnerGuard (접근 정책 표 참고. UserGuard·SubscriptionGuard 없음)
 * [입력 검증] 없음
 * [비즈니스 정책] 교회의 구독 전체를 { data, timestamp } 로 감싸 돌려준다. 구독이 만료돼도 조회된다
 *
 * [근거] src/churches/controller/churches.controller.ts(getChurchSubscription), src/churches/service/churches.service.ts(getChurchSubscription),
 *   src/churches/dto/response/get-church-subscription.dto.ts
 */
describe('GET /churches/:churchId/subscription', () => {
  // 검증: 소유자가 교회 구독을 조회한다
  // 준비: 교회 + 소유자(구독 active)
  // 기대: 200, { data: { id, status, currentPlan, ... }, timestamp }
  it('소유자 → 200 { data: 구독, timestamp }', async () => {
    const { owner, church, subscription } = await createChurchWithOwner(
      getCtx().dataSource,
    );

    const res = await http(getCtx()).get(
      `/churches/${church.id}/subscription`,
      {
        as: owner.id,
      },
    );

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: subscription.id,
      status: SubscriptionStatus.ACTIVE,
      currentPlan: subscription.currentPlan,
      isFreeTrial: true,
    });
    expect(typeof res.body.timestamp).toBe('string');
  });

  // 검증: 구독 검사가 없어 만료돼도 소유자가 조회할 수 있다 (표가 잡지 못하는 "SubscriptionGuard 없음")
  // 준비: 구독 status expired 교회, 소유자 토큰
  // 기대: 200, data.status expired
  it('구독 만료(status expired)여도 200', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource, {
      subscription: { status: SubscriptionStatus.EXPIRED },
    });

    const res = await http(getCtx()).get(
      `/churches/${church.id}/subscription`,
      {
        as: owner.id,
      },
    );

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe(SubscriptionStatus.EXPIRED);
  });
});
