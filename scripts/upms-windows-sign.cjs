const { execFileSync, spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { basename, isAbsolute, resolve } = require('node:path');

// electron-builder calls this hook before embedding the app and uninstaller,
// then once more on the finished NSIS installer before computing update hashes.
function sign({ path }) {
  const tool = process.env.STUDIO_WOSIGN_TOOL ||
    resolve(__dirname, '../resource/signtool-wosign/wosigncodecmd.exe');
  if (!isAbsolute(tool) || !existsSync(tool)) {
    throw new Error('Provide wosigncodecmd.exe at resource/signtool-wosign/ or set STUDIO_WOSIGN_TOOL to its absolute path.');
  }
  const pin = process.env.STUDIO_WOSIGN_PIN;
  if (!pin) throw new Error('Set STUDIO_WOSIGN_PIN in the Windows build runner credentials.');

  // The tool takes the UKey PIN as an argument. Keep its command and output out of build logs.
  const result = spawnSync(tool, ['sign', '/default', '/p', pin, '/file', path], {
    stdio: 'ignore', windowsHide: true
  });
  if (result.status !== 0) {
    const reason = result.error?.code || result.signal || result.status;
    throw new Error(`WoSign failed for ${basename(path)} (${reason}).`);
  }

  const verify = [
    "$ErrorActionPreference = 'Stop'",
    '$signature = Get-AuthenticodeSignature -LiteralPath $env:STUDIO_VERIFY_FILE',
    'if ($signature.Status -ne "Valid") { throw "Invalid Authenticode signature on ${env:STUDIO_VERIFY_FILE}: $($signature.Status)" }',
    'Write-Output "Verified ${env:STUDIO_VERIFY_FILE} signer: $($signature.SignerCertificate.Subject) [$($signature.SignerCertificate.Thumbprint)]"'
  ].join('\n');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', verify], {
    env: { ...process.env, STUDIO_VERIFY_FILE: path }, stdio: 'inherit', windowsHide: true
  });
}

module.exports = { sign };
