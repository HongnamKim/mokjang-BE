/**
 * 테스트 앱 하네스(test/support) 자체 검증: 부팅 시 전역 설정(configureApp)·요청 횟수 제한 해제·크론 정지·문자 가짜 객체 주입,
 * 테스트 간 초기화(resetState), 토큰·요청 헬퍼가 의도대로 동작하는지 확인한다.
 * (테스트 환경 변수 적재는 env.e2e-spec.ts, 도메인 동작은 각 도메인 테스트 파일에서 다룬다)
 */
import { SchedulerRegistry } from '@nestjs/schedule';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { resetState, useTestApp } from '../../support/app';
import { http } from '../../support/http';
import { AuthException } from '../../../src/auth/const/exception/auth.exception';
import { TempUserModel } from '../../../src/auth/entity/temp-user.entity';
import { COOLSMS_CLIENT } from '../../../src/common/provider/coolsms.provider';
import { MessageService } from '../../../src/common/service/message.service';
import { DomainAction } from '../../../src/permission/const/domain-action.enum';
import { DomainType } from '../../../src/permission/const/domain-type.enum';
import { PermissionUnitModel } from '../../../src/permission/entity/permission-unit.entity';
import { hashPhone } from '../../../src/common/utils/encryption.util';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

function insertUser() {
  return getCtx()
    .dataSource.getRepository(UserModel)
    .save({
      provider: 'kakao',
      providerId: '1',
      name: '사용자',
      mobilePhone: '01012345678',
      mobilePhoneHash: hashPhone('01012345678'),
    });
}

/**
 * 테스트 앱 하네스 — createTestApp / resetState / http·토큰 헬퍼
 *
 * [비즈니스 정책]
 * - 테스트 앱은 main.ts 와 같은 configureApp(cookie-parser, body-parser 20MB, ValidationPipe+XssSanitizerPipe, TypeOrmExceptionFilter)을 쓴다
 * - 요청 횟수 제한(ThrottlerGuard)은 skipIf 로 끄고, 부팅 후 등록된 크론은 모두 멈춘다
 * - 문자 클라이언트(COOLSMS_CLIENT)는 FakeSmsClient 로 바꾼다
 * - 매 테스트 직전 permission_unit·migrations 를 뺀 모든 테이블을 비우고 ID 를 초기화하며 캐시를 비운다
 *
 * [근거] test/support/app.ts, src/app.setup.ts, src/main.ts, src/app.module.ts, src/app.service.ts
 */
describe('테스트 앱 하네스', () => {
  // 검증: configureApp 의 cookie-parser 가 적용돼 AccessTokenGuard 가 쿠키 없음을 401 로 처리한다 (파서가 없으면 req.cookies 접근에서 500)
  // 준비: 쿠키 없이 GET /users
  // 기대: 401, message 가 AuthException.TOKEN_REQUIRED
  it('쿠키 파서와 가드가 적용된다', async () => {
    const res = await http(getCtx()).get('/users');

    expect(res.status).toBe(401);
    expect(res.body.message).toBe(AuthException.TOKEN_REQUIRED);
  });

  // 검증: 전역 ValidationPipe 의 forbidNonWhitelisted 가 적용된다
  // 준비: POST /auth/mobile-login 본문에 정의되지 않은 필드 extra. 파이프가 깨져도 실제 카카오로 요청이 나가지 않게 fetch 를 막는다
  // 기대: 400, message 에 'property extra should not exist', 카카오 요청 0회, 임시 사용자 행 생성 없음
  it('ValidationPipe의 정의되지 않은 필드 거부가 적용된다', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('테스트에서 외부 요청 금지'));

    try {
      const res = await http(getCtx()).post('/auth/mobile-login', {
        provider: 'kakao',
        token: 'kakao-token',
        extra: 1,
      });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('property extra should not exist');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(
        await getCtx().dataSource.getRepository(TempUserModel).count(),
      ).toBe(0);
    } finally {
      fetchMock.mockRestore();
    }
  });

  // 검증: 요청 횟수 제한(ThrottlerModule: 1초 10회)이 테스트 앱에서는 꺼져 있다
  // 준비: GET /auth/cookie-test 를 15회 연속 요청
  // 기대: 모두 200 (429 없음)
  it('요청 횟수 제한이 꺼져 있다', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 15; i++) {
      statuses.push((await http(getCtx()).get('/auth/cookie-test')).status);
    }

    expect(statuses).toEqual(Array(15).fill(200));
  });

  // 검증: 부팅 후 등록된 크론이 모두 멈춰 있다
  // 준비: 없음 (createTestApp 이 app.init() 뒤 크론을 정지)
  // 기대: 크론 1개 이상 등록, 실행 중인 크론 없음
  it('크론이 모두 멈춰 있다', () => {
    const jobs = getCtx().moduleRef.get(SchedulerRegistry).getCronJobs();
    const activeNames = [...jobs]
      .filter(([, job]) => job.isActive)
      .map(([name]) => name);

    expect(jobs.size).toBeGreaterThanOrEqual(1);
    expect(activeNames).toEqual([]);
  });

  // 검증: resetState 는 permission_unit 과 migrations 만 남기고 모든 테이블을 비우고 ID 를 초기화한다
  // 준비: 사용자 1명 삽입
  // 기대: resetState 후 사용자 0행, permission_unit 은 부팅 시드 수(도메인 × 액션) 그대로,
  //   migrations 는 실행 기록 그대로(비우면 다음 테스트 파일이 켜질 때 마이그레이션이 다시 실행된다), 다음 삽입 사용자 id 1
  it('resetState는 permission_unit·migrations만 남기고 비운다', async () => {
    await insertUser();

    await resetState(getCtx());

    const { dataSource } = getCtx();
    expect(await dataSource.getRepository(UserModel).count()).toBe(0);
    expect(await dataSource.getRepository(PermissionUnitModel).count()).toBe(
      Object.values(DomainType).length * Object.values(DomainAction).length,
    );
    expect(await dataSource.query('SELECT name FROM migrations')).toHaveLength(
      dataSource.migrations.length,
    );
    expect((await insertUser()).id).toBe(1);
  });

  // 검증: resetState 는 전역 캐시를 비운다 (ID 초기화 후 이전 테스트의 캐시가 남지 않도록)
  // 준비: 캐시에 k=v 저장
  // 기대: resetState 후 k 조회 결과 없음
  it('resetState는 캐시를 비운다', async () => {
    const { cache } = getCtx();
    await cache.set('k', 'v');
    expect(await cache.get('k')).toBe('v');

    await resetState(getCtx());

    expect(await cache.get('k')).toBeUndefined();
  });

  // 검증: @Transactional 서비스를 거치는 요청은 응답이 오기 전에 커밋이 끝나 있다
  //   - 라우트: DELETE /users. 픽스처 없이 사용자 1명으로 결과를 확인할 수 있어서 쓴다
  //   - 커밋 전이면 다른 커넥션에서 아직 사용자 행이 보인다
  //   - COMMIT 을 200ms 늦춘다: 늦추지 않으면 커밋을 기다리지 않고 응답해도 COMMIT 이 먼저 DB 에 도착해 통과해 버린다
  // 준비: 교회에 속하지 않은 사용자 1명, 이 요청 동안만 commitTransaction 200ms 지연
  // 기대: 200, success true, 커밋 1회(트랜잭션 없이 자동 커밋된 것이 아님), 응답 직후 다른 커넥션(dataSource) 조회에서 사용자 행이 없다
  it('응답 직후 DB에 커밋 결과가 보인다', async () => {
    const user = await insertUser();
    const commit = PostgresQueryRunner.prototype.commitTransaction;
    const delayedCommit = jest
      .spyOn(PostgresQueryRunner.prototype, 'commitTransaction')
      .mockImplementation(async function (this: PostgresQueryRunner) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return commit.call(this);
      });

    try {
      const res = await http(getCtx()).delete('/users', undefined, {
        as: user.id,
      });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(delayedCommit).toHaveBeenCalledTimes(1);
      const exists = await getCtx()
        .dataSource.getRepository(UserModel)
        .exists({ where: { id: user.id }, withDeleted: true });
      expect(exists).toBe(false);
    } finally {
      delayedCommit.mockRestore();
    }
  });

  // 검증: http 헬퍼의 as 옵션이 그 사용자의 access 토큰 쿠키를 붙여 AccessTokenGuard 를 통과한다
  // 준비: 사용자 1명
  // 기대: 200, body.id 가 사용자 id, body.name 이 저장값
  it('access 쿠키 헬퍼로 인증된다', async () => {
    const user = await insertUser();

    const res = await http(getCtx()).get('/users', { as: user.id });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(user.id);
    expect(res.body.name).toBe('사용자');
  });

  // 검증: 실제 Solapi 클라이언트 대신 FakeSmsClient 가 주입되고, MessageService 의 발송이 기록된다
  // 준비: MessageService.sendMessage 직접 호출
  // 기대: COOLSMS_CLIENT 가 ctx.sms 와 같은 객체, sms.sent 에 수신 번호가 담긴 호출 1건
  it('문자 가짜 클라이언트가 실제 Solapi 대신 주입된다', async () => {
    const { moduleRef, sms } = getCtx();
    expect(moduleRef.get(COOLSMS_CLIENT)).toBe(sms);

    await moduleRef.get(MessageService).sendMessage('01000000000', '123456');

    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0]).toMatchObject({ to: '01000000000' });
  });
});
