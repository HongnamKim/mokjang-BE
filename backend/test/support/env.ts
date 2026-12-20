import { existsSync } from 'fs';
import { join } from 'path';
import * as dotenv from 'dotenv';

export const BACKEND_ROOT = join(__dirname, '..', '..');

export function loadTestEnv(): void {
  const path = join(BACKEND_ROOT, '.env.test');
  if (!existsSync(path)) {
    throw new Error(
      'backend/.env.test 가 없습니다. 테스트 DB 접속 정보와 환경 변수를 정의한 .env.test 를 만든 뒤 다시 실행하세요.',
    );
  }
  dotenv.config({ path, override: true });
}

// 테스트는 테이블을 비우므로 로컬 테스트 DB 가 아니면 시작 전에 중단한다.
export function assertSafeTestDatabase(dbUrl: string | undefined): void {
  if (!dbUrl) {
    throw new Error('DB_HOST 가 설정되지 않아 테스트를 중단합니다.');
  }

  let host: string;
  let dbName: string;
  try {
    const url = new URL(dbUrl);
    host = url.hostname;
    dbName = url.pathname.replace(/^\//, '');
  } catch {
    // URL 원문에 비밀번호가 있을 수 있어 메시지에 넣지 않는다
    throw new Error('DB_HOST 를 URL 로 해석할 수 없어 테스트를 중단합니다.');
  }

  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(
      `테스트 DB 호스트가 localhost/127.0.0.1 이 아니라 중단합니다. (host: ${host})`,
    );
  }
  if (!dbName.includes('test')) {
    throw new Error(
      `테스트 DB 이름에 'test' 가 없어 중단합니다. (database: ${dbName})`,
    );
  }
}
