// electron-builder afterPack hook
// macOS: 번들 폴더/실행 파일 이름은 영문(IyagiSaemStudio)으로 유지하고,
// Finder·Dock·Launchpad 등에는 지역화된 한글 이름이 보이도록 InfoPlist.strings 를 추가한다.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const LOCALIZED_NAMES = {
  ko: '이야기샘 스튜디오',
  en: 'Iyagi Saem Studio',
  Base: 'Iyagi Saem Studio',
};

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  let appPath = path.join(context.appOutDir, appName);
  if (!fs.existsSync(appPath)) {
    const found = fs.readdirSync(context.appOutDir).find((f) => f.endsWith('.app'));
    if (!found) return;
    appPath = path.join(context.appOutDir, found);
  }
  const resourcesDir = path.join(appPath, 'Contents', 'Resources');
  for (const [lang, name] of Object.entries(LOCALIZED_NAMES)) {
    const lprojDir = path.join(resourcesDir, `${lang}.lproj`);
    fs.mkdirSync(lprojDir, { recursive: true });
    const content = `"CFBundleDisplayName" = "${name}";\n"CFBundleName" = "${name}";\n`;
    // UTF-16 LE with BOM: Apple 권장 .strings 인코딩
    fs.writeFileSync(
      path.join(lprojDir, 'InfoPlist.strings'),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')]),
    );
  }

  // identity: null 등으로 서명이 생략된 로컬 빌드에서만 리소스 변경 후 번들 전체를 ad-hoc 재서명한다.
  if (
    context.packager.platformSpecificBuildOptions.identity === null &&
    !process.env.CSC_LINK &&
    !process.env.CSC_NAME
  ) {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  }
};
