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

  // env 적재 뒤에 import 해야 ConfigModule 이 테스트 값을 읽는다
  const { AppModule } = await import('../../src/app.module');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  const dataSource = app.get(DataSource);
  // 스키마를 지우기(DROP) 직전에 실제 접속한 DB 를 한 번 더 확인한다
  await assertConnectedToTestDatabase(dataSource);
  await dataSource.synchronize(true);
  await app.close();
};
