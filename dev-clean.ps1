$env:ELECTRON_RUN_AS_NODE = $null
Set-Location F:\Wavy-music
npm run dev:debug 2>&1 | Tee-Object -FilePath F:\Wavy-music\dev.log
