# API 엔드포인트

> 문서 안의 파일 경로(`src/...`)는 모두 `backend/` 디렉터리 기준입니다.

라우트 데코레이터 기준 약 280개 중 실제 동작하는 엔드포인트를 정리했습니다. Swagger UI는 `/rhjPSm53yBnIM33h`에서 확인할 수 있습니다.

가드 표기: **AT** = `AccessTokenGuard`, **CM** = `ChurchManagerGuard`, **CO** = `ChurchOwnerGuard`, **CU** = `ChurchUserGuard`, **U** = `UserGuard`, **Sub** = `SubscriptionGuard`, **R/W(도메인)** = `createDomainGuard(도메인, READ|WRITE)`. `XxxReadGuard` = AT+CM+R, `XxxWriteGuard` = AT+CM+Sub+W (모듈별 예외는 [architecture.md](./architecture.md#4-인증--인가-파이프라인) 참고). **Tx** = `TransactionInterceptor`. 표시가 없으면 가드 없음.

## 인증 · 계정

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET | `/` | 헬스체크 `{status, timestamp}` | |
| GET | `/error/{not-found,bad-request,unauthorized,forbidden,internal-server}` | 에러 응답 테스트 스텁 | |
| GET | `/auth/login/{google,naver,kakao}` | OAuth 진입 | passport |
| GET | `/auth/login/{google,naver,kakao}/redirect` | OAuth 콜백 → 쿠키 세팅 후 리다이렉트 | passport, Tx |
| POST | `/auth/test/sign-in` | 테스트 로그인(`provider`, `providerId`, `loginOption`, 운영에서는 404) | Tx |
| POST | `/auth/mobile-login` | 모바일용 로그인(소셜 토큰을 제공사에 확인 후 토큰 body 반환) | Tx |
| GET | `/auth/cookie-test` | 요청 쿠키 반환(디버그) | |
| GET | `/auth/temporal-token` | temporal 토큰 유효 여부 | Temporal |
| POST | `/auth/verification/request` | 가입 인증번호 SMS 요청 | Temporal, Tx |
| POST | `/auth/verification/verify` | 인증번호 검증 | Temporal |
| POST | `/auth/sign-in` | TempUser → User 전환(회원가입) | Temporal, Tx |
| POST | `/auth/token/rotate` | access 토큰 재발급 | Refresh |
| POST | `/auth/logout` | 토큰 쿠키 삭제 | |
| GET | `/users` | 내 계정(churchUser 포함) | AT |
| PATCH | `/users` | 계정 정보 수정 | AT, U |
| DELETE | `/users` | 회원 탈퇴(회원 행 완전 삭제, 교회 소유자는 409) | AT, U, Tx |
| POST | `/users/verification/request` | 번호 변경 인증 요청 | AT, U, Tx |
| POST | `/users/verification/verify` | 번호 변경 확정 | AT, U |
| GET | `/users/church/join-request` | 내 가입 신청 목록 | AT |
| GET | `/users/church/join-request/pending` | 대기 중 가입 신청 | AT |
| PATCH | `/users/church/join-request/cancel` | 가입 신청 취소 | AT |
| PATCH | `/users/church/leave` | 교회 탈퇴 | AT, U, Tx |
| GET | `/me` | 내 정보 | AT |

## 알림 · 보고 (개인 영역)

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET | `/me/notification` | 알림 목록(커서, unread 필터) | AT, CU |
| GET | `/me/notification/unread` | 미읽음 개수 | AT, CU |
| PATCH | `/me/notification/read-all` | 전체 읽음 | AT, CU |
| PATCH | `/me/notification/:notificationId/read` | 단건 읽음 | AT, CU |
| POST | `/me/notification/test`, `/test-worship` | 더미 알림 생성 | AT, CU |
| DELETE | `/me/notification/test-cleanup` | 만료 알림 정리 수동 실행 | |
| GET | `/me/reports/{tasks,visitations,education-session,education-term}` | 내가 수신자인 보고 목록 | AT, CU |
| GET | `/me/reports/{…}/:reportId` | 보고 단건(조회 시 읽음 처리) | AT, CU, Tx |
| PATCH | `/me/reports/{…}/:reportId` | `isRead`/`isConfirmed` 수정 | AT, CU |
| DELETE | `/me/reports/{…}/:reportId` | 보고 삭제 | AT, CU |

## 구독 · 결제

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET | `/subscribe/current` | 현재 구독(EXPIRED 제외) | AT, U |
| POST | `/subscribe/trial` | 무료 체험 시작 | AT, U, Tx |
| POST/PATCH/DELETE | `/subscribe/{subscribe,restore,retry,upgrade,downgrade,cancel,expire}` | 유료 구독 계열 — 모두 `GoneException` | |
| DELETE | `/subscribe/cleanup/manual/expired-trials` | 만료 체험 정리(운영에서는 404) | |
| GET | `/order` | 결제 이력(커서) | AT, U |
| POST | `/order/sample` | 샘플 주문 50건 | AT, U |
| DELETE | `/order/:orderId` | (핸들러 본문 없음) | AT, U |
| GET / POST / PATCH / DELETE | `/payment` | 결제 수단 조회/등록/재발급/삭제(목 PG) | AT, U, Tx |

## 교회

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET | `/churches` | 전체 교회 목록(운영에서는 404) | |
| POST | `/churches` | 교회 생성(무료체험 구독 선행 필요) | AT, U, Tx |
| GET | `/churches/:churchId` | 교회 조회 | AT, CM |
| PATCH | `/churches/:churchId` | 교회 정보 수정 | AT, U, CO, Sub |
| DELETE | `/churches/:churchId` | (no-op) | AT, U, CO, Sub |
| GET | `/churches/:churchId/subscription` | 교회 구독 조회 | AT, CO |
| PATCH | `/churches/:churchId/join-code` | 가입 코드 변경 | AT, U, CO, Sub |
| PATCH | `/churches/:churchId/owner` | owner 양도 | AT, U, CO, Sub |
| PATCH | `/churches/:churchId/refresh-member-count` | 교인 수 재집계 | AT, U, CO, Sub |
| POST | `/churches/:churchId/delete/phone-verification/requests` | 교회 삭제 문자 인증 요청 | AT, U, CO, Sub |
| DELETE | `/churches/:churchId/delete/phone-verification/confirm` | 인증 확인 후 교회 삭제 | AT, U, CO, Sub |
| GET | `/churches/join/search?joinCode=` | 가입 코드로 교회 검색 | AT |
| POST | `/churches/join` | 가입 신청 | AT, Tx |
| GET | `/churches/:churchId/join` | 가입 신청 목록 | R(permission) |
| GET | `/churches/:churchId/join/recommend-link-member` | 연결 추천 교인 | W(permission) |
| PATCH | `/churches/:churchId/join/:joinId/{approve,reject}` | 승인 / 거절 | W(permission), Tx(approve) |
| DELETE | `/churches/:churchId/join/:joinId` | 처리된 신청 삭제 | W(permission) |
| GET | `/churches/:churchId/join/stats` | 최근 7일 과다 요청자 | |
| GET | `/churches/:churchId/church-users[/:churchUserId]` | 가입 계정 목록/단건 | R(permission) |
| PATCH | `/churches/:churchId/church-users/:churchUserId/change-member` | 연결 교인 변경 | W(permission) |
| PATCH | `/churches/:churchId/church-users/:churchUserId/leave-church` | 탈퇴 처리 | W(permission), Tx |
| GET | `/churches/:churchId/managers[/:churchUserId]` | 관리자 목록/단건 | R(permission) |
| PATCH | `/churches/:churchId/managers/:churchUserId/toggle-permission-activity` | 권한 활성 토글 | W(permission), Tx |
| PATCH | `/churches/:churchId/managers/:churchUserId/{assign,unassign}-permission-template` | 템플릿 부여/해제 | W(permission), Tx |
| PATCH | `/churches/:churchId/managers/:churchUserId/permission-scope` | 권한 범위 수정 | W(permission), Tx |
| GET | `/churches/:churchId/permissions/units?domain=` | 권한 유닛 목록 | AT, CM |
| GET / POST | `/churches/:churchId/permissions/templates` | 템플릿 목록 / 생성 | R / W(permission) |
| POST | `/churches/:churchId/permissions/templates/sample` | 샘플 템플릿 2종 | W(permission), Tx |
| GET / PATCH / DELETE | `/churches/:churchId/permissions/templates/:templateId` | 템플릿 단건/수정/삭제 | R / W(permission) |
| GET | `/churches/:churchId/permissions/templates/:templateId/managers` | 템플릿 보유 관리자 | R(permission) |
| POST | `/churches/:churchId/request` | 정보 요청 생성 + SMS(`?isTest`) | Tx |
| GET | `/churches/:churchId/request` | 정보 요청 목록 | |
| DELETE | `/churches/:churchId/request/:requestInfoId` | 요청 삭제 | |
| POST | `/churches/:churchId/request/:requestInfoId/validation` | 이름+번호 본인 검증 | |
| POST | `/churches/:churchId/request/:requestInfoId/submit` | 교인 정보 제출 | Tx |

## 교인 · 가족 · 이력

기본 prefix `/churches/:churchId/members`.

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET | `/`, `/v2`, `/simple`, `/simple/v2` | 교인 목록(레거시 / 커서 v2 / 간단) | AT, CM |
| POST | `/` | 교인 등록 | W(member), Tx |
| POST | `/bulk` | 대량 등록(한글 키 DTO) | W(member) |
| GET | `/:memberId` | 교인 상세 | R(member) |
| PATCH | `/:memberId` | 교인 수정 | W(member)+Scope |
| DELETE | `/:memberId` | 교인 soft delete | W(member)+Scope, Tx |
| GET | `/:memberId/worship/{available,statistics,attendances}` | 대상 예배 / 출석률 / 최근 출석 | R(member) |
| GET / POST | `/:memberId/family` | 가족 목록 / 등록 | R / W(member), Tx |
| PATCH / DELETE | `/:memberId/family/:familyMemberId` | 관계명 수정 / 삭제 | W(member) |
| GET | `/:memberId/histories/officers` | 직분 이력 | R(member) |
| PATCH / DELETE | `/:memberId/histories/officers/:id` | 이력 수정/삭제 | W(member) |
| GET | `/:memberId/histories/groups` | 그룹 이력 | R(member) |
| PATCH / DELETE | `/:memberId/histories/groups/:id` | 이력 수정/삭제 | W(member) |
| GET / PATCH / DELETE | `/:memberId/histories/groups:groupHistoryId/details[/:id]` | 그룹 역할 상세 이력(경로 슬래시 누락 상태) | R / W(member) |
| GET | `/:memberId/histories/ministry-groups[/current]` | 사역그룹 이력 / 현재 이력 | R(member) |
| PATCH / DELETE | `/:memberId/histories/ministry-groups/:id` | 이력 수정/삭제 | W(member) |
| GET / PATCH / DELETE | `/:memberId/histories/ministry-groups/:id/details[/:detailId]` | 사역·역할 상세 이력 | R / W(member) |
| GET | `/:memberId/histories/educations` | 교육 이력 | R(member) |

## 조직 관리

기본 prefix `/churches/:churchId/management`.

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET / POST | `/groups` | 그룹 목록 / 생성 | AT,CM / W(management), Tx |
| GET | `/groups/unassigned-member` | 그룹 미배정 교인 | AT, CM |
| PATCH | `/groups/refresh-count` | 그룹 수 재집계 | W(management), Tx |
| GET / DELETE | `/groups/:groupId` | 단건 / 삭제 | AT,CM / W(management), Tx |
| PATCH | `/groups/:groupId/{leader,name,structure}` | 그룹장 / 이름 / 상위·순서 변경 | W(management), Tx |
| GET / PATCH / DELETE | `/groups/:groupId/members` | 소속 교인 조회 / 추가 / 제거 | AT,CM / W(management), Tx |
| PATCH | `/groups/:groupId/members/refresh-count` | 그룹 교인 수 재집계 | W(management) |
| GET | `/groups/all`, `/officers/all`, `/ministry-groups/all` | 그룹 / 직분 / 사역그룹 전체 조회 | AT,CM |
| GET / POST | `/officers` | 직분 목록 / 생성 | R / W(management), Tx |
| GET | `/officers/unassigned-member` | 직분 없는 교인 | AT, CM |
| PATCH | `/officers/refresh-count` | 재집계 | W(management), Tx |
| DELETE | `/officers/:officerId` | 삭제 | W(management), Tx |
| PATCH | `/officers/:officerId/{name,structure}` | 이름 / 순서 | W(management), Tx |
| GET / PATCH / DELETE | `/officers/:officerId/members` | 직분 교인 조회 / 추가 / 제거 | AT,CM / W(management, MINISTRY 이름으로 검사), Tx |
| GET / POST | `/ministry-groups` | 사역그룹 목록 / 생성 | R / W(management), Tx |
| GET | `/ministry-groups/unassigned-member` | 미배정 교인 | AT, CM |
| PATCH | `/ministry-groups/refresh-count` | 재집계 | W(management), Tx |
| GET / DELETE | `/ministry-groups/:id` | 단건 / 삭제 | AT,CM / W(management), Tx |
| PATCH | `/ministry-groups/:id/{name,structure}` | 이름 / 계층·순서 | W(management), Tx |
| PATCH | `/ministry-groups/:id/leader` | 사역그룹장 변경 | **없음**, Tx |
| GET | `/ministry-groups/:id/member-search` | 배정용 교인 검색 | AT, CM |
| GET / PATCH / DELETE | `/ministry-groups/:id/members` | 교인 목록 / 추가(+사역 지정) / 제거 | AT,CM / W(management), Tx |
| GET / POST | `/ministry-groups/:id/ministries` | 사역 목록 / 생성 | R / W(management), Tx |
| PATCH | `/ministry-groups/:id/ministries/refresh-count` | 재집계 | W(management), Tx |
| PATCH / DELETE | `/ministry-groups/:id/ministries/:ministryId` | 수정 / 삭제 | W(management), Tx |
| PATCH | `/ministry-groups/:id/ministries/:ministryId/refresh-members-count` | 사역 교인 수 재집계 | W(management) |
| PATCH / DELETE | `/ministry-groups/:id/ministries/:ministryId/members` | 사역 부여 / 해제 | W(management), Tx |

## 교육

기본 prefix `/churches/:churchId/educations`.

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET / POST | `/` | 교육 목록 / 생성 | R / W(education), Tx |
| GET | `/in-progress` | 진행 중 기수 | R(education) |
| PATCH | `/refresh-count` | 재집계 | W(education), Tx |
| GET / PATCH / DELETE | `/:educationId` | 단건 / 수정 / 삭제 | R / W(education), Tx |
| GET / POST | `/:educationId/terms` | 기수 목록 / 생성 | R / W(education), Tx |
| GET / PATCH / DELETE | `/:educationId/terms/:termId` | 기수 단건 / 수정 / 삭제 | R / W(education), Tx |
| POST | `/:educationId/terms/:termId/sync-attendance` | 누락 출석 레코드 동기화 | W(education), Tx |
| PATCH | `/:educationId/terms/:termId/{add,delete}-receivers` | 기수 보고자 추가/삭제 | W(education), Tx |
| GET / POST | `/:educationId/terms/:termId/sessions` | 회차 목록 / 생성 | R / W(education), Tx |
| GET / PATCH / DELETE | `/…/sessions/:sessionId` | 회차 단건 / 수정 / 삭제 | R / W(education), Tx |
| PATCH | `/…/sessions/:sessionId/{add,delete}-receivers` | 회차 보고자 | W(education), Tx |
| GET | `/…/sessions/:sessionId/attendance` | 출석 목록 | R(education) |
| PATCH | `/…/sessions/:sessionId/attendance/all-attended` | 일괄 출석 | W(education), Tx |
| PATCH | `/…/sessions/:sessionId/attendance/:attendanceId/{attendance,note}` | 개별 출석 / 특이사항 | W(education), Tx |
| GET / POST | `/:educationId/terms/:termId/enrollments` | 수강생 목록 / 등록 | R / W(education), Tx |
| GET | `/…/enrollments/not-enrolled-members` | 미등록 교인 | AT, CM |
| PATCH / DELETE | `/…/enrollments/:enrollmentId` | 수료 상태 / 삭제 | W(education), Tx |

## 예배

기본 prefix `/churches/:churchId/worships`. 조회 계열은 `AT, CM, R(worshipAttendance), WorshipGroupFilterGuard, WorshipScopeGuard` 스택.

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET / POST | `/` | 예배 목록(AT, CM) / 생성(W(worship), Tx) |
| PATCH | `/refresh-count` | 재집계 |
| GET / PATCH / DELETE | `/:worshipId` | 단건 / 수정 / 삭제 |
| GET | `/:worshipId/statistics` | 출석 통계(그룹 필터) |
| GET | `/:worshipId/sessions` | 세션 목록 |
| POST | `/:worshipId/sessions` | 날짜로 세션 조회, 없으면 생성 |
| GET | `/:worshipId/sessions/check-status` | 기간별 출석체크 완료 여부(최대 15주) |
| GET | `/:worshipId/sessions/:sessionId/statistics` | 세션 출석 통계 |
| PATCH / DELETE | `/:worshipId/sessions/:sessionId` | 세션 수정 / 삭제 |
| POST | `/:worshipId/sessions/{recent,manual}`, GET `/:sessionId` | `GoneException` |
| GET | `/:worshipId/enrollments` | 대상 교인 목록(+기간 출석) |
| POST | `/:worshipId/enrollments/refresh` | 대상 교인 새로고침 |
| GET | `/:worshipId/sessions/:sessionId/attendances/v2` | 출석 목록(`/` 는 Gone) |
| POST | `/…/attendances/refresh` | 누락 출석 레코드 생성 |
| PATCH | `/…/attendances/all-attended` | 범위 내 일괄 출석 |
| PATCH | `/…/attendances/:attendanceId` | 개별 출석(`WorshipAttendanceWriteScopeGuard`) |

## 심방 · 업무 · 캘린더 · 홈

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET / POST | `/churches/:churchId/visitations` | 심방 목록 / 생성 | R / W(visitation)+Scope, Tx |
| PATCH | `/churches/:churchId/visitations/refresh-count` | 재집계 | W(visitation) |
| GET / PATCH / DELETE | `/churches/:churchId/visitations/:visitationId` | 단건 / 수정 / 삭제 | R / W(visitation)+Scope, Tx |
| PATCH | `/churches/:churchId/visitations/:visitationId/{add,delete}-receivers` | 보고자 추가/삭제 | W(visitation), Tx |
| PATCH | `/churches/:churchId/visitations/:visitationId/details` | 심방 내용/기도 수정 | W(visitation), Tx |
| GET / POST | `/churches/:churchId/tasks` | 업무 목록 / 생성 | R / W(task), Tx |
| PATCH | `/churches/:churchId/tasks/refresh-count` | 재집계 | W(task) |
| GET / PATCH / DELETE | `/churches/:churchId/tasks/:taskId` | 단건 / 수정 / 삭제 | R / W(task), Tx |
| GET | `/churches/:churchId/tasks/:taskId/sub-tasks` | 하위 업무 | R(task) |
| PATCH | `/churches/:churchId/tasks/:taskId/{add,delete}-receivers` | 보고자 | W(task), Tx |
| GET / POST | `/churches/:churchId/calendar/events` | 행사 목록 / 생성 | AT, CM |
| GET / PATCH / DELETE | `/churches/:churchId/calendar/events/:eventId` | 행사 단건 / 수정 / 삭제 | AT, CM |
| GET | `/churches/:churchId/calendar/birthday` | 기간 내 생일자(양력·음력) | AT, CM |
| POST | `/churches/:churchId/calendar/birthday-migration` | `birthdayMMDD` 백필 | AT, CM |
| GET | `/churches/:churchId/calendar/educations[/:sessionId]` | 기간 내 교육 회차 | R(education) |
| GET | `/churches/:churchId/home/members/new/{summary,details}` | 신규 교인 추이 / 상세 | AT, CM |
| GET | `/churches/:churchId/home/schedules[/status]` | 내 담당 일정 / 상태별 카운트 | AT, CM |
| GET | `/churches/:churchId/home/reports` | 내가 수신자인 보고 | AT, CM |
| GET | `/churches/:churchId/home/worship-attendances` | 예배 저출석 교인 | AT, CM |
| POST | `/dummy/:churchId/members` | 더미 교인 20명 생성(운영에서는 404) | |

## 어드민 (서버 렌더링 화면)

`AdminGuard`는 어드민 전용 쿠키를 확인합니다. Swagger에는 나오지 않습니다.

| 메서드 | 경로 | 설명 | 가드 |
|---|---|---|---|
| GET | `/admin/login` | 로그인 화면(구글·네이버·카카오 OAuth) | |
| POST | `/admin/logout` | 로그아웃 | |
| GET | `/admin/churches[/:churchId]` | 교회 목록 / 상세 | AdminGuard |
| POST | `/admin/churches/:churchId/limit` | 교인 한도 변경 | AdminGuard |
| GET / POST | `/admin/churches/:churchId/owner` | 소유자 변경 화면 / 변경 | AdminGuard |
| GET | `/admin/users[/:userId]` | 회원 목록 / 상세 | AdminGuard |
