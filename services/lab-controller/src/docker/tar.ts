/**
 * A minimal POSIX ustar writer, enough to stream an exercise's workspace into the attack box
 * (`tar -x` runs there as the student, so every file is the student's). Regular files and
 * directories only; names are relative, use `/`, and must fit ustar's 100 + 155 byte fields.
 */

export interface TarEntry {
  /** Relative path with `/` separators; directories end without a slash. */
  readonly path: string;
  readonly type: 'file' | 'directory';
  /** Permission bits, for example 0o644 or 0o755. */
  readonly mode: number;
  /** File content; ignored for directories. */
  readonly content?: Uint8Array;
}

const BLOCK = 512;

function writeString(header: Buffer, offset: number, length: number, value: string): void {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length > length) throw new RangeError(`tar field too long: "${value}"`);
  bytes.copy(header, offset);
}

/** An octal number field: digits, zero-padded, then a NUL. */
function writeOctal(header: Buffer, offset: number, length: number, value: number): void {
  const digits = value.toString(8);
  if (digits.length > length - 1) throw new RangeError(`tar number too large: ${String(value)}`);
  writeString(header, offset, length, `${digits.padStart(length - 1, '0')}\0`);
}

/** Split a path into ustar's `prefix` and `name` fields. */
function splitPath(path: string): { prefix: string; name: string } {
  if (Buffer.byteLength(path) <= 100) return { prefix: '', name: path };
  for (let at = path.indexOf('/'); at !== -1; at = path.indexOf('/', at + 1)) {
    const prefix = path.slice(0, at);
    const name = path.slice(at + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100 && name.length > 0) {
      return { prefix, name };
    }
  }
  throw new RangeError(`path too long for ustar: "${path}"`);
}

/** Paths must stay inside the archive's root: relative, no empty, `.` or `..` parts. */
export function isSafeArchivePath(path: string): boolean {
  if (path.length === 0 || path.startsWith('/') || path.includes('\\') || path.includes('\0'))
    return false;
  return path.split('/').every((part) => part.length > 0 && part !== '.' && part !== '..');
}

function header(entry: TarEntry, size: number, mtime: number): Buffer {
  if (!isSafeArchivePath(entry.path)) throw new RangeError(`unsafe tar path: "${entry.path}"`);
  const block = Buffer.alloc(BLOCK);
  const { prefix, name } = splitPath(entry.path);
  writeString(block, 0, 100, name);
  writeOctal(block, 100, 8, entry.mode & 0o7777);
  writeOctal(block, 108, 8, 0); // uid: tar -x as a non-root user ignores it
  writeOctal(block, 116, 8, 0); // gid
  writeOctal(block, 124, 12, size);
  writeOctal(block, 136, 12, mtime);
  block.fill(0x20, 148, 156); // checksum field counts as spaces while summing
  writeString(block, 156, 1, entry.type === 'directory' ? '5' : '0');
  writeString(block, 257, 6, 'ustar\0');
  writeString(block, 263, 2, '00');
  writeString(block, 345, 155, prefix);
  let sum = 0;
  for (const byte of block) sum += byte;
  writeString(block, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
  return block;
}

/** The whole archive in memory (workspaces are small and capped by the catalog). */
export function createTar(entries: readonly TarEntry[], mtime = 0): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const content = entry.type === 'file' ? Buffer.from(entry.content ?? new Uint8Array()) : null;
    const size = content?.length ?? 0;
    parts.push(header(entry, size, mtime));
    if (content !== null && size > 0) {
      parts.push(content);
      const pad = (BLOCK - (size % BLOCK)) % BLOCK;
      if (pad > 0) parts.push(Buffer.alloc(pad));
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}
