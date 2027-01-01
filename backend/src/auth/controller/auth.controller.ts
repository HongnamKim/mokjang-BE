import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from '../service/auth.service';
import { ApiTags } from '@nestjs/swagger';
import { OauthDto } from '../dto/oauth.dto';
import {
  AccessTokenGuard,
  RefreshTokenGuard,
  TemporalTokenGuard,
} from '../guard/jwt.guard';
import { Token } from '../decorator/jwt.decorator';
import { RequestVerificationCodeDto } from '../dto/request-verification-code.dto';
import { VerifyCodeDto } from '../dto/verify-code.dto';
import { RegisterUserDto } from '../../user/dto/request/register-user.dto';
import {
  JwtAccessPayload,
  JwtRefreshPayload,
  JwtTemporalPayload,
} from '../type/jwt';
import { TokenService } from '../service/token.service';
import { SocialTokenService } from '../service/social-token.service';
import {
  OAuthLogin,
  OAuthRedirect,
  OAuthUser,
} from '../decorator/oauth.decorator';
import {
  ApiLogout,
  ApiMobileLoginAuth,
  ApiRequestVerificationCode,
  ApiRotateToken,
  ApiSignIn,
  ApiSSO,
  ApiTestAuth,
  ApiVerifyVerificationCode,
} from '../const/swagger/auth/controller.swagger';
import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { TOKEN_COOKIE_OPTIONS } from '../const/token-cookie-option.const';
import { AuthType } from '../const/enum/auth-type.enum';
import { AuthCookieHelper } from '../helper/auth-cookie.helper';
import { ENV_VARIABLE_KEY } from '../../common/const/env.const';
import { MobileLoginDto } from '../dto/mobile-login.dto';
import { AuthException } from '../const/exception/auth.exception';
import { LoginOptionEnum } from '../const/enum/login-option.enum';
import { SsoEnum } from '../const/enum/sso.enum';
import { LogoutDto } from '../dto/logout.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly tokenService: TokenService,
    private readonly socialTokenService: SocialTokenService,
    private readonly configService: ConfigService,
    private readonly authCookieHelper: AuthCookieHelper,
  ) {}

  private NODE_ENV = this.configService.getOrThrow(ENV_VARIABLE_KEY.NODE_ENV);

  @ApiTestAuth()
  @Post('test/sign-in')
  async loginTestAuth(
    @Query('provider') provider: string,
    @Query('providerId') providerId: string,
    @Query('loginOption', new DefaultValuePipe(LoginOptionEnum.test))
    loginOption: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    // 인증 없이 아무 계정으로 로그인하는 개발용 엔드포인트이므로 운영에서는 닫는다
    if (process.env.NODE_ENV === 'production') {
      throw new NotFoundException();
    }

    if (
      loginOption !== LoginOptionEnum.test &&
      loginOption !== LoginOptionEnum.mobile
    ) {
      throw new BadRequestException(AuthException.INVALID_LOGIN_OPTION);
    }

    const loginResult = await this.authService.loginUser(
      new OauthDto(provider, providerId),
    );

    if (loginOption === LoginOptionEnum.test) {
      this.clearCookie(res);

      return this.authCookieHelper.handleLoginResult(loginResult, res, true);
    } else if (loginOption === LoginOptionEnum.mobile) {
      return loginResult;
    }
  }

  @ApiMobileLoginAuth()
  @Post('mobile-login')
  async mobileLoginAuth(@Body() dto: MobileLoginDto) {
    const oauthDto = await this.socialTokenService.verify(
      dto.provider,
      dto.token,
    );

    return this.authService.loginUser(oauthDto);
  }

  @Get('cookie-test')
  cookieTest(@Req() req: Request) {
    return req.cookies;
  }

  @Get('temporal-token')
  @UseGuards(TemporalTokenGuard)
  temporalToken(@Token(AuthType.TEMP) temp: JwtTemporalPayload) {
    return !!temp;
  }

  @ApiSSO('구글')
  @OAuthLogin(SsoEnum.google)
  loginGoogle() {
    return { msg: 'google login' };
  }

  @OAuthRedirect(SsoEnum.google)
  async redirectGoogle(@OAuthUser() oauthDto: OauthDto, @Res() res: Response) {
    const loginResult = await this.authService.loginUser(oauthDto);

    this.clearCookie(res);

    return this.authCookieHelper.handleLoginResult(loginResult, res);
  }

  @ApiSSO('네이버')
  @OAuthLogin(SsoEnum.naver)
  loginNaver() {
    return { msg: 'naver login' };
  }

  @OAuthRedirect(SsoEnum.naver)
  async redirectNaver(@OAuthUser() oauthDto: OauthDto, @Res() res: Response) {
    const loginResult = await this.authService.loginUser(oauthDto);

    this.clearCookie(res);

    return this.authCookieHelper.handleLoginResult(loginResult, res);
  }

  @ApiSSO('카카오')
  @OAuthLogin(SsoEnum.kakao)
  loginKakao() {
    return { msg: 'kakao login' };
  }

  @OAuthRedirect(SsoEnum.kakao)
  async redirectKakao(@OAuthUser() oauthDto: OauthDto, @Res() res: Response) {
    const loginResult = await this.authService.loginUser(oauthDto);

    this.clearCookie(res);

    return this.authCookieHelper.handleLoginResult(loginResult, res);
  }

  @ApiRequestVerificationCode()
  @Post('verification/request')
  @UseGuards(TemporalTokenGuard)
  requestVerificationCode(
    @Token(AuthType.TEMP) temporalToken: JwtTemporalPayload,
    @Body() dto: RequestVerificationCodeDto,
  ) {
    return this.authService.requestVerificationCode(temporalToken, dto);
  }

  @ApiVerifyVerificationCode()
  @Post('verification/verify')
  @UseGuards(TemporalTokenGuard)
  verifyCode(
    @Token(AuthType.TEMP) temporalToken: JwtTemporalPayload,
    @Body() dto: VerifyCodeDto,
  ) {
    return this.authService.verifyCode(temporalToken, dto);
  }

  @ApiSignIn()
  @Post('sign-in')
  @UseGuards(TemporalTokenGuard)
  async signIn(
    @Token(AuthType.TEMP) temporalToken: JwtTemporalPayload,
    @Body() dto: RegisterUserDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const signInResult = await this.authService.signIn(temporalToken, dto);

    this.clearCookie(res);

    res.clearCookie(
      this.configService.getOrThrow(ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY),
      TOKEN_COOKIE_OPTIONS(this.NODE_ENV, AuthType.TEMP, true),
    );

    this.authCookieHelper.setTokenCookie(signInResult, res);

    return 'sign-in success';
  }

  @ApiRotateToken()
  @Post('token/rotate')
  @UseGuards(RefreshTokenGuard)
  async rotateToken(
    @Token(AuthType.REFRESH) payload: JwtRefreshPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = await this.authService.rotateToken(payload);

    this.authCookieHelper.setTokenCookie(token, res);

    return 'refresh access_token success';
  }

  @ApiLogout()
  @Post('logout')
  @UseGuards(AccessTokenGuard)
  async logOut(
    @Res({ passthrough: true }) res: Response,
    @Token(AuthType.ACCESS) accessToken: JwtAccessPayload,
    @Body() dto: LogoutDto,
  ) {
    await this.authService.logoutUser(accessToken.id, dto.deviceId);
    this.clearCookie(res);

    return 'logout success';
  }

  private clearCookie(res: Response) {
    res.clearCookie(
      this.configService.getOrThrow(ENV_VARIABLE_KEY.ACCESS_TOKEN_KEY),
      TOKEN_COOKIE_OPTIONS(this.NODE_ENV, AuthType.ACCESS, true),
    );
    res.clearCookie(
      this.configService.getOrThrow(ENV_VARIABLE_KEY.REFRESH_TOKEN_KEY),
      TOKEN_COOKIE_OPTIONS(this.NODE_ENV, AuthType.REFRESH, true),
    );
    res.clearCookie(
      this.configService.getOrThrow(ENV_VARIABLE_KEY.TEMPORAL_TOKEN_KEY),
      TOKEN_COOKIE_OPTIONS(this.NODE_ENV, AuthType.TEMP, true),
    );
  }
}
