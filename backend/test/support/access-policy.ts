/**
 * 도메인별 "접근 정책 표" 테스트 생성기 (스펙 6.3 1번).
 * 엔드포인트를 [메서드, 경로, 가드 목록] 행으로 적으면, 가드마다 "앞선 가드는 모두 통과하고 그 가드에서만 막히는" 행위자를
 * 픽스처로 만들어 요청하고 상태 코드·statusCode·예외 메시지를 단언한다. 표에 적힌 가드가 빠지거나 더 이상 막지 않으면 해당 케이스가 실패한다.
 * 정상 응답 본문·DB 변화는 확인하지 않는다(각 도메인 테스트 담당).
 *
 * 한계
 * - 가드 순서가 바뀌거나 표에 없는 가드가 추가된 것은 잡지 못한다. 행 note 가 "구독 검사 없음" 같은 부재를 주장하면
 *   도메인 테스트에 그 조건을 직접 넣어 고정한다(예: "구독 만료여도 200").
 * - 경로에서 :churchId 만 치환한다. 다른 경로 파라미터는 숫자 리터럴로 적는다(가드가 숫자가 아닌 값으로 조회하다 "데이터베이스 에러" 400 을 내지 않도록).
 *
 * [근거] src/auth/guard/jwt.guard.ts, src/user/guard/user.guard.ts, src/permission/guard/church-manager.guard.ts,
 *   src/permission/guard/church-owner.guard.ts, src/subscription/guard/subscription.guard.ts,
 *   src/manager/manager-domain/service/manager-domain.service.ts(findManagerForPermissionCheck)
 */
import { Response } from 'supertest';
import { AuthType } from '../../src/auth/const/enum/auth-type.enum';
import { AuthException } from '../../src/auth/const/exception/auth.exception';
import { TempUserModel } from '../../src/auth/entity/temp-user.entity';
import { ChurchException } from '../../src/churches/const/exception/church.exception';
import { ChurchModel } from '../../src/churches/entity/church.entity';
import { ENV_VARIABLE_KEY } from '../../src/common/const/env.const';
import { ManagerException } from '../../src/manager/exception/manager.exception';
import { SubscriptionStatus } from '../../src/subscription/const/subscription-status.enum';
import { SubscriptionModel } from '../../src/subscription/entity/subscription.entity';
import { SubscriptionException } from '../../src/subscription/exception/subscription.exception';
import { UserException } from '../../src/user/const/exception/user.exception';
import { UserModel } from '../../src/user/entity/user.entity';
import { TestContext } from './app';
import {
  createChurchWithOwner,
  createManager,
  createTempUser,
  createUser,
  softDeleteUser,
} from './fixtures';
import { http } from './http';
import { signToken } from './tokens';

export type GuardKind =
  | 'access' // AccessTokenGuard
  | 'temporal' // TemporalTokenGuard
  | 'refresh' // RefreshTokenGuard
  | 'user' // UserGuard
  | 'manager' // ChurchManagerGuard
  | 'owner' // ChurchOwnerGuard
  | 'subscription'; // SubscriptionGuard

export interface AccessPolicyRow {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: string; // ':churchId'는 헬퍼가 만든 교회 id로 치환
  guards: GuardKind[]; // 실행 순서대로
  body?: object; // 가드 통과 후 파이프에서 막히지 않을 유효한 body (gone 행에 필요)
  gone?: true; // 가드를 모두 통과하면 410
  note: string; // 정책 주석 한 줄 (it 이름과 주석에 쓰임)
}

type TokenGuardKind = 'access' | 'temporal' | 'refresh';

// 토큰 가드별 토큰 종류, 쿠키 이름의 env 키, "잘못된 타입" 케이스에서 이 쿠키에 넣을 다른 종류
const TOKEN_GUARDS: Record<
  TokenGuardKind,
  { type: AuthType; cookieKey: string; wrongType: AuthType }
> = {
  access: {
    type: AuthType.ACCESS,
    cookieKey: ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY,
    wrongType: AuthType.REFRESH,
  },
  temporal: {
    type: AuthType.TEMP,
    cookieKey: ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY,
    wrongType: AuthType.ACCESS,
  },
  refresh: {
    type: AuthType.REFRESH,
    cookieKey: ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY,
    wrongType: AuthType.ACCESS,
  },
};

// 앱의 JWT_SECRET 이 아닌 비밀키 (서명 검증 실패용)
const FOREIGN_SECRET = 'not-the-app-jwt-secret';

// ChurchOwnerGuard 는 예외 상수 없이 이 문자열을 직접 던진다
const OWNER_ONLY_MESSAGE = '교회 소유자만 접근할 수 있습니다.';

// 케이스마다 새로 만드는 기본 장면: 행의 모든 가드를 통과하는 행위자.
// - 경로에 :churchId 가 있으면 createChurchWithOwner(구독 active)의 소유자 (소유자는 관리자·소유자·구독 가드를 모두 통과)
// - 없으면 temporal 행은 임시 사용자, 그 밖은 교회 미소속 사용자
// 교회 가드(manager·owner·subscription) 케이스는 :churchId 경로에서만 쓰므로 그 케이스에서는 church·subscription 이 있다
interface Scene {
  ctx: TestContext;
  tokenGuard?: TokenGuardKind; // 행의 토큰 가드 (guards: [] 면 없음)
  actor: UserModel | TempUserModel; // 토큰 주인
  church?: ChurchModel;
  subscription?: SubscriptionModel;
}

// 케이스가 기본 장면에서 바꾸는 요청 값
interface Attempt {
  actorId?: number; // 이 id 로 서명한 유효한 토큰(행의 토큰 가드 종류)을 보낸다. 기본: 장면의 행위자
  cookies?: string[]; // 보낼 쿠키를 직접 지정 (actorId 무시)
  churchId?: number; // :churchId 자리 값. 기본: 장면의 교회
}

interface PolicyCase {
  title: string;
  status: number;
  message?: string; // 없으면 메시지는 비교하지 않는다
  arrange(scene: Scene): Attempt | Promise<Attempt>;
}

function tokenCookie(kind: TokenGuardKind, token: string): string {
  return `${process.env[TOKEN_GUARDS[kind].cookieKey]}=${token}`;
}

async function buildScene(
  ctx: TestContext,
  row: AccessPolicyRow,
): Promise<Scene> {
  const tokenGuard = row.guards.find(
    (guard): guard is TokenGuardKind => guard in TOKEN_GUARDS,
  );

  if (row.path.includes(':churchId')) {
    const { owner, church, subscription } = await createChurchWithOwner(
      ctx.dataSource,
    );
    return { ctx, tokenGuard, actor: owner, church, subscription };
  }

  const actor =
    tokenGuard === 'temporal'
      ? await createTempUser(ctx.dataSource)
      : await createUser(ctx.dataSource);
  return { ctx, tokenGuard, actor };
}

function send(
  scene: Scene,
  row: AccessPolicyRow,
  attempt: Attempt,
): Promise<Response> {
  const { ctx, tokenGuard } = scene;
  const path = row.path.replace(
    ':churchId',
    String(attempt.churchId ?? scene.church?.id),
  );
  const cookies =
    attempt.cookies ??
    (tokenGuard
      ? [
          tokenCookie(
            tokenGuard,
            signToken(
              ctx,
              attempt.actorId ?? scene.actor.id,
              TOKEN_GUARDS[tokenGuard].type,
            ),
          ),
        ]
      : []);

  const api = http(ctx);
  return row.method === 'get'
    ? api.get(path, { cookies })
    : api[row.method](path, row.body, { cookies });
}

// 구독 가드 케이스: 기본 장면(소유자, 구독 active)의 구독 하나만 바꾼다
async function updateSubscription(
  scene: Scene,
  values: Partial<SubscriptionModel>,
): Promise<Attempt> {
  await scene.ctx.dataSource
    .getRepository(SubscriptionModel)
    .update(scene.subscription!.id, values);
  return {};
}

// access·temporal·refresh 공통(JwtTokenGuard). 쿠키는 해당 토큰 가드의 쿠키
function tokenCases(kind: TokenGuardKind): PolicyCase[] {
  const { type, wrongType } = TOKEN_GUARDS[kind];
  return [
    // 검증: 토큰 쿠키가 없으면 막힌다
    // 준비: 쿠키 없이 요청
    // 기대: 401 AuthException.TOKEN_REQUIRED
    {
      title: `[${kind}] 토큰 쿠키 없음 → 401 TOKEN_REQUIRED`,
      status: 401,
      message: AuthException.TOKEN_REQUIRED,
      arrange: () => ({ cookies: [] }),
    },
    // 검증: 만료된 토큰은 막힌다
    // 준비: 행위자 토큰을 이미 만료된 상태(expiresIn -10초)로 서명
    // 기대: 401 AuthException.TOKEN_EXPIRED
    {
      title: `[${kind}] 만료된 토큰 → 401 TOKEN_EXPIRED`,
      status: 401,
      message: AuthException.TOKEN_EXPIRED,
      arrange: (s) => ({
        cookies: [
          tokenCookie(
            kind,
            signToken(s.ctx, s.actor.id, type, { expiresIn: -10 }),
          ),
        ],
      }),
    },
    // 검증: 앱 비밀키로 서명하지 않은 토큰은 막힌다
    // 준비: 같은 payload 를 다른 비밀키로 서명
    // 기대: 401 AuthException.TOKEN_INVALID
    {
      title: `[${kind}] 다른 비밀키로 서명한 토큰 → 401 TOKEN_INVALID`,
      status: 401,
      message: AuthException.TOKEN_INVALID,
      arrange: (s) => ({
        cookies: [
          tokenCookie(
            kind,
            s.ctx.jwt.sign(
              { id: s.actor.id, type },
              { secret: FOREIGN_SECRET },
            ),
          ),
        ],
      }),
    },
    // 검증: 이 쿠키에 다른 종류의 토큰을 넣으면 막힌다
    // 준비: access 쿠키에는 refresh 토큰, temporal·refresh 쿠키에는 access 토큰 (서명·만료는 유효)
    // 기대: 401 AuthException.TOKEN_TYPE_ERROR
    {
      // AuthType 은 숫자 enum 이라 역매핑으로 이름(ACCESS·REFRESH)을 쓴다
      title: `[${kind}] ${AuthType[wrongType]} 타입 토큰 → 401 TOKEN_TYPE_ERROR`,
      status: 401,
      message: AuthException.TOKEN_TYPE_ERROR,
      arrange: (s) => ({
        cookies: [tokenCookie(kind, signToken(s.ctx, s.actor.id, wrongType))],
      }),
    },
  ];
}

const CASES: Record<GuardKind, PolicyCase[]> = {
  access: tokenCases('access'),
  temporal: tokenCases('temporal'),
  refresh: tokenCases('refresh'),
  user: [
    // 검증: 토큰은 유효해도 사용자가 탈퇴(soft delete)했으면 막힌다 (UserDomainService.findUserWithChurchUserById)
    // 준비: 기본 장면의 행위자를 soft delete, 그 행위자의 유효한 토큰
    // 기대: 404 UserException.NOT_FOUND
    {
      title: '[user] 탈퇴(soft delete)한 사용자의 유효한 토큰 → 404 NOT_FOUND',
      status: 404,
      message: UserException.NOT_FOUND,
      arrange: async (s) => {
        // UserGuard 는 access 토큰 뒤에 오므로 행위자는 임시 사용자가 아니라 사용자다
        await softDeleteUser(s.ctx.dataSource, s.actor as UserModel);
        return {};
      },
    },
  ],
  manager: [
    // 검증: 교회에 속하지 않은 사용자는 막힌다 (role owner/manager·leftAt null 인 ChurchUser 없음)
    // 준비: 교회 미소속 사용자의 유효한 토큰
    // 기대: 403 ManagerException.FORBIDDEN
    {
      title: '[manager] 교회에 속하지 않은 사용자 → 403 FORBIDDEN',
      status: 403,
      message: ManagerException.FORBIDDEN,
      arrange: async (s) => ({
        actorId: (await createUser(s.ctx.dataSource)).id,
      }),
    },
    // 검증: 권한이 비활성인 관리자는 막힌다
    // 준비: isPermissionActive=false 관리자(교인 연결)의 유효한 토큰
    // 기대: 403 ManagerException.IN_ACTIVE
    {
      title: '[manager] 권한 비활성 관리자 → 403 IN_ACTIVE',
      status: 403,
      message: ManagerException.IN_ACTIVE,
      arrange: async (s) => {
        const { user } = await createManager(s.ctx.dataSource, s.church!, {
          churchUser: { isPermissionActive: false },
        });
        return { actorId: user.id };
      },
    },
    // 검증: 교인(Member)과 연결되지 않은 관리자는 막힌다
    // 준비: linkMember:false 관리자(권한 활성)의 유효한 토큰
    // 기대: 403 ManagerException.NOT_LINKED
    {
      title: '[manager] 교인 미연결 관리자 → 403 NOT_LINKED',
      status: 403,
      message: ManagerException.NOT_LINKED,
      arrange: async (s) => {
        const { user } = await createManager(s.ctx.dataSource, s.church!, {
          linkMember: false,
        });
        return { actorId: user.id };
      },
    },
    // 검증: 없는 교회 id 는 교회 조회에서 막힌다
    // 준비: 기본 장면의 소유자 토큰, :churchId 에 없는 id(교회 id + 1)
    // 기대: 404 ChurchException.NOT_FOUND
    {
      title: '[manager] 없는 교회 id → 404 NOT_FOUND',
      status: 404,
      message: ChurchException.NOT_FOUND,
      arrange: (s) => ({ churchId: s.church!.id + 1 }),
    },
  ],
  owner: [
    // 검증: 소유자가 아니면 같은 교회의 관리자도 막힌다 (church.ownerUserId 비교)
    // 준비: 같은 교회의 관리자(권한 활성, 교인 연결)의 유효한 토큰
    // 기대: 403 '교회 소유자만 접근할 수 있습니다.'
    {
      title: '[owner] 같은 교회의 관리자 → 403',
      status: 403,
      message: OWNER_ONLY_MESSAGE,
      arrange: async (s) => {
        const { user } = await createManager(s.ctx.dataSource, s.church!);
        return { actorId: user.id };
      },
    },
  ],
  subscription: [
    // 검증: 구독 status 가 expired 면 막힌다
    // 준비: 소유자, 교회 구독 status expired
    // 기대: 403 SubscriptionException.EXPIRE_SUBSCRIPTION
    {
      title: '[subscription] 구독 status expired → 403 EXPIRE_SUBSCRIPTION',
      status: 403,
      message: SubscriptionException.EXPIRE_SUBSCRIPTION,
      arrange: (s) =>
        updateSubscription(s, { status: SubscriptionStatus.EXPIRED }),
    },
    // 검증: 구독 기간이 끝났으면(status 는 active) 막힌다
    // 준비: 소유자, 교회 구독 currentPeriodEnd 1분 전
    // 기대: 403 SubscriptionException.EXPIRE_SUBSCRIPTION
    {
      title: '[subscription] currentPeriodEnd 경과 → 403 EXPIRE_SUBSCRIPTION',
      status: 403,
      message: SubscriptionException.EXPIRE_SUBSCRIPTION,
      arrange: (s) =>
        updateSubscription(s, {
          currentPeriodEnd: new Date(Date.now() - 60_000),
        }),
    },
    // 검증: 결제가 성공하지 않은 구독은 막힌다
    // 준비: 소유자, 교회 구독 paymentSuccess false
    // 기대: 403 SubscriptionException.EXPIRE_SUBSCRIPTION
    {
      title: '[subscription] paymentSuccess false → 403 EXPIRE_SUBSCRIPTION',
      status: 403,
      message: SubscriptionException.EXPIRE_SUBSCRIPTION,
      arrange: (s) => updateSubscription(s, { paymentSuccess: false }),
    },
  ],
};

// 검증: 폐기된 엔드포인트는 가드를 모두 통과한 뒤 410 을 돌려준다 (메시지는 라우트마다 달라 비교하지 않음)
// 준비: 기본 장면(모든 가드 통과), 행의 body
// 기대: 410
const GONE_CASE: PolicyCase = {
  title: '[gone] 가드를 모두 통과하면 410',
  status: 410,
  arrange: () => ({}),
};

/**
 * 접근 정책 표의 행마다 describe(`<METHOD> <path> — <note>`)를 만들고, 그 안에 케이스별 it 을 만든다.
 * - guards 의 가드마다 CASES 의 케이스 (access·temporal·refresh 4개, user 1개, manager 4개, owner 1개, subscription 3개)
 * - gone: true 면 GONE_CASE 추가
 * - guards: [] 면 "인증 없이 요청해도 401·403 이 아니다" 1개 (응답 내용은 도메인 테스트에서 확인)
 * 각 it 은 기본 장면을 새로 만든 뒤 케이스가 하나만 바꿔 요청하고, 상태 코드와 본문 statusCode·message 를 단언한다.
 */
export function describeAccessPolicy(
  title: string,
  getCtx: () => TestContext,
  rows: AccessPolicyRow[],
): void {
  describe(title, () => {
    for (const row of rows) {
      describe(`${row.method.toUpperCase()} ${row.path} — ${row.note}`, () => {
        if (row.guards.length === 0) {
          // 검증: 가드가 없는 엔드포인트는 인증 없이도 인증·인가 단계에서 막히지 않는다
          // 준비: 쿠키 없이 요청 (경로에 :churchId 가 있으면 교회는 만든다)
          // 기대: 401·403 이 아님
          it('[가드 없음] 인증 없이 요청해도 401·403이 아니다', async () => {
            const scene = await buildScene(getCtx(), row);
            const res = await send(scene, row, { cookies: [] });

            expect([401, 403]).not.toContain(res.status);
          });
        }

        const cases = [
          ...row.guards.flatMap((guard) => CASES[guard]),
          ...(row.gone ? [GONE_CASE] : []),
        ];
        for (const policyCase of cases) {
          it(policyCase.title, async () => {
            const scene = await buildScene(getCtx(), row);
            const res = await send(scene, row, await policyCase.arrange(scene));

            expect(res.status).toBe(policyCase.status);
            expect(res.body.statusCode).toBe(policyCase.status);
            if (policyCase.message !== undefined) {
              expect(res.body.message).toBe(policyCase.message);
            }
          });
        }
      });
    }
  });
}
