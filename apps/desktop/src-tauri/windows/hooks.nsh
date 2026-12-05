; The Windows installer's own steps (tauri.conf.json, bundle > windows > nsis > installerHooks).

; The app's Node was node.exe up to 0.53.0, job-radar-node.exe since. An update («Aggiorna ora», or a new installer
; run over the old one without uninstalling it first) leaves the old files in place, and the uninstaller only knows
; the new names: the old Node goes here, after the new one is in place.
!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\node.exe"
!macroend
