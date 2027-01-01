import { applyDecorators } from '@nestjs/common';
import { ApiOperation, ApiParam } from '@nestjs/swagger';

export const ApiGetAllMinistryGroups = () =>
  applyDecorators(
    ApiParam({ name: 'churchId' }),
    ApiOperation({
      summary: '교회의 사역 그룹 전체 조회',
      description:
        '<h2>교회 내의 모든 사역 그룹을 계층과 관계없이 한 번에 조회합니다.</h2>' +
        '<p>트리가 아닌 배열이며, 상위 사역 그룹은 parentMinistryGroupId 로 확인합니다.</p>',
    }),
  );

export const ApiRefreshMinistryGroupCount = () =>
  applyDecorators(
    ApiParam({ name: 'churchId' }),
    ApiOperation({
      summary: '교회 사역 그룹 개수 새로고침',
    }),
  );

export const ApiPatchMinistryGroupName = () =>
  applyDecorators(
    ApiOperation({
      summary: '사역 그룹 이름 수정',
      description: '동일 계층 내 중복 이름 불가',
    }),
  );

export const ApiPatchMinistryGroupStructure = () =>
  applyDecorators(
    ApiOperation({
      summary: '사역 그룹 구조 수정',
      description:
        '최상위 그룹으로 설정하려는 경우 parentMinistryGroupId 를 null 로 설정',
    }),
  );

export const ApiPatchMinistryGroupLeader = () =>
  applyDecorators(
    ApiOperation({
      summary: '사역리더 지정',
    }),
  );
