import { createCipheriv, createDecipheriv, createHash, getCiphers } from 'node:crypto'
import { unsafe as aes } from '@noble/ciphers/aes.js'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import * as CFB from 'cfb'
import { recordsOf, writeContainer } from './hwp5-file'

const HEADER = '/FileHeader'
const ENCRYPTED = 0x02
const UNSUPPORTED_FLAGS = 0x04 | 0x10
const ENCRYPT_VERSION = 4
const DOC_INFO_LIMIT = 64 * 1024 * 1024
const NATIVE_CFB1 = getCiphers().includes('aes-128-cfb1')

export type HwpPasswordKind = 'plain' | 'protected' | 'unsupported'

function kindOf(header: Buffer | null): HwpPasswordKind {
  if (!header || header.length < 48) return 'unsupported'
  const flags = header.readUInt32LE(36)
  if ((flags & UNSUPPORTED_FLAGS) !== 0) return 'unsupported'
  if ((flags & ENCRYPTED) === 0) return 'plain'
  return header.readUInt32LE(44) === ENCRYPT_VERSION ? 'protected' : 'unsupported'
}

function readEnvelope(data: Uint8Array) {
  const file = CFB.read(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
    type: 'buffer',
  })
  const header = CFB.find(file, HEADER)
  if (!header?.content) throw new Error('hwp: missing FileHeader')
  const bytes = Buffer.from(header.content as Uint8Array)
  if (bytes.toString('ascii', 0, 17) !== 'HWP Document File')
    throw new Error('hwp: invalid FileHeader')
  return { file, header, bytes }
}

export function hwp5PasswordKind(data: Uint8Array): HwpPasswordKind {
  try {
    return kindOf(readEnvelope(data).bytes)
  } catch {
    return 'unsupported'
  }
}

// HWP5 EncryptVersion 4 key derivation, as in rhwp-password-crypto at 981ce66b.
function keyOf(password: string): Buffer {
  const bytes = Buffer.from(password, 'utf8')
  const input = Buffer.alloc(bytes.length * 2)
  for (let i = 0; i < bytes.length; i++) {
    const previous = i === 0 ? 0xec : bytes[i - 1]!
    input[2 * i] = ((previous << 1) | (previous >>> 7)) & 0xff
    input[2 * i + 1] = bytes[i]!
  }
  const key = createHash('sha1').update(input).digest().subarray(0, 16)
  input.fill(0)
  bytes.fill(0)
  return key
}

// Electron's BoringSSL exposes AES block operations but no CFB1 cipher.
export function transformHwp5Feedback(
  input: Uint8Array,
  key: Uint32Array,
  encrypt: boolean,
): Buffer {
  const register = new Uint8Array(16)
  const block = new Uint8Array(16)
  const output = Buffer.allocUnsafe(input.length)
  for (let index = 0; index < input.length; index++) {
    const byte = input[index]!
    let value = 0
    for (let bit = 7; bit >= 0; bit--) {
      block.set(register)
      aes.encryptBlock(key, block)
      const incoming = (byte >>> bit) & 1
      const transformed = incoming ^ (block[0]! >>> 7)
      value |= transformed << bit
      for (let j = 0; j < 15; j++) register[j] = (register[j]! << 1) | (register[j + 1]! >>> 7)
      register[15] = (register[15]! << 1) | (encrypt ? transformed : incoming)
    }
    output[index] = value
  }
  return output
}

function isPasswordStream(path: string): boolean {
  return /^\/?(?:DocInfo$|BodyText\/Section\d+$|ViewText\/Section\d+$|BinData\/|Scripts\/)/i.test(
    path,
  )
}

function binDataCompression(data: Buffer, compressed: boolean): Map<number, boolean> {
  let records: Buffer
  try {
    records = compressed ? inflateRawSync(data, { maxOutputLength: DOC_INFO_LIMIT }) : data
  } catch {
    throw new Error('hwp: wrong password or corrupt DocInfo')
  }
  const parsed = recordsOf(records)
  if (!parsed || parsed[0]?.tag !== 16) throw new Error('hwp: wrong password or corrupt DocInfo')
  const compression = new Map<number, boolean>()
  for (const record of parsed) {
    if (record.tag !== 18 || record.end - record.body < 4) continue
    const attr = records.readUInt16LE(record.body)
    if ((attr & 0xf) === 0) continue
    const kind = (attr >> 4) & 3
    compression.set(records.readUInt16LE(record.body + 2), kind === 1 || (kind !== 2 && compressed))
  }
  return compression
}

/** Wrap or unwrap existing container streams without serializing a document model. */
export function transformHwp5Password(
  data: Uint8Array,
  password: string,
  encrypt: boolean,
): Buffer {
  const { file, header, bytes } = readEnvelope(data)
  if (kindOf(bytes) !== (encrypt ? 'plain' : 'protected')) {
    throw new Error('hwp: unsupported password envelope')
  }
  const flags = bytes.readUInt32LE(36)
  const key = keyOf(password)
  const schedule = NATIVE_CFB1 ? null : aes.expandKeyLE(key)
  const root = file.FullPaths[0]!
  const transformStream = (input: Buffer) => {
    if (schedule !== null) return transformHwp5Feedback(input, schedule, encrypt)
    const create = encrypt ? createCipheriv : createDecipheriv
    const transform = create('aes-128-cfb1', key, Buffer.alloc(16))
    return Buffer.concat([transform.update(input), transform.final()])
  }
  try {
    const docInfo = CFB.find(file, '/DocInfo')?.content
    if (!docInfo) throw new Error('hwp: missing DocInfo')
    const compressed = (flags & 1) !== 0
    const info = Buffer.from(docInfo as Uint8Array)
    const binCompression = binDataCompression(encrypt ? info : transformStream(info), compressed)
    for (let i = 0; i < file.FullPaths.length; i++) {
      const path = file.FullPaths[i]!.slice(root.length)
      const entry = file.FileIndex[i]
      if (entry?.type !== 2 || !isPasswordStream(path)) continue
      const input = Buffer.from((entry.content ?? []) as Uint8Array)
      const id = /^BinData\/BIN([\da-f]{4})\./i.exec(path)?.[1]
      const plainCompression =
        id === undefined ? compressed : (binCompression.get(parseInt(id, 16)) ?? compressed)
      let bytes = encrypt ? input : transformStream(input)
      if (plainCompression !== compressed) {
        // With EncryptVersion 4 Hancom uses the global compression flag for BinData.
        bytes = (encrypt ? compressed : plainCompression)
          ? deflateRawSync(bytes)
          : inflateRawSync(bytes, { maxOutputLength: 512 * 1024 * 1024 })
      }
      const output = encrypt ? transformStream(bytes) : bytes
      entry.content = output
      entry.size = output.length
    }
  } finally {
    key.fill(0)
    schedule?.fill(0)
  }
  bytes.writeUInt32LE(encrypt ? flags | ENCRYPTED : flags & ~ENCRYPTED, 36)
  if (encrypt) bytes.writeUInt32LE(ENCRYPT_VERSION, 44)
  header.content = bytes
  header.size = bytes.length
  const output = writeContainer(file)
  if (hwp5PasswordKind(output) !== (encrypt ? 'protected' : 'plain')) {
    throw new Error('hwp: could not rewrite password envelope')
  }
  return output
}
