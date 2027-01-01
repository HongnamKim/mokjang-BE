import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Response } from 'express';

// 어드민은 사람이 보는 화면이므로 오류도 JSON 이 아니라 화면으로 보여준다
@Catch()
export class AdminExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AdminExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof UnauthorizedException) {
      return res.redirect('/admin/login');
    }

    if (exception instanceof HttpException) {
      return res
        .status(exception.getStatus())
        .render('error', { title: '오류', message: exception.message });
    }

    this.logger.error(
      exception instanceof Error ? exception.stack : String(exception),
    );

    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).render('error', {
      title: '오류',
      message: '문제가 생겼습니다. 잠시 후 다시 시도해 주세요.',
    });
  }
}
