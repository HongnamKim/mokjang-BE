# 모듈별 상세

> 문서 안의 파일 경로(`src/...`)는 모두 `backend/` 디렉터리 기준입니다.

`src/` 아래 26개 기능 모듈을 역할별로 묶어 설명합니다. 엔드포인트 전체 목록은 [api-endpoints.md](./api-endpoints.md), 엔티티는 [domain-model.md](./domain-model.md)를 보세요.

## 1. 계정 · 인증

### auth (`src/auth/`)
- **역할**: Google/Naver/Kakao OAuth 로그인, 임시 계정(TempUser) 관리, 문자 인증 회원가입, JWT 발급/쿠키 저장.
- **로그인 흐름** (`service/auth.service.ts`):
  1. Passport 전략(`strategy/`)이 프로필에서 `provider`, `id`만 추출.
  2. `loginUser()`가 `provider + providerId`로 `User` 조회. 있으면 access+refresh 발급, 없으면 `TempUser` 생성 후 `temporal` 토큰만 발급.
  3. `AuthCookieHelper.handleLoginResult()`가 쿠키를 심고 `CLIENT_HOST`로 리다이렉트(temporal이면 `/register`).
  4. `POST /auth/verification/request` → 6자리 코드 생성·SMS 발송(일일 한도, 만료 시간은 env). `production`은 사용자에게만, `betaTest`는 관리자 번호에도, `internalTest`(기본값)는 응답으로 코드 반환. 운영에서는 `internalTest`도 `production`과 같이 문자로 보냅니다.
  5. `POST /auth/sign-in` → `isVerified`와 개인정보 동의 확인 → `User` 생성, `TempUser` 삭제, access/refresh 발급.
- **테스트 로그인**: `POST /auth/test/sign-in`은 쿼리로 넘긴 `provider/providerId`로 즉시 로그인합니다. 개발용이며 운영에서는 404입니다. `POST /auth/mobile-login`은 쿠키 대신 body로 토큰을 돌려줍니다(모바일 앱용).
- **정리 작업**: 매일 04:00 생성 1주 지난 TempUser 삭제.

### user (`src/user/`)
- 계정 정보 조회/수정/탈퇴, 휴대전화 번호 변경(문자 인증), 내 교회 가입 신청 조회/취소, 교회 탈퇴.
- `UserGuard`가 `req.user`를 채우고 `@User()`로 꺼냅니다.
- 번호 변경 인증(`verifyMobilePhone`)은 시도 횟수 기록을 보존하기 위해 `ConflictException`일 때도 commit 하는 수동 트랜잭션을 씁니다.

### mobile-verification (`src/mobile-verification/`)
- 컨트롤러 없음. 로그인 이후 문자 인증(`UPDATE_MOBILE_PHONE`, `DELETE_CHURCH`)의 코드 생성·검증·정리를 담당하는 공용 도메인. 하루 5회, 6자리, 5분 만료. 발송은 호출 측이 담당합니다.

### my-page (`src/my-page/`)
- `GET /me` 하나. `UserDomainService.findUserById` 결과를 래핑합니다.

## 2. 교회 · 가입 · 권한 · 구독

### churches (`src/churches/`)
- **교회 생성** (`createChurch`): `user.role === NONE` 확인 → 무료체험 구독(`PENDING`) 조회 → 교회 생성 → 구독 `ACTIVE` → owner 본인의 `Member` 자동 생성 → `ChurchUser(OWNER)` 생성 → `User.role = OWNER`. **구독이 교회보다 먼저** 존재해야 합니다.
- `joinCode`는 혼동 문자를 뺀 32자 charset으로 6자리 생성.
- owner 양도: 새 owner는 `MANAGER`여야 하고 기존 owner는 `MANAGER`로 강등.
- 교회 삭제: 문자 인증(`DELETE_CHURCH`) 확인 → 전 ChurchUser 탈퇴 → 구독 `PENDING` 복귀 → soft delete(`joinCode = null`). 3개월 후 크론이 hard delete. `DELETE /churches/:churchId`는 본문이 주석 처리되어 no-op입니다.
- `trial-churches.service.ts`(체험 교회 + 더미 데이터)는 엔드포인트가 주석 처리되어 미사용.
- 교회 정보 수정 시 `church.updated` 알림을 모든 관리자에게 발행.

### church-join (`src/church-join/`)
- `role === NONE`인 사용자가 `joinCode`로 교회를 검색해 가입 신청(`PENDING`). `ChurchJoinStat`으로 일 5회 제한.
- 승인(`approve`): 신청자 role 확인 → `APPROVED` → `linkMemberId` 교인과 연결(이미 연결된 교인이면 409) → `ChurchUser` 생성 → `User.role = MANAGER` → 환영 알림톡 발송. DTO 제약상 부여 가능한 역할은 현재 `MANAGER`뿐입니다.
- 승인/거절 권한은 `DomainType.PERMISSION` 유닛으로 통제됩니다.

### church-user (`src/church-user/`)
- User–Church–Member 조인 엔티티 관리. 실제 경로는 `/churches/:churchId/church-users`. 연결 교인 변경, 탈퇴 처리(`leftAt` 세팅 + `User.role = NONE`). 역할 변경 등은 주석 처리.

### manager (`src/manager/`)
- 별도 엔티티 없이 `ChurchUser(role ∈ OWNER, MANAGER)`를 "관리자"로 다룹니다. 권한 활성 토글(교인 미연결이면 409), 템플릿 부여/해제(`memberCount` 증감), 권한 범위(그룹) 수정(`isAllGroups` 또는 개별 그룹 diff). OWNER는 범위 제한 불가.
- 모든 변경 후 `manager-${userId}` 캐시 삭제, 당사자와 owner에게 `manager.permission.updated` 알림.
- `findManagerForPermissionCheck`: `leftAt IS NULL`, `isPermissionActive`, `member` 연결을 모두 만족해야 통과(가드가 사용).

### permission (`src/permission/`)
- 구조·가드 동작은 [architecture.md §4](./architecture.md#4-인증--인가-파이프라인) 참고.
- 템플릿 CRUD, 샘플 템플릿 2종(교육/심방 관리자) 생성, 템플릿 보유 관리자 조회. 보유 관리자가 있으면 삭제 불가. 수정 시 영향받는 관리자 캐시 일괄 무효화 + `permission.template.updated` 알림(변경 없으면 생략).
- `PermissionUnitSeederService`가 부팅 시 `DomainType × DomainAction` 전 조합을 upsert.

### subscription (`src/subscription/`)
- 상태: `pending`(교회 미생성) → `active`(교회 생성) → `canceled`(기간 만료까지 active와 동일) → `expired`.
- 플랜: `freeTrial(0원, 500명)`, `basic 49,000`, `standard 79,000`, `plus 129,000`, `premium 199,000`, `enterprise`. 연간은 10% 할인.
- **실사용 흐름은 `POST /subscribe/trial` 뿐입니다.** `role === NONE`, 대기 중 가입 신청 없음, `hasUsedFreeTrial === false`를 요구하고 `currentPeriodEnd = +100년`, `maxMembers = 500`으로 생성합니다.
- 유료 구독/복구/재시도/업다운그레이드/취소는 모두 `GoneException`. `PgService`는 목 응답만 반환(실제 PG 호출 없음). 자동 결제·만료 크론은 주석 처리.
- `SubscriptionGuard`는 모든 쓰기 가드에 삽입되어 구독 없음/`EXPIRED`/기간 만료/결제 실패 시 403.

### order, payment-method (`src/order/`, `src/payment-method/`)
- `order`: 결제 이력 커서 조회, 샘플 50건 생성. `DELETE /order/:orderId`는 핸들러 본문이 비어 있습니다.
- `payment-method`: 사용자당 카드 1개. 빌키 등록/재발급/폐기를 나이스페이 규격(`EncData`: cardNo, expYear, expMonth, idNo, cardPw)으로 모델링했지만 `PgService.registerBillKey(dto, true)`로 항상 목 동작합니다.

## 3. 교인 · 조직 · 이력

### members (`src/members/`)
- **등록** (`createMember`): 교회 `memberCount` 증가 → KST→UTC → `birthdayMMDD` 파생 → 교회의 모든 예배에 `WorshipEnrollment` 생성 → `familyMemberId + relation`이 있으면 가족 그래프 병합. 이름+전화번호 중복 검사는 주석 처리(TODO TASK_12 반영).
- **대량 등록** (`POST /bulk`): 한글 키 DTO(`이름`, `휴대전화번호`, `등록일자`, `생년월일`, `음력`, `윤달`, `성별`, `주소`, `직업`, `학교`, `결혼여부`, `차량번호`)를 매핑해 `chunk: 100`으로 저장. `maxMembers` 초과 시 409. 단건 경로와 달리 트랜잭션·`memberCount` 증가·예배 등록이 없습니다.
- **삭제**: 앱 계정과 연결된 교인은 삭제 불가 → soft delete → 가족관계 전체 soft delete → `memberCount` 감소 → `member.deleted` 이벤트(예배/교육 정리는 이벤트 핸들러가 담당).
- **목록 v2** (`GET /v2`, `dto/list/get-member-list.dto.ts`): 커서 페이지네이션, `sortBy`(14종), `displayColumns`, `groupId`(하위 그룹까지 전개, `NaN`이면 미배정), `officerIds`, `marriageStatuses`, `baptismStatuses`, 생일/등록일 범위, `search`(2글자 이상).
- **권한 마스킹** (`service/member-filter.service.ts`, 토큰 `IMEMBER_FILTER_SERVICE`): 요청자의 `permissionScopes`를 그룹 트리로 전개해 범위 밖 교인의 필드를 `'CONCEALED'`로 덮습니다. 9개 모듈이 각자 provider로 등록해 사용합니다.
- 목록 계열 GET 4개는 도메인 가드 없이 `AccessTokenGuard + ChurchManagerGuard`만 적용됩니다.

### family-relation (`src/family-relation/`)
- 경로 `/churches/:churchId/members/:memberId/family`. 관계는 **양방향 2행**으로 저장합니다.
- `POST` 경로(`createFamilyRelation`): 중복 검사 후 `me→family` 생성, 역방향이 없을 때만 `getCounterRelation`으로 역관계 생성.
- 교인 등록 경로(`fetchAndCreateFamilyRelations`): 나의 가족 집합 × 상대의 가족 집합 **전체 조합**을 양방향으로 생성(직접 지정한 쌍 외에는 `'가족 관계'`).
- 역관계 규칙(`family-relation.rules.ts`): 중립 관계(brother, sister, sibling, relative, family)는 그대로, 성별 기반 관계는 **나의 성별**로 결정(예: 상대를 father로 지정 → 내가 남자면 son). 매핑에 없으면 `family`로 폴백.
- 수정/삭제는 단방향 1행만 처리합니다.

### management (`src/management/`) — groups / officers / ministries
- 공통 prefix `/churches/:churchId/management`. 제약: 그룹·사역그룹·직분 100개, 사역 30개, 깊이 5.
- **groups**: 계층형. `parentGroupId` 관계와 `childGroupIds[]` 배열을 함께 갱신(`array_append/remove`). 그룹장 변경은 `Member.groupRole`과 `Group.leaderMemberId`를 동기화하고 `GroupDetailHistory(LEADER)`를 시작/종료. 하위 그룹이나 교인이 있으면 삭제 불가. `getAllGroups` 결과를 3분 캐시(권한 범위 전개 핫패스).
  - 교인 추가(`group-members.service.ts addMembersToGroup`): 같은 그룹이면 충돌 목록 예외 → 기존 그룹 이력을 `startDate` 당일 23:59:59로 종료(스냅샷 `상위__하위`) → 새 그룹 배정 → 새 이력 시작.
  - `deprecated/`는 그룹 역할을 별도 엔티티로 두던 구현으로 전 파일 블록 주석, 라우팅·엔티티 등록 없음.
- **officers**: 플랫. 교인은 직분 1개. 배정 시 기존 직분 이력을 종료(FK를 끊고 `officerSnapShot`에 이름 저장)하고 새 이력 시작.
- **ministries**: `MinistryGroup(계층)` → `Ministry(리프)`. 교인은 사역그룹 N개, 사역은 사역그룹당 1개로 운용. `Member.ministryGroupRole`은 단일 컬럼이라 어느 그룹에서든 리더면 `LEADER`이며, 강등 시 다른 그룹 리더 여부를 확인합니다. 사역그룹 교인 추가 시 `ministryId`를 함께 넘기면 사역 이력을 사역그룹 이력의 자식으로 생성합니다. 사역 직접 배정(`ministry-member.service.ts`)만 날짜를 DTO가 아닌 오늘로 고정합니다.

### member-history (`src/member-history/`)
- prefix `/churches/:churchId/members/:memberId/histories/{officers,groups,ministry-groups,educations}`. 조회/수정/삭제만 제공하며 생성은 management 모듈의 배정 로직이 담당합니다.
- `history-date.utils.ts`: 시작일은 `startOfDay`, 종료일은 `endOfDay`(KST). 미래 날짜와 `start > end`는 400.
- 상세 이력(리더 역할, 사역)은 부모 이력의 `startDate`보다 앞설 수 없습니다.
- education-history는 `EducationEnrollment`를 읽기 전용으로 노출하는 어댑터입니다.

### request-info (`src/request-info/`)
- 교회가 새신자에게 "새가족카드 작성" 링크를 SMS로 보내고, 수신자가 이름+전화번호로 본인 검증 후 정보를 제출하면 `Member`를 갱신합니다.
- 생성 시 이름+번호로 기존 교인을 찾거나 새로 만들고(`guidedById`, 가족 지정 가능), 하루 20회/재요청 3회/만료 1일/검증 5회 제한. 만료·검증 초과 시 레코드를 즉시 삭제(lazy). 링크는 `{PROTOCOL}://{CLIENT_HOST}:{CLIENT_PORT}/church/{churchId}/request/{requestInfoId}`.
- 컨트롤러 전체에 인증 가드가 없습니다(비로그인 수신자용이지만 목록/삭제도 포함).

## 4. 교육 · 예배 · 심방 · 업무

### educations (`src/educations/`)
- 계층: `Education → Term(기수) → Session(회차) → SessionAttendance`, 기수 단위 `Enrollment`. 상한: 기수 50, 회차 50.
- 회차 생성 시 기수의 전 수강생 출석 레코드를 자동 생성하고, 수강 등록 시 기존 회차 전부에 출석 레코드를 생성합니다. `POST .../sync-attendance`가 누락분을 보정합니다.
- 회차 `status → done`이면 기수 `completedSessionsCount` 증가. 수료 처리(`incomplete → completed`)는 기수와 교육의 완료 카운터를 함께 증감.
- 출석: 일괄 출석은 미체크 건만, 개별 변경은 `none`으로 되돌리기 금지, present↔absent 전환 시 카운터 보정.
- 기수/회차 생성·수정 시 `receiverIds`로 `EducationReport` 생성, 담당자·보고자·상태 변경마다 `education.term.*` / `education.session.*` 알림 발행.
- `member.deleted` 수신 시 수강 삭제(실패하면 지수 백오프로 최대 5회 재발행).

### worship (`src/worship/`)
- 예배는 요일(`worshipDay`) + 대상 그룹(0개면 전체)으로 정의. 생성 시 교회 전체 교인으로 `WorshipEnrollment`를 만들고, 교인 등록 시에도 자동 추가됩니다.
- **세션은 lazy 생성**: `POST .../sessions`(`getOrPostSessionByDate`)가 날짜(미지정 시 최근 예배일)로 세션을 찾고 없으면 생성하며, 그때만 `registeredAt <= sessionDate`인 등록 교인의 출석 레코드를 만듭니다. 미래 날짜와 요일 불일치는 409.
- 조회 권한 축소: 예배 대상 그룹 ∩ 요청자 권한 범위(`utils/worship-utils.ts getIntersection`). 교집합이 비면 예외 대신 빈 결과. `WorshipGroupFilterGuard`, `WorshipScopeGuard`, `WorshipAttendanceWriteScopeGuard`가 `req.worshipGroupIds`, `req.permissionScopeIds` 등을 채웁니다.
- 출석 체크는 `Enrollment.presentCount/absentCount`를 보정. 통계·저출석 조회 제공. 매일 10:00 크론이 다음날 예배를 관리자에게 알림(세션 생성 아님).
- `member.deleted` 수신 시 해당 교인의 출석·등록 삭제.

### visitation (`src/visitation/`)
- `VisitationMeta`(일정·상태·방식·담당자·대상 교인 M:N) + `VisitationDetail`(내용·기도제목, 메타당 1건). 대상이 2명 이상이면 `GROUP`.
- 생성 시 대상 교인이 요청자 권한 범위 안인지 검증(`VisitationScopeGuard` + 서비스). `receiverIds`로 `VisitationReport` 생성. 상태·대상·담당자·데이터 변경과 삭제 시 `visitation.*` 알림.

### task (`src/task/`)
- 상위/하위 업무(자기참조, 하위 최대 10개), 담당자 선택적, 상태 4종. `receiverIds`로 `TaskReport` 생성. 담당자가 있을 때만 생성 알림.

### report (`src/report/`)
- 보고 레코드는 각 도메인이 생성하고, 이 모듈은 수신자 관점의 조회/읽음/확인/삭제만 제공합니다. 경로 `me/reports/{tasks,visitations,education-session,education-term}`, 가드 `AccessTokenGuard + ChurchUserGuard`.
- 단건 조회 시 `isRead = true` 자동 저장. 수신자당 최대 30명, 이미 보고 대상이면 실패 목록을 담은 `AddConflictExceptionV2`.

## 5. 대시보드 · 캘린더 · 알림 · 기타

### home (`src/home/`)
- 자체 엔티티 없이 도메인 모듈 12개를 읽기 전용으로 조합합니다. 신규 교인 추이(주간 4주/월간 6개월), 내 담당 일정 통합(4종 병렬 조회 후 `endDate` 정렬), 상태별 카운트, 내 보고 목록(STI 통합 페이징), 예배 저출석 교인. `from/to`는 둘 다 있거나 둘 다 없어야 합니다.

### calendar (`src/calendar/`)
- 교회 행사 CRUD, 기간 내 생일자(양력/음력 동시 지원: `MembersDomainService.findBirthdayMembers`가 `korean-lunar-calendar`로 구간을 변환해 `birthdayMMDD`와 비교, 연말연초 걸침 처리), 기간 내 교육 회차(`EducationReadGuard` 재사용). `POST /birthday-migration`은 `birth`에서 `birthdayMMDD`를 백필합니다.

### notification (`src/notification/`)
- 경로 `me/notification`. 커서 기반 목록(unread 필터), 미읽음 수, 단건/전체 읽음. 알림은 `expiresAt = +2주`, 수신자 중복 제거 후 1000건 단위 벌크 insert, 매일 00:00 2주 지난 알림 삭제.
- 수신 이벤트 35종은 [architecture.md §7](./architecture.md#7-스케줄러와-이벤트) 참고. `DELETE /me/notification/test-cleanup`은 가드가 없습니다.

### dummy-data (`src/dummy-data/`)
- `POST /dummy/:churchId/members`가 더미 교인 20명을 생성합니다. 가드가 전혀 없습니다.

### app (`src/app.controller.ts`, `src/app.service.ts`)
- `GET /` 헬스체크, `GET /error/*` 프런트 에러 처리 테스트용 스텁 5개. `onApplicationBootstrap`에서 권한 유닛 시딩.
