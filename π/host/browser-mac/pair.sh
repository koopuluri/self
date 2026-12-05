#!/bin/bash
# Run from the writing Mac. Use the same command after updating the worker.
set -euo pipefail
cd "$(dirname "$0")/.."
host=${1:-}
if [[ $# != 1 || ! $host =~ ^([a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
  echo 'Usage: bash browser-mac/pair.sh user@browser-mac.local' >&2
  exit 2
fi
ssh_cmd=(/usr/bin/ssh -T -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=6 "$host")
hardware='/usr/sbin/ioreg -rd1 -c IOPlatformExpertDevice'
local_id=$($hardware | /usr/bin/awk -F'"' '/"IOPlatformUUID"/ {print $4}')
remote_id=$("${ssh_cmd[@]}" "$hardware" | /usr/bin/awk -F'"' '/"IOPlatformUUID"/ {print $4}')
if [[ -z $local_id || -z $remote_id || $remote_id == "$local_id" ]]; then
  echo 'Choose a different physical Mac with an active login session.' >&2
  exit 1
fi
release=".pi-browser/releases/$(/usr/bin/uuidgen)"
"${ssh_cmd[@]}" "umask 077 && mkdir -p '$release' && test -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'"
COPYFILE_DISABLE=1 /usr/bin/tar -cf - browser-mac/{install.mjs,worker.mjs,pointer.mjs,cursor.js} local-browser.mjs credential-safety.mjs -C .. node_modules/playwright-core |
  "${ssh_cmd[@]}" "umask 077 && /usr/bin/tar -xf - -C '$release'"
"${ssh_cmd[@]}" "export PATH=/opt/homebrew/bin:/usr/local/bin:\$PATH; cd '$release' && node browser-mac/install.mjs"
node --input-type=module - "$host" <<'JS'
import path from 'node:path';
import {RemoteBrowser} from './remote-browser.mjs';
import {atomicWrite} from './io.mjs';
const runtime = path.resolve('../.runtime');
const host = process.argv[2];
const remote = new RemoteBrowser(host,runtime);
if (await remote.request('status') !== 'ready') throw Error('Browser Mac did not acknowledge pairing.');
await atomicWrite(path.join(runtime,'browser-ssh-host'),host + '\n');
JS
echo 'Browser Mac paired. Apply the updated π service on the writing Mac.'
