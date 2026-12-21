# Compila el instalador del conector para NODAL v2 (correr en una PC con Windows y NinjaTrader 8).
# El código del conector y del instalador es el de la app actual, copiado tal cual: este script solo
# cambia el servidor permitido y los nombres (clase, DLL, configuración, cola), para que nunca se
# confunda con el conector de la app actual.
# Uso: powershell -ExecutionPolicy Bypass -File scripts\compilar-conector.ps1
param([string]$BaseUrl = "https://nodal-back-production.up.railway.app")

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$fuenteConector = Join-Path $repo "Conector\NodalNinjaConnector.cs"
$fuenteInstalador = Join-Path $repo "Conector\instalador\NodalConnectorPilotInstaller.cs"
$build = Join-Path $repo "tmp\conector"
$salida = Join-Path $repo "private\downloads\NODAL-Conector-V2.exe"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$ninjaBin = "C:\Program Files\NinjaTrader 8\bin"
$framework = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"
$wpf = "C:\Windows\Microsoft.NET\Framework\v4.0.30319\WPF"

foreach ($requerido in @($fuenteConector, $fuenteInstalador, $csc, (Join-Path $ninjaBin "NinjaTrader.Core.dll"), (Join-Path $ninjaBin "NinjaTrader.Gui.dll"))) {
  if (!(Test-Path -LiteralPath $requerido)) { throw "Falta el archivo requerido: $requerido" }
}
$origen = ([uri]$BaseUrl).GetLeftPart([UriPartial]::Authority)
$host_ = ([uri]$BaseUrl).Host
New-Item -ItemType Directory -Force -Path $build, (Split-Path $salida) | Out-Null

# Cada reemplazo tiene que aparecer exactamente las veces esperadas: si el código cambió, el script falla en vez de compilar algo a medias.
function Reemplazar([string]$texto, [string]$antes, [string]$despues, [int]$veces) {
  $n = [regex]::Matches($texto, [regex]::Escape($antes)).Count
  if ($n -ne $veces) { throw "Se esperaban $veces coincidencia(s) de '$antes' y hay $n." }
  return $texto.Replace($antes, $despues)
}

$conector = Get-Content -LiteralPath $fuenteConector -Raw
$conector = Reemplazar $conector 'public class NodalNinjaConnector : AddOnBase' 'public class NodalNinjaConnectorNodalV2 : AddOnBase' 1
$conector = Reemplazar $conector 'private const string ConfigFileName = "nodal-ninja-connector.config";' 'private const string ConfigFileName = "nodal-ninja-connector-nodalv2.config";' 1
$conector = [regex]::Replace($conector, '\bNodalReliableTelemetry\b', 'NodalReliableTelemetryNodalV2')
$conector = Reemplazar $conector 'Name = "NODAL Ninja Connector";' 'Name = "NODAL Ninja Connector v2";' 1
$conector = Reemplazar $conector '"nodal-ninja-telemetry.queue"' '"nodal-ninja-telemetry-nodalv2.queue"' 1
$conector = Reemplazar $conector '(uri.Host == "app.nodaltrading.com" || uri.Host == "nodal-app-preview.vercel.app")' "uri.Host == `"$host_`"" 1
$conector = Reemplazar $conector '[NODAL CONNECTOR] ' '[NODAL V2] ' 1

$instalador = Get-Content -LiteralPath $fuenteInstalador -Raw
# Sin configuración "vieja" que migrar: una sesión de la app actual no sirve en el servidor nuevo.
$instalador = Reemplazar $instalador 'LegacyConfigName = "nodal-ninja-connector.config"' 'LegacyConfigName = "nodal-ninja-connector-nodalv2-origen.config"' 1
$instalador = Reemplazar $instalador 'RuntimeConfigName = "nodal-ninja-connector-v2.config"' 'RuntimeConfigName = "nodal-ninja-connector-nodalv2.config"' 1
$instalador = Reemplazar $instalador 'RuntimeDllName = "Nodal.NinjaConnector.dll"' 'RuntimeDllName = "Nodal.NinjaConnector.NodalV2.dll"' 1
$instalador = Reemplazar $instalador 'ProductionBaseUrl = "https://app.nodaltrading.com"' "ProductionBaseUrl = `"$origen`"" 1
$instalador = Reemplazar $instalador '"https://app.nodaltrading.com", StringComparison' "`"$origen`", StringComparison" 1
$instalador = Reemplazar $instalador '"https://nodal-app-preview.vercel.app", StringComparison' "`"$origen`", StringComparison" 1
$instalador = Reemplazar $instalador 'Text = "NODAL Connector 0.19"' 'Text = "NODAL Connector 0.19 v2"' 1

$conectorBuild = Join-Path $build "NodalNinjaConnector.cs"
$instaladorBuild = Join-Path $build "Instalador.cs"
$dll = Join-Path $build "Nodal.NinjaConnector.dll"
$sinBom = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText($conectorBuild, $conector, $sinBom)
[System.IO.File]::WriteAllText($instaladorBuild, $instalador, $sinBom)

$refsConector = @((Join-Path $ninjaBin "NinjaTrader.Core.dll"), (Join-Path $ninjaBin "NinjaTrader.Gui.dll"),
  (Join-Path $framework "System.dll"), (Join-Path $framework "System.Core.dll"), (Join-Path $framework "System.Net.Http.dll"),
  (Join-Path $framework "System.Web.Extensions.dll"), (Join-Path $framework "System.Xaml.dll"),
  (Join-Path $wpf "WindowsBase.dll"), (Join-Path $wpf "PresentationCore.dll"), (Join-Path $wpf "PresentationFramework.dll"))
& $csc (@('/nologo', '/target:library', '/platform:x64', "/out:$dll") + ($refsConector | ForEach-Object { "/reference:$_" }) + @($conectorBuild))
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $dll)) { throw "No se pudo compilar el conector." }

$refsInstalador = @("System.dll", "System.Core.dll", "System.Drawing.dll", "System.Net.Http.dll", "System.Web.Extensions.dll",
  "System.Windows.Forms.dll", "System.Security.dll") | ForEach-Object { Join-Path $framework $_ }
& $csc (@('/nologo', '/target:winexe', '/platform:anycpu', "/out:$salida", "/resource:$dll,Nodal.NinjaConnector.dll") + ($refsInstalador | ForEach-Object { "/reference:$_" }) + @($instaladorBuild))
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $salida)) { throw "No se pudo compilar el instalador." }

Write-Output "INSTALADOR=$salida"
Write-Output "SHA256=$((Get-FileHash -LiteralPath $salida -Algorithm SHA256).Hash)"
