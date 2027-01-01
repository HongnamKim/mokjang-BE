import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { GetGroupMembersDto } from '../../../management/groups/dto/request/members/get-group-members.dto';
import { GetMinistryGroupMembersDto } from '../../../management/ministries/dto/ministry-group/request/member/get-ministry-group-members.dto';
import { GetOfficerMembersDto } from '../../../management/officers/dto/request/members/get-officer-members.dto';
import { GetMemberListDto } from './get-member-list.dto';

describe('교인 목록 정렬', () => {
  const invalidFields = (Dto: ClassConstructor<object>, query: object) =>
    validateSync(plainToInstance(Dto, query)).map(({ property }) => property);

  const cases: [string, ClassConstructor<object>, string][] = [
    ['교인', GetMemberListDto, 'sortBy'],
    ['그룹원', GetGroupMembersDto, 'order'],
    ['직분자', GetOfficerMembersDto, 'order'],
    ['사역 그룹원', GetMinistryGroupMembersDto, 'order'],
  ];

  it.each(cases)('%s 목록은 전화번호로 정렬할 수 없다', (_, Dto, field) => {
    expect(invalidFields(Dto, { [field]: 'mobilePhone' })).toContain(field);
  });

  it('교인 목록은 집 전화로도 정렬할 수 없다', () => {
    expect(invalidFields(GetMemberListDto, { sortBy: 'homePhone' })).toContain(
      'sortBy',
    );
  });

  it.each(cases)('%s 목록은 이름으로 정렬할 수 있다', (_, Dto, field) => {
    expect(invalidFields(Dto, { [field]: 'name' })).not.toContain(field);
  });
});
