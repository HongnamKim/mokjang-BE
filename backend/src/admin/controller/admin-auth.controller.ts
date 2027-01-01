import {
  applyDecorators,
  Controller,
  Get,
  HttpStatus,
  Post,
  Render,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Response } from 'express';
import { SsoEnum } from '../../auth/const/enum/sso.enum';
import { OAuthUser } from '../../auth/decorator/oauth.decorator';
import { OauthDto } from '../../auth/dto/oauth.dto';
import {
  ADMIN_CLEAR_COOKIE_OPTIONS,
  ADMIN_COOKIE,
  ADMIN_COOKIE_OPTIONS,
} from '../const/admin.const';
import { AdminExceptionFilter } from '../filter/admin-exception.filter';
import { AdminOAuthGuard, AdminSso } from '../guard/admin-oauth.guard';
import { AdminAuthService } from '../service/admin-auth.service';

const AdminOAuthLogin = (provider: AdminSso) =>
  applyDecorators(
    Get(`login/${provider}`),
    UseGuards(AdminOAuthGuard(provider)),
  );

const AdminOAuthRedirect = (provider: AdminSso) =>
  applyDecorators(
    Get(`login/${provider}/redirect`),
    UseGuards(AdminOAuthGuard(provider)),
  );

@ApiExcludeController()
@UseFilters(AdminExceptionFilter)
@Controller('admin')
export class AdminAuthController {
  constructor(private readonly adminAuthService: AdminAuthService) {}

  @Get('login')
  @Render('login')
  loginPage() {
    return { title: '로그인' };
  }

  @AdminOAuthLogin(SsoEnum.google)
  loginGoogle() {}

  @AdminOAuthRedirect(SsoEnum.google)
  redirectGoogle(@OAuthUser() oauthDto: OauthDto, @Res() res: Response) {
    return this.finishLogin(oauthDto, res);
  }

  @AdminOAuthLogin(SsoEnum.naver)
  loginNaver() {}

  @AdminOAuthRedirect(SsoEnum.naver)
  redirectNaver(@OAuthUser() oauthDto: OauthDto, @Res() res: Response) {
    return this.finishLogin(oauthDto, res);
  }

  @AdminOAuthLogin(SsoEnum.kakao)
  loginKakao() {}

  @AdminOAuthRedirect(SsoEnum.kakao)
  redirectKakao(@OAuthUser() oauthDto: OauthDto, @Res() res: Response) {
    return this.finishLogin(oauthDto, res);
  }

  @Post('logout')
  logout(@Res() res: Response) {
    res.clearCookie(ADMIN_COOKIE, ADMIN_CLEAR_COOKIE_OPTIONS);
    res.redirect('/admin/login');
  }

  private async finishLogin(oauthDto: OauthDto, res: Response) {
    const token = await this.adminAuthService.login(oauthDto);

    if (!token) {
      return res
        .status(HttpStatus.FORBIDDEN)
        .render('login', { title: '로그인', denied: true });
    }

    res.cookie(ADMIN_COOKIE, token, ADMIN_COOKIE_OPTIONS);
    res.redirect('/admin/churches');
  }
}
