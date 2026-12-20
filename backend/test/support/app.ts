import {
  CanActivate,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getOptionsToken } from '@nestjs/throttler';
import { SchedulerRegistry } from '@nestjs/schedule';
import { AuthGuard } from '@nestjs/passport';
import { JwtService } from '@nestjs/jwt';
import { Cache, CACHE_MANAGER } from '@nestjs/cache-manager';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { COOLSMS_CLIENT } from '../../src/common/provider/coolsms.provider';
import { SsoEnum } from '../../src/auth/const/enum/sso.enum';
import { OauthDto } from '../../src/auth/dto/oauth.dto';
import { PermissionUnitModel } from '../../src/permission/entity/permission-unit.entity';
import { assertConnectedToTestDatabase } from './env';
import { FakeSmsClient } from './fake-sms';

export interface TestContext {
  app: INestApplication;
  moduleRef: TestingModule;
  dataSource: DataSource;
  jwt: JwtService;
  sms: FakeSmsClient;
  cache: Cache;
  baseUrl: string;
}

export interface CreateTestAppOptions {
  // true 면 AuthGuard('google'|'naver'|'kakao')를 fakeOAuthGuard 로 바꾼다
  fakeOAuth?: boolean;
}

// OAuth 공급자 왕복 없이 x-test-oauth-user 헤더(JSON { provider, providerId })를 실제 전략(validate)과 같은 OauthDto 로 req.user 에 넣는다.
// 헤더가 없으면 req.user 없이 통과한다.
const fakeOAuthGuard: CanActivate = {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const header = req.headers['x-test-oauth-user'];
    if (header) {
      const { provider, providerId } = JSON.parse(header);
      req.user = new OauthDto(provider, providerId);
    }
    return true;
  },
};

export async function createTestApp(
  options: CreateTestAppOptions = {},
): Promise<TestContext> {
  const sms = new FakeSmsClient();

  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(COOLSMS_CLIENT)
    .useValue(sms)
    // ThrottlerGuard 는 APP_GUARD(useClass)로 등록돼 있어 가드 대신 옵션을 바꿔 요청 횟수 제한을 끈다
    .overrideProvider(getOptionsToken())
    .useValue({ throttlers: [{ ttl: 1000, limit: 10 }], skipIf: () => true });

  if (options.fakeOAuth) {
    // AuthGuard(name)은 이름별로 같은 클래스를 돌려주므로 컨트롤러가 쓰는 가드와 같은 참조다
    for (const provider of Object.values(SsoEnum)) {
      builder = builder
        .overrideGuard(AuthGuard(provider))
        .useValue(fakeOAuthGuard);
    }
  }

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  // 테스트가 TRUNCATE 하기 전에 실제 접속한 DB 를 확인한다 (실패하면 이 파일의 테스트는 하나도 돌지 않는다).
  // 실패 시 앱을 닫지 않으면 DB 풀·크론이 남아 jest 가 끝나지 않는다
  try {
    await assertConnectedToTestDatabase(moduleRef.get(DataSource));
  } catch (e) {
    await app.close();
    throw e;
  }
  // supertest 가 요청마다 listen(0)을 하면 와일드카드(::)로 바인딩되는데, macOS 에서 WebStorm/IntelliJ 가
  // 127.0.0.1 의 같은 포트 번호를 쓰고 있으면 요청이 우리 앱이 아닌 IDE 서버로 간다. 127.0.0.1 에 한 번만 직접 listen 한다.
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();

  // 크론 로직은 서비스 메서드를 직접 호출해 검증한다
  const cronJobs = moduleRef.get(SchedulerRegistry).getCronJobs();
  await Promise.all([...cronJobs.values()].map((job) => job.stop()));

  return {
    app,
    moduleRef,
    dataSource: moduleRef.get(DataSource),
    jwt: moduleRef.get(JwtService),
    sms,
    cache: moduleRef.get(CACHE_MANAGER),
    baseUrl,
  };
}

export async function closeTestApp(ctx: TestContext): Promise<void> {
  await ctx.app.close();
}

// permission_unit(부팅 시드)만 남기고 모든 테이블을 비우고 ID 를 초기화한다. 캐시·가짜 문자 기록·시각 고정도 되돌린다.
export async function resetState(ctx: TestContext): Promise<void> {
  jest.useRealTimers();

  const keep = ctx.dataSource.getMetadata(PermissionUnitModel).tableName;
  const tables: { tablename: string }[] = await ctx.dataSource.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> $1`,
    [keep],
  );
  await ctx.dataSource.query(
    `TRUNCATE ${tables.map(({ tablename }) => `"${tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
  );

  await ctx.cache.clear();
  ctx.sms.reset();
}

// 호출한 describe 범위(파일 최상위면 파일 전체)에 앱 부팅·종료와 매 테스트 직전 초기화를 등록한다
export function useTestApp(options?: CreateTestAppOptions): () => TestContext {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp(options);
  });
  afterAll(() => closeTestApp(ctx));
  beforeEach(() => resetState(ctx));

  return () => ctx;
}
