!macro customInstall
  # WinShell.dll 추출 시 Windows 10 백신/파일 잠금으로 인한 쓰기 오류를 방지하기 위해
  # electron-builder 기본 바로가기 생성(WinShell::SetLnkAUMI)을 비활성화하고 내장 CreateShortCut으로 생성한다.
  !ifdef MENU_FILENAME
    CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
    CreateShortCut "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "${APP_DESCRIPTION}"
  !else
    CreateShortCut "$SMPROGRAMS\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "${APP_DESCRIPTION}"
  !endif

  ${ifNot} ${isNoDesktopShortcut}
    CreateShortCut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "${APP_DESCRIPTION}"
  ${endIf}

  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ${ifNot} ${isKeepShortcuts}
    ${if} $oldDesktopLink != ""
      Delete "$oldDesktopLink"
    ${endIf}
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"

    ${if} $oldStartMenuLink != ""
      Delete "$oldStartMenuLink"
    ${endIf}
    !ifdef MENU_FILENAME
      Delete "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk"
      RMDir "$SMPROGRAMS\${MENU_FILENAME}"
    !else
      Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    !endif
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endIf}
!macroend
