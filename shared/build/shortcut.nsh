; Gán biểu tượng riêng cho shortcut Desktop và Start Menu
!macro genioBieuTuongShortcut
  FindFirst $R7 $R8 "$INSTDIR\resources\bieu-tuong-*.ico"
  ${if} $R8 != ""
    StrCpy $R9 "$INSTDIR\resources\$R8"
    ${if} ${FileExists} "$newDesktopLink"
      CreateShortCut "$newDesktopLink" "$appExe" "" "$R9" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${endif}
    ${if} ${FileExists} "$newStartMenuLink"
      CreateShortCut "$newStartMenuLink" "$appExe" "" "$R9" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
    ${endif}
  ${endif}
  FindClose $R7
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend
