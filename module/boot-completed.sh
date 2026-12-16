#!/system/bin/sh
MODDIR="${0%/*}"
export MODDIR
DATA_DIR="$MODDIR/data"
RUNTIME_DIR="$DATA_DIR/runtime"
LOG_DIR="$DATA_DIR/logs"
LOCK_FILE="$RUNTIME_DIR/.boot_completed_ran"

mkdir -p "$RUNTIME_DIR" "$LOG_DIR"
# shellcheck source=module/util.sh
. "$MODDIR/util.sh"

# Ensure idempotent execution once per boot
if ! (set -C; : > "$LOCK_FILE") 2>/dev/null; then
  exit 0
fi

# Load runtime settings once; validated values are reused by the post-unlock subshell
UNLOCK_TIMEOUT_SEC=180
COMPACT_AFTER_BOOT=1
if [ -f "$RUNTIME_DIR/settings.sh" ]; then
  # shellcheck source=/dev/null
  . "$RUNTIME_DIR/settings.sh"
fi
case "$UNLOCK_TIMEOUT_SEC" in
  ''|*[!0-9]*) UNLOCK_TIMEOUT_SEC=180 ;;
esac
case "$COMPACT_AFTER_BOOT" in
  0|1) ;;
  *) COMPACT_AFTER_BOOT=1 ;;
esac

# Execute compiled boot-completed runtime script synchronously if present
LOG_FILE="$LOG_DIR/boot-completed.log"
log_line 'boot-completed' 'entry: start' > "$LOG_FILE"
if [ -f "$RUNTIME_DIR/boot-completed.sh" ]; then
  sh "$RUNTIME_DIR/boot-completed.sh" >>"$LOG_FILE" 2>&1
  rc=$?
else
  log_line 'boot-completed' 'runtime script missing; skipped' >> "$LOG_FILE"
  rc=0
fi
if [ "$COMPACT_AFTER_BOOT" -eq 1 ]; then
  compact_props 'boot-completed' >> "$LOG_FILE"
fi
log_line 'boot-completed' "entry: exit rc=$rc" >> "$LOG_FILE"

# Asynchronously wait for user 0 unlock via resetprop -w for post-unlock
POST_UNLOCK_LOG="$LOG_DIR/post-unlock.log"
if [ -f "$RUNTIME_DIR/post-unlock.sh" ]; then
  (
    timeout_sec="$UNLOCK_TIMEOUT_SEC"
    log_line 'post-unlock' "entry: waiting for user 0 unlock (timeout=${timeout_sec}s)" > "$POST_UNLOCK_LOG"
    if [ "$timeout_sec" -eq 0 ]; then
      resetprop -w sys.user.0.ce_available false
    else
      timeout "$timeout_sec" resetprop -w sys.user.0.ce_available false
    fi
    wait_rc=$?
    if [ "$wait_rc" -eq 0 ]; then
      log_line 'post-unlock' 'unlock detected; running runtime script' >> "$POST_UNLOCK_LOG"
      sh "$RUNTIME_DIR/post-unlock.sh" >>"$POST_UNLOCK_LOG" 2>&1
      rc=$?
      if [ "$COMPACT_AFTER_BOOT" -eq 1 ]; then
        compact_props 'post-unlock' >> "$POST_UNLOCK_LOG"
      fi
      log_line 'post-unlock' "entry: exit rc=$rc" >> "$POST_UNLOCK_LOG"
    else
      log_line 'post-unlock' "wait timed out after ${timeout_sec}s (rc=$wait_rc)" >> "$POST_UNLOCK_LOG"
    fi
  ) </dev/null >/dev/null 2>&1 &
else
  log_line 'post-unlock' 'entry: start' > "$POST_UNLOCK_LOG"
  log_line 'post-unlock' 'runtime script missing; skipped' >> "$POST_UNLOCK_LOG"
  log_line 'post-unlock' 'entry: exit rc=0' >> "$POST_UNLOCK_LOG"
fi
