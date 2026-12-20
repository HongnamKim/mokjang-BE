/**
 * churches 도메인 접근 정책 표: /churches 엔드포인트마다 가드 구성(인증 → 사용자 → 교회 관리자/소유자 → 구독)을 표로 고정해,
 * 가드가 빠지거나 바뀌는 회귀를 잡는다. 행마다 생성되는 케이스는 test/support/access-policy.ts 참고.
 * (정상 동작·입력 검증·비즈니스 정책은 churches 도메인의 다른 테스트 파일에서 다룬다)
 */
import { useTestApp } from '../../support/app';
import { describeAccessPolicy } from '../../support/access-policy';

const getCtx = useTestApp();

/**
 * /churches — 교회 루트
 *
 * [접근 정책]
 * - ChurchReadGuard = AccessTokenGuard → ChurchManagerGuard (src/churches/guard/church-read.guard.ts)
 *   교회 관리자(소유자 포함)만 통과. 구독은 검사하지 않는다
 * - ChurchWriteGuard = AccessTokenGuard → UserGuard → ChurchOwnerGuard → SubscriptionGuard (src/churches/guard/church-write.guard.ts)
 *   교회 소유자만 통과하고, 구독이 유효해야 한다(status expired 아님, currentPeriodEnd 미경과, paymentSuccess true)
 *
 * [근거] src/churches/controller/churches.controller.ts, src/churches/guard/church-read.guard.ts,
 *   src/churches/guard/church-write.guard.ts, src/auth/guard/jwt.guard.ts, src/user/guard/user.guard.ts,
 *   src/permission/guard/church-manager.guard.ts, src/permission/guard/church-owner.guard.ts,
 *   src/subscription/guard/subscription.guard.ts
 */
describeAccessPolicy('churches 접근 정책', getCtx, [
  // GET /churches/:churchId — 교회 단건 조회
  // @ChurchReadGuard() 와 @UseGuards(AccessTokenGuard, ChurchManagerGuard) 가 함께 붙어 같은 가드가 두 번 돈다(두 번째는 캐시를 타서 결과 같음)
  {
    method: 'get',
    path: '/churches/:churchId',
    guards: ['access', 'manager'],
    note: '교회 관리자(소유자 포함)만 조회. 구독 검사 없음',
  },
  // PATCH /churches/:churchId — 교회 정보 수정. @ChurchWriteGuard()
  {
    method: 'patch',
    path: '/churches/:churchId',
    guards: ['access', 'user', 'owner', 'subscription'],
    note: '소유자만 수정, 유효한 구독 필요',
  },
]);
