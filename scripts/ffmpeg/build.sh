#!/usr/bin/env bash
# Run in a fresh work directory. Archive digests identify the exact unmodified sources.
set -eu
target=${1:?Usage: build.sh mac-arm64|mac-x64|win-x64 OUTPUT_DIRECTORY}
mkdir -p "${2:?Provide an output directory}"
output=$(cd "$2" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
fetch_source() {
  local url=$1 digest=$2 archive=$3
  if [[ -n "${FFMPEG_SOURCE_CACHE:-}" && -f "$FFMPEG_SOURCE_CACHE/$archive" ]]; then
    cp "$FFMPEG_SOURCE_CACHE/$archive" "$archive"
  else
    curl -fLsS --retry 2 "$url" -o "$archive"
  fi
  if command -v sha256sum >/dev/null; then
    echo "$digest  $archive" | sha256sum -c -
  else
    echo "$digest  $archive" | shasum -a 256 -c -
  fi
  tar -xzf "$archive"
}
fetch_source https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/refs/tags/n8.1.4 \
  accaca88bdcfa2ee534ab8fbd49c8d6ec204067f203e4113e02dc9c8cb8446b0 ffmpeg-8.1.4.tar.gz
encoder=h264_videotoolbox
binary=ffmpeg
case "$target" in
  mac-arm64|mac-x64)
    export MACOSX_DEPLOYMENT_TARGET=13.0
    arch=arm64
    [[ "$target" == mac-x64 ]] && arch=x86_64
    flags=(--arch="$arch" --cc=clang --extra-cflags="-arch $arch" --extra-ldflags="-arch $arch" --enable-videotoolbox)
    if [[ $(uname -m) != "$arch" ]]; then flags+=(--target-os=darwin --enable-cross-compile); fi
    if [[ "$arch" == x86_64 ]]; then flags+=(--disable-x86asm); fi
    ;;
  win-x64)
    # llvm-mingw on a cross host or the x64 MinGW-w64 toolchain in MSYS2.
    prefix=${MINGW_PREFIX:-x86_64-w64-mingw32-}
    fetch_source https://codeload.github.com/madler/zlib/tar.gz/refs/tags/v1.4 \
      4331355048e286908260fdbeaa0b8cf75ceaf2907c75855a093a6487c7032aaa zlib-1.4.tar.gz
    (cd zlib-1.4 && make -j"${JOBS:-8}" -f win32/Makefile.gcc PREFIX="$prefix" libz.a)
    encoder=h264_mf
    binary=ffmpeg.exe
    # FFmpeg 8.1.4 mfenc references D3D11 types even on its software path.
    flags=(--arch=x86_64 --target-os=mingw32 --enable-cross-compile --cross-prefix="$prefix"
      --disable-x86asm --enable-d3d11va --enable-mediafoundation --extra-cflags=-I../zlib-1.4
      --extra-ldflags="-L../zlib-1.4 -static -Wl,--no-insert-timestamp")
    ;;
  *) echo "Unsupported target: $target" >&2; exit 1 ;;
esac
cd FFmpeg-n8.1.4
./configure "${flags[@]}" --disable-autodetect --disable-everything --disable-network \
  --disable-doc --disable-debug --disable-ffplay --disable-ffprobe --disable-gpl \
  --disable-version3 --disable-nonfree --enable-zlib --enable-decoder=png,rawvideo \
  --enable-encoder="$encoder" --enable-demuxer=image2pipe,rawvideo --enable-parser=png \
  --enable-muxer=mov,mp4 --enable-protocol=file,pipe --enable-filter=pad,format,scale
grep -q "^#define CONFIG_$(echo "$encoder" | tr 'a-z' 'A-Z')_ENCODER 1$" config_components.h
make -j"${JOBS:-8}" "$binary"
install -m 755 "$binary" "$output/$binary"
