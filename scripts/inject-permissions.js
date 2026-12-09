#!/usr/bin/env node
/**
 * این اسکریپت مجوزهای حساس را به AndroidManifest.xml تزریق می‌کند.
 * فقط برای تست امنیتی Play Protect روی دستگاه شخصی.
 * هرگز این APK را منتشر یا توزیع نکنید.
 */

const fs = require('fs');
const path = require('path');

const manifestPath = path.join(
  __dirname,
  '..',
  'android',
  'app',
  'src',
  'main',
  'AndroidManifest.xml'
);

if (!fs.existsSync(manifestPath)) {
  console.error('[inject-permissions] AndroidManifest.xml not found at:', manifestPath);
  console.error('Run "npx cap add android" first.');
  process.exit(1);
}

const permissions = [
  'android.permission.READ_SMS',
  'android.permission.RECEIVE_SMS',
];

let manifest = fs.readFileSync(manifestPath, 'utf8');

const missing = permissions.filter(
  (p) => !manifest.includes(`android:name="${p}"`)
);

if (missing.length === 0) {
  console.log('[inject-permissions] All permissions already present. Skipping.');
  process.exit(0);
}

const tags = missing
  .map((p) => `    <uses-permission android:name="${p}" />`)
  .join('\n');

manifest = manifest.replace(/(<manifest[^>]*>)/, `$1\n${tags}`);

fs.writeFileSync(manifestPath, manifest, 'utf8');

console.log('[inject-permissions] Injected permissions:');
missing.forEach((p) => console.log('  + ' + p));
console.log('[inject-permissions] Manifest updated at:', manifestPath);
