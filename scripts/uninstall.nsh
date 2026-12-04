!macro customUnInstall
  ${IfNot} ${isUpdated}
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\app\desktop\remove-vault-credentials.ps1" -Runtime "$INSTDIR\${APP_EXECUTABLE_FILENAME}" -DataRoot "$APPDATA\${PRODUCT_NAME}"'
    Pop $0
    ${If} $0 != 0
      Abort "Morsbot could not remove its Windows vault credentials. Close Morsbot and retry uninstalling."
    ${EndIf}
  ${EndIf}
!macroend
