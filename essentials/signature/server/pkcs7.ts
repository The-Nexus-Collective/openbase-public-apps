import { fromBase64, hex, sha256, toBase64 } from '../shared/bytes'
import { OID, bits, bool, children, content, ctx, int, nul, octets, oid, read, readOid, readTime, seq, set, setOf, time, utf8, whole, type Node } from './der'

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const
const algorithm = () => seq(oid(OID.sha256WithRSA), nul())
const own = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>

export type Certificate = { privateKey: string; certificate: string; fingerprint: string; validUntil: string }

/**
 * A self-signed RSA-2048 certificate for signing PDFs, valid `years` from
 * `now`. The private key comes back as PKCS#8 and the certificate as DER,
 * both base64.
 */
export async function createCertificate(subject: { name: string; organization: string }, now: Date, years = 10): Promise<Certificate> {
  const pair = (await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])) as CryptoKeyPair
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const serial = crypto.getRandomValues(new Uint8Array(16))
  serial[0] = (serial[0]! & 0x7f) | 0x01
  const name = seq(set(seq(oid(OID.commonName), utf8(subject.name))), set(seq(oid(OID.organization), utf8(subject.organization))))
  const until = new Date(now.getTime())
  until.setUTCFullYear(until.getUTCFullYear() + years)
  const keyId = new Uint8Array(await crypto.subtle.digest('SHA-1', own(spki))).subarray(0, 20)
  const extensions = ctx(
    3,
    seq(
      seq(oid(OID.basicConstraints), bool(true), octets(seq())),
      seq(oid(OID.keyUsage), bool(true), octets(bits(new Uint8Array([0xc0]), 6))),
      seq(oid(OID.subjectKeyIdentifier), octets(octets(keyId))),
    ),
  )
  const tbs = seq(ctx(0, int(2)), int(serial), algorithm(), name, seq(time(now), time(until)), name, spki, extensions)
  const signature = new Uint8Array(await crypto.subtle.sign(RSA, pair.privateKey, own(tbs)))
  const der = seq(tbs, algorithm(), bits(signature))
  return { privateKey: toBase64(pkcs8), certificate: toBase64(der), fingerprint: hex(await sha256(der)), validUntil: until.toISOString() }
}

/** The parts of a certificate the signature and its check need. */
function certificateParts(cert: Uint8Array): { issuer: Uint8Array; serial: Uint8Array; spki: Uint8Array; subject: Node; notAfter: Date | null } {
  const tbs = children(cert, read(cert))[0]!
  const kids = children(cert, tbs)
  const off = kids[0]?.tag === 0xa0 ? 1 : 0
  const validity = children(cert, kids[off + 3]!)
  return {
    serial: whole(cert, kids[off]!),
    issuer: whole(cert, kids[off + 2]!),
    subject: kids[off + 4]!,
    spki: whole(cert, kids[off + 5]!),
    notAfter: validity[1] ? readTime(cert, validity[1]) : null,
  }
}

export function commonName(cert: Uint8Array): string | null {
  const { subject } = certificateParts(cert)
  for (const rdn of children(cert, subject)) {
    for (const atv of children(cert, rdn)) {
      const [type, value] = children(cert, atv)
      if (type && value && readOid(cert, type) === OID.commonName) return new TextDecoder().decode(content(cert, value))
    }
  }
  return null
}

/**
 * A detached CMS SignedData (PKCS#7) over `data`, as PDF signatures with
 * SubFilter adbe.pkcs7.detached hold it: SHA-256, RSA, signing time and the
 * signing certificate as signed attributes, the certificate included.
 */
export async function signDetached(data: Uint8Array, key: { privateKey: string; certificate: string }, at: Date): Promise<Uint8Array> {
  const cert = fromBase64(key.certificate)
  const digest = await sha256(data)
  const attributes = setOf([
    seq(oid(OID.contentType), set(oid(OID.data))),
    seq(oid(OID.signingTime), set(time(at))),
    seq(oid(OID.messageDigest), set(octets(digest))),
    seq(oid(OID.signingCertificateV2), set(seq(seq(seq(octets(await sha256(cert))))))),
  ])
  const privateKey = await crypto.subtle.importKey('pkcs8', own(fromBase64(key.privateKey)), RSA, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign(RSA, privateKey, own(attributes)))
  const signedAttributes = attributes.slice()
  signedAttributes[0] = 0xa0
  const { issuer, serial } = certificateParts(cert)
  const sha = seq(oid(OID.sha256), nul())
  const signerInfo = seq(int(1), seq(issuer, serial), sha, signedAttributes, seq(oid(OID.rsaEncryption), nul()), octets(signature))
  const signedData = seq(int(1), set(sha), seq(oid(OID.data)), ctx(0, cert), set(signerInfo))
  return seq(oid(OID.signedData), ctx(0, signedData))
}

export type Verified = {
  /** The signed bytes are unchanged and the signature matches the certificate in it. */
  valid: boolean
  digestMatches: boolean
  signatureMatches: boolean
  signedAt: string | null
  signer: string | null
  /** SHA-256 of the certificate, to compare with the workspace's. */
  fingerprint: string | null
  validUntil: string | null
}

/** Checks a detached CMS signature over `data`. Only RSA with SHA-256, as this app signs. */
export async function verifyDetached(cms: Uint8Array, data: Uint8Array): Promise<Verified> {
  const none: Verified = { valid: false, digestMatches: false, signatureMatches: false, signedAt: null, signer: null, fingerprint: null, validUntil: null }
  const info = children(cms, read(cms))
  if (!info[0] || readOid(cms, info[0]) !== OID.signedData || !info[1]) return none
  const signed = children(cms, children(cms, info[1])[0]!)
  const certs = signed.find((n) => n.tag === 0xa0)
  const infos = signed[signed.length - 1]
  if (!certs || !infos || infos.tag !== 0x31) return none
  const certNode = children(cms, certs)[0]
  const signerInfo = children(cms, infos)[0]
  if (!certNode || !signerInfo) return none
  const cert = whole(cms, certNode).slice()
  const parts = certificateParts(cert)
  const fields = children(cms, signerInfo)
  const attrs = fields.find((n) => n.tag === 0xa0)
  const signature = fields[fields.length - 1]
  if (!attrs || !signature || signature.tag !== 0x04) return none
  let messageDigest: Uint8Array | null = null
  let signedAt: Date | null = null
  for (const attr of children(cms, attrs)) {
    const [type, values] = children(cms, attr)
    if (!type || !values) continue
    const value = children(cms, values)[0]
    if (!value) continue
    const name = readOid(cms, type)
    if (name === OID.messageDigest) messageDigest = content(cms, value)
    if (name === OID.signingTime) signedAt = readTime(cms, value)
  }
  const digest = await sha256(data)
  const digestMatches = !!messageDigest && hex(messageDigest) === hex(digest)
  const signedBytes = whole(cms, attrs).slice()
  signedBytes[0] = 0x31
  let signatureMatches = false
  try {
    const key = await crypto.subtle.importKey('spki', own(parts.spki.slice()), RSA, false, ['verify'])
    signatureMatches = await crypto.subtle.verify(RSA, key, own(content(cms, signature).slice()), own(signedBytes))
  } catch {
    signatureMatches = false
  }
  return {
    valid: digestMatches && signatureMatches,
    digestMatches,
    signatureMatches,
    signedAt: signedAt?.toISOString() ?? null,
    signer: commonName(cert),
    fingerprint: hex(await sha256(cert)),
    validUntil: parts.notAfter?.toISOString() ?? null,
  }
}