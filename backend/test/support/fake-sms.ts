import { SolapiMessageService } from 'solapi';

type SendArg = Parameters<SolapiMessageService['send']>[0];

// COOLSMS_CLIENT(Solapi) 대신 주입하는 가짜 문자 클라이언트. 성공한 send 인자를 sent 에 기록한다.
export class FakeSmsClient {
  sent: SendArg[] = [];
  private nextError: Error | null = null;

  async send(arg: SendArg): Promise<unknown> {
    if (this.nextError) {
      const error = this.nextError;
      this.nextError = null;
      throw error;
    }
    this.sent.push(arg);
    return {};
  }

  // 다음 send 1회가 이 예외를 던진다 (sent 에는 기록하지 않음)
  failNext(error: Error = new Error('가짜 문자 발송 실패')): void {
    this.nextError = error;
  }

  reset(): void {
    this.sent = [];
    this.nextError = null;
  }
}
