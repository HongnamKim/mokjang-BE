import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { assertSafeTestDatabase, loadTestEnv } from './env';

export default async () => {
  loadTestEnv();
  assertSafeTestDatabase(process.env.DB_HOST);

  // env 적재 뒤에 import 해야 ConfigModule 이 테스트 값을 읽는다
  const { AppModule } = await import('../../src/app.module');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  await app.get(DataSource).synchronize(true);
  await app.close();
};
