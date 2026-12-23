Unicode true
!include "MUI2.nsh"
!include "x64.nsh"

Name "A.S.T.R.A.S. Community"
OutFile "@OUTPUT@"
InstallDir "$LOCALAPPDATA\Programs\ASTRAS-Community"
InstallDirRegKey HKCU "Software\ASTRAS-Community" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
VIProductVersion "@VERSION@.0"
VIAddVersionKey /LANG=1046 "ProductName" "A.S.T.R.A.S. Community"
VIAddVersionKey /LANG=1046 "FileDescription" "Instalador do A.S.T.R.A.S. Community"
VIAddVersionKey /LANG=1046 "FileVersion" "@VERSION@"
VIAddVersionKey /LANG=1046 "LegalCopyright" "A.S.T.R.A.S. Community"
!define MUI_ICON "@ICON@"
!define MUI_UNICON "@ICON@"
!define MUI_ABORTWARNING
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "O A.S.T.R.A.S. Community requer Windows x64."
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $0 HKCU "Software\ASTRAS-Community" "InstallDir"
  ${If} $0 != ""
    ${If} ${FileExists} "$0\.astras-community-install"
      StrCpy $INSTDIR $0
    ${EndIf}
  ${EndIf}
FunctionEnd

Function CheckDirectory
  IfFileExists "$INSTDIR\.astras-community-install" directory_ok
  IfFileExists "$INSTDIR\*.*" 0 directory_ok
  MessageBox MB_ICONEXCLAMATION "Selecione uma pasta vazia para instalar o A.S.T.R.A.S. Community"
  Abort
directory_ok:
FunctionEnd

Section "Instalar"
  FindWindow $0 "" "A.S.T.R.A.S. Community"
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "Saia do A.S.T.R.A.S. Community pela bandeja do Windows antes de instalar."
    Abort
  ${EndIf}
  Call CheckDirectory
  SetOverwrite on
@PAYLOAD@
  WriteUninstaller "$INSTDIR\Desinstalar-ASTRAS.exe"
  CreateShortCut "$SMPROGRAMS\A.S.T.R.A.S. Community.lnk" "$INSTDIR\ASTRAS.exe" "" "$INSTDIR\resources\astras.ico"
  FileOpen $0 "$INSTDIR\.astras-community-install" w
  FileWrite $0 "A.S.T.R.A.S. Community"
  FileClose $0
  WriteRegStr HKCU "Software\ASTRAS-Community" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTRAS-Community" "DisplayName" "A.S.T.R.A.S. Community"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTRAS-Community" "DisplayVersion" "@VERSION@"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTRAS-Community" "DisplayIcon" "$INSTDIR\resources\astras.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTRAS-Community" "UninstallString" '$\"$INSTDIR\Desinstalar-ASTRAS.exe$\"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTRAS-Community" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTRAS-Community" "NoRepair" 1
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext current
  IfFileExists "$INSTDIR\.astras-community-install" valid
  Abort
valid:
FunctionEnd

Section "Uninstall"
  FindWindow $0 "" "A.S.T.R.A.S. Community"
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "Saia do A.S.T.R.A.S. Community pela bandeja do Windows antes de desinstalar."
    Abort
  ${EndIf}
  Delete "$SMPROGRAMS\A.S.T.R.A.S. Community.lnk"
  Delete "$INSTDIR\.astras-community-install"
  Delete "$INSTDIR\Desinstalar-ASTRAS.exe"
@CLEANUP@
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASTRAS-Community"
  DeleteRegValue HKCU "Software\ASTRAS-Community" "InstallDir"
  DeleteRegKey /ifempty HKCU "Software\ASTRAS-Community"
SectionEnd
