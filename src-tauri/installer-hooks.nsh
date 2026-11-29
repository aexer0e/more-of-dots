; Updates copy the new version over the old one without uninstalling it, so files
; that earlier versions installed and this one does not are deleted here. Only
; the files listed are deleted, and only empty folders are removed.
!macro NSIS_HOOK_POSTINSTALL
  ; The Region probe, its script and the replay server
  Delete "$INSTDIR\resources\player\wod_python_probe.dll"
  Delete "$INSTDIR\_up_\scripts\invoke-python-probe.ps1"
  Delete "$INSTDIR\_up_\tools\python-probe-dll\target\release\wod_python_probe.dll"
  RMDir "$INSTDIR\_up_\scripts"
  RMDir "$INSTDIR\_up_\tools\python-probe-dll\target\release"
  RMDir "$INSTDIR\_up_\tools\python-probe-dll\target"
  RMDir "$INSTDIR\_up_\tools\python-probe-dll"
  RMDir "$INSTDIR\_up_\tools"
  RMDir "$INSTDIR\_up_"
  Delete "$INSTDIR\wod-replay-server.exe"

  ; The .NET replay engine and its libraries
  Delete "$INSTDIR\resources\player\ReplaySim.Standalone.exe"
  Delete "$INSTDIR\resources\player\libSkiaSharp.dll"
  Delete "$INSTDIR\resources\player\sdl2.dll"
  Delete "$INSTDIR\resources\player\sdl2_image.dll"
  Delete "$INSTDIR\resources\player\sdl2_ttf.dll"
  Delete "$INSTDIR\resources\player\freetype.dll"
  Delete "$INSTDIR\resources\player\libpng16-16.dll"
  Delete "$INSTDIR\resources\player\zlib1.dll"

  ; Their notices
  Delete "$INSTDIR\resources\player\NOTICES.md"
  Delete "$INSTDIR\resources\player\THIRD-PARTY-NOTICES.txt"
  Delete "$INSTDIR\resources\player\FreeType-LICENSE.txt"
  Delete "$INSTDIR\resources\player\SDL-LICENSE.txt"
  Delete "$INSTDIR\resources\player\SDL-image-LICENSE.txt"
  Delete "$INSTDIR\resources\player\SDL-ttf-LICENSE.txt"
  Delete "$INSTDIR\resources\player\libpng-LICENSE.txt"
  Delete "$INSTDIR\resources\player\zlib-LICENSE.txt"
  Delete "$INSTDIR\resources\player\notices\skiasharp-LICENSE.txt"
  Delete "$INSTDIR\resources\player\notices\skiasharp-THIRD-PARTY-NOTICES.txt"

  ; Bundled sounds, now read from the installed game
  Delete "$INSTDIR\resources\player\audio\defeat.ogg"
  Delete "$INSTDIR\resources\player\audio\fighting.ogg"
  Delete "$INSTDIR\resources\player\audio\music.ogg"
  Delete "$INSTDIR\resources\player\audio\produce_unit.ogg"
  Delete "$INSTDIR\resources\player\audio\victory.ogg"
  RMDir "$INSTDIR\resources\player\audio"
!macroend
