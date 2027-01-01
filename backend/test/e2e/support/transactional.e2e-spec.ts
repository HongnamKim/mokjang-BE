/**
 * nestjs-cls 트랜잭션 플러그인(ClsPluginTransactional + TypeORM 어댑터) 전역 등록 검증:
 * TransactionHost 를 주입할 수 있고, withTransaction 이 정상 종료하면 커밋·던지면 롤백하는지 확인한다.
 * (도메인 서비스별 @Transactional 동작은 각 도메인 테스트 파일에서 다룬다)
 */
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterTypeOrm } from '@nestjs-cls/transactional-adapter-typeorm';
import { useTestApp } from '../../support/app';
import { hashPhone } from '../../../src/common/utils/encryption.util';
import { UserModel } from '../../../src/user/entity/user.entity';

const getCtx = useTestApp();

function getTxHost() {
  return getCtx().moduleRef.get<TransactionHost<TransactionalAdapterTypeOrm>>(
    TransactionHost,
  );
}

function insertUser(txHost: TransactionHost<TransactionalAdapterTypeOrm>) {
  return txHost.tx.getRepository(UserModel).insert({
    provider: 'kakao',
    providerId: 'tx-provider',
    name: '트랜잭션사용자',
    mobilePhone: '01012345678',
    mobilePhoneHash: hashPhone('01012345678'),
  });
}

/**
 * 트랜잭션 플러그인 전역 등록
 *
 * [비즈니스 정책]
 * - 트랜잭션 밖에서 txHost.tx 는 dataSource.manager 다
 * - withTransaction 안에서 던지면 그 안의 쓰기는 롤백되고, 정상 종료하면 커밋된다
 *
 * [근거] src/app.module.ts (ClsModule.forRoot), @nestjs-cls/transactional TransactionHost
 */
describe('트랜잭션 플러그인 전역 등록', () => {
  // 검증: 트랜잭션이 없으면 txHost.tx 가 기본 EntityManager 를 돌려준다
  // 준비: 없음
  // 기대: txHost.tx 가 dataSource.manager 와 같은 객체
  it('트랜잭션 밖에서 txHost.tx 는 기본 EntityManager 다', () => {
    expect(getTxHost().tx).toBe(getCtx().dataSource.manager);
  });

  // 검증: withTransaction 콜백이 던지면 안에서 한 insert 가 롤백된다
  // 준비: withTransaction 안에서 users 에 1건 insert 한 뒤 Error 를 던진다
  // 기대: withTransaction 이 reject 되고 users 행 수가 그대로 0
  it('withTransaction 안에서 던지면 쓰기가 롤백된다', async () => {
    const txHost = getTxHost();

    await expect(
      txHost.withTransaction(async () => {
        await insertUser(txHost);
        throw new Error('x');
      }),
    ).rejects.toThrow('x');

    expect(await getCtx().dataSource.getRepository(UserModel).count()).toBe(0);
  });

  // 검증: withTransaction 콜백이 정상 종료하면 커밋된다
  // 준비: withTransaction 안에서 users 에 1건 insert 하고 정상 반환
  // 기대: users 행 수가 1
  it('withTransaction 이 정상 종료하면 커밋된다', async () => {
    const txHost = getTxHost();

    await txHost.withTransaction(async () => {
      await insertUser(txHost);
    });

    expect(await getCtx().dataSource.getRepository(UserModel).count()).toBe(1);
  });
});
