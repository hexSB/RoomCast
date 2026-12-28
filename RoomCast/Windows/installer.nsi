Unicode true
!include MUI2.nsh
!include x64.nsh
Name "RoomCast"
OutFile "${OUTPUT}"
InstallDir "$PROGRAMFILES64\RoomCast"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RoomCast"
; This 32-bit installer reads the 32-bit registry, where Edge lists WebView2.
!define RUNTIME "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define MUI_ICON "${FILES}/RoomCast.ico"
!define MUI_UNICON "${FILES}/RoomCast.ico"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION OpenRoomCast
!define MUI_FINISHPAGE_RUN_TEXT "Open RoomCast"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Explorer starts RoomCast as the normal user, not as administrator.
Function OpenRoomCast
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\RoomCast.exe"'
FunctionEnd

; Windows locks the file of a running program. Versions before WebView2 ran as node.exe.
!macro CheckClosed UN
Function ${UN}CheckClosed
  StrCpy $1 "RoomCast.exe"
  again:
    IfFileExists "$INSTDIR\$1" 0 closed
    ClearErrors
    FileOpen $0 "$INSTDIR\$1" a
    IfErrors 0 free
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close RoomCast, then try again." /SD IDCANCEL IDRETRY again
    SetErrorLevel 2
    Quit
  free:
    FileClose $0
  closed:
    StrCmp $1 "node.exe" done
    StrCpy $1 "node.exe"
    Goto again
  done:
FunctionEnd
!macroend
!insertmacro CheckClosed ""
!insertmacro CheckClosed "un."

; Apps such as Discord keep the camera loaded. Windows can rename it, but not replace it.
!macro MoveCamera
  IfFileExists "$INSTDIR\RoomCastCamera.dll" 0 +4
    GetTempFileName $1 "$INSTDIR"
    Delete "$1"
    Rename "$INSTDIR\RoomCastCamera.dll" "$1"
  Delete /REBOOTOK "$1"
!macroend

Section
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "RoomCast needs 64-bit Windows." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  SetShellVarContext all
  Call CheckClosed
  !insertmacro MoveCamera
  RMDir /r "$INSTDIR\Studio"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\*.cjs"
  Delete "$INSTDIR\Node-LICENSE.txt"
  SetOutPath "$INSTDIR"
  File /r "${FILES}/*"
  ; Windows 11 and most Windows 10 PCs already have WebView2.
  ReadRegStr $0 HKLM "${RUNTIME}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "${RUNTIME}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    InitPluginsDir
    File "/oname=$PLUGINSDIR\webview2.exe" "${WEBVIEW}"
    ExecWait '"$PLUGINSDIR\webview2.exe" /silent /install' $0
    ${If} $0 != 0
      MessageBox MB_ICONEXCLAMATION "Windows could not add Microsoft Edge WebView2 (error $0). Connect to the internet and run this installer again." /SD IDOK
    ${EndIf}
  ${EndIf}
  ; This installer is 32-bit. Sysnative reaches the 64-bit tool.
  ExecWait '"$WINDIR\Sysnative\regsvr32.exe" /s "$INSTDIR\RoomCastCamera.dll"' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Windows could not add the RoomCast camera (error $0)." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\RoomCast.lnk" "$INSTDIR\RoomCast.exe"
  CreateShortcut "$DESKTOP\RoomCast.lnk" "$INSTDIR\RoomCast.exe"
  WriteRegStr HKLM "${KEY}" "DisplayName" "RoomCast"
  WriteRegStr HKLM "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${KEY}" "DisplayIcon" "$INSTDIR\RoomCast.exe"
  WriteRegStr HKLM "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKLM "${KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${KEY}" "NoRepair" 1
SectionEnd

Section Uninstall
  SetShellVarContext all
  Call un.CheckClosed
  ExecWait '"$WINDIR\Sysnative\regsvr32.exe" /s /u "$INSTDIR\RoomCastCamera.dll"'
  !insertmacro MoveCamera
  Delete "$SMPROGRAMS\RoomCast.lnk"
  Delete "$DESKTOP\RoomCast.lnk"
  RMDir /r "$INSTDIR\Studio"
  Delete "$INSTDIR\*.*"
  RMDir /REBOOTOK "$INSTDIR"
  DeleteRegKey HKLM "${KEY}"
SectionEnd
