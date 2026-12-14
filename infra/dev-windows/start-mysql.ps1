# Local MySQL 8.4 on port 3307 for development without Docker.
# Data lives in .local\mysql\data (see README "Without Docker on Windows").
$ini = Join-Path $PSScriptRoot '..\..\.local\mysql\my.ini'
& 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqld.exe' "--defaults-file=$((Resolve-Path $ini).Path)" --console
