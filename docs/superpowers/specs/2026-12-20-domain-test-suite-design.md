# 도메인별 테스트 코드 도입 설계

- 작성일: 2026-12-20
- 브랜치: `dev-test` (dev에서 분기)
- 대상: `backend/` (NestJS 10, TypeORM 0.3, PostgreSQL 16)

> 표기: **(사용자 결정)** 은 대화에서 사용자가 정한 것, **(내 결정)** 은 설계자가 정한 것으로 사용자가 검토 후 바꿀 수 있다. 표기가 없는 항목은 코드에서 확인한 사실이다.

## 1. 목적

앞으로 기능을 확장·변경할 때 **기존 기능이 깨지지 않도록** 막는 안전망을 만든다. **(사용자 결정)**
테스트 커버리지는 그 진척을 보는 지표다. ERD상 루트 도메인부터 시작해 바깥쪽 도메인으로 넓혀 간다. **(사용자 결정)**

배경: 현재 테스트는 Nest CLI가 만든 스캐폴딩 9개뿐이고(전부 DI 오류로 실패) 실질 커버리지는 0이다. 서비스는 운영 중이며 1인 개발이다. 프레임워크 교체 대신 테스트로 안전망을 만드는 방향을 택했다.

## 2. 목표 · 비목표 · 반목표

**목표**
- 각 엔드포인트의 현재 동작(접근 정책, 입력 검증, 비즈니스 규칙, 부수 효과)을 테스트로 고정한다.
- 테스트를 읽는 것만으로 해당 엔드포인트의 정책을 알 수 있게 주석을 상세히 단다. **(사용자 결정)**
- 로컬 Docker의 테스트 전용 DB 위에서 명령 한 번으로 실행된다.
- 단계별 커버리지를 측정해 보고한다.

**비목표**
- 버그 수정. 테스트 작성 중 발견한 의심 동작은 기록만 하고 고치지 않는다(6.2 참고). 예외 하나: `TransactionInterceptor`의 응답 후 커밋(5.10). **(사용자 결정)**
- 외부 연동의 실제 호출 검증(문자 발송, OAuth 공급자 왕복). 가짜 객체로 대체한다.
- CI 구축. 이번 범위는 로컬 실행까지다.
- 커버리지 % 기준선(게이트) 설정. **(내 결정)** 숫자는 보고용이고, 완료 기준은 6.3의 케이스 체크리스트다.
- `NODE_ENV=production` 분기(CORS 제한, Swagger 숨김 경로, 쿠키 domain) 검증. 테스트는 `development`로 돈다.

**반목표** (기술적으로 돌아가도 이렇게 되면 실패)
- 내부 구현을 조금 바꿨을 뿐인데 테스트가 대량으로 깨지는 것 → 리팩터링을 막는 짐이 된다.
- 테스트가 개발 DB(`postgres-data`)나 원격 DB(Supabase)의 데이터를 건드리는 것.
- 상태 코드만 확인해서 커버리지 숫자만 높고 실제 검증은 없는 것.
- 실행할 때마다 결과가 달라지는 것(시각, 실행 순서, 캐시 의존).

## 3. 제약

- 앱은 실행 디렉터리의 `.env`만 읽는다(`ConfigModule.forRoot()`, `envFilePath` 없음). 루트의 `.env.dev`, `.env.test`는 앱이 읽지 않으며 둘 다 Supabase 원격 DB를 가리킨다.
- `DB_HOST`는 TypeORM `url` 옵션으로 쓰이므로 **연결 URL 전체**여야 한다.
- `app.module.ts`에 배포에 영향 주는 변경은 피한다(dev가 main으로 머지된다). 예외: 5.6의 `main.ts` 정리, 5.10의 인터셉터 수정, 12절의 트랜잭션 전환. 각각 이유를 적는다.
- 전역 파이프(`ValidationPipe`: `whitelist`, `forbidNonWhitelisted`, `transform`, `enableImplicitConversion` / `XssSanitizerPipe`)와 `cookie-parser`는 `AppModule`이 아니라 `main.ts`에서 등록된다. 테스트용 앱에도 똑같이 적용돼야 실제와 같은 동작을 검증한다.
- 인증은 쿠키 기반이다. `AccessTokenGuard`가 `req.cookies[ACCESS_TOKEN_KEY]`에서 JWT(`{ id, type: AuthType.ACCESS }`, 숫자 enum: TEMP=0, ACCESS=1, REFRESH=2)를 꺼내 `JWT_SECRET`으로 검증한다.
- 관리자 가드(`ChurchManagerGuard`)는 교회와 관리자를 전역 캐시에 5분간 저장한다(키 `church-${churchId}`, `manager-${userId}`).
- 전역 `ThrottlerGuard`: 1초에 10회 제한.
- `ScheduleModule`의 크론 6개 파일, `EventEmitter`의 `@OnEvent` 처리기(주로 `notification.service.ts`)가 있다.
- 부팅 시 `PermissionUnitSeederService`가 권한 유닛 16개를 upsert 한다.
- 시스템 시각 의존 코드가 많다(`new Date()` 약 188곳, KST↔UTC 변환). 앱 `.env`의 `TZ=UTC`.
- 이미 설치된 도구: `jest`, `ts-jest`, `supertest`, `@nestjs/testing`. 새 의존성은 꼭 필요할 때만 추가한다.

## 4. 접근 방식

### 4.1 검토한 안

| 안 | 내용 | 장점 | 단점 |
|---|---|---|---|
| A. API 테스트 위주 | 앱 전체를 테스트 DB에 띄우고 supertest로 HTTP 호출 | 가드·검증·트랜잭션·응답 형태까지 실제 그대로 검증. 내부 리팩터링에 잘 안 깨짐 | 느림, 초기 준비(토큰·기본 데이터) 필요, 실패 원인 추적 비용 |
| B. 서비스 테스트 위주 | 모듈 단위로 띄워 서비스 메서드를 직접 호출(실제 DB) | 빠름, 실패 지점이 좁음, 커버리지 상승이 빠름 | 메서드 시그니처 변경에 깨짐 → 리팩터링의 짐. 가드·검증 미검증 |
| C. A 기본 + 기준에 맞는 곳만 B | 엔드포인트는 API 테스트로, 일부만 서비스/단위 테스트 | 목표(동작 고정)에 직접 맞고 중복이 적음 | A의 단점을 그대로 가짐 |

"A와 B를 모든 도메인에서 둘 다" 하는 안도 검토했으나, CRUD 위주인 이 코드베이스에서는 같은 동작을 두 번 검증하게 되고 유지보수가 두 배가 되며 B의 깨지기 쉬움을 그대로 떠안아서 제외했다.

### 4.2 선택: C **(사용자 결정)**

기본은 API 테스트(A). 아래 세 경우에만 서비스·단위 테스트(B)를 추가한다.

1. **HTTP로 시작되지 않는 코드**: 크론(`@Cron`), 이벤트 처리기(`@OnEvent`)
2. **분기가 많아 API로 하나하나 만들기 번거로운 로직**: 이력 기간 계산(`member-history/history-date.utils.ts`), 가족 관계 그래프 병합, 권한 스코프 판정, KST 변환·음력 생일 등 날짜 유틸
3. **버그 수정 시**: 재현 테스트를 가장 좁은 범위에서 먼저 작성(이번 범위에선 버그를 고치지 않으므로 향후 규칙)

세 경우에 해당하지 않으면 API 테스트만 쓴다. 단순 CRUD 도메인 서비스에 대한 서비스 테스트는 쓰지 않는다.

## 5. 테스트 환경 설계

### 5.1 테스트 DB **(사용자 결정: 로컬 Docker에 테스트 전용 DB / 세부는 내 결정)**

`backend/docker-compose.yaml`에 서비스를 하나 추가한다.

- 서비스명 `postgres-test`, 기존과 같은 이미지 빌드(`build: .`, `postgres:16` + UTF-8 locale)
- 호스트 포트 **5433** → 컨테이너 5432 (개발 DB 5432와 분리)
- 데이터는 `tmpfs`(메모리)에 둔다: 컨테이너를 내리면 깨끗이 사라지고, 디스크 I/O가 없어 빠르다. 개발 DB 볼륨(`./postgres-data`)과 완전히 분리된다.
- 계정·DB명은 테스트 전용 값을 compose 파일에 직접 적는다(로컬 전용이며, compose의 변수 치환은 `backend/.env`만 읽기 때문). 예: 사용자 `test`, DB `mokjang_test`. `.env.test`와 일치시킨다.

### 5.2 `backend/.env.test` **(사용자 결정)**

- 테스트 DB 정보: `DB_HOST=postgresql://test:<pw>@localhost:5433/mokjang_test`, `DB_PORT=5433` 등.
- `backend/.env`에 있는 **모든 키**를 정의한다. Joi 검증 대상 + 런타임 `getOrThrow` 대상(`ACCESS_TOKEN_KEY`, `REFRESH_TOKEN_KEY`, `TEMPORAL_TOKEN_KEY`, `LOGIN_URI`, `MOKJANG_ADMIN`, `TZ`, `CLIENT_PORT`)을 빠짐없이. 문자·OAuth 키는 더미 값.
- `NODE_ENV=development` **(내 결정)**. 앱에서 `NODE_ENV`가 동작을 바꾸는 곳은 토큰 쿠키 옵션(`src/auth/const/token-cookie-option.const.ts`: `development`면 access·임시 쿠키 maxAge 14일, `production`이면 domain `.ekkly.life`)과 `main.ts`의 HSTS(테스트 앱에는 미적용)뿐이다. 로컬 개발 서버와 같은 값으로 두어 dev 동작을 그대로 고정한다. `test`로 두면 maxAge는 운영, domain은 개발과 같은, 어느 환경에도 없는 조합이 된다.
- git 추적 제외: 루트 `.gitignore`의 `.env.test` 규칙이 이미 `backend/.env.test`에 적용된다(확인함).

### 5.3 환경 변수 로드 방식 **(내 결정)**

jest의 setup 단계에서 `dotenv`로 `backend/.env.test`를 `process.env`에 먼저 올린다. `@nestjs/config`는 실행 환경 변수가 `.env` 파일보다 우선하므로 `app.module.ts`를 고치지 않고도 테스트 값이 적용된다. 빌더는 이 우선순위가 설치된 버전에서 실제로 그렇게 동작하는지 첫 테스트로 확인한다.

### 5.4 원격 DB 보호 장치 **(내 결정)**

테스트는 실행 중 테이블을 비운다. 전역 setup에서 접속 대상이 다음을 만족하지 않으면 **즉시 중단**한다.
- `DB_HOST` URL의 호스트가 `localhost` 또는 `127.0.0.1`
- DB 이름에 `test` 포함

### 5.5 스키마 생성과 데이터 초기화 **(내 결정)**

- 전역 setup에서 한 번: 엔티티 기준으로 스키마를 새로 만든다(`dataSource.synchronize(true)` 등, drop 후 생성). `app.module.ts`의 `synchronize` 플래그에 의존하지 않는다(main은 `false`).
- 각 테스트 직전: `permission_unit`을 제외한 모든 테이블을 비우고 ID를 초기화한다(`TRUNCATE ... RESTART IDENTITY CASCADE`). `permission_unit`은 부팅 시드 데이터라 유지한다.
- DB가 하나이므로 테스트는 직렬 실행(`--runInBand`).

### 5.6 테스트용 앱 부팅과 `main.ts` 정리 **(내 결정)**

- `main.ts`에서 **핸들러 동작에 영향을 주고 환경과 무관한 전역 설정**(`cookie-parser`, body-parser 20MB 제한, 전역 파이프, `TypeOrmExceptionFilter`)을 `configureApp(app)` 같은 함수 하나로 추출하고, `main.ts`와 테스트 부팅 헬퍼가 같은 함수를 호출한다. 운영 동작은 그대로다.
  - 이유: 테스트에 설정을 복사해 두면 `main.ts`가 바뀔 때 테스트가 조용히 다른 앱을 검증하게 된다. 반목표("실제와 다른 검증")를 막기 위한 최소 변경이다.
  - helmet, CORS, Swagger는 핸들러 동작과 무관하고 `NODE_ENV`에 따라 달라지므로 `main.ts`에 그대로 둔다. `TypeOrmExceptionFilter`는 2026-12-20 `dev-env` 작업으로 모든 환경에 적용되므로(`QueryFailedError` → HTTP 400, 본문 `statusCode: 500`) `configureApp`에 포함한다.
- 부팅 헬퍼는 테스트 파일마다 한 번 `AppModule`로 앱을 띄우고(`beforeAll`), 끝나면 닫는다(`afterAll`).

### 5.7 테스트를 흔드는 요소 제어 **(내 결정)**

| 요소 | 처리 |
|---|---|
| 전역 캐시(5분) | 각 테스트 직전에 캐시를 비운다. ID 초기화 후 이전 테스트의 `church-1`, `manager-1` 캐시가 남으면 엉뚱한 데이터로 통과·실패한다 |
| 요청 횟수 제한(1초 10회) | 일반 테스트에서는 끈다. 제한 정책 자체는 별도 테스트 하나로 검증할지 빌더가 판단 |
| 크론 | 앱 부팅 후 등록된 크론을 모두 멈춘다. 크론 로직은 4.2 기준 1에 따라 서비스 메서드를 직접 호출해 검증 |
| 이벤트 처리기 | 비동기 처리기가 끝난 뒤 결과(알림 행 등)를 확인하도록 대기 방법을 헬퍼로 제공 |
| 문자 발송 | `COOLSMS_CLIENT` 토큰(Solapi 클라이언트, `src/common/provider/coolsms.provider.ts`)을 `send` 호출을 기록하는 가짜 객체로 교체한다. `MessageService`의 템플릿·발신번호 조립은 실제 코드 그대로 실행되고, 테스트는 기록된 `send` 인자로 "인증번호 문자가 이 번호로 발송됐다"를 검증한다. 발송 실패 경로는 가짜 `send`가 예외를 던지게 해서 검증 |
| OAuth 전략(구글·카카오·네이버) | 공급자 왕복은 테스트하지 않는다. 콜백(`/auth/login/<provider>/redirect`)은 `AuthGuard('<provider>')`를 `req.user = { provider, providerId }`를 넣는 가짜 가드로 교체해 콜백 이후 처리(기존 회원 → 홈, 신규 → `/register`, 쿠키 발급)를 검증한다. 로그인 시작 라우트(`/auth/login/<provider>`)는 공급자로 302 하는 것만 확인. 이후 단계(임시 사용자, 임시 토큰, 문자 인증, 가입)는 픽스처로 상태를 만들어 검증 |
| 시각 | 날짜가 결과에 영향을 주는 테스트는 "현재 시각"을 고정한다. DB 드라이버 타이머가 멈추지 않도록 `Date`만 고정하는 방식을 쓴다. 테스트 프로세스는 `TZ=UTC`로 실행(앱 `.env`와 동일). DB 기본값(`createdAt` 등)은 DB 시계를 따르므로 이에 의존하는 단언은 피한다 |

### 5.8 인증 토큰과 픽스처 **(내 결정)**

- 토큰 헬퍼: `JwtService`로 `{ id: userId, type: AuthType.ACCESS }`를 서명해 `ACCESS_TOKEN_KEY` 쿠키로 붙인다. 임시(`AuthType.TEMP`, `TEMPORAL_TOKEN_KEY`)·리프레시(`AuthType.REFRESH`, `REFRESH_TOKEN_KEY`) 토큰도 같은 방식으로 **서명한 JWT를 그대로** 쿠키에 넣는다. 현재 쓰이는 `TemporalTokenGuard`·`AccessTokenGuard`·`RefreshTokenGuard`(`src/auth/guard/jwt.guard.ts`)는 쿠키 값을 그대로 검증하며, base64 디코딩은 주석 처리된 V2 가드에만 있다.
- 픽스처 빌더: 루트부터 쌓는 함수 묶음. 예) 사용자 → 교회(소유자) → 구독(유효/만료) → 교회 사용자(소유자/관리자/일반) → 권한 템플릿(지정 유닛) → 권한 스코프(전체/특정 그룹) → 교인 …
  - 기본값으로 바로 쓸 수 있고, 필요한 필드만 덮어쓸 수 있게 한다.
  - 픽스처는 **도메인 서비스나 Repository로 직접** 만든다(테스트 대상 API를 픽스처 생성에 쓰지 않는다 → 한 API가 깨졌을 때 무관한 테스트가 줄줄이 깨지는 것을 막음).
- `ChurchManagerGuard`·`ChurchOwnerGuard`는 소유자도 예외 없이 `role ∈ {owner, manager}`, `leftAt IS NULL`, `isPermissionActive = true`, **교인(Member)과 연결된 ChurchUser**를 요구한다(`manager-domain.service.ts` `findManagerForPermissionCheck`). 소유자·관리자 픽스처는 기본값으로 이 조건을 모두 갖춘다. `SubscriptionGuard`는 `paymentSuccess = true`도 요구한다.
- 단계가 진행되며 필요한 픽스처를 추가한다. 1단계에서 계정·교회·구독·권한 픽스처를 갖춘다.

### 5.9 파일 위치와 실행 **(내 결정)**

- API 테스트: `backend/test/e2e/<도메인>/<기능>.e2e-spec.ts`
- 단위 테스트(DB·앱 없이 도는 순수 함수, 인터셉터 등): 대상 코드 옆 `src/<모듈>/test/*.spec.ts`(기존 관례 유지)
- 앱과 DB가 필요한 서비스 테스트(크론·이벤트 처리기 직접 호출): API 테스트와 같은 `backend/test/e2e/<도메인>/` 아래 `*.e2e-spec.ts`(같은 부팅·초기화 헬퍼를 쓰기 위해)
- 공용 헬퍼(부팅, 토큰, 픽스처, DB 초기화, 가짜 객체): `backend/test/support/`
- 기존 스캐폴딩 스펙 9개(`src/{auth,churches,common,user}/test/*.spec.ts`, `test/app.e2e-spec.ts`)는 아무것도 검증하지 않고 실패만 하므로 삭제한다. 이 파일들과 `test/jest-e2e.json`은 현재 `backend/.gitignore`의 `**/test/` 규칙 때문에 git 추적 밖에 있다(11절 참고).
- 실행:
  - 준비: `docker compose up -d postgres-test`
  - 단위: `npm test` / API: `npm run test:e2e` / 합산 커버리지: 단위+API를 합쳐 한 번에 측정하는 스크립트 추가(구성 방식은 빌더 판단, 예: jest `projects`)
  - 특정 도메인만: jest 경로 필터로 실행 가능해야 한다.

### 5.10 `TransactionInterceptor` 응답 후 커밋 수정 **(사용자 결정: 0단계에서 수정)**

현재 `src/common/interceptor/transaction.interceptor.ts`는 `tap(async () => commit)`으로 커밋을 기다리지 않아 응답이 커밋보다 먼저 나간다. 커밋이 실패해도 클라이언트는 성공 응답을 받는다. 0단계에서 별도 커밋으로 고친다.

- 수정 후 계약: 핸들러 결과는 **커밋이 끝난 뒤에** 응답으로 나간다. 핸들러 오류 시 롤백 후 오류 전파. 커밋 실패 시 오류 전파(성공 응답 없음). 모든 경로에서 연결 반환(release) 1회.
- 인터셉터 단위 테스트로 위 계약을 고정한다(가짜 QueryRunner로 커밋 지연을 만들어 순서 확인).
- 이 수정 덕분에 API 테스트는 응답 직후 DB를 바로 확인할 수 있다. 단 비동기 이벤트 처리기, `await` 없이 호출되는 처리(예: 로그아웃의 디바이스 삭제)는 조건이 맞을 때까지 기다리는 헬퍼로 확인한다.

## 6. 테스트 작성 규칙

### 6.1 주석 규칙 **(사용자 결정: 무엇을 테스트하는지와 정책적 제약을 상세히)**

모든 주석은 한국어. 정책 내용은 **코드에서 확인한 것만** 적고, 근거가 되는 파일을 함께 적는다(추측 금지).

**엔드포인트 단위 (`describe` 위)**

```ts
/**
 * POST /churches/:churchId/members — 교인 등록
 *
 * [접근 정책]
 * - 로그인: access 토큰 쿠키 필수 (AccessTokenGuard)
 * - 교회 관리자만 (ChurchManagerGuard): 소유자·관리자
 * - 구독 유효 필수 (SubscriptionGuard): 만료 시 403
 * - 권한: member:write (createDomainGuard) — 소유자는 항상 통과 여부 등 코드 기준으로 기재
 * - 스코프 검사: POST는 제외 (createScopeGuard([GET, POST]))
 *
 * [입력 검증]
 * - 필수: name, mobilePhone ... / 형식: ... / 정의되지 않은 필드: 400 (forbidNonWhitelisted)
 *
 * [비즈니스 정책]
 * - 교회 memberCount +1
 * - 교회의 모든 예배에 출석 대상(WorshipEnrollment) 자동 생성
 * - familyMemberId 지정 시 가족 관계 병합
 *
 * [근거] src/members/controller/members.controller.ts, src/members/service/members.service.ts
 */
describe('POST /churches/:churchId/members', () => {
  /**
   * 검증: member:write 권한이 없는 관리자는 교인을 등록할 수 없다.
   * 준비: member:read만 가진 권한 템플릿의 관리자, 유효한 구독
   * 기대: 403, 교인 수·교인 행 변화 없음
   */
  it('member:write 권한이 없으면 403', async () => { /* ... */ });
});
```

**테스트 단위 (`it` 위)**: `검증`(무엇을), `준비`(전제 데이터·상태), `기대`(응답 + DB 상태 + 부수 효과) 3항목을 필수로 쓴다.

**파일 단위 (파일 맨 위)**: 이 파일이 다루는 기능 범위와, 같은 도메인의 다른 테스트 파일과의 분담을 한두 줄로.

### 6.2 현재 동작 고정 원칙 **(내 결정)**

- 테스트는 **현재 코드의 동작**을 단언한다. 목표가 "변경 시 기존 동작 유지"이기 때문이다.
- 의도와 다르다고 의심되는 동작을 만나면: 현재 동작대로 단언하고, 주석에 `[확인 필요] 이유` 를 적는다. 코드는 고치지 않는다.
- 단계가 끝날 때 `[확인 필요]` 목록을 사용자에게 보고한다. 수정 여부와 시점은 사용자가 정한다.

### 6.3 엔드포인트별 케이스 체크리스트 (단계 완료 기준)

1. **접근 정책**: 도메인별로 "접근 정책 표 테스트"를 하나 둔다. 그 도메인의 모든 엔드포인트를 `[메서드, 경로, 필요한 정책]` 표로 나열하고, 반복문으로 토큰 없음 → 401, 교회 관리자 아님 → 403, 권한 유닛 없음 → 403, 구독 만료 → 403(해당 시), 스코프 밖 그룹 → 403(해당 시)을 확인한다. 가드가 빠지거나 바뀌는 회귀를 엔드포인트마다 잡는다. 표의 각 행에도 정책 주석을 단다.
2. **정상 동작**: 응답 본문의 주요 필드 **그리고** DB에 저장된 값을 확인한다(상태 코드만 확인 금지).
3. **입력 검증**: 필수값 누락, 형식 오류, 정의되지 않은 필드 → 400. 대표 케이스 위주(모든 필드 조합을 다 만들지 않음).
4. **비즈니스 제약**: 개수 제한, 중복 금지, 날짜 규칙, 상태 전이, 소유자 전용 동작 등 코드에 있는 제약마다 최소 1개.
5. **부수 효과**: 카운터 증감, 이력 생성·종료, 이벤트로 생긴 알림, 문자 발송(가짜 객체 호출 기록), 캐시 무효화.
6. **4.2 기준에 해당하는 로직**: 서비스·단위 테스트로 경계값까지.

## 7. 도메인 진행 순서 **(사용자 결정: ERD 루트부터 / 묶음은 내 결정)**

괄호는 엔드포인트 수(컨트롤러 데코레이터 기준).

| 단계 | 묶음 | 도메인 |
|---|---|---|
| 0 | 테스트 기반 | 5절 전체(테스트 DB, `.env.test`, 부팅 헬퍼, `configureApp` 추출, 초기화, 토큰·픽스처, 가짜 객체, 스크립트, 스캐폴딩 삭제) + 11절 `.gitignore` 규칙 삭제 |
| 1 | 계정 · 교회 루트 | auth(9), user(9), churches(13), subscription(11), mobile-verification(서비스, churches·user에서 사용) |
| 2 | 교회 구성원 · 권한 | church-join(8), church-user(7), manager(6), permission(8) |
| 3 | 교인 | members(12), family-relation(4), request-info(5) |
| 4 | 조직 · 이력 | management: groups·officers·ministries(48), member-history(17) |
| 5 | 예배 · 교육 | worship(23), educations(31) |
| 6 | 활동 · 부가 | visitation(9), task(9), calendar(9), notification(9), report(16), home(6), my-page(1), order(3), payment-method(4) |

- 제외: `dummy-data`(개발용 데이터 생성), `app.controller`의 에러 확인용 라우트.
- 단계마다 구현 계획을 따로 세운다. 이번 첫 계획의 범위는 **0단계 + 1단계**다.

### 7.1 6.3 체크리스트를 줄여 적용하는 엔드포인트

| 대상 | 적용 범위 | 결정 |
|---|---|---|
| 핸들러가 곧바로 `GoneException`(410)을 던지는 7개: `/subscribe`의 subscribe·restore·retry·upgrade·downgrade·cancel·expire | 접근 정책 표에 행을 두고 "가드 통과 시 410"만 확인. 입력 검증·비즈니스 정책·부수 효과는 쓰지 않는다. 단 `POST /subscribe/subscribe`는 파이프가 핸들러보다 먼저 돌아 잘못된 body면 400이 나므로, 유효한 body로 410을 확인한다 | 설계자 추천, 사용자 이의 없음 |
| 개발 중에 쓰는 `POST /auth/test/sign-in`, `GET /auth/cookie-test` | 동작만 고정: test/sign-in은 존재하는 provider·providerId면 토큰 쿠키 발급, 없으면 오류 / cookie-test는 받은 쿠키를 그대로 반환. 입력 검증 조합은 쓰지 않는다 | **(사용자 결정: 개발 시 사용하므로 유지)** |

`POST /churches/trial`, `DELETE /churches/trial-end-test`는 코드가 주석 처리되어 라우트가 없다(처음 설계의 410 목록에서 정정). 테스트 대상이 아니다.

인증 없이 열려 있는 실제 동작 엔드포인트(`GET /churches`, `DELETE /subscribe/cleanup/manual/expired-trials`)와 본문이 비어 있는 `DELETE /churches/:churchId`는 줄이지 않고 6.3 체크리스트대로 현재 동작을 고정하고 `[확인 필요]`로 표시한다. **(내 결정)**

test/sign-in 테스트의 엔드포인트 주석에는 "개발용 엔드포인트, 인증 없이 아무 계정으로 로그인 가능 — 운영 노출 시 보안 이슈(docs/operations.md 보안 항목)"을 명시한다. 나중에 운영에서 막기로 하면 이 테스트를 그 정책에 맞게 바꾼다.

## 8. 브랜치 · 진행 방식 **(내 결정)**

- `dev-test` 브랜치에서 도메인 단위로 커밋한다.
- 단계가 끝나면 사용자에게 보고(추가된 테스트 수, 커버리지, `[확인 필요]` 목록)하고, dev 머지 여부는 사용자가 정한다.

## 9. 빌더에게 맡기는 것

- jest 설정 구성 방식(단위·API 합산 커버리지, `projects` 사용 여부, 스크립트 이름)
- 시각 고정의 구체적 방법(jest 가짜 타이머 옵션 등)
- 요청 횟수 제한을 끄는 구체적 방법과, 제한 정책 자체를 테스트할지 여부
- 이벤트 처리 대기 헬퍼의 구현 방식
- 픽스처 빌더의 API 모양
- 각 단계 안에서의 파일 분할

## 10. 알려진 위험

- **dev와 main의 설정 차이(해소됨)**: 2026-12-20 `dev-env` 브랜치에서 main 핫픽스를 dev로 역반영하고, 환경별 설정(`synchronize`, CORS, Swagger 경로)을 `NODE_ENV` 분기로 바꿨다. `TypeOrmExceptionFilter`는 모든 환경에 적용. dev→main 머지 후 별도 수정 없이 배포 가능하다. `dev-test`는 이 변경을 머지한 상태에서 출발한다.
- **실행 시간**: API 테스트가 늘수록 전체 실행이 분 단위가 된다. 평소에는 도메인 경로 필터로 일부만 실행한다.
- **가짜 객체 어긋남**: 문자·OAuth 가짜 객체는 실제 연동 변경을 잡지 못한다.
- **캐시 보안 문제(수정 보류)**: 관리자 캐시 키 `manager-${userId}`에 교회 ID가 없어 5분 안에 다른 교회 데이터에 접근할 수 있고, `church-${id}` 캐시는 지워지지 않으며 캐시 히트 시 구독 만료 검사가 무력화된다. 2026-12-20 사용자 결정으로 기록만 하고 넘어간다(`docs/operations.md` 5절 보안 4번, 데이터 정합성 13번). 테스트는 각 테스트 전에 캐시를 비우므로 이 문제에 걸리지 않는다. 이 동작을 고정하는 테스트는 쓰지 않는다(고칠 때 테스트를 추가).

## 11. 테스트 파일의 git 추적 **(사용자 결정)**

현재 `backend/.gitignore` 21행의 `**/test/` 규칙(2024-11-22 "git cache clean" 커밋에서 추가) 때문에 모든 `test/` 폴더가 git에서 무시되어, 추적 중인 spec 파일이 0개다. 0단계에서 이 규칙을 삭제해 테스트 코드(`backend/test/**`, `src/**/test/**`, `test/jest-e2e.json`)가 커밋되게 한다. 커버리지 결과물은 기존 `/coverage` 규칙으로 계속 제외된다. 규칙 삭제 직후 드러나는 기존 스캐폴딩 spec은 5.9에 따라 같은 단계에서 삭제한다.

## 12. 트랜잭션 전환 (`@Transactional()`) **(사용자 결정: 테스트가 완료된 도메인부터 전환)**

컨트롤러에서 연결을 잡는 `TransactionInterceptor` + `qr` 인자 전달 방식을, 서비스 메서드에 `@Transactional()`을 붙이는 방식으로 바꾼다. 연결은 트랜잭션 구간에서만 잡고 커밋은 서비스 계층에서 끝난다.

- **순서 규칙**: 어떤 도메인이든 6.3 체크리스트를 채운 테스트가 먼저 있어야 전환한다. 전환 후 그 도메인의 테스트가 **수정 없이** 통과해야 완료다. 테스트가 바뀌어야 한다면 동작이 바뀐 것이므로 멈추고 사용자에게 보고한다.
- **라이브러리 (내 결정)**: `nestjs-cls` + `@nestjs-cls/transactional` + `@nestjs-cls/transactional-adapter-typeorm`. 버전은 NestJS 10과 호환되는 것을 전환 계획에서 확정한다.
- **점진 전환 방식 (내 결정)**: 도메인 서비스마다 있는 `qr ? qr.manager.getRepository(X) : this.xRepository` 도우미(55개 파일)를 "qr이 있으면 qr, 없으면 현재 CLS 트랜잭션의 EntityManager(트랜잭션 밖이면 기본 EntityManager)"로 바꾼다. 이 변경은 동작을 바꾸지 않으므로 전환된 응용 서비스와 아직 전환되지 않은 코드가 함께 동작한다. 그다음 도메인 단위로 응용 서비스에 `@Transactional()`을 붙이고 컨트롤러의 `@UseTransaction()`/`@QueryRunner()`와 `qr` 인자를 걷어낸다.
- **특수 경로 (내 결정)**: 오답 시 시도 횟수 증가를 커밋하기 위해 `ConflictException`이면 커밋하는 서비스(`user.service.ts` 번호 인증, `churches.service.ts` 교회 삭제 확인), 서비스가 직접 `createQueryRunner()`로 트랜잭션을 여는 크론·이벤트 처리기(6곳)는 기존 동작(테스트로 고정된)을 유지하는 방식으로 옮긴다(예: 전파 옵션 `RequiresNew`). HTTP 밖 진입점의 CLS 컨텍스트 처리 방법은 전환 계획에서 정한다.
- **종료 조건**: 마지막 도메인 전환 후 `TransactionInterceptor`, `@UseTransaction()`, `@QueryRunner()` 데코레이터를 제거한다.
- **계획 단위**: 각 단계의 테스트 계획을 실행한 뒤, 그 단계 도메인의 전환 계획을 따로 세운다. 첫 전환 계획(라이브러리 도입 + 도우미 일괄 변경 + 1단계 도메인 전환)은 0~1단계 테스트 계획 실행 후에 작성한다.
