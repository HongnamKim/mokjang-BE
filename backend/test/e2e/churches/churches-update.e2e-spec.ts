/**
 * churches 도메인의 수정(PATCH /churches/:churchId), 가입 코드 수정(PATCH /churches/:churchId/join-code),
 * 소유자 양도(PATCH /churches/:churchId/owner), 교인 수 새로고침(PATCH /churches/:churchId/refresh-member-count),
 * 삭제(DELETE /churches/:churchId)를 현재 동작 그대로 고정한다.
 * (가드 구성은 churches-access-policy.e2e-spec.ts 의 접근 정책 표가 다루므로 이 파일은 가드를 통과한 뒤의 동작만 다룬다.
 *  목록·생성·조회는 churches-create-read.e2e-spec.ts 가 다룬다)
 */
import { useTestApp } from '../../support/app';
import { eventually } from '../../support/eventually';
import {
  createChurchMemberUser,
  createChurchWithOwner,
  createManager,
  createMember,
} from '../../support/fixtures';
import { http } from '../../support/http';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchUserException } from '../../../src/church-user/exception/church-user.exception';
import { ChurchException } from '../../../src/churches/const/exception/church.exception';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { MemberModel } from '../../../src/members/entity/member.entity';
import { NotificationAction } from '../../../src/notification/const/notification-action.enum';
import { NotificationDomain } from '../../../src/notification/const/notification-domain.enum';
import { NotificationModel } from '../../../src/notification/entity/notification.entity';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

const findChurch = (id: number) =>
  getCtx()
    .dataSource.getRepository(ChurchModel)
    .findOneOrFail({ where: { id } });
const findUser = (id: number) =>
  getCtx().dataSource.getRepository(UserModel).findOneOrFail({ where: { id } });
const findChurchUser = (id: number) =>
  getCtx()
    .dataSource.getRepository(ChurchUserModel)
    .findOneOrFail({ where: { id } });
const notificationsOf = (churchUserId: number) =>
  getCtx()
    .dataSource.getRepository(NotificationModel)
    .find({ where: { churchUserId } });

/**
 * PATCH /churches/:churchId
 *
 * [접근 정책] ChurchWriteGuard = AccessTokenGuard → UserGuard → ChurchOwnerGuard → SubscriptionGuard (접근 정책 표 참고)
 * [입력 검증] UpdateChurchDto — name·denomination·identifyNumber·phone·address·detailAddress·pastor 는 생략 가능하되 null 은 불가(IsOptionalNotNull),
 *   값이 있으면 문자열·비어 있지 않음·50자 이하, pastor 는 문자열·30자 이하. null 이면 null 불가 메시지만 나온다. memberCount 는 데코레이터가 없어
 *   화이트리스트 검증(forbidNonWhitelisted)에서 거부된다
 * [비즈니스 정책]
 * - 보낸 필드만 UPDATE 하고(빈 body 도 오류 없이 통과), 응답은 { data: 수정된 교회, timestamp }.
 *   @Exclude 가 붙은 내부 값(dailyRequestAttempts·lastRequestDate)은 응답에 없다
 * - 교회의 모든 관리자(owner·manager, leftAt 없음) 중 요청자를 뺀 사람에게 church.updated 이벤트로 알림(churchInfo/updated)을 만든다
 *
 * [근거] src/churches/controller/churches.controller.ts(patchChurch), src/churches/service/churches.service.ts(updateChurch),
 *   src/churches/service/churches-notification.service.ts, src/churches/dto/request/update-church.dto.ts,
 *   src/churches/churches-domain/service/churhes-domain.service.ts(updateChurch), src/notification/service/notification.service.ts(handleChurchUpdated)
 */
describe('PATCH /churches/:churchId', () => {
  // 검증: 소유자가 name 을 바꾸면 응답과 DB 에 새 이름이 반영된다
  // 준비: 교회 + 소유자
  // 기대: 200, 응답 { data: { name: 새 이름 }, timestamp }, DB name 변경(다른 컬럼은 그대로)
  it('소유자가 name 변경 → 200 { data: { name }, timestamp }, DB 반영', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource, {
      church: { name: '옛이름교회' },
    });

    const res = await http(getCtx()).patch(
      `/churches/${church.id}`,
      { name: '새이름교회' },
      { as: owner.id },
    );

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: church.id, name: '새이름교회' });
    expect(typeof res.body.timestamp).toBe('string');
    const saved = await findChurch(church.id);
    expect(saved.name).toBe('새이름교회');
    expect(saved.joinCode).toBe(church.joinCode);
  });

  // 검증: 응답에 내부 값이 실리지 않는다. 가드가 교회를 캐시해 두므로 첫 요청과 캐시를 타는 다음 요청을 모두 확인한다
  // 준비: 교회 + 소유자
  // 기대: 두 번 모두 200, data 에 dailyRequestAttempts·lastRequestDate 없음
  it.each([
    ['', { name: '새이름교회' }],
    ['/join-code', { joinCode: 'abc123' }],
  ])(
    'PATCH /churches/:churchId%s 응답에 내부 값 없음(캐시 전·후)',
    async (path, body) => {
      const { owner, church } = await createChurchWithOwner(
        getCtx().dataSource,
      );

      for (let i = 0; i < 2; i++) {
        const res = await http(getCtx()).patch(
          `/churches/${church.id}${path}`,
          body,
          { as: owner.id },
        );

        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ id: church.id });
        expect(res.body.data).not.toHaveProperty('dailyRequestAttempts');
        expect(res.body.data).not.toHaveProperty('lastRequestDate');
      }
    },
  );

  // 검증: 요청자를 뺀 다른 관리자에게만 알림이 만들어진다
  // 준비: 교회 + 소유자(요청자) + 관리자 1명
  // 기대: 관리자의 알림이 eventually 로 1건(churchInfo/updated, actorName 은 소유자 교인 이름, domainTitle 은 수정 전 교회 이름,
  //   payload 는 필드 name 의 previous 옛 이름·current 새 이름), 소유자의 알림은 0건
  it('다른 관리자 존재 → church.updated 알림이 그 관리자에게만 1건(요청자 제외)', async () => {
    const { owner, church, ownerChurchUser, ownerMember } =
      await createChurchWithOwner(getCtx().dataSource, {
        church: { name: '옛이름교회' },
      });
    const { churchUser: managerChurchUser } = await createManager(
      getCtx().dataSource,
      church,
    );

    const res = await http(getCtx()).patch(
      `/churches/${church.id}`,
      { name: '새이름교회' },
      { as: owner.id },
    );

    expect(res.status).toBe(200);
    const notifications = await eventually(async () => {
      const rows = await notificationsOf(managerChurchUser.id);
      expect(rows).toHaveLength(1);
      return rows;
    });
    expect(notifications[0]).toMatchObject({
      domain: NotificationDomain.CHURCH_INFO,
      action: NotificationAction.UPDATED,
      actorName: ownerMember.name,
      domainTitle: '옛이름교회',
      isRead: false,
    });
    expect(notifications[0].payload).toEqual([
      { fields: 'name', previous: '옛이름교회', current: '새이름교회' },
    ]);
    expect(await notificationsOf(ownerChurchUser.id)).toHaveLength(0);
  });

  // 검증: memberCount 는 body 로 바꿀 수 없다
  // 준비: 교회 + 소유자
  // 기대: 400, 메시지에 'property memberCount should not exist', DB memberCount 그대로
  it('memberCount 필드 → 400 property memberCount should not exist', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}`,
      { memberCount: 99 },
      { as: owner.id },
    );

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('property memberCount should not exist');
    expect((await findChurch(church.id)).memberCount).toBe(church.memberCount);
  });

  // 검증: name 은 50자까지
  // 준비: 교회 + 소유자
  // 기대: 51자는 400 이고 DB name 그대로
  it('name 51자 → 400, DB 그대로', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}`,
      { name: '가'.repeat(51) },
      { as: owner.id },
    );

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.message)).toContain('name');
    expect((await findChurch(church.id)).name).toBe(church.name);
  });

  // 검증: name 이 null 이면 IsOptionalNotNull 이 거부한다
  // 준비: 교회 + 소유자
  // 기대: 400, 메시지는 'name 에 null 값은 허용되지 않습니다.' 하나뿐(IsString·IsNotEmpty·MaxLength 메시지 없음), DB name 그대로(DB 오류까지 가지 않는다)
  it('name null → 400 검증 단계에서 null 거부(DB 오류 아님)', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}`,
      { name: null },
      { as: owner.id },
    );

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bad Request');
    expect(res.body.message).toEqual(['name 에 null 값은 허용되지 않습니다.']);
    expect((await findChurch(church.id)).name).toBe(church.name);
  });

  // 검증: 빈 body 는 오류 없이 처리된다(바꿀 필드가 없는데도 UPDATE 는 실행되어 updatedAt 만 갱신된다)
  // 준비: 교회 + 소유자
  // 기대: 200, 응답 data 는 현재 교회 그대로(name 유지), DB name·joinCode 그대로
  it('{} → 200, 값은 그대로', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}`,
      {},
      { as: owner.id },
    );

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: church.id, name: church.name });
    const saved = await findChurch(church.id);
    expect(saved.name).toBe(church.name);
    expect(saved.joinCode).toBe(church.joinCode);
  });
});

/**
 * PATCH /churches/:churchId/join-code
 *
 * [접근 정책] ChurchWriteGuard (접근 정책 표 참고)
 * [입력 검증] UpdateChurchJoinCodeDto — joinCode 는 문자열·비어 있지 않음·영문자와 숫자만(Matches)·6~20자(Length).
 *   검증 전에 대문자로 변환(Transform)한다
 * [비즈니스 정책]
 * - 가입 코드를 대문자로 바꿔 저장하고 응답은 { data: 교회(joinCode 반영), timestamp }
 * - 다른 교회가 같은 코드를 쓰고 있으면(unique 위반 23505) 409
 *
 * [근거] src/churches/controller/churches.controller.ts(patchChurchJoinCode), src/churches/dto/request/update-church-join-code.dto.ts,
 *   src/churches/churches-domain/service/churhes-domain.service.ts(updateChurchJoinCode), src/churches/const/exception/church.exception.ts
 */
describe('PATCH /churches/:churchId/join-code', () => {
  // 검증: 소문자 입력은 대문자로 저장된다
  // 준비: 교회 + 소유자
  // 기대: 200, 응답 data.joinCode 와 DB joinCode 모두 'ABC123'
  it("'abc123' → 200, joinCode 대문자 'ABC123' 저장", async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/join-code`,
      { joinCode: 'abc123' },
      { as: owner.id },
    );

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: church.id,
      joinCode: 'ABC123',
    });
    expect((await findChurch(church.id)).joinCode).toBe('ABC123');
  });

  // 검증: 다른 교회가 쓰는 코드는 쓸 수 없다(대문자 변환 후 비교)
  // 준비: 교회 A(소유자), 교회 B(joinCode 'ABC123')
  // 기대: 409 + ALREADY_EXIST_JOIN_CODE, A 의 joinCode 그대로
  it('다른 교회 joinCode 와 같음 → 409 이미 존재하는 교회 가입 코드', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);
    await createChurchWithOwner(getCtx().dataSource, {
      church: { joinCode: 'ABC123' },
    });

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/join-code`,
      { joinCode: 'abc123' },
      { as: owner.id },
    );

    expect(res.status).toBe(409);
    expect(res.body.message).toBe(ChurchException.ALREADY_EXIST_JOIN_CODE);
    expect((await findChurch(church.id)).joinCode).toBe(church.joinCode);
  });

  // 검증: 영문자·숫자 이외 문자는 거부된다
  // 준비: 교회 + 소유자
  // 기대: 400, 메시지에 INVALID_CHURCH_CODE, DB 그대로
  it("'abc-12' → 400 영문자와 숫자만 사용할 수 있습니다", async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/join-code`,
      { joinCode: 'abc-12' },
      { as: owner.id },
    );

    expect(res.status).toBe(400);
    expect(res.body.message).toContain(ChurchException.INVALID_CHURCH_CODE);
    expect((await findChurch(church.id)).joinCode).toBe(church.joinCode);
  });

  // 검증: 길이는 6~20자
  // 준비: 교회 + 소유자
  // 기대: 5자와 21자는 400 이고 DB 그대로, 경계값 6자·20자는 200
  it.each([
    ['5자', 'abcde', 400],
    ['21자', 'a'.repeat(21), 400],
    ['6자(경계)', 'abcdef', 200],
    ['20자(경계)', 'a'.repeat(20), 200],
  ])('joinCode %s', async (_label, joinCode, status) => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/join-code`,
      { joinCode },
      { as: owner.id },
    );

    expect(res.status).toBe(status);
    const saved = (await findChurch(church.id)).joinCode;
    expect(saved).toBe(
      status === 200 ? joinCode.toUpperCase() : church.joinCode,
    );
  });
});

/**
 * PATCH /churches/:churchId/owner
 *
 * [접근 정책] ChurchWriteGuard (접근 정책 표 참고)
 * [입력 검증] TransferOwnerDto — newOwnerChurchUserId 는 숫자(IsNumber)·1 이상. 전역 파이프의 타입 변환으로 "2" 같은 숫자 문자열도 숫자가 된다
 * [비즈니스 정책]
 * - 대상 ChurchUser 는 같은 교회에 있어야 한다(없으면 404)
 * - 대상이 현재 소유자 본인이면 400(SAME_OWNER), role 이 manager 가 아니면 400(INVALID_NEW_OWNER)
 * - 통과하면 한 트랜잭션에서 church.ownerUserId 를 바꾸고, 기존 소유자 users.role manager·ChurchUser manager,
 *   새 소유자 users.role owner·ChurchUser owner 로 바꾸며 두 ChurchUser 의 isPermissionActive 를 true 로 맞춘다. 응답은 교회 엔티티
 *
 * [근거] src/churches/controller/churches.controller.ts(transferMainAdmin), src/churches/service/churches.service.ts(transferOwner),
 *   src/churches/dto/request/transfer-owner.dto.ts, src/church-user/church-user-domain/service/church-user-domain.service.ts(findChurchUserById, updateChurchUserRole),
 *   src/churches/const/exception/church.exception.ts
 */
describe('PATCH /churches/:churchId/owner', () => {
  // 검증: 관리자에게 양도하면 교회·사용자·ChurchUser 가 모두 바뀐다
  // 준비: 교회 + 소유자, 권한이 꺼진(isPermissionActive false) 관리자 1명(꺼진 상태에서 켜지는지 보기 위해)
  // 기대: 200, 응답 교회 id·ownerUserId 가 새 소유자. DB: church.ownerUserId, 기존 소유자 users.role manager·ChurchUser manager,
  //   새 소유자 users.role owner·ChurchUser owner, 두 ChurchUser isPermissionActive true
  it('관리자에게 양도 → 200, 소유자 변경·역할 교체·두 ChurchUser 권한 활성', async () => {
    const { owner, church, ownerChurchUser } = await createChurchWithOwner(
      getCtx().dataSource,
    );
    const { user: manager, churchUser: managerChurchUser } =
      await createManager(getCtx().dataSource, church, {
        churchUser: { isPermissionActive: false },
      });

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/owner`,
      { newOwnerChurchUserId: managerChurchUser.id },
      { as: owner.id },
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: church.id,
      ownerUserId: manager.id,
    });
    expect((await findChurch(church.id)).ownerUserId).toBe(manager.id);
    expect((await findUser(owner.id)).role).toBe(UserRole.MANAGER);
    expect((await findUser(manager.id)).role).toBe(UserRole.OWNER);
    expect(await findChurchUser(ownerChurchUser.id)).toMatchObject({
      role: ChurchUserRole.MANAGER,
      isPermissionActive: true,
    });
    expect(await findChurchUser(managerChurchUser.id)).toMatchObject({
      role: ChurchUserRole.OWNER,
      isPermissionActive: true,
    });
  });

  // 검증: 일반 교인에게는 양도할 수 없다
  // 준비: 교회 + 소유자, 일반 교인 계정
  // 기대: 400 + INVALID_NEW_OWNER, DB 의 소유자·역할 그대로
  it('대상이 일반 교인 → 400 관리자 권한의 교인에게만', async () => {
    const { owner, church, ownerChurchUser } = await createChurchWithOwner(
      getCtx().dataSource,
    );
    const { churchUser: memberChurchUser } = await createChurchMemberUser(
      getCtx().dataSource,
      church,
    );

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/owner`,
      { newOwnerChurchUserId: memberChurchUser.id },
      { as: owner.id },
    );

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(ChurchException.INVALID_NEW_OWNER);
    expect((await findChurch(church.id)).ownerUserId).toBe(owner.id);
    expect((await findChurchUser(ownerChurchUser.id)).role).toBe(
      ChurchUserRole.OWNER,
    );
    expect((await findChurchUser(memberChurchUser.id)).role).toBe(
      ChurchUserRole.MEMBER,
    );
  });

  // 검증: 본인에게는 양도할 수 없다
  // 준비: 교회 + 소유자
  // 기대: 400 + SAME_OWNER, DB 그대로
  it('대상이 본인 ChurchUser → 400 동일한 교회 최고 관리자', async () => {
    const { owner, church, ownerChurchUser } = await createChurchWithOwner(
      getCtx().dataSource,
    );

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/owner`,
      { newOwnerChurchUserId: ownerChurchUser.id },
      { as: owner.id },
    );

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(ChurchException.SAME_OWNER);
    expect((await findChurch(church.id)).ownerUserId).toBe(owner.id);
  });

  // 검증: 다른 교회의 ChurchUser 는 대상이 될 수 없다
  // 준비: 교회 A(소유자), 교회 B 의 관리자
  // 기대: 404 + ChurchUserException.NOT_FOUND, A 의 소유자 그대로, B 관리자 역할 그대로
  it('다른 교회의 ChurchUser → 404 해당 교회 가입 정보를 찾을 수 없습니다', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);
    const other = await createChurchWithOwner(getCtx().dataSource);
    const { churchUser: otherManager } = await createManager(
      getCtx().dataSource,
      other.church,
    );

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/owner`,
      { newOwnerChurchUserId: otherManager.id },
      { as: owner.id },
    );

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(ChurchUserException.NOT_FOUND);
    expect((await findChurch(church.id)).ownerUserId).toBe(owner.id);
    expect((await findChurchUser(otherManager.id)).role).toBe(
      ChurchUserRole.MANAGER,
    );
  });

  // 검증: newOwnerChurchUserId 는 1 이상
  // 준비: 교회 + 소유자
  // 기대: 0 은 400, DB 그대로
  it('newOwnerChurchUserId 0 → 400', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/owner`,
      { newOwnerChurchUserId: 0 },
      { as: owner.id },
    );

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.message)).toContain('newOwnerChurchUserId');
    expect((await findChurch(church.id)).ownerUserId).toBe(owner.id);
  });

  // 검증: 숫자 문자열은 숫자로 변환되어 정상 처리된다
  // 준비: 교회 + 소유자 + 관리자 1명
  // 기대: "<id>" 문자열로 보내도 200, church.ownerUserId 가 관리자
  it('newOwnerChurchUserId "id"(문자열) → 숫자로 변환되어 양도 처리', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);
    const { user: manager, churchUser: managerChurchUser } =
      await createManager(getCtx().dataSource, church);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/owner`,
      { newOwnerChurchUserId: String(managerChurchUser.id) },
      { as: owner.id },
    );

    expect(res.status).toBe(200);
    expect(res.body.ownerUserId).toBe(manager.id);
    expect((await findChurch(church.id)).ownerUserId).toBe(manager.id);
  });
});

/**
 * PATCH /churches/:churchId/refresh-member-count
 *
 * [접근 정책] ChurchWriteGuard (접근 정책 표 참고)
 * [입력 검증] 없음(body 를 받지 않는다)
 * [비즈니스 정책]
 * - 삭제되지 않은(soft delete 제외) 교인 수를 세어 church.memberCount 에 저장하고, 응답은 감싸지 않은 교회 엔티티
 *
 * [근거] src/churches/controller/churches.controller.ts(refreshMemberCount), src/churches/service/churches.service.ts(refreshMemberCount),
 *   src/members/member-domain/service/members-domain.service.ts(countAllMembers)
 */
describe('PATCH /churches/:churchId/refresh-member-count', () => {
  // 검증: memberCount 가 실제 교인 수(soft delete 제외)로 맞춰진다
  // 준비: 교회(memberCount 99) + 소유자 교인 + 교인 2명 중 1명 soft delete
  // 기대: 200, 응답 memberCount 와 DB memberCount 모두 2(소유자 + 살아 있는 교인 1)
  it('교인 수가 어긋난 교회 → 200, 삭제되지 않은 교인 수로 갱신', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource, {
      church: { memberCount: 99 },
    });
    await createMember(getCtx().dataSource, church);
    const deleted = await createMember(getCtx().dataSource, church);
    await getCtx().dataSource.getRepository(MemberModel).softDelete(deleted.id);

    const res = await http(getCtx()).patch(
      `/churches/${church.id}/refresh-member-count`,
      undefined,
      { as: owner.id },
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: church.id, memberCount: 2 });
    expect((await findChurch(church.id)).memberCount).toBe(2);
  });
});

/**
 * DELETE /churches/:churchId
 *
 * [접근 정책] ChurchWriteGuard (접근 정책 표 참고)
 * [입력 검증] 없음
 * [비즈니스 정책] 핸들러 본문이 주석 처리되어 아무 일도 하지 않는다(교회 삭제는 phone-verification 흐름으로 옮겨진 것으로 보인다)
 *
 * [근거] src/churches/controller/churches.controller.ts(deleteChurch)
 */
describe('DELETE /churches/:churchId', () => {
  // 검증: 소유자가 호출해도 교회가 삭제되지 않는다
  // 준비: 교회 + 소유자
  // 기대: 200, 빈 본문, DB 의 교회·소유자 사용자 그대로(삭제 표시 없음)
  it('소유자 → 200 빈 본문, 교회 그대로', async () => {
    const { owner, church } = await createChurchWithOwner(getCtx().dataSource);

    const res = await http(getCtx()).delete(
      `/churches/${church.id}`,
      undefined,
      {
        as: owner.id,
      },
    );

    expect(res.status).toBe(200);
    expect(res.text).toBe('');
    const saved = await findChurch(church.id);
    expect(saved.deletedAt).toBeNull();
    expect((await findUser(owner.id)).role).toBe(UserRole.OWNER);
  });
});
