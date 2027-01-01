# 아키텍처

> 문서 안의 파일 경로(`src/...`)는 모두 `backend/` 디렉터리 기준입니다.

## 1. 전체 구성

```
클라이언트 (app.ekkly.life 등 *.ekkly.life)
        │  HTTPS, 쿠키 기반 JWT
        ▼
NestJS (backend/src/main.ts)
  ├─ 전역: helmet · CORS · ThrottlerGuard · ValidationPipe · XssSanitizerPipe
  │        TypeOrmExceptionFilter · ClassSerializerInterceptor
  ├─ 기능 모듈 (auth, churches, members, worship, ...)
  │     ├─ controller/ + service/        ← 응용 계층
  │     └─ <module>-domain/              ← 도메인 계층 (Repository 접근)
  ├─ EventEmitter (도메인 이벤트 → 알림)
  ├─ Schedule (@Cron 정리 작업)
  └─ CacheModule (in-memory, TTL 300s)
        │
        ▼
PostgreSQL 16 (TypeORM)      외부: Solapi(SMS/알림톡), Google/Naver/Kakao OAuth, Apple 로그인
```

진입점은 `src/main.ts`, 루트 모듈은 `src/app.module.ts`입니다. 루트 모듈이 48개 엔티티를 수동 배열로 등록하고, 26개 기능 모듈과 3개 도메인 모듈(`ChurchesDomainModule`, `MembersDomainModule`, `PermissionDomainModule`)을 import 합니다.

## 2. 2계층 서비스 구조 (응용 / 도메인)

거의 모든 기능 모듈이 아래 폴더 규약을 따릅니다.

```
src/<module>/
├── <module>.module.ts          # RouterModule.register 로 URL prefix 선언
├── controller/                 # HTTP 엔드포인트
├── service/                    # 응용 서비스: 여러 도메인 조합, 응답 DTO 조립, 이벤트 발행
├── dto/{request,response}/
├── entity/*.entity.ts          # *Model 접미사
├── guard/                      # <module>-read.guard.ts / <module>-write.guard.ts
├── const/ exception/ swagger/ decorator/
└── <module>-domain/            # 별도 NestJS 모듈
    ├── <module>-domain.module.ts
    ├── interface/              # Symbol 토큰 + 인터페이스 (같은 파일)
    └── service/                # 구현체
```

### 의존성 주입 규칙

- 토큰은 전부 `Symbol` 입니다. 예: `export const IMEMBERS_DOMAIN_SERVICE = Symbol('IMEMBERS_DOMAIN_SERVICE')` (`src/members/member-domain/interface/members-domain.service.interface.ts`).
- 도메인 모듈은 `TypeOrmModule.forFeature([...])` + `{ provide: 토큰, useClass: 구현체 }`를 등록하고 **토큰만 export** 합니다.
- 소비 측은 `@Inject(토큰) private readonly svc: I인터페이스` 로 주입받습니다. 구현 클래스를 직접 import 하는 곳은 없습니다.
- **기능 모듈끼리는 서로 import 하지 않습니다.** 다른 도메인이 필요하면 항상 상대의 `*-domain.module` 만 import 합니다. 이것이 순환 의존을 막는 핵심 규칙입니다. `*-domain.module.ts`는 32개, DI 토큰은 56개 존재합니다.

### 책임 분리

| 관심사 | 담당 | 비고 |
|---|---|---|
| Repository 접근 | 도메인 서비스만 | `@InjectRepository`는 도메인 서비스에만 존재 |
| 트랜잭션 시작/커밋/롤백 | `TransactionInterceptor` (컨트롤러에 선언) | `@UseInterceptors(TransactionInterceptor)` 또는 축약 `@UseTransaction()` + `@QueryRunner() qr` |
| QueryRunner 전파 | 도메인 메서드의 마지막 인자 `qr?: QueryRunner` | 모든 도메인 서비스가 `getRepository(qr?)` 헬퍼로 `qr.manager.getRepository()` 또는 기본 Repository 선택 |
| NotFound / Conflict 예외 | 주로 도메인 서비스 | 응용 서비스는 흐름 제어와 조합에 집중 |
| 응답 DTO 조립, 이벤트 발행, 알림 | 응용 서비스 | `*-notification.service.ts` 가 EventEmitter 발행 담당 |

HTTP 요청 밖(크론, `@OnEvent` 핸들러)에서는 서비스가 `dataSource.createQueryRunner()`로 직접 트랜잭션을 엽니다. 예: `src/educations/education-enrollment/service/member-education-event-handler.service.ts`, `src/worship/service/worship-enrollment.service.ts`, `src/churches/service/churches.service.ts`(교회 삭제), `src/user/service/user.service.ts`(번호 인증: 시도 횟수 보존을 위해 `ConflictException`일 때 commit).

### 루트에 3개 도메인 모듈이 별도 import 된 이유

`@Global()` 모듈은 없습니다. `PermissionDomainModule`은 `AppService`가 `PermissionUnitSeederService`를 부팅 시 사용하므로 필수입니다. 나머지 둘은 전역적으로 쓰이는 가드(`ChurchManagerGuard`, `createScopeGuard`)의 의존성 해결을 위한 것으로 보이나, 각 기능 모듈이 이미 개별 import 하고 있어 사실상 중복입니다.

### 라우팅

각 모듈이 `RouterModule.register([{ path, module }])`로 prefix를 스스로 선언합니다(26회). 대부분 `churches/:churchId` 아래이고, 사용자 개인 영역은 `me/...`, 결제 영역은 `subscribe`, `order`, `payment` 입니다. 컨트롤러의 `@Controller('...')` 문자열은 prefix 뒤의 상대 경로입니다.

## 3. 공통 계층 (`src/common/`)

| 구성 | 파일 | 내용 |
|---|---|---|
| Base 엔티티 | `entity/base.entity.ts` | `id`, `createdAt`(@Index), `updatedAt`(@Index), `deletedAt`(@DeleteDateColumn, @Exclude). 전 엔티티 soft delete |
| 요청 컨텍스트 타입 | `custom-request.ts` | 가드가 채우고 데코레이터가 읽는 필드의 단일 정의: `queryRunner, church, requestManager, requestOwner, requestChurchUser, tokenPayload, user, targetMember, targetVisitation, permissionScopeIds, worship*` |
| 인터셉터 | `interceptor/transaction.interceptor.ts` | QueryRunner 생성 → `req.queryRunner` 부착 → `tap` commit / `catchError` rollback, 양쪽 `release` |
| 파이프 | `pipe/xss-sanitizer.pipe.ts` | `@SanitizeDto()`로 마킹된 DTO만 재귀적으로 `xss()` 적용(opt-in). Quill 에디터용 태그/CSS 화이트리스트 |
| 필터 | `filter/typeorm-exception.filter.ts` | PG 에러코드 `23505/23503/22001/23502` → 한글 메시지. HTTP 상태는 항상 400 |
| 파라미터 데코레이터 | `decorator/query-runner.decorator.ts`, `request-church-user.decorator.ts` | 값이 없으면 500 (가드/인터셉터 누락 감지) |
| 메서드/클래스 데코레이터 | `use-transaction.decorator.ts`, `sanitize-target.decorator.ts` | |
| Transformer | `decorator/transformer/` | `QueryBoolean`, `RemoveSpaces`, `TransformNumberArray`, `TransformStringArray` |
| Validator | `decorator/validator/` | `IsAfterDate`, `IsDateTime`, `IsLessThanOrEqual`, `IsNoSpecialChar`/`IsBasicText`, `IsOptionalNotNull`, `IsYYYYMMDD`, `PlainTextMaxLength` |
| 커스텀 예외 | `exception/` | `AddConflictException(V2)`, `AddMemberConflictException`, `RemoveConflictException` — 충돌 대상 ID/이름 목록을 응답에 포함 |
| 페이지네이션 DTO | `dto/` | 구버전 `BasePaginationDto`(`where__*`, `order__*` 파서 + `CommonService.paginate`)와 신버전 `BaseCursorPaginationRequestDto<TOrder>` / `BaseOffsetPaginationRequestDto<TOrder>` 공존 |
| 응답 래퍼 | `dto/reponse/` (폴더명 오타 고정) | `BaseGet/Post/PatchResponseDto = {data, timestamp}`, `BaseDeleteResponseDto = {timestamp, id, success}`, 오프셋/커서 페이지 응답 |
| 메시지 | `service/message.service.ts`, `provider/coolsms.provider.ts` | 토큰 `COOLSMS_CLIENT`로 Solapi 클라이언트 주입. 인증번호 알림톡, 교회 가입 환영 알림톡(템플릿 ID 하드코딩) |
| 상수 | `const/env.const.ts`(ENV 키), `time-zone.const.ts`(`Asia/Seoul`), `filter-mapper.const.ts`, `http-method.enum.ts` | |
| 예외 메시지 규약 | 각 모듈 `exception/` 또는 `const/exception/` | 한글 메시지를 plain object 상수로 모음. 동적 값은 함수형 |

## 4. 인증 · 인가 파이프라인

```
요청
 → ThrottlerGuard (APP_GUARD, IP당 1초 10회)
 → AccessTokenGuard            쿠키의 JWT 검증 → req.tokenPayload {id, type}
 → [UserGuard]                 → req.user
 → ChurchManagerGuard | ChurchOwnerGuard
                               → req.church, req.requestManager | req.requestOwner (캐시 300s)
 → [SubscriptionGuard]         쓰기 API만. 구독 없음/EXPIRED/기간 만료/결제 실패 → 403
 → createDomainGuard(D, N, A)  OWNER 통과 → isPermissionActive → 템플릿에 (domain, action) 유닛 존재
 → [createScopeGuard | *ScopeGuard]  row-level: 대상 교인이 요청자 그룹 범위 안인가 → req.targetMember
 → ValidationPipe(whitelist, forbidNonWhitelisted, implicit conversion) + XssSanitizerPipe
 → TransactionInterceptor      → req.queryRunner
 → Controller → Service → DomainService
```

### 토큰과 쿠키 (`src/auth/`)

- 토큰 3종: `temporal`(가입 진행 중), `access`, `refresh`. payload는 `{ id, type }`. secret은 전역 `JwtModule`.
- 추상 `JwtTokenGuard`(`guard/jwt.guard.ts`)가 **쿠키**에서 토큰을 읽습니다. 쿠키 이름 자체가 환경변수(`ACCESS_TOKEN_KEY` 등)입니다.
- 쿠키 옵션(`const/token-cookie-option.const.ts`): `httpOnly`, `secure`(production만), `sameSite: 'none'`(development는 미설정), `domain: '.ekkly.life'` 하드코딩, access 30분(dev 14일) / refresh 14일.
- `POST /auth/token/rotate`는 access만 재발급하며 refresh 회전이나 서버측 무효화 저장소는 없습니다. 탈퇴한 사용자의 토큰이면 401입니다.

### 가드 조합 규약

각 모듈의 `guard/<module>-read.guard.ts`, `<module>-write.guard.ts`가 `applyDecorators(UseGuards(...))`로 스택을 패키징합니다.

```ts
// READ
UseGuards(AccessTokenGuard, ChurchManagerGuard, createDomainGuard(D, N, READ))
// WRITE  ← SubscriptionGuard 추가: 구독 만료 시 읽기는 허용, 쓰기는 차단
UseGuards(AccessTokenGuard, ChurchManagerGuard, SubscriptionGuard, createDomainGuard(D, N, WRITE))
```

예외: `churches` 쓰기는 `AccessTokenGuard, UserGuard, ChurchOwnerGuard, SubscriptionGuard`(owner 전용), `home`은 도메인 가드 없이 읽기만, `members`/`family-relation`/`member-history` 쓰기는 `createScopeGuard([GET, POST])`가 추가되어 수정·삭제 시 범위 검사를 합니다.

### 권한 모델 (`src/permission/`)

- `DomainType`: `member, visitation, education, task, worship, worshipAttendance, management, permission`
- `DomainAction`: `read, write`
- `PermissionUnit(domain, action)` 전 조합(16개)을 부팅 시 시딩 → 교회별 `PermissionTemplate`이 유닛을 묶음 → `ChurchUser.permissionTemplateId`로 부여 → `ChurchUser.isPermissionActive`로 on/off.
- `PermissionScope(churchUserId, isAllGroups | groupId)`가 열람 가능한 교인 범위(그룹 + 하위 그룹)를 정의. `MemberFilterService`가 범위 밖 교인의 필드를 `'CONCEALED'`로 마스킹하거나 가드에서 403을 냅니다.
- 교회 가입 승인, 가입 계정 관리, 관리자 설정은 별도 도메인이 아니라 `DomainType.PERMISSION` 유닛으로 통제됩니다.

### 캐시

`CacheModule.register({ isGlobal: true, ttl: 300_000 })`. 사용처는 `ChurchManagerGuard`/`ChurchOwnerGuard`(`church-${churchId}`, `manager-${userId}`), `GroupsDomainService.getAllGroups`(`allGroups-${churchId}`, 3분, 권한 범위 트리 전개용)입니다. 관리자 권한 변경(`ManagerService`), 템플릿 수정(`PermissionService`), 그룹 구조 변경(`GroupsService`) 시 명시적으로 무효화합니다. 교회 정보 수정 시 `church-*` 캐시는 지우지 않습니다.

## 5. DB 규약 (TypeORM)

- `synchronize`는 개발 환경에서만 켜지고, 운영 스키마는 DB에서 수동 관리됩니다. 마이그레이션(`src/migrations/`)은 `migrationsRun: true`로 서버가 켜질 때 실행되며 CLI 스크립트는 없습니다. 엔티티는 `app.module.ts`에 수동 나열합니다.
- 엔티티 클래스는 `*Model`, 파일은 `*.entity.ts`. FK는 `xxxId` 컬럼을 명시 선언하고 `@JoinColumn({ name: 'xxxId' })`로 연결. camelCase 컬럼명.
- 날짜는 `timestamptz`로 통일하고, 애플리케이션에서 `fromZonedTime(..., 'Asia/Seoul')`로 변환합니다.
- `@Index` 129회, 복합 인덱스 7개(알림, 문자인증, 교육보고), 복합 유니크 5개(`request_info(churchId,name,mobilePhone)`, `church_join_stat(userId,date)`, `permission_unit(domain,action)`, `church(joinCode)` 등).
- 전 엔티티 soft delete. 유니크 제약은 soft delete 된 행도 포함하므로 재등록 충돌 가능성이 있습니다.
- Single Table Inheritance 2곳: `ReportModel`(`reportType` → Task/Visitation/Education 보고), `MinistryGroupDetailHistoryModel`(`type` → `ministry`/`role`).
- 비정규화 카운터 컬럼(`ChurchModel.memberCount` 등 9개, 각 조직/교육/예배의 `membersCount`, `sessionsCount` 등)을 서비스에서 증감하고, 각 모듈에 `PATCH .../refresh-count` 재집계 API가 있습니다.

## 6. 보안 설정 (`src/main.ts`)

| 항목 | 설정 |
|---|---|
| helmet | `frameguard: deny`, `referrerPolicy: no-referrer`, `hsts`(production만, 1년, preload), `dnsPrefetchControl: off`, COOP/CORP `same-origin`, **CSP 비활성** |
| CORS | `^https://([a-z0-9-]+\.)?ekkly\.life$` 정규식, `credentials: true`, origin 헤더 없는 요청은 허용 |
| Body 크기 | JSON/urlencoded 20MB (대량 교인 등록 대응, 커밋 a084798) |
| Validation | `whitelist + forbidNonWhitelisted`(mass assignment 방어), `enableImplicitConversion` |
| XSS | `XssSanitizerPipe`(opt-in) + `PlainTextMaxLength` |
| Rate limit | 전역 1초 10회. `@Throttle`/`@SkipThrottle` 개별 조정 없음 |
| Swagger | `/rhjPSm53yBnIM33h`, 인증 없음, 환경 분기 없음 |
| 직렬화 | `ClassSerializerInterceptor`로 `@Exclude()` 필드(`provider`, `providerId`, `deletedAt`, 카운터 등) 제거 |

## 7. 스케줄러와 이벤트

### @Cron (모두 `Asia/Seoul`)

| 시각 | 위치 | 작업 |
|---|---|---|
| 00:00 | `notification/service/notification.service.ts` | 2주 지난 알림 삭제 |
| 03:00 | `churches/service/churches.service.ts` | soft delete 후 3개월 지난 교회 hard delete |
| 04:00 | `auth/service/auth.service.ts` | 생성 1주 지난 TempUser 삭제 |
| 10:00 | `worship/service/worship-notification.service.ts` | 다음날 예배 알림 발행(세션 생성은 아님) |
| 23:00 | `mobile-verification/service/mobile-verification.service.ts` | 만료된 문자 인증 삭제 |
| (비활성) | `subscription/service/subscription-cron.service.ts` | 만료 체험 정리 — `@Cron` 주석 처리, 수동 엔드포인트만 동작 |

### EventEmitter

- **도메인 이벤트**: `member.deleted`(`MemberDeletedEvent(churchId, memberId, attempt, maxAttempts)`) — `MembersService.softDeleteMember`가 트랜잭션 밖 후속 정리를 위해 발행. 수신: `worship`(출석/등록 삭제), `educations`(수강 삭제, 실패 시 지수 백오프로 재발행). `member.deletion.failed`도 발행됩니다.
- **알림 이벤트**: `NotificationEvent` enum 35종(`task.*`, `visitation.*`, `education.term.*`, `education.session.*`, `church.updated`, `manager.permission.updated`, `permission.template.updated`, `worship.session.created`). 각 모듈의 `*-notification.service.ts`가 `NotificationEventDto(actorName, domain, action, title, source, receivers, fields)`로 발행하고, `NotificationService`가 `@OnEvent(..., { async: true, suppressErrors: true })`로 수신해 1000건 단위 벌크 insert 합니다.

## 8. 요청 처리 예시 (교인 등록)

`POST /churches/:churchId/members`

1. `MemberWriteGuard()`: 토큰 → 교회/관리자 조회(캐시) → 구독 유효 → `member:write` 권한 → (POST는 스코프 검사 제외)
2. `TransactionInterceptor`가 QueryRunner 생성
3. `MembersService.createMember(church, dto, qr)`:
   교회 `memberCount` 증가 → 날짜를 KST→UTC 변환 → `MembersDomainService.createMember`(`birthdayMMDD` 파생, 인도자 검증) → 교회의 모든 예배에 `WorshipEnrollment` 생성 → `familyMemberId`가 있으면 가족 그래프 병합
4. 커밋 후 `BasePostResponseDto` 반환
