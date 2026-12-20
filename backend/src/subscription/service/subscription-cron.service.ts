import { Inject, Injectable } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { ChurchModel } from '../../churches/entity/church.entity';
import {
  ISUBSCRIPTION_DOMAIN_SERVICE,
  ISubscriptionDomainService,
} from '../subscription-domain/interface/subscription-domain.service.interface';
import {
  IUSER_DOMAIN_SERVICE,
  IUserDomainService,
} from '../../user/user-domain/interface/user-domain.service.interface';
import {
  ICHURCHES_DOMAIN_SERVICE,
  IChurchesDomainService,
} from '../../churches/churches-domain/interface/churches-domain.service.interface';

@Injectable()
export class SubscriptionCronService {
  constructor(
    @Inject(IUSER_DOMAIN_SERVICE)
    private readonly userDomainService: IUserDomainService,
    @Inject(ICHURCHES_DOMAIN_SERVICE)
    private readonly churchesDomainService: IChurchesDomainService,
    @Inject(ISUBSCRIPTION_DOMAIN_SERVICE)
    private readonly subscriptionDomainService: ISubscriptionDomainService,
  ) {}

  @Transactional()
  async cleanupExpiredTrialsManual() {
    const expiredTrials =
      await this.subscriptionDomainService.findExpiredTrials();

    const expiredUserIds = expiredTrials
      .filter((trial) => trial.userId)
      .map((trial) => trial.userId) as number[];

    await this.userDomainService.expireTrials(expiredUserIds);

    const expiredChurches = expiredTrials
      .filter((trial) => trial.church)
      .map((trial) => trial.church) as ChurchModel[];

    await this.churchesDomainService.cleanupExpiredTrials(expiredChurches);

    await this.subscriptionDomainService.expireTrialSubscriptions(
      expiredTrials,
    );

    return { expiredCount: expiredTrials.length, timestamp: new Date() };
  }

  //@Cron()
  async cleanupExpiredTrialsAuto() {
    try {
      await this.cleanupExpiredTrialsManual();
    } catch {}
  }
}
