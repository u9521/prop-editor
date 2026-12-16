#!/system/bin/sh
# Prop Editor shared runtime helpers.
# Sourced by entry scripts and data/runtime/<stage>.sh.
# STAGE and ORIG_FILE are provided by the generated runtime/<stage>.sh script.
# shellcheck disable=SC2153,SC2154

_pe_ts() {
  date '+%Y-%m-%d %H:%M:%S' 2>/dev/null || printf '?'
}

_pe_flat() {
  printf '%s' "$1" | tr '\r\n' '  '
}

_pe_b64() {
  printf '%s' "$1" | base64 | tr -d '\r\n'
}

log_line() {
  local stage="${1:-unknown}"
  shift
  printf '[%s] [%s] %s\n' "$(_pe_ts)" "$stage" "$*"
}

log_stage_start() {
  PE_TOTAL=0
  PE_OK=0
  PE_SKIP=0
  PE_FAIL=0
  log_line "$STAGE" "start rules=${1:-0}"
}

log_stage_done() {
  log_line "$STAGE" "done total=${PE_TOTAL:-0} ok=${PE_OK:-0} skip=${PE_SKIP:-0} fail=${PE_FAIL:-0}"
}

_pe_sample_orig() {
  local k="$1" orig kb
  kb="$(_pe_b64 "$k")"
  if orig="$(resetprop "$k" 2>/dev/null)"; then
    PE_ORIG_EXISTS=1
    PE_ORIG_VAL="$orig"
    printf '%s\t1\t%s\n' "$kb" "$(_pe_b64 "$orig")" >> "$ORIG_FILE"
  else
    PE_ORIG_EXISTS=0
    PE_ORIG_VAL=''
    printf '%s\t0\t\n' "$kb" >> "$ORIG_FILE"
  fi
}

_pe_orig_repr() {
  if [ "$PE_ORIG_EXISTS" -eq 1 ]; then
    printf '"%s"' "$(_pe_flat "$PE_ORIG_VAL")"
  else
    printf '(unset)'
  fi
}

_pe_exec_set() {
  local mode="$1" k="$2" v="$3" err rc
  case "$mode" in
    n)  err="$(resetprop -n "$k" "$v" 2>&1)"; rc=$? ;;
    np) err="$(resetprop -n -p "$k" "$v" 2>&1)"; rc=$? ;;
    *)  err="$(resetprop "$k" "$v" 2>&1)"; rc=$? ;;
  esac
  PE_EXEC_ERR="$err"
  return "$rc"
}

_pe_exec_del() {
  local mode="$1" k="$2" err rc
  case "$mode" in
    dp) err="$(resetprop -d -p "$k" 2>&1)"; rc=$? ;;
    *)  err="$(resetprop -d "$k" 2>&1)"; rc=$? ;;
  esac
  PE_EXEC_ERR="$err"
  return "$rc"
}

set_prop() {
  local mode="$1" k="$2" v="$3" ctx="$4" err rc orig_repr prefix
  PE_TOTAL=$((${PE_TOTAL:-0} + 1))
  _pe_sample_orig "$k"
  orig_repr="$(_pe_orig_repr)"
  prefix="${ctx:+$ctx }"
  if [ "$PE_ORIG_EXISTS" -eq 1 ] && [ "$PE_ORIG_VAL" = "$v" ]; then
    PE_SKIP=$((${PE_SKIP:-0} + 1))
    log_line "$STAGE" "skip ${prefix}set $k mode=$mode orig=$orig_repr reason=unchanged"
    return 0
  fi
  _pe_exec_set "$mode" "$k" "$v"
  rc=$?
  err="$PE_EXEC_ERR"
  if [ "$rc" -eq 0 ]; then
    PE_OK=$((${PE_OK:-0} + 1))
    log_line "$STAGE" "ok ${prefix}set $k mode=$mode orig=$orig_repr -> \"$(_pe_flat "$v")\" rc=0"
  else
    PE_FAIL=$((${PE_FAIL:-0} + 1))
    log_line "$STAGE" "fail ${prefix}set $k mode=$mode orig=$orig_repr -> \"$(_pe_flat "$v")\" rc=$rc err=\"$(_pe_flat "$err")\""
  fi
}

modify_prop() {
  local mode="$1" k="$2" v="$3" ctx="$4" err rc orig_repr prefix
  PE_TOTAL=$((${PE_TOTAL:-0} + 1))
  _pe_sample_orig "$k"
  orig_repr="$(_pe_orig_repr)"
  prefix="${ctx:+$ctx }"
  if [ "$PE_ORIG_EXISTS" -eq 0 ]; then
    PE_SKIP=$((${PE_SKIP:-0} + 1))
    log_line "$STAGE" "skip ${prefix}modify $k mode=$mode orig=(unset) reason=not_exists"
    return 0
  fi
  if [ "$PE_ORIG_VAL" = "$v" ]; then
    PE_SKIP=$((${PE_SKIP:-0} + 1))
    log_line "$STAGE" "skip ${prefix}modify $k mode=$mode orig=$orig_repr reason=unchanged"
    return 0
  fi
  _pe_exec_set "$mode" "$k" "$v"
  rc=$?
  err="$PE_EXEC_ERR"
  if [ "$rc" -eq 0 ]; then
    PE_OK=$((${PE_OK:-0} + 1))
    log_line "$STAGE" "ok ${prefix}modify $k mode=$mode orig=$orig_repr -> \"$(_pe_flat "$v")\" rc=0"
  else
    PE_FAIL=$((${PE_FAIL:-0} + 1))
    log_line "$STAGE" "fail ${prefix}modify $k mode=$mode orig=$orig_repr -> \"$(_pe_flat "$v")\" rc=$rc err=\"$(_pe_flat "$err")\""
  fi
}

create_prop() {
  local mode="$1" k="$2" v="$3" ctx="$4" err rc orig_repr prefix
  PE_TOTAL=$((${PE_TOTAL:-0} + 1))
  _pe_sample_orig "$k"
  orig_repr="$(_pe_orig_repr)"
  prefix="${ctx:+$ctx }"
  if [ "$PE_ORIG_EXISTS" -eq 1 ]; then
    PE_SKIP=$((${PE_SKIP:-0} + 1))
    log_line "$STAGE" "skip ${prefix}create $k mode=$mode orig=$orig_repr reason=already_exists"
    return 0
  fi
  _pe_exec_set "$mode" "$k" "$v"
  rc=$?
  err="$PE_EXEC_ERR"
  if [ "$rc" -eq 0 ]; then
    PE_OK=$((${PE_OK:-0} + 1))
    log_line "$STAGE" "ok ${prefix}create $k mode=$mode orig=$orig_repr -> \"$(_pe_flat "$v")\" rc=0"
  else
    PE_FAIL=$((${PE_FAIL:-0} + 1))
    log_line "$STAGE" "fail ${prefix}create $k mode=$mode orig=$orig_repr -> \"$(_pe_flat "$v")\" rc=$rc err=\"$(_pe_flat "$err")\""
  fi
}

del_prop() {
  local mode="$1" k="$2" ctx="$3" err rc orig_repr prefix
  PE_TOTAL=$((${PE_TOTAL:-0} + 1))
  _pe_sample_orig "$k"
  orig_repr="$(_pe_orig_repr)"
  prefix="${ctx:+$ctx }"
  if [ "$mode" != "dp" ] && [ "$PE_ORIG_EXISTS" -eq 0 ]; then
    PE_SKIP=$((${PE_SKIP:-0} + 1))
    log_line "$STAGE" "skip ${prefix}del $k mode=$mode orig=(unset) reason=not_exists"
    return 0
  fi
  _pe_exec_del "$mode" "$k"
  rc=$?
  err="$PE_EXEC_ERR"
  if [ "$rc" -eq 0 ]; then
    PE_OK=$((${PE_OK:-0} + 1))
    log_line "$STAGE" "ok ${prefix}del $k mode=$mode orig=$orig_repr -> (deleted) rc=0"
  else
    PE_FAIL=$((${PE_FAIL:-0} + 1))
    log_line "$STAGE" "fail ${prefix}del $k mode=$mode orig=$orig_repr -> (deleted) rc=$rc err=\"$(_pe_flat "$err")\""
  fi
}

compact_props() {
  local stage="${1:-unknown}" err rc
  err="$(resetprop -c 2>&1)"; rc=$?
  if [ "$rc" -eq 0 ]; then
    log_line "$stage" 'compact: resetprop -c ok (rc=0)'
  else
    log_line "$stage" "compact: warn resetprop -c failed (rc=$rc err=\"$(_pe_flat "$err")\")"
  fi
  return 0
}
