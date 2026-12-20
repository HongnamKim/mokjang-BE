# @Transactional 1차 전환 결과 보고

작성일: 2026-12-21 / 브랜치: `dev-transactional` (마지막 코드 커밋 `d9d3fcf`, 기준 `fbe65ef`. 이후 커밋은 이 보고서뿐이라 코드는 같다)

## 1. 요약

- 1단계 도메인(auth·user·subscription·churches)의 트랜잭션 경계를 컨트롤러의 `TransactionInterceptor`/`@UseTransaction()` + `@QueryRunner() qr` 전달 방식에서 서비스 메서드의 `@Transactional()`(`@nestjs-cls/transactional`)로 옮겼다.
- 전환 완료 조건(스펙 12절) 충족: 기존 e2e·unit 테스트를 한 글자도 고치지 않고 통과했다(`git diff fbe65ef..HEAD -- backend/test`는 Task 1이 추가한 `test/e2e/support/transactional.e2e-spec.ts`와 `test/support/access-policy.ts`의 주석 한 줄(커밋 `1567c55`) 외에 변경 없음).
- 이번 실행(HEAD `d9d3fcf`): build 성공 / unit 2 스위트 16/16 / e2e 15 스위트 381/381.
- 커밋: Task 1 `c22c255`(라이브러리·전역 등록), Task 2 `a11278d..60b2fe5`(저장소 도우미 7개 묶음), Task 3 `d856a6f`(auth), Task 4 `a3c7c60`(user), Task 5 `b46993c`(subscription), Task 6 `d9d3fcf`(churches).
- 동작이 바뀐 곳은 2건이며 모두 수용했다(5절).

## 2. 도입 방식

- 라이브러리(`backend/package.json`, `^` 없이 고정): `nestjs-cls@7.1.0`, `@nestjs-cls/transactional@4.0.4`, `@nestjs-cls/transactional-adapter-typeorm@2.0.4`. 세 패키지 모두 `engines.node >=22`(로컬 v22.23.4, 배포 서버는 사용자가 22로 확인).
- 전역 등록: `backend/src/app.module.ts` `ClsModule.forRoot({ global: true, middleware: { mount: true }, plugins: [ClsPluginTransactional(TypeORM 어댑터)] })`.
- 도메인 서비스 54개 파일의 저장소 도우미 58개: `qr`가 있으면 `qr.manager.getRepository(X)`, 없으면 `this.txHost.tx.getRepository(X)`. `@InjectRepository`로만 DI 메타데이터가 나오던 6개 클래스에 `@Injectable()`을 추가했다(제거 시 `txHost`가 undefined가 되어 e2e 71건 실패했던 것을 확인).
- 트랜잭션 밖(CLS 없음)에서는 `txHost.tx`가 `dataSource.manager`를 돌려주므로 기존에 `qr` 없이 호출하던 경로의 동작은 같다.
- `ConflictException` 커밋 패턴(오답 시 시도 횟수를 커밋): `txHost.withTransaction` 안에서 `ConflictException`을 잡아 `{ conflict }`로 반환 → 커밋 후 트랜잭션 밖에서 throw. 인라인 중복 2곳(`user.service.ts` `verifyMobilePhone`, `churches.service.ts` `deleteChurchVerificationConfirm`)이며 공통 도우미로 빼지 않았다(호출처 2곳뿐).

## 3. 전환한 메서드·라우트

### auth (`auth.service.ts`, `auth.controller.ts`)
| 서비스 메서드 | 라우트 |
|---|---|
| `loginUser` | `POST /auth/test/sign-in`, `POST /auth/mobile-login`, google·naver·kakao OAuth 콜백 3개(`oauth.decorator.ts`의 `OAuthRedirect`에서 인터셉터 제거) |
| `requestVerificationCode` | `POST /auth/verification/request` |
| `signIn` | `POST /auth/sign-in` |

`verifyCode`, `logoutUser`, `cleanUpTempUsers`는 원래 트랜잭션이 없어 그대로다.

### user (`user.service.ts`, `user.controller.ts`)
| 서비스 메서드 | 라우트 |
|---|---|
| `deleteUser` | `DELETE /users` |
| `updateUserMobilePhone` | `POST /users/verification/request` |
| `verifyMobilePhone` (`withTransaction` + Conflict 커밋) | `POST /users/verification/verify` |
| `leaveChurch` | `PATCH /users/church/leave` |

`DataSource` 주입을 `TransactionHost`로 교체했다.

### subscription (`subscription.service.ts`, `subscription-cron.service.ts`, `subscription.controller.ts`)
라우트는 `subscription.module.ts:13`의 `RouterModule`(`path: 'subscribe'`) 접두사를 포함한 전체 경로다.

| 서비스 메서드 | 라우트 |
|---|---|
| `startFreeTrial` | `POST /subscribe/trial` |
| `subscribePlan` | `POST /subscribe/subscribe`(410, 도달 불가 호출에서 `qr`만 제거) |
| `restoreSubscription` | `POST /subscribe/restore`(410) |
| `retryPurchase` | `POST /subscribe/retry`(410) |
| `cancelSubscription` | `DELETE /subscribe/cancel` |
| `expireSubscription` | `DELETE /subscribe/expire` |
| `cleanupExpiredTrialsManual` | `DELETE /subscribe/cleanup/manual/expired-trials` |
| `cleanupExpiredTrialsAuto`(@Cron) | `try { await manual() } catch {}`로 변경, 5절 참고 |

`PATCH /subscribe/upgrade`는 원래 인터셉터가 없다.

### churches (`churches.service.ts`, `churches.controller.ts`)
| 서비스 메서드 | 라우트 |
|---|---|
| `createChurch` | `POST /churches` |
| `updateChurchJoinCode` | `PATCH /churches/:churchId/join-code` |
| `transferOwner` | `PATCH /churches/:churchId/owner` |
| `deleteChurchVerificationConfirm` (`createQueryRunner` → `withTransaction` + Conflict 커밋, 응답 DTO는 커밋 뒤 생성) | `DELETE /churches/:churchId/delete/phone-verification/confirm` |
| (서비스 호출 없음) | `DELETE /churches/:churchId` — 핸들러 본문이 원래 주석이라 인터셉터·`qr`만 제거, 200 빈 본문 유지 |

`updateChurch`는 `churchesNotificationService.notifyChurchUpdate`(→ `eventEmitter.emit`)를 호출하고 원래 트랜잭션도 없어 전환하지 않았다. 이유: `@OnEvent` 처리기는 내보낸 쪽의 CLS 문맥을 물려받아 이미 끝난 트랜잭션의 EntityManager를 잡을 수 있다.

## 4. 잔여 확인

### 4.1 phase-1 컨트롤러 grep

```
grep -nE "TransactionInterceptor|UseTransaction|QueryRunner" backend/src/{auth,user,subscription,churches}/controller/*.ts
```

- auth·user 컨트롤러: 결과 없음.
- `subscription/controller/subscription.controller.ts`: 결과 없음.
- `churches/controller/churches.controller.ts:71,74,85,88`: 주석 처리된 `postTrialChurch`(`trial`)·`deleteTrailChurch`(`trial-end-test`) 블록. 410을 던지거나 폐기된 코드이고 주석이라 유지했다.
- `subscription/controller/test-subscription.controller.ts:4-6,19,20`: 아래 4.3 참고.

### 4.2 전환한 메서드 안의 `emit(`/`notify`

```
grep -rnE "\.emit\(|notifyChurchUpdate|notify[A-Z]" backend/src/{auth,user,subscription,churches}/service
```

- 결과: `churches.service.ts:155`(`updateChurch`의 `notifyChurchUpdate`)와 `churches-notification.service.ts:18,40`(알림 서비스 본체) 뿐이다. 전환한 메서드(3절)에는 `emit`·`notify` 호출이 없다.
- Task 6 보고서에 따르면 `createChurch`/`updateChurchJoinCode`/`transferOwner`/`deleteChurchVerificationConfirm`이 호출하는 도메인 서비스에도 이벤트 호출이 없다.

### 4.3 `test-subscription.controller.ts`

- 파일 전체(1~29행)가 `/* ... */`로 주석 처리되어 있다. 실제로 `TransactionInterceptor`를 쓰는 코드가 아니고, `grep -rn TestSubscriptionController backend/src`의 결과도 이 파일의 주석 처리된 선언뿐이라 어느 모듈에도 등록되지 않았다.
- Task 5에서 범위 밖으로 판단해 건드리지 않았다(제거하려면 사용자 결정 필요).

### 4.4 가드

- 가드는 인터셉터보다 먼저 실행되므로 가드의 DB 읽기는 원래도 인터셉터 트랜잭션 밖이었다. 이번 전환으로 동작이 바뀌지 않는다.
- `subscription/guard/subscription.guard.ts:31`이 `req.queryRunner`를 넘기지만 이 값은 인터셉터가 세팅하는데 가드 시점에는 항상 undefined다(죽은 인자). 최종 정리에서 제거 대상이다.

### 4.5 서비스가 직접 `createQueryRunner()`를 쓰는 곳

```
grep -rn "createQueryRunner" backend/src --include='*.ts' | grep -v spec
```

- `common/interceptor/transaction.interceptor.ts:19`: 인터셉터 본체(남은 사용처가 있는 동안 유지).
- `worship/service/worship-enrollment.service.ts:195`, `educations/education-enrollment/service/member-education-event-handler.service.ts:39`: 5단계(worship·educations) 전환 계획에서 다룬다. 1단계 도메인에는 남은 곳이 없다.

## 5. 수용한 동작 변경

1. **`POST /auth/test/sign-in`의 `loginOption` 검증 순서**(Task 3, `auth.controller.ts` `loginTestAuth`)
   - 전에는 컨트롤러 전체가 인터셉터 트랜잭션이라 `loginUser`가 TempUser를 만든 뒤 `loginOption` 오류를 던지면 롤백됐다. 이제 `loginUser`가 먼저 커밋되므로 `loginOption` 검증을 `loginUser` 앞으로 옮겼다(400 + TempUser 없음 결과는 같다).
   - 오류 우선순위가 바뀌는 경우: provider 데이터가 없고 `loginOption`도 잘못된 요청. 전에는 `MISSING_OAUTH_DATA`, 이제 `INVALID_LOGIN_OPTION`. 이 조합을 단언하는 테스트는 없다. 개발용 엔드포인트다.
   - 도달 불가가 된 마지막 `else { throw ... }`만 제거했다. 같은 패턴(서비스 커밋 뒤 컨트롤러에서 throw)을 user·subscription·churches 컨트롤러에서 스캔했고 해당 없었다.
2. **`cleanupExpiredTrialsAuto` 크론의 예외 삼킴 범위**(Task 5)
   - 전에는 `try` 바깥에서 `createQueryRunner`·`startTransaction`을 했기에 트랜잭션 준비 실패는 던져졌다. 이제 `@Transactional()`이 붙은 `cleanupExpiredTrialsManual`을 `try/catch`로 감싸므로 준비 실패도 함께 삼킨다.
   - 크론 경로의 CLS: `transaction-host.js`의 `runWithTransaction`이 `cls.run({ ifNested: 'inherit' }, ...)`로 문맥을 스스로 열고, `tx` getter는 `!cls.isActive()`면 `dataSource.manager`를 돌려준다. 별도 래핑이 필요 없다(기존 크론 e2e 통과로 확인).
3. 오답 시 시도 횟수 커밋은 유지됐다. 감시 확인: Conflict 분기를 제거해 롤백화하면 `user/mobile-phone`("코드 불일치 → 409 WRONG_CODE, attemptCount +1 유지", 기대 1·실제 0)과 `churches/churches-delete`(같은 이름의 케이스) 각 1건이 실패했다. 원복 후 통과했다.

## 6. 새로 트랜잭션에 들어온 도메인 호출

전에는 `qr` 없이 호출해 트랜잭션 밖에서 돌던 호출이 전환으로 트랜잭션 안에 들어온 경우를 메서드별로 찾았다. 확인 범위는 서비스 메서드가 호출하는 도메인 메서드뿐 아니라 그 도메인 메서드 내부의 `qr` 없는 호출(`this.isExistX(...)` 같은 도우미)까지다. 아래 표는 이 깊이로 auth·user·subscription·churches 전환 메서드를 다시 훑은 결과다(`git show d856a6f a3c7c60 b46993c d9d3fcf` 대조, 도메인 서비스의 `this.메서드(` 호출 전수 확인).

| 도메인 | 호출 | 결과 |
|---|---|---|
| auth(Task 3) | 서비스 레벨: 없음. 전환한 메서드의 도메인 호출은 모두 전에도 `qr`을 받았다. `requestVerificationCode`의 `messagesService.sendMessage`(외부 호출)는 전에도 인터셉터 트랜잭션 안이었고 지금도 안이다. | - |
| auth(Task 3) | `loginUser`→`tempUserDomainService.createTempUser`→`this.isExistTempUser(...)`(`auth/temp-user-domain/service/temp-user-domain.service.ts:76`, `qr` 없음, 읽기) | 영향 없음. 같은 트랜잭션에서 TempUser를 먼저 쓴 적이 없고(READ COMMITTED) 중복 확인 결과가 같다. 연결 1개를 덜 쓴다. |
| auth(Task 3) | `signIn`→`userDomainService.createUser`→`this.isExistUser(provider, providerId)`(`user/user-domain/service/user-domain.service.ts:158`, `qr` 없음, 읽기) | 영향 없음. 같은 트랜잭션에서 User를 먼저 쓴 적이 없고(READ COMMITTED) 중복 확인 결과가 같다. 연결 1개를 덜 쓴다. |
| user(Task 4) | 없음. 호출되는 도메인 메서드 본문과 그 내부 호출까지 확인. | - |
| subscription(Task 5) | `subscribePlan`의 `churchesDomainService.findChurchModelByOwner(user)`(읽기) | 라우트가 410이라 도달 불가. |
| subscription(Task 5) | 도메인 메서드 내부의 `qr` 없는 호출 | 없음. |
| churches(Task 6) | 없음. 서비스 메서드 본문의 도메인 호출을 diff로 하나씩 대조(`qr` 인자만 제거됨). 도메인 내부 호출도 없음: `createChurch`의 `generateUniqueChurchCode`는 `qr`로 만든 저장소를 넘겨받고, `createMember`의 `isExistMemberById`는 `qr`를 넘긴다. `churhes-domain.service.ts:305`의 `findChurchById(church.id)`는 전환하지 않은 `updateChurch` 안이다. | - |

이 점검은 이제 도메인 메서드 내부 호출까지 포함한다. 2~6단계 전환도 이 깊이로 확인해야 한다(13절).

## 7. `qr → qr?` 인터페이스·구현 변경 일람

| 도메인 | 메서드 | Task |
|---|---|---|
| temp-user | `updateTempUser` | 3 |
| user | `updateUserMobilePhone` | 4 |
| user | `deleteUser` | 4 |
| user | `startFreeTrial` | 5 |
| user | `expireTrials` | 5 |
| user | `bulkUpdateUserRole` | 6 |
| subscription | `createFreeTrial` | 5 |
| subscription | `restoreSubscription` | 5 |
| subscription | `cancelSubscription` | 5 |
| subscription | `expireSubscriptionForTest` | 5 |
| subscription | `findExpiredTrials` | 5 |
| subscription | `expireTrialSubscriptions` | 5 |
| churches | `updateSubscription` | 5 |
| churches | `cleanupExpiredTrials` | 5 |
| churches | `updateChurchJoinCode`(`qr: QueryRunner \| undefined` → `qr?`) | 6 |
| churches | `incrementMemberCount` | 6 |
| churches | `transferOwner` | 6 |
| church-join | `isExistJoinRequest` | 5 |
| members | `createMember` | 6 |
| church-user | `createChurchUser` | 6 |
| church-user | `findAllChurchUserId` | 6 |
| church-user | `leaveAllChurchUsers` | 6 |
| church-user | `isExistChurchUser`(private, 빌드 오류로 필요) | 6 |

모두 `qr`가 마지막 인자라 위치 인자 대체는 없었다. 단 `restoreSubscription`의 `findSubscriptionModelByStatus`는 `qr` 뒤에 `relationOptions`가 와서 `undefined, { church: true }`로 넘긴다(`subscription.service.ts`). 2~6단계가 계속 `qr`를 넘기므로 도메인 서비스의 `qr?` 매개변수는 모두 남겼다.

## 8. 해소된 `[확인 필요]`와 낡은 테스트 주석

테스트는 이 계획에서 동결(수정 금지)이라 아래 주석은 고치지 않았다. `[확인 필요]` 검토 때 고친다.

- **해소**: `test/e2e/auth/oauth.e2e-spec.ts:31`의 "OAuth 콜백은 `@Res()`로 직접 리다이렉트해 커밋 전에 응답이 나간다". 이제 `loginUser`(`@Transactional`)가 커밋된 뒤 리다이렉트한다. 커밋이 실패하면 예외로 리다이렉트 자체가 일어나지 않는다. 테스트는 수정 없이 통과.
- **낡은 주석**: `test/e2e/auth/login.e2e-spec.ts:86` "로그인 처리 뒤에 loginOption 을 검사하므로, 잘못된 옵션이면 400 이고 트랜잭션이 롤백돼 TempUser 가 남지 않는다". 지금은 `loginOption`을 먼저 검사하므로 TempUser가 애초에 만들어지지 않는다(결과 동일, 설명만 다름).
- **낡은 주석(`TransactionInterceptor`·커밋 순서 설명, 전환 뒤 사실과 다름)**: 테스트가 동결이라 이 목록이 유일한 기록이다.
  - `test/e2e/auth/oauth.e2e-spec.ts:29` — "응답이 나간 뒤에 TransactionInterceptor 가 커밋한다". 이제 `loginUser`가 커밋된 뒤 리다이렉트한다.
  - `test/e2e/auth/oauth.e2e-spec.ts:76` — "응답이 커밋 전에 나가므로 eventually". 응답 전에 커밋이 끝난다(`eventually`는 불필요하지만 통과에는 무해).
  - `test/e2e/user/me.e2e-spec.ts:255` — `DELETE /users`의 "(TransactionInterceptor 안에서 실행 — 도중 예외면 전체 롤백)". `deleteUser`가 `@Transactional` 안에서 실행된다.
  - `test/e2e/user/me.e2e-spec.ts:351` — `PATCH /users/church/leave`의 "(TransactionInterceptor 안에서 실행)". `leaveChurch`가 `@Transactional` 안에서 실행된다.
  - `test/e2e/churches/churches-update.e2e-spec.ts:203`(`PATCH /churches/:churchId/join-code`), `:299`(`PATCH /churches/:churchId/owner`), `:498`(`DELETE /churches/:churchId`) — "ChurchWriteGuard … + TransactionInterceptor". 앞의 둘은 트랜잭션이 이제 서비스의 `@Transactional`이고, 마지막은 핸들러 본문이 주석이라 인터셉터 자체가 제거됐다.
  - `test/e2e/support/harness.e2e-spec.ts:123-127` — "TransactionInterceptor 를 거치는 요청은 응답이 오기 전에 커밋이 끝나 있다" 및 `@UseTransaction()` 설명. 이 케이스는 이제 인터셉터가 아니라 `@Transactional` 경로(`DELETE /users`)를 검증한다. 9절 참고.
  - 낡지 않음(인터셉터가 없다는 설명이라 계속 맞다): `test/e2e/user/me.e2e-spec.ts:184`, `test/e2e/user/join-request.e2e-spec.ts:251`, `test/e2e/auth/sign-up.e2e-spec.ts:354`.
  - 확인 명령: `grep -rnE "TransactionInterceptor|인터셉터|커밋 전|커밋되기|커밋 후" backend/test`(위 외에 `test/e2e/support/transactional.e2e-spec.ts`는 Task 1이 추가한 파일이라 제외).
- 이전 보고서(`2026-12-20-phase1-report.md`) 5절의 `[확인 필요]` 34건 중 위 1건(oauth.e2e-spec.ts:31)만 해소됐다. 나머지 33건은 이번 전환과 무관하다.

## 9. e2e에서 사라진 것

- 인터셉터가 커밋한 뒤에 응답이 나가는 순서를 검증하던 e2e는 이제 없다. `test/e2e/support/harness.e2e-spec.ts`의 `DELETE /users` 케이스가 `@Transactional` 경로를 탄다(`PostgresQueryRunner.prototype.commitTransaction` 스파이는 `EntityManager.transaction`이 호출하므로 여전히 걸린다). `TransactionInterceptor` 자체는 단위 테스트(`src/common/interceptor/test/transaction.interceptor.spec.ts`)로만 남는다.

## 10. 남은 인터셉터 사용처 (2~6단계 백로그)

주석 처리된 코드를 제외한 실제 사용처를 집계했다. 주석 제거에는 `/* */`와 줄 주석을 정규식으로 걷어낸 뒤 센 값이며, 원본 grep은 다음과 같다.

```
grep -rnE "TransactionInterceptor|@UseTransaction\(" backend/src --include='*.ts' | grep -vE "import |\.spec\.ts"
```

원본 grep의 결과 파일 수는 `common/` 정의 3개 제외 34개 컨트롤러이고, 그중 주석 처리된 곳은 아래 3개 파일(4건)이다.
- `churches/controller/churches.controller.ts` 2건(주석 `trial`·`trial-end-test` 블록)
- `management/groups/deprecated/groups-roles.controller.ts` 1건
- `subscription/controller/test-subscription.controller.ts` 1건(파일 전체 주석)

**실제 사용처 총 94곳**(`@UseTransaction()` + `@UseInterceptors(TransactionInterceptor)`, 컨트롤러 파일 31개).

재현(`backend/`에서, HEAD `456bf5d`): 위 원본 grep을 `| grep -v "^src/common" | cut -d: -f1 | sort -u | wc -l`로 이으면 34, `wc -l`만 붙이면 98줄(`common/` 포함 101줄)이다. 주석을 걷어낸 뒤에는 31개 파일·94곳이고 아래 도메인별 곳수 합계와 같다. 이전 보고서의 36개·33개는 재현되지 않아 이 값으로 고쳤다.

| 도메인(`src/` 아래) | 곳수 | 비고 |
|---|---:|---|
| management | 29 | groups 6, group-members 2, ministries 4, ministries-members 2, ministry-groups 6, ministry-groups-members 2, officers 5, officers-members 2 |
| educations | 20 | education-term 6, education-session 5, education 4, education-enrollment 3, session-attendance 2 |
| worship | 12 | worship-session 4, worship 4, worship-attendance 3, worship-enrollment 1 |
| task | 6 | |
| visitation | 6 | |
| manager | 4 | |
| payment-method | 3 | |
| church-join | 2 | |
| family-relation | 2 | |
| members | 2 | |
| member-history | 2 | group-history 1, officer-history 1 |
| report | 2 | task-report 1, visitation-report 1 |
| request-info | 2 | |
| church-user | 1 | |
| permission | 1 | |
| auth·user·subscription·churches | 0 | 1단계 완료 |

## 11. 반복 실행 결과

최종 리뷰 반영 뒤 HEAD `456bf5d`에서 실행했다(코드는 최종과 동일하고, 수정 단계에서는 이 보고서만 바뀐다).

- `npm run build`: 성공
- `npm test`: 16/16
- `npm run test:e2e` 5회 연속: 매회 381/381, 15 스위트. 20s / 20s / 21s / 21s / 21s(npm 포함 wall clock)
- `npm run test:cov`(unit + e2e, `--runInBand`): 397/397. Statements 57.14%(9738/17042), Branches 10.93%(298/2724), Functions 33.71%(1012/3002), Lines 55.39%(8755/15804)
- 이전 단계 보고서(line 55.39%, branch 11.13%)와 비교: 테스트를 추가하지 않은 코드 변경이라 line은 같고, branch는 분모가 변경으로 달라졌다.

## 12. 최종 정리 후보

- `subscription/guard/subscription.guard.ts:31`의 죽은 `req.queryRunner` 인자.
- `test-subscription.controller.ts`(전체 주석, 미등록)와 `common/decorator/query-runner.decorator.ts`·`use-transaction.decorator.ts`·`transaction.interceptor.ts`는 2~6단계 전환이 끝나면 제거 대상.
- 라이브러리 도입 때 `package-lock.json`에서 `firebase-admin` 하위 트리의 extraneous 항목 98개가 npm에 의해 정리됐다(`package.json`에 없고 `src`에서 import하지 않음). 커밋 `c22c255`에 포함.
- 세 라이브러리가 Node 22 이상을 요구한다. 배포 서버 Node 버전은 사용자가 확인했다(22).

## 13. 다음 단계(2~6단계) 전환 시 주의

1. **새로 트랜잭션에 들어오는 호출 확인 깊이**: 도메인 메서드 내부의 `qr` 없는 호출까지 본다(6절의 `isExistUser`·`isExistTempUser`가 이 깊이에서 나왔다). 이벤트 확인은 폴더 한정 grep 대신 불변식 "어떤 `*-domain` 서비스도 `EventEmitter2`를 주입하지 않는다"를 확인한다(HEAD `456bf5d`에서 `grep -rln EventEmitter2 backend/src | grep -v spec | grep -i domain`은 결과 없음).
2. **이벤트를 내보내는 메서드 전환**: `runWithTransaction`은 `cls.run({ ifNested: 'inherit' })`로 자식 저장소를 만들고 `.finally`에서 트랜잭션 키를 지운다. 트랜잭션 도중 실행된 처리기(`async: true`의 `setImmediate` 포함)는 살아 있는 트랜잭션에 합류하고, `await`를 사이에 두고 커밋 이후까지 `trx` 저장소를 쥐면 `QueryRunnerAlreadyReleasedError`가 날 수 있다. 알림 처리기는 `suppressErrors: true`라 조용히 사라진다. 대책: `emit`을 트랜잭션 밖으로 옮기거나 처리기를 `txHost.withoutTransaction`으로 감싼다.
3. **전환 시 함께 바꿀 곳**(경로는 `backend/src` 기준).
   - `qr.manager` 직접 사용(`qr` 없이 호출되면 `TypeError`):
     - `management/ministries/ministries-domain/service/ministries-domain.service.ts:332,340,361`
     - `management/ministries/ministries-domain/service/ministry-groups-domain.service.ts:691-726`(691·697·720·726)
     - `member-history/group-history/group-history-domain/service/group-history-domain.service.ts:91`
     - `member-history/ministry-history/ministry-history-domain/service/ministry-group-history-domain.service.ts:273`
     - `members/member-domain/service/ministry-members-domain.service.ts:100`
   - 유지한 주입 저장소 읽기(전환 후 트랜잭션 밖 별도 연결에서 읽게 됨):
     - `management/ministries/ministries-domain/service/ministry-groups-domain.service.ts:294,326`
     - `management/officers/officer-domain/service/officers-domain.service.ts:184`

## 14. 후속 테스트 후보와 범위 밖 문제

- M2: 크론 실패 경로(롤백 후 삼킴, 트랜잭션 준비 실패도 삼킴)를 고정하는 테스트가 없다. `subscription.e2e-spec.ts:366`에 설명만 있다. `@Cron()`이 주석 상태라 위험은 낮다.
- M3: `transactional.e2e-spec.ts`는 "CLS 없음" 폴백만 검증한다. 실제 인터셉터 라우트 상태("CLS 켜짐 + 트랜잭션 키 없음")는 `cls.run(() => txHost.tx) === dataSource.manager` 한 케이스로 고정할 수 있다.
- 범위 밖으로 남긴 기존 문제(리뷰어 언급):
  - `DELETE /subscribe/cleanup/manual/expired-trials`가 인증 없이 교회를 하드 삭제할 수 있다(기존 `[확인 필요]`).
  - `POST /dummy/:churchId/members`에 인증이 없다.
  - `npm run lint`가 동작하지 않는다(ESLint 9가 `.eslintrc.js`를 읽지 못함).
  - 관련 없는 죽은 코드: `educations/education-domain/service/education-session-domain.service.ts:34`·`worship/worship-domain/service/worship-session-domain.service.ts:32`의 `import { session } from 'passport'`, `subscription/service/subscription.service.ts:88,159`의 미사용 `paymentMethod`.
