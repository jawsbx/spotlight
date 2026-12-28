#!/usr/bin/env node
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';

function getLanIps() {
  const ips = new Set(['127.0.0.1', 'localhost']);
  const nets = networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.add(net.address);
      }
    }
  }
  return [...ips];
}

const certsDir = resolve(import.meta.dirname, '..', '.certs');
mkdirSync(certsDir, { recursive: true });

try {
  execSync('mkcert -version', { stdio: 'ignore' });
} catch {
  console.error('\nmkcert is not installed yet.');
  console.error('Install it once so Chrome trusts local HTTPS (required for URL-bar PWA install on HTTPS):');
  console.error('  macOS:   brew install mkcert && brew install nss');
  console.error('  Windows: choco install mkcert   (or: winget install FiloSottile.mkcert)');
  console.error('  Linux:   sudo apt install mkcert libnss3-tools\n');
  console.error('Then re-run: npm run setup:https\n');
  process.exit(1);
}

const hosts = getLanIps();
console.log('Installing local mkcert root CA (may ask for your system password once)...');
execSync('mkcert -install', { stdio: 'inherit' });

console.log(`Generating browser-trusted certificate for: ${hosts.join(', ')}`);
execSync(
  `mkcert -key-file "${resolve(certsDir, 'key.pem')}" -cert-file "${resolve(certsDir, 'cert.pem')}" ${hosts.join(' ')}`,
  { stdio: 'inherit' },
);

console.log('\nDone! Restart `npm run dev` — Chrome will now show a trusted HTTPS padlock AND the URL-bar PWA Install icon.');
