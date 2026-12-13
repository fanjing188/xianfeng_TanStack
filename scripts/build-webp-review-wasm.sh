#!/usr/bin/env bash
# Rebuild with WASI SDK 35 and the upstream libwebp 1.6.0 source release.
set -euo pipefail

codec_output="$(cd "$(dirname "$0")/../src/core/moderation/codec" && pwd)"
webp_source="$(cd "$2" && pwd)"
wasi_clang="$1/bin/clang"

"$wasi_clang" --target=wasm32-wasip1 -Oz -DNDEBUG -ffunction-sections -fdata-sections \
  -I"$webp_source/src" -I"$webp_source" \
  -nostartfiles -Wl,--no-entry -Wl,--import-memory -Wl,--max-memory=268435456 -Wl,--strip-all \
  -Wl,--export=input_buffer -Wl,--export=decode_review \
  -Wl,--export=review_width -Wl,--export=review_height -Wl,--export=review_channels \
  "$codec_output/webp-review.c" \
  "$webp_source"/src/dec/*.c "$webp_source"/src/dsp/*.c "$webp_source"/src/utils/*.c \
  -o "$codec_output/webp-review.wasm"
chmod 644 "$codec_output/webp-review.wasm"
