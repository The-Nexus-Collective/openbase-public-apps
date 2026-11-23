import * as asn1js from 'asn1js'
import * as pkijs from 'pkijs'
import { fromBase64, hex, sha256, toBase64 } from '../shared/bytes'

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const
const OID = {
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  sha256: '2.16.840.1.101.3.4.2.1',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  subjectKeyIdentifier: '2.5.29.14',
}

const own = (b: Uint8Array) => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer) as ArrayBuffer

let engine: pkijs.ICryptoEngine | null = null
function crypto(): pkijs.ICryptoEngine {
  return (engine ??= new pkijs.CryptoEngine({ name: 'webcrypto', crypto: globalThis.crypto }))
}

function parse<T>(der: Uint8Array, make: (schema: asn1js.AsnType) => T): T {
  const asn = asn1js.fromBER(own(der))
  if (asn.offset === -1) throw new Error('Not DER')
  return make(asn.result)
}

const readCertificate = (der: Uint8Array) => parse(der, (schema) => new pkijs.Certificate({ schema }))

/** CN and O as two relative names; pkijs would put every attribute into one multi-valued name. */
function distinguishedName(subject: { name: string; organization: string }): pkijs.RelativeDistinguishedNames {
  const rdn = (type: string, value: string) =>
    new asn1js.Set({ value: [new pkijs.AttributeTypeAndValue({ type, value: new asn1js.Utf8String({ value }) }).toSchema()] })
  const der = new asn1js.Sequence({ value: [rdn(OID.commonName, subject.name), rdn(OID.organization, subject.organization)] }).toBER(false)
  return parse(new Uint8Array(der), (schema) => new pkijs.RelativeDistinguishedNames({ schema }))
}

export type Certificate = { privateKey: string; certificate: string; fingerprint: string; validUntil: string }

/**
 * A self-signed RSA-2048 certificate for signing PDFs, valid `years` from
 * `now`. The private key comes back as PKCS#8 and the certificate as DER,
 * both base64.
 */
export async function createCertificate(subject: { name: string; organization: string }, now: Date, years = 10): Promise<Certificate> {
  const subtle = globalThis.crypto.subtle
  const pair = (await subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify'])) as CryptoKeyPair
  const until = new Date(now.getTime())
  until.setUTCFullYear(until.getUTCFullYear() + years)
  const serial = globalThis.crypto.getRandomValues(new Uint8Array(16))
  serial[0] = (serial[0]! & 0x7f) | 0x01

  const cert = new pkijs.Certificate()
  cert.version = 2
  cert.serialNumber = new asn1js.Integer({ valueHex: own(serial) })
  cert.subject = distinguishedName(subject)
  cert.issuer = distinguishedName(subject)
  cert.notBefore.value = now
  cert.notAfter.value = until
  await cert.subjectPublicKeyInfo.importKey(pair.publicKey, crypto())
  const spki = new Uint8Array(await subtle.exportKey('spki', pair.publicKey))
  const keyId = new Uint8Array(await subtle.digest('SHA-1', own(spki))).subarray(0, 20)
  cert.extensions = [
    new pkijs.Extension({ extnID: OID.basicConstraints, critical: true, extnValue: new pkijs.BasicConstraints({ cA: false }).toSchema().toBER(false) }),
    // digitalSignature and nonRepudiation
    new pkijs.Extension({ extnID: OID.keyUsage, critical: true, extnValue: new asn1js.BitString({ valueHex: own(new Uint8Array([0xc0])), unusedBits: 6 }).toBER(false) }),
    new pkijs.Extension({ extnID: OID.subjectKeyIdentifier, extnValue: new asn1js.OctetString({ valueHex: own(keyId) }).toBER(false) }),
  ]
  await cert.sign(pair.privateKey, 'SHA-256', crypto())
  const der = new Uint8Array(cert.toSchema(true).toBER(false))
  const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey))
  return { privateKey: toBase64(pkcs8), certificate: toBase64(der), fingerprint: hex(await sha256(der)), validUntil: until.toISOString() }
}

export function commonName(der: Uint8Array): string | null {
  const cert = readCertificate(der)
  const cn = cert.subject.typesAndValues.find((t) => t.type === OID.commonName)
  return cn ? String(cn.value.valueBlock.value) : null
}

/**
 * A detached CMS SignedData (PKCS#7) over `data`, as PDF signatures with
 * SubFilter adbe.pkcs7.detached hold it: SHA-256, RSA, content type, signing
 * time, message digest and the signing certificate (ESS v2) as signed
 * attributes, the certificate included.
 */
export async function signDetached(data: Uint8Array, key: { privateKey: string; certificate: string }, at: Date): Promise<Uint8Array> {
  const certDer = fromBase64(key.certificate)
  const cert = readCertificate(certDer)
  const privateKey = await globalThis.crypto.subtle.importKey('pkcs8', own(fromBase64(key.privateKey)), RSA, false, ['sign'])
  const digest = await sha256(data)
  const essCertIdV2 = new asn1js.Sequence({
    value: [new asn1js.Sequence({ value: [new asn1js.Sequence({ value: [new asn1js.OctetString({ valueHex: own(await sha256(certDer)) })] })] })],
  })
  const signedData = new pkijs.SignedData({
    version: 1,
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: OID.data }),
    signerInfos: [
      new pkijs.SignerInfo({
        version: 1,
        sid: new pkijs.IssuerAndSerialNumber({ issuer: cert.issuer, serialNumber: cert.serialNumber }),
        signedAttrs: new pkijs.SignedAndUnsignedAttributes({
          type: 0,
          attributes: [
            new pkijs.Attribute({ type: OID.contentType, values: [new asn1js.ObjectIdentifier({ value: OID.data })] }),
            new pkijs.Attribute({ type: OID.signingTime, values: [new asn1js.UTCTime({ valueDate: at })] }),
            new pkijs.Attribute({ type: OID.messageDigest, values: [new asn1js.OctetString({ valueHex: own(digest) })] }),
            new pkijs.Attribute({ type: OID.signingCertificateV2, values: [essCertIdV2] }),
          ],
        }),
      }),
    ],
    certificates: [cert],
  })
  await signedData.sign(privateKey, 0, 'SHA-256', undefined, crypto())
  const content = new pkijs.ContentInfo({ contentType: OID.signedData, content: signedData.toSchema(true) })
  return new Uint8Array(content.toSchema().toBER(false))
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

const NONE: Verified = { valid: false, digestMatches: false, signatureMatches: false, signedAt: null, signer: null, fingerprint: null, validUntil: null }

/** Checks a detached CMS signature over `data` against the certificate it carries; trust in that certificate is the caller's to judge. */
export async function verifyDetached(cms: Uint8Array, data: Uint8Array): Promise<Verified> {
  let signedData: pkijs.SignedData
  try {
    const info = parse(cms, (schema) => new pkijs.ContentInfo({ schema }))
    if (info.contentType !== OID.signedData) return NONE
    signedData = new pkijs.SignedData({ schema: info.content })
  } catch {
    return NONE
  }
  const signerInfo = signedData.signerInfos[0]
  const cert = signedData.certificates?.find((c): c is pkijs.Certificate => c instanceof pkijs.Certificate)
  if (!signerInfo || !cert) return NONE
  const attribute = (type: string) => signerInfo.signedAttrs?.attributes.find((a) => a.type === type)?.values[0]
  const messageDigest = attribute(OID.messageDigest)
  const time = attribute(OID.signingTime)
  const digestMatches = messageDigest instanceof asn1js.OctetString && hex(new Uint8Array(messageDigest.valueBlock.valueHexView)) === hex(await sha256(data))
  let signatureMatches = false
  try {
    const result = await signedData.verify({ signer: 0, data: own(data), checkChain: false, extendedMode: true }, crypto())
    signatureMatches = !!result.signatureVerified
  } catch {
    signatureMatches = false
  }
  const certDer = new Uint8Array(cert.toSchema(true).toBER(false))
  return {
    valid: digestMatches && signatureMatches,
    digestMatches,
    signatureMatches,
    signedAt: time instanceof asn1js.UTCTime || time instanceof asn1js.GeneralizedTime ? time.toDate().toISOString() : null,
    signer: commonName(certDer),
    fingerprint: hex(await sha256(certDer)),
    validUntil: cert.notAfter.value.toISOString(),
  }
}
