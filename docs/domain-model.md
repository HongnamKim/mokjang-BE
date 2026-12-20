# 도메인 모델

> 문서 안의 파일 경로(`src/...`)는 모두 `backend/` 디렉터리 기준입니다.

모든 엔티티는 `BaseModel`(`id`, `createdAt`, `updatedAt`, `deletedAt`)을 상속하며 soft delete 됩니다. 클래스명은 `*Model` 접미사를 쓰지만 아래 다이어그램에서는 생략했습니다.

## 1. 계정 · 교회 · 구독

```mermaid
erDiagram
    User ||--o| Church : "ownedChurch (ownerUserId)"
    User ||--o{ ChurchUser : "churchUser"
    User ||--o{ ChurchJoin : "joinRequest"
    User ||--o{ Subscription : ""
    User ||--o{ PaymentMethod : ""
    User ||--o{ Order : ""
    User ||--o{ MobileVerification : ""
    Church ||--o| Subscription : "subscriptionId"
    Church ||--o{ ChurchUser : ""
    Church ||--o{ ChurchJoin : ""
    ChurchUser ||--o| Member : "memberId (SET NULL)"
    ChurchUser }o--o| PermissionTemplate : "permissionTemplateId"
    ChurchUser ||--o{ PermissionScope : ""
    ChurchUser ||--o{ Notification : "CASCADE"
    PermissionScope }o--o| Group : "groupId | isAllGroups"
    Church ||--o{ PermissionTemplate : ""
    PermissionTemplate }o--o{ PermissionUnit : "JoinTable"
    TempUser {
        string provider
        string providerId
        string verificationCode
        bool isVerified
    }
    ChurchJoinStat {
        int userId
        date date
        int attempts
    }
```

| 엔티티 | 핵심 컬럼 | 비고 |
|---|---|---|
| `User` | `provider`, `providerId`, `name`, `mobilePhone`, `role: UserRole(owner/manager/member/none)`, `privacyPolicyAgreed`, `hasUsedFreeTrial` | OAuth 계정. `provider/providerId`는 응답에서 `@Exclude` |
| `TempUser` | OAuth 식별자 + 문자 인증 상태 | 가입 완료 시 `User`로 복사 후 삭제. 관계 없음 |
| `Church` | `name`, `joinCode`(unique 6자), `ownerUserId`, `subscriptionId`, `isFreeTrial`, 카운터 9종(`memberCount`, `groupCount`, ...), `dailyRequestAttempts` | 테넌트 루트 |
| `ChurchUser` | `churchId`, `userId`, `memberId`, `role: ChurchUserRole`, `permissionTemplateId`, `isPermissionActive`, `joinedAt`, `leftAt` | User ↔ Church ↔ Member 연결. 탈퇴는 `leftAt` |
| `ChurchJoin` | `churchId`, `userId`, `status: PENDING/APPROVED/REJECTED/CANCELED` | 가입 신청 |
| `ChurchJoinStat` | `@Unique(userId, date)`, `attempts` | 일 5회 가입 신청 제한 |
| `PermissionUnit` | `@Unique(domain, action)` | 전역 마스터(16개), 부팅 시 시딩 |
| `PermissionTemplate` | `churchId`, `title`, `description`, `memberCount`, M:N `permissionUnits` | 교회당 최대 50개 |
| `PermissionScope` | `churchUserId`, `isAllGroups`, `groupId` | DB CHECK: 둘 중 하나만 |
| `Subscription` | `status: pending/active/canceled/expired`, `currentPlan`, `billingCycle`, `currentPeriodStart/End`, `nextBillingDate`, `paymentSuccess`, `isFreeTrial`, `trialEndsAt`, `maxMembers` | 무료체험은 `currentPeriodEnd = +100년`, `maxMembers = 500` |
| `Order` | `orderId`, `goodsName`, `amount`, `success`, `orderedAt` | 결제 이력(현재 샘플 생성만) |
| `PaymentMethod` | `cardNo`, `cardName`, `bid`(빌키), `priority` | 나이스페이 규격 목 응답, 실제 연동 없음 |
| `MobileVerification` | `verificationType: DELETE_CHURCH/UPDATE_MOBILE_PHONE`, `verificationCode`, `attemptCount`, `expiresAt`, `isActive`, `isVerified` | 로그인 후 문자 인증 |
| `Notification` | `churchUserId`, `actorName`, `domain`, `action`, `domainTitle`, `payload(jsonb)`, `sourceInfo(jsonb)`, `isRead`, `expiresAt` | 인앱 알림, 2주 보관 |
| `RequestInfo` | `@Unique(churchId, name, mobilePhone)`, `memberId`(1:1), `requestInfoAttempts`, `validateAttempts`, `requestInfoExpiresAt`, `isValidated` | 새가족카드 SMS 요청 |

## 2. 교인과 조직

```mermaid
erDiagram
    Church ||--o{ Member : ""
    Church ||--o{ Group : ""
    Church ||--o{ Officer : ""
    Church ||--o{ MinistryGroup : ""
    Church ||--o{ Ministry : ""
    Member }o--o| Group : "groupId + groupRole"
    Member }o--o| Officer : "officerId"
    Member }o--o{ MinistryGroup : "JoinTable + ministryGroupRole"
    Member }o--o{ Ministry : "JoinTable"
    Member }o--o| Member : "guidedById"
    Member ||--o{ FamilyRelation : "meId"
    Member ||--o{ FamilyRelation : "familyMemberId"
    Member ||--o| RequestInfo : ""
    Group }o--o| Group : "parentGroupId (+ childGroupIds[])"
    Group ||--o| Member : "leaderMemberId"
    MinistryGroup }o--o| MinistryGroup : "parentMinistryGroupId"
    MinistryGroup ||--o{ Ministry : "ministryGroupId (NOT NULL)"
    MinistryGroup }o--o| Member : "leaderMemberId"
```

| 엔티티 | 핵심 컬럼 | 비고 |
|---|---|---|
| `Member` | `name`, `mobilePhone`, `registeredAt`, `birth`, `birthdayMMDD`, `isLunar`, `isLeafMonth`, `gender`, `baptism`, `marriage`, `address`, `occupation`, `school`, `vehicleNumber[]`, `groupId`, `groupRole`, `officerId`, `ministryGroupRole`, `guidedById` | 그룹 1개, 직분 1개, 사역그룹 N개. `groupRole`/`ministryGroupRole`은 리더 여부 캐시 컬럼 |
| `FamilyRelation` | `meId`, `familyMemberId`, `relation`(문자열, 기본 `'가족 관계'`) | **양방향 2행**으로 저장. 관계 타입은 `FamilyRelationConst` 상수(spouse, father, ... 20종) |
| `Group` | `name`, `order`, `parentGroupId`, `childGroupIds: int[]`, `membersCount`, `leaderMemberId` | 최대 깊이 5, 교회당 100개. 트리는 관계와 배열 컬럼으로 이중 관리 |
| `Officer` | `name`, `order`, `membersCount` | 플랫 |
| `MinistryGroup` | `name`, `order`, `parentMinistryGroupId`, `childMinistryGroupIds[]`, `membersCount`, `ministriesCount`, `leaderMemberId` | 계층형, 교회당 100개 |
| `Ministry` | `name`, `ministryGroupId`, `membersCount` | 리프, 교회당 30개 |

주요 enum: `Gender(male/female)`, `Baptism(baptized/immersionBaptism/infantBaptism/confirmation/catechumenate/none)`, `Marriage(married/single)`, `GroupRole(leader/member/none)`.

## 3. 교인 이력 (member-history)

```mermaid
erDiagram
    Member ||--o{ OfficerHistory : ""
    Member ||--o{ GroupHistory : ""
    Member ||--o{ MinistryGroupHistory : ""
    GroupHistory ||--o{ GroupDetailHistory : "role 기간"
    MinistryGroupHistory ||--o{ MinistryGroupDetailHistory : "STI: type = ministry | role"
    OfficerHistory }o--o| Officer : "officerId (종료 시 NULL + officerSnapShot)"
    GroupHistory }o--o| Group : "groupId (종료 시 NULL + groupSnapShot)"
    MinistryGroupHistory }o--o| MinistryGroup : "ministryGroupId"
```

- 모든 이력은 `startDate`(00:00:00 KST)와 `endDate`(23:59:59 KST 또는 null=현재)로 기간을 표현합니다. 배정 변경 시 **같은 날짜 문자열**에서 새 이력의 시작일과 이전 이력의 종료일을 파생합니다(`src/member-history/history-date.utils.ts`).
- 종료된 이력은 FK를 끊고 이름 스냅샷(`officerSnapShot`, `groupSnapShot` — 계층은 `__` 구분)을 남겨 조직이 삭제·개명돼도 보존됩니다.
- 사역 이력은 STI로 `MinistryGroupDetailHistory` 한 테이블에 `MinistryHistory(ministryId, ministrySnapShot)`와 `MinistryGroupRoleHistory(role)`가 함께 저장됩니다.
- 교육 이력은 별도 엔티티 없이 `EducationEnrollment`를 읽기 전용으로 노출합니다.

## 4. 교육 · 예배 · 심방 · 업무 · 보고

```mermaid
erDiagram
    Church ||--o{ Education : ""
    Education ||--o{ EducationTerm : "termsCount"
    EducationTerm ||--o{ EducationSession : "sessionsCount"
    EducationTerm ||--o{ EducationEnrollment : "enrollmentsCount"
    EducationSession ||--o{ SessionAttendance : ""
    EducationEnrollment ||--o{ SessionAttendance : ""
    Member ||--o{ EducationEnrollment : ""
    Member ||--o{ EducationTerm : "inChargeId"
    Member ||--o{ EducationSession : "inChargeId"

    Church ||--o{ Worship : "worshipCount"
    Worship ||--o{ WorshipTargetGroup : "0개면 전체 대상"
    WorshipTargetGroup }o--|| Group : ""
    Worship ||--o{ WorshipEnrollment : ""
    Worship ||--o{ WorshipSession : "sessionDate"
    WorshipEnrollment }o--|| Member : ""
    WorshipSession ||--o{ WorshipAttendance : ""
    WorshipEnrollment ||--o{ WorshipAttendance : ""

    Church ||--o{ VisitationMeta : ""
    VisitationMeta }o--o{ Member : "JoinTable members"
    VisitationMeta ||--o{ VisitationDetail : "content, pray"
    VisitationMeta }o--o| Member : "inChargeId"

    Church ||--o{ Task : ""
    Task }o--o| Task : "parentTaskId (subTasks)"
    Task }o--o| Member : "inChargeId"

    Church ||--o{ ChurchEvent : "calendar"
```

| 엔티티 | 핵심 컬럼 / enum |
|---|---|
| `Education` | `name`, `goals: text[]`(최대 6), `termsCount`, `completionMembersCount` |
| `EducationTerm` | `term`, `location`, `status: reserve/inProgress/done/pending`, `startDate/endDate`, `inChargeId`, `sessionsCount`, `completedSessionsCount`, `enrollmentsCount`, `completedMembersCount` |
| `EducationSession` | `session`, `title`, `content`, `status`, `inChargeId`, `attendancesCount` |
| `EducationEnrollment` | `memberId`, `educationTermId`, `status: completed/incomplete`, `attendancesCount` |
| `SessionAttendance` | `status: present/absent/none`, `note` |
| `Worship` | `title`, `worshipDay(0~6)`, `repeatPeriod` |
| `WorshipEnrollment` | `memberId`, `presentCount`, `absentCount` |
| `WorshipSession` | `sessionDate`, `title`, `bibleTitle`, `videoUrl`, `inChargeId` |
| `WorshipAttendance` | `attendanceStatus: present/absent/unknown`, `note`, `sessionDate`(비정규화) |
| `VisitationMeta` | `status: reserve/inProgress/done/pending`, `visitationMethod: inPerson/remote`, `visitationType: single/group`(대상 2명 이상이면 group), `title`, `startDate/endDate` |
| `VisitationDetail` | `visitationContent`, `visitationPray` (메타당 1건으로 운용) |
| `Task` | `taskType: parentTask/subTask/none`, `status`, `title`, `content`, `startDate/endDate`, 하위 업무 최대 10개 |
| `ChurchEvent` | `title`, `date`, `description` |

## 5. 보고 (Single Table Inheritance)

```mermaid
erDiagram
    Report {
        string reportType "TASK | VISITATION | EDUCATION"
        int receiverId
        datetime reportedAt
        bool isRead
        bool isConfirmed
    }
    Report }o--|| Member : "receiverId"
    TaskReport }o--|| Task : "taskId"
    VisitationReport }o--|| VisitationMeta : "visitationId"
    EducationReport }o--|| EducationTerm : "educationTermId"
    EducationReport }o--o| EducationSession : "educationSessionId (educationReportType=session)"
```

`ReportModel`(`@TableInheritance({ column: 'reportType' })`)을 `TaskReportModel`, `VisitationReportModel`, `EducationReportModel`이 `@ChildEntity`로 상속해 한 테이블을 공유합니다. 교육 보고는 `educationReportType(term|session)` 2차 판별자를 가집니다. 수신자당 최대 30명, 단건 조회 시 `isRead`가 자동으로 true가 됩니다. `ReportDomainService`가 부모 Repository 하나로 4종을 통합 페이징합니다(`COALESCE`로 정렬 키 합성).
