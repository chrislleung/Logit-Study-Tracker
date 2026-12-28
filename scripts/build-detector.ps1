$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$env:PYTHONUTF8 = '1'
$env:YOLO_CONFIG_DIR = "$PWD\dist\detector-config"
$env:YOLO_OFFLINE = 'true'
$env:PYINSTALLER_CONFIG_DIR = "$PWD\dist\pyinstaller-cache"
New-Item -ItemType Directory -Force -Path $env:YOLO_CONFIG_DIR | Out-Null
python -m PyInstaller --onedir --name distraction_detector --distpath dist/native --workpath dist/pyinstaller --specpath dist --collect-data ultralytics --hidden-import engineio.async_drivers.threading --add-data "$PWD\src\yolov8n.pt;." --add-data "$PWD\src\yolov8n-pose.pt;." --exclude-module tkinter --exclude-module IPython --exclude-module pytest --exclude-module PyQt5 --exclude-module PyQt6 --exclude-module jupyter "$PWD\src\distraction_detector.py"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& .\dist\native\distraction_detector\distraction_detector.exe --self-test
exit $LASTEXITCODE
