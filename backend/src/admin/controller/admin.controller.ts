import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Redirect,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { ChurchModel } from '../../churches/entity/church.entity';
import { ChurchUserRole } from '../../user/const/user-role.enum';
import { UserModel } from '../../user/entity/user.entity';
import { ADMIN_REASON_MAX_LENGTH } from '../const/admin.const';
import { AdminInputException } from '../exception/admin-input.exception';
import { AdminExceptionFilter } from '../filter/admin-exception.filter';
import { AdminGuard } from '../guard/admin.guard';
import { AdminService } from '../service/admin.service';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatPhone,
  toHref,
  toPage,
  toText,
} from '../util/admin-format.util';

type AdminRequest = Request & { admin: UserModel };
type Input = Record<string, unknown>;
type FormState = { max?: string; reason?: string; error?: AdminInputException };

const ROLE_LABEL: Record<string, string> = {
  [ChurchUserRole.OWNER]: '소유자',
  [ChurchUserRole.MANAGER]: '관리자',
  [ChurchUserRole.MEMBER]: '교인',
  [ChurchUserRole.NONE]: '소속 없음',
};

const PROVIDER_LABEL: Record<string, string> = {
  google: '구글',
  naver: '네이버',
  kakao: '카카오',
  apple: '애플',
};

const IdPipe = new ParseIntPipe({
  exceptionFactory: () => new BadRequestException('주소가 올바르지 않습니다.'),
});

@ApiExcludeController()
@UseGuards(AdminGuard)
@UseFilters(AdminExceptionFilter)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get()
  @Redirect('/admin/churches')
  index() {}

  @Get('churches')
  async churches(
    @Query() query: Input,
    @Req() req: AdminRequest,
    @Res() res: Response,
  ) {
    res.render('churches', await this.churchList(req, query));
  }

  @Get('churches/:churchId')
  async church(
    @Param('churchId', IdPipe) churchId: number,
    @Query() query: Input,
    @Req() req: AdminRequest,
    @Res() res: Response,
  ) {
    await this.renderChurch(req, res, churchId, query);
  }

  @Post('churches/:churchId/limit')
  async changeMemberLimit(
    @Param('churchId', IdPipe) churchId: number,
    @Query() query: Input,
    @Body() body: Input,
    @Req() req: AdminRequest,
    @Res() res: Response,
  ) {
    const max = toText(body.max);
    const reason = toText(body.reason);

    try {
      await this.adminService.changeMemberLimit(
        req.admin.id,
        churchId,
        max,
        reason,
      );
    } catch (error) {
      if (!(error instanceof AdminInputException)) throw error;

      res.status(HttpStatus.BAD_REQUEST);
      return this.renderChurch(req, res, churchId, query, {
        max,
        reason,
        error,
      });
    }

    this.redirectToSaved(res, churchId, query);
  }

  @Get('churches/:churchId/owner')
  async owner(
    @Param('churchId', IdPipe) churchId: number,
    @Query('to', IdPipe) to: number,
    @Query() query: Input,
    @Req() req: AdminRequest,
    @Res() res: Response,
  ) {
    await this.renderOwner(req, res, churchId, to, query);
  }

  @Post('churches/:churchId/owner')
  async changeOwner(
    @Param('churchId', IdPipe) churchId: number,
    @Body('to', IdPipe) to: number,
    @Query() query: Input,
    @Body() body: Input,
    @Req() req: AdminRequest,
    @Res() res: Response,
  ) {
    const reason = toText(body.reason);

    try {
      await this.adminService.changeOwner(req.admin.id, churchId, to, reason);
    } catch (error) {
      if (!(error instanceof AdminInputException)) throw error;

      res.status(HttpStatus.BAD_REQUEST);
      return this.renderOwner(req, res, churchId, to, query, {
        reason,
        error,
      });
    }

    this.redirectToSaved(res, churchId, query);
  }

  @Get('users')
  async users(
    @Query() query: Input,
    @Req() req: AdminRequest,
    @Res() res: Response,
  ) {
    res.render('users', await this.userList(req, query));
  }

  @Get('users/:userId')
  async user(
    @Param('userId', IdPipe) userId: number,
    @Query() query: Input,
    @Req() req: AdminRequest,
    @Res() res: Response,
  ) {
    const user = await this.adminService.findUser(userId);

    res.render('users', {
      ...(await this.userList(req, query)),
      title: user.name,
      back: toHref('/admin/users', this.userQuery(query)),
      user: this.toUser(user),
    });
  }

  private async renderChurch(
    req: AdminRequest,
    res: Response,
    churchId: number,
    query: Input,
    form: FormState = {},
  ) {
    const { church, memberCount, managers, logs } =
      await this.adminService.findChurch(churchId);
    const listQuery = this.churchQuery(query);
    const max = church.subscription?.maxMembers;

    res.render('churches', {
      ...(await this.churchList(req, query)),
      title: church.name,
      back: toHref('/admin/churches', listQuery),
      church: {
        ...this.toCapacity(church, memberCount),
        name: church.name,
        left: max > memberCount && formatNumber(max - memberCount),
        pastor: church.pastor,
        denomination: church.denomination,
        phone: formatPhone(church.phone),
        address: `${church.address} ${church.detailAddress}`.trim(),
        createdAt: formatDate(church.createdAt),
        noManager: !managers.some(
          ({ role }) => role === ChurchUserRole.MANAGER,
        ),
        managers: managers.map(({ id, role, userId, user }) => ({
          name: user.name,
          href: `/admin/users/${userId}`,
          phone: formatPhone(user.mobilePhone),
          role,
          roleLabel: ROLE_LABEL[role],
          ownerHref:
            church.ownerUserId &&
            role === ChurchUserRole.MANAGER &&
            toHref(`/admin/churches/${churchId}/owner`, {
              ...listQuery,
              to: id,
            }),
        })),
        logs: logs.map(({ createdAt, content, reason }) => ({
          createdAt: formatDateTime(createdAt),
          content,
          reason,
        })),
      },
      saved: query.saved && logs[0]?.content,
      form: {
        action: toHref(`/admin/churches/${churchId}/limit`, listQuery),
        max: form.max ?? max,
        ...this.toForm(form),
      },
    });
  }

  private async renderOwner(
    req: AdminRequest,
    res: Response,
    churchId: number,
    to: number,
    query: Input,
    form: FormState = {},
  ) {
    const newOwner = await this.adminService.findNewOwner(churchId, to);
    const { church } = await this.adminService.findChurch(churchId);
    const listQuery = this.churchQuery(query);

    res.render('churches', {
      ...(await this.churchList(req, query)),
      title: '소유자 변경',
      back: toHref('/admin/churches', listQuery),
      owner: {
        to,
        name: newOwner.user.name,
        currentName: church.ownerUser?.name,
        churchName: church.name,
        churchHref: toHref(`/admin/churches/${churchId}`, listQuery),
      },
      form: {
        action: toHref(`/admin/churches/${churchId}/owner`, listQuery),
        ...this.toForm(form),
      },
    });
  }

  private async churchList(req: AdminRequest, query: Input) {
    const listQuery = this.churchQuery(query);
    const { total, page, lastPage, items, counts } =
      await this.adminService.findChurches(listQuery.name, toPage(query.page));

    return {
      title: '교회',
      admin: req.admin.name,
      onChurches: true,
      name: listQuery.name,
      total: formatNumber(total),
      pager: this.toPager('/admin/churches', listQuery, page, lastPage),
      items: items.map((church) => ({
        ...this.toCapacity(church, counts.get(church.id) ?? 0),
        name: church.name,
        href: toHref(`/admin/churches/${church.id}`, listQuery),
        owner: church.ownerUser?.name,
        createdAt: formatDate(church.createdAt),
      })),
    };
  }

  private async userList(req: AdminRequest, query: Input) {
    const listQuery = this.userQuery(query);
    const { total, page, lastPage, items } = await this.adminService.findUsers(
      listQuery.keyword,
      toPage(query.page),
    );

    return {
      title: '회원',
      admin: req.admin.name,
      onUsers: true,
      keyword: listQuery.keyword,
      total: formatNumber(total),
      pager: this.toPager('/admin/users', listQuery, page, lastPage),
      items: items.map((user) => ({
        ...this.toUser(user),
        href: toHref(`/admin/users/${user.id}`, listQuery),
      })),
    };
  }

  // 모달을 열고 닫아도 보던 목록이 유지되도록 상세 주소에도 붙인다
  private churchQuery(query: Input) {
    return { name: toText(query.name), page: this.toPageQuery(query) };
  }

  private userQuery(query: Input) {
    return { keyword: toText(query.keyword), page: this.toPageQuery(query) };
  }

  private toPageQuery(query: Input) {
    const page = toPage(query.page);

    return page > 1 ? page : undefined;
  }

  private toPager(
    path: string,
    listQuery: Record<string, string | number | undefined>,
    page: number,
    lastPage: number,
  ) {
    return (
      lastPage > 1 && {
        page,
        lastPage,
        prev: page > 1 && toHref(path, { ...listQuery, page: page - 1 }),
        next: page < lastPage && toHref(path, { ...listQuery, page: page + 1 }),
      }
    );
  }

  private toCapacity({ subscription }: ChurchModel, memberCount: number) {
    const count = formatNumber(memberCount);

    if (!subscription) {
      return { count };
    }

    const { maxMembers } = subscription;
    const full = memberCount >= maxMembers;
    const warn = !full && memberCount >= maxMembers * 0.9;

    return {
      count,
      max: formatNumber(maxMembers),
      meter: {
        state: full ? 'full' : warn ? 'warn' : '',
        label: full ? '한도 도달' : warn ? '90% 이상' : '',
        now: memberCount,
        max: maxMembers,
        percent: Math.min(100, (memberCount / maxMembers) * 100),
      },
    };
  }

  private toUser(user: UserModel) {
    const churchUser = user.churchUser[0];
    const role = churchUser?.role ?? ChurchUserRole.NONE;

    return {
      name: user.name,
      phone: formatPhone(user.mobilePhone),
      church: churchUser?.church.name,
      churchHref: churchUser && `/admin/churches/${churchUser.church.id}`,
      role,
      roleLabel: ROLE_LABEL[role],
      provider: PROVIDER_LABEL[user.provider],
      createdAt: formatDate(user.createdAt),
    };
  }

  private toForm({ reason, error }: FormState) {
    return {
      reason,
      reasonMaxLength: ADMIN_REASON_MAX_LENGTH,
      error: error?.message,
      maxInvalid: error?.field === 'max',
      reasonInvalid: error?.field === 'reason',
    };
  }

  // 303: 새로고침해도 다시 저장되지 않는다
  private redirectToSaved(res: Response, churchId: number, query: Input) {
    res.redirect(
      HttpStatus.SEE_OTHER,
      toHref(`/admin/churches/${churchId}`, {
        ...this.churchQuery(query),
        saved: 1,
      }),
    );
  }
}
