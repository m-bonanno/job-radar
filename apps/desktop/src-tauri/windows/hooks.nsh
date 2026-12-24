; The Windows installer's own steps (tauri.conf.json, bundle > windows > nsis > installerHooks).

; The page's files have a new name in each release, and the installer only writes over what it knows: without this every
; update would leave the old ones behind. First the app is closed (the installer's own step, which asks; it does it again
; after this and finds nothing open), so a person who says no keeps the app they had.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  RMDir /r "$INSTDIR\server"
!macroend

; The uninstaller takes away the start with the computer, while «autostart-set» (main.rs: already turned on once) stays
; with the person's data: installed again, the app would never start by itself. While it is on, that note goes too, so
; the next first run turns it on again; turned off by the person, it stays off.
!macro NSIS_HOOK_PREUNINSTALL
  Push $0
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  ${If} $0 != ""
    Delete "$APPDATA\${BUNDLEID}\autostart-set"
  ${EndIf}
  Pop $0
!macroend

; The app's Node was node.exe up to 0.53.0, job-radar-node.exe since. An update («Aggiorna ora», or a new installer
; run over the old one without uninstalling it first) leaves the old files in place, and the uninstaller only knows
; the new names: the old Node goes here, after the new one is in place.
!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\node.exe"
  ; Windows keeps a program's icon in memory: SHCNE_ASSOCCHANGED makes it read the new one, or the desktop shows the old
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend
