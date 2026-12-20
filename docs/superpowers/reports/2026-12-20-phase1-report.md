# 도메인 테스트 1단계 결과 보고

작성일: 2026-12-20 / 브랜치: `dev-test`

## 1. 요약

- 1단계 범위: 테스트 하네스(테스트 DB, 앱 부트스트랩, 픽스처, 접근 정책 표 헬퍼)와 auth·user·subscription·churches 4개 도메인의 e2e 테스트.
- 전체 394개 테스트, 16개 스위트(unit 2개 16개 + e2e 14개 378개). 최종 리뷰 반영 전 3회 연속 실행과 반영 후 e2e 2회 연속 실행에서 모두 통과했고 결과가 같았다.
- 커버리지는 `src` 전체 기준 line 55.39%, branch 11.13%이다. 1단계에서 다루지 않은 도메인이 포함돼 있어 낮게 나온다. 1단계 대상 디렉터리만 보면 auth 95.75%, user 91.00%, mobile-verification 94.25%, churches 75.25%, subscription 65.85%(line)이다.
- 현재 동작이 의도와 달라 보여 `[확인 필요]`로 고정해 둔 항목은 34건이다(5절). 소유자가 항목별로 나중에 판단한다.

## 2. 파일별 테스트 수

| 파일 | 도메인 | 테스트 수 |
|---|---|---:|
| `test/e2e/auth/sign-up.e2e-spec.ts` | auth | 42 |
| `test/e2e/auth/login.e2e-spec.ts` | auth | 25 |
| `test/e2e/auth/oauth.e2e-spec.ts` | auth | 6 |
| `test/e2e/user/me.e2e-spec.ts` | user | 33 |
| `test/e2e/user/mobile-phone.e2e-spec.ts` | user | 30 |
| `test/e2e/user/join-request.e2e-spec.ts` | user | 22 |
| `test/e2e/subscription/subscription.e2e-spec.ts` | subscription | 64 |
| `test/e2e/churches/churches-access-policy.e2e-spec.ts` | churches | 82 |
| `test/e2e/churches/churches-create-read.e2e-spec.ts` | churches | 16 |
| `test/e2e/churches/churches-update.e2e-spec.ts` | churches | 21 |
| `test/e2e/churches/churches-delete.e2e-spec.ts` | churches | 19 |
| `test/e2e/support/harness.e2e-spec.ts` | 하네스 | 9 |
| `test/e2e/support/fixtures.e2e-spec.ts` | 하네스 | 6 |
| `test/e2e/support/env.e2e-spec.ts` | 하네스 | 3 |
| `src/common/interceptor/test/transaction.interceptor.spec.ts` | 공통(unit) | 6 |
| `test/support/test/env.spec.ts` | 하네스(unit) | 10 |
| **합계** | | **394** |

도메인별 e2e 합계: auth 73, user 85, subscription 64, churches 138, 하네스 18 (= 378).

테스트 수는 jest가 보고한 수다(`it.each`와 `describeAccessPolicy`가 만든 테스트 포함). 소스의 `it(` 개수와는 다르다.

## 3. 커버리지

`npm run test:cov`(unit + e2e 함께, `--runInBand`) 결과이다. 최종 리뷰 반영 후 다시 실행한 값이다. 디렉터리 값은 `coverage-summary.json`의 파일별 항목을 합산했다.

| 대상 | 파일 수 | line (covered/total) | line % | branch (covered/total) | branch % |
|---|---:|---|---:|---|---:|
| 전체 | - | 8753 / 15801 | 55.39 | 303 / 2722 | 11.13 |
| `src/auth` | 29 | 451 / 471 | 95.75 | 65 / 76 | 85.53 |
| `src/user` | 21 | 263 / 289 | 91.00 | 16 / 24 | 66.67 |
| `src/subscription` | 21 | 243 / 369 | 65.85 | 19 / 49 | 38.78 |
| `src/churches` | 24 | 456 / 606 | 75.25 | 17 / 48 | 35.42 |
| `src/mobile-verification` | 9 | 82 / 87 | 94.25 | 11 / 12 | 91.67 |

전체 branch가 낮은 이유: 1단계는 4개 도메인만 다뤘고, 분모에 나머지 도메인이 모두 들어 있다.

## 4. 실행 시간과 흔들림 검사

최종 리뷰 반영 전에 `npm test && npm run test:e2e`를 3회 연속 실행했다(아래 표의 unit 수는 반영 전 값).

| 회차 | unit | e2e | 결과 | 전체 시간(`time`) |
|---|---|---|---|---:|
| 1 | 2 스위트 / 10 통과 | 14 스위트 / 378 통과 | 통과 | 22.88s |
| 2 | 2 스위트 / 10 통과 | 14 스위트 / 378 통과 | 통과 | 22.49s |
| 3 | 2 스위트 / 10 통과 | 14 스위트 / 378 통과 | 통과 | 22.56s |

- 흔들림 검사: 3회 모두 실패 0건, 스위트·테스트 수 동일. 흔들림 없음.
- 전체 시간 안에는 jest 기동·TypeScript 변환 시간이 들어 있다. jest 보고 시간은 unit 약 2.5s, e2e 약 16s.
- 최종 리뷰 반영 후: unit 1회 2 스위트 / 16 통과(jest 2.2s, `time` 2.76s), e2e 2회 연속 14 스위트 / 378 통과(jest 16.07s·16.04s, `time` 19.40s·19.72s). 실패 0건.
- `npm run test:cov`(unit + e2e + 커버리지, 반영 후)는 jest 시간 25.2s, 16 스위트 / 394 통과.

## 5. `[확인 필요]` 목록 (총 34건)

테스트가 현재 동작을 그대로 고정해 둔 항목이다. 의도한 동작인지는 소유자가 판단한다.

### auth
| 위치 | 내용 |
|---|---|
| `test/e2e/auth/login.e2e-spec.ts:79` | 인증 없이 아무 계정으로 로그인할 수 있다(개발용 로그인). 운영에 노출되면 보안 문제(operations.md 보안 1번). |
| `test/e2e/auth/login.e2e-spec.ts:201` | OAuth 공급자 토큰을 검증하지 않고 클라이언트가 보낸 providerId를 그대로 신뢰한다. |
| `test/e2e/auth/login.e2e-spec.ts:307` | refresh 토큰 재발급 시 사용자 존재를 확인하지 않아 탈퇴한 사용자도 access 토큰을 계속 받는다. |
| `test/e2e/auth/login.e2e-spec.ts:338` | 위 항목(307)을 고정하는 테스트(soft delete 된 사용자의 refresh 토큰이 201로 발급됨). 같은 이슈이다. |
| `test/e2e/auth/login.e2e-spec.ts:360` | 로그아웃의 디바이스 토큰 삭제(`deleteDeviceToken`)를 await 하지 않아 응답이 삭제 완료보다 먼저 나가고, 삭제 실패도 응답에 반영되지 않는다. |
| `test/e2e/auth/oauth.e2e-spec.ts:31` | OAuth 콜백 3개는 `@Res()`로 핸들러 안에서 직접 리다이렉트해 TransactionInterceptor 커밋 전에 응답이 나간다(스펙 5.10 "커밋 후 응답"이 이 경로에서는 성립하지 않음). 커밋이 실패하면 존재하지 않는 TempUser를 가리키는 임시 쿠키가 남는다. |
| `test/e2e/auth/sign-up.e2e-spec.ts:154` | `isTest` 기본값이 internalTest라서 `isTest`를 보내지 않으면 운영에서도 인증번호가 응답에 실린다(문자 인증 무력화). |
| `test/e2e/auth/sign-up.e2e-spec.ts:293` | 일일 한도의 날짜 경계를 프로세스 시간대 자정 기준으로 계산한다(`DateUtils.getStartOfDay`). 서버 시간대에 따라 한도 기준이 달라진다. |
| `test/e2e/auth/sign-up.e2e-spec.ts:417` | 코드 요청 이력이 없어도 "인증번호가 만료되었습니다" 메시지가 나간다(null이 Date 비교에서 0으로 취급됨). |
| `test/e2e/auth/sign-up.e2e-spec.ts:459` | DTO는 6자리로 고정인데 실제 코드 자리 수는 `VERIFY_CODE_LENGTH`(env)라서, env를 바꾸면 인증이 영구히 막힌다. |
| `test/e2e/auth/sign-up.e2e-spec.ts:580` | 전역 ValidationPipe의 `enableImplicitConversion`이 `Boolean('false')`를 true로 바꿔, 동의하지 않은 요청이 동의로 저장된다. |

### user
| 위치 | 내용 |
|---|---|
| `test/e2e/user/join-request.e2e-spec.ts:127` | 내 가입 신청 응답의 church에 id가 없어 `churchId`로만 교회를 구분할 수 있다. |
| `test/e2e/user/mobile-phone.e2e-spec.ts:131` | 인증된 사용자가 `isTest`만 true로 보내면 문자 소유 확인 없이 코드를 얻어 어떤 번호로든 바꿀 수 있다(환경 제한 없음). |
| `test/e2e/user/mobile-phone.e2e-spec.ts:147` | `enableImplicitConversion`이 문자열 `'false'`를 true로 변환해 의도와 반대로 문자 발송이 생략된다. |
| `test/e2e/user/me.e2e-spec.ts:212` | 이름을 빈 문자열로 바꿀 수 있다(길이 검증이 없음). |
| `test/e2e/user/me.e2e-spec.ts:291` | 탈퇴한 사용자의 role이 none으로 초기화되지 않고 `church.memberCount`도 줄지 않는다. |
| `test/e2e/user/me.e2e-spec.ts:368` | 탈퇴 뒤에도 `isPermissionActive`가 true로 남고 PermissionScope가 정리되지 않는다. |

### subscription
| 위치 | 내용 |
|---|---|
| `test/e2e/subscription/subscription.e2e-spec.ts:129` | 인증 없이 교회를 하드 삭제할 수 있다(접근 정책 표의 note). |
| `test/e2e/subscription/subscription.e2e-spec.ts:312` | 체험 이력이 있는 상황인데 오류 문구는 "현재 진행중인 구독이 있습니다."라 상황과 다르다(주석 처리된 "이미 무료체험 이력이 있습니다."가 맞는 문구). |
| `test/e2e/subscription/subscription.e2e-spec.ts:401` | 만료 처리 후에도 `isCurrent`가 true로 남는다(엔티티 주석은 expired면 항상 false라고 함). |
| `test/e2e/subscription/subscription.e2e-spec.ts:444` | 인증 없이 교회를 하드 삭제할 수 있다(129와 같은 이슈, 크론/삭제 테스트 쪽 표시). |
| `test/e2e/subscription/subscription.e2e-spec.ts:445` | `trialEndsAt`을 채우는 코드가 없어 실제 운영에서는 무료체험 만료 정리 대상이 생기지 않는다. |

### churches
| 위치 | 내용 |
|---|---|
| `test/e2e/churches/churches-access-policy.e2e-spec.ts:31` | 인증 없이 구독 정보가 노출된다(접근 정책 표의 note). |
| `test/e2e/churches/churches-create-read.e2e-spec.ts:139` | 교회 생성 응답의 `memberCount`는 0인데 DB는 1이다(응답이 증가 전 객체). |
| `test/e2e/churches/churches-create-read.e2e-spec.ts:388` | `@Exclude`가 붙은 `dailyRequestAttempts`·`lastRequestDate`가 응답에 그대로 노출된다. |
| `test/e2e/churches/churches-create-read.e2e-spec.ts:447` | 가드(ChurchManagerGuard)가 ParseIntPipe보다 먼저 NaN으로 교회를 조회해, `/churches/abc`가 400 "데이터베이스 에러"로 나간다. |
| `test/e2e/churches/churches-update.e2e-spec.ts:90` | 알림 payload의 `previous`에 새 값, `current`에 옛 값이 들어간다(이름과 순서가 반대). |
| `test/e2e/churches/churches-update.e2e-spec.ts:163` | `name`이 null이면 IsString·IsNotEmpty·MaxLength 메시지도 함께 나온다(`IsOptionalNotNull`이 나머지 검증기를 건너뛰지 않음). |
| `test/e2e/churches/churches-update.e2e-spec.ts:182` | 아무 필드도 없는 수정 요청이 성공(200)한다. |
| `test/e2e/churches/churches-update.e2e-spec.ts:316` | 소유자 양도 뒤 기존 소유자의 `User.role`(member)과 `ChurchUser.role`(manager)이 서로 다르다. |
| `test/e2e/churches/churches-update.e2e-spec.ts:508` | `DELETE /churches/:churchId` 핸들러 본문이 주석 처리되어 있어 호출해도 교회가 삭제되지 않는다(200 빈 본문). 교인 수 갱신(refresh-member-count)은 정상 동작한다. |
| `test/e2e/churches/churches-delete.e2e-spec.ts:134` | `isTest`만 true로 보내면 문자 소유 확인 없이 코드를 얻어 교회를 삭제할 수 있다(환경 제한 없음). |
| `test/e2e/churches/churches-delete.e2e-spec.ts:170` | 교회 삭제 흐름의 한도 초과 문구가 "전화번호 변경을 위한 문자인증 요청 횟수를 초과했습니다."로, 삭제 흐름에 맞지 않는다. |
| `test/e2e/churches/churches-delete.e2e-spec.ts:212` | 문자가 나가지 않았는데도 요청 행이 남아 일일 한도(`MAX_VERIFICATION_REQUEST`)를 소모한다(휴대폰 변경 요청은 롤백됨). |

## 6. 계획 기대값과 실제 동작이 달랐던 항목

각 Task 보고서(`.superpowers/sdd/2026-12-20-domain-tests-phase0-1/task-*-report.md`)에서 모았다. 테스트는 모두 현재 동작에 맞췄다.

- 인증 요청 성공 응답: 브리프 `{ success: true }` → 실제 `{ timestamp, success: true }`. `success`만 단언 (task-6, task-9, task-14 보고서).
- 내 가입 신청 응답의 church: 브리프 `{ id, name, phone, address, detailAddress }` → 실제 `id` 없음(4개 키). `[확인 필요]` 표시 (task-10 보고서, `join-request.e2e-spec.ts:127`).
- 교회 수정 `{ name: null }`: 브리프는 DB 오류 400(statusCode 500) 예상 → 실제는 `IsOptionalNotNull` 검증 단계에서 400 (`Bad Request`, null 불허 메시지). DB까지 가지 않음 (task-13 보고서, `churches-update.e2e-spec.ts:163`).
- 교회 수정 `{}`: 브리프는 500 예상 → 실제는 200. UpdateDateColumn 때문에 UPDATE가 실행되어 오류가 나지 않음 (task-13 보고서, `churches-update.e2e-spec.ts:182`).
- 교회 삭제 정리 크론 기준일: 브리프는 4개월/1개월 케이스만 명시 → 실제 코드는 3개월 기준. 경계 ±1분 테스트를 추가 (task-14 보고서).
- soft delete 된 교회: `@DeleteDateColumn` 때문에 기본 조회에서 제외되어 테스트 헬퍼에 `withDeleted: true`를 사용 (task-14 보고서).
- 인증 시도 횟수 5: 상수가 없고 도메인 서비스에 `>= 5`로 하드코딩되어 있어, 테스트 파일에 `MAX_VERIFICATION_ATTEMPTS = 5`를 둠 (task-9, task-14 보고서).
- 캐시 격리 테스트(Task 5 지시 Ruling 1): 지시대로의 시나리오만으로는 `cache.clear()`를 꺼도 통과해서, 이전 사용자로 조회해 403을 확인하는 단계를 더함 (task-5 보고서, `fixtures.e2e-spec.ts:232`).
- 트랜잭션 커밋 순서 테스트(Task 4 Ruling 2): 수정 전 인터셉터에서도 통과해서(COMMIT이 응답보다 항상 먼저 나감), 테스트 동안만 `PostgresQueryRunner.prototype.commitTransaction`을 200ms 늦춤 (task-4 보고서).
- fakeOAuth 켠 앱에서는 로그인 시작 라우트도 가짜 가드를 타서 302 대신 200 `{ msg }`가 됨. 302 확인은 기본 앱에서 함 (task-4 보고서, task-7 보고서).
- `testTimeout`: jest 29에서 프로젝트 단위 옵션이 아니라 최상위로 옮겨 unit에도 30000ms가 적용됨. 스캐폴딩 spec은 9개가 아니라 8개였음 (task-1 보고서).
- 그 밖: user 탈퇴(task-8)의 소유자 케이스는 `leaveChurch`가 예외를 먼저 던져 "롤백"이 아니라 "삭제가 일어나지 않음" 확인이 됨. 로그인 task-7은 브리프에 없던 케이스(OAuth 데이터 누락 400, logout deviceId 격리)를 추가.

## 7. 하네스·환경 이슈와 조치

테스트를 반복 실행하면 간헐적으로 실패하던 문제를 Task 12에서 발견하고 Task 12b(커밋 `a90390b`)에서 고쳤다.

1. 테스트 DB tmpfs의 inode 고갈(`No space left on device`): 테스트 DB는 tmpfs 위에서 돌고, TRUNCATE가 남긴 옛 relfilenode 파일이 체크포인트까지 지워지지 않고 남아 쌓여 순간적으로 가득 찼다. `backend/docker-compose.yaml`의 `postgres-test`에만 `command: postgres -c checkpoint_timeout=30s`를 추가해 체크포인트가 자주 돌면서 옛 파일이 정리되게 했다. 컨테이너 재생성 후 `show checkpoint_timeout` = 30s 확인. 수정 후 inode 사용률은 3회 실행 뒤 32%.
2. macOS에서 다른 프로세스(IDE 등)와 포트 충돌: 임시 포트로 보낸 supertest 요청에 Nest가 아닌 서버가 답하는 일이 있었다(`404 text/plain "not found"` 등). `backend/test/support/app.ts`에서 테스트 앱이 `127.0.0.1`에 `listen(0)` 하도록 하고 `baseUrl`을 `TestContext`에 담았다. `backend/test/support/http.ts`는 `request(ctx.baseUrl)`을 쓴다.

수정 뒤 e2e를 연속으로 실행해 흔들림이 없었고, 이번 3회 검사에서도 모두 통과했다. 장시간 연속 실행(수십 회)은 검증하지 못했다.
