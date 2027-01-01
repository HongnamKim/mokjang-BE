import { decrypt, encrypt, hashPhone } from './encryption.util';

process.env.ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');

describe('encryption.util', () => {
  const phone = '01012345678';

  describe('encrypt / decrypt', () => {
    it.each([phone, '주님, 가정을 지켜 주세요.\n🙏', 'enc:v1:글자'])(
      '암호화한 값을 풀면 원래 값이다: %p',
      (value) => {
        expect(encrypt(value)).not.toContain(value);
        expect(decrypt(encrypt(value))).toBe(value);
      },
    );

    it('같은 값도 매번 다른 암호문이 된다', () => {
      expect(encrypt(phone)).not.toBe(encrypt(phone));
    });

    it.each([null, undefined, ''])('빈 값은 그대로 둔다: %p', (value) => {
      expect(encrypt(value)).toBe(value);
      expect(decrypt(value)).toBe(value);
    });

    it('암호화되지 않은 값은 그대로 읽는다', () => {
      expect(decrypt(phone)).toBe(phone);
    });

    it('바뀐 암호문은 거부한다', () => {
      const encrypted = encrypt(phone);
      const index = 30;
      const tampered =
        encrypted.slice(0, index) +
        (encrypted[index] === 'A' ? 'B' : 'A') +
        encrypted.slice(index + 1);

      expect(() => decrypt(tampered)).toThrow();
    });

    // 방식이 실수로 바뀌면 이미 저장된 값을 읽지 못한다
    it('저장된 형식을 계속 읽을 수 있다', () => {
      expect(
        decrypt('enc:v1:AgICAgICAgICAgIC4X3CWVD5tbvYAdtA9oobnCRL/WleZIzFh5Cy'),
      ).toBe(phone);
    });
  });

  describe('hashPhone', () => {
    // 해시가 바뀌면 이미 저장된 번호를 찾지 못한다
    it('해시 값이 바뀌지 않는다', () => {
      expect(hashPhone(phone)).toBe(
        'bec1a58ebdbf65c73b8ab6f6391986d1acc5dff533a4db2022c666a8410e19dd',
      );
    });

    it.each([
      '010-1234 5678',
      '010.1234.5678',
      '(010)1234-5678',
      '010–1234–5678',
      '1012345678', // 엑셀에서 앞의 0이 빠진 번호
      '+82 10-1234-5678',
      '+82-010-1234-5678',
    ])('같은 번호는 쓰는 형식이 달라도 같은 해시다: %s', (written) => {
      expect(hashPhone(written)).toBe(hashPhone(phone));
    });

    it('지역 번호가 있는 집 전화도 형식과 상관없이 같은 해시다', () => {
      expect(hashPhone('02)123-4567')).toBe(hashPhone('021234567'));
      expect(hashPhone('+82-2-123-4567')).toBe(hashPhone('021234567'));
    });

    it('번호가 다르면 해시도 다르다', () => {
      expect(hashPhone('01012345679')).not.toBe(hashPhone(phone));
    });

    it('번호가 없으면 해시도 없다', () => {
      expect(hashPhone(null)).toBeNull();
      expect(hashPhone(undefined)).toBeUndefined();
    });

    it('빈 문자열은 해시를 만든다(비울 수 없는 컬럼용)', () => {
      expect(hashPhone('')).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});
