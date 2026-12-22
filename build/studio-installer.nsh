; Keep the original per-user default and go directly to the directory page.
!macro customInstallMode
  ${If} $installMode == "all"
    StrCpy $isForceMachineInstall 1
  ${Else}
    StrCpy $isForceCurrentInstall 1
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  ; The assisted template appends its product folder to a browsed location.
  ; A registered installation may already include its product directory.
  !define /redef MUI_PAGE_CUSTOMFUNCTION_PRE studioPrepareDirectory
  Function studioPrepareDirectory
    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $INSTDIR != $0
      Call instFilesPre
    ${EndIf}
    ; The stock install section skips the process check in the elevated child.
    ${If} ${UAC_IsInnerInstance}
      Call studioCheckRunning
    ${EndIf}
  FunctionEnd
!macroend

!macro customInit
  ${If} ${Silent}
  ${AndIf} ${UAC_IsInnerInstance}
    Call studioCheckRunning
  ${EndIf}
!macroend

!ifdef BUILD_UNINSTALLER
  !define STUDIO_PREFIX "un."
!else
  !define STUDIO_PREFIX ""
!endif

!macro customCheckAppRunning
  Call ${STUDIO_PREFIX}studioCheckRunning
!macroend

!macro customHeader
  !ifmacrondef StudioSetShortcutId
    !error "Build the Windows installer through npm run package:win:x64 to apply the Studio shell integration."
  !endif
  Var studioDirectory
  Function ${STUDIO_PREFIX}studioCheckRunning
    !ifndef BUILD_UNINSTALLER
      ; The stock uninstaller removes the entire installation directory.
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $INSTDIR != $0
        ${DirState} "$INSTDIR" $1
        ${If} $1 == 1
          StrCpy $2 "This folder already contains files. Choose an empty installation folder."
          IntOp $1 $LANGUAGE & 0x3ff
          ${If} $1 == 4
            StrCpy $2 "此目录已包含文件。请重新选择空的安装目录。"
          ${EndIf}
          MessageBox MB_OK|MB_ICONEXCLAMATION "$INSTDIR$\r$\n$2" /SD IDOK
          SetErrorLevel 87
          Quit
        ${EndIf}
      ${EndIf}
    !endif
    StrCpy $studioDirectory $INSTDIR
    Call ${STUDIO_PREFIX}studioCheckDirectory
    !ifndef BUILD_UNINSTALLER
      ; A manual reinstall can move the app. Check the location being removed too.
      ReadRegStr $studioDirectory SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $studioDirectory != $INSTDIR
        Call studioCheckDirectory
      ${EndIf}
      ${If} $installMode == "all"
        ; electron-builder also removes the per-user copy in this mode.
        ReadRegStr $studioDirectory HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
        ${If} $studioDirectory != $INSTDIR
          Call studioCheckDirectory
        ${EndIf}
      ${EndIf}
    !endif
  FunctionEnd

  ; Open for replacement without changing bytes. Check only the executables in
  ; this installation, including processes whose paths are hidden from this user.
  Function ${STUDIO_PREFIX}studioCheckExecutable
    Exch $0
    Push $1
    ; GENERIC_WRITE | DELETE, share read/write/delete, OPEN_EXISTING.
    System::Call 'kernel32::CreateFileW(w r0,i 0x40010000,i 7,p 0,i 3,i 0x80,p 0)i.r1 ?e'
    Pop $0
    ${If} $1 != -1
      System::Call 'kernel32::CloseHandle(p r1)'
      StrCpy $0 0
    ${ElseIf} $0 == 2
    ${OrIf} $0 == 3
      StrCpy $0 0
    ${EndIf}
    Pop $1
    Exch $0
  FunctionEnd

  Function ${STUDIO_PREFIX}studioCheckDirectory
    ${If} $studioDirectory == ""
      Return
    ${EndIf}
    Push $0
    Push $1
    Push $2
    StrCpy $2 0
    !ifndef BUILD_UNINSTALLER
      ${If} ${Silent}
      ${AndIf} ${isUpdated}
      ${AndIf} ${isForceRun}
        ; The app requests quit immediately after launching this installer.
        StrCpy $2 30
      ${EndIf}
    !endif

    retry:
    StrCpy $1 "$studioDirectory\${APP_EXECUTABLE_FILENAME}"
    Push $1
    Call ${STUDIO_PREFIX}studioCheckExecutable
    Pop $0
    ${If} $0 == 0
      StrCpy $1 "$studioDirectory\resources\app\dist\node\desktop\ffmpeg\ffmpeg.exe"
      Push $1
      Call ${STUDIO_PREFIX}studioCheckExecutable
      Pop $0
    ${EndIf}
    ${If} $0 != 0
      ${If} $2 > 0
        IntOp $2 $2 - 1
        Sleep 500
        Goto retry
      ${EndIf}
      DetailPrint "$1 (Windows error $0)"
      ${If} ${Silent}
        SetErrorLevel $0
        Quit
      ${EndIf}
      StrCpy $2 "Save your work and exit PopAct, then click Retry."
      IntOp $0 $LANGUAGE & 0x3ff
      ${If} $0 == 4
        StrCpy $2 "请保存工作并退出 PopAct，然后点击重试。"
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION|MB_SETFOREGROUND "$2$\r$\n$1" IDRETRY retry
      SetErrorLevel 1602
      Quit
    ${EndIf}
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd
!macroend
