import type {
  CompiledStages,
  LiveApplyResult,
  LivePropOp,
  PropEntry,
  Stage,
  StageLogs,
  StageOrigin,
} from './types';

/**
 * External Seam decoupling domain orchestration from KernelSU / in-memory I/O.
 * Callers and tests cross this interface without touching shell commands or ksu.io.
 */
export interface DevicePort {
  /** Read all live system properties from the device (equivalent to getprop). */
  listProps(): Promise<PropEntry[]>;

  /** Immediately apply or delete a single property on the running device. */
  applyLiveProp(op: LivePropOp): Promise<LiveApplyResult>;

  /** Query the SELinux context of a property (read-only), or null when unavailable. */
  getPropContext(key: string): Promise<string | null>;

  /** Read raw data/config.json text, or null if not yet created. */
  readConfig(): Promise<string | null>;

  /** Atomically persist raw data/config.json text. */
  writeConfig(raw: string): Promise<void>;

  /** Atomically write all 4 compiled boot stage scripts into data/runtime/. */
  writeStageScripts(scripts: CompiledStages): Promise<void>;

  /** Atomically write runtime settings script into data/runtime/settings.sh. */
  writeRuntimeSettings(content: string): Promise<void>;

  /** Read sampled pre-modification property values (data/logs/orig_<stage>.tsv) per stage. */
  readStageOrigins(): Promise<Record<Stage, StageOrigin[]>>;

  /** Read current and previous-boot (.old) logs per stage. */
  readStageLogs(): Promise<Record<Stage, StageLogs>>;

  /** Export text content to /sdcard/Download/<filename> and return the saved path. */
  exportToDownloads(filename: string, content: string): Promise<string>;
}
