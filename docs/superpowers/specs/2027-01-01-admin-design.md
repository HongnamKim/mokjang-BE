# 어드민 설계

- 날짜: 2027-01-01
- 브랜치: `dev-admin`
- 범위: 서비스 운영자가 쓰는 `/admin` 화면. 교회 관리와 회원 조회
- 시안: https://claude.ai/artifact/11xw43ZvgwaWPPRYRFGurf (비공개, 가짜 데이터)

## 목적

지금은 교회의 교인 한도나 소유자를 바꾸려면 운영 DB를 직접 고쳐야 한다. 실수하기 쉽고, 누가 왜 바꿨는지도 남지 않는다. 운영자가 화면에서 바꾸고 기록이 남게 한다.

## 기능

| 화면 | 할 수 있는 일 |
|---|---|
| 로그인 | 구글, 네이버, 카카오 |
| 교회 목록 | 이름 검색, 교인 수와 한도 보기 |
| 교회 상세 (모달) | 교인 한도 변경, 소유자 변경, 교회 정보와 변경 기록 보기 |
| 회원 목록 | 이름이나 전화번호로 검색 |
| 회원 상세 (모달) | 조회만. 전화번호, 소속 교회, 역할, 가입 경로, 가입일 |

- 목록은 최근에 만든 순서로 20개씩 보여준다.
- 교인 수는 `church.memberCount`를 쓰지 않고 교인을 직접 센다. 한도 검사(`validateMemberLimit`)와 같은 기준이다. `memberCount`는 엑셀 등록과 정보 입력 요청으로 늘어난 교인을 세지 않는다.

### 교인 한도 변경

`church.subscription.maxMembers`를 바꾼다.

| 입력 | 결과 |
|---|---|
| 현재 교인 수보다 적음 | 막고 현재 교인 수를 알려준다 |
| 지금 한도와 같음, 정수가 아님, 1 미만, 100,000 초과 | 막는다 |
| 사유가 비어 있음 | 막는다 |

구독이 없는 교회는 한도를 "구독 없음"으로 표시하고 변경 칸을 보여주지 않는다.

### 소유자 변경

기존 `ChurchesService.transferOwner`를 그대로 쓴다. 새 소유자는 그 교회의 관리자여야 하고, 이전 소유자는 관리자가 된다. 확인 단계를 한 번 거치며 사유가 필요하다.

## 방식 비교

1. **서버가 화면을 그린다 (선택).** Nest의 MVC 기능과 Handlebars(`hbs`)를 쓴다. 모달이 열린 주소로 들어오면 서버가 목록과 열린 모달을 함께 그린다. 브라우저 스크립트는 모달을 열고 닫는 몇 줄이면 되고, 새로고침과 뒤로 가기가 그대로 동작한다. 모달을 열 때마다 페이지를 새로 받는다.
2. 모달 내용만 따로 불러온다. 화면이 깜빡이지 않지만 저장, 오류 표시, 목록 갱신을 모두 스크립트로 짜야 한다.
3. 웹 저장소에 어드민 앱을 따로 만든다. 배포와 로그인 설정이 하나 더 생긴다.

## 구조

어드민 코드는 모두 `src/admin` 모듈 하나에 둔다.

```
src/admin/
  admin.module.ts
  controller/  admin-auth.controller.ts, admin.controller.ts
  service/     admin-auth.service.ts, admin.service.ts
  guard/       admin.guard.ts, admin-oauth.guard.ts
  filter/      admin-exception.filter.ts
  entity/      admin-log.entity.ts
  views/       *.hbs
```

- 조회와 한도 변경은 `AdminService`가 TypeORM 저장소로 직접 한다. 여러 교회를 한꺼번에 보는 조회는 어드민에서만 쓰므로 기존 도메인 서비스에 넣지 않는다.
- 소유자 변경만 `ChurchesModule`이 `ChurchesService`를 내보내서 함께 쓴다.

모듈 밖에서 바뀌는 것은 다음이 전부다.

- `main.ts`: 템플릿 폴더와 엔진 설정
- `nest-cli.json`: 빌드할 때 `.hbs` 파일 복사
- `app.module.ts`: 모듈과 엔티티 등록
- `user.entity.ts`: `systemRole` 컬럼
- `churches.module.ts`: `ChurchesService` 내보내기
- `package.json`: `hbs`

## 주소

| 주소 | 내용 |
|---|---|
| `GET /admin` | `/admin/churches`로 이동 |
| `GET /admin/login` | 로그인 화면 |
| `GET /admin/login/{google,naver,kakao}` | 소셜 로그인 시작 |
| `GET /admin/login/{google,naver,kakao}/redirect` | 권한을 확인하고 쿠키 발급 |
| `POST /admin/logout` | 쿠키 삭제 |
| `GET /admin/churches?name=&page=` | 교회 목록 |
| `GET /admin/churches/:churchId` | 교회 목록 + 상세 모달 |
| `POST /admin/churches/:churchId/limit` | 한도 변경 |
| `GET /admin/churches/:churchId/owner?to=` | 소유자 변경 확인 모달 |
| `POST /admin/churches/:churchId/owner` | 소유자 변경 |
| `GET /admin/users?keyword=&page=` | 회원 목록 |
| `GET /admin/users/:userId` | 회원 목록 + 상세 모달 |

- 상세 주소에도 `name`, `keyword`, `page`를 붙여 모달을 닫으면 보던 목록으로 돌아간다.
- 저장에 성공하면 상세 주소로 다시 이동(303)한다. 새로고침해도 두 번 저장되지 않는다.
- 입력이 잘못되면 적은 내용을 남긴 채 같은 모달을 오류와 함께 다시 그린다.
- Swagger 문서에는 넣지 않는다.

## 로그인과 권한

`UserModel`에 `systemRole` 컬럼(`user` 또는 `admin`, 기본 `user`)을 추가한다. 기존 `role`은 교회 안의 역할이라 함께 쓸 수 없다. 기존 API 응답에 나가지 않도록 `select: false`로 둔다. `admin` 지정은 DB에서만 한다.

1. 기존 구글·네이버·카카오 전략을 그대로 쓰고, 돌아올 주소만 어드민용으로 바꾼다. 주소는 기존 `*_CALLBACK_URL`의 도메인에 `/admin/login/.../redirect`를 붙여 만든다. 새 환경변수는 없다.
2. 가입된 회원이고 `systemRole`이 `admin`이면 어드민 쿠키를 발급한다. 아니면 권한이 없다는 안내와 함께 로그인 화면을 보여준다. 여기서 새로 가입되지 않는다.
3. 어드민 화면은 요청마다 쿠키와 DB의 `systemRole`을 확인한다. 권한을 빼면 바로 막힌다.

| 쿠키 항목 | 값 | 이유 |
|---|---|---|
| 토큰 종류 | `admin` | 웹·앱에서 로그인한 토큰으로 어드민에 들어올 수 없고, 반대도 안 된다 |
| `path` | `/admin` | 다른 API 요청에 실리지 않는다 |
| `sameSite` | `lax` | 다른 사이트에서 보낸 저장 요청에 실리지 않는다 |
| `httpOnly`, `secure` | 켬 | 스크립트에서 읽을 수 없고 HTTPS로만 보낸다 |
| 유효 시간 | 8시간 | 지나면 다시 로그인한다. 자동 갱신은 없다 |

애플로 가입한 회원은 어드민에 로그인할 수 없다. 어드민 계정은 구글, 네이버, 카카오로 가입한 계정이어야 한다.

## 구현할 때 주의할 점

- **폼 저장이 CORS에 막힌다.** 서버가 모든 응답에 `Referrer-Policy: no-referrer`를 보내서, 크롬은 폼을 저장할 때 `Origin: null`을 보내고 운영 CORS 설정이 이를 거부한다. `/admin` 응답에만 `Referrer-Policy: same-origin`을 보낸다. 로컬에서 두 경우를 재현해 확인했다.
- **같은 도메인의 다른 화면도 막아야 한다.** `ekkly.life` 하위 도메인끼리는 같은 사이트라 `sameSite` 쿠키가 실리고 CORS도 통과한다. 웹에 악성 스크립트가 들어가면 그 화면에서 어드민을 부를 수 있으므로, `/admin`은 `Sec-Fetch-Site`로 구분해 링크로 들어온 것만 받고 다른 화면이 보낸 저장과 스크립트 요청은 403으로 막는다.
- **저장이 끝난 뒤에 이동해야 한다.** `TransactionInterceptor`는 커밋을 기다리지 않고 응답을 보낼 수 있어, 이동한 화면에 바꾸기 전 값이 보일 수 있다. 어드민은 `dataSource.transaction()` 안에서 변경과 기록을 함께 저장하고, 끝나면 이동한다.
- **바꾼 값이 바로 적용되어야 한다.** 교회와 관리자 정보는 5분 동안 캐시된다. 한도를 바꾸면 `church-{교회}`를, 소유자를 바꾸면 여기에 더해 이전·새 소유자의 `manager-{회원}`을 지운다.
- 어드민 응답에는 `Cache-Control: no-store`를 보내 로그아웃한 뒤 뒤로 가기로 개인정보가 보이지 않게 한다.
- 어드민에서 난 오류는 JSON이 아니라 오류 화면으로 보여준다. 로그인이 필요하면 로그인 화면으로 보낸다.

## DB 변경

운영은 스키마를 자동으로 맞추지 않으므로 **배포 전에** 직접 실행한다.

- `user_model`에 `systemRole` 추가. `NOT NULL`, 기본값 `user`
- `admin_log_model` 새로 만들기, RLS 켜기

| 컬럼 | 내용 |
|---|---|
| `churchId` | 바꾼 교회. 교회를 지우면 함께 삭제 |
| `adminUserId` | 바꾼 사람. 탈퇴하면 비움 |
| `content` | 예: `교인 한도 500명 → 800명` |
| `reason` | 사유, 200자까지 |
| `createdAt` 등 | `BaseModel` 공통 컬럼 |

임시 DB에서 실행해 엔티티로 만든 스키마와 같은 것을 확인했다.

```sql
BEGIN;

ALTER TABLE user_model ADD COLUMN "systemRole" character varying NOT NULL DEFAULT 'user';

CREATE TABLE admin_log_model (
  id SERIAL CONSTRAINT "PK_cd371698a0f8d2b68a3025babde" PRIMARY KEY,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now(),
  "deletedAt" timestamp,
  "churchId" integer NOT NULL,
  "adminUserId" integer,
  content character varying NOT NULL,
  reason character varying(200) NOT NULL,
  CONSTRAINT "FK_6f7357db907579b428e8f0f0689" FOREIGN KEY ("churchId") REFERENCES church_model(id) ON DELETE CASCADE,
  CONSTRAINT "FK_8db9fefdaab66770f4366d4bba3" FOREIGN KEY ("adminUserId") REFERENCES user_model(id) ON DELETE SET NULL
);
COMMENT ON COLUMN admin_log_model.content IS '예: 교인 한도 500명 → 800명';
CREATE INDEX "IDX_60a63263d0bec0953f298dc38b" ON admin_log_model ("createdAt");
CREATE INDEX "IDX_e340964e2d3f7af2d913757478" ON admin_log_model ("updatedAt");
CREATE INDEX "IDX_6f7357db907579b428e8f0f068" ON admin_log_model ("churchId");
ALTER TABLE admin_log_model ENABLE ROW LEVEL SECURITY;

COMMIT;
```

## 배포 순서

1. 구글·네이버·카카오 콘솔에 어드민용 redirect 주소를 등록한다. 운영과 테스트 서버 각각 필요하다.
2. 환경마다 `JWT_SECRET`이 다른지 확인한다.
3. 테스트 서버에 배포해 세 가지 로그인과 저장을 확인한다.
4. 운영 DB에 위 변경을 실행한다.
5. 운영에 배포한다.
6. 운영자 계정의 `systemRole`을 `admin`으로 바꾸고 로그인한다.

## 하지 않는 것

- 회원 정지: 보류. 만들 때는 로그인뿐 아니라 토큰 갱신(`token/rotate`)과 이미 로그인한 요청도 막아야 한다.
- 교회에서 내보내기, 탈퇴 처리: 각 교회와 회원 본인이 할 일이다.
- 회원·교회 정보 수정, 결제와 플랜 관리
- 결제를 다시 열면 새 구독의 한도는 플랜 기본값으로 정해진다. 어드민에서 늘린 한도를 이어갈지는 그때 정한다.

## 확인

- 단위 테스트: 한도 변경의 입력별 결과, 소유자 변경, 기록 저장, 캐시 삭제
- 권한 테스트: 쿠키 없음, 웹 로그인 토큰을 넣은 경우, `admin`이 아닌 회원, 권한을 뺀 직후, 만료된 쿠키
- 임시 DB와 크롬: 운영과 같은 보안 설정에서 한도 변경과 소유자 변경이 저장되고 바로 화면에 보이는지
- 빌드: `nest build` 결과에 `.hbs`가 들어가고 `node dist/main`으로 화면이 뜨는지
- 기존 기능: `GET /me`와 회원 API 응답에 `systemRole`이 없는지, 기존 소셜 로그인이 그대로 되는지
