#!/usr/bin/env bash
set -euo pipefail

if [[ ! ${APP_URL:-} =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ ]]; then
  echo 'VITE_APP_URL must be a public HTTPS origin, e.g. https://app.example.com.' >&2
  exit 2
fi

case ${DATABASE_PROVIDER:-} in
  postgresql|postgres|sqlite|mysql|turso) ;;
  *) echo 'Unsupported DATABASE_PROVIDER for the Node container.' >&2; exit 2 ;;
esac
