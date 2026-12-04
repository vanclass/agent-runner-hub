#!/bin/sh
project_root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
app="$project_root/.project-config/tools/buildweave"

buildweave() {
    if [ -f "$app/BuildWeave.exe" ]; then
        exec "$app/BuildWeave.exe" "$@"
    fi
    exec python3 -I -B "$app/run.pyz" "$@"
}

case "$1" in
    '') buildweave --desktop ;;
    --build)
        if [ "$#" -lt 2 ] || [ "$#" -gt 3 ] || { [ "$#" -eq 3 ] && [ "$3" != --prepare ]; }; then
            exit 2
        fi
        if [ "$#" -eq 3 ]; then
            (buildweave --native web-app --prepare "$2") || exit "$?"
        fi
        buildweave --build web-app --target "$2"
        ;;
    --list|--prepare|--certificate|--help) buildweave --native web-app "$@" ;;
    *) echo "Use --build TARGET or open the BuildWeave desktop." >&2; exit 2 ;;
esac
