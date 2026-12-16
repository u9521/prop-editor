import { exec, io, moduleInfo } from 'kernelsu';
import { LocalizedError } from '../i18n/core';
import type { DevicePort } from '../core/device';
import {
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  decodeBase64Utf8,
  encodeUtf8Base64,
} from '../core/encoding';
import {
  formatPreviewCommand,
  quotePosix,
  resolveResetpropMode,
  validatePropKey,
} from '../core/engine';
import {
  STAGES,
  type CompiledStages,
  type LiveApplyResult,
  type LivePropOp,
  type PropEntry,
  type Stage,
  type StageLogFile,
  type StageLogs,
  type StageOrigin,
} from '../core/types';

const MODULE_ID = __MODULE_ID__;
const FALLBACK_MODULE_DIR = `/data/adb/modules/${MODULE_ID}`;
const MISSING_SENTINEL = '__PROP_EDITOR_MISSING__';
const UNREADABLE_SENTINEL = '__PROP_EDITOR_UNREADABLE__';
const EXEC_BASE64_CHUNK_CHARS = 24576; // <= 32 KiB, multiple of 4
const IO_STREAM_CHUNK_BYTES = 491520; // ~480 KiB, multiple of 3
const PROP_HEADER_RE = /^\[([^\s\]]+)\]: \[(.*)$/;

export interface KsuBridge {
  exec: typeof exec;
  io: typeof io;
  moduleInfo: typeof moduleInfo;
}

const DEFAULT_BRIDGE: KsuBridge = {
  exec,
  io,
  moduleInfo,
};

/** Parse raw `getprop` stdout into sorted PropEntry records, handling brackets and multiline values. */
export function parseGetpropOutput(raw: string): PropEntry[] {
  if (!raw) return [];
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const entries: PropEntry[] = [];
  let currentKey: string | null = null;
  let valueLines: string[] = [];

  const flush = (): void => {
    if (currentKey === null) return;
    const joined = valueLines.join('\n');
    const value = joined.endsWith(']') ? joined.slice(0, -1) : joined;
    entries.push({ key: currentKey, value });
    currentKey = null;
    valueLines = [];
  };

  for (const line of lines) {
    const match = line.match(PROP_HEADER_RE);
    if (match && validatePropKey(match[1]) === null) {
      flush();
      currentKey = match[1];
      valueLines = [match[2]];
    } else if (currentKey !== null) {
      valueLines.push(line);
    }
  }
  flush();

  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return entries;
}

/** Parse 3-column Base64 TSV (`<base64_key>\t<exists: 0|1>\t<base64_value>`) into StageOrigin records. */
export function parseStageOriginsTsv(tsv: string): StageOrigin[] {
  if (!tsv.trim()) return [];
  const lines = tsv.replace(/\r\n?/g, '\n').split('\n');
  const origins: StageOrigin[] = [];

  for (const line of lines) {
    if (!line) continue;
    const cols = line.split('\t');
    if (cols.length < 2) continue;
    try {
      const key = decodeBase64Utf8(cols[0]);
      if (!key) continue;
      const exists = cols[1] === '1';
      const b64 = cols.slice(2).join('\t');
      const decoded = b64 ? decodeBase64Utf8(b64) : '';
      origins.push({ key, exists, value: exists ? decoded : '' });
    } catch {
      // Skip malformed rows (invalid Base64 or legacy plaintext lines) without failing the load.
      continue;
    }
  }

  return origins;
}

function parentDirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx > 0 ? path.slice(0, idx) : '/';
}

function sanitizeDownloadName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/[\x00-\x1f]/g, '').replace(/^\.+/, '');
  return clean || `${MODULE_ID}-export.txt`;
}

/** KernelSU / WebUI DevicePort implementation with ksu.io streaming and chunked exec fallback. */
export class KsuDeviceAdapter implements DevicePort {
  private readonly bridge: KsuBridge;
  private resolvedModuleDir: string | null = null;

  constructor(bridge: KsuBridge = DEFAULT_BRIDGE) {
    this.bridge = bridge;
  }

  private getModuleDir(): string {
    if (this.resolvedModuleDir) return this.resolvedModuleDir;
    if (typeof this.bridge.moduleInfo === 'function') {
      try {
        const raw = this.bridge.moduleInfo();
        const parsed = JSON.parse(raw) as { moduleDir?: unknown };
        if (typeof parsed.moduleDir === 'string' && parsed.moduleDir.startsWith('/')) {
          this.resolvedModuleDir = parsed.moduleDir.replace(/\/+$/, '') || FALLBACK_MODULE_DIR;
          return this.resolvedModuleDir;
        }
      } catch {
        // Fall back when moduleInfo() is unavailable or unparseable (e.g. APatch Manager).
      }
    }
    this.resolvedModuleDir = FALLBACK_MODULE_DIR;
    return this.resolvedModuleDir;
  }

  private get dataDir(): string {
    return `${this.getModuleDir()}/data`;
  }

  private get runtimeDir(): string {
    return `${this.dataDir}/runtime`;
  }

  private get logsDir(): string {
    return `${this.dataDir}/logs`;
  }

  private async runChecked(command: string): Promise<string> {
    const res = await this.bridge.exec(command);
    if (res.errno !== 0) {
      const detail = res.stderr.trim() || res.stdout.trim() || `exit code ${res.errno}`;
      throw new Error(`Command failed (${res.errno}): ${detail}`);
    }
    return res.stdout;
  }

  private async readFileUtf8(path: string): Promise<string | null> {
    const ksuIo = this.bridge.io;
    if (ksuIo?.support) {
      const file = ksuIo.File(path);
      if (!file.exists() || !file.isFile()) {
        return null;
      }
      if (file.length() === 0) {
        return '';
      }
      const reader = ksuIo.FileInputStream();
      const streamId = reader.open(path);
      if (streamId) {
        try {
          const chunks: Uint8Array[] = [];
          let chunk = reader.read(streamId, 65536);
          while (chunk !== '') {
            chunks.push(base64ToBytes(chunk));
            chunk = reader.read(streamId, 65536);
          }
          return new TextDecoder('utf-8').decode(concatBytes(chunks));
        } finally {
          reader.close(streamId);
        }
      }
    }

    const qPath = quotePosix(path);
    const cmd = `if [ -f ${qPath} ]; then base64 ${qPath} | tr -d '\\r\\n'; else printf '%s' ${quotePosix(MISSING_SENTINEL)}; fi`;
    const out = await this.runChecked(cmd);
    if (out === MISSING_SENTINEL) {
      return null;
    }
    return decodeBase64Utf8(out);
  }

  private async writeFileAtomic(path: string, content: string, executable = false): Promise<void> {
    const parent = parentDirOf(path);
    const nonce = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const tmpPath = `${path}.tmp.${nonce}`;
    const bytes = new TextEncoder().encode(content);
    const ksuIo = this.bridge.io;

    if (ksuIo?.support) {
      const parentFile = ksuIo.File(parent);
      if (!parentFile.exists() && !parentFile.mkdirs()) {
        throw new Error(`Failed to create directory: ${parent}`);
      }
      const writer = ksuIo.FileOutputStream();
      const streamId = writer.open(tmpPath, false);
      if (!streamId) {
        throw new Error(`Failed to open output stream: ${tmpPath}`);
      }
      let ok = false;
      try {
        if (bytes.length === 0) {
          ok = writer.write(streamId, '');
        } else {
          ok = true;
          for (let offset = 0; offset < bytes.length; offset += IO_STREAM_CHUNK_BYTES) {
            const slice = bytes.subarray(offset, offset + IO_STREAM_CHUNK_BYTES);
            if (!writer.write(streamId, bytesToBase64(slice))) {
              ok = false;
              break;
            }
          }
        }
        if (!ok || !writer.flush(streamId)) {
          throw new Error(`Failed while writing temp file: ${tmpPath}`);
        }
      } finally {
        writer.close(streamId);
      }

      const tmpFile = ksuIo.File(tmpPath);
      if (!tmpFile.renameTo(path)) {
        tmpFile.delete();
        throw new Error(`Atomic rename failed: ${tmpPath} -> ${path}`);
      }
      const targetFile = ksuIo.File(path);
      if (executable) {
        targetFile.setExecutable(true, false);
      }
      return;
    }

    const b64Path = `${tmpPath}.b64`;
    const qParent = quotePosix(parent);
    const qB64 = quotePosix(b64Path);
    const qTmp = quotePosix(tmpPath);
    const qTarget = quotePosix(path);
    const b64 = encodeUtf8Base64(content);

    try {
      await this.runChecked(`mkdir -p ${qParent} && : > ${qB64}`);
      for (let offset = 0; offset < b64.length; offset += EXEC_BASE64_CHUNK_CHARS) {
        const chunk = b64.slice(offset, offset + EXEC_BASE64_CHUNK_CHARS);
        await this.runChecked(`printf '%s' '${chunk}' >> ${qB64}`);
      }
      const chmodClause = executable ? ` && chmod 0755 ${qTarget}` : '';
      await this.runChecked(
        `base64 -d ${qB64} > ${qTmp} && rm -f ${qB64} && mv -f ${qTmp} ${qTarget}${chmodClause}`,
      );
    } catch (err) {
      await this.bridge.exec(`rm -f ${qB64} ${qTmp}`).catch(() => undefined);
      throw err;
    }
  }

  async listProps(): Promise<PropEntry[]> {
    const b64 = await this.runChecked("getprop | base64 | tr -d '\\r\\n'");
    const raw = decodeBase64Utf8(b64);
    return parseGetpropOutput(raw);
  }

  async getPropContext(key: string): Promise<string | null> {
    if (validatePropKey(key) !== null) return null;
    const qKey = quotePosix(key);
    const cmd = `ctx="$(getprop -Z ${qKey} 2>/dev/null)"; if [ -z "$ctx" ]; then ctx="$(resetprop -Z ${qKey} 2>/dev/null)"; fi; printf '%s' "$ctx"`;
    try {
      const res = await this.bridge.exec(cmd);
      if (res.errno !== 0) return null;
      const firstLine = res.stdout.replace(/\r\n?/g, '\n').split('\n')[0]?.trim() ?? '';
      return firstLine.length > 0 ? firstLine : null;
    } catch {
      return null;
    }
  }

  private async probeLiveProp(
    key: string,
  ): Promise<{ known: false } | { known: true; exists: boolean; value: string }> {
    const qKey = quotePosix(key);
    const cmd = `if v="$(resetprop ${qKey} 2>/dev/null)"; then printf '1\\n'; printf '%s' "$v" | base64 | tr -d '\\r\\n'; else printf '0\\n'; fi`;
    const out = await this.runChecked(cmd);
    if (!out) return { known: false };
    const nl = out.indexOf('\n');
    if (nl < 0) return { known: false };
    const flag = out.slice(0, nl).trim();
    if (flag === '0') return { known: true, exists: false, value: '' };
    if (flag !== '1') return { known: false };
    const b64 = out.slice(nl + 1).replace(/[\r\n]/g, '');
    if (!b64) return { known: true, exists: true, value: '' };
    try {
      return { known: true, exists: true, value: decodeBase64Utf8(b64) };
    } catch {
      return { known: false };
    }
  }

  async applyLiveProp(op: LivePropOp): Promise<LiveApplyResult> {
    const invalid = validatePropKey(op.key);
    if (invalid) {
      throw new LocalizedError(invalid);
    }
    const { mode } = resolveResetpropMode({
      action: op.action,
      stage: op.stage,
      key: op.key,
      persist: op.persist,
    });
    const probe = await this.probeLiveProp(op.key);
    const targetValue = op.value ?? '';

    if (probe.known) {
      if (op.action === 'modify') {
        if (!probe.exists) return { applied: false, skippedReason: 'not_exists' };
        if (probe.value === targetValue) {
          return { applied: false, skippedReason: 'unchanged' };
        }
      } else if (op.action === 'create') {
        if (probe.exists) return { applied: false, skippedReason: 'already_exists' };
      } else if (op.action === 'set') {
        if (probe.exists && probe.value === targetValue) {
          return { applied: false, skippedReason: 'unchanged' };
        }
      } else if (op.action === 'delete') {
        if (mode === 'd' && !probe.exists) {
          return { applied: false, skippedReason: 'not_exists' };
        }
      }
    }

    const cmd = formatPreviewCommand(op.action, mode, op.key, targetValue);
    await this.runChecked(cmd);

    if (op.action === 'delete' && op.compactAfterDelete) {
      try {
        const res = await this.bridge.exec('resetprop -c');
        if (res.errno !== 0) {
          const detail =
            res.stderr.trim() || res.stdout.trim() || `exit code ${res.errno}`;
          return { applied: true, compactWarning: detail };
        }
      } catch (err) {
        return {
          applied: true,
          compactWarning: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return { applied: true };
  }

  async readConfig(): Promise<string | null> {
    return this.readFileUtf8(`${this.dataDir}/config.json`);
  }

  async writeConfig(raw: string): Promise<void> {
    await this.writeFileAtomic(`${this.dataDir}/config.json`, raw, false);
  }

  async writeStageScripts(scripts: CompiledStages): Promise<void> {
    for (const stage of STAGES) {
      await this.writeFileAtomic(`${this.runtimeDir}/${stage}.sh`, scripts[stage], true);
    }
  }

  async writeRuntimeSettings(content: string): Promise<void> {
    await this.writeFileAtomic(`${this.runtimeDir}/settings.sh`, content, true);
  }

  async readStageOrigins(): Promise<Record<Stage, StageOrigin[]>> {
    const entries = await Promise.all(
      STAGES.map(async (stage) => {
        const raw = await this.readFileUtf8(`${this.logsDir}/orig_${stage}.tsv`);
        return [stage, raw ? parseStageOriginsTsv(raw) : []] as const;
      }),
    );
    return Object.fromEntries(entries) as Record<Stage, StageOrigin[]>;
  }

  private async readLogFile(path: string): Promise<StageLogFile> {
    const ksuIo = this.bridge.io;
    if (ksuIo?.support) {
      try {
        const file = ksuIo.File(path);
        if (!file.exists() || !file.isFile()) {
          return { content: '', exists: false, size: 0, mtime: 0 };
        }
        const size = file.length();
        const mtime = file.lastModified();
        if (!file.canRead()) {
          return { content: '', exists: true, size, mtime, error: { key: 'error.log.unreadable' } };
        }
        if (size === 0) {
          return { content: '', exists: true, size: 0, mtime };
        }
        const reader = ksuIo.FileInputStream();
        const streamId = reader.open(path);
        if (!streamId) {
          return { content: '', exists: true, size, mtime, error: { key: 'error.log.streamOpenFailed' } };
        }
        try {
          const chunks: Uint8Array[] = [];
          let chunk = reader.read(streamId, 65536);
          while (chunk !== '') {
            chunks.push(base64ToBytes(chunk));
            chunk = reader.read(streamId, 65536);
          }
          const content = new TextDecoder('utf-8').decode(concatBytes(chunks));
          return { content, exists: true, size, mtime };
        } finally {
          reader.close(streamId);
        }
      } catch (err) {
        return {
          content: '',
          exists: false,
          size: 0,
          mtime: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    try {
      const qPath = quotePosix(path);
      const cmd = [
        `if [ ! -e ${qPath} ] || [ ! -f ${qPath} ]; then printf '%s' ${quotePosix(MISSING_SENTINEL)};`,
        `elif [ ! -r ${qPath} ]; then printf '%s' ${quotePosix(UNREADABLE_SENTINEL)};`,
        `else stat -c '%s %Y' ${qPath} 2>/dev/null || printf '%s 0\n' "$(wc -c < ${qPath})"; base64 ${qPath} | tr -d '\r\n'; fi`,
      ].join(' ');
      const out = await this.runChecked(cmd);
      if (out === MISSING_SENTINEL) {
        return { content: '', exists: false, size: 0, mtime: 0 };
      }
      if (out === UNREADABLE_SENTINEL) {
        return { content: '', exists: true, size: 0, mtime: 0, error: { key: 'error.log.unreadable' } };
      }
      const newlineIdx = out.indexOf('\n');
      const metaLine = newlineIdx >= 0 ? out.slice(0, newlineIdx).trim() : '';
      const b64 = newlineIdx >= 0 ? out.slice(newlineIdx + 1) : out;
      const [rawSize, rawMtimeSec] = metaLine.split(/\s+/);
      const parsedSize = Number(rawSize);
      const parsedMtimeSec = Number(rawMtimeSec);
      const content = b64 ? decodeBase64Utf8(b64) : '';
      const size = Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : new TextEncoder().encode(content).byteLength;
      const mtime = Number.isFinite(parsedMtimeSec) && parsedMtimeSec > 0 ? parsedMtimeSec * 1000 : 0;
      return { content, exists: true, size, mtime };
    } catch (err) {
      return {
        content: '',
        exists: false,
        size: 0,
        mtime: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async readStageLogs(): Promise<Record<Stage, StageLogs>> {
    const entries = await Promise.all(
      STAGES.map(async (stage) => {
        const [current, old] = await Promise.all([
          this.readLogFile(`${this.logsDir}/${stage}.log`),
          this.readLogFile(`${this.logsDir}/${stage}.log.old`),
        ]);
        return [stage, { current, old }] as const;
      }),
    );
    return Object.fromEntries(entries) as Record<Stage, StageLogs>;
  }

  async exportToDownloads(filename: string, content: string): Promise<string> {
    const safeName = sanitizeDownloadName(filename);
    const targetPath = `/sdcard/Download/${safeName}`;
    await this.writeFileAtomic(targetPath, content, false);
    return targetPath;
  }
}
