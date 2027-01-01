import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OauthDto } from '../../auth/dto/oauth.dto';
import { SystemRole } from '../../user/const/system-role.enum';
import { UserModel } from '../../user/entity/user.entity';
import { ADMIN_TOKEN_EXPIRES, ADMIN_TOKEN_TYPE } from '../const/admin.const';

@Injectable()
export class AdminAuthService {
  constructor(
    private readonly jwtService: JwtService,
    @InjectRepository(UserModel)
    private readonly userRepository: Repository<UserModel>,
  ) {}

  async login(oauthDto: OauthDto): Promise<string | null> {
    const admin = await this.userRepository.findOneBy({
      provider: oauthDto.provider,
      providerId: oauthDto.providerId,
      systemRole: SystemRole.ADMIN,
    });

    return admin
      ? this.jwtService.sign(
          { id: admin.id, type: ADMIN_TOKEN_TYPE },
          { expiresIn: ADMIN_TOKEN_EXPIRES },
        )
      : null;
  }

  // 권한을 빼면 바로 막히도록 요청마다 DB 에서 확인한다
  async verify(token?: string): Promise<UserModel> {
    const payload = await this.jwtService
      .verifyAsync(token ?? '')
      .catch(() => null);

    const admin =
      payload?.type === ADMIN_TOKEN_TYPE
        ? await this.userRepository.findOneBy({
            id: payload.id,
            systemRole: SystemRole.ADMIN,
          })
        : null;

    if (!admin) {
      throw new UnauthorizedException();
    }

    return admin;
  }
}
