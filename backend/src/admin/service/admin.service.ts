import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Cache, CACHE_MANAGER } from '@nestjs/cache-manager';
import { InjectRepository } from '@nestjs/typeorm';
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterTypeOrm } from '@nestjs-cls/transactional-adapter-typeorm';
import { DataSource, ILike, Repository } from 'typeorm';
import { ChurchUserModel } from '../../church-user/entity/church-user.entity';
import { ChurchModel } from '../../churches/entity/church.entity';
import { ChurchesService } from '../../churches/service/churches.service';
import { MemberModel } from '../../members/entity/member.entity';
import { SubscriptionModel } from '../../subscription/entity/subscription.entity';
import {
  ChurchUserManagers,
  ChurchUserRole,
} from '../../user/const/user-role.enum';
import { UserModel } from '../../user/entity/user.entity';
import {
  ADMIN_MEMBER_LIMIT_MAX,
  ADMIN_PAGE_SIZE,
  ADMIN_REASON_MAX_LENGTH,
} from '../const/admin.const';
import { AdminLogModel } from '../entity/admin-log.entity';
import { AdminInputException } from '../exception/admin-input.exception';
import { escapeLike, formatNumber } from '../util/admin-format.util';
import { hashPhone } from '../../common/utils/encryption.util';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(ChurchModel)
    private readonly churchRepository: Repository<ChurchModel>,
    @InjectRepository(MemberModel)
    private readonly memberRepository: Repository<MemberModel>,
    @InjectRepository(ChurchUserModel)
    private readonly churchUserRepository: Repository<ChurchUserModel>,
    @InjectRepository(UserModel)
    private readonly userRepository: Repository<UserModel>,
    @InjectRepository(AdminLogModel)
    private readonly adminLogRepository: Repository<AdminLogModel>,

    private readonly churchesService: ChurchesService,
    private readonly dataSource: DataSource,
    private readonly txHost: TransactionHost<TransactionalAdapterTypeOrm>,
    @Inject(CACHE_MANAGER)
    private readonly cache: Cache,
  ) {}

  async findChurches(name: string, requestedPage: number) {
    const where = name ? { name: ILike(`%${escapeLike(name)}%`) } : {};
    const total = await this.churchRepository.countBy(where);
    const { page, lastPage, skip } = this.getPaging(total, requestedPage);

    const items = await this.churchRepository.find({
      where,
      relations: { ownerUser: true, subscription: true },
      order: { id: 'DESC' },
      skip,
      take: ADMIN_PAGE_SIZE,
    });

    return {
      total,
      page,
      lastPage,
      items,
      counts: await this.countMembers(items.map(({ id }) => id)),
    };
  }

  async findChurch(churchId: number) {
    const church = await this.getChurch(churchId);

    const [counts, churchUsers, logs] = await Promise.all([
      this.countMembers([churchId]),
      this.churchUserRepository.find({
        where: { churchId, role: ChurchUserManagers },
        relations: { user: true },
        order: { id: 'ASC' },
      }),
      this.adminLogRepository.find({
        where: { churchId },
        order: { id: 'DESC' },
      }),
    ]);

    const isOwner = ({ role }: ChurchUserModel) =>
      role === ChurchUserRole.OWNER;

    return {
      church,
      memberCount: counts.get(churchId) ?? 0,
      managers: [
        ...churchUsers.filter(isOwner),
        ...churchUsers.filter((churchUser) => !isOwner(churchUser)),
      ],
      logs,
    };
  }

  async findUsers(keyword: string, requestedPage: number) {
    const query = this.getUserQuery();

    if (/^[\d\s-]+$/.test(keyword)) {
      query.where('user.mobilePhoneHash = :phoneHash', {
        phoneHash: hashPhone(keyword),
      });
    } else if (keyword) {
      query.where('user.name ILIKE :keyword', {
        keyword: `%${escapeLike(keyword)}%`,
      });
    }

    const total = await query.getCount();
    const { page, lastPage, skip } = this.getPaging(total, requestedPage);
    const items = await query
      .orderBy('user.id', 'DESC')
      .skip(skip)
      .take(ADMIN_PAGE_SIZE)
      .getMany();

    return { total, page, lastPage, items };
  }

  async findUser(userId: number) {
    const user = await this.getUserQuery()
      .where('user.id = :userId', { userId })
      .getOne();

    if (!user) {
      throw new NotFoundException('회원을 찾을 수 없습니다.');
    }

    return user;
  }

  async changeMemberLimit(
    adminUserId: number,
    churchId: number,
    max: string,
    reason: string,
  ) {
    const { subscription } = await this.getChurch(churchId);

    if (!subscription) {
      throw new BadRequestException(
        '구독이 없는 교회는 한도를 바꿀 수 없습니다.',
      );
    }

    const memberCount = (await this.countMembers([churchId])).get(churchId);
    const maxMembers = this.validateMax(
      max,
      subscription.maxMembers,
      memberCount ?? 0,
    );
    const validReason = this.validateReason(reason);

    await this.dataSource.transaction(async (manager) => {
      await manager.update(SubscriptionModel, subscription.id, { maxMembers });
      await manager.insert(AdminLogModel, {
        adminUserId,
        churchId,
        content: `교인 한도 ${formatNumber(subscription.maxMembers)}명 → ${formatNumber(maxMembers)}명`,
        reason: validReason,
      });
    });

    // 권한 가드가 교회를 5분 동안 캐시하므로 지워야 바로 적용된다
    await this.cache.del(`church-${churchId}`);
  }

  async findNewOwner(churchId: number, churchUserId: number) {
    const churchUser = await this.churchUserRepository.findOne({
      where: { id: churchUserId, churchId, role: ChurchUserRole.MANAGER },
      relations: { user: true },
    });

    if (!churchUser) {
      throw new BadRequestException(
        '이 교회의 관리자만 소유자로 바꿀 수 있습니다.',
      );
    }

    return churchUser;
  }

  async changeOwner(
    adminUserId: number,
    churchId: number,
    churchUserId: number,
    reason: string,
  ) {
    const church = await this.getChurch(churchId);
    const newOwner = await this.findNewOwner(churchId, churchUserId);
    const validReason = this.validateReason(reason);

    const { ownerUserId, ownerUser } = church;

    await this.txHost.withTransaction(async () => {
      await this.churchesService.transferOwner(church, {
        newOwnerChurchUserId: churchUserId,
      });
      await this.txHost.tx.insert(AdminLogModel, {
        adminUserId,
        churchId,
        content: `소유자 ${ownerUser?.name} → ${newOwner.user.name}`,
        reason: validReason,
      });
    });

    await Promise.all(
      [
        `church-${churchId}`,
        `manager-${ownerUserId}`,
        `manager-${newOwner.userId}`,
      ].map((key) => this.cache.del(key)),
    );
  }

  private async getChurch(churchId: number) {
    const church = await this.churchRepository.findOne({
      where: { id: churchId },
      relations: { ownerUser: true, subscription: true },
    });

    if (!church) {
      throw new NotFoundException('교회를 찾을 수 없습니다.');
    }

    return church;
  }

  // 지금 속한 교회만 함께 조회한다. 나간 교회는 leftAt 이 있다
  private getUserQuery() {
    return this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect(
        'user.churchUser',
        'churchUser',
        'churchUser.leftAt IS NULL',
      )
      .leftJoinAndSelect('churchUser.church', 'church');
  }

  // church.memberCount 는 일부 등록 경로를 세지 않으므로 직접 센다
  private async countMembers(churchIds: number[]) {
    if (churchIds.length === 0) {
      return new Map<number, number>();
    }

    const rows = await this.memberRepository
      .createQueryBuilder('member')
      .select('member.churchId', 'churchId')
      .addSelect('COUNT(*)', 'count')
      .where('member.churchId IN (:...churchIds)', { churchIds })
      .groupBy('member.churchId')
      .getRawMany<{ churchId: number; count: string }>();

    return new Map(rows.map((row) => [row.churchId, Number(row.count)]));
  }

  private getPaging(total: number, requestedPage: number) {
    const lastPage = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
    const page = Math.min(requestedPage, lastPage);

    return { page, lastPage, skip: (page - 1) * ADMIN_PAGE_SIZE };
  }

  private validateMax(value: string, current: number, memberCount: number) {
    const max = /^\d+$/.test(value) ? Number(value) : 0;

    if (max < 1 || max > ADMIN_MEMBER_LIMIT_MAX) {
      throw new AdminInputException(
        'max',
        `한도는 1명 이상 ${formatNumber(ADMIN_MEMBER_LIMIT_MAX)}명 이하의 숫자로 입력해 주세요.`,
      );
    }

    if (max === current) {
      throw new AdminInputException(
        'max',
        '지금 한도와 같습니다. 다른 숫자를 입력해 주세요.',
      );
    }

    if (max < memberCount) {
      throw new AdminInputException(
        'max',
        `지금 교인이 ${formatNumber(memberCount)}명이라 그보다 적게 줄일 수 없습니다.`,
      );
    }

    return max;
  }

  private validateReason(value: string) {
    const reason = value.trim();

    if (!reason) {
      throw new AdminInputException('reason', '사유를 입력해 주세요.');
    }

    if (reason.length > ADMIN_REASON_MAX_LENGTH) {
      throw new AdminInputException(
        'reason',
        `사유는 ${ADMIN_REASON_MAX_LENGTH}자까지 쓸 수 있습니다.`,
      );
    }

    return reason;
  }
}
