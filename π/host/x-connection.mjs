import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { browserCallback } from './plan.mjs';
import { atomicWrite } from './io.mjs';

const run = promisify(execFile);
const port = 48372, pathname = '/x/callback';
export const xCallback = `http://127.0.0.1:${port}${pathname}`;
const scopes = 'tweet.read tweet.write media.write users.read offline.access';
export const listenerScopes = 'tweet.read users.read offline.access follows.read dm.read';
const supported = new Set((scopes + ' ' + listenerScopes).split(' '));
export function hasXWrite(record) {
  return (record?.scopes ?? '').split(/\s+/).includes('tweet.write');
}
export function hasXMediaWrite(record) {
  return (record?.scopes ?? '').split(/\s+/).includes('media.write');
}
export const missingXWrite = 'X posting needs tweet.write. Use /connect X to authorize posting as @koopuluri.';
const instructions = `in the X console, select Native App (OAuth 2.0) and register ${xCallback} as the callback. if the client ID is not already configured on this Mac, enter it in the Mac dialog.`;
async function promptClientId() {
  const script = 'text returned of (display dialog "Stream · X connection\\nEnter the OAuth 2.0 client ID for your Native App (not an API key, token, or secret)." default answer "" with hidden answer buttons {"Cancel", "Continue"} default button "Continue" cancel button "Cancel" with title "Connect X")';
  const { stdout } = await run('/usr/bin/osascript', ['-e', script], { timeout: 180000 });
  return stdout.trim();
}

// Only the desktop host owns this object. None of its return values contain grants.
export class XConnection {
  constructor({ directory, safeStorage, openBrowser, promptId = promptClientId, request = fetch, callback = browserCallback }) {
    Object.assign(this, { file: path.join(directory, 'x-session.bin'), safeStorage, openBrowser, promptId, request, callback });
  }
  async saved() {
    let bytes;
    try { bytes = await fs.readFile(this.file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    return JSON.parse(this.safeStorage.decryptString(bytes));
  }
  async handle(action) {
    try {
      if (action === 'x-status') {
        if (this.pending) return 'X sign-in is in progress on your Mac.';
        if (this.problem) return this.problem;
        const saved = await this.saved();
        if (!saved) return 'X is not connected.';
        const media = hasXMediaWrite(saved) ? 'Media upload permission granted.' : 'Use /connect X to grant media.write for uploads.';
        return `X authorization saved for @${saved.handle}. ${hasXWrite(saved) ? 'Posting permission granted.' : missingXWrite} ${media}`;
      }
      if (action !== 'x-connect') throw new Error();
      if (this.pending) return 'X sign-in is already in progress.';
      if (!this.safeStorage.isEncryptionAvailable()) return 'unlock macOS Keychain before connecting X.';
      this.problem = null;
      this.pending = this.connect().catch(e => {
        this.problem = e instanceof SetupError ? e.message : e.code === 'EADDRINUSE' ? 'the X callback port is in use; close the other connection attempt and retry.' : 'X sign-in was cancelled or could not finish. check the app type, callback, and Keychain, then try again.';
      }).finally(() => { this.pending = null; });
      return `${instructions} approve access in your browser, then ask for X status.`;
    } catch { return 'could not access the saved X connection. unlock macOS Keychain and retry.'; }
  }
  async connect(requestedScopes = scopes) {
    const previous = await this.saved();
    const retained = (previous?.scopes ?? '').split(/\s+/).filter(scope => supported.has(scope));
    requestedScopes = [...new Set([...requestedScopes.split(/\s+/), ...retained])].join(' ');
    const local = await fs.readFile(path.join(path.dirname(this.file), 'x-client-id.txt'), 'utf8').catch(e => { if(e.code === 'ENOENT') return ''; throw e; });
    const clientId = (local || previous?.clientId || await this.promptId()).trim();
    if (!/^[a-zA-Z0-9_=-]{5,256}$/.test(clientId)) throw new SetupError('invalid client ID. use the OAuth 2.0 client ID for a Native App.');
    const verifier = randomBytes(48).toString('base64url'), state = randomBytes(32).toString('base64url');
    const signal = AbortSignal.timeout(15 * 60_000);
    const returned = await this.callback(state, signal, async redirect_uri => {
      const params = new URLSearchParams({ client_id: clientId, redirect_uri, response_type: 'code', state, scope: requestedScopes,
        code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') });
      await this.openBrowser('https://x.com/i/oauth2/authorize?' + params);
    }, { port, pathname });
    if (returned.searchParams.has('error')) throw new SetupError('X sign-in was declined. no new connection was saved.');
    const request = (route, options) => this.request('https://api.x.com/2/' + route, { ...options, redirect: 'error', signal: AbortSignal.timeout(20000) });
    const token = await request('oauth2/token', { method: 'POST', body: new URLSearchParams({ client_id: clientId, grant_type: 'authorization_code', code: returned.searchParams.get('code'), redirect_uri: xCallback, code_verifier: verifier }) });
    if (!token.ok) throw new SetupError(`X declined the token exchange (HTTP ${token.status}). check Native App and the exact callback.`);
    const t = await token.json();
    if (!t.access_token || !t.refresh_token || !requestedScopes.split(' ').every(s => (t.scope ?? '').split(' ').includes(s))) throw new SetupError('X did not grant all requested permissions. no new connection was saved.');
    const profile = await request('users/me', { headers: { Authorization: 'Bearer ' + t.access_token } });
    if (!profile.ok) throw new SetupError(`X account lookup failed (HTTP ${profile.status}). check API credits and app access, then reconnect.`);
    const { data } = await profile.json();
    if (!/^\w{1,15}$/.test(data?.username ?? '') || !/^\d+$/.test(data?.id ?? '') || !(t.expires_in > 0)) throw new SetupError('X returned an incomplete connection.');
    if (previous && previous.userId !== data.id) throw new SetupError('Choose the previously connected X account. The existing connection was preserved.');
    await atomicWrite(this.file, this.safeStorage.encryptString(JSON.stringify({ clientId, userId: data.id, handle: data.username, access: t.access_token, refresh: t.refresh_token, scopes: t.scope, expiresAt: Date.now() + 1000*t.expires_in })));
  }
}
class SetupError extends Error {}
