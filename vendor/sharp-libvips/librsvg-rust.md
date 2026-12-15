# Updating librsvg Rust source delivery

The installed libvips library identifies the release recipe. The native binary checks in scripts/cssparser-sources.cjs and the recipe references in CSSPARSER-NOTICE.txt bind this inventory to the reviewed Windows and macOS binaries. Review these identities whenever upgrading sharp, libvips or librsvg.

## Reconstruct the build graph

Extract the pinned librsvg source twice. For macOS, apply the sharp-libvips POSIX build's manifest edits and run its Cargo workspace update with the original registry packages available offline. For Windows, apply the librsvg patch from the pinned build-win64-mxe source, including its Cargo.lock changes. Use the release target and build host below. Cargo resolves build scripts and procedural macros for the host.

| Package | Build host | Release target |
|---|---|---|
| mac-arm64 | aarch64-apple-darwin | aarch64-apple-darwin |
| mac-x64 | x86_64-apple-darwin | x86_64-apple-darwin |
| win-x64 | x86_64-unknown-linux-gnu | x86_64-pc-windows-gnullvm |

With Cargo's unstable unit-graph support, run the following command in each prepared tree, substituting the target triple. Preserve the effective lockfile and the graph's roots, unit indices, dependency edges, host/target designation, features, kinds and modes. Include the registry archive for every package reachable from the C library root, including packages used only during compilation.

```sh
cargo build --locked --offline --release -p librsvg-c --lib --features capi \
  --target "$target" -Z unstable-options --unit-graph
```

## Source and notice inputs

Verify each original registry archive against its effective Cargo.lock checksum. Record the published license expression and the selected terms, including additional licenses joined by AND. Keep all source headers, data licenses and notices in their original archives. Include target-specific readable notices and the full rctree 0.6.0 LICENSE with both original copyright lines.

For selectors, retain its source header and MPL-2.0 text. For mutants, use the cargo-mutants license at the crate's upstream revision. The releases of block, malloc_buf, objc-foundation and objc_id declare MIT and Steven Sheldon but omit a standalone license even at their source tags. Their supplemental notices identify the corresponding tag and reproduce the MIT text from his objc 0.2.7 LICENSE.txt.

Use the Rust compiler revision from the native binaries or the pinned toolchain recipe to locate the matching official rust-src component and compiler distribution. Verify the upstream component hashes and include the standard library's source, COPYRIGHT-library.html, COPYRIGHT and both Rust license files. The current compiler revisions and distribution URLs are in librsvg-rust.json.

## Release verification

Keep original crate archives under crates/, target graphs and locks under graphs/, and original Rust source archives under toolchain/ inside the ZIP. Record document hashes and component hashes in librsvg-rust.json and pin the resulting ZIP in sources.json. The normal release scripts check the shipped binary, the graph closure, every archive member, the installed target's notices and the source-access instructions against the final installers and their source attachments.
