#!/bin/sh
# riffbox demo: tests, CLI song printout, and a WAV render. No install step.
set -e
cd "$(dirname "$0")"

echo "== tests =="
node --test tests/riffbox.test.mjs

echo ""
echo "== demo: lo-fi, seed riff-42 =="
node bin/demo.mjs riff-42 lofi

echo ""
echo "== render: riff-42-lofi.wav =="
node bin/render.mjs riff-42 lofi riff-42-lofi.wav

echo ""
echo "== web groove box =="
echo "node server.js  ->  http://localhost:4197"
