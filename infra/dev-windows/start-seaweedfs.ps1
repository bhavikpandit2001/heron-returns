# Local S3 (SeaweedFS 4.57, same as the Docker image) for development without Docker.
# Expects weed.exe in .local\seaweedfs (see README "Without Docker on Windows").
$root = Join-Path $PSScriptRoot '..\..\.local\seaweedfs'
Set-Location $root
New-Item -ItemType Directory -Force data | Out-Null
& .\weed.exe server '-dir=data' '-ip=127.0.0.1' '-ip.bind=127.0.0.1' '-s3' '-s3.port=8333' `
  '-master.volumeSizeLimitMB=512' '-volume.max=0' '-master.telemetry=false'
