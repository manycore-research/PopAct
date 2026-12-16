// https://nsis.sourceforge.io/WinShell_plug-in labels WinShell Freeware. Its DLL
// archive contains no redistribution terms. Use Windows Shell APIs in both passes.
// Setting nsis.script skips electron-builder's separate uninstaller signing pass,
// so redirect its stock templates inside this Windows packaging process instead.
const { cpSync, readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const nsis = require('app-builder-lib/out/targets/nsis/nsisUtil');

const templates = resolve('studio-nsis-templates');
cpSync(nsis.nsisTemplatesDir, templates, { recursive: true, force: false, errorOnExist: true });
const operations = {
  SetLnkAUMI: 'StudioSetShortcutId',
  UninstShortcut: 'StudioUnpinShortcut',
  UninstAppUserModelId: 'StudioRemoveJumpLists'
};

for (const file of ['include/installer.nsh', 'uninstaller.nsh']) {
  const path = join(templates, file);
  const source = readFileSync(path, 'utf8');
  const updated = source.replace(/^(\s*)WinShell::(\w+)\b/gm, (_, indent, operation) => {
    if (!Object.hasOwn(operations, operation)) throw new Error('Unknown WinShell operation: ' + operation);
    return indent + '!insertmacro ' + operations[operation];
  });
  if (updated === source || updated.includes('WinShell::')) throw new Error('Review shell integration in ' + file);
  writeFileSync(path, updated);
}
const installer = join(templates, 'installer.nsi');
// Electron Builder runs makensis with the template directory as its working directory.
cpSync(resolve('build', 'shell-integration.nsh'), join(templates, 'shell-integration.nsh'));
writeFileSync(installer, '!include "shell-integration.nsh"\n' + readFileSync(installer, 'utf8'));

function updateTemplate(file, replacements) {
  const path = join(templates, file);
  let source = readFileSync(path, 'utf8');
  for (const [before, after] of replacements) {
    if (source.split(before).length !== 2) throw new Error('Review installation details in ' + file);
    source = source.replace(before, after);
  }
  writeFileSync(path, source);
}

updateTemplate('common.nsh', [['ShowInstDetails nevershow', 'ShowInstDetails show']]);
updateTemplate('installSection.nsh', [
  ['SetDetailsPrint none', 'SetDetailsPrint both'],
  ['StrCpy $appExe', 'DetailPrint "$(studioCheckingInstall)"\nStrCpy $appExe'],
  ['!insertmacro installApplicationFiles', 'DetailPrint "$(studioExtractingFiles)"\n!insertmacro installApplicationFiles'],
  ['!insertmacro registryAddInstallInfo', 'DetailPrint "$(studioRegisteringApp)"\n!insertmacro registryAddInstallInfo']
]);
updateTemplate('include/installUtil.nsh', [
  ['  !insertmacro copyFile "$uninstallerFileName" "$uninstallerFileNameTemp"', `  # Use the bundled uninstaller for a registered PopAct install. Older copies
  # run their own PowerShell process check even when invoked silently.
  \${if} $uninstallerFileName == "$installationDir\\\${UNINSTALL_FILENAME}"
    File "/oname=$PLUGINSDIR\\old-uninstaller.exe" "\${UNINSTALLER_OUT_FILE}"
    StrCpy $uninstallerFileName ""
  \${else}
    !insertmacro copyFile "$uninstallerFileName" "$uninstallerFileNameTemp"
  \${endif}`],
  ['    TryInPlace:', `    TryInPlace:
      # There is no in-place fallback for the bundled uninstaller.
      \${if} $uninstallerFileName == ""
        ClearErrors
        StrCpy $R0 2
        Return
      \${endif}`],
  ['"$(uninstallFailed): $R0"', '"$(uninstallFailed): $R0" /SD IDOK'],
  ['  # Retry counter', '  DetailPrint "$(studioUninstallingOldVersion)"\n\n  # Retry counter']
]);
updateTemplate('include/extractAppPackage.nsh', [
  ['  # Retry counter', '  DetailPrint "$(studioCopyingFiles)"\n\n  # Retry counter']
]);

const messages = join(templates, 'messages.yml');
writeFileSync(messages, readFileSync(messages, 'utf8') + `
studioCheckingInstall:
  en: Checking for an existing PopAct installation and running processes…
  zh_CN: 正在检查旧版 PopAct 和运行中的进程…
  zh_TW: 正在檢查舊版 PopAct 和執行中的程序…
studioUninstallingOldVersion:
  en: Uninstalling the previous version of PopAct…
  zh_CN: 正在卸载旧版 PopAct…
  zh_TW: 正在解除安裝舊版 PopAct…
studioExtractingFiles:
  en: Extracting PopAct installation files…
  zh_CN: 正在解压 PopAct 安装文件…
  zh_TW: 正在解壓縮 PopAct 安裝檔案…
studioCopyingFiles:
  en: Copying PopAct files to the installation folder…
  zh_CN: 正在将 PopAct 文件复制到安装目录…
  zh_TW: 正在將 PopAct 檔案複製到安裝資料夾…
studioRegisteringApp:
  en: Registering PopAct and setting up shortcuts…
  zh_CN: 正在注册 PopAct 并设置快捷方式…
  zh_TW: 正在註冊 PopAct 並設定捷徑…
`);
nsis.nsisTemplatesDir = templates;
