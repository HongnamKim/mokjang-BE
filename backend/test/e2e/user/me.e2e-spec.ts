/**
 * user 도메인 내 정보·교회 탈퇴: 내 정보 조회(GET /users), 이름 수정(PATCH /users), 회원 탈퇴(DELETE /users),
 * 교회 탈퇴(PATCH /users/church/leave). 접근 정책 표와 각 엔드포인트의 입력 검증·비즈니스 정책을 현재 동작 그대로 고정한다.
 * (휴대폰 번호 변경 인증, 교회 가입 신청 조회·취소는 이 파일이 다루지 않는다)
 */
import { randomUUID } from 'crypto';
import { useTestApp } from '../../support/app';
import { describeAccessPolicy } from '../../support/access-policy';
import {
  createChurchWithOwner,
  createJoinRequest,
  createManager,
  createMobileVerification,
  createTrialSubscription,
  createUser,
  withdrawUser,
} from '../../support/fixtures';
import { http } from '../../support/http';
import { SsoEnum } from '../../../src/auth/const/enum/sso.enum';
import { ChurchJoinRequestStatusEnum } from '../../../src/church-join/const/church-join-request-status.enum';
import { ChurchJoinStatModel } from '../../../src/church-join/entity/church-join-stat.entity';
import { ChurchJoinModel } from '../../../src/church-join/entity/church-join.entity';
import { ChurchUserException } from '../../../src/church-user/exception/church-user.exception';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { MemberModel } from '../../../src/members/entity/member.entity';
import { MobileVerificationModel } from '../../../src/mobile-verification/entity/mobile-verification.entity';
import { DeviceModel } from '../../../src/notification/entity/device.entity';
import { PermissionScopeModel } from '../../../src/permission/entity/permission-scope.entity';
import { SubscriptionModel } from '../../../src/subscription/entity/subscription.entity';
import { UserException } from '../../../src/user/const/exception/user.exception';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

const users = () => getCtx().dataSource.getRepository(UserModel);
const churchUsers = () => getCtx().dataSource.getRepository(ChurchUserModel);

const findUser = (id: number) => users().findOneByOrFail({ id });
const findChurchUser = (id: number) =>
  churchUsers().findOneOrFail({ where: { id } });

/**
 * /users 내 정보 엔드포인트 접근 정책
 *
 * [접근 정책]
 * - GET /users: AccessTokenGuard 만 — UserGuard 가 없다
 * - PATCH /users, DELETE /users, PATCH /users/church/leave: AccessTokenGuard → UserGuard
 *   (UserGuard 는 토큰의 사용자 id 로 사용자를 조회하며, 없거나 탈퇴한 사용자는 404)
 *
 * [근거] src/user/controller/user.controller.ts, src/auth/guard/jwt.guard.ts, src/user/guard/user.guard.ts
 */
describeAccessPolicy('user 내 정보 접근 정책', getCtx, [
  {
    method: 'get',
    path: '/users',
    guards: ['access'],
    note: '내 정보 조회는 access 토큰만 필요(UserGuard 없음)',
  },
  {
    method: 'patch',
    path: '/users',
    guards: ['access', 'user'],
    note: '내 정보 수정은 access 토큰과 존재하는 사용자 필요',
  },
  {
    method: 'delete',
    path: '/users',
    guards: ['access', 'user'],
    note: '회원 탈퇴는 access 토큰과 존재하는 사용자 필요',
  },
  {
    method: 'patch',
    path: '/users/church/leave',
    guards: ['access', 'user'],
    note: '교회 탈퇴는 access 토큰과 존재하는 사용자 필요',
  },
]);

/**
 * GET /users
 *
 * [접근 정책] AccessTokenGuard 만 (위 접근 정책 표 참고)
 * [입력 검증] 없음 (토큰의 사용자 id 만 사용)
 * [비즈니스 정책]
 * - 사용자와 "탈퇴하지 않은(leftAt 없음)" ChurchUser 를 함께 돌려주고, ChurchUser 의 member 는 간단 정보 6개 필드만 담는다
 * - provider·providerId 는 응답에서 제외된다(provider 는 GET /me 에서만 나간다)
 * - 탈퇴한 사용자는 404(UserException.NOT_FOUND)
 *
 * [근거] src/user/controller/user.controller.ts(getUser), src/user/service/user.service.ts(getUserById),
 *   src/user/user-domain/service/user-domain.service.ts(findUserWithChurchUserById), src/user/entity/user.entity.ts,
 *   src/members/const/member-find-options.const.ts(MemberSimpleSelectQB)
 */
describe('GET /users', () => {
  // 검증: 교회에 속하지 않은 사용자의 내 정보
  // 준비: 교회 미소속 사용자 1명
  // 기대: 200, 사용자 기본 필드, churchUser 빈 배열, provider·providerId 없음
  it('교회 미소속 → 200, churchUser 빈 배열, provider·providerId 제외', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await http(getCtx()).get('/users', { as: user.id });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: user.id,
      name: user.name,
      mobilePhone: user.mobilePhone,
      mobilePhoneVerified: true,
      privacyPolicyAgreed: true,
      role: UserRole.NONE,
      hasUsedFreeTrial: false,
      churchUser: [],
    });
    expect(res.body).not.toHaveProperty('provider');
    expect(res.body).not.toHaveProperty('providerId');
  });

  // 검증: 교회 관리자의 내 정보에 소속 교인 간단 정보가 담긴다
  // 준비: 교회 + 관리자(교인 연결)
  // 기대: 200, churchUser 1건(id·role manager·leftAt 없음), member 키가 정확히 6개이고 id·name 이 교인과 일치
  it('교회 관리자 → churchUser[0].member 에 간단 정보 6개 필드', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const { user, churchUser, member } = await createManager(
      getCtx().dataSource,
      church,
    );

    const res = await http(getCtx()).get('/users', { as: user.id });

    expect(res.status).toBe(200);
    expect(res.body.role).toBe(UserRole.MANAGER);
    expect(res.body.churchUser).toHaveLength(1);
    expect(res.body.churchUser[0]).toMatchObject({
      id: churchUser.id,
      churchId: church.id,
      role: ChurchUserRole.MANAGER,
      leftAt: null,
    });
    const body = res.body.churchUser[0].member;
    expect(Object.keys(body).sort()).toEqual(
      [
        'id',
        'name',
        'profileImageUrl',
        'registeredAt',
        'groupRole',
        'ministryGroupRole',
      ].sort(),
    );
    expect(body).toMatchObject({ id: member!.id, name: member!.name });
  });

  // 검증: 교회를 탈퇴한(leftAt 있음) ChurchUser 는 조회에서 빠진다
  // 준비: 관리자 ChurchUser 에 leftAt 직접 설정
  // 기대: 200, churchUser 빈 배열
  it('탈퇴한 교회(leftAt 있음) → churchUser 에 없음', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const { user, churchUser } = await createManager(
      getCtx().dataSource,
      church,
    );
    await churchUsers().update(churchUser.id, { leftAt: new Date() });

    const res = await http(getCtx()).get('/users', { as: user.id });

    expect(res.status).toBe(200);
    expect(res.body.churchUser).toEqual([]);
  });

  // 검증: 탈퇴한 사용자는 조회되지 않는다
  // 준비: 탈퇴한 사용자
  // 기대: 404, message UserException.NOT_FOUND
  it('탈퇴한 사용자 → 404 UserException.NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);
    await withdrawUser(getCtx().dataSource, user);

    const res = await http(getCtx()).get('/users', { as: user.id });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(UserException.NOT_FOUND);
  });
});

/**
 * PATCH /users  (body { name })
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] name 은 문자열 필수. 정의되지 않은 필드는 400(forbidNonWhitelisted). 빈 문자열도 400
 * [비즈니스 정책] name 만 수정한다. 응답은 { data: 수정 후 사용자(소속 교회 정보 포함), timestamp }.
 *   수정이 한 건이라 트랜잭션 없이 실행한다
 *
 * [근거] src/user/controller/user.controller.ts(patchUser), src/user/dto/request/update-user-info.dto.ts,
 *   src/user/service/user.service.ts(updateUserInfo), src/user/dto/response/patch-user-response.dto.ts
 */
describe('PATCH /users', () => {
  const patch = (userId: number, body: object) =>
    http(getCtx()).patch('/users', body, { as: userId });

  // 검증: 이름 수정
  // 준비: 사용자 1명
  // 기대: 200, data.name 새 이름·data.id 일치·timestamp 존재, DB name 변경(다른 필드는 그대로)
  it('name 변경 → 200 { data, timestamp }, DB 반영', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await patch(user.id, { name: '새이름' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: user.id, name: '새이름' });
    expect(res.body.timestamp).toBeDefined();
    const saved = await findUser(user.id);
    expect(saved.name).toBe('새이름');
    expect(saved.mobilePhone).toBe(user.mobilePhone);
  });

  // 검증: 이름을 빈 문자열로 바꿀 수 없다
  // 준비: 사용자 1명
  // 기대: 400, DB name 그대로
  it("name '' → 400", async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await patch(user.id, { name: '' });

    expect(res.status).toBe(400);
    expect((await findUser(user.id)).name).toBe(user.name);
  });

  // 검증: name 누락
  // 준비: 사용자 1명
  // 기대: 400, DB name 그대로
  it('name 누락 → 400', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await patch(user.id, {});

    expect(res.status).toBe(400);
    expect((await findUser(user.id)).name).toBe(user.name);
  });

  // 검증: 정의되지 않은 필드(role)
  // 준비: 사용자 1명
  // 기대: 400, DB role·name 그대로
  it('정의되지 않은 필드 role → 400, 변경 없음', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await patch(user.id, { name: '새이름', role: UserRole.OWNER });

    expect(res.status).toBe(400);
    const saved = await findUser(user.id);
    expect(saved.role).toBe(UserRole.NONE);
    expect(saved.name).toBe(user.name);
  });
});

/**
 * DELETE /users  (회원 탈퇴)  body { appleAuthorizationCode? }
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] appleAuthorizationCode 는 생략 가능한 문자열. 정의되지 않은 필드 거부
 * [비즈니스 정책] (UserService.deleteUser 의 @Transactional 안에서 실행 — 도중 예외면 전체 롤백)
 * - 회원 행을 완전히 삭제한다. 교회 가입 정보·권한 범위·기기·가입 신청과 신청 횟수는 함께 삭제되고(FK CASCADE),
 *   휴대전화 인증 기록은 FK CASCADE 가 없어 먼저 직접 삭제한다
 * - 교회가 관리하는 기록은 남는다: 교인 명부(Member), 구독(userId 만 null)
 * - 교회 소유자는 탈퇴할 수 없다 → 409 UserException.OWNER_CANNOT_WITHDRAW, 아무것도 바뀌지 않는다
 * - 애플 회원이 코드를 보내면 애플 연결을 먼저 끊고, 실패하면 탈퇴하지 않는다. 코드가 없어도 탈퇴는 된다
 *   (애플 요청·응답의 세부 경우는 apple-revoke.service.spec.ts 가 다룬다)
 *
 * [근거] src/user/controller/user.controller.ts(deleteUser), src/user/service/user.service.ts(deleteUser),
 *   src/user/service/apple-revoke.service.ts(revoke), src/user/user-domain/service/user-domain.service.ts(deleteUser),
 *   docs/superpowers/specs/2027-01-01-account-deletion-design.md
 */
describe('DELETE /users', () => {
  const remove = (userId: number, body?: object) =>
    http(getCtx()).delete('/users', body, { as: userId });

  const userExists = (id: number) =>
    users().exists({ where: { id }, withDeleted: true });

  // 검증: 교회 미소속 사용자가 탈퇴하면 회원 쪽 기록이 모두 지워지고 구독은 회원 연결만 끊긴다
  // 준비: 미소속 사용자 1명(기기·휴대전화 인증 기록·취소한 가입 신청·신청 횟수·무료체험 구독), 같은 기록을 가진 다른 사용자 1명
  // 기대: 200 { success: true, timestamp }, 사용자와 회원 쪽 기록 0행, 구독 userId null, 이후 GET /users 는 404,
  //   다른 사용자의 기록은 그대로
  it('미소속 사용자 → 200, 회원과 회원 쪽 기록 삭제, 구독은 유지', async () => {
    const { dataSource } = getCtx();
    const { church } = await createChurchWithOwner(dataSource);
    const createWithRecords = async () => {
      const user = await createUser(dataSource);
      await dataSource.getRepository(DeviceModel).save({
        userId: user.id,
        token: 'push-token',
        deviceId: randomUUID(),
        platform: 'ios',
        isActive: true,
      });
      await createMobileVerification(dataSource, user);
      await createJoinRequest(dataSource, church, user, {
        status: ChurchJoinRequestStatusEnum.CANCELED,
      });
      await dataSource
        .getRepository(ChurchJoinStatModel)
        .save({ userId: user.id, date: '2027-01-01' });
      return {
        user,
        subscription: await createTrialSubscription(dataSource, user),
      };
    };
    const countRecords = (userId: number) =>
      Promise.all(
        [
          DeviceModel,
          MobileVerificationModel,
          ChurchJoinModel,
          ChurchJoinStatModel,
        ].map((model) => dataSource.getRepository(model).countBy({ userId })),
      );
    const { user, subscription } = await createWithRecords();
    const { user: other } = await createWithRecords();

    const res = await remove(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true });
    expect(res.body.timestamp).toBeDefined();
    expect(await userExists(user.id)).toBe(false);
    expect(await countRecords(user.id)).toEqual([0, 0, 0, 0]);
    expect(
      (
        await dataSource
          .getRepository(SubscriptionModel)
          .findOneByOrFail({ id: subscription.id })
      ).userId,
    ).toBeNull();
    const after = await http(getCtx()).get('/users', { as: user.id });
    expect(after.status).toBe(404);
    expect(after.body.message).toBe(UserException.NOT_FOUND);

    expect(await userExists(other.id)).toBe(true);
    expect(await countRecords(other.id)).toEqual([1, 1, 1, 1]);
  });

  // 검증: 교회 관리자가 탈퇴하면 교회와의 연결만 끊기고 교인 명부는 남는다
  // 준비: 교회(memberCount 1) + 권한 템플릿·권한 범위(전체 그룹)가 있는 관리자 (탈퇴 전 church.memberCount 를 기록)
  // 기대: 200, User·ChurchUser·PermissionScope 행 없음, Member 행은 그대로(deletedAt null), church.memberCount 그대로(교인이 남으므로)
  it('관리자 → User·ChurchUser·권한 범위 삭제, 교인 명부와 memberCount 는 그대로', async () => {
    const { dataSource } = getCtx();
    const { church } = await createChurchWithOwner(dataSource);
    const { user, churchUser, member } = await createManager(
      dataSource,
      church,
      { units: [] },
    );
    const scopes = dataSource.getRepository(PermissionScopeModel);
    await scopes.save({ churchUserId: churchUser.id, isAllGroups: true });
    const churches = dataSource.getRepository(ChurchModel);
    const { memberCount } = await churches.findOneByOrFail({ id: church.id });

    const res = await remove(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true });
    expect(await userExists(user.id)).toBe(false);
    expect(
      await churchUsers().exists({
        where: { id: churchUser.id },
        withDeleted: true,
      }),
    ).toBe(false);
    expect(await scopes.countBy({ churchUserId: churchUser.id })).toBe(0);
    expect(
      await dataSource.getRepository(MemberModel).findOneBy({ id: member!.id }),
    ).toMatchObject({ name: user.name, mobilePhone: user.mobilePhone });
    expect(
      (await churches.findOneByOrFail({ id: church.id })).memberCount,
    ).toBe(memberCount);
  });

  // 검증: 소유자는 회원 탈퇴할 수 없고 아무것도 지워지지 않는다
  // 준비: 교회 + 소유자(휴대전화 인증 기록 1건)
  // 기대: 409 UserException.OWNER_CANNOT_WITHDRAW, User role owner, ChurchUser leftAt null·role owner, 인증 기록 1건 그대로
  it('소유자 → 409 OWNER_CANNOT_WITHDRAW, 삭제 안 됨', async () => {
    const { dataSource } = getCtx();
    const { owner, ownerChurchUser } = await createChurchWithOwner(dataSource);
    await createMobileVerification(dataSource, owner);

    const res = await remove(owner.id);

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(UserException.OWNER_CANNOT_WITHDRAW);
    expect((await findUser(owner.id)).role).toBe(UserRole.OWNER);
    const savedChurchUser = await findChurchUser(ownerChurchUser.id);
    expect(savedChurchUser.leftAt).toBeNull();
    expect(savedChurchUser.role).toBe(ChurchUserRole.OWNER);
    expect(
      await dataSource
        .getRepository(MobileVerificationModel)
        .countBy({ userId: owner.id }),
    ).toBe(1);
  });

  // 검증: 회원 행 삭제가 실패하면 먼저 지운 인증 기록도 되돌아온다 (한 트랜잭션)
  // 준비: 교회 소유자(휴대전화 인증 기록 1건)의 ChurchUser 행만 삭제 — 소유자 검사는 통과하지만
  //   church.ownerUserId 가 아직 이 회원을 가리켜 회원 행 삭제가 외래 키 오류로 실패한다
  // 기대: 200 이 아님, 사용자 행과 인증 기록 1건 그대로
  it('회원 행 삭제 실패 → 인증 기록 삭제도 롤백', async () => {
    const { dataSource } = getCtx();
    const { owner, ownerChurchUser } = await createChurchWithOwner(dataSource);
    await createMobileVerification(dataSource, owner);
    await churchUsers().delete(ownerChurchUser.id);

    const res = await remove(owner.id);

    expect(res.status).not.toBe(200);
    expect(await userExists(owner.id)).toBe(true);
    expect(
      await dataSource
        .getRepository(MobileVerificationModel)
        .countBy({ userId: owner.id }),
    ).toBe(1);
  });

  describe('애플 회원', () => {
    let fetchMock: jest.SpyInstance;

    // 실제 애플로 요청이 나가지 않도록 기본은 실패로 두고, 필요한 응답만 각 테스트에서 정한다
    beforeEach(() => {
      fetchMock = jest
        .spyOn(global, 'fetch')
        .mockRejectedValue(new Error('테스트에서 외부 요청 금지'));
    });
    afterEach(() => fetchMock.mockRestore());

    const createAppleUser = () =>
      createUser(getCtx().dataSource, { provider: SsoEnum.apple });

    // 검증: 코드를 보내면 애플 연결을 끊고 탈퇴한다
    // 준비: 애플 회원, 코드 교환 응답(id_token 의 sub = 회원의 providerId)과 폐기 응답(본문 없음)
    // 기대: 200, 애플 요청 2회(코드 교환 → 폐기), 사용자 행 없음
    it('코드 전송 → 200, 애플 연결 해제 후 삭제', async () => {
      const user = await createAppleUser();
      fetchMock
        .mockResolvedValueOnce(
          Response.json({
            id_token: getCtx().jwt.sign({ sub: user.providerId }),
            refresh_token: 'apple-refresh-token',
          }),
        )
        .mockResolvedValueOnce(new Response());

      const res = await remove(user.id, { appleAuthorizationCode: 'code' });

      expect(res.status).toBe(200);
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        'https://appleid.apple.com/auth/token',
        'https://appleid.apple.com/auth/revoke',
      ]);
      expect(await userExists(user.id)).toBe(false);
    });

    // 검증: 애플이 코드를 거부하면 탈퇴하지 않는다
    // 준비: 애플 회원, 코드 교환 응답 invalid_grant
    // 기대: 400 APPLE_CODE_INVALID, 사용자 행 그대로
    it('잘못된 코드 → 400 APPLE_CODE_INVALID, 삭제 안 됨', async () => {
      const user = await createAppleUser();
      fetchMock.mockResolvedValue(
        Response.json({ error: 'invalid_grant' }, { status: 400 }),
      );

      const res = await remove(user.id, { appleAuthorizationCode: 'bad' });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe(UserException.APPLE_CODE_INVALID);
      expect(await userExists(user.id)).toBe(true);
    });

    // 검증: 코드가 없어도 탈퇴할 수 있다
    // 준비: 애플 회원, 본문 없음
    // 기대: 200, 애플 요청 0회, 사용자 행 없음
    it('코드 없음 → 200, 애플 요청 없이 삭제', async () => {
      const user = await createAppleUser();

      const res = await remove(user.id);

      expect(res.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await userExists(user.id)).toBe(false);
    });
  });
});

/**
 * PATCH /users/church/leave  (교회 탈퇴, 계정은 유지)
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] 없음
 * [비즈니스 정책] (UserService.leaveChurch 의 @Transactional 안에서 실행)
 * - 현재 소속(leftAt 없음)인 ChurchUser 를 찾아 leftAt 설정·role none·memberId·permissionTemplateId null·isPermissionActive false 로 바꾸고,
 *   그 ChurchUser 의 PermissionScope 를 soft delete 하고, User.role 을 none 으로 바꾼다
 * - 소유자는 탈퇴할 수 없다 → 409 ChurchUserException.OWNER_CANNOT_LEAVE
 * - 소속 교회가 없으면 404 ChurchUserException.NOT_FOUND
 *
 * [근거] src/user/controller/user.controller.ts(leaveChurch), src/user/service/user.service.ts(leaveChurch),
 *   src/church-user/church-user-domain/service/church-user-domain.service.ts(findChurchUserByUserId, leaveChurch)
 */
describe('PATCH /users/church/leave', () => {
  const leave = (userId: number) =>
    http(getCtx()).patch('/users/church/leave', undefined, { as: userId });

  // 검증: 관리자가 교회를 탈퇴한다
  // 준비: 교회 + 권한 템플릿 배정·권한 범위(전체 그룹) 1건이 있는 관리자 (권한 활성), 같은 교회에 권한 범위 1건이 있는 다른 관리자
  // 기대: 200 { success: true }, ChurchUser leftAt 설정·role none·memberId null·permissionTemplateId null·isPermissionActive false,
  //   User.role none·deletedAt null, 탈퇴한 관리자의 PermissionScope 만 삭제
  it('관리자 → 200, ChurchUser·권한 범위 정리, User.role none', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const { user, churchUser } = await createManager(
      getCtx().dataSource,
      church,
      { units: [] },
    );
    const scopes = getCtx().dataSource.getRepository(PermissionScopeModel);
    await scopes.save({ churchUserId: churchUser.id, isAllGroups: true });
    const { churchUser: otherChurchUser } = await createManager(
      getCtx().dataSource,
      church,
    );
    await scopes.save({ churchUserId: otherChurchUser.id, isAllGroups: true });

    const res = await leave(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true });
    expect(res.body.timestamp).toBeDefined();
    const savedChurchUser = await findChurchUser(churchUser.id);
    expect(savedChurchUser.leftAt).not.toBeNull();
    expect(savedChurchUser).toMatchObject({
      role: ChurchUserRole.NONE,
      memberId: null,
      permissionTemplateId: null,
      isPermissionActive: false,
    });
    const savedUser = await findUser(user.id);
    expect(savedUser.role).toBe(UserRole.NONE);
    expect(savedUser.deletedAt).toBeNull();
    expect(await scopes.countBy({ churchUserId: churchUser.id })).toBe(0);
    expect(await scopes.countBy({ churchUserId: otherChurchUser.id })).toBe(1);
  });

  // 검증: 소유자는 교회를 탈퇴할 수 없다
  // 준비: 교회 + 소유자
  // 기대: 409 OWNER_CANNOT_LEAVE, ChurchUser leftAt null·role owner, User.role owner
  it('소유자 → 409 OWNER_CANNOT_LEAVE, 변경 없음', async () => {
    const { owner, ownerChurchUser } = await createChurchWithOwner(
      getCtx().dataSource,
    );

    const res = await leave(owner.id);

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(ChurchUserException.OWNER_CANNOT_LEAVE);
    const savedChurchUser = await findChurchUser(ownerChurchUser.id);
    expect(savedChurchUser.leftAt).toBeNull();
    expect(savedChurchUser.role).toBe(ChurchUserRole.OWNER);
    expect((await findUser(owner.id)).role).toBe(UserRole.OWNER);
  });

  // 검증: 소속 교회가 없으면 탈퇴할 수 없다
  // 준비: 교회 미소속 사용자
  // 기대: 404 ChurchUserException.NOT_FOUND
  it('미소속 → 404 ChurchUserException.NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await leave(user.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(ChurchUserException.NOT_FOUND);
  });
});
