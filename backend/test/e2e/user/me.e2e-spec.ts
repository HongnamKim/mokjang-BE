/**
 * user 도메인 내 정보·교회 탈퇴: 내 정보 조회(GET /users), 이름 수정(PATCH /users), 회원 탈퇴(DELETE /users),
 * 교회 탈퇴(PATCH /users/church/leave). 접근 정책 표와 각 엔드포인트의 입력 검증·비즈니스 정책을 현재 동작 그대로 고정한다.
 * (휴대폰 번호 변경 인증, 교회 가입 신청 조회·취소는 이 파일이 다루지 않는다)
 */
import { useTestApp } from '../../support/app';
import { describeAccessPolicy } from '../../support/access-policy';
import {
  createChurchWithOwner,
  createManager,
  createUser,
  softDeleteUser,
} from '../../support/fixtures';
import { http } from '../../support/http';
import { ChurchUserException } from '../../../src/church-user/exception/church-user.exception';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { PermissionScopeModel } from '../../../src/permission/entity/permission-scope.entity';
import { UserException } from '../../../src/user/const/exception/user.exception';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

const users = () => getCtx().dataSource.getRepository(UserModel);
const churchUsers = () => getCtx().dataSource.getRepository(ChurchUserModel);

// soft delete 된 행까지 조회한다
const findUser = (id: number) =>
  users().findOneOrFail({ where: { id }, withDeleted: true });
const findChurchUser = (id: number) =>
  churchUsers().findOneOrFail({ where: { id } });

/**
 * /users 내 정보 엔드포인트 접근 정책
 *
 * [접근 정책]
 * - GET /users: AccessTokenGuard 만 — UserGuard 가 없다
 * - PATCH /users, DELETE /users, PATCH /users/church/leave: AccessTokenGuard → UserGuard
 *   (UserGuard 는 토큰의 사용자 id 로 사용자를 조회하며, 없거나 soft delete 된 사용자는 404)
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
 * - provider·providerId 는 응답에서 제외된다(@Exclude)
 * - soft delete 된 사용자는 404(UserException.NOT_FOUND)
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

  // 검증: soft delete 된 사용자는 조회되지 않는다
  // 준비: 사용자를 soft delete
  // 기대: 404, message UserException.NOT_FOUND
  it('soft delete 된 사용자 → 404 UserException.NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);
    await softDeleteUser(getCtx().dataSource, user);

    const res = await http(getCtx()).get('/users', { as: user.id });

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(UserException.NOT_FOUND);
  });
});

/**
 * PATCH /users  (body { name })
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] name 은 문자열 필수. 정의되지 않은 필드는 400(forbidNonWhitelisted). 빈 문자열은 IsString 만 걸려 허용된다
 * [비즈니스 정책] name 만 수정한다. 응답은 { data: 수정 후 사용자(소속 교회 정보 포함), timestamp }.
 *   이 라우트에는 TransactionInterceptor 가 없다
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

  // 검증: 빈 문자열 이름도 허용된다
  // 준비: 사용자 1명
  // 기대: 200, DB name ''
  //   [확인 필요] 이름을 빈 문자열로 바꿀 수 있다 — 길이 검증(IsNotEmpty 등)이 없다
  it("name '' → 200 (허용), DB 에 빈 문자열 저장", async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await patch(user.id, { name: '' });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('');
    expect((await findUser(user.id)).name).toBe('');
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
 * DELETE /users  (회원 탈퇴)
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] 없음
 * [비즈니스 정책] (TransactionInterceptor 안에서 실행 — 도중 예외면 전체 롤백)
 * - 소속 교회가 있으면 먼저 교회 탈퇴 처리: ChurchUser 에 leftAt 설정·role none·memberId·permissionTemplateId null.
 *   User.role 과 church.memberCount 는 바꾸지 않는다
 * - 사용자는 soft delete(deletedAt 설정). 이후 토큰으로 조회하면 404
 * - 교회 소유자는 탈퇴할 수 없다 → 409 ChurchUserException.OWNER_CANNOT_LEAVE. 교회 탈퇴(leaveChurch)가 쓰기 전에 먼저 던지므로
 *   사용자 삭제까지 가지 않고 아무것도 바뀌지 않는다
 *
 * [근거] src/user/controller/user.controller.ts(deleteUser), src/user/service/user.service.ts(deleteUser),
 *   src/church-user/church-user-domain/service/church-user-domain.service.ts(leaveChurch),
 *   src/user/user-domain/service/user-domain.service.ts(deleteUser)
 */
describe('DELETE /users', () => {
  const remove = (userId: number) =>
    http(getCtx()).delete('/users', undefined, { as: userId });

  // 검증: 교회 미소속 사용자의 회원 탈퇴
  // 준비: 미소속 사용자 1명
  // 기대: 200 { success: true, timestamp }, users.deletedAt 설정, 이후 GET /users 는 404
  it('미소속 사용자 → 200 success, soft delete, 이후 GET /users 404', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await remove(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true });
    expect(res.body.timestamp).toBeDefined();
    expect((await findUser(user.id)).deletedAt).not.toBeNull();
    const after = await http(getCtx()).get('/users', { as: user.id });
    expect(after.status).toBe(404);
    expect(after.body.message).toBe(UserException.NOT_FOUND);
  });

  // 검증: 교회 관리자가 탈퇴하면 교회 소속 정보를 정리하고 사용자를 soft delete 한다
  // 준비: 교회(memberCount 1) + 권한 템플릿이 배정된 관리자 (탈퇴 전 church.memberCount 를 기록)
  // 기대: 200, ChurchUser leftAt 설정·role none·memberId null·permissionTemplateId null, User deletedAt 설정,
  //   User.role manager 그대로, church.memberCount 그대로
  //   [확인 필요] 탈퇴한 사용자의 role 이 none 으로 초기화되지 않고 church.memberCount 도 줄지 않는다
  it('관리자 → ChurchUser 정리 + User soft delete, role·memberCount 그대로', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const { user, churchUser } = await createManager(
      getCtx().dataSource,
      church,
      { units: [] },
    );
    const memberCountBefore = (
      await getCtx()
        .dataSource.getRepository(ChurchModel)
        .findOneByOrFail({ id: church.id })
    ).memberCount;

    const res = await remove(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true });
    const savedChurchUser = await findChurchUser(churchUser.id);
    expect(savedChurchUser.leftAt).not.toBeNull();
    expect(savedChurchUser).toMatchObject({
      role: ChurchUserRole.NONE,
      memberId: null,
      permissionTemplateId: null,
    });
    const savedUser = await findUser(user.id);
    expect(savedUser.deletedAt).not.toBeNull();
    expect(savedUser.role).toBe(UserRole.MANAGER);
    const savedChurch = await getCtx()
      .dataSource.getRepository(ChurchModel)
      .findOneByOrFail({ id: church.id });
    expect(savedChurch.memberCount).toBe(memberCountBefore);
  });

  // 검증: 소유자는 회원 탈퇴할 수 없고, leaveChurch 가 쓰기 전에 409 를 던져 사용자 삭제까지 가지 않으므로 아무것도 바뀌지 않는다
  // 준비: 교회 + 소유자
  // 기대: 409 ChurchUserException.OWNER_CANNOT_LEAVE, User deletedAt null·role owner, ChurchUser leftAt null·role owner
  it('소유자 → 409 OWNER_CANNOT_LEAVE, 사용자 삭제 안 됨', async () => {
    const { owner, ownerChurchUser } = await createChurchWithOwner(
      getCtx().dataSource,
    );

    const res = await remove(owner.id);

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(ChurchUserException.OWNER_CANNOT_LEAVE);
    const savedUser = await findUser(owner.id);
    expect(savedUser.deletedAt).toBeNull();
    expect(savedUser.role).toBe(UserRole.OWNER);
    const savedChurchUser = await findChurchUser(ownerChurchUser.id);
    expect(savedChurchUser.leftAt).toBeNull();
    expect(savedChurchUser.role).toBe(ChurchUserRole.OWNER);
  });
});

/**
 * PATCH /users/church/leave  (교회 탈퇴, 계정은 유지)
 *
 * [접근 정책] AccessTokenGuard → UserGuard (위 접근 정책 표 참고)
 * [입력 검증] 없음
 * [비즈니스 정책] (TransactionInterceptor 안에서 실행)
 * - 현재 소속(leftAt 없음)인 ChurchUser 를 찾아 leftAt 설정·role none·memberId·permissionTemplateId null 로 바꾸고,
 *   User.role 을 none 으로 바꾼다. isPermissionActive·PermissionScope 는 건드리지 않는다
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
  // 준비: 교회 + 권한 템플릿 배정·권한 범위(전체 그룹) 1건이 있는 관리자 (권한 활성)
  // 기대: 200 { success: true }, ChurchUser leftAt 설정·role none·memberId null·permissionTemplateId null,
  //   User.role none·deletedAt null, isPermissionActive 그대로(true), PermissionScope 행 그대로
  //   [확인 필요] 탈퇴 뒤에도 isPermissionActive 가 true 로 남고 PermissionScope 가 정리되지 않는다
  it('관리자 → 200, ChurchUser 정리·User.role none, 권한 활성·범위는 그대로', async () => {
    const { church } = await createChurchWithOwner(getCtx().dataSource);
    const { user, churchUser } = await createManager(
      getCtx().dataSource,
      church,
      { units: [] },
    );
    const scopes = getCtx().dataSource.getRepository(PermissionScopeModel);
    await scopes.save({ churchUserId: churchUser.id, isAllGroups: true });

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
      isPermissionActive: true,
    });
    const savedUser = await findUser(user.id);
    expect(savedUser.role).toBe(UserRole.NONE);
    expect(savedUser.deletedAt).toBeNull();
    expect(await scopes.countBy({ churchUserId: churchUser.id })).toBe(1);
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
