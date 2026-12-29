!macro customUnInstall
  ${IfNot} ${isUpdated}
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\app\desktop\remove-vault-credentials.ps1" -Runtime "$INSTDIR\${APP_EXECUTABLE_FILENAME}" -DataRoot "$APPDATA\${PRODUCT_NAME}"'
    Pop $0
    ${If} $0 != 0
      Abort "Morsbot could not remove its Windows vault credentials. Close Morsbot and retry uninstalling."
    ${EndIf}
    ; The vault helper just ran this executable. NSIS's subsequent RMDir
    ; silently leaves locked files behind and unregisters the application.
    StrCpy $0 60
    ${Do}
      ClearErrors
      Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      ${IfNot} ${Errors}
        ${ExitDo}
      ${EndIf}
      IntOp $0 $0 - 1
      ${If} $0 == 0
        SetErrorLevel 1
        Abort "Morsbot could not remove its executable. Close Morsbot and retry uninstalling."
      ${EndIf}
      Sleep 250
    ${Loop}
  ${EndIf}
!macroend
