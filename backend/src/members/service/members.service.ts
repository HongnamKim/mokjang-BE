import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { MemberModel } from '../entity/member.entity';
import { FindOptionsOrder, FindOptionsWhere, QueryRunner } from 'typeorm';
import { CreateMemberDto } from '../dto/request/create-member.dto';
import { UpdateMemberDto } from '../dto/request/update-member.dto';
import { DeleteMemberResponseDto } from '../dto/response/delete-member-response.dto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MemberDeletedEvent } from '../events/member.event';
import {
  ICHURCHES_DOMAIN_SERVICE,
  IChurchesDomainService,
} from '../../churches/churches-domain/interface/churches-domain.service.interface';
import {
  IMEMBERS_DOMAIN_SERVICE,
  IMembersDomainService,
} from '../member-domain/interface/members-domain.service.interface';
import {
  IFAMILY_RELATION_DOMAIN_SERVICE,
  IFamilyRelationDomainService,
} from '../../family-relation/family-relation-domain/service/interface/family-relation-domain.service.interface';
import { PostMemberResponseDto } from '../dto/response/post-member-response.dto';
import { PatchMemberResponseDto } from '../dto/response/patch-member-response.dto';
import { GetMemberResponseDto } from '../dto/response/get-member-response.dto';
import {
  IMEMBER_FILTER_SERVICE,
  IMemberFilterService,
} from './interface/member-filter.service.interface';
import { ChurchUserModel } from '../../church-user/entity/church-user.entity';
import { ChurchModel } from '../../churches/entity/church.entity';
import {
  IWORSHIP_DOMAIN_SERVICE,
  IWorshipDomainService,
} from '../../worship/worship-domain/interface/worship-domain.service.interface';
import {
  IWORSHIP_ENROLLMENT_DOMAIN_SERVICE,
  IWorshipEnrollmentDomainService,
} from '../../worship/worship-domain/interface/worship-enrollment-domain.service.interface';
import { fromZonedTime } from 'date-fns-tz';
import { TIME_ZONE } from '../../common/const/time-zone.const';
import { getStartOfToday } from '../../member-history/history-date.utils';
import { GetMemberListDto } from '../dto/list/get-member-list.dto';
import {
  IGROUPS_DOMAIN_SERVICE,
  IGroupsDomainService,
} from '../../management/groups/groups-domain/interface/groups-domain.service.interface';
import {
  IOFFICERS_DOMAIN_SERVICE,
  IOfficersDomainService,
} from '../../management/officers/officer-domain/interface/officers-domain.service.interface';
import {
  IMINISTRIES_DOMAIN_SERVICE,
  IMinistriesDomainService,
} from '../../management/ministries/ministries-domain/interface/ministries-domain.service.interface';
import {
  IMINISTRY_GROUPS_DOMAIN_SERVICE,
  IMinistryGroupsDomainService,
} from '../../management/ministries/ministries-domain/interface/ministry-groups-domain.service.interface';
import {
  IMINISTRY_GROUP_HISTORY_DOMAIN_SERVICE,
  IMinistryGroupHistoryDomainService,
} from '../../member-history/ministry-history/ministry-history-domain/interface/ministry-group-history-domain.service.interface';
import { MemberCursorPaginationResponseDto } from '../dto/response/member-cursor-pagination-response.dto';
import { GetSimpleMemberListDto } from '../dto/list/get-simple-member-list.dto';
import { GetAvailableWorshipResponseDto } from '../dto/response/worship/get-available-worship-response.dto';
import { GetMemberWorshipStatisticsDto } from '../dto/request/worship/get-member-worship-statistics.dto';
import {
  IWORSHIP_ATTENDANCE_DOMAIN_SERVICE,
  IWorshipAttendanceDomainService,
} from '../../worship/worship-domain/interface/worship-attendance-domain.service.interface';
import { GetMemberWorshipStatisticsResponseDto } from '../dto/response/worship/get-member-worship-statistics-response.dto';
import { GetMemberWorshipAttendancesDto } from '../dto/request/worship/get-member-worship-attendances.dto';
import { GetMemberWorshipAttendancesResponseDto } from '../dto/response/worship/get-member-worship-attendances-response.dto';
import {
  ICHURCH_USER_DOMAIN_SERVICE,
  IChurchUserDomainService,
} from '../../church-user/church-user-domain/service/interface/church-user-domain.service.interface';
import { MemberException } from '../exception/member.exception';
import { GetSimpleMembersDto } from '../dto/request/get-simple-members.dto';
import { SimpleMembersPaginationResponseDto } from '../dto/response/simple-members-pagination-response.dto';
import { GetMemberDto } from '../dto/request/get-member.dto';
import {
  ISEARCH_MEMBERS_SERVICE,
  ISearchMembersService,
} from './interface/search-members.service.interface';
import { MemberPaginationResponseDto } from '../dto/response/member-pagination-response.dto';
import { CreateBulkMemberDto } from '../dto/request/create-bulk-member.dto';
import { Gender } from '../const/enum/gender.enum';
import { Marriage } from '../const/enum/marriage.enum';
import { PostBulkMembersResponseDto } from '../dto/response/post-bulk-members-response.dto';

@Injectable()
export class MembersService {
  constructor(
    private readonly eventEmitter: EventEmitter2,

    @Inject(ISEARCH_MEMBERS_SERVICE)
    private readonly searchMembersService: ISearchMembersService,

    @Inject(ICHURCHES_DOMAIN_SERVICE)
    private readonly churchesDomainService: IChurchesDomainService,
    @Inject(ICHURCH_USER_DOMAIN_SERVICE)
    private readonly churchUserDomainService: IChurchUserDomainService,
    @Inject(IMEMBERS_DOMAIN_SERVICE)
    private readonly membersDomainService: IMembersDomainService,
    @Inject(IFAMILY_RELATION_DOMAIN_SERVICE)
    private readonly familyDomainService: IFamilyRelationDomainService,
    @Inject(IWORSHIP_DOMAIN_SERVICE)
    private readonly worshipDomainService: IWorshipDomainService,
    @Inject(IWORSHIP_ENROLLMENT_DOMAIN_SERVICE)
    private readonly worshipEnrollmentDomainService: IWorshipEnrollmentDomainService,
    @Inject(IWORSHIP_ATTENDANCE_DOMAIN_SERVICE)
    private readonly worshipAttendanceDomainService: IWorshipAttendanceDomainService,

    @Inject(IMINISTRY_GROUP_HISTORY_DOMAIN_SERVICE)
    private readonly ministryGroupHistoryDomainService: IMinistryGroupHistoryDomainService,

    @Inject(IMEMBER_FILTER_SERVICE)
    private readonly memberFilterService: IMemberFilterService,
    @Inject(IGROUPS_DOMAIN_SERVICE)
    private readonly groupsDomainService: IGroupsDomainService,
    @Inject(IOFFICERS_DOMAIN_SERVICE)
    private readonly officersDomainService: IOfficersDomainService,
    @Inject(IMINISTRIES_DOMAIN_SERVICE)
    private readonly ministriesDomainService: IMinistriesDomainService,
    @Inject(IMINISTRY_GROUPS_DOMAIN_SERVICE)
    private readonly ministryGroupsDomainService: IMinistryGroupsDomainService,
  ) {}

  async getMemberById(
    church: ChurchModel,
    memberId: number,
    requestManager: ChurchUserModel,
    qr?: QueryRunner,
  ) {
    const member = await this.membersDomainService.findMemberById(
      church,
      memberId,
      qr,
    );

    member.ministryGroupHistory = (
      await this.ministryGroupHistoryDomainService.findCurrentMinistryGroupHistoryList(
        member,
        { sortDirection: 'DESC', limit: 3 },
      )
    ).items;

    const scopeGroupIds = await this.memberFilterService.getScopeGroupIds(
      church,
      requestManager,
      qr,
    );

    const filteredMember = this.memberFilterService.filterMember(
      requestManager,
      member,
      scopeGroupIds,
    );

    return new GetMemberResponseDto(filteredMember);
  }

  async createBulkMember(church: ChurchModel, excelDto: CreateBulkMemberDto) {
    const createBulkMemberDto: CreateMemberDto[] = excelDto.members
      .filter((member) => member.이름 && member.휴대전화번호)
      .map((member) => ({
        utcRegisteredAt: member.등록일자
          ? fromZonedTime(member.등록일자, TIME_ZONE.SEOUL)
          : getStartOfToday(TIME_ZONE.SEOUL),

        name: member.이름,
        mobilePhone: member.휴대전화번호,
        utcBirth: member.생년월일
          ? fromZonedTime(member.생년월일, TIME_ZONE.SEOUL)
          : getStartOfToday(TIME_ZONE.SEOUL),

        isLunar: member.음력,
        isLeafMonth: member.윤달,
        gender: member.성별
          ? member.성별 === '남'
            ? Gender.MALE
            : Gender.FEMALE
          : undefined,

        address: member.주소,
        detailAddress: member.상세주소,
        occupation: member.직업,
        school: member.학교,
        marriage: member.결혼여부
          ? member.결혼여부 === '기혼'
            ? Marriage.MARRIED
            : Marriage.SINGLE
          : undefined,

        vehicleNumber: member.차량번호 ? [member.차량번호] : undefined,
      }));

    const currentMemberCount =
      await this.membersDomainService.countAllMembers(church);

    if (
      currentMemberCount + createBulkMemberDto.length >
      church.subscription.maxMembers
    ) {
      throw new ConflictException(
        `최대 등록 가능 교인 수(${church.subscription.maxMembers}명)를 초과했습니다. 현재 등록된 교인: ${church.memberCount}명, 등록 시도 교인: ${createBulkMemberDto.length}명`,
      );
    }

    await this.membersDomainService.createBulkMembers(
      church,
      createBulkMemberDto,
    );

    return new PostBulkMembersResponseDto(
      new Date(),
      createBulkMemberDto.length,
      true,
    );
  }

  async createMember(
    church: ChurchModel,
    dto: CreateMemberDto,
    qr: QueryRunner,
  ) {
    // 교회의 교인 수 증가
    await this.churchesDomainService.incrementMemberCount(church, qr);
    church.memberCount++;

    dto.utcRegisteredAt = dto.registeredAt
      ? fromZonedTime(dto.registeredAt, TIME_ZONE.SEOUL)
      : getStartOfToday(TIME_ZONE.SEOUL);

    dto.utcBirth = dto.birth
      ? fromZonedTime(dto.birth, TIME_ZONE.SEOUL)
      : undefined;

    const newMember = await this.membersDomainService.createMember(
      church,
      dto,
      qr,
    );

    const worships = await this.worshipDomainService.findAllWorships(
      church,
      qr,
    );

    await this.worshipEnrollmentDomainService.createNewMemberEnrollments(
      newMember,
      worships,
      qr,
    );

    // 가족 등록
    if (dto.familyMemberId && dto.relation) {
      const newFamily = await this.membersDomainService.findMemberModelById(
        church,
        dto.familyMemberId,
        qr,
      );

      await this.familyDomainService.fetchAndCreateFamilyRelations(
        newMember,
        newFamily,
        dto.relation,
        qr,
      );
    }

    return new PostMemberResponseDto(newMember);
  }

  async updateMember(
    church: ChurchModel,
    targetMember: MemberModel,
    dto: UpdateMemberDto,
    qr?: QueryRunner,
  ) {
    dto.utcRegisteredAt = dto.registeredAt
      ? fromZonedTime(dto.registeredAt, TIME_ZONE.SEOUL)
      : undefined;

    dto.utcBirth = dto.birth
      ? fromZonedTime(dto.birth, TIME_ZONE.SEOUL)
      : undefined;

    const updatedMember = await this.membersDomainService.updateMember(
      church,
      targetMember,
      dto,
      qr,
    );

    return new PatchMemberResponseDto(updatedMember);
  }

  // 교인 soft delete
  // 교육 등록도 soft delete
  async softDeleteMember(
    church: ChurchModel,
    targetMember: MemberModel,
    qr: QueryRunner,
  ) {
    const isLinkedMember =
      await this.churchUserDomainService.isLinkedWithMember(
        church,
        targetMember,
        qr,
      );

    if (isLinkedMember) {
      throw new ConflictException(MemberException.CANNOT_DELETE_LINKED_MEMBER);
    }

    // 소속된 그룹, 직분, 사역에서 제외
    await this.excludeFromManagement(church, targetMember, qr);

    // 교인 삭제
    await this.membersDomainService.deleteMember(church, targetMember, qr);

    // 가족 관계 모두 삭제
    await this.familyDomainService.deleteAllFamilyRelations(targetMember, qr);

    // 교회 교인 수 감소
    await this.churchesDomainService.decrementMemberCount(church, qr);

    // 이벤트는 트랜잭션 처리 불가능 본 요청과 이벤트 요청은 서로 달라서 본 요청 응답이 나갈 때
    // 트랜잭션이 끝나게 되어 이벤트 요청에서 트랜잭션 처리를 할 수 없음
    this.eventEmitter.emit(
      'member.deleted',
      new MemberDeletedEvent(church.id, targetMember.id),
    );

    return new DeleteMemberResponseDto(
      new Date(),
      targetMember.id,
      targetMember.name,
      true,
    );
  }

  // 삭제되는 교인이 속한 그룹, 직분, 사역, 사역그룹의 교인 수 감소 + 리더 지정 해제
  private async excludeFromManagement(
    church: ChurchModel,
    targetMember: MemberModel,
    qr: QueryRunner,
  ) {
    const member = await this.membersDomainService.findMemberModelById(
      church,
      targetMember.id,
      qr,
      { group: true, officer: true, ministries: true, ministryGroups: true },
    );

    if (member.group) {
      await this.groupsDomainService.decrementMembersCount(member.group, 1, qr);

      if (member.group.leaderMemberId === member.id) {
        await this.groupsDomainService.removeGroupLeader([member.group], qr);
      }
    }

    if (member.officer) {
      await this.officersDomainService.decrementMembersCount(
        member.officer,
        1,
        qr,
      );
    }

    for (const ministry of member.ministries) {
      await this.ministriesDomainService.decrementMembersCount(ministry, qr);
    }

    for (const ministryGroup of member.ministryGroups) {
      await this.ministryGroupsDomainService.updateMembersCount(
        ministryGroup,
        -1,
        qr,
      );

      if (ministryGroup.leaderMemberId === member.id) {
        await this.ministryGroupsDomainService.updateMinistryGroupLeader(
          ministryGroup,
          null,
          qr,
        );
      }
    }
  }

  async getSimpleMemberList(
    church: ChurchModel,
    query: GetSimpleMemberListDto,
  ) {
    const result = await this.membersDomainService.findSimpleMemberList(
      church,
      query,
    );

    return new MemberCursorPaginationResponseDto(
      result.items,
      result.items.length,
      result.nextCursor,
      result.hasMore,
    );
  }

  async getMemberList(
    church: ChurchModel,
    requestManager: ChurchUserModel,
    dto: GetMemberListDto,
  ) {
    const targetGroupIds = dto.groupId
      ? (
          await this.groupsDomainService.findGroupAndDescendantsByIds(church, [
            dto.groupId,
          ])
        ).map((group) => group.id)
      : Number.isNaN(dto.groupId)
        ? null
        : undefined;

    const result = await this.membersDomainService.getMemberListWithPagination(
      church,
      dto,
      targetGroupIds,
    );

    const possibleGroupIds = await this.getScopeGroupIds(
      church,
      requestManager,
    );

    const filteredMembers = this.memberFilterService.filterMembers(
      requestManager,
      result.items,
      possibleGroupIds,
    );

    return new MemberCursorPaginationResponseDto(
      filteredMembers,
      filteredMembers.length,
      result.nextCursor,
      result.hasMore,
    );
  }

  private async getScopeGroupIds(
    church: ChurchModel,
    requestManager: ChurchUserModel,
  ) {
    const permissionScopeIds = requestManager.permissionScopes
      .filter((scope) => scope.group)
      .map((scope) => scope.group.id);

    const possibleGroups =
      await this.groupsDomainService.findGroupAndDescendantsByIds(
        church,
        permissionScopeIds,
      );

    return possibleGroups.map((group) => group.id);
  }

  async getAvailableWorship(church: ChurchModel, memberId: number) {
    const member = await this.membersDomainService.findMemberModelById(
      church,
      memberId,
    );

    const groupIds = member.groupId
      ? (
          await this.groupsDomainService.findGroupByIdWithParents(
            church,
            member.groupId,
          )
        ).map((group) => group.id)
      : undefined;

    const availableWorships =
      await this.worshipDomainService.findAvailableWorships(member, groupIds);

    return new GetAvailableWorshipResponseDto(availableWorships);
  }

  async getMemberWorshipStatistics(
    church: ChurchModel,
    memberId: number,
    dto: GetMemberWorshipStatisticsDto,
  ) {
    const [member, worship] = await Promise.all([
      // 교인 조회
      this.membersDomainService.findMemberModelById(church, memberId),
      // 예배 조회
      this.worshipDomainService.findWorshipModelById(church, dto.worshipId),
    ]);

    const worshipStats =
      await this.worshipAttendanceDomainService.getStatisticsByMemberAndPeriod(
        member,
        worship,
        dto.utcFrom,
        dto.utcTo,
      );

    return new GetMemberWorshipStatisticsResponseDto({
      attendanceRate: this.calculateRate(
        worshipStats.presentCount,
        worshipStats.presentCount + worshipStats.absentCount,
      ),
      presentCount: worshipStats.presentCount,
      absentCount: worshipStats.absentCount,
      unknownCount: worshipStats.unknownCount,
      totalSessions: worshipStats.totalSessions,
      checkRate: this.calculateRate(
        worshipStats.presentCount + worshipStats.absentCount,
        worshipStats.totalSessions,
      ),
    });
  }

  private calculateRate(numerator: number, denominator: number) {
    if (denominator === 0) return 0;
    return Math.round((numerator / denominator) * 1000) / 10;
  }

  async getMemberWorshipAttendances(
    church: ChurchModel,
    memberId: number,
    dto: GetMemberWorshipAttendancesDto,
  ) {
    const [member, worship] = await Promise.all([
      this.membersDomainService.findMemberModelById(church, memberId),
      this.worshipDomainService.findWorshipModelById(church, dto.worshipId),
    ]);

    const result =
      await this.worshipAttendanceDomainService.findMemberWorshipAttendances(
        member,
        worship,
        dto,
      );

    return new GetMemberWorshipAttendancesResponseDto(
      result.items,
      result.items.length,
      result.nextCursor,
      result.hasMore,
    );
  }

  async getMembers(
    church: ChurchModel,
    requestManager: ChurchUserModel,
    dto: GetMemberDto,
    qr?: QueryRunner,
  ) {
    const whereOptions: FindOptionsWhere<MemberModel> =
      this.searchMembersService.parseWhereOption(church, dto);

    const orderOptions: FindOptionsOrder<MemberModel> =
      this.searchMembersService.parseOrderOption(dto);

    const relationOptions = this.searchMembersService.parseRelationOption(dto);

    const selectOptions = this.searchMembersService.parseSelectOption(dto);

    const { data, totalCount } = await this.membersDomainService.findMembers(
      dto,
      whereOptions,
      orderOptions,
      relationOptions,
      selectOptions,
      qr,
    );

    const possibleGroupIds = await this.memberFilterService.getScopeGroupIds(
      church,
      requestManager,
      qr,
    );

    const filteredMember = this.memberFilterService.filterMembers(
      requestManager,
      data,
      possibleGroupIds,
    );

    return new MemberPaginationResponseDto(
      filteredMember,
      totalCount,
      data.length,
      dto.page,
      Math.ceil(totalCount / dto.take),
    );
  }

  async getSimpleMembers(church: ChurchModel, dto: GetSimpleMembersDto) {
    const data = await this.membersDomainService.findSimpleMembers(church, dto);

    return new SimpleMembersPaginationResponseDto(data);
  }
}
