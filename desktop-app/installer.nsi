; ARASGROUP Control installer (same identity as 1.0.x so every new version
; upgrades the installed copy in place instead of adding a second app).
; Built by build-installer.ps1, which passes:
;   /DVERSION=x.y.z  /DSOURCE_DIR=<win-unpacked folder>  /DUNINSTALL_PASSWORD=<from main.js>
!ifndef VERSION
  !error "VERSION is not defined - run build-installer.ps1"
!endif
!ifndef SOURCE_DIR
  !error "SOURCE_DIR is not defined - run build-installer.ps1"
!endif
!ifndef UNINSTALL_PASSWORD
  !error "UNINSTALL_PASSWORD is not defined - run build-installer.ps1"
!endif

Unicode true
RequestExecutionLevel user

Name "ARASGROUP Control"
OutFile "build-setup\ARASGROUP Control Setup ${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\ARASGROUP Control"
InstallDirRegKey HKCU "Software\ARASGROUP Control" "InstallPath"

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!define MUI_ABORTWARNING
!define MUI_ICON "assets\icon.ico"
!define MUI_UNICON "assets\icon.ico"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ARASGROUP Control"

Section "Install"
  ; Upgrade: the running copy locks its files, so close it first.
  nsExec::Exec 'taskkill /F /IM "ARASGROUP Control.exe"'
  Sleep 1500

  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*"

  WriteRegStr HKCU "Software\ARASGROUP Control" "InstallPath" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "ARASGROUP Control"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "ARASGROUP"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall ARASGROUP Control.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\ARASGROUP Control.exe"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

  CreateDirectory "$SMPROGRAMS\ARASGROUP Control"
  CreateShortCut "$SMPROGRAMS\ARASGROUP Control\ARASGROUP Control.lnk" "$INSTDIR\ARASGROUP Control.exe" "--no-sandbox --disable-gpu"
  CreateShortCut "$DESKTOP\ARASGROUP Control.lnk" "$INSTDIR\ARASGROUP Control.exe" "--no-sandbox --disable-gpu"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ARASGROUP Control" '"$INSTDIR\ARASGROUP Control.exe" --no-sandbox --disable-gpu'
  WriteUninstaller "$INSTDIR\Uninstall ARASGROUP Control.exe"

  ; Start the new version right away (it stays in the tray if already signed in).
  Exec '"$INSTDIR\ARASGROUP Control.exe" --no-sandbox --disable-gpu'
SectionEnd

; Removing the app needs the administrator password (the same one that
; protects stopping the monitoring inside the app).
Function un.onInit
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error cancelUninstall

  ${NSD_CreateLabel} 0 12u 100% 24u "Administrator password is required to remove ARASGROUP Control."
  Pop $0
  ${NSD_CreatePassword} 0 42u 100% 12u ""
  Pop $1
  nsDialogs::Show

  ${NSD_GetText} $1 $2
  StrCmp $2 "${UNINSTALL_PASSWORD}" allowUninstall
  MessageBox MB_ICONSTOP "Incorrect administrator password. The application was not removed."
  Abort

  allowUninstall:
  Return

  cancelUninstall:
  Abort
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM "ARASGROUP Control.exe"'
  Sleep 1000
  Delete "$DESKTOP\ARASGROUP Control.lnk"
  Delete "$SMPROGRAMS\ARASGROUP Control\ARASGROUP Control.lnk"
  RMDir "$SMPROGRAMS\ARASGROUP Control"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ARASGROUP Control"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\ARASGROUP Control"
  RMDir /r "$INSTDIR"
SectionEnd
