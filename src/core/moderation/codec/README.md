# WebP review decoder

This sandboxed WebAssembly decoder uses the decoder sources from
[libwebp 1.6.0](https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz).
The source archive SHA-256 is
`e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564`.
License and patent notices are alongside the module.

Rebuild with [WASI SDK 35](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-35)
and the extracted libwebp sources.

```sh
bash scripts/build-webp-review-wasm.sh /path/to/wasi-sdk-35 /path/to/libwebp-1.6.0
```

The module imports only linear memory. Node and Workers use the same decoder.
The loader caps WebAssembly memory at 256 MiB on Node and 72 MiB on Workers.
Only one transcode runs per isolate at a time. SeeAPI reviews the full
decoded pixel data as PNG, preserving alpha and padding images below its
minimum size. The PNG has no image metadata. The original validated WebP
continues to the generator or storage after approval. Images outside the
review service or decoder limits are rejected. Applications continue to enforce their own upload limits. The decoder independently
rejects animation and caps inputs at 10 MiB.
