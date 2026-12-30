$ErrorActionPreference='Stop'
$root=$env:ERP_ROOT
$zip=Join-Path (Get-Location) 'patch.zip'
$parentProcess=Get-Process -Id ([int]$env:ERP_PARENT) -ErrorAction SilentlyContinue
if($parentProcess -and !$parentProcess.WaitForExit(90000)){throw 'Application still running'}
$changed=@()
try {
 if((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $env:ERP_HASH){throw 'Checksum failure'}
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $stage=Join-Path (Get-Location) 'stage'
 [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
 $files=Get-ChildItem -LiteralPath $stage -File -Recurse -Force
 foreach($file in $files){
  $rel=$file.FullName.Substring($stage.Length+1)
  if($rel -notmatch '^resources\\app\\(\.next\\.+|demo\\January-2026\.sqlite|server\\(index\.js|src\\(controllers|middleware)\\auth\.js)|desktop\.js|release\.cjs|install\.ps1|preload\.cjs|public-key\.json|version\.json)$'){throw "Unexpected file $rel"}
  $dest=Join-Path $root $rel
  $old=$null
  if(Test-Path -LiteralPath $dest){
   $old=Join-Path (Get-Location) ('old-'+$changed.Count)
   [IO.File]::Copy($dest,$old)
  }
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
  $changed+=@{dest=$dest;old=$old}
  [IO.File]::Copy($file.FullName,$dest,$true)
 }
} catch {
 $message=$_.Exception.Message
 foreach($item in $changed){
  try{
   if($item.old){[IO.File]::Copy($item.old,$item.dest,$true)}
   else{[IO.File]::Delete($item.dest)}
  }catch{$message+=" Rollback error on "+$item.dest}
 }
 Add-Type -AssemblyName System.Windows.Forms
 [void][System.Windows.Forms.MessageBox]::Show($message,'SolarERP update failed')
 exit 1
}
if($env:ERP_MODE -eq 'demo'){Start-Process -FilePath $env:ERP_EXE -ArgumentList '--solar-demo' -WorkingDirectory $root -WindowStyle Hidden}
else{Start-Process -FilePath $env:ERP_EXE -WorkingDirectory $root -WindowStyle Hidden}
