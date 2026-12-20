!macro customInstall
  SetRegView 64
  ClearErrors
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  ${If} $0 != 1
    File /oname=$PLUGINSDIR\vc_redist.x64.exe "${PROJECT_DIR}\build-resources\mongodb\redist\vc_redist.x64.exe"
    ExecWait '"$PLUGINSDIR\vc_redist.x64.exe" /install /quiet /norestart' $1
    ${If} $1 != 0
    ${AndIf} $1 != 3010
    ${AndIf} $1 != 1638
      MessageBox MB_ICONSTOP|MB_OK "The Microsoft Visual C++ runtime could not be installed (code $1). DigiShop setup cannot continue."
      Abort
    ${EndIf}
    Delete "$PLUGINSDIR\vc_redist.x64.exe"
  ${EndIf}
  SetRegView 32
!macroend
