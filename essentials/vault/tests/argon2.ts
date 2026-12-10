import sodium from 'libsodium-wrappers-sumo'

type Argon2Options = { t: number; m: number; p: number; dkLen: number; version?: number }

export async function argon2idAsync(password: Uint8Array, salt: Uint8Array, options: Argon2Options): Promise<Uint8Array> {
  if (options.p !== 1 || options.version !== 0x13) throw new Error('libsodium derives Argon2id 1.3 with one lane only')
  await sodium.ready
  return sodium.crypto_pwhash(options.dkLen, password, salt, options.t, options.m * 1024, sodium.crypto_pwhash_ALG_ARGON2ID13)
}
