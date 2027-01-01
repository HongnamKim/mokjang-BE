/**
 * test/support/env.ts 의 원격 DB 보호 장치(assertSafeTestDatabase) 단위 테스트.
 * .env.test 적재 여부는 e2e(test/e2e/support/env.e2e-spec.ts)에서 확인한다.
 */
import { assertSafeTestDatabase } from '../env';

describe('assertSafeTestDatabase', () => {
  // 검증: 로컬 호스트 + 테스트 전용 DB 이름은 통과
  // 준비: localhost URL
  // 기대: 예외 없음
  it('localhost의 mokjang_test는 통과한다', () =>
    expect(() =>
      assertSafeTestDatabase('postgresql://u:p@localhost:5433/mokjang_test'),
    ).not.toThrow());

  // 검증: 127.0.0.1 도 로컬로 인정
  // 준비: 127.0.0.1 URL
  // 기대: 예외 없음
  it('127.0.0.1도 통과한다', () =>
    expect(() =>
      assertSafeTestDatabase('postgresql://u:p@127.0.0.1:5433/mokjang_test'),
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

  // 검증: 테스트 전용 DB 이름과 정확히 같지 않으면 차단
  // 준비: localhost 이지만 DB 이름이 개발 DB 이거나, 이름 일부에만 test 가 들어간 경우
  // 기대: 예외
  it.each(['mokjang-BE', 'latest', 'contest', 'mokjang_test2'])(
    'DB 이름이 %s면 중단한다',
    (dbName) =>
      expect(() =>
        assertSafeTestDatabase(`postgresql://u:p@localhost:5433/${dbName}`),
      ).toThrow(),
  );

  // 검증: 값 없음 차단
  // 준비: undefined
  // 기대: 예외
  it('값이 없으면 중단한다', () =>
    expect(() => assertSafeTestDatabase(undefined)).toThrow());

  // 검증: 쿼리 문자열 차단 (pg 는 ?host= 로 접속 호스트를 덮어써 호스트 검사를 우회할 수 있다)
  // 준비: localhost·test DB 이름이지만 ?host=원격 이 붙은 URL
  // 기대: 예외
  it('쿼리 문자열이 있으면 중단한다', () =>
    expect(() =>
      assertSafeTestDatabase(
        'postgresql://u:p@localhost:5433/mokjang_test?host=remote.example.com',
      ),
    ).toThrow());

  // 검증: localhost 로 시작하는 다른 호스트 차단
  // 준비: 호스트가 localhost.evil.com 인 URL
  // 기대: 예외
  it('localhost로 시작하는 다른 호스트면 중단한다', () =>
    expect(() =>
      assertSafeTestDatabase(
        'postgresql://u:p@localhost.evil.com:5433/mokjang_test',
      ),
    ).toThrow());

  // 검증: postgres 가 아닌 스킴 차단
  // 준비: socket: 스킴 URL (pg 는 socket: 이면 경로를 호스트로 쓴다)
  // 기대: 예외
  it('postgres 스킴이 아니면 중단한다', () =>
    expect(() =>
      assertSafeTestDatabase('socket://localhost/mokjang_test'),
    ).toThrow());

  // 검증: DB 이름이 없으면 차단
  // 준비: 경로(DB 이름) 없는 localhost URL
  // 기대: 예외
  it('DB 이름이 없으면 중단한다', () =>
    expect(() =>
      assertSafeTestDatabase('postgresql://u:p@localhost:5433'),
    ).toThrow());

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
