@echo off
setlocal enableextensions
title Natures Natural India - replace product images

rem ============================================================
rem  Double-click this file. It will:
rem    1) unpack the client's image zip/rar files into one folder
rem    2) run a TEST (writes nothing) that lists the products whose images change
rem    3) only if you type the database name, replace the images for real
rem  Only the IMAGES of the 14 products below change. Nothing else is touched,
rem  nothing is deleted (old images stay on Cloudinary), a backup is saved first.
rem  Settings (change only if your files are somewhere else):
rem ============================================================
set "DOWNLOADS=%USERPROFILE%\Downloads"
set "IMAGES=%USERPROFILE%\oil-images"

rem  existing-product-slug=client-image-folder-slug   (no "=" means the same slug)
set "LIST=organic-sweet-almond-oil=almond-oil,grape-seed-oil,ginger-essential-oil=ginger-oil,nutmeg-oil,melissa-oil,helichrysum-oil,ginger-oil,garlic-oil,galangal-oil,dill-seed-oil,davana-oil,clove-leaf-oil,ambrette-seed-oil,aloe-vera-ayurvedic-herbal-oil=aloe-vera"

cd /d "%~dp0..\.."
echo Backend folder: %CD%
echo Zip/rar files are read from: %DOWNLOADS%
echo Images are unpacked into:    %IMAGES%
echo.

if not exist "package.json" (
  echo PROBLEM: this file must stay inside the project at backend\migration\oils\
  goto :end
)
where node >nul 2>nul || (echo PROBLEM: Node.js is not installed. & goto :end)
if not exist ".env" if not exist "migration\.env" (
  echo PROBLEM: backend\.env not found. It must contain MONGO_URI and the Cloudinary keys.
  goto :end
)

if not exist "%IMAGES%" mkdir "%IMAGES%"

echo === Step 1: unpacking images ===
for %%Z in ("%DOWNLOADS%\*Liquid_Herbal_Extract*.zip" "%DOWNLOADS%\*Ayurvedic_Herbal_oil*.zip") do (
  echo Unzipping %%~nxZ
  powershell -NoProfile -Command "Expand-Archive -LiteralPath '%%~fZ' -DestinationPath '%IMAGES%' -Force"
)
set "SEVENZ=C:\Program Files\7-Zip\7z.exe"
if exist "%SEVENZ%" (
  for %%R in ("%DOWNLOADS%\*Organic_Essential_Oils*.rar" "%DOWNLOADS%\*Organic_Carrier_Oils*.rar") do (
    echo Extracting %%~nxR
    "%SEVENZ%" x -y -o"%IMAGES%" "%%~fR" >nul
  )
) else (
  echo 7-Zip not found: if "Organic Essential Oils" / "Organic Carrier Oils" are not in %IMAGES% yet,
  echo right-click the two .rar files and extract them into that folder.
)
echo.

if not exist "node_modules" (
  echo Installing packages, please wait...
  call npm install
)

echo === Step 2: TEST (nothing is written) ===
call npm run import:oils:dry -- --images-dir "%IMAGES%" --only-set-images --set-images "%LIST%" > "%IMAGES%\replace-images-test.txt" 2>&1
findstr /B /C:"database:" /C:"WOULD SET" /C:"  - " /C:"PROBLEMS" "%IMAGES%\replace-images-test.txt"
echo.
echo The full report is saved in: %IMAGES%\replace-images-test.txt
echo.
findstr /C:"PROBLEMS (0)" "%IMAGES%\replace-images-test.txt" >nul
if errorlevel 1 (
  echo STOP: the report lists PROBLEMS. Send a screenshot of it. Nothing was written.
  goto :end
)

echo === Step 3: REAL run ===
echo Nothing has been written so far. Type the database name shown on the "database:" line above
echo to replace the images for real, or just press Enter to stop here.
set "DB="
set /p "DB=Database name: "
if "%DB%"=="" (
  echo Stopped. Nothing was written.
  goto :end
)
call npm run import:oils -- --images-dir "%IMAGES%" --only-set-images --set-images "%LIST%" --confirm-db %DB%
echo.
echo Done. Open the product pages and check the images (hard refresh: Ctrl+Shift+R).

:end
echo.
pause
