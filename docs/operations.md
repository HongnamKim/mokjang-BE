# 운영 가이드

> 문서 안의 파일 경로(`src/...`)는 모두 `backend/` 디렉터리 기준입니다.

## 1. 환경변수

앱은 환경변수, `backend/.env.local`, `backend/.env` 순서로 값을 찾습니다. 로컬은 `.env.local`, 배포 환경은 환경변수나 `.env`를 씁니다. 필요한 키 목록은 `backend/.env.example`에 있고, e2e 테스트는 `backend/.env.test`를 읽습니다. `.env.example`을 뺀 환경 파일은 모두 git 미추적이며, 저장소 루트의 `.env.*` 파일은 앱이 읽지 않습니다. `app.module.ts`의 Joi 스키마가 부팅 시 검증하지만, 쿠키 키 3개(`ACCESS_TOKEN_KEY`, `REFRESH_TOKEN_KEY`, `TEMPORAL_TOKEN_KEY`)와 `LOGIN_URI`, `MOKJANG_ADMIN`, `TZ`, `CLIENT_PORT`는 검증 대상이 아니면서도 런타임에 `getOrThrow`로 조회되므로 누락 시 첫 요청에서 500이 납니다.

| 분류 | 키 | 비고 |
|---|---|---|
| 실행 환경 | `NODE_ENV`, `TZ` | `production`이면 HSTS·secure 쿠키 활성 |
| 네트워크 | `PROTOCOL`, `HOST`, `PORT`(기본 3000), `CLIENT_HOST`, `CLIENT_PORT`, `LOGIN_URI` | 로그인 후 리다이렉트, 정보 요청 링크 생성에 사용 |
| DB | `DB_TYPE`(postgres), `DB_HOST`(**연결 URL 전체**를 넣음: `url` 옵션에 매핑), `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_DATABASE` | docker-compose도 같은 키 사용 |
| 개인정보 암호화 | `ENCRYPTION_KEY` | 32바이트 키를 base64로 적은 값. 바뀌면 저장된 암호문을 읽을 수 없음 |
| JWT | `JWT_SECRET`, `JWT_EXPIRES_TEMP`, `JWT_EXPIRES_ACCESS`, `JWT_EXPIRES_REFRESH` | |
| 쿠키 이름 | `ACCESS_TOKEN_KEY`, `REFRESH_TOKEN_KEY`, `TEMPORAL_TOKEN_KEY` | |
| SMS / 알림톡 | `SMS_API_KEY`, `SMS_API_SECRET`, `FROM_NUMBER`, `BETA_TEST_TO_NUMBER` | Solapi 자격증명 |
| 가입 문자 인증 | `DAILY_VERIFY_REQUEST_LIMITS`, `VERIFY_LIMITS`, `VERIFY_EXPIRES_MINUTES` | 코드 자리 수는 상수 `VERIFICATION_CODE_LENGTH`(6) |
| 정보 요청 | `DAILY_REQUEST_INFO_LIMITS`, `DAILY_REQUEST_INFO_RETRY_LIMITS`, `REQUEST_INFO_EXPIRE_DAYS`, `REQUEST_INFO_VALIDATION_LIMITS` | `request-info.constraints.ts`에 동일 값이 하드코딩되어 이중 관리 |
| OAuth | `GOOGLE_*`, `NAVER_*`, `KAKAO_*` × `CLIENT_ID`, `CLIENT_SECRET`, `CALLBACK_URL`, `KAKAO_APP_ID` | |
| 애플 로그인 | `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | |
| 기타 | `MOKJANG_ADMIN` | 테스트 어드민 |

## 2. 로컬 실행

```bash
cd backend
npm install
docker compose --env-file .env.local up -d postgres   # postgres:16, 데이터는 ./postgres-data (git 미추적)
npm run start:dev
```

- `Dockerfile`은 애플리케이션이 아니라 PostgreSQL 이미지(`FROM postgres:16` + UTF-8 locale)입니다. 앱 컨테이너화는 되어 있지 않습니다.
- 개발 환경(`NODE_ENV=development`)에서는 서버가 켜질 때 엔티티 기준으로 테이블을 자동 동기화합니다. 운영은 동기화하지 않으므로 테이블을 직접 만들어야 합니다.
- `app.module.ts`의 `migrations`에 등록한 마이그레이션은 모든 환경에서 서버가 켜질 때, 동기화보다 먼저 한 번만 실행됩니다.
- 새 엔티티는 `app.module.ts`의 `entities` 배열에도 추가해야 합니다.
- 쿠키 `domain`이 `.ekkly.life`로 고정되어 있어 `localhost`에서는 브라우저가 쿠키를 저장하지 않습니다. 로컬 테스트는 `src/test-login.html`(파일로 직접 열기) 또는 `POST /auth/mobile-login`(body 토큰)을 활용합니다.
- 부팅 시 `PermissionUnitSeederService`가 권한 유닛을 upsert 합니다.

## 3. 빌드 · 배포

| 항목 | 상태 |
|---|---|
| 빌드 | `npm run build` → `dist/` (`nest-cli.json`: `deleteOutDir: true`, `assets` 없음 → `src/*.html`은 복사되지 않음) |
| 실행 | `npm run start:prod` (`node dist/main`) |
| CI/CD | 없음 (`.github/`, PM2 ecosystem, Procfile, k8s 매니페스트 모두 없음). 서버에서 수동 빌드·실행으로 추정 |
| 브랜치 | `dev-<도메인>-<기능>` → `dev-infra` / `dev-infra-index` → `dev` → `main`, 긴급 수정은 `main-hotfix` → `main`. PR 기반(#695까지), 커밋 메시지는 한국어 Conventional Commits |
| 원격 | `origin/{main, main-hotfix, dev, dev-FGT, dev-client, dev-infra-index, dev-mobile}`. 로컬에는 머지된 브랜치 약 150개가 남아 있음 |

TypeScript 설정은 `ES2021 / commonjs`, `strictNullChecks: true`, `noImplicitAny: false`, path alias 없음(깊은 상대 경로). ESLint는 v9를 설치했지만 legacy `.eslintrc.js` 포맷이며 `no-explicit-any` 등은 off, Prettier는 `singleQuote`, `trailingComma: all`.

## 4. 테스트

- `src/{auth,churches,common,user}/test/*.spec.ts` 8개와 `test/app.e2e-spec.ts` 1개가 있으나 전부 Nest CLI 스캐폴딩(`should be defined`)입니다. 도메인 서비스 토큰을 제공하지 않으므로 그대로 실행하면 DI 오류로 실패하고, e2e는 `Hello World!`를 기대해 실패합니다.
- `backend/.gitignore`의 `**/test/` 규칙 때문에 테스트 폴더는 git에 추적되지 않습니다.
- 비즈니스 로직(권한 계산, 스코프 마스킹, 페이지네이션, 이력 날짜 규칙, 구독 가드) 커버리지는 0입니다.

## 5. 알려진 이슈와 개선 과제

분석 중 확인된 항목입니다. 우선순위는 영향도 기준의 제안입니다.

### 보안 (높음)
1. `POST /auth/test/sign-in`: `provider/providerId`만으로 임의 사용자 로그인 (`src/auth/controller/auth.controller.ts`). 운영에서는 404지만 그 밖의 환경(공개 테스트 서버 포함)에서는 열려 있음. `GET /auth/cookie-test`는 동일 파일에 환경 구분 없이 노출.
2. 가드 없는 엔드포인트: `PATCH /churches/:churchId/management/ministry-groups/:id/leader`(`ministry-groups.controller.ts`), `POST /dummy/:churchId/members`(운영에서는 404), `DELETE /me/notification/test-cleanup`, `DELETE /subscribe/cleanup/manual/expired-trials`(운영에서는 404), `GET /churches`(운영에서는 404), `GET /churches/:churchId/join/stats`, `request-info` 컨트롤러 전체(목록·삭제 포함).
3. 권한 도메인 불일치: `officers-members.controller.ts`의 교인 추가/삭제가 `OfficerWriteGuard` 대신 `MinistryWriteGuard`를 사용.
4. `ChurchManagerGuard`·`ChurchOwnerGuard` 캐시 키 `manager-${userId}`에 `churchId`가 없고, 캐시 히트 시 교회 일치 여부를 확인하지 않음. 관리자가 자기 교회 API를 한 번 호출한 뒤 5분 안에 URL의 `churchId`만 바꾸면 다른 교회 데이터에 자기 권한 범위만큼 접근 가능(main 포함). 최소 수정안: 키를 `manager-${churchId}-${userId}`로. **2026-12-20: 영향이 5분 창으로 제한되어 수정 보류, 기록만 함.**
5. `sameSite: 'none'` 쿠키 + CSRF 토큰 없음. CORS origin 화이트리스트가 유일한 방어. refresh 토큰 서버측 무효화 없음(로그아웃은 쿠키 삭제만).
6. helmet CSP 비활성, `XssSanitizerPipe`는 `@SanitizeDto()` opt-in. Swagger 접근 제어 없음. Body 20MB 제한이 인증 전 엔드포인트에도 적용.
7. `ApiKeyGuard`는 헤더 존재만 확인(TODO).

### 데이터 정합성 (중간)
8. 운영 스키마를 수동으로 바꾸고 엔티티도 수동 등록 → 스키마 드리프트 감지 불가.
9. `POST /members/bulk`: 트랜잭션 없음, `church.memberCount` 미증가, 예배 `Enrollment` 미생성(단건 등록과 불일치).
10. 가족관계: `spouse`의 역관계가 `family`로 폴백, 수정/삭제가 단방향 1행만 처리, 등록 경로의 그래프 병합이 중복 검사를 하지 않음.
11. Soft delete 된 행이 유니크 제약(`joinCode`, `request_info(churchId,name,mobilePhone)` 등)에 남아 재등록 충돌 가능.
12. `TypeOrmExceptionFilter`가 모든 DB 오류를 HTTP 400으로 반환(body의 `statusCode`만 500).
13. `church-${churchId}` 캐시를 어디서도 지우지 않아 최대 5분 stale(교회 수정, 소유자 양도, 교회 삭제 포함: 양도·삭제 후 5분간 이전 소유자가 `ChurchOwnerGuard` 통과).
14. `groups-domain.service.ts validateUpdateHierarchy`의 깊이 계산이 `.map().push()` 반환값(배열 길이)을 사용.

### 코드 정리 (낮음)
15. 경로 오타: `group-detail-history.controller.ts`의 `@Controller('groups:groupHistoryId/details')` 슬래시 누락.
16. 이름 오류: `task/const/task-order.enum.ts`의 enum이 `EducationSessionOrderEnum`으로 명명.
17. 디버그 잔재: `members-domain.service.ts`의 `console.log('dd')`, `auth-cookie.helper.ts`의 `console.log(this.NODE_ENV)`, `CommonService.cursorPagination`의 `baseUrl = 'http://localhost:3001'`.
18. 죽은 코드: `management/groups/deprecated/`(전 파일 주석), `jwt.guard.ts` 하단 약 200줄 주석, `log-all-errors.filter.ts`(미등록), `common.controller.ts`(핸들러 없음), `search-members-v2.service.ts`(빈 파일), `src/testLogin.html`, `test-subscription.*`(주석), `trial-churches.service.ts`(엔드포인트 주석).
19. `MemberFilterService`를 9개 모듈이 각각 provider로 등록 → 별도 모듈로 추출 후 export 권장.
20. `officer-history-domain.service.ts endOfficerHistories`의 `endDate` 중복 대입.
21. 카카오 알림톡 `pfId`/템플릿 ID가 `message.service.ts`에 하드코딩. 환영 메시지 실패는 조용히 삼킴.
22. 정보 요청 제한값이 상수와 env 두 곳에 중복.

### 미완료 TODO (`.todo/tasks.json`)
- 그룹·직분·사역 개수 제한, 예배 개수 제한, 교육 개수 제한 — 구독 플랜별 리소스 쿼터 성격. `ChurchModel`의 카운터 컬럼과 `management.constraints.ts`, `WorshipConstraints.MAX_WORSHIP_COUNT` 등 하드코딩 상한이 이미 존재하므로 플랜 연동만 남은 상태.
