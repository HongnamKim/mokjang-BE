import { ValidationError, ValidationPipe } from '@nestjs/common';

/**
 * IsOptionalNotNull 필드에 null 이 오면 null 불가 메시지만 응답한다
 * (문자열·길이 같은 나머지 검증 메시지는 null 때문에 함께 실패한 것이라 뺀다)
 */
export class AppValidationPipe extends ValidationPipe {
  protected override flattenValidationErrors(
    validationErrors: ValidationError[],
  ): string[] {
    return super.flattenValidationErrors(validationErrors.map(keepNotNullOnly));
  }
}

function keepNotNullOnly(error: ValidationError): ValidationError {
  const isNotNull = error.constraints?.isNotNull;

  return {
    ...error,
    constraints: isNotNull ? { isNotNull } : error.constraints,
    children: error.children?.map(keepNotNullOnly),
  };
}
