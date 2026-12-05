#!/bin/bash
set -eu
cd "$(dirname "$0")/.."; tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -parse-as-library native/Record.swift tests/fixture.swift -o "$tmp/fixture"; "$tmp/fixture" web/extract.js
node --test tests/*.test.mjs
