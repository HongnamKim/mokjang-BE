import { BadRequestException } from '@nestjs/common';

// 사람이 고칠 수 있는 입력 오류. 오류 화면 대신 입력한 폼에 다시 보여준다
export class AdminInputException extends BadRequestException {
  constructor(
    readonly field: 'max' | 'reason',
    message: string,
  ) {
    super(message);
  }
}
