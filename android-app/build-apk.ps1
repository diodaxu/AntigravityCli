$ErrorActionPreference = 'Stop'

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$RepoRoot = Split-Path -Parent $ScriptDir
$BuildDir = Join-Path $ScriptDir 'build'
$AssetsRoot = Join-Path $ScriptDir 'assets'
$MobileWebSrc = Join-Path $RepoRoot 'mobile-web'
$DistDir = Join-Path $RepoRoot 'dist'
$FinalApk = Join-Path $DistDir 'AntigravityMobile.apk'
$Keystore = Join-Path $ScriptDir 'antigravity-mobile.keystore'

# Locate OpenJDK 11+ & Android SDK dynamically (env vars -> PATH / Android Studio -> Unity AndroidPlayer)
$UnityAndroidCandidates = @(
  Get-ChildItem -Path 'C:\Program Files\Unity\Hub\Editor\*\Editor\Data\PlaybackEngines\AndroidPlayer' -Directory -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -ExpandProperty FullName
)

$JdkCandidates = @()
if ($env:JAVA_HOME) { $JdkCandidates += (Join-Path $env:JAVA_HOME 'bin') }
$javacCmd = Get-Command javac -ErrorAction SilentlyContinue
if ($javacCmd) { $JdkCandidates += (Split-Path -Parent $javacCmd.Source) }
foreach ($u in $UnityAndroidCandidates) { $JdkCandidates += (Join-Path $u 'OpenJDK\bin') }
$JdkBin = $JdkCandidates | Where-Object { $_ -and (Test-Path (Join-Path $_ 'javac.exe')) } | Select-Object -First 1
if (-not $JdkBin) { throw 'JDK not found. Set JAVA_HOME or install JDK 11+ (e.g. Android Studio / Unity AndroidPlayer).' }

$SdkCandidates = @()
if ($env:ANDROID_HOME) { $SdkCandidates += $env:ANDROID_HOME }
if ($env:ANDROID_SDK_ROOT) { $SdkCandidates += $env:ANDROID_SDK_ROOT }
if ($env:LOCALAPPDATA) { $SdkCandidates += (Join-Path $env:LOCALAPPDATA 'Android\Sdk') }
foreach ($u in $UnityAndroidCandidates) { $SdkCandidates += (Join-Path $u 'SDK') }
$SdkRoot = $SdkCandidates | Where-Object { $_ -and (Test-Path (Join-Path $_ 'platforms\android-34\android.jar')) } | Select-Object -First 1
if (-not $SdkRoot) { throw 'Android SDK (android-34) not found. Set ANDROID_HOME or install Android SDK API 34.' }

$BuildTools = Get-ChildItem -Path (Join-Path $SdkRoot 'build-tools') -Directory -ErrorAction SilentlyContinue |
  Where-Object {
    (Test-Path (Join-Path $_.FullName 'aapt2.exe')) -and
    (Test-Path (Join-Path $_.FullName 'd8.bat')) -and
    (Test-Path (Join-Path $_.FullName 'apksigner.bat'))
  } |
  Sort-Object -Property @{ Expression = { try { [version]($_.Name -replace '[^0-9.].*$', '') } catch { [version]'0.0.0' } } } -Descending |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $BuildTools) { throw "Android SDK build-tools (with aapt2.exe, d8.bat & apksigner.bat) not found under $SdkRoot\build-tools" }
Write-Host "      Using Android build-tools: $BuildTools"
$AndroidJar = Join-Path $SdkRoot 'platforms\android-34\android.jar'

$env:JAVA_HOME = Split-Path -Parent $JdkBin
$env:PATH = "$JdkBin;$env:PATH"

Write-Host "[1/7] Preparing build directories & syncing mobile-web assets..."
if (Test-Path $BuildDir) { Remove-Item -Recurse -Force $BuildDir }
if (Test-Path $AssetsRoot) { Remove-Item -Recurse -Force $AssetsRoot }
New-Item -ItemType Directory -Force -Path $BuildDir, "$BuildDir\gen", "$BuildDir\classes", "$BuildDir\dex", "$BuildDir\res_flat", $AssetsRoot, $DistDir | Out-Null
Copy-Item -Path "$MobileWebSrc\*" -Destination $AssetsRoot -Force

# Embed exact SHA-256 (16-hex) of core mobile-web files so native APK knows its bundled web version for OTA diffing
$sha = [System.Security.Cryptography.SHA256]::Create()
$ms = New-Object System.IO.MemoryStream
foreach ($wf in @('index.html', 'mobile.css', 'mobile.js')) {
  $fp = Join-Path $AssetsRoot $wf
  if (Test-Path $fp) {
    $bytes = [System.IO.File]::ReadAllBytes($fp)
    $ms.Write($bytes, 0, $bytes.Length)
  }
}
$hashHex = ([BitConverter]::ToString($sha.ComputeHash($ms.ToArray())).Replace('-', '').ToLower()).Substring(0, 16)
$ms.Dispose(); $sha.Dispose()
[System.IO.File]::WriteAllText((Join-Path $AssetsRoot 'bundled-web-hash.txt'), $hashHex, [System.Text.UTF8Encoding]::new($false))
Write-Host "      Embedded bundled-web-hash.txt = $hashHex"

# Sync crisp 192x192 PNG launcher icon from Desktop HD assets/icon.png (fallback to vector draw if missing)
$IconDir = Join-Path $ScriptDir 'res\mipmap-xxhdpi'
$IconPng = Join-Path $IconDir 'ic_launcher.png'
$DesktopIconPng = Join-Path $RepoRoot 'assets\icon.png'
if (Test-Path $DesktopIconPng) {
  $needSync = (-not (Test-Path $IconPng)) -or ((Get-Item $DesktopIconPng).LastWriteTimeUtc -gt (Get-Item $IconPng).LastWriteTimeUtc)
  if ($needSync) {
    New-Item -ItemType Directory -Force -Path $IconDir | Out-Null
    Add-Type -AssemblyName System.Drawing
    $srcImg = [System.Drawing.Image]::FromFile($DesktopIconPng)
    $bmp = New-Object System.Drawing.Bitmap(192, 192, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($srcImg, 0, 0, 192, 192)
    $bmp.Save($IconPng, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose(); $srcImg.Dispose()
    Write-Host "      Synced HD launcher icon from assets/icon.png -> res/mipmap-xxhdpi/ic_launcher.png"
  }
} elseif (-not (Test-Path $IconPng)) {
  New-Item -ItemType Directory -Force -Path $IconDir | Out-Null
  Add-Type -AssemblyName System.Drawing
  $bmp = New-Object System.Drawing.Bitmap(192, 192)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)),
    (New-Object System.Drawing.Point(192, 192)),
    [System.Drawing.Color]::FromArgb(255, 21, 27, 46),
    [System.Drawing.Color]::FromArgb(255, 11, 14, 20)
  )
  $g.FillRectangle($bgBrush, 0, 0, 192, 192)
  $ringBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(24, 24)),
    (New-Object System.Drawing.Point(168, 168)),
    [System.Drawing.Color]::FromArgb(255, 129, 140, 248),
    [System.Drawing.Color]::FromArgb(255, 56, 189, 248)
  )
  $pen = New-Object System.Drawing.Pen($ringBrush, 11)
  $g.DrawEllipse($pen, 30, 30, 132, 132)
  $pts = [System.Drawing.PointF[]]@(
    (New-Object System.Drawing.PointF(96, 44)),
    (New-Object System.Drawing.PointF(132, 138)),
    (New-Object System.Drawing.PointF(96, 117)),
    (New-Object System.Drawing.PointF(60, 138))
  )
  $g.FillPolygon($ringBrush, $pts)
  $bmp.Save($IconPng, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

Write-Host "[2/7] Compiling Android resources with aapt2..."
& "$BuildTools\aapt2.exe" compile --dir "$ScriptDir\res" -o "$BuildDir\res_flat\resources.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "[3/7] Linking resources & Manifest..."
& "$BuildTools\aapt2.exe" link `
  -I $AndroidJar `
  --manifest "$ScriptDir\AndroidManifest.xml" `
  --java "$BuildDir\gen" `
  --min-sdk-version 24 `
  --target-sdk-version 34 `
  -o "$BuildDir\unsigned.apk" `
  "$BuildDir\res_flat\resources.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "[4/7] Compiling Java sources (JDK 11 -> Java 11 bytecode)..."
$LibJars = @(Get-ChildItem -Path "$ScriptDir\libs" -Filter '*.jar' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
$CompileCp = (@($AndroidJar) + $LibJars) -join ';'
$JavaFiles = @(
  (Get-ChildItem -Recurse -Path "$BuildDir\gen" -Filter '*.java' | Select-Object -ExpandProperty FullName),
  (Get-ChildItem -Recurse -Path "$ScriptDir\src" -Filter '*.java' | Select-Object -ExpandProperty FullName)
) | Where-Object { $_ }
& "$JdkBin\javac.exe" -encoding UTF-8 --release 11 -classpath $CompileCp -d "$BuildDir\classes" @JavaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "[5/7] Converting bytecode to DEX via d8..."
$ClassFiles = Get-ChildItem -Recurse -Path "$BuildDir\classes" -Filter '*.class' | Select-Object -ExpandProperty FullName
$D8Inputs = @($ClassFiles) + $LibJars
& "$BuildTools\d8.bat" --min-api 24 --lib $AndroidJar --output "$BuildDir\dex" @D8Inputs
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "[6/7] Packaging classes.dex & POSIX-path assets/ into APK, then zipalign..."
Push-Location "$BuildDir\dex"
& "$JdkBin\jar.exe" uf "$BuildDir\unsigned.apk" classes.dex
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "jar uf classes.dex failed" }

# Package assets/ via jar.exe so every ZIP entry strictly uses POSIX '/' separators (avoids aapt2 Windows '\' bug!)
Push-Location $ScriptDir
& "$JdkBin\jar.exe" uf "$BuildDir\unsigned.apk" assets
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "jar uf assets failed" }

& "$BuildTools\zipalign.exe" -f -p 4 "$BuildDir\unsigned.apk" "$BuildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "[7/7] Signing & verifying APK with apksigner..."
$KeyAlias = if ($env:AG_KEY_ALIAS) { $env:AG_KEY_ALIAS } else { 'antigravity' }
$KeystorePass = if ($env:AG_KEYSTORE_PASS) { $env:AG_KEYSTORE_PASS } else { 'antigravity123' }
$KeyPass = if ($env:AG_KEY_PASS) { $env:AG_KEY_PASS } else { $KeystorePass }

if (-not (Test-Path $Keystore)) {
  Write-Host "      No local keystore found; generating dev signing keystore at $Keystore..."
  & "$JdkBin\keytool.exe" -genkeypair -v `
    -keystore $Keystore `
    -alias $KeyAlias `
    -keyalg RSA -keysize 2048 -validity 10000 `
    -storepass $KeystorePass -keypass $KeyPass `
    -dname "CN=Antigravity Mobile, OU=Dev, O=Antigravity, L=Local, ST=Local, C=CN"
  if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

& "$BuildTools\apksigner.bat" sign `
  --ks $Keystore `
  --ks-key-alias $KeyAlias `
  --ks-pass "pass:$KeystorePass" `
  --key-pass "pass:$KeyPass" `
  --out $FinalApk `
  "$BuildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

& "$BuildTools\apksigner.bat" verify --verbose $FinalApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

$sizeKB = [Math]::Round((Get-Item $FinalApk).Length / 1024, 1)
Write-Host ""
Write-Host "SUCCESS! Signed Android APK built at: $FinalApk ($sizeKB KB)"
