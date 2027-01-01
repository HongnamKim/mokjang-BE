import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { ICHURCHES_DOMAIN_SERVICE } from '../../churches/churches-domain/interface/churches-domain.service.interface';
import { ChurchModel } from '../../churches/entity/church.entity';
import { ICHURCH_USER_DOMAIN_SERVICE } from '../../church-user/church-user-domain/service/interface/church-user-domain.service.interface';
import { IFAMILY_RELATION_DOMAIN_SERVICE } from '../../family-relation/family-relation-domain/service/interface/family-relation-domain.service.interface';
import { IGROUPS_DOMAIN_SERVICE } from '../../management/groups/groups-domain/interface/groups-domain.service.interface';
import { IMINISTRIES_DOMAIN_SERVICE } from '../../management/ministries/ministries-domain/interface/ministries-domain.service.interface';
import { IMINISTRY_GROUPS_DOMAIN_SERVICE } from '../../management/ministries/ministries-domain/interface/ministry-groups-domain.service.interface';
import { IOFFICERS_DOMAIN_SERVICE } from '../../management/officers/officer-domain/interface/officers-domain.service.interface';
import { IWORSHIP_DOMAIN_SERVICE } from '../../worship/worship-domain/interface/worship-domain.service.interface';
import { IWORSHIP_ENROLLMENT_DOMAIN_SERVICE } from '../../worship/worship-domain/interface/worship-enrollment-domain.service.interface';
import { MemberModel } from '../entity/member.entity';
import { IMEMBERS_DOMAIN_SERVICE } from '../member-domain/interface/members-domain.service.interface';
import { MembersService } from './members.service';

describe('MembersService', () => {
  const qr = {} as QueryRunner;
  const church = { id: 1, memberCount: 10 } as ChurchModel;

  const churches = {
    incrementMemberCount: jest.fn(),
    decrementMemberCount: jest.fn(),
  };
  const churchUsers = { isLinkedWithMember: jest.fn() };
  const members = {
    findMemberModelById: jest.fn(),
    deleteMember: jest.fn(),
    createMember: jest.fn(),
    validateMemberLimit: jest.fn(),
  };
  const families = { deleteAllFamilyRelations: jest.fn() };
  const groups = {
    decrementMembersCount: jest.fn(),
    removeGroupLeader: jest.fn(),
  };
  const officers = { decrementMembersCount: jest.fn() };
  const ministries = { decrementMembersCount: jest.fn() };
  const ministryGroups = {
    updateMembersCount: jest.fn(),
    updateMinistryGroupLeader: jest.fn(),
  };

  let service: MembersService;

  beforeEach(async () => {
    jest.resetAllMocks();
    churchUsers.isLinkedWithMember.mockResolvedValue(false);

    const fakes = new Map<unknown, unknown>([
      [EventEmitter2, { emit: jest.fn() }],
      [ICHURCHES_DOMAIN_SERVICE, churches],
      [ICHURCH_USER_DOMAIN_SERVICE, churchUsers],
      [IMEMBERS_DOMAIN_SERVICE, members],
      [IFAMILY_RELATION_DOMAIN_SERVICE, families],
      [IGROUPS_DOMAIN_SERVICE, groups],
      [IOFFICERS_DOMAIN_SERVICE, officers],
      [IMINISTRIES_DOMAIN_SERVICE, ministries],
      [IMINISTRY_GROUPS_DOMAIN_SERVICE, ministryGroups],
      [IWORSHIP_DOMAIN_SERVICE, { findAllWorships: async () => [] }],
      [
        IWORSHIP_ENROLLMENT_DOMAIN_SERVICE,
        { createNewMemberEnrollments: jest.fn() },
      ],
    ]);

    const moduleRef = await Test.createTestingModule({
      providers: [MembersService],
    })
      .useMocker((token) => fakes.get(token) ?? {})
      .compile();

    service = moduleRef.get(MembersService);
  });

  describe('softDeleteMember', () => {
    const deleteMember = (member: Partial<MemberModel>) => {
      const target = {
        id: 7,
        group: null,
        officer: null,
        ministries: [],
        ministryGroups: [],
        ...member,
      } as unknown as MemberModel;
      members.findMemberModelById.mockResolvedValue(target);

      return service.softDeleteMember(church, { id: 7 } as MemberModel, qr);
    };

    it('속한 그룹의 인원수를 1 줄인다', async () => {
      const group = { id: 3, leaderMemberId: 99 } as MemberModel['group'];

      await deleteMember({ group });

      expect(groups.decrementMembersCount).toHaveBeenCalledWith(group, 1, qr);
      expect(groups.removeGroupLeader).not.toHaveBeenCalled();
    });

    it('그룹장이면 그룹장 지정을 해제한다', async () => {
      const group = { id: 3, leaderMemberId: 7 } as MemberModel['group'];

      await deleteMember({ group });

      expect(groups.removeGroupLeader).toHaveBeenCalledWith([group], qr);
    });

    it('맡은 직분의 인원수를 1 줄인다', async () => {
      const officer = { id: 4 } as MemberModel['officer'];

      await deleteMember({ officer });

      expect(officers.decrementMembersCount).toHaveBeenCalledWith(
        officer,
        1,
        qr,
      );
    });

    it('속한 모든 사역과 사역그룹의 인원수를 1씩 줄인다', async () => {
      const ministry1 = { id: 11 } as MemberModel['ministries'][number];
      const ministry2 = { id: 12 } as MemberModel['ministries'][number];
      const ministryGroup1 = {
        id: 21,
        leaderMemberId: 99,
      } as MemberModel['ministryGroups'][number];
      const ministryGroup2 = {
        id: 22,
        leaderMemberId: null,
      } as MemberModel['ministryGroups'][number];

      await deleteMember({
        ministries: [ministry1, ministry2],
        ministryGroups: [ministryGroup1, ministryGroup2],
      });

      expect(ministries.decrementMembersCount.mock.calls).toEqual([
        [ministry1, qr],
        [ministry2, qr],
      ]);
      expect(ministryGroups.updateMembersCount.mock.calls).toEqual([
        [ministryGroup1, -1, qr],
        [ministryGroup2, -1, qr],
      ]);
      expect(ministryGroups.updateMinistryGroupLeader).not.toHaveBeenCalled();
    });

    it('사역그룹장이면 사역그룹장 지정을 해제한다', async () => {
      const ministryGroup = {
        id: 21,
        leaderMemberId: 7,
      } as MemberModel['ministryGroups'][number];

      await deleteMember({ ministryGroups: [ministryGroup] });

      expect(ministryGroups.updateMinistryGroupLeader).toHaveBeenCalledWith(
        ministryGroup,
        null,
        qr,
      );
    });

    it('소속이 없으면 인원수를 바꾸지 않는다', async () => {
      await deleteMember({});

      expect(members.deleteMember).toHaveBeenCalled();
      expect(groups.decrementMembersCount).not.toHaveBeenCalled();
      expect(officers.decrementMembersCount).not.toHaveBeenCalled();
    });
  });

  describe('createMember', () => {
    it('교인 한도를 넘으면 등록하지 않는다', async () => {
      members.validateMemberLimit.mockRejectedValue(new ConflictException());

      await expect(
        service.createMember(
          church,
          { name: '교인', mobilePhone: '01000000000' },
          qr,
        ),
      ).rejects.toThrow(ConflictException);

      expect(members.validateMemberLimit).toHaveBeenCalledWith(church, 1, qr);
      expect(churches.incrementMemberCount).not.toHaveBeenCalled();
      expect(members.createMember).not.toHaveBeenCalled();
    });
  });
});
