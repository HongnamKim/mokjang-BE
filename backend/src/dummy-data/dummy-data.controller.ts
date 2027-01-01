import {
  Controller,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { DummyDataService } from './dummy-data.service';
import { ApiOperation } from '@nestjs/swagger';

@Controller()
export class DummyDataController {
  constructor(private readonly dummyDataService: DummyDataService) {}

  @ApiOperation({
    summary: '더미 교인 생성',
    description:
      '<h2>더미 교인 데이터 20개를 생성합니다.</h2>' +
      '<p>직분, 사역, 그룹, 교육 등은 부여되지 않은 개인정보만 담고 있습니다.</p>' +
      '<p>여러번 생성 가능합니다.</p>' +
      '<p>개발용 엔드포인트입니다. 운영 환경에서는 404로 응답합니다.</p>',
  })
  @Post('dummy/:churchId/members')
  postDummyMembers(@Param('churchId', ParseIntPipe) churchId: number) {
    // 로그인 없이 교인을 만드는 개발용 엔드포인트이므로 운영에서는 닫는다
    if (process.env.NODE_ENV === 'production') {
      throw new NotFoundException();
    }

    return this.dummyDataService.createRandomMembers(churchId, 20);
  }
}
