import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import {
  assertConnectedToTestDatabase,
  assertSafeTestDatabase,
  loadTestEnv,
} from './env';

export default async () => {
  loadTestEnv();
  assertSafeTestDatabase(process.env.DB_HOST);

  // 앱은 켜질 때 마이그레이션을 먼저 실행하므로, 이전 실행의 테이블이 남지 않게 앱을 켜기 전에 비운다
  const cleaner = await new DataSource({
    type: 'postgres',
    url: process.env.DB_HOST,
  }).initialize();
  // 테이블을 지우기(DROP) 직전에 실제 접속한 DB 를 한 번 더 확인한다
  await assertConnectedToTestDatabase(cleaner);
  await cleaner.dropDatabase();
  await cleaner.destroy();

  // env 적재 뒤에 import 해야 ConfigModule 이 테스트 값을 읽는다
  const { AppModule } = await import('../../src/app.module');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  // 앱이 켜지면서 스키마가 준비된다: 빈 DB 라 마이그레이션은 실행 기록만 남고, 테이블은 엔티티 기준으로 동기화된다(NODE_ENV=development)
  await app.close();
};
