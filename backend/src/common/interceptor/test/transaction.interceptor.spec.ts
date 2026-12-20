/**
 * 응답 후 커밋 버그 수정(스펙 5.10)의 계약 고정.
 *
 * 범위: TransactionInterceptor의 커밋/롤백/release 순서와 req.queryRunner 설정.
 * 분담: DB 없이 가짜 DataSource·QueryRunner로 호출 순서만 검증한다.
 *       실제 트랜잭션 동작은 도메인 e2e 테스트가 다룬다.
 */
import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { DataSource } from 'typeorm';
import { TransactionInterceptor } from '../transaction.interceptor';

function createFakes() {
  const calls: string[] = [];
  const qr: any = {
    isReleased: false,
    // 오류 경로(핸들러 오류·커밋 실패)에서 실제 QueryRunner는 트랜잭션이 아직 활성 상태라 true로 고정한다
    isTransactionActive: true,
    connect: jest.fn(async () => {
      calls.push('connect');
    }),
    startTransaction: jest.fn(async () => {
      calls.push('startTransaction');
    }),
    commitTransaction: jest.fn(async () => {
      calls.push('commit');
    }),
    rollbackTransaction: jest.fn(async () => {
      calls.push('rollback');
    }),
    release: jest.fn(async () => {
      calls.push('release');
      qr.isReleased = true;
    }),
  };
  const dataSource = { createQueryRunner: () => qr } as unknown as DataSource;
  const req: any = {};
  const context = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;

  return {
    calls,
    qr,
    req,
    context,
    interceptor: new TransactionInterceptor(dataSource),
  };
}

/**
 * [근거] src/common/interceptor/transaction.interceptor.ts
 * [비즈니스 정책] 성공 시 커밋이 끝난 뒤 release 하고 값을 내보낸다.
 *   핸들러 오류 시 롤백 후 release 하고 오류를 전파한다(커밋하지 않음).
 *   커밋 실패 시 값을 내보내지 않고 release 후 오류를 전파한다.
 *   롤백이 실패해도 release 하고 원래 오류를 전파한다.
 *   트랜잭션 시작(connect/startTransaction) 실패 시 release 후 오류를 전파한다.
 */
describe('TransactionInterceptor', () => {
  // 검증: 커밋이 끝나기 전에는 핸들러 결과가 방출되지 않고, release는 커밋 이후 1회 호출된다
  // 준비: commitTransaction이 수동으로 resolve하는 promise를 반환하게 하고 구독
  // 기대: commit resolve 전 emitted=[], 후 ['result'], 호출 순서 commit→release→emit
  it('커밋이 끝나기 전에는 핸들러 결과를 내보내지 않는다', async () => {
    const { calls, qr, context, interceptor } = createFakes();
    let resolveCommit!: () => void;
    qr.commitTransaction.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          calls.push('commit');
          resolveCommit = resolve;
        }),
    );
    const next: CallHandler = { handle: () => of('result') };

    const result$ = await interceptor.intercept(context, next);
    const emitted: string[] = [];
    const done = new Promise<void>((resolve, reject) =>
      result$.subscribe({
        next: (v) => {
          calls.push('emit');
          emitted.push(v);
        },
        error: reject,
        complete: resolve,
      }),
    );

    await new Promise((r) => setImmediate(r));
    expect(qr.commitTransaction).toHaveBeenCalledTimes(1);
    expect(emitted).toEqual([]);
    expect(qr.release).not.toHaveBeenCalled();

    resolveCommit();
    await done;

    expect(emitted).toEqual(['result']);
    expect(qr.release).toHaveBeenCalledTimes(1);
    expect(calls.slice(-3)).toEqual(['commit', 'release', 'emit']);
  });

  // 검증: 핸들러 오류 시 롤백·release 후 같은 오류가 전파되고 커밋은 호출되지 않는다
  // 준비: 핸들러가 Error를 던지는 Observable 반환
  // 기대: rollback 1회, commit 미호출, release 1회, 호출 순서 rollback→release, 같은 오류 객체로 reject
  it('핸들러 오류 시 롤백 후 오류를 전파하고 커밋하지 않는다', async () => {
    const { calls, qr, context, interceptor } = createFakes();
    const error = new Error('handler failed');
    const next: CallHandler = { handle: () => throwError(() => error) };

    const result$ = await interceptor.intercept(context, next);

    await expect(lastValueFrom(result$)).rejects.toBe(error);
    expect(qr.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(qr.commitTransaction).not.toHaveBeenCalled();
    expect(qr.release).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      'connect',
      'startTransaction',
      'rollback',
      'release',
    ]);
  });

  // 검증: 롤백이 실패해도 release는 1회 호출되고, 롤백 오류가 아니라 핸들러의 원래 오류가 전파된다
  // 준비: 핸들러가 Error를 던지고, rollbackTransaction도 다른 Error로 reject
  // 기대: release 1회, 핸들러 오류 객체로 reject
  it('롤백이 실패해도 release 하고 원래 오류를 전파한다', async () => {
    const { qr, context, interceptor } = createFakes();
    const handlerError = new Error('handler failed');
    qr.rollbackTransaction.mockRejectedValue(new Error('rollback failed'));
    const next: CallHandler = { handle: () => throwError(() => handlerError) };

    const result$ = await interceptor.intercept(context, next);

    await expect(lastValueFrom(result$)).rejects.toBe(handlerError);
    expect(qr.release).toHaveBeenCalledTimes(1);
  });

  // 검증: 트랜잭션 시작이 실패하면 release 후 오류를 전파하고 핸들러는 실행하지 않는다
  // 준비: startTransaction이 Error('start failed')로 reject
  // 기대: intercept가 같은 오류로 reject, release 1회, handle 미호출
  it('트랜잭션 시작 실패 시 release 하고 오류를 전파한다', async () => {
    const { qr, context, interceptor } = createFakes();
    const error = new Error('start failed');
    qr.startTransaction.mockRejectedValue(error);
    const next: CallHandler = { handle: jest.fn(() => of('result')) };

    await expect(interceptor.intercept(context, next)).rejects.toBe(error);
    expect(qr.release).toHaveBeenCalledTimes(1);
    expect(next.handle).not.toHaveBeenCalled();
  });

  // 검증: 커밋이 실패하면 성공 결과를 내보내지 않고 오류를 전파하며 release는 1회만 호출된다
  // 준비: commitTransaction이 Error('commit failed')로 reject
  // 기대: emitted=[], commit 오류로 reject, release 1회
  it('커밋 실패 시 성공 결과를 내보내지 않고 오류를 전파한다', async () => {
    const { qr, context, interceptor } = createFakes();
    const error = new Error('commit failed');
    qr.commitTransaction.mockRejectedValue(error);
    const next: CallHandler = { handle: () => of('result') };
    const emitted: string[] = [];

    const result$ = await interceptor.intercept(context, next);

    await expect(
      new Promise<void>((resolve, reject) =>
        result$.subscribe({
          next: (v) => emitted.push(v),
          error: reject,
          complete: resolve,
        }),
      ),
    ).rejects.toBe(error);
    expect(emitted).toEqual([]);
    expect(qr.release).toHaveBeenCalledTimes(1);
  });

  // 검증: 요청 객체에 queryRunner가 설정된다
  // 준비: 성공하는 핸들러로 intercept 호출
  // 기대: req.queryRunner가 가짜 queryRunner와 동일
  it('요청 객체에 queryRunner를 넣는다', async () => {
    const { qr, req, context, interceptor } = createFakes();
    const next: CallHandler = { handle: () => of('result') };

    await interceptor.intercept(context, next);

    expect(req.queryRunner).toBe(qr);
  });
});
