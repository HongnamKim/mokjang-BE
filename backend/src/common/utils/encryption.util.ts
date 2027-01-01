import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'crypto';
import { ValueTransformer } from 'typeorm';
import { ENV_VARIABLE_KEY } from '../const/env.const';

export const ENCRYPTED_PREFIX = 'enc:v1:';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

const keys = new Map<string, Buffer>();

// 엔티티를 불러오는 시점에는 .env가 아직 읽히지 않았을 수 있어 처음 쓸 때 만든다
function getKey(purpose: 'encryption' | 'phone-hash'): Buffer {
  let key = keys.get(purpose);

  if (!key) {
    const secret = Buffer.from(
      process.env[ENV_VARIABLE_KEY.ENCRYPTION_KEY] as string,
      'base64',
    );
    key = Buffer.from(hkdfSync('sha256', secret, '', purpose, 32));
    keys.set(purpose, key);
  }

  return key;
}

export function encrypt<T extends string | null | undefined>(value: T): T {
  if (!value) return value;

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, getKey('encryption'), iv);
  const encrypted = Buffer.concat([
    iv,
    cipher.update(value, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  return (ENCRYPTED_PREFIX + encrypted.toString('base64')) as T;
}

export function decrypt<T extends string | null | undefined>(value: T): T {
  if (!value?.startsWith(ENCRYPTED_PREFIX)) return value;

  const data = Buffer.from(value.slice(ENCRYPTED_PREFIX.length), 'base64');
  const decipher = createDecipheriv(
    ALGORITHM,
    getKey('encryption'),
    data.subarray(0, IV_LENGTH),
    { authTagLength: TAG_LENGTH },
  );
  decipher.setAuthTag(data.subarray(-TAG_LENGTH));

  return (decipher.update(
    data.subarray(IV_LENGTH, -TAG_LENGTH),
    undefined,
    'utf8',
  ) + decipher.final('utf8')) as T;
}

// 전화번호는 암호문이 매번 달라 이 해시로 찾는다.
// 숫자만 남기고 국가 번호와 맨 앞의 0을 뺀다. 저장된 해시와 달라지므로 규칙을 바꾸려면 모두 다시 만들어야 한다
export function hashPhone<T extends string | null | undefined>(phone: T): T {
  if (phone === null || phone === undefined) return phone;

  return createHmac('sha256', getKey('phone-hash'))
    .update(phone.replace(/\D/g, '').replace(/^(82)?0?/, ''))
    .digest('hex') as T;
}

export const encryptedTransformer: ValueTransformer = {
  to: encrypt,
  from: decrypt,
};
