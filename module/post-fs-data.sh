#!/system/bin/sh
MODDIR="${0%/*}"
export MODDIR
DATA_DIR="$MODDIR/data"
RUNTIME_DIR="$DATA_DIR/runtime"
LOG_DIR="$DATA_DIR/logs"

mkdir -p "$RUNTIME_DIR" "$LOG_DIR"
# shellcheck source=module/util.sh
. "$MODDIR/util.sh"

# Rotate two-generation logs across all four stages
for stage in post-fs-data service boot-completed post-unlock; do
  if [ -f "$LOG_DIR/$stage.log" ]; then
    mv -f "$LOG_DIR/$stage.log" "$LOG_DIR/$stage.log.old"
  fi
done

# Clear previous boot snapshots and boot-completed idempotency lock
rm -f "$LOG_DIR"/orig_*.tsv "$RUNTIME_DIR/.boot_completed_ran"

# Execute compiled post-fs-data runtime script if present
LOG_FILE="$LOG_DIR/post-fs-data.log"
log_line 'post-fs-data' 'entry: start' > "$LOG_FILE"
if [ -f "$RUNTIME_DIR/post-fs-data.sh" ]; then
  sh "$RUNTIME_DIR/post-fs-data.sh" >>"$LOG_FILE" 2>&1
  rc=$?
else
  log_line 'post-fs-data' 'runtime script missing; skipped' >> "$LOG_FILE"
  rc=0
fi
log_line 'post-fs-data' "entry: exit rc=$rc" >> "$LOG_FILE"
