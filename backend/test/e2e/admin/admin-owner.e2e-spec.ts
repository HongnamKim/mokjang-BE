/**
 * admin 도메인 교회 소유자 변경: 어드민 화면이 부르는 AdminService.changeOwner 가 소유자 변경과 작업 기록을 한 트랜잭션으로 묶는지 검증한다.
 * (화면·로그인·입력 검증은 src/admin 의 단위 테스트, 교회 소유자가 직접 넘기는 PATCH /churches/:churchId/owner 는 churches-update.e2e-spec.ts 담당)
 */
import { AdminLogModel } from '../../../src/admin/entity/admin-log.entity';
import { AdminService } from '../../../src/admin/service/admin.service';
import { ChurchUserModel } from '../../../src/church-user/entity/church-user.entity';
import { ChurchModel } from '../../../src/churches/entity/church.entity';
import {
  ChurchUserRole,
  UserRole,
} from '../../../src/user/const/user-role.enum';
import { UserModel } from '../../../src/user/entity/user.entity';
import { useTestApp } from '../../support/app';
import {
  createChurchWithOwner,
  createManager,
  createUser,
} from '../../support/fixtures';

const getCtx = useTestApp();

/**
 * AdminService.changeOwner
 *
 * [비즈니스 정책]
 * - 교회의 관리자를 새 소유자로 바꾸고, 기존 소유자는 ChurchUser manager·User.role member 가 된다
 *   (ChurchesService.transferOwner. 두 role 이 다른 것은 churches-update.e2e-spec.ts 의 [확인 필요] 참고)
 * - 누가 왜 바꿨는지 AdminLog 에 남긴다. 기록을 남기지 못하면 소유자도 바뀌지 않는다
 *
 * [근거] src/admin/service/admin.service.ts(changeOwner), src/churches/service/churches.service.ts(transferOwner)
 */
describe('AdminService.changeOwner', () => {
  const REASON = '소유자 요청';

  const arrange = async () => {
    const { dataSource } = getCtx();
    const { church, owner, ownerChurchUser } =
      await createChurchWithOwner(dataSource);
    const manager = await createManager(dataSource, church);
    return { church, owner, ownerChurchUser, manager };
  };

  const changeOwner = (
    adminUserId: number,
    churchId: number,
    churchUserId: number,
  ) =>
    getCtx()
      .moduleRef.get(AdminService)
      .changeOwner(adminUserId, churchId, churchUserId, REASON);

  // 소유자 관련 값 5개를 한 번에 읽는다
  const readOwnership = async ({
    church,
    owner,
    ownerChurchUser,
    manager,
  }: Awaited<ReturnType<typeof arrange>>) => {
    const { dataSource } = getCtx();
    const users = dataSource.getRepository(UserModel);
    const churchUsers = dataSource.getRepository(ChurchUserModel);
    return {
      ownerUserId: (
        await dataSource
          .getRepository(ChurchModel)
          .findOneByOrFail({ id: church.id })
      ).ownerUserId,
      roles: [
        (await users.findOneByOrFail({ id: owner.id })).role,
        (await users.findOneByOrFail({ id: manager.user.id })).role,
      ],
      churchUserRoles: [
        (await churchUsers.findOneByOrFail({ id: ownerChurchUser.id })).role,
        (await churchUsers.findOneByOrFail({ id: manager.churchUser.id })).role,
      ],
    };
  };

  // 검증: 소유자 변경과 작업 기록이 함께 저장된다
  // 준비: 교회 + 소유자 + 관리자, 교회와 무관한 어드민 사용자
  // 기대: 교회 ownerUserId 는 관리자, User.role 은 member·owner, ChurchUser.role 은 manager·owner 가 되고, AdminLog 1행(어드민 id·교회 id·사유)
  it('관리자 지정 → 소유자 변경, 작업 기록 1건', async () => {
    const scene = await arrange();
    const admin = await createUser(getCtx().dataSource);

    await changeOwner(admin.id, scene.church.id, scene.manager.churchUser.id);

    expect(await readOwnership(scene)).toEqual({
      ownerUserId: scene.manager.user.id,
      roles: [UserRole.MEMBER, UserRole.OWNER],
      churchUserRoles: [ChurchUserRole.MANAGER, ChurchUserRole.OWNER],
    });
    const logs = await getCtx().dataSource.getRepository(AdminLogModel).find();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      adminUserId: admin.id,
      churchId: scene.church.id,
      reason: REASON,
    });
  });

  // 검증: 작업 기록 저장이 실패하면 먼저 실행된 소유자 변경도 롤백된다
  // 준비: 교회 + 소유자 + 관리자, 존재하지 않는 어드민 id (AdminLog 저장이 FK 오류로 실패한다)
  // 기대: 예외, 소유자 관련 값 그대로, AdminLog 0행
  it('작업 기록 저장 실패 → 소유자도 바뀌지 않음', async () => {
    const scene = await arrange();
    const before = await readOwnership(scene);

    await expect(
      changeOwner(999999, scene.church.id, scene.manager.churchUser.id),
    ).rejects.toThrow('foreign key');

    expect(await readOwnership(scene)).toEqual(before);
    expect(await getCtx().dataSource.getRepository(AdminLogModel).count()).toBe(
      0,
    );
  });
});
