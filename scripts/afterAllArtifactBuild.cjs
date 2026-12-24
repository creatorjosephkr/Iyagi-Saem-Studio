const path = require('node:path');
const { execFileSync } = require('node:child_process');

exports.default = async function afterAllArtifactBuild(buildResult) {
  if (process.platform !== 'darwin') return [];
  const keychainProfile = process.env.APPLE_KEYCHAIN_PROFILE;
  if (!keychainProfile) return [];

  const dmgPaths = (buildResult.artifactPaths || []).filter(
    (p) => path.extname(p).toLowerCase() === '.dmg',
  );
  for (const dmgPath of dmgPaths) {
    console.log(`[afterAllArtifactBuild] Notarizing DMG: ${dmgPath}`);
    execFileSync(
      'xcrun',
      ['notarytool', 'submit', dmgPath, '--keychain-profile', keychainProfile, '--wait'],
      { stdio: 'inherit' },
    );
    execFileSync('xcrun', ['stapler', 'staple', dmgPath], { stdio: 'inherit' });
    execFileSync('xcrun', ['stapler', 'validate', dmgPath], { stdio: 'inherit' });
  }
  return [];
};
