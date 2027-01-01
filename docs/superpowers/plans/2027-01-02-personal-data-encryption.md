# 개인정보 암호화 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DB가 유출돼도 전화번호, 심방 기록, 결제용 빌키를 읽을 수 없게 한다.

**Architecture:** TypeORM 변환기가 9개 컬럼을 저장할 때 암호화하고 읽을 때 푼다. 전화번호는 해시 컬럼으로 찾는다. 기존 값은 서버가 켜질 때 TypeORM 마이그레이션이 한 번 바꾼다.

**Tech Stack:** NestJS 10, TypeORM 0.3.20, Node `crypto`, PostgreSQL 16, Jest

**Spec:** [docs/superpowers/specs/2027-01-02-personal-data-encryption-design.md](../specs/2027-01-02-personal-data-encryption-design.md)

## Global Constraints

- 경로는 `backend/` 기준. 새 패키지는 설치하지 않는다.
- 저장값: `enc:v1:` + base64(IV 12바이트, 암호문, 인증 태그 16바이트). AES-256-GCM, IV는 매번 새로 만든다.
- 해시: 숫자만 남기고 국가 번호 82와 맨 앞의 0을 뺀 번호의 HMAC-SHA256, 16진수 64자.
- 키: `ENCRYPTION_KEY`(32바이트, base64 44자)에서 HKDF-SHA256(salt 없음)으로 만든다. info는 암호화용 `encryption`, 해시용 `phone-hash`.
- `null`, `undefined`, 빈 문자열은 암호화하지 않는다. `enc:v1:`로 시작하지 않는 값은 그대로 읽는다.
- 전화번호는 전체 번호로만 찾는다. 이름, 주소, 차량 번호 검색은 바꾸지 않는다.
- 해시는 API 응답에 나오지 않는다.
- 커밋은 사용자가 확인한 뒤 태스크별로 한다. 그 전에는 작업 트리에 남긴다. 태스크 3과 4는 따로 떼면 서버가 제대로 동작하지 않으므로 한 커밋으로 묶는다.
- 확인은 임시 DB에서만 한다. `.env`의 DB와 운영 DB는 건드리지 않는다.

## Review Focus

1. 같은 교회, 같은 이름으로 하이픈만 다른 가입 정보 요청이 이미 있음 → 마이그레이션이 실패하면 데이터가 하나도 바뀌지 않아야 하고, 배포 전에 SQL로 찾을 수 있어야 한다. (태스크 4, 5)
2. 번호만 수정, 집 전화만 수정, 집 전화를 `null`로 지움, 이름만 수정 → 고친 번호의 해시만 바뀐다. (태스크 3)
3. 기존 데이터에 빈 문자열, `null`, 삭제 처리된 행, 하이픈이 든 번호가 있음 → 모두 통과하고 값이 그대로 읽힌다. (태스크 4)
4. 검색창에 글자, `%`, `--`, 하이픈이 든 번호를 넣음 → 오류가 없고 이름 검색은 지금과 같다. (태스크 3, 5)
5. 교인 등록은 저장 결과를 그대로 응답한다 → 응답에 해시가 섞이지 않아야 한다. (태스크 3, 5)

---

### Task 1: 전화번호 정렬 제거

**Files:**
- Modify: `src/members/const/enum/list/sort-column.enum.ts` (`MOBILE_PHONE`, `HOME_PHONE` 삭제)
- Modify: `src/management/groups/const/group-member-order.enum.ts`, `src/management/officers/const/officer-member-order.enum.ts`, `src/management/ministries/const/ministry-group-member-order.enum.ts` (`MOBILE_PHONE` 삭제)
- Test: `src/members/dto/list/get-member-list.dto.spec.ts`

- [x] **Step 1: 실패하는 테스트 작성**

`GetMemberListDto`(`sortBy`), `GetGroupMembersDto`, `GetOfficerMembersDto`, `GetMinistryGroupMembersDto`(`order`)를 `plainToInstance`로 만들어 `validateSync`한다.

```ts
it.each(cases)('%p은 전화번호로 정렬할 수 없다', (Dto, field) => {
  expect(invalidFields(Dto, { [field]: 'mobilePhone' })).toContain(field);
});
it('교인 목록은 집 전화로도 정렬할 수 없다', () => {
  expect(invalidFields(GetMemberListDto, { sortBy: 'homePhone' })).toContain('sortBy');
});
it.each(cases)('%p은 이름으로 정렬할 수 있다', (Dto, field) => {
  expect(invalidFields(Dto, { [field]: 'name' })).not.toContain(field);
});
```

- [x] **Step 2: 실패 확인** — `npx jest get-member-list.dto`, 전화번호 정렬 테스트 5개가 실패한다.
- [x] **Step 3: enum 값 5개 삭제**
- [x] **Step 4: 통과 확인** — `npx jest get-member-list.dto && npx tsc --noEmit`
- [x] **Step 5: 커밋(사용자 확인 후)** — `feat: 전화번호 정렬 제거`

---

### Task 2: 암호화와 해시 함수

**Files:**
- Create: `src/common/utils/encryption.util.ts`
- Modify: `src/common/const/env.const.ts` (`ENCRYPTION_KEY`), `src/app.module.ts:110` (Joi)
- Test: `src/common/utils/encryption.util.spec.ts`

**Interfaces:**
- Produces:
  - `ENCRYPTED_PREFIX = 'enc:v1:'`
  - `encrypt<T extends string | null | undefined>(value: T): T`
  - `decrypt<T extends string | null | undefined>(value: T): T`
  - `hashPhone<T extends string | null | undefined>(phone: T): T`
  - `encryptedTransformer: ValueTransformer` (`to: encrypt`, `from: decrypt`)

- [x] **Step 1: 실패하는 테스트 작성**

```ts
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');

it('암호화한 값을 풀면 원래 값이다', () => {
  for (const value of ['01012345678', '주님, 가정을 지켜 주세요.\n🙏', 'enc:v1:글자'])
    expect(decrypt(encrypt(value))).toBe(value);
});
it('같은 값도 매번 다른 암호문이 된다', () =>
  expect(encrypt('01012345678')).not.toBe(encrypt('01012345678')));
it('빈 값은 그대로 둔다', () => {
  for (const value of [null, undefined, '']) {
    expect(encrypt(value)).toBe(value);
    expect(decrypt(value)).toBe(value);
  }
});
it('암호화되지 않은 값은 그대로 읽는다', () =>
  expect(decrypt('01012345678')).toBe('01012345678'));
it('바뀐 암호문은 거부한다', () => {
  // 암호문 가운데 한 바이트를 바꾼 값
  expect(() => decrypt(tampered)).toThrow();
});
// 방식이 실수로 바뀌면 기존 데이터를 읽지 못하므로 값을 고정한다
it('저장된 형식을 계속 읽을 수 있다', () =>
  expect(decrypt('enc:v1:AgICAgICAgICAgIC4X3CWVD5tbvYAdtA9oobnCRL/WleZIzFh5Cy')).toBe('01012345678'));
it('해시 값이 바뀌지 않는다', () =>
  expect(hashPhone('01012345678')).toBe('bec1a58ebdbf65c73b8ab6f6391986d1acc5dff533a4db2022c666a8410e19dd'));
it.each(['010-1234 5678', '(010)1234-5678', '1012345678', '+82 10-1234-5678'])('쓰는 형식이 달라도 같은 해시다: %s', (written) =>
  expect(hashPhone(written)).toBe(hashPhone('01012345678')));
it('번호가 없으면 해시도 없다', () => {
  expect(hashPhone(null)).toBeNull();
  expect(hashPhone(undefined)).toBeUndefined();
  expect(hashPhone('')).toMatch(/^[0-9a-f]{64}$/); // 비울 수 없는 컬럼용
});
```

- [x] **Step 2: 실패 확인** — `npx jest encryption.util`, 모듈을 찾지 못해 실패한다.
- [x] **Step 3: 구현** — 키는 처음 쓸 때 `process.env`에서 읽어 둔다. 엔티티를 불러오는 시점에는 `.env`가 아직 읽히지 않았을 수 있다. Joi에는 `ENCRYPTION_KEY: Joi.string().base64().length(44).required()`를 추가한다.
- [x] **Step 4: 통과 확인** — `npx jest encryption.util && npx tsc --noEmit`
- [x] **Step 5: 커밋(사용자 확인 후)** — `feat: 개인정보 암호화 함수 추가`

---

### Task 3: 저장과 조회에 적용

**Files:**
- Modify (엔티티): `src/members/entity/member.entity.ts`, `src/user/entity/user.entity.ts`, `src/request-info/entity/request-info.entity.ts`, `src/auth/entity/temp-user.entity.ts`, `src/mobile-verification/entity/mobile-verification.entity.ts`, `src/visitation/entity/visitation-detail.entity.ts`, `src/payment-method/entity/payment-method.entity.ts`
- Modify (서비스): `src/members/member-domain/service/members-domain.service.ts`, `src/members/service/search-members.service.ts`, `src/dummy-data/dummy-data-domain/service/dummy-members-domain.service.ts`, `src/user/user-domain/service/user-domain.service.ts`, `src/request-info/request-info-domain/service/request-info-domain.service.ts`, `src/worship/worship-domain/service/worship-enrollment-domain.service.ts:363`, `src/admin/service/admin.service.ts:101`
- Modify (화면): `src/admin/views/users.hbs:8` 안내 문구를 `이름 또는 전체 전화번호`로
- Test: `src/members/member-domain/service/members-domain.service.spec.ts`, `src/admin/service/admin.service.spec.ts`

**Interfaces:**
- Consumes: `hashPhone`, `decrypt`, `encryptedTransformer` (태스크 2)
- Produces: 엔티티 속성 `MemberModel.mobilePhoneHash`, `MemberModel.homePhoneHash`, `UserModel.mobilePhoneHash`, `RequestInfoModel.mobilePhoneHash`

엔티티 변경:

| 대상 | 변경 |
|---|---|
| 암호화할 9개 컬럼 | `transformer: encryptedTransformer` 추가 |
| `MemberModel` 2개, `RequestInfoModel` 1개 | `length: 15` → `120`, 번호 컬럼의 `@Index()` 삭제 |
| `mobilePhoneHash` 3개 | `@Index() @Column({ length: 64, select: false, comment: '휴대폰 번호 검색용 해시' })` |
| `homePhoneHash` | `@Index() @Column({ length: 64, nullable: true, select: false, comment: '집 전화 번호 검색용 해시' })` |
| `RequestInfoModel` | `@Unique(['churchId', 'name', 'mobilePhoneHash'])` |

- [x] **Step 1: 실패하는 테스트 작성**

`MembersDomainService`에 `save`, `update`, `find`, `findOne`을 흉내 낸 저장소를 넣는다. `phone = '01012345678'`, `home = '02-123-4567'`.

```ts
it('교인을 등록하면 번호와 해시를 함께 저장한다', async () => {
  await service.createMember(church, { name: '홍길동', mobilePhone: phone, homePhone: home } as CreateMemberDto, qr);
  expect(saved).toMatchObject({
    mobilePhone: phone, mobilePhoneHash: hashPhone(phone),
    homePhone: home, homePhoneHash: hashPhone(home),
  });
});
it('등록 결과에 해시가 없다', async () => {
  const member = await service.createMember(church, dto, qr);
  expect(member).not.toHaveProperty('mobilePhoneHash');
  expect(member).not.toHaveProperty('homePhoneHash');
  expect(member.mobilePhone).toBe(phone);
});
it('여러 명을 등록해도 해시를 저장한다', ...); // save에 넘긴 모든 교인에 mobilePhoneHash
it.each([
  [{ mobilePhone: phone }, { mobilePhone: phone, mobilePhoneHash: hashPhone(phone) }],
  [{ homePhone: home }, { homePhone: home, homePhoneHash: hashPhone(home) }],
  [{ homePhone: null }, { homePhone: null, homePhoneHash: null }],
  [{ name: '김철수' }, { name: '김철수' }],
])('수정한 번호의 해시만 바꾼다: %p', async (dto, expected) => {
  await service.updateMember(church, { id: 1 } as MemberModel, dto as UpdateMemberDto, qr);
  expect(updated).toEqual(expected);
});
it('이름과 번호로 찾을 때 해시로 비교한다', async () => {
  await service.findMemberModelByNameAndMobilePhone(church, '홍길동', phone);
  expect(findOneWhere).toEqual({ churchId: 1, name: '홍길동', mobilePhoneHash: hashPhone(phone) });
});
```

`admin.service.spec.ts`의 전화번호 테스트는 다음으로 바꾼다.

```ts
it('숫자와 하이픈만 있으면 전체 전화번호로 찾는다', async () => {
  await expect(whereOf('010-1234-5678')).resolves.toEqual([
    'user.mobilePhoneHash = :phoneHash',
    { phoneHash: hashPhone('01012345678') },
  ]);
});
```

- [x] **Step 2: 실패 확인** — `npx jest members-domain admin.service`, 새 테스트가 해시가 없어 실패한다.
- [x] **Step 3: 엔티티 변경**
- [x] **Step 4: 저장하는 7곳에 해시 추가** — 설계 문서 "번호를 저장하는 곳" 표 그대로. `updateMember`는 DTO에 `mobilePhone`, `homePhone` 키가 있을 때만 해당 해시를 넣는다. `createMember`는 저장 결과에서 두 해시를 빼고 돌려준다.
- [x] **Step 5: 찾는 9곳을 해시 비교로 변경** — 설계 문서 "번호로 찾는 곳" 그대로. `find` 조건은 `mobilePhoneHash: hashPhone(값)`, QueryBuilder는 `= :phoneHash`. `applySearch`는 휴대폰과 집 전화 두 해시를 같은 `phoneHash`와 비교한다. `findRecommendLinkMember`의 세 조합은 유지한다.
- [x] **Step 6: 저조 출석 목록에서 번호 풀기** — `decrypt(r.member_mobilePhone)`
- [x] **Step 7: 안 쓰게 된 import(`ILike`, `Like` 등) 정리와 남은 곳 확인** — `grep -rnE "(mobilePhone|homePhone).*(LIKE|Like\()" src`의 결과가 없어야 한다.
- [x] **Step 8: 통과 확인** — `npx jest && npx tsc --noEmit`

---

### Task 4: 기존 값 마이그레이션

**Files:**
- Create: `src/migrations/1798848000000-encrypt-personal-data.ts`
- Modify: `src/app.module.ts` (`migrations: [EncryptPersonalData1798848000000]`, `migrationsRun: true`)
- Test: 스크래치패드의 확인 스크립트(임시 PostgreSQL 16 컨테이너). 이 저장소에는 DB를 쓰는 jest 테스트가 없다.

**Interfaces:**
- Consumes: `encrypt`, `decrypt`, `hashPhone`, `ENCRYPTED_PREFIX` (태스크 2), 태스크 3의 컬럼 정의
- Produces: `class EncryptPersonalData1798848000000 implements MigrationInterface`

`up` 순서:

1. `member_model` 테이블이 없으면 끝낸다(빈 DB는 동기화가 만든다).
2. `ALTER TABLE "migrations" ENABLE ROW LEVEL SECURITY`
3. 길이 변경은 `ALTER TABLE … ALTER COLUMN … TYPE character varying(120)`을 직접 실행한다. `queryRunner.changeColumn`은 컬럼을 지우고 다시 만들므로 쓰지 않는다.
4. 해시 컬럼 4개를 `NULL` 허용으로 추가한다.
5. 테이블마다 `id` 순서로 500행씩 읽어 아래처럼 한 번에 고친다. 이미 `enc:v1:`로 시작하는 값은 건너뛴다. 삭제 처리된 행도 포함한다.

```sql
UPDATE "member_model" AS t
SET "mobilePhone" = v.a, "homePhone" = v.b, "mobilePhoneHash" = v.c, "homePhoneHash" = v.d
FROM unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::text[]) AS v(id, a, b, c, d)
WHERE t.id = v.id
```

6. `mobilePhoneHash` 3개를 `NOT NULL`로 바꾼다.
7. 번호 컬럼의 인덱스 3개와 `request_info_model`의 기존 중복 방지를 지우고, 해시 컬럼에 다시 만든다. 지울 대상은 이름이 아니라 컬럼으로 찾는다. 새 이름은 TypeORM이 정하게 두어 동기화와 같게 한다.

`down`은 반대로 한다. 값을 풀고, 해시 컬럼을 지우고, 길이를 15로, 인덱스와 중복 방지를 번호 컬럼으로 되돌린다.

- [x] **Step 1: 확인 스크립트 작성** — 태스크 1 이전 코드(`origin/dev`)의 동기화로 만든 스키마를 `pg_dump`로 준비하고 가짜 데이터를 넣는다. 데이터는 하이픈이 든 집 전화, `null`, 빈 문자열, 삭제 처리된 교인, 여러 줄 심방 내용, 교인 1,200명을 포함한다. 확인할 것:
  - 9개 컬럼에 평문이 없고, 풀면 넣은 값과 같다.
  - 해시가 `hashPhone(원래 값)`과 같다.
  - `createSchemaBuilder().log()`의 `upQueries`가 비어 있다(동기화가 더 바꿀 것이 없다).
  - 한 번 더 켜도 값이 바뀌지 않는다.
  - `down` 뒤 값, 길이, 인덱스, 중복 방지가 처음과 같다.
  - 빈 DB에서 켜진다.
  - 하이픈만 다른 가입 정보 요청 두 개를 넣으면 실패하고, 값과 컬럼이 처음 그대로다.
- [x] **Step 2: 실패 확인** — 마이그레이션 없이 실행하면 평문이 남아 실패한다.
- [x] **Step 3: 마이그레이션 구현과 등록**
- [x] **Step 4: 통과 확인** — 확인 스크립트 전부 통과, `npx tsc --noEmit`, `npx nest build` 뒤 `dist/migrations`에 파일이 있다.
- [x] **Step 5: 커밋(사용자 확인 후, 태스크 3과 함께)** — `feat: 전화번호, 심방 기록, 빌키 암호화`

---

### Task 5: 전체 확인과 배포 안내

**Files:**
- Modify: 이 문서의 "배포할 때 쓰는 명령"

- [x] **Step 1: 임시 서버 API 확인** — 태스크 4의 데이터로 `dist/main`을 켜고 실제 요청을 보낸다.
  - 교인 한 명 등록, 여러 명 등록, 번호 수정 → 새 번호로 검색되고 이전 번호로는 검색되지 않는다.
  - 검색창에 전체 번호(하이픈 있음, 없음) → 한 명. 뒷자리 → 0명. `홍`, `%`, `--` → 오류 없음. 이름과 차량 번호 일부 → 지금과 같음.
  - 가입 정보 요청을 같은 이름과 번호로 다시 보냄 → 기존 요청으로 처리된다.
  - 가입 신청 연결 추천, 저조 출석 목록, 어드민 회원 검색에 번호가 제대로 나온다.
  - 심방 등록, 수정, 상세 조회 → 내용이 그대로 나오고 DB에는 암호문이 있다.
  - 모든 응답 본문에 `Hash"`와 `enc:v1:`이 없다.
- [x] **Step 2: 결제 수단 확인** — 결제가 열려 있지 않으므로 `PaymentMethodDomainService`로 저장과 조회를 확인한다.
- [x] **Step 3: 키 확인** — `ENCRYPTION_KEY`가 없거나 짧으면 서버가 켜지지 않는다.
- [x] **Step 4: 아래 되돌리기 명령과 SQL을 임시 DB에서 실행해 확인**
- [x] **Step 5: 전체 확인** — `npx jest`, `npx tsc --noEmit`, `npx nest build`, 바꾼 파일 `prettier --check`. 임시 컨테이너와 파일을 지운다.
- [x] **Step 6: 커밋(사용자 확인 후)** — `docs: 개인정보 암호화 설계와 구현 계획`

## 배포할 때 쓰는 명령

모두 임시 DB에서 실행해 확인했다.

배포 전: 쓰는 형식만 다른 가입 정보 요청. 결과가 있으면 배포하지 않고 먼저 정리한다.

```sql
SELECT "churchId", name, count(*)
FROM request_info_model
GROUP BY "churchId", name,
  regexp_replace(regexp_replace("mobilePhone", '\D', '', 'g'), '^(82)?0?', '')
HAVING count(*) > 1;
```

배포 전: 테이블 소유자. 7줄이 나와야 하고, 서버가 접속하는 DB 계정과 같아야 컬럼을 바꿀 수 있다.

```sql
SELECT tablename, tableowner FROM pg_tables
WHERE tablename IN ('member_model', 'user_model', 'request_info_model', 'temp_user_model',
  'mobile_verification_model', 'visitation_detail_model', 'payment_method_model');
```

배포 후: 남은 평문 수. 모두 0이어야 한다.

```sql
SELECT
  (SELECT count(*) FROM member_model WHERE "mobilePhone" <> '' AND "mobilePhone" NOT LIKE 'enc:v1:%') AS member_mobile,
  (SELECT count(*) FROM member_model WHERE "homePhone" <> '' AND "homePhone" NOT LIKE 'enc:v1:%') AS member_home,
  (SELECT count(*) FROM user_model WHERE "mobilePhone" <> '' AND "mobilePhone" NOT LIKE 'enc:v1:%') AS user_mobile,
  (SELECT count(*) FROM request_info_model WHERE "mobilePhone" <> '' AND "mobilePhone" NOT LIKE 'enc:v1:%') AS request_mobile,
  (SELECT count(*) FROM temp_user_model WHERE "mobilePhone" <> '' AND "mobilePhone" NOT LIKE 'enc:v1:%') AS temp_mobile,
  (SELECT count(*) FROM mobile_verification_model WHERE "mobilePhone" <> '' AND "mobilePhone" NOT LIKE 'enc:v1:%') AS verification_mobile,
  (SELECT count(*) FROM visitation_detail_model WHERE "visitationContent" <> '' AND "visitationContent" NOT LIKE 'enc:v1:%') AS visit_content,
  (SELECT count(*) FROM visitation_detail_model WHERE "visitationPray" <> '' AND "visitationPray" NOT LIKE 'enc:v1:%') AS visit_pray,
  (SELECT count(*) FROM payment_method_model WHERE bid <> '' AND bid NOT LIKE 'enc:v1:%') AS bid;
```

되돌리기: 서버를 멈추고 `backend`에서 `npx nest build` 뒤 실행한다. 사용할 환경 파일에 해당 서버의 `DB_HOST`와 `ENCRYPTION_KEY`가 있어야 한다. 끝나면 이전 코드를 배포한다.

```bash
node --env-file=.env -e "
const { DataSource } = require('typeorm');
const { EncryptPersonalData1798848000000 } = require('./dist/migrations/1798848000000-encrypt-personal-data');
const db = new DataSource({ type: 'postgres', url: process.env.DB_HOST, migrations: [EncryptPersonalData1798848000000] });
db.initialize().then(() => db.undoLastMigration()).then(() => db.destroy());
"
```

`ENCRYPTION_KEY`는 한 번 배포한 뒤 바꾸지 않는다. 다른 키를 넣으면 기존 값을 읽지 못해 조회가 실패한다.
