# @Transactional 1차 전환 결과 보고

작성일: 2026-12-21 / 브랜치: `dev-transactional` (HEAD `d9d3fcf`, 기준 `fbe65ef`)

## 1. 요약

- 1단계 도메인(auth·user·subscription·churches)의 트랜잭션 경계를 컨트롤러의 `TransactionInterceptor`/`@UseTransaction()` + `@QueryRunner() qr` 전달 방식에서 서비스 메서드의 `@Transactional()`(`@nestjs-cls/transactional`)로 옮겼다.
- 전환 완료 조건(스펙 12절) 충족: 기존 e2e·unit 테스트를 한 글자도 고치지 않고 통과했다(`git diff fbe65ef..HEAD -- backend/test`는 Task 1이 추가한 `test/e2e/support/transactional.e2e-spec.ts` 외에 변경 없음).
- 이번 실행(HEAD `d9d3fcf`): build 성공 / unit 2 스위트 16/16 / e2e 15 스위트 381/381.
- 커밋: Task 1 `c22c255`(라이브러리·전역 등록), Task 2 `a11278d..60b2fe5`(저장소 도우미 7개 묶음), Task 3 `d856a6f`(auth), Task 4 `a3c7c60`(user), Task 5 `b46993c`(subscription), Task 6 `d9d3fcf`(churches).
- 동작이 바뀐 곳은 2건이며 모두 수용했다(5절).

## 2. 도입 방식

- 라이브러리(`backend/package.json`, `^` 없이 고정): `nestjs-cls@7.1.0`, `@nestjs-cls/transactional@4.0.4`, `@nestjs-cls/transactional-adapter-typeorm@2.0.4`. 세 패키지 모두 `engines.node >=22`(로컬 v22.23.4, 배포 서버는 사용자가 22로 확인).
- 전역 등록: `backend/src/app.module.ts` `ClsModule.forRoot({ global: true, middleware: { mount: true }, plugins: [ClsPluginTransactional(TypeORM 어댑터)] })`.
- 도메인 서비스 54개 파일의 저장소 도우미 59개: `qr`가 있으면 `qr.manager.getRepository(X)`, 없으면 `this.txHost.tx.getRepository(X)`. `@InjectRepository`로만 DI 메타데이터가 나오던 6개 클래스에 `@Injectable()`을 추가했다(제거 시 `txHost`가 undefined가 되어 e2e 71건 실패했던 것을 확인).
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
| 서비스 메서드 | 라우트 |
|---|---|
| `startFreeTrial` | `POST /trial` |
| `subscribePlan` | `POST /subscribe`(410, 도달 불가 호출에서 `qr`만 제거) |
| `restoreSubscription` | `POST /restore`(410) |
| `retryPurchase` | `POST /retry`(410) |
| `cancelSubscription` | `DELETE /cancel` |
| `expireSubscription` | `DELETE /expire` |
| `cleanupExpiredTrialsManual` | `DELETE /cleanup/manual/expired-trials` |
| `cleanupExpiredTrialsAuto`(@Cron) | `try { await manual() } catch {}`로 변경, 5절 참고 |

`PATCH /upgrade`는 원래 인터셉터가 없다.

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

전에는 `qr` 없이 호출해 트랜잭션 밖에서 돌던 호출이 전환으로 트랜잭션 안에 들어온 경우를 메서드별로 찾았다.

| 도메인 | 결과 |
|---|---|
| auth(Task 3) | 없음. 전환한 메서드의 서비스 레벨 도메인 호출은 모두 전에도 `qr`을 받았다. `requestVerificationCode`의 `messagesService.sendMessage`(외부 호출)는 전에도 인터셉터 트랜잭션 안이었고 지금도 안이다. |
| user(Task 4) | 없음. 호출되는 도메인 메서드 본문까지 읽어 확인. |
| subscription(Task 5) | 1건: `subscribePlan`의 `churchesDomainService.findChurchModelByOwner(user)`(읽기). 라우트가 410이라 도달 불가. |
| churches(Task 6) | 없음. 서비스 메서드 본문의 도메인 호출을 diff로 하나씩 대조(`qr` 인자만 제거됨). |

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
- 이전 보고서(`2026-12-20-phase1-report.md`) 5절의 `[확인 필요]` 34건 중 위 1건(oauth.e2e-spec.ts:31)만 해소됐다. 나머지 33건은 이번 전환과 무관하다.

## 9. e2e에서 사라진 것

- 인터셉터가 커밋한 뒤에 응답이 나가는 순서를 검증하던 e2e는 이제 없다. `test/e2e/support/harness.e2e-spec.ts`의 `DELETE /users` 케이스가 `@Transactional` 경로를 탄다(`PostgresQueryRunner.prototype.commitTransaction` 스파이는 `EntityManager.transaction`이 호출하므로 여전히 걸린다). `TransactionInterceptor` 자체는 단위 테스트(`src/common/interceptor/test/transaction.interceptor.spec.ts`)로만 남는다.

## 10. 남은 인터셉터 사용처 (2~6단계 백로그)

주석 처리된 코드를 제외한 실제 사용처를 집계했다. 주석 제거에는 `/* */`와 줄 주석을 정규식으로 걷어낸 뒤 센 값이며, 원본 grep은 다음과 같다.

```
grep -rnE "TransactionInterceptor|@UseTransaction\(" backend/src --include='*.ts' | grep -vE "import |\.spec\.ts"
```

원본 grep의 결과 파일 수는 `common/` 정의 3개 제외 36개 컨트롤러이고, 그중 주석 처리된 곳은 아래 3개 파일(4건)이다.
- `churches/controller/churches.controller.ts` 2건(주석 `trial`·`trial-end-test` 블록)
- `management/groups/deprecated/groups-roles.controller.ts` 1건
- `subscription/controller/test-subscription.controller.ts` 1건(파일 전체 주석)

**실제 사용처 총 94곳**(`@UseTransaction()` + `@UseInterceptors(TransactionInterceptor)`, 컨트롤러 파일 33개).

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

(최종 리뷰 수정 후 기록)

## 12. 최종 정리 후보

- `subscription/guard/subscription.guard.ts:31`의 죽은 `req.queryRunner` 인자.
- `test-subscription.controller.ts`(전체 주석, 미등록)와 `common/decorator/query-runner.decorator.ts`·`use-transaction.decorator.ts`·`transaction.interceptor.ts`는 2~6단계 전환이 끝나면 제거 대상.
- 라이브러리 도입 때 `package-lock.json`에서 `firebase-admin` 하위 트리의 extraneous 항목 98개가 npm에 의해 정리됐다(`package.json`에 없고 `src`에서 import하지 않음). 커밋 `c22c255`에 포함.
- 세 라이브러리가 Node 22 이상을 요구한다. 배포 서버 Node 버전은 사용자가 확인했다(22).
