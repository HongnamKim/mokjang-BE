/**
 * 테스트 환경 변수 적용 확인. 앱을 부팅하지 않고 process.env 만 본다.
 * (적재·안전 검사 로직 자체는 test/support/test/env.spec.ts 에서 단위 테스트)
 */
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import * as dotenv from 'dotenv';
import { BACKEND_ROOT } from '../../support/env';

describe('테스트 환경 변수', () => {
  // 검증: setup-env 가 .env.test 의 DB_HOST 를 적용했다
  // 준비: 없음
  // 기대: 로컬 테스트 DB URL
  it('DB_HOST가 테스트 DB를 가리킨다', () =>
    expect(process.env.DB_HOST).toBe(
      'postgresql://test:test@localhost:5433/mokjang_test',
    ));

  // 검증: NODE_ENV 가 개발 환경 값이다
  // 준비: 없음
  // 기대: development
  it('NODE_ENV는 development다', () =>
    expect(process.env.NODE_ENV).toBe('development'));

  // 검증: .env 의 모든 키가 .env.test 에 정의돼 있다 (값은 비교·출력하지 않음)
  // 준비: backend/.env 가 없으면 건너뜀
  // 기대: .env.test 에 없는 키 없음
  const envPath = join(BACKEND_ROOT, '.env');
  const itIfEnv = existsSync(envPath) ? it : it.skip;
  itIfEnv('backend/.env의 모든 키가 .env.test에 있다', () => {
    const env = dotenv.parse(readFileSync(envPath));
    const envTest = dotenv.parse(readFileSync(join(BACKEND_ROOT, '.env.test')));
    expect(Object.keys(env).filter((k) => !(k in envTest))).toEqual([]);
  });
});
