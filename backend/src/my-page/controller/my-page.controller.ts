import { Controller, Get, SerializeOptions, UseGuards } from '@nestjs/common';
import { MyPageService } from '../service/my-page.service';
import { AccessTokenGuard } from '../../auth/guard/jwt.guard';
import { Token } from '../../auth/decorator/jwt.decorator';
import { AuthType } from '../../auth/const/enum/auth-type.enum';
import { JwtAccessPayload } from '../../auth/type/jwt';
import { ME_GROUP } from '../../user/entity/user.entity';

@Controller()
export class MyPageController {
  constructor(private readonly myPageService: MyPageService) {}

  @Get()
  @UseGuards(AccessTokenGuard)
  @SerializeOptions({ groups: [ME_GROUP] })
  getMe(@Token(AuthType.ACCESS) accessToken: JwtAccessPayload) {
    return this.myPageService.getMe(accessToken.id);
  }
}
