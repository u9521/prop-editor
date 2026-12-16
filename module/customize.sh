#!/system/bin/sh
# Prop Editor module installer script (Magisk / KernelSU / APatch)
# NVBASE, MODID, and MODPATH are provided by the module installer environment.
# shellcheck disable=SC2154

OLD_DATA_DIR="${NVBASE:-/data/adb}/modules/$MODID/data"

if [ -d "$OLD_DATA_DIR" ] && [ "$OLD_DATA_DIR" != "$MODPATH/data" ]; then
  ui_print "- Migrating existing Prop Editor data..."
  if [ -d "$MODPATH/data" ]; then
    cp -af "$OLD_DATA_DIR/." "$MODPATH/data/"
  else
    cp -af "$OLD_DATA_DIR" "$MODPATH/data"
  fi
fi

mkdir -p "$MODPATH/data/runtime" "$MODPATH/data/logs"

# Explicitly set permissions without relying on Zip metadata
set_perm "$MODPATH/post-fs-data.sh" 0 0 0755
set_perm "$MODPATH/service.sh" 0 0 0755
set_perm "$MODPATH/boot-completed.sh" 0 0 0755
set_perm "$MODPATH/util.sh" 0 0 0644
set_perm_recursive "$MODPATH/data" 0 0 0755 0644

for runtime_script in "$MODPATH/data/runtime"/*.sh; do
  if [ -f "$runtime_script" ]; then
    set_perm "$runtime_script" 0 0 0755
  fi
done
