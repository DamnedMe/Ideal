; Custom steps of the NSIS package. People install Ideal with Ideal Setup
; (installer/windows), which runs this package silently and shows its own window;
; electron-updater runs the same package for auto-updates, and Settings › Apps runs
; its uninstaller. Context-menu integration (per-user): right-clicking a folder or
; the empty area inside a folder offers "Open with Ideal". The file association for
; .md comes from electron-builder's fileAssociations and can be turned off.
;
; Choices passed by Ideal Setup and remembered for updates (HKCU\Software\Ideal\Setup):
;   --ideal-menu=0|1   "Open with Ideal" on folders (default 1)
;   --ideal-md=0|1     .md files open with Ideal (default 1)
; Desktop shortcut: electron-builder's own --no-desktop-shortcut.

!define IDEAL_SETUP_EXE "resources\setup\ideal-setup.exe"
!define IDEAL_CHOICES_KEY "Software\Ideal\Setup"

; ${VAR} = --ideal-NAME=… on the command line, else the remembered value, else 1
!macro idealChoice NAME VAR
  ${GetParameters} $R9
  ClearErrors
  ${GetOptions} $R9 "--ideal-${NAME}=" ${VAR}
  ${If} ${Errors}
    ClearErrors
    ReadRegStr ${VAR} HKCU "${IDEAL_CHOICES_KEY}" "${NAME}"
  ${EndIf}
  ${If} ${VAR} != "0"
    StrCpy ${VAR} "1"
  ${EndIf}
  WriteRegStr HKCU "${IDEAL_CHOICES_KEY}" "${NAME}" ${VAR}
!macroend

!macro customInit
  ; silent auto-update started by Ideal: show Ideal Setup's progress window while
  ; this package works. It runs from %TEMP%, as the install folder is being replaced,
  ; and closes by itself when this process ends. Versions before 1.0.0 have no
  ; window to show: the update just runs silently.
  ${If} ${Silent}
  ${AndIf} ${isUpdated}
  ${AndIf} ${FileExists} "$INSTDIR\${IDEAL_SETUP_EXE}"
    ClearErrors
    CopyFiles /SILENT "$INSTDIR\${IDEAL_SETUP_EXE}" "$TEMP\ideal-setup-update.exe"
    ${IfNot} ${Errors}
      System::Call 'kernel32::GetCurrentProcessId() i.r9'
      Exec '"$TEMP\ideal-setup-update.exe" --update --pid $9 --version ${VERSION}'
    ${EndIf}
    ClearErrors
  ${EndIf}
!macroend

!macro customInstall
  ; keys written by the installers before the rename (DamnedIDE)
  DeleteRegKey HKCU "Software\Classes\Directory\shell\DamnedIDE"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\DamnedIDE"

  Var /GLOBAL idealMenu
  Var /GLOBAL idealMd
  !insertmacro idealChoice "menu" $idealMenu
  !insertmacro idealChoice "md" $idealMd

  ${If} $idealMenu == "1"
    WriteRegStr HKCU "Software\Classes\Directory\shell\Ideal" "" "Open with Ideal"
    WriteRegStr HKCU "Software\Classes\Directory\shell\Ideal" "Icon" "$INSTDIR\Ideal.exe,0"
    WriteRegStr HKCU "Software\Classes\Directory\shell\Ideal\command" "" '"$INSTDIR\Ideal.exe" "%1"'

    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Ideal" "" "Open with Ideal"
    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Ideal" "Icon" "$INSTDIR\Ideal.exe,0"
    WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Ideal\command" "" '"$INSTDIR\Ideal.exe" "%V"'
  ${Else}
    DeleteRegKey HKCU "Software\Classes\Directory\shell\Ideal"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Ideal"
  ${EndIf}

  ; registerFileAssociations (fileAssociations in electron-builder.yml) ran just
  ; before: undo it when .md files should keep their current app
  ${If} $idealMd == "0"
    !insertmacro APP_UNASSOCIATE "md" "Markdown"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${EndIf}
!macroend

!macro customUnInit
  ; uninstall from Settings › Apps (not silent, not an update, not the classic
  ; fallback): hand over to Ideal Setup's window, which runs this uninstaller
  ; silently. It runs from %TEMP%, as the install folder is being removed.
  ${IfNot} ${Silent}
    ${GetParameters} $R9
    ClearErrors
    ${GetOptions} $R9 "--ideal-classic" $R8
    ${If} ${Errors}
    ${AndIf} ${FileExists} "$INSTDIR\${IDEAL_SETUP_EXE}"
      ClearErrors
      CopyFiles /SILENT "$INSTDIR\${IDEAL_SETUP_EXE}" "$TEMP\ideal-setup-uninstall.exe"
      ${IfNot} ${Errors}
        Exec '"$TEMP\ideal-setup-uninstall.exe" --uninstall --dir "$INSTDIR"'
        ${IfNot} ${Errors}
          Quit
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ClearErrors
  ${EndIf}
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Ideal"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Ideal"
  ; the choices stay for the reinstall that follows an update
  ${IfNot} ${isUpdated}
    DeleteRegKey HKCU "${IDEAL_CHOICES_KEY}"
  ${EndIf}
!macroend
