import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ADMIN_COOKIE } from '../const/admin.const';
import { AdminAuthService } from '../service/admin-auth.service';

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly adminAuthService: AdminAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();

    req.admin = await this.adminAuthService.verify(req.cookies[ADMIN_COOKIE]);

    return true;
  }
}
