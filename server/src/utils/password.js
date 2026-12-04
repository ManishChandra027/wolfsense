import { argon2id, hash, verify } from 'argon2';

const hashingOptions = {
  type: argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

export function hashPassword(password) {
  return hash(password, hashingOptions);
}

export function verifyPassword(passwordHash, password) {
  return verify(passwordHash, password);
}
