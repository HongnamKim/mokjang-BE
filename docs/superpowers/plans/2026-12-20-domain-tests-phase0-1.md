# 도메인 테스트 0~1단계 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 테스트 기반(0단계)을 갖추고, 계정·교회 루트 도메인(auth, user, subscription, churches)의 현재 동작을 API 테스트로 고정한다(1단계).

**Architecture:** 테스트마다 `AppModule` 전체를 로컬 Docker의 테스트 전용 Postgres(5433)에 띄우고 supertest로 HTTP 요청을 보낸다. 운영 전역 설정은 `main.ts`에서 추출한 `configureApp()`을 공유한다. 문자 발송 클라이언트, 요청 횟수 제한, 크론은 테스트에서 교체·정지한다. 0단계에서 `TransactionInterceptor`가 커밋 후 응답하도록 고친다.

**Tech Stack:** NestJS 10.4, TypeORM 0.3.20, PostgreSQL 16, Jest 29.7 + ts-jest 29.2, supertest 7, @nestjs/testing 10.4, dotenv 16.4

**Spec:** `docs/superpowers/specs/2026-12-20-domain-test-suite-design.md` (이 계획은 스펙을 근거로 한다. 실행자는 둘 다 읽는다.)

## Global Constraints

- 모든 경로는 `backend/` 기준. 명령은 `backend/`에서 실행한다.
- 테스트 DB: `postgresql://test:test@localhost:5433/mokjang_test`. 접속 URL의 호스트가 `localhost`/`127.0.0.1`이 아니거나 DB 이름에 `test`가 없으면 테스트 시작 전에 중단한다.
- `backend/.env.test`는 `backend/.env`의 **모든 키**를 정의한다. `NODE_ENV=development`, `TZ=UTC`. 문자·OAuth 키는 더미 값. git 추적 제외(루트 `.gitignore`의 `.env.test` 규칙).
- `src/` 변경 허용 범위: `src/main.ts`(→ `configureApp` 추출), 새 파일 `src/app.setup.ts`, `src/common/interceptor/transaction.interceptor.ts`(커밋 순서 수정). 그 외 `src/`는 고치지 않는다. 버그로 보이면 현재 동작대로 단언하고 주석에 `[확인 필요] 이유`를 쓴다.
- DB 오류(`QueryFailedError`)는 모든 환경에서 `TypeOrmExceptionFilter`가 HTTP 400 + 본문 `{ message: '데이터베이스 에러', error: 'Internal Server Error', statusCode: 500 }`으로 바꾼다(docs/operations.md 데이터 정합성 12번). 그 밖의 예외는 Nest 기본 처리.
- 테스트는 **현재 코드의 동작**을 단언한다. 아래 각 Task의 기대값은 사전 조사 결과다. 실제 실행 결과가 다르면 코드를 다시 읽고 **현재 동작에 맞춘다**(테스트 쪽을 고친다). 의도와 달라 보이면 `[확인 필요]`를 단다.
- 주석 규칙(스펙 6.1): 한국어. 파일 맨 위(범위·분담), `describe` 위(엔드포인트, `[접근 정책]`, `[입력 검증]`, `[비즈니스 정책]`, `[근거]` 파일 경로), `it` 위(`검증`/`준비`/`기대` 3항목). 정책 내용은 코드에서 확인한 것만 쓴다.
- 상태 코드만 단언 금지: 응답 본문 주요 필드 + DB 저장값(+ 부수 효과)을 함께 단언한다.
- 정책 수치는 하드코딩하지 않는다. env에서 오는 값은 `process.env`에서 읽고(`DAILY_VERIFY_REQUEST_LIMITS` 등), 코드 상수는 해당 상수를 import 한다(`src/mobile-verification/const/verification.constraint.ts` 등). 오류 메시지는 예외 상수가 있으면 상수를 import 해서 비교한다.
- 픽스처는 `DataSource`/Repository로 직접 만든다. 테스트 대상 API로 픽스처를 만들지 않는다.
- e2e는 직렬 실행(`--runInBand`). 모든 테스트 직전에 `resetState`가 돈다.
- 날짜 경계가 결과에 영향을 주는 테스트(일일 한도, 만료, 크론 기준일)는 `freezeTime`으로 시각을 고정한다. 일일 한도는 KST 정오(`03:00:00Z`)로 고정한다.
- 커밋 메시지: 기존 관례(`test: ...`, `fix: ...`, `chore: ...`, 한국어) + 마지막 줄 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 도메인 Task마다 **감시 확인**을 한다: 대표 규칙 1~2개를 일시적으로 깨서(예: 가드 한 줄 주석 처리, 조건 반전) 해당 테스트가 실패하는지 본 뒤 원복한다. 이 변경은 커밋하지 않는다.

## Review Focus

1. **테스트 사이 캐시 잔존**: ID를 초기화한 뒤 이전 테스트의 `church-1`/`manager-1` 캐시가 남아 있으면 새 데이터 대신 옛 데이터로 통과·실패한다 → Task 4에 캐시 초기화 테스트.
2. **잘못된 DB 접속**: `.env.test`가 없거나 원격 URL이면 테이블을 비우는 테스트가 실데이터를 지운다 → Task 3에 안전 검사 단위 테스트와 키 누락 검사.
3. **`.env` 값 섞임**: `.env.test`에 없는 키는 `backend/.env` 값(실제 문자 키 등)으로 채워진다 → Task 3에 "`.env`의 모든 키가 `.env.test`에 있다" 테스트.
4. **요청 횟수 제한(1초 10회)**: 빠른 연속 요청이 429로 실패한다 → Task 4에 15회 연속 요청 테스트.
5. **커밋 전 응답**: 응답 직후 DB 조회가 커밋 전 상태를 본다 → Task 2 인터셉터 단위 테스트 + Task 4 응답 직후 조회 테스트.

---

## 파일 구조

| 파일 | 책임 | Task |
|---|---|---|
| `.gitignore` (수정) | `**/test/` 규칙 삭제 | 1 |
| `package.json` (수정) | `jest` 키 삭제, test 스크립트 | 1 |
| `jest.config.js` (생성) | `unit`·`e2e` 두 프로젝트, 커버리지 | 1 |
| `test/jest-e2e.json`, 스캐폴딩 spec 9개 (삭제) | | 1 |
| `src/common/interceptor/transaction.interceptor.ts` (수정) | 커밋 후 응답 | 2 |
| `src/common/interceptor/test/transaction.interceptor.spec.ts` | 인터셉터 계약 | 2 |
| `docker-compose.yaml` (수정) | `postgres-test` 서비스 | 3 |
| `.env.test` (생성, 미추적) | 테스트 env | 3 |
| `test/support/env.ts` | `.env.test` 로드, DB 안전 검사 | 3 |
| `test/support/test/env.spec.ts` | 안전 검사 단위 테스트 | 3 |
| `test/support/setup-env.ts` | e2e `setupFiles` | 3 |
| `test/support/global-setup.ts` | 스키마 재생성 | 3 |
| `test/e2e/support/env.e2e-spec.ts` | env 적용·키 누락 검사 | 3 |
| `src/app.setup.ts` (생성), `src/main.ts` (수정) | `configureApp` | 4 |
| `test/support/app.ts` | 테스트 앱 부팅·초기화 | 4 |
| `test/support/fake-sms.ts` | 문자 클라이언트 가짜 | 4 |
| `test/support/tokens.ts` | 토큰 쿠키, Set-Cookie 파싱 | 4 |
| `test/support/http.ts` | 요청 헬퍼 | 4 |
| `test/support/eventually.ts`, `test/support/clock.ts` | 대기, 시각 고정 | 4 |
| `test/e2e/support/harness.e2e-spec.ts` | 하네스 검증 | 4 |
| `test/support/fixtures/*.ts` | 픽스처 | 5 |
| `test/support/access-policy.ts` | 접근 정책 표 헬퍼 | 5 |
| `test/e2e/support/fixtures.e2e-spec.ts` | 픽스처 검증 | 5 |
| `test/e2e/churches/churches-access-policy.e2e-spec.ts` | churches 접근 정책 표 | 5, 12 |
| `test/e2e/auth/*.e2e-spec.ts` | auth | 6, 7 |
| `test/e2e/user/*.e2e-spec.ts` | user | 8, 9, 10 |
| `test/e2e/subscription/subscription.e2e-spec.ts` | subscription | 11 |
| `test/e2e/churches/*.e2e-spec.ts` | churches | 12, 13, 14 |
| `docs/superpowers/reports/2026-12-20-phase1-report.md` | 1단계 보고 | 15 |

---

## 0단계: 테스트 기반

### Task 1: git 추적과 jest 구성

**Files:**
- Modify: `.gitignore:21` (`**/test/` 줄 삭제)
- Modify: `package.json` (`"jest"` 키 삭제, scripts)
- Create: `jest.config.js`
- Delete: `test/jest-e2e.json`, `test/app.e2e-spec.ts`, `src/auth/test/*.spec.ts`, `src/churches/test/*.spec.ts`, `src/common/test/*.spec.ts`, `src/user/test/*.spec.ts`

**Interfaces:**
- Produces: jest 프로젝트 이름 `unit`(테스트 `src/**/*.spec.ts`, `test/support/**/*.spec.ts`), `e2e`(테스트 `test/e2e/**/*.e2e-spec.ts`, `setupFiles: test/support/setup-env.ts`, `globalSetup: test/support/global-setup.ts`, `testTimeout` 30000). 커버리지 대상 `src/**/*.ts`(`src/main.ts`, spec 제외), 출력 `coverage/`.
- Produces: scripts `test` = `TZ=UTC jest --selectProjects unit`, `test:watch` = `TZ=UTC jest --selectProjects unit --watch`, `test:e2e` = `TZ=UTC jest --selectProjects e2e --runInBand`, `test:cov` = `TZ=UTC jest --runInBand --coverage`. `test:debug`는 그대로 둔다.

- [ ] **Step 1: `.gitignore`에서 `**/test/` 줄을 지우고, 스캐폴딩 spec 9개와 `test/jest-e2e.json`을 삭제한다**

- [ ] **Step 2: `jest.config.js`를 만들고 `package.json`의 `jest` 키를 지운 뒤 scripts를 위 값으로 바꾼다**

e2e의 `setupFiles`/`globalSetup` 파일은 Task 3에서 만든다. 이 Task에서는 두 파일을 빈 모듈(`export {}` / `export default async () => {}`)로 만들어 둔다.

- [ ] **Step 3: 구성 확인**

Run: `npx jest --listTests`
Expected: 출력 없음(스캐폴딩 spec이 목록에 없음), 오류 없음
Run: `git check-ignore -v test/e2e/x.e2e-spec.ts src/common/test/x.spec.ts; echo $?`
Expected: `1` (무시되지 않음)

- [ ] **Step 4: Commit**

```bash
# 삭제한 스캐폴딩 spec과 test/jest-e2e.json은 원래 추적 밖이라 git 변경이 아니다
git add .gitignore package.json jest.config.js test/support
git commit -m "chore: 테스트 폴더 git 추적 허용 및 jest unit/e2e 프로젝트 구성"
```

### Task 2: `TransactionInterceptor` 커밋 후 응답

**Files:**
- Modify: `src/common/interceptor/transaction.interceptor.ts`
- Test: `src/common/interceptor/test/transaction.interceptor.spec.ts`

**Interfaces:**
- Consumes: 없음. 가짜 `DataSource`(`createQueryRunner()`가 가짜 QueryRunner 반환), 가짜 `ExecutionContext`(`switchToHttp().getRequest()`가 `{}` 반환), `CallHandler`(`handle()`이 `of(value)` 또는 `throwError(...)`).
- Produces: 계약 — 성공: `commitTransaction` 완료 → `release` → 값 방출. 핸들러 오류: `isTransactionActive`면 `rollbackTransaction` → `release` → 오류 전파, `commitTransaction` 미호출. 커밋 실패: 값 방출 없음, `release` → 오류 전파. 모든 경로에서 `release` 정확히 1회(`isReleased`로 중복 방지). `req.queryRunner` 설정은 그대로.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
describe('TransactionInterceptor', () => {
  it('커밋이 끝나기 전에는 핸들러 결과를 내보내지 않는다', async () => {
    // commitTransaction이 수동으로 resolve하는 promise를 반환하게 한 뒤 구독
    // expect(emitted).toEqual([])  → commit resolve 후 → expect(emitted).toEqual(['result'])
    // expect(qr.release).toHaveBeenCalledTimes(1), release는 commit 이후 호출(호출 순서 기록)
  });
  it('핸들러 오류 시 롤백 후 오류를 전파하고 커밋하지 않는다', async () => {
    // expect(qr.rollbackTransaction).toHaveBeenCalledTimes(1)
    // expect(qr.commitTransaction).not.toHaveBeenCalled()
    // expect(qr.release).toHaveBeenCalledTimes(1); 구독 결과는 같은 오류 객체로 reject
  });
  it('커밋 실패 시 성공 결과를 내보내지 않고 오류를 전파한다', async () => {
    // commitTransaction이 Error('commit failed')로 reject
    // emitted === [], 오류 전파, release 1회
  });
  it('요청 객체에 queryRunner를 넣는다', async () => {
    // expect(req.queryRunner).toBe(qr)
  });
});
```

각 `it` 위에 규칙 6.1의 `검증/준비/기대` 주석, 파일 맨 위에 "응답 후 커밋 버그 수정(스펙 5.10)의 계약 고정" 주석.

- [ ] **Step 2: 실패 확인**

Run: `npm test -- transaction.interceptor`
Expected: 첫 번째·세 번째 테스트 FAIL(커밋 전에 값이 방출됨)

- [ ] **Step 3: 인터셉터 수정**

`tap(async () => …)`를 `concatMap(async (data) => { commit; release; return data; })`로 바꾸고, `catchError`를 그 뒤에 두어 커밋 실패도 처리한다(롤백은 `isTransactionActive`일 때만, release는 `!isReleased`일 때만).

- [ ] **Step 4: 통과 확인**

Run: `npm test -- transaction.interceptor`
Expected: 4 passed
Run: `npm run build`
Expected: 오류 없음

- [ ] **Step 5: Commit**

```bash
git add src/common/interceptor/transaction.interceptor.ts src/common/interceptor/test/transaction.interceptor.spec.ts
git commit -m "fix: TransactionInterceptor가 커밋 완료 후 응답하도록 수정"
```

### Task 3: 테스트 DB와 환경 변수

**Files:**
- Modify: `docker-compose.yaml` (서비스 추가)
- Create: `.env.test`, `test/support/env.ts`, `test/support/test/env.spec.ts`, `test/support/setup-env.ts`, `test/support/global-setup.ts`, `test/e2e/support/env.e2e-spec.ts`

**Interfaces:**
- Produces (`test/support/env.ts`):
  - `BACKEND_ROOT: string` — `backend/` 절대 경로
  - `loadTestEnv(): void` — `${BACKEND_ROOT}/.env.test`를 dotenv `override: true`로 `process.env`에 적재. 파일이 없으면 `Error('backend/.env.test 가 없습니다 …')`.
  - `assertSafeTestDatabase(dbUrl: string | undefined): void` — URL 파싱 후 호스트 ∉ {`localhost`, `127.0.0.1`} 또는 DB 이름(경로)에 `test` 없음 → `Error`. 메시지에 비밀번호를 넣지 않는다.
- Produces (`test/support/setup-env.ts`): `loadTestEnv(); assertSafeTestDatabase(process.env.DB_HOST);` — **`AppModule`을 import 하기 전에** 실행돼야 한다(`ConfigModule.forRoot()`가 import 시점에 env를 읽음).
- Produces (`test/support/global-setup.ts`): default export async 함수 — `loadTestEnv()` → 안전 검사 → `AppModule`을 **동적 import** → `NestFactory.createApplicationContext(AppModule, { logger: false })` → `app.get(DataSource).synchronize(true)` → `app.close()`.

`docker-compose.yaml`에 추가할 서비스:

```yaml
  postgres-test:
    image: postgres:16
    build: .
    ports:
      - '5433:5432'
    tmpfs:
      - /var/lib/postgresql/data
    environment:
      POSTGRES_USER: test
      POSTGRES_PASSWORD: test
      POSTGRES_DB: mokjang_test
```

`.env.test` 키(값은 테스트용): `NODE_ENV=development`, `TZ=UTC`, `DB_TYPE=postgres`, `DB_HOST=postgresql://test:test@localhost:5433/mokjang_test`, `DB_PORT=5433`, `DB_USERNAME=test`, `DB_PASSWORD=test`, `DB_DATABASE=mokjang_test`, `DAILY_REQUEST_INFO_LIMITS`, `DAILY_REQUEST_INFO_RETRY_LIMITS`, `REQUEST_INFO_EXPIRE_DAYS`, `REQUEST_INFO_VALIDATION_LIMITS`, `PROTOCOL=http`, `HOST=localhost`, `PORT=3000`, `CLIENT_HOST=localhost`, `CLIENT_PORT=3001`, `LOGIN_URI`, `SMS_API_KEY`, `SMS_API_SECRET`, `FROM_NUMBER`, `BETA_TEST_TO_NUMBER`, `JWT_SECRET`, `JWT_EXPIRES_TEMP`, `JWT_EXPIRES_ACCESS`, `JWT_EXPIRES_REFRESH`, `ACCESS_TOKEN_KEY`, `REFRESH_TOKEN_KEY`, `TEMPORAL_TOKEN_KEY`, `VERIFY_CODE_LENGTH=6`(검증 DTO가 `@Length(6,6)`), `DAILY_VERIFY_REQUEST_LIMITS`, `VERIFY_LIMITS`, `VERIFY_EXPIRES_MINUTES`, `MOKJANG_ADMIN`, `GOOGLE_*`·`NAVER_*`·`KAKAO_*` × (`CLIENT_ID`, `CLIENT_SECRET`, `CALLBACK_URL`). 값 형식은 `app.module.ts`의 Joi 스키마와 각 사용처(`token.service.ts` 등)를 보고 맞춘다. `backend/.env`의 값을 열어 보거나 복사하지 않는다.

- [ ] **Step 1: 안전 검사 단위 테스트 작성** (`test/support/test/env.spec.ts`)

```ts
it('localhost와 test가 들어간 DB 이름은 통과한다', () =>
  expect(() => assertSafeTestDatabase('postgresql://u:p@localhost:5433/mokjang_test')).not.toThrow());
it('127.0.0.1도 통과한다', () =>
  expect(() => assertSafeTestDatabase('postgresql://u:p@127.0.0.1:5433/x_test')).not.toThrow());
it('원격 호스트면 중단한다', () =>
  expect(() => assertSafeTestDatabase('postgresql://u:p@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres')).toThrow());
it('DB 이름에 test가 없으면 중단한다', () =>
  expect(() => assertSafeTestDatabase('postgresql://u:p@localhost:5432/mokjang-BE')).toThrow());
it('값이 없으면 중단한다', () => expect(() => assertSafeTestDatabase(undefined)).toThrow());
it('오류 메시지에 비밀번호가 없다', () => {
  // toThrow 메시지에 'secretpw'가 포함되지 않음 (URL: postgresql://u:secretpw@remote.host:5432/db)
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test -- env.spec` / Expected: FAIL(모듈 없음)

- [ ] **Step 3: `test/support/env.ts`, `setup-env.ts`, `global-setup.ts` 구현, compose 서비스와 `.env.test` 작성**

- [ ] **Step 4: 단위 테스트 통과** — Run: `npm test -- env.spec` / Expected: 6 passed

- [ ] **Step 5: env 적용 e2e 테스트 작성** (`test/e2e/support/env.e2e-spec.ts`, 앱 부팅 없이 `process.env`만 확인)

```ts
it('DB_HOST가 테스트 DB를 가리킨다', () =>
  expect(process.env.DB_HOST).toBe('postgresql://test:test@localhost:5433/mokjang_test'));
it('NODE_ENV는 development다', () => expect(process.env.NODE_ENV).toBe('development'));
it('backend/.env의 모든 키가 .env.test에 있다', () => {
  // backend/.env가 없으면 이 테스트를 건너뛴다(it.skip 분기). 있으면 두 파일을 dotenv.parse 해서
  // Object.keys(env).filter(k => !(k in envTest)) 가 [] 인지 확인. 값은 비교·출력하지 않는다.
});
```

- [ ] **Step 6: 실행**

Run: `docker compose up -d postgres-test && npm run test:e2e -- env.e2e`
Expected: 3 passed. 전역 setup이 `mokjang_test`에 테이블을 만든다(확인: `docker compose exec -T postgres-test psql -U test -d mokjang_test -Atc "select count(*) from pg_tables where schemaname='public'"` → 40 이상).

- [ ] **Step 7: Commit**

```bash
git add docker-compose.yaml test/support/env.ts test/support/test/env.spec.ts test/support/setup-env.ts test/support/global-setup.ts test/e2e/support/env.e2e-spec.ts
git commit -m "test: 로컬 테스트 DB와 테스트 환경 변수 로드·안전 검사 추가"
```

### Task 4: 테스트 앱 하네스

**Files:**
- Create: `src/app.setup.ts`; Modify: `src/main.ts`
- Create: `test/support/app.ts`, `test/support/fake-sms.ts`, `test/support/tokens.ts`, `test/support/http.ts`, `test/support/eventually.ts`, `test/support/clock.ts`
- Test: `test/e2e/support/harness.e2e-spec.ts`

**Interfaces:**
- Produces (`src/app.setup.ts`): `configureApp(app: INestApplication): void` — `main.ts`에 있던 환경 무관 전역 설정을 옮긴다: `cookieParser.default()`, `bodyParser.json({ limit: '20mb' })`, `bodyParser.urlencoded({ limit: '20mb', extended: true })`, `useGlobalPipes(new ValidationPipe({ transform: true, transformOptions: { enableImplicitConversion: true }, whitelist: true, forbidNonWhitelisted: true }), new XssSanitizerPipe())`, `useGlobalFilters(new TypeOrmExceptionFilter())`. `main.ts`는 `NestFactory.create` 직후 `configureApp(app)`을 부르고, `NODE_ENV`에 따라 달라지는 helmet·CORS·Swagger는 `main.ts`에 남긴다.
- Produces (`test/support/fake-sms.ts`): `class FakeSmsClient { sent: Array<Parameters<SolapiMessageService['send']>[0]>; send(arg): Promise<unknown>; failNext(error?: Error): void; reset(): void }` — `failNext` 후 다음 `send` 1회가 예외를 던진다.
- Produces (`test/support/app.ts`):
  - `interface TestContext { app: INestApplication; moduleRef: TestingModule; dataSource: DataSource; jwt: JwtService; sms: FakeSmsClient; cache: Cache }`
  - `interface CreateTestAppOptions { fakeOAuth?: boolean }` — `true`면 `AuthGuard('google'|'naver'|'kakao')`를 가짜로 교체: 요청 헤더 `x-test-oauth-user`(JSON `{ provider, providerId }`)가 있으면 `req.user`에 넣고 통과, 없으면 `req.user` 없이 통과.
  - `createTestApp(options?): Promise<TestContext>` — `Test.createTestingModule({ imports: [AppModule] })`, `overrideProvider(COOLSMS_CLIENT).useValue(fakeSms)`, `overrideProvider(getOptionsToken()).useValue({ throttlers: [{ ttl: 1000, limit: 10 }], skipIf: () => true })`(`@nestjs/throttler`), `createNestApplication()` → `configureApp(app)` → `app.init()` → `SchedulerRegistry`의 모든 크론 정지.
  - `closeTestApp(ctx): Promise<void>`
  - `resetState(ctx): Promise<void>` — `pg_tables`(schema `public`)에서 `permission_unit`을 뺀 모든 테이블을 `TRUNCATE … RESTART IDENTITY CASCADE`, `cache.clear()`, `sms.reset()`, `jest.useRealTimers()`.
  - `useTestApp(options?): () => TestContext` — 호출한 `describe` 범위에 `beforeAll(createTestApp)`, `afterAll(closeTestApp)`, `beforeEach(resetState)`를 등록하고 컨텍스트 getter를 반환.
- Produces (`test/support/tokens.ts`):
  - `signToken(ctx, id: number, type: AuthType, opts?: { expiresIn?: string | number }): string` — `ctx.jwt.sign({ id, type }, …)`(전역 `JWT_SECRET`)
  - `accessCookie(ctx, userId, opts?)`, `tempCookie(ctx, tempUserId, opts?)`, `refreshCookie(ctx, userId, opts?)`: `string` — `"<env 쿠키 이름>=<jwt>"`
  - `parseSetCookies(res: Response): Record<string, { value: string; attributes: Record<string, string | true> }>` — 같은 이름이 여러 번 오면 마지막 값
- Produces (`test/support/http.ts`): `http(ctx): { get(path, opts?); post(path, body?, opts?); patch(path, body?, opts?); delete(path, body?, opts?) }` 각 `Promise<supertest.Response>`. `interface RequestOptions { as?: number; cookies?: string[]; headers?: Record<string, string>; query?: Record<string, string> }` — `as`는 그 userId의 access 쿠키를 붙인다.
- Produces (`test/support/eventually.ts`): `eventually<T>(fn: () => Promise<T>, opts?: { timeoutMs?: number; intervalMs?: number }): Promise<T>` — `fn`이 예외 없이 끝날 때까지 재시도(기본 2000ms / 25ms), 시간 초과 시 마지막 예외를 던진다.
- Produces (`test/support/clock.ts`): `freezeTime(iso: string): void` — `jest.useFakeTimers({ now: new Date(iso), doNotFake: [Date 외 전부] })`로 `Date`만 고정. `unfreezeTime(): void`.

- [ ] **Step 1: 하네스 테스트 작성** (`test/e2e/support/harness.e2e-spec.ts`, `const getCtx = useTestApp();`)

```ts
it('쿠키 파서와 가드가 적용된다', async () => {
  const res = await http(getCtx()).get('/users');
  expect(res.status).toBe(401);
  expect(res.body.message).toBe(AuthException.TOKEN_REQUIRED);
});
it('ValidationPipe의 정의되지 않은 필드 거부가 적용된다', async () => {
  const res = await http(getCtx()).post('/auth/mobile-login', { provider: 'kakao', providerId: '1', extra: 1 });
  expect(res.status).toBe(400);
  expect(res.body.message).toContain('property extra should not exist');
});
it('요청 횟수 제한이 꺼져 있다', async () => {
  // GET /auth/cookie-test 15회 연속 → 모두 200
});
it('크론이 모두 멈춰 있다', () => {
  // SchedulerRegistry.getCronJobs()의 모든 job이 실행 중이 아님 (job 수 ≥ 1 도 함께 확인)
});
it('resetState는 permission_unit만 남기고 비운다', async () => {
  // users에 행 삽입 → resetState → user 0행, permission_unit 16행
});
it('resetState는 캐시를 비운다', async () => {
  // 교회 A(이름 'A') 생성 후 소유자로 GET /churches/1 → name 'A' (캐시 적재)
  // resetState → 교회 B(이름 'B', 다시 id 1) 생성 → GET /churches/1 → name 'B'
  // (Task 5 전이므로 이 테스트 안에서 Repository로 최소 데이터를 직접 만든다. Task 5 후 픽스처로 교체해도 됨)
});
it('응답 직후 DB에 커밋 결과가 보인다', async () => {
  // 사용자 삽입 → PATCH /users { name: '변경' } (as: user.id) → 응답 직후 dataSource로 조회 → name '변경'
});
it('access 쿠키 헬퍼로 인증된다', async () => {
  // 사용자 삽입 → GET /users (as: user.id) → 200, body.id === user.id
});
it('문자 가짜 클라이언트가 실제 Solapi 대신 주입된다', () => {
  // getCtx().moduleRef.get(COOLSMS_CLIENT) === getCtx().sms
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm run test:e2e -- harness` / Expected: FAIL(모듈 없음)

- [ ] **Step 3: `configureApp` 추출 후 `npm run build` 통과 확인, 지원 모듈 구현**

- [ ] **Step 4: 통과 확인** — Run: `npm run test:e2e -- harness` / Expected: 9 passed

- [ ] **Step 5: 개발 서버 회귀 확인** — Run: `npm run start:dev` 후 `curl -s -o /dev/null -w "%{http_code}" localhost:3000/users` / Expected: `401`, `curl -s -X POST localhost:3000/auth/mobile-login -H 'content-type: application/json' -d '{"extra":1}'` → 400, `curl -s localhost:3000/churches/99999999999/request` → HTTP 400 + 본문 `statusCode: 500`(필터 적용), `curl -s -o /dev/null -w '%{http_code}' localhost:3000/api` → 200. 확인 후 서버 종료.

- [ ] **Step 6: Commit**

```bash
git add src/app.setup.ts src/main.ts test/support test/e2e/support/harness.e2e-spec.ts
git commit -m "test: 테스트 앱 하네스(부팅·초기화·토큰·요청·시각 고정) 추가 및 configureApp 추출"
```

### Task 5: 픽스처와 접근 정책 표 헬퍼

**Files:**
- Create: `test/support/fixtures/index.ts`, `test/support/fixtures/user.ts`, `test/support/fixtures/church.ts`, `test/support/fixtures/verification.ts`, `test/support/access-policy.ts`
- Test: `test/e2e/support/fixtures.e2e-spec.ts`, `test/e2e/churches/churches-access-policy.e2e-spec.ts`

**Interfaces:**
- Consumes: `TestContext`, `http`, `accessCookie`, `signToken` (Task 4)
- Produces (`test/support/fixtures`, 모두 `ds: DataSource`를 첫 인자로 받고 저장된 엔티티를 반환):
  - `createUser(ds, overrides?: Partial<UserModel>): Promise<UserModel>` — 기본값: provider `'kakao'`, providerId·mobilePhone은 호출마다 고유(`010` + 8자리), name `'테스트사용자'`, mobilePhoneVerified·privacyPolicyAgreed `true`, role `none`
  - `createTempUser(ds, overrides?: Partial<TempUserModel>): Promise<TempUserModel>` — provider·providerId 고유
  - `createTrialSubscription(ds, user, overrides?: Partial<SubscriptionModel>): Promise<SubscriptionModel>` — `subscription-domain.service.ts`의 무료체험 생성과 같은 값: status `pending`, currentPlan `freeTrial`, isFreeTrial `true`, paymentSuccess `true`, maxMembers 500(`plan-member-size.enum.ts`), currentPeriodStart 지금, currentPeriodEnd 지금+100년, isCurrent `true`, userId
  - `createMember(ds, church, overrides?: Partial<MemberModel>): Promise<MemberModel>` — Member의 NOT NULL 컬럼을 채운다
  - `createChurchWithOwner(ds, opts?: { owner?: Partial<UserModel>; church?: Partial<ChurchModel>; subscription?: Partial<SubscriptionModel> }): Promise<{ owner: UserModel; church: ChurchModel; subscription: SubscriptionModel; ownerChurchUser: ChurchUserModel; ownerMember: MemberModel }>` — `POST /churches` 결과와 같은 상태: 구독 status `active`, 교회(joinCode 고유 6자, ownerUserId, subscriptionId), 소유자 Member, church.memberCount 1, ChurchUser(role `owner`, isPermissionActive `true`, joinedAt 지금, memberId), owner.role `owner`
  - `createManager(ds, church, opts?: { user?: Partial<UserModel>; churchUser?: Partial<ChurchUserModel>; units?: Array<[DomainType, DomainAction]>; linkMember?: boolean }): Promise<{ user: UserModel; churchUser: ChurchUserModel; member: MemberModel | null; template: PermissionTemplateModel | null }>` — 기본: user.role `manager`, ChurchUser role `manager`, isPermissionActive `true`, Member 연결(`linkMember` 기본 `true`). `units`가 있으면 그 유닛(시드된 `permission_unit`에서 조회)으로 템플릿을 만들어 연결
  - `createChurchMemberUser(ds, church, opts?: { user?: Partial<UserModel> }): Promise<{ user: UserModel; churchUser: ChurchUserModel; member: MemberModel }>` — role `member`
  - `createJoinRequest(ds, church, user, overrides?: Partial<ChurchJoinModel>): Promise<ChurchJoinModel>` — status `pending`
  - `createMobileVerification(ds, user, overrides?: Partial<MobileVerificationModel>): Promise<MobileVerificationModel>` — 기본: type `UPDATE_MOBILE_PHONE`, code `'123456'`, mobilePhone, expiresAt 지금+5분, isActive `true`
  - `softDeleteUser(ds, user): Promise<void>`
- Produces (`test/support/access-policy.ts`):

```ts
export type GuardKind =
  | 'access'       // AccessTokenGuard
  | 'temporal'     // TemporalTokenGuard
  | 'refresh'      // RefreshTokenGuard
  | 'user'         // UserGuard
  | 'manager'      // ChurchManagerGuard
  | 'owner'        // ChurchOwnerGuard
  | 'subscription';// SubscriptionGuard
export interface AccessPolicyRow {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: string;          // ':churchId'는 헬퍼가 만든 교회 id로 치환
  guards: GuardKind[];   // 실행 순서대로
  body?: object;         // 가드 통과 후 파이프에서 막히지 않을 유효한 body (gone 행에 필요)
  gone?: true;           // 가드를 모두 통과하면 410
  note: string;          // 정책 주석 한 줄 (it 이름과 주석에 쓰임)
}
export function describeAccessPolicy(title: string, getCtx: () => TestContext, rows: AccessPolicyRow[]): void;
```

  행마다, 가드마다 아래 케이스를 `it`으로 만든다. 각 케이스의 행위자는 "앞선 가드는 모두 통과하고 해당 가드만 실패"하도록 헬퍼가 픽스처로 만든다. 메시지는 예외 상수를 import 해서 비교한다(상수가 없으면 코드의 문자열).
  - `access`: 쿠키 없음 → 401 `TOKEN_REQUIRED` / 만료 토큰(`expiresIn: -10`) → 401 `TOKEN_EXPIRED` / 다른 비밀키로 서명 → 401 `TOKEN_INVALID` / refresh 타입 토큰을 access 쿠키에 → 401 `TOKEN_TYPE_ERROR`
  - `temporal`, `refresh`: 위와 같은 4가지를 해당 쿠키로(타입 오류는 access 타입 토큰 사용)
  - `user`: soft-delete된 사용자의 유효한 토큰 → 404 `UserException.NOT_FOUND`
  - `manager`: 교회 미소속 사용자 → 403 `ManagerException.FORBIDDEN` / `isPermissionActive=false` 관리자 → 403 `IN_ACTIVE` / 교인 미연결 관리자 → 403 `NOT_LINKED` / 없는 churchId → 404 (교회 없음)
  - `owner`: 같은 교회 관리자 → 403 `'교회 소유자만 접근할 수 있습니다.'`
  - `subscription`: 소유자 + 구독 status `expired` → 403 `EXPIRE_SUBSCRIPTION` / currentPeriodEnd 과거 → 403 같은 메시지 / paymentSuccess `false` → 403 같은 메시지
  - `gone: true`: 모든 가드를 통과하는 행위자 → 410
  - `guards: []`: "인증 없이 401/403이 아님"만 확인(본문 검증은 도메인 테스트에서)

- [ ] **Step 1: 픽스처 테스트 작성** (`test/e2e/support/fixtures.e2e-spec.ts`)

```ts
it('createChurchWithOwner의 소유자는 관리자 가드를 통과한다', async () => {
  // GET /churches/:id (as: owner.id) → 200, body.id === church.id
});
it('createManager 기본값은 관리자 가드를 통과한다', async () => { /* 200 */ });
it('linkMember:false 관리자는 교인 미연결로 403', async () => {
  // body.message === ManagerException.NOT_LINKED
});
it('createTrialSubscription은 무료체험 생성 값과 같다', async () => {
  // status 'pending', currentPlan 'freeTrial', isFreeTrial true, paymentSuccess true, maxMembers 500,
  // currentPeriodEnd - currentPeriodStart ≥ 99년
});
it('createManager의 units는 시드된 permission_unit으로 템플릿을 만든다', async () => {
  // units [[DomainType.MEMBER, DomainAction.READ]] → template.permissionUnits 길이 1, domain 'member', action 'read'
});
```

- [ ] **Step 2: churches 접근 정책 표의 첫 두 행 작성** (`test/e2e/churches/churches-access-policy.e2e-spec.ts`)

```ts
describeAccessPolicy('churches 접근 정책', getCtx, [
  { method: 'get', path: '/churches/:churchId', guards: ['access', 'manager'],
    note: '교회 관리자(소유자 포함)만 조회. 구독 검사 없음' },
  { method: 'patch', path: '/churches/:churchId', guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 수정, 유효한 구독 필요' },
]);
```

파일 맨 위와 각 행에 정책 주석(ChurchReadGuard/ChurchWriteGuard 구성, 근거 파일).

- [ ] **Step 3: 실패 확인** — Run: `npm run test:e2e -- fixtures churches-access-policy` / Expected: FAIL(모듈 없음)

- [ ] **Step 4: 픽스처와 헬퍼 구현**

- [ ] **Step 5: 통과 확인** — Run: 같은 명령 / Expected: 전부 통과(정책 표 케이스 수: GET 행 4+4=8, PATCH 행 4+1+1+3=9)

- [ ] **Step 6: 감시 확인** — `church-write.guard.ts`에서 `SubscriptionGuard`를 일시 제거 → subscription 케이스 3개 FAIL 확인 → 원복

- [ ] **Step 7: Commit**

```bash
git add test/support/fixtures test/support/access-policy.ts test/e2e/support/fixtures.e2e-spec.ts test/e2e/churches/churches-access-policy.e2e-spec.ts
git commit -m "test: 루트 도메인 픽스처와 접근 정책 표 헬퍼 추가"
```

---

## 1단계: 계정 · 교회 루트

> 도메인 Task 공통 절차: (1) 기대값 목록대로 테스트 작성(주석 포함) → (2) `npm run test:e2e -- <파일>` 실행, 통과 확인. 실패하면 코드를 읽고 현재 동작에 맞추며 의심 동작은 `[확인 필요]` → (3) 감시 확인 → (4) 커밋. 각 Task의 목록은 `it` 이름 → 준비 → 기대 형식이며, 기대의 메시지는 해당 예외 상수로 비교한다.

### Task 6: auth — 가입 흐름

**Files:** Test: `test/e2e/auth/sign-up.e2e-spec.ts`
**Interfaces:** Consumes Task 4·5 전부. `AuthService`(`src/auth/service/auth.service.ts`)의 크론 메서드 `cleanUpTempUsers()`를 `ctx.moduleRef.get(AuthService)`로 호출.

- [ ] **Step 1: 접근 정책 표**: `GET /auth/temporal-token`, `POST /auth/verification/request`, `POST /auth/verification/verify`, `POST /auth/sign-in` 모두 `guards: ['temporal']`

- [ ] **Step 2: 동작 테스트 작성**

`GET /auth/temporal-token`
- 유효한 임시 토큰 → 임시 사용자 → 200, 본문 `'true'`

`POST /auth/verification/request` (body `{ name, mobilePhone, isTest? }`)
- isTest 생략(기본 internalTest) → 201, 본문 = `VERIFY_CODE_LENGTH` 자리 숫자 문자열, TempUser: verificationCode = 본문, name·mobilePhone 저장, isVerified false, verificationAttempts 0, requestAttempts 1, codeExpiresAt ≈ 지금 + `VERIFY_EXPIRES_MINUTES`분, `sms.sent` 0건. `[확인 필요] 기본값이 internalTest라 운영에서도 코드가 응답에 실림`
- isTest `production` → `sms.sent` 1건(to = mobilePhone, from = `FROM_NUMBER`, `kakaoOptions.variables['#{인증번호}']` = 저장된 코드), 본문 `{ success: true }`
- isTest `betaTest` → `sms.sent` 2건(`BETA_TEST_TO_NUMBER`, mobilePhone), 본문 길이 2 배열
- production + `sms.failNext()` → 502 `'인증번호 전송 실패. 잠시후 다시 시도해주세요.'`, TempUser 변경 없음(requestAttempts 그대로)
- 하루 한도: requestAttempts = `DAILY_VERIFY_REQUEST_LIMITS`, requestedAt = 오늘(시각 고정) → 400 한도 초과 메시지
- 날이 바뀌면 초기화: 같은 상태에서 requestedAt = 어제 → 201, requestAttempts 1. `[확인 필요] 날 경계가 프로세스 TZ(UTC) 기준 → KST 09:00에 초기화`
- 임시 사용자가 삭제됨(토큰만 유효) → 404 `TempUserException.NOT_FOUND`
- 입력 검증: mobilePhone 9자리 → 400 / name 누락 → 400 / isTest `'foo'` → 400 / 정의되지 않은 필드 → 400

`POST /auth/verification/verify` (body `{ code }`)
- 코드 일치 → 201 `{ verified: true }`, isVerified true
- 불일치 → 400 `CODE_NOT_MATCH`, verificationAttempts +1이 DB에 남음
- codeExpiresAt 과거 → 400 `CODE_EXPIRED`
- 코드 요청 이력 없음(codeExpiresAt null) → 400 `CODE_EXPIRED`
- verificationAttempts = `VERIFY_LIMITS` → 400 `EXCEED_VERIFY_LIMITS`
- 이미 인증 → 400 `ALREADY_VERIFIED`
- 입력 검증: code 5자리 → 400

`POST /auth/sign-in` (body `{ privacyPolicyAgreed }`)
- 인증 완료 임시 사용자 + true → 201 `'sign-in success'`, User 생성(provider·providerId·name·mobilePhone = TempUser 값, mobilePhoneVerified true, privacyPolicyAgreed true, role `none`, hasUsedFreeTrial false), TempUser 행 삭제(hard), Set-Cookie: access·refresh 발급(`HttpOnly`, `Secure`, `SameSite=None`, `Path=/`, `Max-Age=1209600`, `Domain` 없음), 임시 쿠키 삭제
- 미인증 → 400 `PHONE_VERIFICATION_REQUIRED`
- privacyPolicyAgreed false → 400 `PRIVACY_POLICY_REQUIRED`
- 문자열 `"false"` → 201 가입됨. `[확인 필요] enableImplicitConversion으로 Boolean("false") = true`
- 같은 provider·providerId 사용자 존재 → 400 `UserException.ALREADY_EXIST`
- 입력 검증: privacyPolicyAgreed 누락 → 400

크론 `cleanUpTempUsers()`
- createdAt 8일 전 TempUser(직접 update로 설정)와 1일 전 TempUser → 호출 후 8일 전만 삭제(시각 고정)

- [ ] **Step 3: 실행** — Run: `npm run test:e2e -- sign-up` / Expected: 전부 통과
- [ ] **Step 4: 감시 확인** — 코드 불일치 시 시도 횟수 증가 줄을 일시 주석 처리 → 해당 테스트 FAIL 확인 → 원복
- [ ] **Step 5: Commit** — `git add test/e2e/auth/sign-up.e2e-spec.ts && git commit -m "test: auth 가입 흐름(문자 인증·가입) API 테스트 추가"`

### Task 7: auth — 로그인·토큰

**Files:** Test: `test/e2e/auth/login.e2e-spec.ts`, `test/e2e/auth/oauth.e2e-spec.ts`
**Interfaces:** `oauth.e2e-spec.ts`는 `describe` 두 개: `useTestApp({ fakeOAuth: true })`(콜백), `useTestApp()`(로그인 시작 라우트, 실제 가드).

- [ ] **Step 1: 접근 정책 표**: `POST /auth/token/rotate` `['refresh']`, `POST /auth/logout` `['access']`

- [ ] **Step 2: 동작 테스트 작성**

`POST /auth/test/sign-in` (개발용, 동작만 고정. 엔드포인트 주석에 "인증 없이 아무 계정으로 로그인 가능 — 운영 노출 시 보안 이슈(docs/operations.md 보안 1번)")
- 기존 회원 provider·providerId → 201 `'login success'`, access·refresh 쿠키 발급
- 미가입 → TempUser 생성, 임시 쿠키 발급
- `loginOption=mobile` → 본문 JSON `{ accessToken, refreshToken }`, Set-Cookie 없음
- `loginOption=wrong` → 400 `INVALID_LOGIN_OPTION`, TempUser 생성 안 됨(롤백)

`POST /auth/mobile-login` (body `{ provider, providerId }`)
- 기존 회원 → 201 `{ accessToken, refreshToken }`(두 토큰 디코드: id = user.id, type ACCESS/REFRESH), Set-Cookie 없음
- 미가입 → `{ temporal }`, TempUser 1행 생성. 같은 요청을 다시 보내도 TempUser는 1행
- 입력 검증: provider 누락 → 400 / providerId `''` → 400
- `[확인 필요] OAuth 공급자 토큰 검증 없이 providerId를 신뢰`

`GET /auth/cookie-test` (개발용) — 보낸 쿠키 `{ a: '1' }` → 200 본문 `{ a: '1' }`

OAuth 콜백 (fakeOAuth)
- `it.each(['google','naver','kakao'])` 기존 회원 → 302, Location = `${PROTOCOL}://${CLIENT_HOST}:${CLIENT_PORT}`, access·refresh 쿠키
- 신규(kakao) → 302, Location = 위 + `/register`, 임시 쿠키, TempUser 생성
- `x-test-oauth-user` 헤더 없음 → 500 `LOGIN_ERROR`

OAuth 로그인 시작 (실제 가드)
- `GET /auth/login/google` → 302, Location 호스트가 `accounts.google.com`

`POST /auth/token/rotate`
- refresh 쿠키 → 201 `'refresh access_token success'`, 새 access 쿠키(디코드 id 동일), refresh 쿠키는 다시 발급하지 않음
- soft-delete된 사용자의 refresh 토큰 → 201(발급됨). `[확인 필요] 사용자 존재 확인 없음`

`POST /auth/logout` (body `{ deviceId? }`)
- body 없음 → 201 `'logout success'`, access·refresh·임시 쿠키 3개 삭제(`Expires=Thu, 01 Jan 1970`)
- deviceId(UUID) 지정 → 해당 사용자·디바이스의 DeviceModel이 soft-delete(`eventually`로 확인). `[확인 필요] 삭제 호출을 await 하지 않음`
- deviceId `null` → 400 / UUID 아님 → 400
- soft-delete된 사용자 → 404 `'유저 정보 없음'`

- [ ] **Step 3: 실행** — Run: `npm run test:e2e -- auth/login auth/oauth` / Expected: 전부 통과
- [ ] **Step 4: 감시 확인** — `handleLoginResult`의 `/register` 분기 조건 반전 → 콜백 테스트 FAIL 확인 → 원복
- [ ] **Step 5: Commit** — `git commit -m "test: auth 로그인·OAuth 콜백·토큰 갱신·로그아웃 API 테스트 추가"`

### Task 8: user — 내 정보·교회 탈퇴

**Files:** Test: `test/e2e/user/me.e2e-spec.ts`

- [ ] **Step 1: 접근 정책 표**: `GET /users` `['access']`(UserGuard 없음), `PATCH /users`·`DELETE /users`·`PATCH /users/church/leave` `['access','user']`

- [ ] **Step 2: 동작 테스트 작성**

`GET /users`
- 교회 미소속 → 200, `{ id, name, mobilePhone, mobilePhoneVerified, privacyPolicyAgreed, role, hasUsedFreeTrial }`, `churchUser: []`, `provider`·`providerId` 없음
- 교회 관리자 → `churchUser[0].member`에 `{ id, name, profileImageUrl, registeredAt, groupRole, ministryGroupRole }`
- 탈퇴한 교회(leftAt 있음)는 `churchUser`에 없음
- soft-delete된 사용자 → 404 `UserException.NOT_FOUND`

`PATCH /users` (body `{ name }`)
- name 변경 → 200 `{ data: { name: '새이름', … }, timestamp }`, DB 반영
- name `''` → 200(허용, 현재 동작)
- name 누락 → 400 / 정의되지 않은 필드 `role` → 400

`DELETE /users`
- 미소속 사용자 → 200 `{ success: true }`, users.deletedAt 설정, 이후 `GET /users` → 404
- 관리자 → ChurchUser: leftAt 설정, role `none`, memberId null, permissionTemplateId null / User soft-delete / User.role 그대로 / church.memberCount 그대로. `[확인 필요] 탈퇴 사용자의 role 미초기화`
- 소유자 → 409 `ChurchUserException.OWNER_CANNOT_LEAVE`, User 삭제 안 됨(롤백)

`PATCH /users/church/leave`
- 관리자 → 200 `{ success: true }`, ChurchUser: leftAt·role `none`·memberId null·permissionTemplateId null, User.role `none`, isPermissionActive 그대로. `[확인 필요] PermissionScope·isPermissionActive 미정리`
- 소유자 → 409 `OWNER_CANNOT_LEAVE`
- 미소속 → 404 `ChurchUserException.NOT_FOUND`

- [ ] **Step 3: 실행** — `npm run test:e2e -- user/me` / 전부 통과
- [ ] **Step 4: 감시 확인** — 소유자 탈퇴 금지 조건 일시 제거 → 409 테스트 FAIL → 원복
- [ ] **Step 5: Commit** — `git commit -m "test: user 내 정보 조회·수정·탈퇴·교회 탈퇴 API 테스트 추가"`

### Task 9: user — 휴대폰 번호 변경 인증

**Files:** Test: `test/e2e/user/mobile-phone.e2e-spec.ts`
**Interfaces:** 상수 `MAX_VERIFICATION_REQUEST`, `VERIFICATION_CODE_LENGTH`, `VERIFICATION_CODE_EXPIRE_TIME`(`src/mobile-verification/const/verification.constraint.ts`). 크론 `MobileVerificationService.callCleanUp()`.

- [ ] **Step 1: 접근 정책 표**: `POST /users/verification/request`·`POST /users/verification/verify` `['access','user']`

- [ ] **Step 2: 동작 테스트 작성** (시각은 KST 정오로 고정)

`POST /users/verification/request` (body `{ isTest, mobilePhone }`)
- isTest false → 201 `{ success: true }`, `sms.sent` 1건(to = 새 번호, `variables['#{인증번호}']` = 저장 코드), MobileVerification: type `UPDATE_MOBILE_PHONE`, code `VERIFICATION_CODE_LENGTH`자리, mobilePhone = 새 번호, expiresAt = 지금 + `VERIFICATION_CODE_EXPIRE_TIME`분, attemptCount 0, isActive true, isVerified false
- isTest true → 본문 = 코드, `sms.sent` 0건. `[확인 필요] 문자 없이 코드 획득`
- isTest `"false"`(문자열) → 본문 = 코드(true로 처리됨). `[확인 필요]`
- 기존 번호와 동일 → 409 `'기존과 동일한 휴대전화 번호입니다.'`
- 이전 active 요청이 있으면 그 행 isActive false로 바뀜
- 오늘 같은 유형 요청 `MAX_VERIFICATION_REQUEST`건 존재 → 409 `EXCEED_MAX_VERIFICATION_REQUEST`(그 직전 건수에서는 201)
- isTest false + `sms.failNext()` → 502, MobileVerification 행 없음(롤백)
- 입력 검증: mobilePhone 9자리 → 400 / isTest 누락 → 400

`POST /users/verification/verify` (body `{ inputCode }`)
- 일치 → 201 `{ data: { mobilePhone: 새 번호 } }`, verification isVerified true·attemptCount +1, users.mobilePhone 변경, mobilePhoneVerified 그대로
- 불일치 → 409 `WRONG_CODE`, attemptCount +1이 DB에 남음
- active 요청 없음 → 404 `NOT_FOUND`
- 만료 → 409 `EXPIRED_CODE`
- attemptCount 5 → 409 `EXCEED_MAX_VERIFICATION_ATTEMPTS`
- 이미 인증 → 409 `ALREADY_VERIFIED`
- 입력 검증: inputCode 5자리 → 400

크론 `callCleanUp()`
- expiresAt이 (KST 오늘 00:00 − 1일)보다 이전인 행 삭제, 이후 행 유지

- [ ] **Step 3: 실행** — `npm run test:e2e -- user/mobile-phone` / 전부 통과
- [ ] **Step 4: 감시 확인** — 일일 한도 비교를 일시 `>`로 변경 → 한도 테스트 FAIL → 원복
- [ ] **Step 5: Commit** — `git commit -m "test: user 휴대폰 번호 변경 문자 인증 API 테스트 추가"`

### Task 10: user — 내 가입 신청

**Files:** Test: `test/e2e/user/join-request.e2e-spec.ts`

- [ ] **Step 1: 접근 정책 표**: `GET /users/church/join-request`, `GET /users/church/join-request/pending`, `PATCH /users/church/join-request/cancel` 모두 `['access']`

- [ ] **Step 2: 동작 테스트 작성**

`GET /users/church/join-request`
- 신청 12건(상태 섞음) → 최신순 10건, 각 `church: { id, name, phone, address, detailAddress }`
- 신청 없음 → `[]`

`GET /users/church/join-request/pending`
- pending 1건 → `{ id, churchId, userId, status: 'pending' }`, `church` 없음
- 없음 → 404 `ChurchJoinException.NOT_FOUND`

`PATCH /users/church/join-request/cancel`
- pending → 200 `status: 'canceled'`, DB 반영
- pending 없음 → 404 `ChurchJoinException.NOT_FOUND`

- [ ] **Step 3~5: 실행 / 감시 확인(취소 시 상태값 변경) / Commit** — `git commit -m "test: user 내 교회 가입 신청 조회·취소 API 테스트 추가"`

### Task 11: subscription

**Files:** Test: `test/e2e/subscription/subscription.e2e-spec.ts`
**Interfaces:** `SubscriptionCronService.cleanupExpiredTrialsAuto()`(`src/subscription/service/subscription-cron.service.ts`)

- [ ] **Step 1: 접근 정책 표**
  - `GET /subscribe/current`, `POST /subscribe/trial` `['access','user']`
  - 410 7행 `gone: true`, `['access','user']`: `POST /subscribe/subscribe`(body `{ plan: 'basic', billingCycle: 'monthly' }`), `POST /subscribe/restore`, `POST /subscribe/retry`, `PATCH /subscribe/upgrade`, `PATCH /subscribe/downgrade`, `DELETE /subscribe/cancel`, `DELETE /subscribe/expire`
  - `DELETE /subscribe/cleanup/manual/expired-trials` `guards: []`, note `'[확인 필요] 인증 없이 교회를 하드 삭제할 수 있음'`

- [ ] **Step 2: 동작 테스트 작성**

`GET /subscribe/current`
- 무료체험 구독(교회 없음) → 200, 구독 필드(status, currentPlan, isFreeTrial, currentPeriodEnd 등), `church: null`
- 교회 연결 구독 → `church: { id, name, memberCount }`
- expired 구독만 있음 → 404 `'구독 정보를 찾을 수 없습니다.'`

`POST /subscribe/trial`
- role `none`, 사용 이력 없음 → 201, Subscription: status `pending`, currentPlan `freeTrial`, isFreeTrial true, paymentSuccess true, maxMembers 500, currentPeriodEnd ≈ +100년, isCurrent true, trialEndsAt null / users.hasUsedFreeTrial true, role `none`
- role `manager` → 403 `'교회에 가입된 사용자는 무료체험을 신청할 수 없습니다.'`
- pending 가입 신청 있음 → 409 `'대기중인 교회 가입 신청 이력이 있습니다.'`
- hasUsedFreeTrial true → 409 `'현재 진행중인 구독이 있습니다.'` `[확인 필요] 문구가 상황과 다름`

`POST /subscribe/subscribe` 입력 검증
- plan `freeTrial` → 400 `'신청할 수 없는 구독 플랜입니다.'`(파이프가 410보다 먼저)

`DELETE /subscribe/cleanup/manual/expired-trials`
- 대상 없음 → 200 `{ expiredCount: 0 }`
- 대상(isFreeTrial, trialEndsAt 과거, status `active`, 교회 연결) 1건 + 비대상 1건 → `expiredCount: 1`, 대상 교회 행 삭제(hard), 대상 사용자 role `none`, 대상 구독 status `expired`·isCurrent true. 비대상 그대로. `[확인 필요] trialEndsAt을 쓰는 코드가 없어 실제로는 대상이 생기지 않음 / 만료 후 isCurrent true`

크론 메서드 `cleanupExpiredTrialsAuto()`
- 위 대상 데이터에 직접 호출 → 같은 결과

- [ ] **Step 3~5: 실행 / 감시 확인(무료체험 role 조건 반전) / Commit** — `git commit -m "test: subscription 조회·무료체험·만료 정리 API 테스트 추가"`

### Task 12: churches — 접근 정책 전체, 목록·생성·조회

**Files:** Modify: `test/e2e/churches/churches-access-policy.e2e-spec.ts`; Test: `test/e2e/churches/churches-create-read.e2e-spec.ts`

- [ ] **Step 1: 접근 정책 표에 나머지 행 추가**
  - `GET /churches` `[]` note `'[확인 필요] 인증 없이 구독 정보 노출'`
  - `POST /churches` `['access','user']`
  - `GET /churches/:churchId/subscription` `['access','owner']`(UserGuard·SubscriptionGuard 없음)
  - `DELETE /churches/:churchId`, `PATCH /churches/:churchId/join-code`, `PATCH /churches/:churchId/owner`, `PATCH /churches/:churchId/refresh-member-count`, `POST /churches/:churchId/delete/phone-verification/requests`, `DELETE /churches/:churchId/delete/phone-verification/confirm` 모두 `['access','user','owner','subscription']`

- [ ] **Step 2: 동작 테스트 작성**

`GET /churches`
- 교회 6개(1개 soft-delete) → 200, 최대 5개, 각 `{ id, createdAt, subscription }`, soft-delete 교회 없음

`POST /churches` (body `{ name, denomination, identifyNumber, phone, address, pastor, detailAddress? }`)
- 무료체험 구독 보유, role `none` → 201. DB: 교회(입력값, ownerUserId, subscriptionId, joinCode `/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/`), 구독 status `active`, Member(name·mobilePhone = 사용자 값), church.memberCount 1, ChurchUser(role `owner`, isPermissionActive true, memberId = 그 Member), users.role `owner`. 응답 `memberCount` 0. `[확인 필요] 응답 memberCount가 DB와 다름`
- role `manager` → 409 `'소속된 교회가 있는 사용자는 교회를 생성할 수 없습니다.'`
- 무료체험 구독 없음 → 404 `'구독 정보를 찾을 수 없습니다.'`
- currentPeriodEnd 지난 무료체험 → 404 같은 메시지
- 같은 name + identifyNumber 교회 존재 → 409 `'이미 존재하는 교회입니다.'`
- 입력 검증: name 51자 → 400 / pastor 31자 → 400 / pastor `''` → 201 / detailAddress `null` → 400 / address 누락 → 400

`GET /churches/:churchId`
- 관리자 → 200, 교회 필드 + `subscription: { status, currentPeriodStart, currentPeriodEnd, nextBillingDate, isFreeTrial, trialEndsAt }`. 응답에 `dailyRequestAttempts`·`lastRequestDate` 포함 여부를 현재 동작대로 단언. `[확인 필요] @Exclude 필드 노출`
- 구독 만료(status expired)여도 200
- 숫자가 아닌 churchId(`/churches/abc`) → 현재 상태 코드 단언(`NaN` 조회가 `QueryFailedError`면 필터로 HTTP 400 + 본문 `{ message: '데이터베이스 에러', statusCode: 500 }`). `[확인 필요] 가드가 ParseIntPipe보다 먼저 NaN으로 조회`

`GET /churches/:churchId/subscription`
- 소유자 → 200 `{ data: { id, status, currentPlan, … }, timestamp }`
- 구독 만료여도 200

- [ ] **Step 3: 실행** — `npm run test:e2e -- churches-access-policy churches-create-read` / 전부 통과
- [ ] **Step 4: 감시 확인** — `ChurchReadGuard` 중복 `@UseGuards` 두 줄 중 하나를 지워도 통과(중복이므로)하고, 둘 다 지우면 manager 케이스 FAIL 확인 → 원복
- [ ] **Step 5: Commit** — `git commit -m "test: churches 접근 정책 전체와 목록·생성·조회 API 테스트 추가"`

### Task 13: churches — 수정·코드·양도·교인 수

**Files:** Test: `test/e2e/churches/churches-update.e2e-spec.ts`

- [ ] **Step 1: 동작 테스트 작성**

`PATCH /churches/:churchId`
- 소유자가 name 변경 → 200 `{ data: { name: 새 이름 }, timestamp }`, DB 반영
- 같은 교회의 다른 관리자 1명 존재 → `church.updated` 이벤트로 그 관리자에게 Notification 1건(`eventually`), 요청자 본인에게는 없음
- `memberCount` 필드 → 400 `'property memberCount should not exist'`
- name 51자 → 400
- `{ name: null }` → 현재 상태 코드 단언(NOT NULL 위반 `QueryFailedError` → 필터로 HTTP 400 예상). `[확인 필요] null이 검증을 통과`
- `{}` → 현재 상태 코드 단언(`UpdateValuesMissingError`는 필터 대상이 아니라 500 예상). `[확인 필요]`

`PATCH /churches/:churchId/join-code` (body `{ joinCode }`)
- `'abc123'` → 200, DB joinCode `'ABC123'`, 응답 `data.joinCode` `'ABC123'`
- 다른 교회 joinCode와 같음 → 409 `'이미 존재하는 교회 가입 코드입니다.'`
- `'abc-12'` → 400 `'교회 코드는 영문자와 숫자만 사용할 수 있습니다.'` / 5자 → 400 / 21자 → 400

`PATCH /churches/:churchId/owner` (body `{ newOwnerChurchUserId }`)
- 관리자에게 양도 → 200(교회 엔티티), church.ownerUserId = 새 사용자, 기존 소유자 users.role `member`·ChurchUser role `manager`, 새 소유자 users.role `owner`·ChurchUser role `owner`, 두 ChurchUser isPermissionActive true. `[확인 필요] 기존 소유자 User.role(member)과 ChurchUser.role(manager) 불일치`
- 대상이 일반 교인 → 400 `'관리자 권한의 교인에게만 교회 소유자 권한을 넘길 수 있습니다.'`
- 대상이 본인 ChurchUser → 400 `'동일한 교회 최고 관리자입니다.'`
- 다른 교회의 ChurchUser → 404 `'해당 교회 가입 정보를 찾을 수 없습니다.'`
- `newOwnerChurchUserId: 0` → 400 / `"2"`(문자열) → 숫자로 변환되어 처리

`PATCH /churches/:churchId/refresh-member-count`
- 소유자 Member + Member 2명(그중 1명 soft-delete), church.memberCount 99 → 200, 응답·DB memberCount 2

`DELETE /churches/:churchId`
- 소유자 → 200 빈 본문, 교회 그대로. `[확인 필요] 핸들러 본문이 주석 처리됨`

- [ ] **Step 2~4: 실행 / 감시 확인(joinCode 대문자 변환 제거) / Commit** — `git commit -m "test: churches 수정·가입 코드·소유자 양도·교인 수 갱신 API 테스트 추가"`

### Task 14: churches — 문자 인증 삭제 흐름과 정리 크론

**Files:** Test: `test/e2e/churches/churches-delete.e2e-spec.ts`
**Interfaces:** 크론 `ChurchesService.cleanUpChurch()`(`src/churches/service/churches.service.ts`)

- [ ] **Step 1: 동작 테스트 작성** (시각 KST 정오 고정)

`POST /churches/:churchId/delete/phone-verification/requests` (body `{ isTest }`)
- isTest false → 201 `{ success: true }`, `sms.sent` 1건(to = 소유자 mobilePhone), MobileVerification(type `DELETE_CHURCH`, mobilePhone = 소유자 번호)
- isTest true → 본문 = 코드, 문자 없음. `[확인 필요]`
- 오늘 `DELETE_CHURCH` 요청 `MAX_VERIFICATION_REQUEST`건 → 409 `EXCEED_MAX_VERIFICATION_REQUEST`. `[확인 필요] 문구가 휴대폰 변경용`
- isTest false + `sms.failNext()` → 502, MobileVerification 행은 남음(트랜잭션 없음)
- isTest 누락 → 400

`DELETE /churches/:churchId/delete/phone-verification/confirm` (body `{ inputCode }`)
- 일치 → 200 `{ success: true, id: church.id }`. DB: 교회 deletedAt 설정·joinCode/subscriptionId/ownerUserId null, 교회의 모든 활성 ChurchUser leftAt 설정(role 그대로), 그 사용자들 role `none`, 구독 status `pending`, verification isVerified true, Member는 그대로
- 불일치 → 409 `WRONG_CODE`, attemptCount +1이 DB에 남음
- 요청 없음 → 404 / 만료 → 409 `EXPIRED_CODE` / attemptCount 5 → 409 / 이미 인증 → 409 `ALREADY_VERIFIED`

크론 `cleanUpChurch()`
- deletedAt 4개월 전 교회(ChurchUser·Member 포함)와 1개월 전 교회 → 호출 후 4개월 전 교회와 그 ChurchUser·Member 행 삭제(hard), 1개월 전 교회 유지

- [ ] **Step 2~4: 실행 / 감시 확인(ConflictException 커밋 분기 제거 → 시도 횟수 테스트 FAIL) / Commit** — `git commit -m "test: churches 문자 인증 삭제 흐름과 정리 크론 테스트 추가"`

### Task 15: 1단계 마무리 보고

**Files:** Create: `docs/superpowers/reports/2026-12-20-phase1-report.md`

- [ ] **Step 1: 전체 실행** — Run: `npm test && npm run test:e2e` / Expected: 전부 통과. 세 번 연속 실행해 결과가 같은지 확인(흔들림 검사)
- [ ] **Step 2: 커버리지** — Run: `npm run test:cov` / 전체와 `src/auth`, `src/user`, `src/subscription`, `src/churches`, `src/mobile-verification`의 line·branch 커버리지를 기록
- [ ] **Step 3: 보고서 작성** — 추가한 테스트 수(파일별), 커버리지 표, 전체 실행 시간, `[확인 필요]` 목록(`grep -rn "\[확인 필요\]" test/`로 수집, 항목마다 파일:줄과 한 줄 설명), 계획 기대값과 실제 동작이 달랐던 항목
- [ ] **Step 4: Commit** — `git add docs/superpowers/reports && git commit -m "docs: 도메인 테스트 1단계 결과 보고"`
