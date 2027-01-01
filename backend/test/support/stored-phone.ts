import { DataSource, EntityTarget } from 'typeorm';
import {
  ENCRYPTED_PREFIX,
  hashPhone,
} from '../../src/common/utils/encryption.util';

// 엔티티로 조회하면 번호가 복호화되고 해시는 빠지므로, DB 에 저장된 값을 직접 읽어 암호문과 검색용 해시인지 확인한다
export async function expectStoredPhone(
  ds: DataSource,
  entity: EntityTarget<object>,
  id: number,
  phone: string,
): Promise<void> {
  const [row] = await ds.query(
    `SELECT "mobilePhone", "mobilePhoneHash" FROM "${ds.getMetadata(entity).tableName}" WHERE id = $1`,
    [id],
  );
  expect(row.mobilePhone.startsWith(ENCRYPTED_PREFIX)).toBe(true);
  expect(row.mobilePhoneHash).toBe(hashPhone(phone));
}
