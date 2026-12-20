/**
 * user 도메인 내 교회 가입 신청: 내 신청 목록 조회(GET /users/church/join-request), 대기 중 신청 조회
 * (GET /users/church/join-request/pending), 대기 중 신청 취소(PATCH /users/church/join-request/cancel).
 * 접근 정책 표와 각 엔드포인트의 비즈니스 정책을 현재 동작 그대로 고정한다.
 * (가입 신청 생성, 교회 쪽 승인·거절은 이 파일이 다루지 않는다)
 */
import { useTestApp } from '../../support/app';
import { describeAccessPolicy } from '../../support/access-policy';
import {
  createChurchWithOwner,
  createJoinRequest,
  createUser,
  softDeleteUser,
} from '../../support/fixtures';
import { http } from '../../support/http';
import { ChurchJoinRequestStatusEnum } from '../../../src/church-join/const/church-join-request-status.enum';
import { ChurchJoinModel } from '../../../src/church-join/entity/church-join.entity';
import { ChurchJoinException } from '../../../src/church-join/exception/church-join.exception';
import { UserException } from '../../../src/user/const/exception/user.exception';

const getCtx = useTestApp();

const joinRequests = () => getCtx().dataSource.getRepository(ChurchJoinModel);
const findJoinRequest = (id: number) => joinRequests().findOneByOrFail({ id });

/**
 * /users/church/join-request 엔드포인트 접근 정책
 *
 * [접근 정책] 세 라우트 모두 AccessTokenGuard 만 — UserGuard 가 없다
 *
 * [근거] src/user/controller/user.controller.ts, src/auth/guard/jwt.guard.ts
 */
describeAccessPolicy('user 가입 신청 접근 정책', getCtx, [
  {
    method: 'get',
    path: '/users/church/join-request',
    guards: ['access'],
    note: '내 가입 신청 목록은 access 토큰만 필요',
  },
  {
    method: 'get',
    path: '/users/church/join-request/pending',
    guards: ['access'],
    note: '대기 중 신청 조회는 access 토큰만 필요',
  },
  {
    method: 'patch',
    path: '/users/church/join-request/cancel',
    guards: ['access'],
    note: '대기 중 신청 취소는 access 토큰만 필요',
  },
]);

/**
 * GET /users/church/join-request
 *
 * [접근 정책] AccessTokenGuard 만 (위 접근 정책 표 참고)
 * [입력 검증] 없음 (토큰의 사용자 id 만 사용)
 * [비즈니스 정책]
 * - 내(userId) 가입 신청을 상태와 관계없이 createdAt 내림차순(최신순)으로 최대 10건 돌려준다
 * - 각 신청에 교회 정보(name·phone·address·detailAddress)가 함께 담긴다
 * - 신청이 없으면 빈 배열. soft delete 된 사용자는 404(UserException.NOT_FOUND)
 *
 * [근거] src/user/controller/user.controller.ts(getMyJoinRequest), src/user/service/user.service.ts(getMyJoinRequest),
 *   src/church-join/church-join-domain/service/church-join-domain.service.ts(findMyChurchJoinRequest)
 */
describe('GET /users/church/join-request', () => {
  const list = (userId: number) =>
    http(getCtx()).get('/users/church/join-request', { as: userId });

  // 검증: 신청이 12건이면 createdAt 최신순 10건만 돌려주고 교회 정보가 담긴다
  // 준비: 교회 2곳, 내 신청 12건(상태 4종 섞음). id 순서와 createdAt 순서가 다르도록 createdAt 을 명시적으로 지정,
  //   다른 사용자의 신청 1건도 함께 준비
  // 기대: 200, 길이 10, id 순서가 createdAt 내림차순과 같고(가장 오래된 2건 제외), 각 항목의 userId·status·church 일치,
  //   다른 사용자의 신청은 없음
  it('신청 12건 → createdAt 최신순 10건, 교회 정보 포함', async () => {
    const ds = getCtx().dataSource;
    const { church: churchA } = await createChurchWithOwner(ds);
    const { church: churchB } = await createChurchWithOwner(ds);
    const user = await createUser(ds);
    const other = await createUser(ds);
    const statuses = Object.values(ChurchJoinRequestStatusEnum);
    const base = Date.parse('2025-01-01T00:00:00Z');
    const day = 24 * 60 * 60 * 1000;
    // 생성 순서(id)와 다른 createdAt 순서: 일 단위 오프셋의 순열
    const offsets = [3, 7, 0, 11, 5, 9, 1, 10, 2, 8, 4, 6];
    const seeded: ChurchJoinModel[] = [];
    for (let i = 0; i < offsets.length; i++) {
      seeded.push(
        await createJoinRequest(ds, i % 2 === 0 ? churchA : churchB, user, {
          status: statuses[i % statuses.length],
          createdAt: new Date(base + offsets[i] * day),
        }),
      );
    }
    await createJoinRequest(ds, churchA, other);
    const expectedIds = [...seeded]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 10)
      .map((r) => r.id);

    const res = await list(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(10);
    expect(res.body.map((r: { id: number }) => r.id)).toEqual(expectedIds);
    for (const item of res.body) {
      const row = seeded.find((r) => r.id === item.id)!;
      const church = row.churchId === churchA.id ? churchA : churchB;
      expect(item).toMatchObject({
        userId: user.id,
        churchId: row.churchId,
        status: row.status,
      });
      expect(item.church).toMatchObject({
        name: church.name,
        phone: church.phone,
        address: church.address,
        detailAddress: church.detailAddress,
      });
    }
  });

  // 검증: 응답의 church 객체에 담기는 필드
  // 준비: 교회 1곳, 대기 신청 1건
  // 기대: church 키가 name·phone·address·detailAddress (id 는 select 에 없어 포함되지 않음)
  //   [확인 필요] church 에 id 가 없다 — 응답에서 신청의 churchId 로만 교회를 구분할 수 있다
  it('church 필드 구성', async () => {
    const ds = getCtx().dataSource;
    const { church } = await createChurchWithOwner(ds);
    const user = await createUser(ds);
    await createJoinRequest(ds, church, user);

    const res = await list(user.id);

    expect(res.status).toBe(200);
    expect(Object.keys(res.body[0].church).sort()).toEqual(
      ['address', 'detailAddress', 'name', 'phone'].sort(),
    );
  });

  // 검증: 신청이 없으면 빈 배열
  // 준비: 신청 없는 사용자
  // 기대: 200, []
  it('신청 없음 → 200 []', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await list(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  // 검증: soft delete 된 사용자는 조회되지 않는다
  // 준비: 사용자를 soft delete
  // 기대: 404, message UserException.NOT_FOUND
  it('soft delete 된 사용자 → 404 UserException.NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);
    await softDeleteUser(getCtx().dataSource, user);

    const res = await list(user.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(UserException.NOT_FOUND);
  });
});

/**
 * GET /users/church/join-request/pending
 *
 * [접근 정책] AccessTokenGuard 만 (위 접근 정책 표 참고)
 * [입력 검증] 없음
 * [비즈니스 정책]
 * - 내 가입 신청 중 status 가 pending 인 1건을 돌려준다. church 정보는 담기지 않는다
 * - pending 이 없으면 404(ChurchJoinException.NOT_FOUND). 다른 사용자의 pending 은 보이지 않는다
 *
 * [근거] src/user/controller/user.controller.ts(getMyPendingJoinRequest), src/user/service/user.service.ts(getMyPendingJoinRequest),
 *   src/church-join/church-join-domain/service/church-join-domain.service.ts(findMyPendingChurchJoinRequest)
 */
describe('GET /users/church/join-request/pending', () => {
  const pending = (userId: number) =>
    http(getCtx()).get('/users/church/join-request/pending', { as: userId });

  // 검증: pending 신청 조회
  // 준비: 교회 + 사용자의 pending 신청 1건 (이미 처리된 신청 1건도 함께)
  // 기대: 200, { id, churchId, userId, status: 'pending' }, church 없음
  it('pending 1건 → 200, church 없음', async () => {
    const ds = getCtx().dataSource;
    const { church } = await createChurchWithOwner(ds);
    const user = await createUser(ds);
    await createJoinRequest(ds, church, user, {
      status: ChurchJoinRequestStatusEnum.REJECTED,
    });
    const request = await createJoinRequest(ds, church, user);

    const res = await pending(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: request.id,
      churchId: church.id,
      userId: user.id,
      status: ChurchJoinRequestStatusEnum.PENDING,
    });
    expect(res.body).not.toHaveProperty('church');
  });

  // 검증: pending 이 없으면 404
  // 준비: 신청 없는 사용자
  // 기대: 404, message ChurchJoinException.NOT_FOUND
  it('신청 없음 → 404 ChurchJoinException.NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await pending(user.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(ChurchJoinException.NOT_FOUND);
  });

  // 검증: pending 이 아닌 신청과 다른 사용자의 pending 은 대상이 아니다
  // 준비: 내 신청은 approved·canceled 뿐, 다른 사용자는 pending
  // 기대: 404, message ChurchJoinException.NOT_FOUND
  it('내 신청이 pending 아님 + 타인 pending → 404', async () => {
    const ds = getCtx().dataSource;
    const { church } = await createChurchWithOwner(ds);
    const user = await createUser(ds);
    const other = await createUser(ds);
    await createJoinRequest(ds, church, user, {
      status: ChurchJoinRequestStatusEnum.APPROVED,
    });
    await createJoinRequest(ds, church, user, {
      status: ChurchJoinRequestStatusEnum.CANCELED,
    });
    await createJoinRequest(ds, church, other);

    const res = await pending(user.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(ChurchJoinException.NOT_FOUND);
  });
});

/**
 * PATCH /users/church/join-request/cancel
 *
 * [접근 정책] AccessTokenGuard 만 (위 접근 정책 표 참고)
 * [입력 검증] 없음
 * [비즈니스 정책]
 * - 내 pending 신청 1건의 status 를 canceled 로 바꾸고, 교회 정보(name·phone·address·detailAddress)가 담긴 신청을 돌려준다
 * - pending 이 없으면 404(ChurchJoinException.NOT_FOUND). 이미 취소된 신청을 다시 취소해도 같은 404
 * - 이 라우트에는 TransactionInterceptor 가 없다
 *
 * [근거] src/user/controller/user.controller.ts(cancelMyJoinRequest), src/user/service/user.service.ts(cancelMyJoinRequest),
 *   src/church-join/church-join-domain/service/church-join-domain.service.ts(updateChurchJoinRequest, findMyChurchJoinRequestById)
 */
describe('PATCH /users/church/join-request/cancel', () => {
  const cancel = (userId: number) =>
    http(getCtx()).patch('/users/church/join-request/cancel', undefined, {
      as: userId,
    });

  // 검증: pending 신청 취소
  // 준비: 교회 + 사용자의 pending 신청 1건, 다른 사용자의 pending 신청 1건
  // 기대: 200, 본문 status canceled·id 일치·church 정보 포함, DB status canceled, 다른 사용자의 신청은 pending 그대로
  it('pending → 200 status canceled, DB 반영', async () => {
    const ds = getCtx().dataSource;
    const { church } = await createChurchWithOwner(ds);
    const user = await createUser(ds);
    const other = await createUser(ds);
    const request = await createJoinRequest(ds, church, user);
    const otherRequest = await createJoinRequest(ds, church, other);

    const res = await cancel(user.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: request.id,
      churchId: church.id,
      userId: user.id,
      status: ChurchJoinRequestStatusEnum.CANCELED,
    });
    expect(res.body.church).toMatchObject({
      name: church.name,
      phone: church.phone,
      address: church.address,
      detailAddress: church.detailAddress,
    });
    expect((await findJoinRequest(request.id)).status).toBe(
      ChurchJoinRequestStatusEnum.CANCELED,
    );
    expect((await findJoinRequest(otherRequest.id)).status).toBe(
      ChurchJoinRequestStatusEnum.PENDING,
    );
  });

  // 검증: pending 이 없으면 취소할 수 없다
  // 준비: 신청 없는 사용자
  // 기대: 404, message ChurchJoinException.NOT_FOUND
  it('pending 없음 → 404 ChurchJoinException.NOT_FOUND', async () => {
    const user = await createUser(getCtx().dataSource);

    const res = await cancel(user.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(ChurchJoinException.NOT_FOUND);
  });

  // 검증: 이미 취소된 신청은 다시 취소할 수 없고 상태가 바뀌지 않는다
  // 준비: canceled 상태 신청 1건
  // 기대: 404, message ChurchJoinException.NOT_FOUND, DB status canceled 그대로
  it('이미 취소된 신청 → 404, 상태 그대로', async () => {
    const ds = getCtx().dataSource;
    const { church } = await createChurchWithOwner(ds);
    const user = await createUser(ds);
    const request = await createJoinRequest(ds, church, user, {
      status: ChurchJoinRequestStatusEnum.CANCELED,
    });

    const res = await cancel(user.id);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(ChurchJoinException.NOT_FOUND);
    expect((await findJoinRequest(request.id)).status).toBe(
      ChurchJoinRequestStatusEnum.CANCELED,
    );
  });
});
