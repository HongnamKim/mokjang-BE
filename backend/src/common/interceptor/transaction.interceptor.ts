import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { catchError, concatMap, Observable } from 'rxjs';
import { DataSource } from 'typeorm';
import { CustomRequest } from '../custom-request';

@Injectable()
export class TransactionInterceptor implements NestInterceptor {
  constructor(private readonly dataSource: DataSource) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler<any>,
  ): Promise<Observable<any>> {
    const queryRunner = this.dataSource.createQueryRunner();
    try {
      await queryRunner.connect();

      await queryRunner.startTransaction();
    } catch (e) {
      await queryRunner.release();

      throw e;
    }

    const req: CustomRequest = context.switchToHttp().getRequest();

    req.queryRunner = queryRunner;

    return next.handle().pipe(
      concatMap(async (data) => {
        await queryRunner.commitTransaction();
        await queryRunner.release();

        return data;
      }),
      catchError(async (e) => {
        try {
          if (queryRunner.isTransactionActive) {
            await queryRunner.rollbackTransaction();
          }
        } catch {
          // 롤백 실패가 원래 오류를 가리지 않게 한다
        } finally {
          if (!queryRunner.isReleased) {
            await queryRunner.release();
          }
        }

        throw e;
      }),
    );
  }
}
