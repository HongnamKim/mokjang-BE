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
    await queryRunner.connect();

    await queryRunner.startTransaction();

    const req: CustomRequest = context.switchToHttp().getRequest();

    req.queryRunner = queryRunner;

    return next.handle().pipe(
      concatMap(async (data) => {
        await queryRunner.commitTransaction();
        await queryRunner.release();

        return data;
      }),
      catchError(async (e) => {
        if (queryRunner.isTransactionActive) {
          await queryRunner.rollbackTransaction();
        }
        if (!queryRunner.isReleased) {
          await queryRunner.release();
        }

        throw e;
      }),
    );
  }
}
