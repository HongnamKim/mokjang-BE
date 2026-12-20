# @Transactional 전환 1차 (라이브러리 도입 + 도우미 일괄 변경 + 1단계 도메인) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 1단계 도메인(auth·user·subscription·churches·mobile-verification)이 컨트롤러의 `TransactionInterceptor` + `qr` 인자 대신 서비스 메서드의 `@Transactional()`로 트랜잭션을 처리하게 하고, 0~1단계 테스트를 **수정 없이** 통과시킨다.

**Architecture:** `nestjs-cls`의 트랜잭션 플러그인을 전역으로 등록한다. 도메인 서비스의 `qr ? qr.manager.getRepository(X) : this.xRepository` 도우미 54개 파일을 `qr ? … : this.txHost.tx.getRepository(X)`로 바꾼다. 이렇게 하면 qr이 있으면 그대로, 없으면 현재 CLS 트랜잭션의 EntityManager(트랜잭션 밖이면 `dataSource.manager`)를 쓴다. 그다음 1단계 응용 서비스에 `@Transactional()`을 붙이고, 컨트롤러의 인터셉터·`qr`을 걷어낸다. 2~6단계 도메인은 계속 `qr`을 넘기므로 동작이 바뀌지 않는다.

**Tech Stack:** NestJS 10.4, TypeORM 0.3.20, `nestjs-cls@7.1.0`, `@nestjs-cls/transactional@4.0.4`, `@nestjs-cls/transactional-adapter-typeorm@2.0.4`, Jest 29

**Spec:** `docs/superpowers/specs/2026-12-20-domain-test-suite-design.md` 12절 (트랜잭션 전환)

## Global Constraints

- 전환 완료 조건(스펙 12절): 전환한 뒤 그 도메인의 테스트가 **수정 없이** 통과해야 한다. 테스트를 바꿔야 한다면 동작이 바뀐 것이므로 멈추고 사용자에게 보고한다. `test/` 아래 파일은 이 계획에서 Task 1이 새로 만드는 파일 외에는 고치지 않는다. 주석 한 글자도 바꾸지 않는다.
- 라이브러리 버전은 정확히 `nestjs-cls@7.1.0`, `@nestjs-cls/transactional@4.0.4`, `@nestjs-cls/transactional-adapter-typeorm@2.0.4`로 고정한다(`^` 없이). 세 패키지 모두 `engines.node >=22`이고, 로컬은 v22.23.4다. 배포 서버의 Node 버전은 사용자가 확인한다.
- 트랜잭션이 없던 메서드에 새로 `@Transactional()`을 붙이지 않는다. 대상은 지금 컨트롤러에서 `qr`을 받아 넘기는 메서드와 서비스가 직접 `createQueryRunner()`를 쓰는 메서드뿐이다.
- 이벤트를 내보내는 메서드(`eventEmitter.emit`, `churchesNotificationService.notifyChurchUpdate` 호출)는 전환하지 않는다. 이유: `@OnEvent` 처리기는 내보낸 쪽의 비동기 문맥(CLS)을 물려받는다. 그래서 처리기가 이미 끝난 트랜잭션의 EntityManager를 잡을 수 있다. 1단계에서 해당하는 메서드는 `ChurchesService.updateChurch`(원래 트랜잭션 없음) 하나다.
- 도메인 서비스의 `qr?: QueryRunner` 매개변수는 남긴다. 2~6단계가 계속 넘긴다.
- 커밋하지 않는다. 각 Task는 변경을 작업 트리에 남긴 채 끝내고, 사용자가 확인한 뒤 컨트롤러가 경로를 지정해 커밋한다(`git commit -m … -- <paths>`). 사용자가 staged해 둔 파일(README.md, 최상위 `docs/*.md`, `.DS_Store`)과 삭제된 `backend.zip`은 건드리지 않는다.
- `backend/.env`는 열지 않는다. 테스트 DB는 `postgres-test`(5433)만 쓴다.
- 코드 규칙(CLAUDE.md): 요청 밖 기능·추상화 금지, 주변 코드 개선 금지, 내 변경으로 안 쓰게 된 import·필드는 지운다.

## Review Focus

1. 이미 끝난 트랜잭션을 잡는 이벤트 처리기: 위 제약으로 막는다. Task 7이 1단계 전환 메서드에 이벤트 호출이 없는지 grep으로 확인한다.
2. 전에는 `qr` 없이 호출해 트랜잭션 밖에서 돌던 도메인 호출: 전환하면 트랜잭션 안으로 들어온다. 읽기라면 같은 트랜잭션의 미커밋 쓰기를 보게 되고, 쓰기라면 함께 롤백된다. Task 3~6이 메서드마다 이런 호출을 찾아 보고서에 적는다.
3. 테스트가 없는 2~6단계 경로: 도우미 변경이 동작을 바꾸지 않아야 한다. 근거는 두 가지다. `qr`이 있으면 같은 식을 쓰고, 없으면 트랜잭션 밖에서 `dataSource.manager.getRepository(X)`를 쓰는데 이는 주입된 저장소와 같은 DataSource를 본다. Task 2가 빌드와 grep으로 도우미 모양을 확인한다.
4. HTTP 밖 진입점(크론): CLS 문맥이 없으면 `txHost.tx`가 `dataSource.manager`를 돌려준다(라이브러리 `transaction-host.js`의 `get tx()`). 기존 크론 테스트(`cleanUpChurch`, 만료 체험 정리, TempUser 정리)로 확인한다.
5. 오답 시 시도 횟수 커밋: `ConflictException`이면 롤백하지 않고 커밋한다. 기존 테스트가 고정한다(`user/mobile-phone`, `churches/churches-delete`의 attemptCount 단언).

---

### Task 1: 라이브러리 도입과 전역 등록

**Files:**
- Modify: `backend/package.json`, `backend/package-lock.json` (`npm install --save-exact`)
- Modify: `backend/src/app.module.ts` (imports에 `ClsModule.forRoot` 추가)
- Create: `backend/test/e2e/support/transactional.e2e-spec.ts`

**Interfaces:**
- Produces: 전역 프로바이더 `TransactionHost<TransactionalAdapterTypeOrm>`(`@nestjs-cls/transactional`, 어댑터 타입은 `@nestjs-cls/transactional-adapter-typeorm`). 모든 모듈에서 생성자 주입으로 쓸 수 있다.

- [ ] **Step 1: 설치** — `cd backend && npm install --save-exact nestjs-cls@7.1.0 @nestjs-cls/transactional@4.0.4 @nestjs-cls/transactional-adapter-typeorm@2.0.4`
- [ ] **Step 2: 실패하는 테스트 작성** — `test/e2e/support/transactional.e2e-spec.ts`. 주석 규칙(스펙 6.1)을 따르고, `useTestApp()`을 쓴다.
  - `it('트랜잭션 밖에서 txHost.tx 는 기본 EntityManager 다')`: `moduleRef.get(TransactionHost).tx === dataSource.manager`
  - `it('withTransaction 안에서 던지면 쓰기가 롤백된다')`: `txHost.withTransaction(async () => { await txHost.tx.getRepository(UserModel).insert(createUser에 쓰는 값); throw new Error('x') })`가 reject되고, 그 뒤 `users` 행 수가 그대로다.
  - `it('withTransaction 이 정상 종료하면 커밋된다')`: 같은 insert 후 정상 반환하면 행 수가 1 늘어난다.
- [ ] **Step 3: 실패 확인** — Run: `npm run test:e2e -- transactional` / Expected: FAIL (`TransactionHost` 프로바이더 없음)
- [ ] **Step 4: 등록** — `app.module.ts` imports에 아래를 추가한다. `TypeOrmModule.forRootAsync` 뒤에 둔다.
  ```ts
  ClsModule.forRoot({
    global: true,
    middleware: { mount: true },
    plugins: [
      new ClsPluginTransactional({
        imports: [TypeOrmModule],
        adapter: new TransactionalAdapterTypeOrm({ dataSourceToken: DataSource }),
      }),
    ],
  }),
  ```
- [ ] **Step 5: 통과 확인** — Run: `npm run test:e2e` / Expected: 기존 378개와 새 3개 모두 통과. `npm test` 통과. `npm run build` 성공.
- [ ] **Step 6: 커밋하지 않고 보고** — 변경 파일 목록과 제안 커밋 메시지 `chore: nestjs-cls 트랜잭션 플러그인 도입`

### Task 2: 도메인 서비스 저장소 도우미 일괄 변경

**Files:**
- Modify: `qr ? qr.manager.getRepository(X) : this.xRepository` 도우미를 가진 파일 전부(54개). 목록: `grep -rlE "get[A-Za-z]*Repository\(\s*qr\??: QueryRunner" backend/src`

**Interfaces:**
- Consumes: Task 1의 `TransactionHost<TransactionalAdapterTypeOrm>`
- Produces: 모든 도우미가 `qr`이 없을 때 `this.txHost.tx.getRepository(X)`를 돌려준다. Task 3~6은 도메인 서비스를 `qr` 없이 불러 트랜잭션에 참여시킨다.

- [ ] **Step 1: 변경** — 각 파일 생성자에 `private readonly txHost: TransactionHost<TransactionalAdapterTypeOrm>`를 추가하고, 도우미의 거짓 갈래를 `this.txHost.tx.getRepository(X)`로 바꾼다(X는 같은 도우미의 참 갈래에 있는 모델). 그 결과 `this.xRepository` 필드가 파일 안에서 더 쓰이지 않으면 필드, `@InjectRepository`, 남는 import를 지운다. 도우미 밖에서 쓰이는 필드는 남긴다. 확인된 것만 4곳이다: `ministry-groups-domain.service.ts:291,323`, `officers-domain.service.ts:181`, `permission-scope-domain.service.ts:64`. 도우미 이름·시그니처·호출부는 바꾸지 않는다.
- [ ] **Step 2: 모양 확인** — Run: `grep -rn "qr\.manager\.getRepository" backend/src | wc -l`과 `grep -rn "this\.txHost\.tx\.getRepository" backend/src | wc -l` / Expected: 둘 다 59(변경 전 도우미 수)다. 도우미 본문에 `: this.xRepository`로 끝나는 거짓 갈래가 남아 있지 않아야 한다.
- [ ] **Step 3: 빌드·테스트** — Run: `npm run build && npm test && npm run test:e2e` / Expected: 전부 통과, 테스트 수는 Task 1과 같다.
- [ ] **Step 4: 커밋하지 않고 보고** — 제안 메시지 `refactor: 도메인 저장소 도우미가 qr이 없으면 CLS 트랜잭션을 쓰도록 변경`

### Task 3: auth 전환

**Files:**
- Modify: `backend/src/auth/service/auth.service.ts` (`loginUser`, `requestVerificationCode`, `signIn`, 그리고 `qr`을 넘겨받는 private 메서드)
- Modify: `backend/src/auth/controller/auth.controller.ts` (`POST test/sign-in`, `POST mobile-login`, OAuth 콜백 3개, `POST verification/request`, `POST sign-in`)
- Modify: `backend/src/auth/decorator/oauth.decorator.ts` (`OAuthRedirect`의 `UseInterceptors(TransactionInterceptor)` 제거)

**Interfaces:**
- Consumes: Task 2의 도우미 동작
- Produces: `loginUser(oauthDto: OauthDto)`, `requestVerificationCode(temporalToken, dto)`, `signIn(temporalToken, dto)`. 모두 `@Transactional()`이 붙고 `qr` 매개변수가 없다.

- [ ] **Step 1: 서비스** — 위 메서드에 `@Transactional()`(`@nestjs-cls/transactional`)을 붙인다. `qr` 매개변수를 없애고 내부 도메인 호출의 `qr` 인자도 지운다. private 도우미 메서드의 `qr`도 같이 없앤다.
- [ ] **Step 2: 컨트롤러** — 해당 라우트에서 `@UseInterceptors(TransactionInterceptor)`·`@UseTransaction()`·`@QueryRunner() qr`을 지우고 호출 인자를 맞춘다. `OAuthRedirect`에서 인터셉터를 지운다. 안 쓰게 된 import를 지운다.
- [ ] **Step 3: 새로 트랜잭션에 들어온 호출 찾기** — 전환한 메서드에서, 전에 `qr` 없이 부르던 도메인 호출을 나열한다(Review Focus 2).
- [ ] **Step 4: 테스트** — Run: `npm run build && npm run test:e2e` / Expected: 전부 통과하고 `test/` 변경이 없다(`git diff --stat -- backend/test`가 비어 있음). OAuth 콜백은 이제 커밋 뒤에 리다이렉트한다. `oauth.e2e-spec.ts`의 `[확인 필요]`(커밋 전 응답)가 해소된 것은 보고서에만 적고, 테스트 주석은 고치지 않는다.
- [ ] **Step 5: 커밋하지 않고 보고** — 제안 메시지 `refactor: auth 트랜잭션을 @Transactional로 전환`

### Task 4: user 전환

**Files:**
- Modify: `backend/src/user/service/user.service.ts` (`deleteUser`, `updateUserMobilePhone`, `leaveChurch`, `verifyMobilePhone`)
- Modify: `backend/src/user/controller/user.controller.ts` (`DELETE /users`, `POST verification/request`, `PATCH church/leave`)

**Interfaces:**
- Produces: `deleteUser(user)`, `updateUserMobilePhone(user, dto)`, `leaveChurch(user)`는 `@Transactional()`이 붙고 `qr`이 없다. `verifyMobilePhone(user, dto)`는 시그니처를 유지하고 내부만 바뀐다.

- [ ] **Step 1: 일반 메서드** — `deleteUser`, `updateUserMobilePhone`, `leaveChurch`는 Task 3 Step 1~2와 같은 방식으로 바꾼다. `getMyJoinRequest`, `cancelMyJoinRequest`의 `qr?`는 컨트롤러가 넘기지 않으므로 그대로 둔다.
- [ ] **Step 2: `verifyMobilePhone`(오답 시 커밋)** — `createQueryRunner()` 블록을 `TransactionHost`로 바꾼다. 동작은 그대로여야 한다: `ConflictException`이면 커밋한 뒤 그 예외를 던지고, 다른 예외면 롤백한 뒤 던지고, 성공하면 커밋한 뒤 응답한다. 방식은 다음과 같다. `this.txHost.withTransaction(async () => { try { …; return { response } } catch (e) { if (e instanceof ConflictException) return { conflict: e }; throw e; } })`의 결과에 `conflict`가 있으면 트랜잭션 밖에서 던진다. `UserService` 생성자에 `TransactionHost`를 주입하고, 안 쓰게 된 `DataSource`는 지운다.
- [ ] **Step 3: 새로 트랜잭션에 들어온 호출 찾기**(Task 3 Step 3과 같음)
- [ ] **Step 4: 테스트** — Run: `npm run build && npm run test:e2e` / Expected: 전부 통과하고 `test/` 변경이 없다. 특히 `user/mobile-phone.e2e-spec.ts`의 "오답 → attemptCount +1 유지"와 `support/harness.e2e-spec.ts`의 커밋 순서 테스트(DELETE /users, COMMIT 200ms 지연)가 통과해야 한다.
- [ ] **Step 5: 감시 확인** — `ConflictException`도 롤백하도록 잠시 바꾸면 attemptCount 테스트가 실패하는지 확인하고 되돌린다.
- [ ] **Step 6: 커밋하지 않고 보고** — 제안 메시지 `refactor: user 트랜잭션을 @Transactional로 전환`

### Task 5: subscription 전환

**Files:**
- Modify: `backend/src/subscription/service/subscription.service.ts` (`startFreeTrial`, `subscribePlan`, `restoreSubscription`, `retryPurchase`, `cancelSubscription`, `expireSubscription`)
- Modify: `backend/src/subscription/service/subscription-cron.service.ts` (`cleanupExpiredTrialsManual`, `cleanupExpiredTrialsAuto`)
- Modify: `backend/src/subscription/controller/subscription.controller.ts` (`@UseTransaction()` 7곳)

**Interfaces:**
- Produces: 위 서비스 메서드는 `@Transactional()`이 붙고 `qr`이 없다. `cleanupExpiredTrialsAuto()`는 시그니처를 유지한다.

- [ ] **Step 1: 서비스·컨트롤러** — Task 3 Step 1~2와 같다. 410 라우트 5개(`subscribe`, `restore`, `retry`, `cancel`, `expire`)는 핸들러가 `throw new GoneException()` 뒤에 도달하지 않는 `return this.subscriptionService.X(user[, dto], qr)`를 갖고 있다. `qr` 인자만 지워 컴파일되게 하고, `throw`는 그대로 둔다.
- [ ] **Step 2: `cleanupExpiredTrialsAuto`(실패 삼킴)** — 지금은 qr로 트랜잭션을 열고, 실패하면 롤백한 뒤 예외를 삼킨다. `try { await this.cleanupExpiredTrialsManual(); } catch {}`로 바꾼다. `cleanupExpiredTrialsManual`에 붙은 `@Transactional()`이 트랜잭션을 열고 롤백한다. `@Cron()` 주석 처리 상태는 그대로 둔다. 안 쓰게 된 `DataSource`는 지운다.
- [ ] **Step 3: 새로 트랜잭션에 들어온 호출 찾기**(Task 3 Step 3과 같음)
- [ ] **Step 4: 테스트** — Run: `npm run build && npm run test:e2e` / Expected: 전부 통과하고 `test/` 변경이 없다. `subscription.e2e-spec.ts`의 만료 정리(엔드포인트·크론 직접 호출)와 410 표가 통과해야 한다.
- [ ] **Step 5: 커밋하지 않고 보고** — 제안 메시지 `refactor: subscription 트랜잭션을 @Transactional로 전환`

### Task 6: churches 전환

**Files:**
- Modify: `backend/src/churches/service/churches.service.ts` (`createChurch`, `updateChurchJoinCode`, `transferOwner`, `deleteChurchVerificationConfirm`)
- Modify: `backend/src/churches/controller/churches.controller.ts` (`POST /churches`, `DELETE :churchId`, `PATCH :churchId/join-code`, `PATCH :churchId/owner`)

**Interfaces:**
- Produces: `createChurch(user, dto)`, `updateChurchJoinCode(church, joinCode)`, `transferOwner(church, dto)`는 `@Transactional()`이 붙고 `qr`이 없다. `deleteChurchVerificationConfirm`은 시그니처를 유지한다.

- [ ] **Step 1: 일반 메서드** — Task 3 Step 1~2와 같다. `DELETE :churchId`는 본문이 주석뿐인 핸들러라서 인터셉터와 `qr` 매개변수만 지운다(응답은 지금처럼 200 빈 본문). 주석 처리된 `trial`·`trial-end-test` 블록, `trial-churches.service.ts`, `deleteChurchById`, `getChurchById`·`refreshMemberCount`의 `qr?`는 건드리지 않는다. 이 메서드들은 컨트롤러가 qr을 넘기지 않거나 라우트가 없다.
- [ ] **Step 2: `deleteChurchVerificationConfirm`(오답 시 커밋)** — Task 4 Step 2와 같은 방식이다. 응답 `new DeleteChurchResponseDto(new Date(), church.id, true)`는 트랜잭션이 커밋된 뒤에 만든다. 안 쓰게 된 `DataSource`는 지운다.
- [ ] **Step 3: 이벤트 메서드 제외 확인** — `updateChurch`(`notifyChurchUpdate` 호출)는 손대지 않는다.
- [ ] **Step 4: 새로 트랜잭션에 들어온 호출 찾기**(Task 3 Step 3과 같음)
- [ ] **Step 5: 테스트** — Run: `npm run build && npm run test:e2e` / Expected: 전부 통과하고 `test/` 변경이 없다. 특히 `churches-delete.e2e-spec.ts`의 오답 attemptCount, 확정 성공 시 부수효과, `churches-create-read.e2e-spec.ts`의 실패 시 롤백(교회 수·구독·role 불변)이 통과해야 한다.
- [ ] **Step 6: 감시 확인** — Task 4 Step 5와 같다(`churches-delete`의 attemptCount 테스트).
- [ ] **Step 7: 커밋하지 않고 보고** — 제안 메시지 `refactor: churches 트랜잭션을 @Transactional로 전환`

### Task 7: 1차 전환 마무리 확인과 보고

**Files:**
- Create: `docs/superpowers/reports/2026-12-20-transactional-phase1-report.md`

- [ ] **Step 1: 잔여 확인** — 아래 grep으로 확인한다.
  - `grep -nE "TransactionInterceptor|UseTransaction|QueryRunner" backend/src/{auth,user,subscription,churches}/controller/*.ts`: 주석 처리된 churches `trial` 블록과 등록되지 않은 `test-subscription.controller.ts` 외에는 결과가 없어야 한다. 남은 것은 이유와 함께 보고서에 적는다.
  - 전환한 메서드 안에 `emit(`, `notify` 호출이 없는지(Review Focus 1).
- [ ] **Step 2: 흔들림 검사** — Run: `npm test && npm run test:e2e`를 3회 연속 / Expected: 매번 같은 수로 통과
- [ ] **Step 3: 보고서** — 다음 내용을 쓴다.
  - 전환한 메서드·라우트 목록
  - 새로 트랜잭션에 들어온 도메인 호출 목록(Task 3~6 수집)
  - 해소된 `[확인 필요]`: oauth 커밋 전 응답. 테스트 주석은 `[확인 필요]` 검토 때 고친다.
  - 남은 인터셉터 사용처 수(2~6단계)
  - 서비스가 직접 `createQueryRunner()`를 쓰는 나머지 2곳(`worship-enrollment.service.ts`, `member-education-event-handler.service.ts`)은 5단계 전환 계획에서 다룬다는 점
  - e2e에서 인터셉터 커밋 순서 검증이 사라진 점: harness 테스트의 DELETE /users가 이제 `@Transactional` 경로다. 인터셉터는 단위 테스트로만 남는다.
  - 3회 실행 결과
- [ ] **Step 4: 커밋하지 않고 보고** — 제안 메시지 `docs: @Transactional 1차 전환 결과 보고`
