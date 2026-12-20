import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { IEducationReportDomainService } from '../interface/education-report-domain.service.interface';
import { EducationReportModel } from '../../entity/education-report.entity';
import {
  FindOptionsOrder,
  FindOptionsRelations,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  QueryRunner,
  UpdateResult,
} from 'typeorm';
import { MemberModel } from '../../../../members/entity/member.entity';
//import { EducationReportException } from '../../exception/education-report.exception';
import { ChurchUserModel } from '../../../../church-user/entity/church-user.entity';
import { differenceInDays } from 'date-fns';
import {
  MemberSummarizedRelation,
  MemberSummarizedSelect,
} from '../../../../members/const/member-find-options.const';
import { EducationModel } from '../../../../educations/education/entity/education.entity';
import { EducationTermModel } from '../../../../educations/education-term/entity/education-term.entity';
import { EducationSessionModel } from '../../../../educations/education-session/entity/education-session.entity';
import { ReportOrder } from '../../../base-report/const/report-order.enum';
import { GetEducationSessionReportDto } from '../../dto/session/request/get-education-session-report.dto';
import { UpdateEducationSessionReportDto } from '../../dto/session/request/update-education-session-report.dto';
import {
  EducationReportFindOptionsSelect,
  EducationReportsFindOptionsRelation,
  EducationReportsFindOptionsSelect,
} from '../../const/education-session-find-options.const';
import { EducationReportType } from '../../const/education-report-type.enum';
import { GetEducationTermReportsDto } from '../../dto/term/request/get-education-term-reports.dto';
import { BaseReportFindOptionsSelect } from '../../../base-report/const/base-report-find-options.const';
import { MAX_RECEIVER_COUNT } from '../../../base-report/const/report.constraints';
import { ReportException } from '../../../exception/report.exception';
import { AddConflictExceptionV2 } from '../../../../common/exception/add-conflict.exception';
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterTypeOrm } from '@nestjs-cls/transactional-adapter-typeorm';

@Injectable()
export class EducationReportDomainService
  implements IEducationReportDomainService
{
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterTypeOrm>,
  ) {}

  private getRepository(qr?: QueryRunner) {
    return qr
      ? qr.manager.getRepository(EducationReportModel)
      : this.txHost.tx.getRepository(EducationReportModel);
  }

  async findEducationSessionReports(
    receiver: MemberModel,
    dto: GetEducationSessionReportDto,
  ): Promise<EducationReportModel[]> {
    const repository = this.getRepository();

    const order: FindOptionsOrder<EducationReportModel> =
      dto.order === ReportOrder.START_DATE || dto.order === ReportOrder.END_DATE
        ? {
            educationSession: {
              [dto.order]: dto.orderDirection,
            },
            id: dto.orderDirection,
          }
        : {
            [dto.order]: dto.orderDirection,
            id: dto.orderDirection,
          };

    return repository.find({
      where: {
        receiverId: receiver.id,
        isRead: dto.isRead && dto.isRead,
        isConfirmed: dto.isConfirmed && dto.isConfirmed,
        educationReportType: EducationReportType.SESSION,
      },
      order,
      relations: EducationReportsFindOptionsRelation,
      select: EducationReportsFindOptionsSelect,
    });
  }

  async findEducationTermReports(
    receiver: MemberModel,
    dto: GetEducationTermReportsDto,
  ) {
    const repository = this.getRepository();

    const order: FindOptionsOrder<EducationReportModel> =
      dto.order === ReportOrder.START_DATE || dto.order === ReportOrder.END_DATE
        ? {
            educationTerm: {
              [dto.order]: dto.orderDirection,
            },
          }
        : {
            [dto.order]: dto.orderDirection,
          };

    return repository.find({
      where: {
        receiverId: receiver.id,
        isRead: dto.isRead && dto.isRead,
        isConfirmed: dto.isConfirmed && dto.isConfirmed,
        educationReportType: EducationReportType.TERM,
      },
      relations: {
        educationTerm: {
          inCharge: MemberSummarizedRelation,
        },
      },
      select: {
        ...BaseReportFindOptionsSelect,
        educationId: true,
        educationTermId: true,
        educationTerm: {
          id: true,
          educationName: true,
          term: true,
          startDate: true,
          endDate: true,
          status: true,
          inCharge: MemberSummarizedSelect,
        },
      },
      order,
      take: dto.take,
      skip: dto.take * (dto.page - 1),
    });
  }

  async createEducationSessionReports(
    education: EducationModel,
    educationTerm: EducationTermModel,
    educationSession: EducationSessionModel,
    receivers: ChurchUserModel[],
    qr: QueryRunner,
  ) {
    const repository = this.getRepository(qr);

    const oldReports = await repository.find({
      where: {
        educationSessionId: educationSession.id,
        educationReportType: EducationReportType.SESSION,
      },
      select: {
        receiverId: true,
      },
    });

    const oldReceiverIds = new Set(
      oldReports.map((oldReport) => oldReport.receiverId),
    );

    if (oldReports.length + receivers.length > MAX_RECEIVER_COUNT) {
      throw new ConflictException(ReportException.EXCEED_RECEIVERS);
    }

    const failed: { receiverName: string; reason: string }[] = [];

    for (const receiver of receivers) {
      if (oldReceiverIds.has(receiver.member.id)) {
        failed.push({
          receiverName: receiver.member.name,
          reason: ReportException.ALREADY_REPORTED_MEMBER,
        });
      }
    }

    if (failed.length > 0) {
      throw new AddConflictExceptionV2(
        ReportException.FAIL_ADD_REPORT_RECEIVERS,
        failed,
      );
    }

    const reports = receivers.map((receiver) =>
      repository.create({
        educationId: education.id,
        educationTermId: educationTerm.id,
        educationSession: educationSession,
        educationReportType: EducationReportType.SESSION,
        receiver: receiver.member,
        reportedAt: new Date(),
        isRead: false,
        isConfirmed: false,
      }),
    );

    return repository.save(reports);
  }

  async createEducationTermReports(
    education: EducationModel,
    educationTerm: EducationTermModel,
    newReceivers: ChurchUserModel[],
    qr: QueryRunner,
  ) {
    const repository = this.getRepository(qr);

    const oldReports = await repository.find({
      where: {
        educationTermId: educationTerm.id,
        educationReportType: EducationReportType.TERM,
      },
      select: {
        receiverId: true,
      },
    });

    const oldReceiverIds = new Set(
      oldReports.map((oldReport) => oldReport.receiverId),
    );

    if (oldReports.length + newReceivers.length > MAX_RECEIVER_COUNT) {
      throw new ConflictException(ReportException.EXCEED_RECEIVERS);
    }

    const failed: { receiverName: string; reason: string }[] = [];

    for (const receiver of newReceivers) {
      if (oldReceiverIds.has(receiver.member.id)) {
        failed.push({
          receiverName: receiver.member.name,
          reason: ReportException.ALREADY_REPORTED_MEMBER,
        });
      }
    }

    if (failed.length > 0) {
      throw new AddConflictExceptionV2(
        ReportException.FAIL_ADD_REPORT_RECEIVERS,
        failed,
      );
    }

    const reports = repository.create(
      newReceivers.map((receiver) => ({
        educationReportType: EducationReportType.TERM,
        educationId: education.id,
        educationTermId: educationTerm.id,
        receiver: receiver.member,
        reportedAt: new Date(),
        isRead: false,
        isConfirmed: false,
      })),
    );

    return repository.save(reports);
  }

  async findEducationSessionReportModelById(
    receiver: MemberModel,
    reportId: number,
    qr?: QueryRunner,
    relationOptions?: FindOptionsRelations<EducationReportModel>,
  ): Promise<EducationReportModel> {
    const repository = this.getRepository(qr);

    const report = await repository.findOne({
      where: {
        receiverId: receiver.id,
        id: reportId,
      },
      relations: relationOptions,
    });

    if (!report) {
      throw new NotFoundException(ReportException.NOT_FOUND);
    }

    return report;
  }

  async findEducationTermReportModelById(
    receiver: MemberModel,
    reportId: number,
    qr?: QueryRunner,
    relationOptions?: FindOptionsRelations<EducationReportModel>,
  ) {
    const repository = this.getRepository(qr);

    const report = await repository.findOne({
      where: {
        receiverId: receiver.id,
        id: reportId,
        educationReportType: EducationReportType.TERM,
      },
      relations: relationOptions,
    });

    if (!report) {
      throw new NotFoundException(ReportException.NOT_FOUND);
    }

    return report;
  }

  async findEducationSessionReportById(
    receiver: MemberModel,
    reportId: number,
    checkIsRead: boolean,
    qr?: QueryRunner,
  ): Promise<EducationReportModel> {
    const repository = this.getRepository(qr);

    const report = await repository.findOne({
      where: {
        receiverId: receiver.id,
        id: reportId,
        educationReportType: EducationReportType.SESSION,
      },
      relations: EducationReportsFindOptionsRelation,
      select: EducationReportFindOptionsSelect,
    });

    if (!report) {
      throw new NotFoundException(ReportException.NOT_FOUND);
    }

    // 읽음 처리
    if (checkIsRead) {
      report.isRead = true;
      await repository.save(report);
    }

    return report;
  }

  async findEducationTermReportById(
    receiver: MemberModel,
    reportId: number,
    checkIsRead: boolean,
    qr?: QueryRunner,
  ) {
    const repository = this.getRepository(qr);

    const report = await repository.findOne({
      where: {
        receiverId: receiver.id,
        id: reportId,
        educationReportType: EducationReportType.TERM,
      },
      relations: {
        educationTerm: {
          inCharge: MemberSummarizedRelation,
        },
      },
      select: {
        ...BaseReportFindOptionsSelect,
        educationReportType: true,
        educationId: true,
        educationTermId: true,
        educationTerm: {
          id: true,
          educationName: true,
          term: true,
          startDate: true,
          endDate: true,
          status: true,
          inCharge: MemberSummarizedSelect,
        },
      },
    });

    if (!report) {
      throw new NotFoundException(ReportException.NOT_FOUND);
    }

    if (checkIsRead) {
      report.isRead = true;
      await repository.save(report);
    }

    return report;
  }

  async updateEducationSessionReport(
    targetReport: EducationReportModel,
    dto: UpdateEducationSessionReportDto,
    qr?: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getRepository(qr);

    const result = await repository.update(
      {
        id: targetReport.id,
        educationReportType: EducationReportType.SESSION,
      },
      {
        ...dto,
      },
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ReportException.UPDATE_ERROR);
    }

    return result;
  }

  async updateEducationTermReport(
    targetReport: EducationReportModel,
    dto: UpdateEducationSessionReportDto,
    qr?: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getRepository(qr);

    const result = await repository.update(
      {
        id: targetReport.id,
        educationReportType: EducationReportType.TERM,
      },
      {
        ...dto,
      },
    );

    if (result.affected === 0) {
      throw new InternalServerErrorException(ReportException.UPDATE_ERROR);
    }

    return result;
  }

  deleteEducationSessionReportsCascade(
    educationSession: EducationSessionModel,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getRepository(qr);

    return repository.softDelete({
      educationSessionId: educationSession.id,
      educationReportType: EducationReportType.SESSION,
    });
  }

  deleteEducationTermReportsCascade(
    educationTerm: EducationTermModel,
    qr: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getRepository(qr);

    return repository.softDelete({
      educationTermId: educationTerm.id,
      educationReportType: EducationReportType.TERM,
    });
  }

  async deleteEducationSessionReport(
    deleteReport: EducationReportModel,
    qr?: QueryRunner,
  ): Promise<UpdateResult> {
    const repository = this.getRepository(qr);

    const result = await repository.softDelete({
      id: deleteReport.id,
      educationReportType: EducationReportType.SESSION,
    });

    if (result.affected === 0) {
      throw new InternalServerErrorException(ReportException.DELETE_ERROR);
    }

    return result;
  }

  async deleteEducationTermReport(
    targetReport: EducationReportModel,
    qr?: QueryRunner,
  ) {
    const repository = this.getRepository(qr);

    const result = await repository.softDelete({
      id: targetReport.id,
      educationReportType: EducationReportType.TERM,
    });

    if (result.affected === 0) {
      throw new InternalServerErrorException(ReportException.DELETE_ERROR);
    }

    return result;
  }

  async deleteEducationSessionReports(
    targetReports: EducationReportModel[],
    qr?: QueryRunner,
  ) {
    const repository = this.getRepository(qr);

    const reportIds = targetReports.map((report) => report.id);

    const result = await repository.softDelete({
      id: In(reportIds),
      educationReportType: EducationReportType.SESSION,
    });

    if (result.affected !== targetReports.length) {
      throw new InternalServerErrorException(ReportException.DELETE_ERROR);
    }

    return result;
  }

  async deleteEducationTermReports(
    targetReports: EducationReportModel[],
    qr?: QueryRunner,
  ) {
    const repository = this.getRepository(qr);

    const reportIds = targetReports.map((report) => report.id);

    const result = await repository.softDelete({
      id: In(reportIds),
      educationReportType: EducationReportType.TERM,
    });

    if (result.affected !== targetReports.length) {
      throw new InternalServerErrorException(ReportException.DELETE_ERROR);
    }

    return result;
  }

  async findEducationSessionReportModelsByReceiverIds(
    educationSession: EducationSessionModel,
    receiverIds: number[],
    qr?: QueryRunner,
    relationOptions?: FindOptionsRelations<EducationReportModel>,
  ) {
    const repository = this.getRepository(qr);

    const reports = await repository.find({
      where: {
        educationSessionId: educationSession.id,
        receiverId: In(receiverIds),
        educationReportType: EducationReportType.SESSION,
      },
      relations: relationOptions,
    });

    if (reports.length !== receiverIds.length) {
      throw new NotFoundException(ReportException.NOT_EXIST_REPORTED_MEMBER);
    }

    return reports;
  }

  async findEducationTermReportModelsByReceiverIds(
    educationTerm: EducationTermModel,
    receiverIds: number[],
    qr?: QueryRunner,
    relationOptions?: FindOptionsRelations<EducationReportModel>,
  ) {
    const repository = this.getRepository(qr);

    const reports = await repository.find({
      where: {
        educationTermId: educationTerm.id,
        educationSessionId: IsNull(),
        educationReportType: EducationReportType.TERM,
        receiverId: In(receiverIds),
      },
      relations: relationOptions,
    });

    if (reports.length !== receiverIds.length) {
      throw new NotFoundException(ReportException.NOT_EXIST_REPORTED_MEMBER);
    }

    return reports;
  }

  findMyReports(
    receiver: MemberModel,
    from: Date,
    to: Date,
  ): Promise<EducationReportModel[]> {
    const repository = this.getRepository();

    const take = differenceInDays(to, from) > 14 ? 100 : 50;

    return repository.find({
      take,
      where: {
        receiverId: receiver.id,
        educationSession: {
          startDate: LessThanOrEqual(to),
          endDate: MoreThanOrEqual(from),
        },
      },
      order: {
        educationSession: {
          endDate: 'ASC',
        },
      },
      relations: {
        educationSession: {
          inCharge: MemberSummarizedRelation,
          educationTerm: true,
        },
      },
      select: {
        educationSession: {
          id: true,
          createdAt: true,
          updatedAt: true,
          session: true,
          title: true,
          startDate: true,
          endDate: true,
          status: true,
          inCharge: MemberSummarizedSelect,
          educationTerm: {
            id: true,
            educationId: true,
          },
        },
      },
    });
  }
}
