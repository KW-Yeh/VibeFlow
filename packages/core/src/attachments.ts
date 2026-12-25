import { randomUUID } from 'crypto'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { ChatAttachment } from './chat-store'
import { execEnv } from './env'

export interface AttachmentInput {
  name: string
  mime: string
  dataBase64: string
}

export const ATTACHMENTS_DIR = '.vibeflow-attachments'

/**
 * Extension → mime for the file kinds a task attachment realistically carries
 * (screenshots, logs, specs). Anything else falls back to octet-stream, which
 * writeAttachments stores verbatim — the mime is metadata, never a gate.
 */
const MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.csv': 'text/csv',
}

/**
 * Build an AttachmentInput from a file on disk — the CLI's counterpart to the
 * renderer's FileReader path (renderer/lib/file-attachments.ts).
 */
export function fileToAttachmentInput(filePath: string): AttachmentInput {
  const bytes = fs.readFileSync(filePath)
  const extension = path.extname(filePath).toLowerCase()
  return {
    name: path.basename(filePath),
    mime: MIME_BY_EXTENSION[extension] ?? 'application/octet-stream',
    dataBase64: bytes.toString('base64'),
  }
}

const MAX_FILENAME_BYTES = 200

function truncateUtf8(value: string, maxBytes: number): string {
  let result = ''
  for (const character of value) {
    if (Buffer.byteLength(result + character) > maxBytes) break
    result += character
  }
  return result
}

function safeAttachmentName(name: string): string {
  const basename = name.replace(/\\/g, '/').split('/').pop() ?? ''
  const sanitized = truncateUtf8(
    basename.replace(/[\u0000-\u001f\u007f]/g, '').trim(),
    MAX_FILENAME_BYTES
  )
  return sanitized && sanitized !== '.' && sanitized !== '..' ? sanitized : 'attachment'
}

function decodeAttachment(input: AttachmentInput): Buffer {
  // Decoding skips what is not base64, so only what encodes back to the same text was. A pattern
  // over the whole text overflows the stack from a few megabytes on.
  const bytes = Buffer.from(input.dataBase64, 'base64')
  if (bytes.toString('base64') !== input.dataBase64) {
    throw new Error(`附件格式無效：${safeAttachmentName(input.name)}`)
  }
  return bytes
}

function ensureAttachmentExclude(worktreePath: string): void {
  try {
    const excludePath = execFileSync(
      'git',
      ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'],
      { cwd: worktreePath, encoding: 'utf8', env: execEnv() }
    ).trim()
    const entry = `${ATTACHMENTS_DIR}/`
    const content = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : ''
    if (!content.split(/\r?\n/).includes(entry)) {
      fs.mkdirSync(path.dirname(excludePath), { recursive: true })
      fs.appendFileSync(excludePath, `\n# VibeFlow task attachments (runtime-only)\n${entry}\n`)
    }
  } catch {
    // Non-git callers can still use attachment storage without ignore management.
  }
}

export function writeAttachments(
  worktreePath: string,
  inputs: AttachmentInput[]
): ChatAttachment[] {
  if (inputs.length === 0) return []
  ensureAttachmentExclude(worktreePath)
  return writeAttachmentsTo(path.join(worktreePath, ATTACHMENTS_DIR), inputs)
}

/**
 * Write attachments straight into `attachmentDir`. For a card with no worktree
 * yet: the paths returned here end up in its description, so they must stay
 * valid after the worktree is provisioned elsewhere.
 */
export function writeAttachmentsTo(
  attachmentDir: string,
  inputs: AttachmentInput[]
): ChatAttachment[] {
  if (inputs.length === 0) return []

  const decodedInputs = inputs.map((input) => ({
    input,
    name: safeAttachmentName(input.name),
    bytes: decodeAttachment(input),
  }))
  fs.mkdirSync(attachmentDir, { recursive: true })

  return decodedInputs.map(({ input, name, bytes }) => {
    const id = randomUUID().slice(0, 8)
    const filePath = path.join(attachmentDir, `${id}-${name}`)
    fs.writeFileSync(filePath, bytes)
    return { id, name, mime: input.mime, path: filePath }
  })
}
