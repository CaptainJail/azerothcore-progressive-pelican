; Cierra unicamente el sidecar Node del visor instalado antes de reemplazar
; resources\viewer\node.exe. Las versiones antiguas podian dejar ese proceso
; huerfano tras cerrar el launcher y Windows impedia sobrescribir el binario.
!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Cerrando el visor 3D de la version anterior..."
  nsExec::ExecToLog 'powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand JABFAHIAcgBvAHIAQQBjAHQAaQBvAG4AUAByAGUAZgBlAHIAZQBuAGMAZQAgAD0AIAAnAFMAaQBsAGUAbgB0AGwAeQBDAG8AbgB0AGkAbgB1AGUAJwAKACQAcgBvAG8AdAAgAD0AIABKAG8AaQBuAC0AUABhAHQAaAAgACQAZQBuAHYAOgBMAE8AQwBBAEwAQQBQAFAARABBAFQAQQAgACcARgBvAHIAZwBlACAAbwBmACAAQQB6AGUAcgBvAHQAaABcAHIAZQBzAG8AdQByAGMAZQBzAFwAdgBpAGUAdwBlAHIAJwAKAEcAZQB0AC0AQwBpAG0ASQBuAHMAdABhAG4AYwBlACAAVwBpAG4AMwAyAF8AUAByAG8AYwBlAHMAcwAgAC0ARgBpAGwAdABlAHIAIAAiAE4AYQBtAGUAPQAnAG4AbwBkAGUALgBlAHgAZQAnACIAIAB8ACAAVwBoAGUAcgBlAC0ATwBiAGoAZQBjAHQAIAB7ACAAJABfAC4ARQB4AGUAYwB1AHQAYQBiAGwAZQBQAGEAdABoACAALQBhAG4AZAAgACQAXwAuAEUAeABlAGMAdQB0AGEAYgBsAGUAUABhAHQAaAAuAFMAdABhAHIAdABzAFcAaQB0AGgAKAAkAHIAbwBvAHQALAAgAFsAUwB5AHMAdABlAG0ALgBTAHQAcgBpAG4AZwBDAG8AbQBwAGEAcgBpAHMAbwBuAF0AOgA6AE8AcgBkAGkAbgBhAGwASQBnAG4AbwByAGUAQwBhAHMAZQApACAAfQAgAHwAIABGAG8AcgBFAGEAYwBoAC0ATwBiAGoAZQBjAHQAIAB7ACAAUwB0AG8AcAAtAFAAcgBvAGMAZQBzAHMAIAAtAEkAZAAgACQAXwAuAFAAcgBvAGMAZQBzAHMASQBkACAALQBGAG8AcgBjAGUAIAAtAEUAcgByAG8AcgBBAGMAdABpAG8AbgAgAFMAaQBsAGUAbgB0AGwAeQBDAG8AbgB0AGkAbgB1AGUAIAB9AAoAZQB4AGkAdAAgADAA'
  Pop $0
  Sleep 500
!macroend

; NSIS no borra archivos de instalaciones anteriores: elimina restos del visor
; que ya no se incluyen (scripts viejos y paquetes fuera de @roboto_).
!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Limpiando restos del visor 3D de versiones anteriores..."
  Delete "$INSTDIR\resources\viewer\extract.mjs"
  Delete "$INSTDIR\resources\viewer\package-lock.json"
  Push $0
  Push $1
  FindFirst $0 $1 "$INSTDIR\resources\viewer\node_modules\*.*"
  loop:
    StrCmp $1 "" done
    StrCmp $1 "." next
    StrCmp $1 ".." next
    StrCmp $1 "@roboto_" next
    RMDir /r "$INSTDIR\resources\viewer\node_modules\$1"
    Delete "$INSTDIR\resources\viewer\node_modules\$1"
  next:
    FindNext $0 $1
    Goto loop
  done:
    FindClose $0
  Pop $1
  Pop $0
!macroend
