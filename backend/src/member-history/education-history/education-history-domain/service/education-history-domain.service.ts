import { Injectable } from '@nestjs/common';
import { IEducationHistoryDomainService } from '../interface/education-history-domain.service.interface';
import { FindOptionsWhere, QueryRunner } from 'typeorm';
import { MemberModel } from '../../../../members/entity/member.entity';
import { GetEducationHistoryDto } from '../../dto/get-education-history.dto';
import { EducationEnrollmentModel } from '../../../../educations/education-enrollment/entity/education-enrollment.entity';
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterTypeOrm } from '@nestjs-cls/transactional-adapter-typeorm';

@Injectable()
export class EducationHistoryDomainService
  implements IEducationHistoryDomainService
{
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterTypeOrm>,
  ) {}

  private getEducationEnrollmentsRepository(qr?: QueryRunner) {
    return qr
      ? qr.manager.getRepository(EducationEnrollmentModel)
      : this.txHost.tx.getRepository(EducationEnrollmentModel);
  }

  async paginateEducationHistory(
    member: MemberModel,
    dto: GetEducationHistoryDto,
    qr?: QueryRunner,
  ) {
    const educationEnrollmentsRepository =
      this.getEducationEnrollmentsRepository(qr);

    const findOptionsWhere: FindOptionsWhere<EducationEnrollmentModel> = {
      memberId: member.id,
      status: dto.status,
    };

    return educationEnrollmentsRepository.find({
      where: findOptionsWhere,
      relations: {
        educationTerm: true,
      },
      order: {
        educationTerm: {
          endDate: dto.orderDirection,
          startDate: dto.orderDirection,
        },
      },
      take: dto.take,
      skip: dto.take * (dto.page - 1),
    });

    /*const [educationHistories, totalCount] = await Promise.all([
      educationEnrollmentsRepository.find({
        where: findOptionsWhere,
        relations: {
          educationTerm: true,
        },
        order: {
          educationTerm: {
            endDate: dto.orderDirection,
            startDate: dto.orderDirection,
          },
        },
        take: dto.take,
        skip: dto.take * (dto.page - 1),
      }),
      educationEnrollmentsRepository.count({
        where: findOptionsWhere,
      }),
    ]);

    return { educationHistories, totalCount };*/
  }
}
