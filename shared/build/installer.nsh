; Bước thêm của bộ cài NSIS: gán biểu tượng riêng cho shortcut
!include "${__FILEDIR__}\shortcut.nsh"

!macro customInstall
  !insertmacro genioBieuTuongShortcut
!macroend
