const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const privateNames = /^(?:luxreal-(?:login(?:-loading|-preload)?|site)|browser-google-login|official-(?:model-generation|generation(?:-store)?|media(?:-.+)?)|ous-upload|lux3d-provider|debug-glb-upload|frame-mesh-library|mesh-import-http|rendercloud-.+|ke-render-defaults|cloud-video-jobs|cloud-material-session|material-stream(?:-frame)?|intranet-.+|local-irs|development-endpoints|g1-request-debug|upms-windows-sign|client-package|wosigncodecmd|signtool-wosign)(?:\.[^.]+)?$/i;
const privateOperations = /studio:(?:official-media|sign-in\b|g1-settings|select-official-generation)|submit_media_generation|\/ous\/api\/v2\/|\/v1\/g1\/|\/streaming\/ws\/session/;

function checkPublicName(name, path) {
  if (privateNames.test(name)) throw new Error('Pro component in public distribution: ' + path);
}

function checkPublicTree(root) {
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, item.name);
    checkPublicName(item.name, path);
    if (item.isDirectory()) checkPublicTree(path);
    else if (/\.(?:[cm]?js|tsx?|json|html|md|map)$/i.test(item.name) && privateOperations.test(readFileSync(path, 'utf8'))) {
      throw new Error('Pro operation in public distribution: ' + path);
    }
  }
}

module.exports = { checkPublicName, checkPublicTree };
