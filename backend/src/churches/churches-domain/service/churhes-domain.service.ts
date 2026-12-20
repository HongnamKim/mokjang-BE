import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { IChurchesDomainService } from '../interface/churches-domain.service.interface';
import { CreateChurchDto } from '../../dto/request/create-church.dto';
import {
  DeleteResult,
  FindOptionsRelations,
  In,
  LessThan,
  QueryFailedError,
  QueryRunner,
  Repository,
  UpdateResult,
} from 'typeorm';
import { ChurchModel, ManagementCountType } from '../../entity/church.entity';
import { UpdateChurchDto } from '../../dto/request/update-church.dto';
import { RequestLimitValidationType } from '../../../request-info/types/request-limit-validation-result';
import { ChurchException } from '../../const/exception/church.exception';
import { UserModel } from '../../../user/entity/user.entity';
import { ChurchUserModel } from '../../../church-user/entity/church-user.entity';
import { SubscriptionModel } from '../../../subscription/entity/subscription.entity';
import { SubscriptionStatus } from '../../../subscription/const/subscription-status.enum';
import { subMonths } from 'date-fns';
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterTypeOrm } from '@nestjs-cls/transactional-adapter-typeorm';

@Injectable()
export class ChurchesDomainService implements IChurchesDomainService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterTypeOrm>,
  ) {}

  private getChurchRepository(qr?: QueryRunner) {
    return qr
      ? qr.manager.getRepository(ChurchModel)
      : this.txHost.tx.getRepository(ChurchModel);
  }

  async findAllChurches(): Promise<ChurchModel[]> {
    const churchRepository = this.getChurchRepository();

    return churchRepository.find({
      relations: { subscription: true },
      select: {
        id: true,
        createdAt: true,
      },
      take: 5,
    });
  }

  async createChurch(
    dto: CreateChurchDto,
    ownerUser: UserModel,
    subscription: SubscriptionModel,
    qr: QueryRunner,
  ): Promise<ChurchModel> {
    const churchRepository = this.getChurchRepository(qr);

    const isDuplicated = await churchRepository.findOne({
      where: {
        name: dto.name,
        identifyNumber: dto.identifyNumber,
      },
    });

    if (isDuplicated) {
      throw new ConflictException(ChurchException.ALREADY_EXIST);
    }

    return churchRepository.save({
      ...dto,
      subscriptionId: subscription.id,
      ownerUserId: ownerUser.id,
      joinCode: await this.generateUniqueChurchCode(churchRepository),
    });
  }

  createTrialChurch(
    user: UserModel,
    subscription: SubscriptionModel,
    qr: QueryRunner,
  ): Promise<ChurchModel> {
    if (subscription.status !== SubscriptionStatus.PENDING) {
      throw new ConflictException();
    }

    const repository = this.getChurchRepository(qr);

    return repository.save({
      subscriptionId: subscription.id,
      name: `${user.name}님의 체험교회`,
      ownerUserId: user.id,
      isFreeTrial: true,
    });
  }

  private async generateUniqueChurchCode(
    churchRepo: Repository<ChurchModel>,
  ): Promise<string> {
    let code: string;
    let exists = true;

    do {
      code = this.generateChurchJoinCode();
      exists = await churchRepo.exists({ where: { joinCode: code } });
    } while (exists);

    return code;
  }

  private generateChurchJoinCode(length = 6): string {
    const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    let code = '';

    for (let i = 0; i < length; i++) {
      code += CHARSET[Math.floor(Math.random() * CHARSET.length)];
    }

    return code;
  }

  async deleteChurch(
    church: ChurchModel,
    qr?: QueryRunner,
  ): Promise<UpdateResult> {
    const churchRepository = this.getChurchRepository(qr);

    const result = await churchRepository.update(
      { id: church.id },
      {
        joinCode: null,
        subscriptionId: null,
        deletedAt: new Date(),
        ownerUserId: null,
      },
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.DELETE_ERROR);
    }

    return result;
  }

  deleteChurchCascade(
    church: ChurchModel,
    qr: QueryRunner,
  ): Promise<DeleteResult> {
    const repository = this.getChurchRepository(qr);

    return repository.delete({ id: church.id });
  }

  async findChurchById(id: number, qr?: QueryRunner): Promise<ChurchModel> {
    const churchRepository = this.getChurchRepository(qr);

    const church = await churchRepository.findOne({
      where: {
        id,
      },
      relations: {
        subscription: true,
      },
      select: {
        subscription: {
          status: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          nextBillingDate: true,
          isFreeTrial: true,
          trialEndsAt: true,
        },
      },
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND);
    }

    return church;
  }

  async findChurchByJoinCode(joinCode: string): Promise<ChurchModel> {
    const repository = this.getChurchRepository();

    const church = await repository.findOne({
      where: {
        joinCode,
      },
      select: {
        id: true,
        name: true,
        pastor: true,
        phone: true,
        denomination: true,
        address: true,
        detailAddress: true,
        memberCount: true,
      },
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND);
    }

    return church;
  }

  async findChurchModelByJoinCode(
    joinCode: string,
    qr?: QueryRunner,
    relationOptions?: FindOptionsRelations<ChurchModel>,
  ): Promise<ChurchModel> {
    const churchesRepository = this.getChurchRepository(qr);

    const church = await churchesRepository.findOne({
      where: {
        joinCode,
      },
      relations: relationOptions,
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND);
    }

    return church;
  }

  async findChurchModelById(
    id: number,
    qr?: QueryRunner,
    relationOptions?: FindOptionsRelations<ChurchModel>,
  ): Promise<ChurchModel> {
    const churchRepository = this.getChurchRepository(qr);

    const church = await churchRepository.findOne({
      where: {
        id,
      },
      relations: relationOptions,
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND);
    }

    return church;
  }

  async findChurchModelByOwner(
    ownerUser: UserModel,
    qr?: QueryRunner,
    relationOptions?: FindOptionsRelations<ChurchModel>,
  ): Promise<ChurchModel> {
    const repository = this.getChurchRepository(qr);

    const church = await repository.findOne({
      where: {
        ownerUserId: ownerUser.id,
      },
      relations: relationOptions,
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND);
    }

    return church;
  }

  async isExistChurch(id: number, qr?: QueryRunner): Promise<boolean> {
    const churchRepository = this.getChurchRepository(qr);

    const church = await churchRepository.findOne({ where: { id } });

    return !!church;
  }

  async updateChurch(
    church: ChurchModel,
    dto: UpdateChurchDto,
  ): Promise<ChurchModel> {
    const churchRepository = this.getChurchRepository();

    const result = await churchRepository.update(
      {
        id: church.id,
      },
      {
        ...dto,
      },
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return this.findChurchById(church.id);
  }

  async updateSubscription(
    church: ChurchModel,
    subscription: SubscriptionModel,
    qr?: QueryRunner,
  ) {
    const repository = this.getChurchRepository(qr);

    if (church.memberCount > subscription.maxMembers) {
      throw new ConflictException();
    }

    const result = await repository.update(
      {
        id: church.id,
      },
      {
        subscriptionId: subscription.id,
      },
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  async updateChurchJoinCode(
    church: ChurchModel,
    newCode: string,
    qr: QueryRunner | undefined,
  ): Promise<UpdateResult> {
    try {
      const churchRepository = this.getChurchRepository(qr);

      return await churchRepository.update(
        { id: church.id },
        { joinCode: newCode },
      );
    } catch (e) {
      if (e instanceof QueryFailedError && (e as any).code === '23505') {
        // 23505 = unique_violation (Postgres 기준)
        throw new ConflictException(ChurchException.ALREADY_EXIST_JOIN_CODE);
      }

      throw e; // 다른 에러는 그대로 전파
    }
  }

  updateRequestAttempts(
    church: ChurchModel,
    validationResultType:
      | RequestLimitValidationType.INIT
      | RequestLimitValidationType.INCREASE,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const churchRepository = this.getChurchRepository(qr);

    return churchRepository.update(
      { id: church.id },
      {
        lastRequestDate: new Date(),
        dailyRequestAttempts:
          validationResultType === RequestLimitValidationType.INCREASE
            ? () => 'dailyRequestAttempts + 1'
            : 1,
      },
    );
  }

  async transferOwner(
    church: ChurchModel,
    newOwnerChurchUser: ChurchUserModel,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getChurchRepository(qr);

    const result = await repository.update(
      {
        id: church.id,
      },
      {
        ownerUserId: newOwnerChurchUser.userId,
      },
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  /*async getChurchOwnerIds(
    churchId: number,
    qr?: QueryRunner,
  ): Promise<number[]> {
    const churchRepository = this.getChurchRepository(qr);

    const church = await churchRepository.findOne({
      where: {
        id: churchId,
      },
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND);
    }

    return [church.ownerUserId];
  }*/

  /*async getChurchManagerIds(
    churchId: number,
    qr?: QueryRunner,
  ): Promise<number[]> {
    const churchRepository = this.getChurchRepository(qr);

    const church = await churchRepository.findOne({
      where: {
        id: churchId,
      },
      relations: {
        churchUsers: true,
      },
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND);
    }

    return church.churchUsers
      .filter(
        (user) =>
          user.role === ChurchUserRole.MANAGER ||
          user.role === ChurchUserRole.OWNER,
      )
      .map((manager) => manager.id);
  }*/

  async incrementMemberCount(
    church: ChurchModel,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const churchesRepository = this.getChurchRepository(qr);

    const result = await churchesRepository.increment(
      { id: church.id },
      'memberCount',
      1,
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  async decrementMemberCount(
    church: ChurchModel,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const churchesRepository = this.getChurchRepository(qr);

    const result = await churchesRepository.decrement(
      { id: church.id },
      'memberCount',
      1,
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  async dummyMemberCount(
    church: ChurchModel,
    count: number,
    qr?: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getChurchRepository(qr);

    const result = await repository.increment(
      { id: church.id },
      'memberCount',
      count,
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  async decrementManagementCount(
    church: ChurchModel,
    countType: ManagementCountType,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getChurchRepository(qr);

    const result = await repository.decrement(
      {
        id: church.id,
      },
      countType,
      1,
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  async incrementManagementCount(
    church: ChurchModel,
    countType: ManagementCountType,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getChurchRepository(qr);

    const result = await repository.increment({ id: church.id }, countType, 1);

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  async refreshManagementCount(
    church: ChurchModel,
    countType: ManagementCountType,
    refreshCount: number,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getChurchRepository(qr);

    const result = await repository.update(
      {
        id: church.id,
      },
      {
        [countType]: refreshCount,
      },
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ChurchException.UPDATE_ERROR);
    }

    return result;
  }

  async findTrialChurchByUserId(
    user: UserModel,
    qr: QueryRunner,
  ): Promise<ChurchModel> {
    const repository = this.getChurchRepository(qr);

    const church = await repository.findOne({
      where: {
        ownerUserId: user.id,
        isFreeTrial: true,
      },
    });

    if (!church) {
      throw new NotFoundException(ChurchException.NOT_FOUND_TRIAL_CHURCH);
    }

    return church;
  }

  async cleanupExpiredTrials(
    expiredChurches: ChurchModel[],
    qr?: QueryRunner,
  ): Promise<DeleteResult> {
    const repository = this.getChurchRepository(qr);

    const result = await repository.delete({
      id: In(expiredChurches.map((c) => c.id)),
    });

    if (result.affected !== expiredChurches.length) {
      throw new InternalServerErrorException(
        ChurchException.EXPIRE_TRIAL_ERROR,
      );
    }

    return result;
  }

  async findWorshipNotificationTargets(
    targetChurchIds: number[],
    qr?: QueryRunner,
  ): Promise<ChurchModel[]> {
    const repository = this.getChurchRepository();

    return repository.find({
      where: {
        id: In(targetChurchIds),
      },
      select: {
        id: true,
      },
    });
  }

  cleanUpChurch(): Promise<DeleteResult> {
    const repository = this.getChurchRepository();

    const pivotDate = subMonths(new Date(), 3);

    return repository.delete({
      deletedAt: LessThan(pivotDate),
    });
  }
}
