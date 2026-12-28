Unicode true
!include MUI2.nsh
!include x64.nsh
Name "RoomCast"
OutFile "${OUTPUT}"
InstallDir "$PROGRAMFILES64\RoomCast"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RoomCast"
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

!macro CheckClosed UN
Function ${UN}CheckClosed
  IfFileExists "$INSTDIR\node.exe" 0 done
  again:
    ClearErrors
    FileOpen $0 "$INSTDIR\node.exe" a
    IfErrors 0 closed
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close RoomCast, then try again." /SD IDCANCEL IDRETRY again
    SetErrorLevel 2
    Quit
  closed:
    FileClose $0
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
  SetOutPath "$INSTDIR"
  File /r "${FILES}/*"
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
