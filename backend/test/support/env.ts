import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import * as dotenv from 'dotenv';
import { DataSource } from 'typeorm';

export const BACKEND_ROOT = join(__dirname, '..', '..');

// app.module.ts 의 envFilePath 와 같은 목록
export const APP_ENV_PATHS = ['.env.local', '.env'].map((file) =>
  join(BACKEND_ROOT, file),
);

// 테이블을 지워도 되는 유일한 DB. 이름 일부만 비교하면 latest 같은 DB 도 통과한다
const TEST_DB_NAME = 'mokjang_test';

export function loadTestEnv(): void {
  const path = join(BACKEND_ROOT, '.env.test');
  if (!existsSync(path)) {
    throw new Error(
      'backend/.env.test 가 없습니다. 테스트 DB 접속 정보와 환경 변수를 정의한 .env.test 를 만든 뒤 다시 실행하세요.',
    );
  }
  // 앱·DB 가 뜨기 전에 확인한다 (키가 빠진 채 부팅하면 원인을 알기 어려운 오류로 실패한다)
  const missingKeys = findMissingTestEnvKeys();
  if (missingKeys.length > 0) {
    throw new Error(
      `backend/.env.local(.env) 의 키 중 .env.test 에 없는 것이 있어 중단합니다: ${missingKeys.join(', ')}`,
    );
  }
  dotenv.config({ path, override: true });
}

// 앱이 읽는 env 파일(.env.local, .env)에는 있는데 .env.test 에는 없는 키 이름 목록. 파일이 없으면 빈 배열.
// 키 이름만 비교하고 값은 비교·출력하지 않는다.
export function findMissingTestEnvKeys(): string[] {
  const envKeys = APP_ENV_PATHS.filter((path) => existsSync(path)).flatMap(
    (path) => Object.keys(dotenv.parse(readFileSync(path))),
  );
  const testEnv = dotenv.parse(readFileSync(join(BACKEND_ROOT, '.env.test')));
  return [...new Set(envKeys)].filter((key) => !(key in testEnv));
}

// 테스트는 테이블을 비우므로 로컬 테스트 DB 가 아니면 시작 전에 중단한다.
export function assertSafeTestDatabase(dbUrl: string | undefined): void {
  if (!dbUrl) {
    throw new Error('DB_HOST 가 설정되지 않아 테스트를 중단합니다.');
  }

  let url: URL;
  try {
    url = new URL(dbUrl);
  } catch {
    // URL 원문에 비밀번호가 있을 수 있어 메시지에 넣지 않는다
    throw new Error('DB_HOST 를 URL 로 해석할 수 없어 테스트를 중단합니다.');
  }
  const host = url.hostname;
  const dbName = url.pathname.replace(/^\//, '');

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(
      `DB_HOST 가 postgres URL 이 아니라 중단합니다. (scheme: ${url.protocol})`,
    );
  }
  // pg 는 쿼리 문자열(?host=...)로 호스트·DB 를 덮어쓰므로 아래 검사를 우회할 수 있다. 값에 비밀번호가 있을 수 있어 메시지에 넣지 않는다
  if (url.search) {
    throw new Error(
      'DB_HOST 에 쿼리 문자열이 있어 중단합니다. (접속 대상이 바뀔 수 있음)',
    );
  }
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(
      `테스트 DB 호스트가 localhost/127.0.0.1 이 아니라 중단합니다. (host: ${host})`,
    );
  }
  if (dbName !== TEST_DB_NAME) {
    throw new Error(
      `테스트 DB 이름이 ${TEST_DB_NAME} 이 아니라 중단합니다. (database: ${dbName})`,
    );
  }
}

// env 문자열이 아니라 실제로 접속한 DB 이름을 확인한다 (assertSafeTestDatabase 와 같은 규칙).
// 테이블 삭제(dropDatabase)나 테스트 실행 전에 호출한다.
export async function assertConnectedToTestDatabase(
  dataSource: DataSource,
): Promise<void> {
  const [{ current_database: dbName }]: { current_database: string }[] =
    await dataSource.query('SELECT current_database()');
  if (dbName !== TEST_DB_NAME) {
    throw new Error(
      `접속한 DB 이름이 ${TEST_DB_NAME} 이 아니라 중단합니다. (database: ${dbName})`,
    );
  }
}
