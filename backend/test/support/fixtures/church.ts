import { addYears } from 'date-fns';
import { DataSource } from 'typeorm';
import { ChurchJoinRequestStatusEnum } from '../../../src/church-join/const/church-join-request-status.enum';
import { ChurchJoinModel } from '../../../src/church-join/entity/church-join.entity';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import { hashPhone } from '../../../src/common/utils/encryption.util';
import { MemberModel } from '../../../src/members/entity/member.entity';
import { DomainAction } from '../../../src/permission/const/domain-action.enum';
import { DomainType } from '../../../src/permission/const/domain-type.enum';
import { PermissionTemplateModel } from '../../../src/permission/entity/permission-template.entity';
import { PermissionUnitModel } from '../../../src/permission/entity/permission-unit.entity';
import { PlanMemberSize } from '../../../src/subscription/const/plan-member-size.enum';
import { SubscriptionPlan } from '../../../src/subscription/const/subscription-plan.enum';
import { SubscriptionStatus } from '../../../src/subscription/const/subscription-status.enum';
import { SubscriptionModel } from '../../../src/subscription/entity/subscription.entity';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';
import { createUser } from './user';

// 교회 가입 코드·권한 템플릿 이름을 호출마다 다르게 만드는 순번
let seq = 0;

// 무료체험 구독. SubscriptionDomainService.createFreeTrial 과 같은 값 (교회 생성 전 상태: pending)
export function createTrialSubscription(
  ds: DataSource,
  user: UserModel,
  overrides: Partial<SubscriptionModel> = {},
): Promise<SubscriptionModel> {
  const now = new Date();
  return ds.getRepository(SubscriptionModel).save({
    userId: user.id,
    isCurrent: true,
    currentPlan: SubscriptionPlan.FREE_TRIAL,
    status: SubscriptionStatus.PENDING,
    currentPeriodStart: now,
    currentPeriodEnd: addYears(now, 100),
    isFreeTrial: true,
    maxMembers: PlanMemberSize[SubscriptionPlan.FREE_TRIAL],
    paymentSuccess: true,
    ...overrides,
  });
}

// 교인 1명 (NOT NULL 컬럼: churchId, name, mobilePhone, mobilePhoneHash). 교회 memberCount 는 바꾸지 않는다
export function createMember(
  ds: DataSource,
  church: ChurchModel,
  overrides: Partial<MemberModel> = {},
): Promise<MemberModel> {
  const mobilePhone = overrides.mobilePhone ?? '01000000000';
  return ds.getRepository(MemberModel).save({
    churchId: church.id,
    name: '테스트교인',
    mobilePhone,
    mobilePhoneHash: hashPhone(mobilePhone),
    ...overrides,
  });
}

// POST /churches(ChurchesService.createChurch) 결과와 같은 상태:
// 구독 active, 교회(고유 6자 가입 코드, ownerUserId, subscriptionId, memberCount 1), 소유자 교인, ChurchUser(owner, 권한 활성, 교인 연결),
// user.role owner. 무료체험을 거쳐 교회를 만들므로 hasUsedFreeTrial 도 true (UserDomainService.startFreeTrial)
export async function createChurchWithOwner(
  ds: DataSource,
  opts: {
    owner?: Partial<UserModel>;
    church?: Partial<ChurchModel>;
    subscription?: Partial<SubscriptionModel>;
  } = {},
): Promise<{
  owner: UserModel;
  church: ChurchModel;
  subscription: SubscriptionModel;
  ownerChurchUser: ChurchUserModel;
  ownerMember: MemberModel;
}> {
  const owner = await createUser(ds, {
    role: UserRole.OWNER,
    hasUsedFreeTrial: true,
    ...opts.owner,
  });
  const subscription = await createTrialSubscription(ds, owner, {
    status: SubscriptionStatus.ACTIVE,
    ...opts.subscription,
  });
  const church = await ds.getRepository(ChurchModel).save({
    name: '테스트교회',
    joinCode: `C${String(++seq).padStart(5, '0')}`,
    ownerUserId: owner.id,
    subscriptionId: subscription.id,
    memberCount: 1,
    ...opts.church,
  });
  const ownerMember = await createMember(ds, church, {
    name: owner.name,
    mobilePhone: owner.mobilePhone,
  });
  const ownerChurchUser = await ds.getRepository(ChurchUserModel).save({
    churchId: church.id,
    userId: owner.id,
    memberId: ownerMember.id,
    role: ChurchUserRole.OWNER,
    isPermissionActive: true,
    joinedAt: new Date(),
  });

  return { owner, church, subscription, ownerChurchUser, ownerMember };
}

// 교회 관리자. 기본값은 ChurchManagerGuard 를 통과하는 상태(권한 활성, 교인 연결).
// units 를 주면 시드된 permission_unit 으로 권한 템플릿을 만들어 배정한다(배정된 상태라 템플릿 memberCount 1)
export async function createManager(
  ds: DataSource,
  church: ChurchModel,
  opts: {
    user?: Partial<UserModel>;
    churchUser?: Partial<ChurchUserModel>;
    units?: Array<[DomainType, DomainAction]>;
    linkMember?: boolean;
  } = {},
): Promise<{
  user: UserModel;
  churchUser: ChurchUserModel;
  member: MemberModel | null;
  template: PermissionTemplateModel | null;
}> {
  const user = await createUser(ds, { role: UserRole.MANAGER, ...opts.user });
  const member =
    opts.linkMember === false
      ? null
      : await createMember(ds, church, {
          name: user.name,
          mobilePhone: user.mobilePhone,
        });

  let template: PermissionTemplateModel | null = null;
  if (opts.units) {
    // 빈 배열을 where 로 넘기면 조건 없이 전체 유닛이 조회되므로 따로 처리한다
    const permissionUnits =
      opts.units.length === 0
        ? []
        : await ds.getRepository(PermissionUnitModel).find({
            where: opts.units.map(([domain, action]) => ({ domain, action })),
          });
    template = await ds.getRepository(PermissionTemplateModel).save({
      churchId: church.id,
      title: `테스트권한${++seq}`,
      memberCount: 1,
      permissionUnits,
    });
  }

  const churchUser = await ds.getRepository(ChurchUserModel).save({
    churchId: church.id,
    userId: user.id,
    memberId: member?.id ?? null,
    role: ChurchUserRole.MANAGER,
    isPermissionActive: true,
    joinedAt: new Date(),
    permissionTemplateId: template?.id ?? null,
    ...opts.churchUser,
  });

  return { user, churchUser, member, template };
}

// 교회 일반 교인 계정 (ChurchUser role member, 교인 연결). ChurchUserDomainService.createChurchUser 처럼 member 는 권한 비활성
export async function createChurchMemberUser(
  ds: DataSource,
  church: ChurchModel,
  opts: { user?: Partial<UserModel> } = {},
): Promise<{
  user: UserModel;
  churchUser: ChurchUserModel;
  member: MemberModel;
}> {
  const user = await createUser(ds, { role: UserRole.MEMBER, ...opts.user });
  const member = await createMember(ds, church, {
    name: user.name,
    mobilePhone: user.mobilePhone,
  });
  const churchUser = await ds.getRepository(ChurchUserModel).save({
    churchId: church.id,
    userId: user.id,
    memberId: member.id,
    role: ChurchUserRole.MEMBER,
    isPermissionActive: false,
    joinedAt: new Date(),
  });

  return { user, churchUser, member };
}

// 대기 중인 교회 가입 신청
export function createJoinRequest(
  ds: DataSource,
  church: ChurchModel,
  user: UserModel,
  overrides: Partial<ChurchJoinModel> = {},
): Promise<ChurchJoinModel> {
  return ds.getRepository(ChurchJoinModel).save({
    churchId: church.id,
    userId: user.id,
    status: ChurchJoinRequestStatusEnum.PENDING,
    ...overrides,
  });
}
