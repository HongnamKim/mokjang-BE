/**
 * test/support/env.ts 의 원격 DB 보호 장치(assertSafeTestDatabase) 단위 테스트.
 * .env.test 적재 여부는 e2e(test/e2e/support/env.e2e-spec.ts)에서 확인한다.
 */
import { assertSafeTestDatabase } from '../env';

describe('assertSafeTestDatabase', () => {
  // 검증: 로컬 호스트 + test 가 들어간 DB 이름은 통과
  // 준비: localhost URL
  // 기대: 예외 없음
  it('localhost와 test가 들어간 DB 이름은 통과한다', () =>
    expect(() =>
      assertSafeTestDatabase('postgresql://u:p@localhost:5433/mokjang_test'),
    ).not.toThrow());

  // 검증: 127.0.0.1 도 로컬로 인정
  // 준비: 127.0.0.1 URL
  // 기대: 예외 없음
  it('127.0.0.1도 통과한다', () =>
    expect(() =>
      assertSafeTestDatabase('postgresql://u:p@127.0.0.1:5433/x_test'),
    ).not.toThrow());

  // 검증: 원격 호스트 차단
  // 준비: 원격 DB URL
  // 기대: 예외
  it('원격 호스트면 중단한다', () =>
    expect(() =>
      assertSafeTestDatabase(
        'postgresql://u:p@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres',
      ),
    ).toThrow());

  // 검증: DB 이름에 test 가 없으면 차단
  // 준비: localhost 이지만 DB 이름이 mokjang-BE
  // 기대: 예외
  it('DB 이름에 test가 없으면 중단한다', () =>
    expect(() =>
      assertSafeTestDatabase('postgresql://u:p@localhost:5432/mokjang-BE'),
    ).toThrow());

  // 검증: 값 없음 차단
  // 준비: undefined
  // 기대: 예외
  it('값이 없으면 중단한다', () =>
    expect(() => assertSafeTestDatabase(undefined)).toThrow());

  // 검증: 오류 메시지로 비밀번호가 새지 않는다
  // 준비: 비밀번호 secretpw 가 든 원격 URL
  // 기대: 예외 메시지에 secretpw 없음
  it('오류 메시지에 비밀번호가 없다', () => {
    let message = '';
    try {
      assertSafeTestDatabase('postgresql://u:secretpw@remote.host:5432/db');
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).not.toBe('');
    expect(message).not.toContain('secretpw');
  });
});
