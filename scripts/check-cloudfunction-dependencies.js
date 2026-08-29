'use strict';

const fs = require('fs');
const path = require('path');

const SDK_PATTERN = /(?:require\s*\(\s*['"]wx-server-sdk['"]\s*\)|from\s+['"]wx-server-sdk['"])/;

function listJavaScriptFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listJavaScriptFiles(target));
    else if (entry.isFile() && /\.(?:js|cjs|mjs)$/.test(entry.name)) files.push(target);
  }
  return files;
}

function readJson(file, errors, functionName, kind) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    errors.push({ functionName, code: `INVALID_${kind}`, file: path.basename(file), detail: error.message });
    return null;
  }
}

function inspectCloudFunctions(rootDirectory) {
  const errors = [];
  const checked = [];
  for (const entry of fs.readdirSync(rootDirectory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name === 'node_modules') continue;
    const functionDirectory = path.join(rootDirectory, entry.name);
    const jsFiles = listJavaScriptFiles(functionDirectory);
    const usesSdk = jsFiles.some(file => SDK_PATTERN.test(fs.readFileSync(file, 'utf8')));
    if (!usesSdk) continue;
    checked.push(entry.name);
    const packageFile = path.join(functionDirectory, 'package.json');
    if (!fs.existsSync(packageFile)) {
      errors.push({ functionName: entry.name, code: 'MISSING_PACKAGE_JSON' });
      continue;
    }
    const packageJson = readJson(packageFile, errors, entry.name, 'PACKAGE_JSON');
    const declared = packageJson && packageJson.dependencies && packageJson.dependencies['wx-server-sdk'];
    if (typeof declared !== 'string' || !declared.trim()) {
      errors.push({ functionName: entry.name, code: 'MISSING_WX_SERVER_SDK_DEPENDENCY' });
      continue;
    }
    const lockFile = path.join(functionDirectory, 'package-lock.json');
    if (fs.existsSync(lockFile)) {
      const lock = readJson(lockFile, errors, entry.name, 'PACKAGE_LOCK');
      const lockedDeclaration = lock && lock.packages && lock.packages[''] && lock.packages[''].dependencies
        ? lock.packages[''].dependencies['wx-server-sdk']
        : null;
      if (lock && lockedDeclaration !== declared) {
        errors.push({ functionName: entry.name, code: 'STALE_PACKAGE_LOCK', declared, locked: lockedDeclaration });
      }
    }
    const installedRoot = path.join(functionDirectory, 'node_modules');
    if (fs.existsSync(installedRoot) && !fs.existsSync(path.join(installedRoot, 'wx-server-sdk', 'package.json'))) {
      errors.push({ functionName: entry.name, code: 'MISSING_INSTALLED_WX_SERVER_SDK' });
    }
  }
  return { ok: errors.length === 0, checked: checked.sort(), errors };
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] || path.join(process.cwd(), 'cloudfunctions'));
  const result = inspectCloudFunctions(root);
  if (result.ok) console.log(`cloudfunction dependency check passed (${result.checked.length} SDK functions)`);
  else {
    for (const error of result.errors) console.error(`${error.functionName}: ${error.code}`);
    process.exitCode = 1;
  }
}

module.exports = { inspectCloudFunctions };
