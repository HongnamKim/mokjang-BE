import { ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { QueryRunner } from 'typeorm';
import { ICHURCHES_DOMAIN_SERVICE } from '../../churches/churches-domain/interface/churches-domain.service.interface';
import { IMEMBERS_DOMAIN_SERVICE } from '../../members/member-domain/interface/members-domain.service.interface';
import { CreateRequestInfoDto } from '../dto/create-request-info.dto';
import { IREQUEST_INFO_DOMAIN_SERVICE } from '../request-info-domain/interface/request-info-domain.service.interface';
import { RequestInfoService } from './request-info.service';
import { RequestLimitValidatorService } from './request-limit-validator.service';

describe('RequestInfoService', () => {
  const qr = {} as QueryRunner;
  const church = { id: 1, subscription: { maxMembers: 500 } };
  const dto = {
    name: '교인',
    mobilePhone: '01000000000',
  } as CreateRequestInfoDto;

  const members = {
    findMemberModelByNameAndMobilePhone: jest.fn(),
    validateMemberLimit: jest.fn(),
    createMember: jest.fn(),
  };
  const churches = {
    findChurchModelById: jest.fn(),
    updateRequestAttempts: jest.fn(),
  };

  let service: RequestInfoService;

  beforeEach(async () => {
    jest.resetAllMocks();
    churches.findChurchModelById.mockResolvedValue(church);
    members.validateMemberLimit.mockRejectedValue(new ConflictException());

    const fakes = new Map<unknown, unknown>([
      [ICHURCHES_DOMAIN_SERVICE, churches],
      [IMEMBERS_DOMAIN_SERVICE, members],
      [
        IREQUEST_INFO_DOMAIN_SERVICE,
        {
          findRequestInfoByNameAndMobilePhone: async () => null,
          createRequestInfo: async () => ({ id: 5 }),
          findRequestInfoModelById: async () => ({ id: 5 }),
        },
      ],
      [
        RequestLimitValidatorService,
        { validateNewRequest: () => ({ isValid: true, type: 'increase' }) },
      ],
    ]);

    const moduleRef = await Test.createTestingModule({
      providers: [RequestInfoService],
    })
      .useMocker((token) => fakes.get(token) ?? {})
      .compile();

    service = moduleRef.get(RequestInfoService);
  });

  it('새 교인을 등록하는 요청은 교인 한도를 넘으면 막는다', async () => {
    members.findMemberModelByNameAndMobilePhone.mockResolvedValue(null);

    await expect(service.createRequestInfo(1, dto, qr)).rejects.toThrow(
      ConflictException,
    );

    expect(churches.findChurchModelById).toHaveBeenCalledWith(1, qr, {
      subscription: true,
    });
    expect(members.validateMemberLimit).toHaveBeenCalledWith(church, 1, qr);
    expect(members.createMember).not.toHaveBeenCalled();
  });

  it('이미 등록된 교인에게 보내는 요청은 한도와 관계없이 허용한다', async () => {
    members.findMemberModelByNameAndMobilePhone.mockResolvedValue({ id: 7 });

    await expect(service.createRequestInfo(1, dto, qr)).resolves.toEqual({
      id: 5,
    });
  });
});
