#!/system/bin/sh
MODDIR="${0%/*}"
export MODDIR
DATA_DIR="$MODDIR/data"
RUNTIME_DIR="$DATA_DIR/runtime"
LOG_DIR="$DATA_DIR/logs"

mkdir -p "$RUNTIME_DIR" "$LOG_DIR"
# shellcheck source=module/util.sh
. "$MODDIR/util.sh"

# Execute compiled service runtime script if present
LOG_FILE="$LOG_DIR/service.log"
log_line 'service' 'entry: start' > "$LOG_FILE"
if [ -f "$RUNTIME_DIR/service.sh" ]; then
  sh "$RUNTIME_DIR/service.sh" >>"$LOG_FILE" 2>&1
  rc=$?
else
  log_line 'service' 'runtime script missing; skipped' >> "$LOG_FILE"
  rc=0
fi
log_line 'service' "entry: exit rc=$rc" >> "$LOG_FILE"

# Magisk fallback: wait for sys.boot_completed to change from 0 via resetprop -w
# KSU and APATCH are set by KernelSU / APatch when launching module scripts.
# shellcheck disable=SC2154
if [ -z "$KSU" ] && [ -z "$APATCH" ]; then
  (
    if resetprop -w sys.boot_completed 0; then
      sh "$MODDIR/boot-completed.sh"
    fi
  ) </dev/null >/dev/null 2>&1 &
fi
