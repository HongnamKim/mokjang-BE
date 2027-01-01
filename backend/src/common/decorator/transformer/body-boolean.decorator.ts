import { Transform } from 'class-transformer';

/**
 * JSON body 에서 boolean 을 받는 DTO 프로퍼티에 IsBoolean 과 함께 사용
 *
 * 전역 파이프의 암묵 변환이 문자열 'false' 를 true 로 바꾸므로, 변환 전 값을 되돌려 IsBoolean 이 거부하게 한다
 * @constructor
 */
export function BodyBoolean() {
  return Transform(({ key, obj }) => obj[key], { toClassOnly: true });
}
