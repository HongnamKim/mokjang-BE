# ekkly 백엔드 (mokjang-BE)

교회 교인 관리 SaaS **ekkly**(`*.ekkly.life`)의 API 서버입니다. NestJS 10 + TypeORM 0.3 + PostgreSQL 16 기반이며, 교회 단위 멀티테넌시 위에서 교인·조직(그룹/직분/사역)·교육·예배 출석·심방·업무·보고·알림·구독을 관리합니다.

> 상세 문서는 [`docs/`](./docs) 폴더를 참고하세요.
>
> | 문서 | 내용 |
> |---|---|
> | [docs/architecture.md](./docs/architecture.md) | 계층 구조, 공통 계층, 인증·인가 파이프라인, DB 규약, 보안 설정, 스케줄러/이벤트 |
> | [docs/domain-model.md](./docs/domain-model.md) | 엔티티 관계도(ERD)와 핵심 enum |
> | [docs/modules.md](./docs/modules.md) | 모듈별 책임과 비즈니스 로직 |
> | [docs/api-endpoints.md](./docs/api-endpoints.md) | 전체 HTTP 엔드포인트 목록 |
> | [docs/operations.md](./docs/operations.md) | 환경변수, 실행/배포, 테스트, 알려진 이슈와 개선 과제 |

## 기술 스택

| 영역 | 사용 기술 |
|---|---|
| 런타임 / 언어 | Node.js 22, TypeScript 5.6 |
| 프레임워크 | NestJS 10 (`@nestjs/{core,common,platform-express}`) |
| DB / ORM | PostgreSQL 16, TypeORM 0.3 (개발 환경만 `synchronize`, 마이그레이션은 서버가 켜질 때 자동 실행) |
| 인증 | Passport (Google / Naver / Kakao OAuth), JWT(쿠키 저장), 휴대전화 문자 인증 |
| 메시징 | Solapi SDK (SMS · 카카오 알림톡) — 코드상 이름은 `coolsms` 잔재 |
| 횡단 관심사 | `@nestjs/{schedule,event-emitter,cache-manager,throttler,swagger}`, helmet, xss, Joi |
| 날짜 | date-fns, date-fns-tz(`Asia/Seoul`), korean-lunar-calendar(음력 생일) |

## 저장소 구조

```
mokjang-BE/
├── README.md                 # 이 파일
├── docs/                     # 상세 문서 (경로 표기는 backend/ 기준)
├── .env.dev, .env.test       # 환경 파일 (git 미추적)
├── .todo/                    # IDE TODO 플러그인 데이터 (git 미추적)
└── backend/                  # 실제 애플리케이션
    ├── src/                  # NestJS 소스 (약 67,000 LOC, 엔티티 48개, 컨트롤러 54개)
    ├── README.md             # NestJS 기본 보일러플레이트 (미수정)
    ├── docker-compose.yaml   # 로컬 PostgreSQL 전용
    └── package.json
```

`src/` 최상위는 기능 모듈별 폴더(`auth`, `members`, `worship`, ...)이며, 각 모듈은 응용 계층(`controller/`, `service/`)과 도메인 계층(`<module>-domain/`)으로 나뉩니다. 자세한 규칙은 [docs/architecture.md](./docs/architecture.md)를 보세요.

## 빠른 시작

```bash
cd backend
npm install

# 1) backend/.env.example 을 .env.local 로 복사해 값 채우기 — 키 설명은 docs/operations.md 참고

# 2) 로컬 PostgreSQL 기동 (DB_PORT, DB_USERNAME, DB_PASSWORD, DB_DATABASE 를 .env.local 에서 읽음)
docker compose --env-file .env.local up -d postgres

# 3) 개발 서버
npm run start:dev          # http://localhost:${PORT:-3000}
```

부팅 시 `AppService.onApplicationBootstrap()`이 권한 유닛(`domain × action`) 마스터 데이터를 자동 시딩합니다. 테이블은 개발 환경(`NODE_ENV=development`)에서만 엔티티 기준으로 자동 생성·동기화되며, 운영 DB에는 직접 만들어야 합니다.

## 주요 스크립트

| 명령 | 설명 |
|---|---|
| `npm run start:dev` | 파일 감시 모드로 실행 |
| `npm run build` / `npm run start:prod` | `dist/` 빌드 후 `node dist/main` 실행 |
| `npm run lint` / `npm run format` | ESLint(수정 포함) / Prettier |
| `npm test`, `npm run test:e2e` | Jest (현재 스캐폴딩 수준의 테스트만 존재) |

## API 문서

Swagger UI는 난독화된 경로 `/rhjPSm53yBnIM33h`에서 제공됩니다(접근 제어 없음). 헬스체크는 `GET /` 입니다.

## 한눈에 보는 핵심 개념

- **교회(Church)** 가 테넌트입니다. 대부분의 API는 `/churches/:churchId/...` 아래에 있고, 가드가 교회·요청자·구독 상태를 검증합니다.
- **User ↔ ChurchUser ↔ Member**: `User`는 서비스 계정, `ChurchUser`는 특정 교회에서의 역할(`owner/manager/member`), `Member`는 교인 데이터입니다. 관리자는 반드시 교인 데이터와 연결되어야 권한 검사를 통과합니다.
- **권한** 은 `PermissionUnit(도메인×읽기/쓰기)`을 `PermissionTemplate`으로 묶어 관리자에게 부여하고, `PermissionScope`(그룹 단위)로 열람 가능한 교인 범위를 제한합니다.
- **구독** 이 유효할 때만 쓰기 API가 허용됩니다. 현재 실사용 흐름은 "무료체험 → 교회 생성" 뿐이며, 유료 결제 경로는 `GoneException` 또는 주석 상태입니다.
- **알림** 은 각 도메인 서비스가 EventEmitter로 발행한 이벤트를 `NotificationService`가 수신해 DB 인앱 알림으로 저장합니다.
