[CmdletBinding()]
param(
  [string]$StackName = 'mogaesup-web',
  [string]$ServerStackName = 'mogaesup-server',
  [string]$Region = 'ap-northeast-2',
  [string]$BucketName = 'mogaesup-web-960243570517-apne2',
  [string]$ExpectedAccount = '960243570517',
  [string]$DomainName = 'mogaesup.com',
  [string]$RedirectDomainName = 'www.mogaesup.com',
  [string]$HostedZoneId = 'Z05454042ZQ3PMG0TW4JR',
  # Defaults to the issued us-east-1 certificate for DomainName.
  [string]$CertificateArn,
  [switch]$ProvisionOnly,
  # Lists the stack's change set and deletes it: nothing is applied or uploaded (read it before -ProvisionOnly).
  [switch]$Preview,
  [switch]$SkipBuild,
  # Uploads to the stack as it is and does not touch its resources (the pipeline's release).
  [switch]$SkipProvision,
  # After the release, lists what the bucket holds that this build does not (files older releases shipped, source maps);
  # with -Apply, deletes them and invalidates the whole distribution once.
  [switch]$Prune,
  [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$env:AWS_PAGER = ''
$projectRoot = Split-Path -Parent $PSScriptRoot
$template = Join-Path $projectRoot 'infra/aws-static.yaml'
$dist = Join-Path $projectRoot 'dist'
if ($Apply -and -not $Prune) { throw '-Apply deletes what -Prune lists; pass both.' }
if ($Prune -and ($ProvisionOnly -or $Preview)) { throw '-Prune follows a release, which -ProvisionOnly and -Preview do not make.' }

function Invoke-Native {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
  # Windows PowerShell turns a native command's stderr progress into errors under 'Stop'.
  $ErrorActionPreference = 'Continue'
  $output = & $Arguments[0] @($Arguments | Select-Object -Skip 1)
  if ($LASTEXITCODE -ne 0) { throw "Failed: $($Arguments -join ' ')" }
  $output
}

$repoRoot = Split-Path -Parent $projectRoot
# The pipeline (.github/workflows/pipeline.yml) deploys main one run at a time and ships the build its checks made. Run
# by hand, this script builds a release only from committed files of origin's main as the remote has it now (one only
# this PC has would go live unseen, an older one would take back what main has changed since), and not while a pipeline
# run could upload too.
$inPipeline = $env:GITHUB_ACTIONS -eq 'true'
if (-not $inPipeline -and -not $ProvisionOnly -and -not $Preview) {
  if ($SkipBuild) { throw '-SkipBuild is for the pipeline, which ships the build it checked; run by hand, this script builds the release itself.' }
  $dirty = Invoke-Native git -C $repoRoot status --porcelain --untracked-files=all -- frontend package.json package-lock.json .nvmrc
  if ($dirty) { throw "Uncommitted web files would go live unreviewed; commit them first: $($dirty -join '; ')" }
  # Native stderr and exit codes read the same in Windows PowerShell 5.1 and PowerShell 7: stderr is dropped and the
  # exit code decides, and gh's JSON is read here rather than through a --jq argument whose quotes 5.1 would strip.
  $ErrorActionPreference = 'Continue'
  $head = @(& git -C $repoRoot rev-parse HEAD 2>$null)
  $remote = @(& git -C $repoRoot ls-remote --exit-code origin refs/heads/main 2>$null)
  $remoteCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  $tip = if ($remoteCode -eq 0 -and $remote.Count -gt 0 -and "$($remote[0])" -match '^([0-9a-f]{40})\s') { $Matches[1] } else { $null }
  if (-not $tip) { throw "origin's main could not be read (git ls-remote origin refs/heads/main)." }
  if ($head.Count -eq 0 -or "$($head[0])".Trim() -ne $tip) { throw "HEAD is not origin's main ($($tip.Substring(0, 12))); pull it, or push this commit first." }
  $listed = $false
  $active = 0
  if (Get-Command gh -ErrorAction SilentlyContinue) {
    $ErrorActionPreference = 'Continue'
    Push-Location $repoRoot
    try { $json = (& gh run list --workflow pipeline.yml --branch main --limit 20 --json status 2>$null) -join "`n"; $listCode = $LASTEXITCODE }
    finally { Pop-Location }
    $ErrorActionPreference = 'Stop'
    if ($listCode -eq 0) {
      try {
        $runs = ConvertFrom-Json -InputObject $json
        $active = @($runs | Where-Object { $null -ne $_ -and $_.status -ne 'completed' }).Count
        $listed = $true
      } catch { $listed = $false }
    }
  }
  if (-not $listed) {
    Write-Warning 'gh could not list the pipeline runs (install it and run gh auth login), so a pipeline run that deploys at the same time cannot be ruled out.'
  } elseif ($active -gt 0) {
    throw 'A pipeline run on main is queued or in progress and may deploy the web as well; wait for it, or use its Run workflow (target web) instead.'
  }
}
$releaseCommit = if ($inPipeline) { $env:GITHUB_SHA } else { (Invoke-Native git -C $repoRoot rev-parse HEAD | Select-Object -First 1).Trim() }
if ($releaseCommit -notmatch '^[0-9a-f]{40}$') { throw 'The commit of this release could not be read.' }

$account = (Invoke-Native aws sts get-caller-identity --query Account --output text).Trim()
if ($account -ne $ExpectedAccount) { throw "Refusing deployment to AWS account $account; expected $ExpectedAccount." }

if ($DomainName -and -not $CertificateArn -and -not $SkipProvision) {
  $CertificateArn = (Invoke-Native aws acm list-certificates --region us-east-1 --certificate-statuses ISSUED --query "CertificateSummaryList[?DomainName=='$DomainName'].CertificateArn | [0]" --output text).Trim()
  if (-not $CertificateArn -or $CertificateArn -eq 'None') { throw "No issued us-east-1 certificate for $DomainName." }
}

$overrides = @("BucketName=$BucketName")
if ($DomainName) {
  $overrides += "DomainName=$DomainName", "CertificateArn=$CertificateArn", "HostedZoneId=$HostedZoneId"
  if ($RedirectDomainName) { $overrides += "RedirectDomainName=$RedirectDomainName" }
}
# The server stack's VPC origin carries /api/*; without it the site deploys static-only.
if (-not $SkipProvision) {
  # A stack that is missing or cannot be read is an aws error on stderr, which Windows PowerShell turns into a stop under
  # 'Stop'; the exit code decides instead.
  $ErrorActionPreference = 'Continue'
  $serverOutputs = & aws cloudformation describe-stacks --region $Region --stack-name $ServerStackName --query 'Stacks[0].Outputs' --output json 2>$null
  $ErrorActionPreference = 'Stop'
  if ($LASTEXITCODE -eq 0 -and $serverOutputs) {
    $server = @{}; foreach ($item in ($serverOutputs | ConvertFrom-Json)) { $server[$item.OutputKey] = $item.OutputValue }
    if ($server.VpcOriginId -and $server.ApiPrivateDns) {
      $overrides += "ApiVpcOriginId=$($server.VpcOriginId)", "ApiPrivateDns=$($server.ApiPrivateDns)"
    }
  }
}

Push-Location $projectRoot
try {
  if (-not $SkipProvision) {
    Invoke-Native aws cloudformation validate-template --region $Region --template-body "file://$template" | Out-Null
    if ($Preview) {
      $made = (Invoke-Native aws cloudformation deploy --region $Region --stack-name $StackName --template-file $template --parameter-overrides @overrides --no-fail-on-empty-changeset --no-execute-changeset --tags application=mogaesup) -join "`n"
      if ($made -notmatch '(arn:aws[a-z-]*:cloudformation:\S+:changeSet/\S+)') { Write-Host 'No changes to the stack.'; return }
      $changeSet = $Matches[1]
      Invoke-Native aws cloudformation describe-change-set --region $Region --change-set-name $changeSet --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
      Invoke-Native aws cloudformation delete-change-set --region $Region --change-set-name $changeSet | Out-Null
      Write-Host 'Listed only; apply with -ProvisionOnly.'
      return
    }
    Invoke-Native aws cloudformation deploy --region $Region --stack-name $StackName --template-file $template --parameter-overrides @overrides --no-fail-on-empty-changeset --tags application=mogaesup
  }
  $stack = Invoke-Native aws cloudformation describe-stacks --region $Region --stack-name $StackName --query 'Stacks[0]' --output json | ConvertFrom-Json
  # A rolled-back update leaves the stack as it was before that update, which a release can go onto.
  if ($stack.StackStatus -eq 'UPDATE_ROLLBACK_COMPLETE') {
    Write-Warning 'The last stack update was rolled back (UPDATE_ROLLBACK_COMPLETE); deploying onto the stack as it stands.'
  } elseif ($stack.StackStatus -notin @('CREATE_COMPLETE', 'UPDATE_COMPLETE')) {
    throw "CloudFormation stack is not ready: $($stack.StackStatus)"
  }
  $outputs = @{}; foreach ($item in $stack.Outputs) { $outputs[$item.OutputKey] = $item.OutputValue }
  Write-Host "Stack $StackName $($stack.StackStatus): $($outputs.SiteUrl)"
  if ($ProvisionOnly) { return }

  if (-not $SkipBuild) {
    Invoke-Native npm run build
  }
  if (-not (Test-Path -LiteralPath (Join-Path $dist 'index.html'))) { throw 'dist/index.html is missing; build first.' }
  # The engine's files the page cannot start without, checked before anything is uploaded.
  $required = @(
    @{ Path = 'wasm/gaesup_core.wasm'; Type = 'application/wasm' },
    @{ Path = 'wasm/gaesup_gi.wasm'; Type = 'application/wasm' },
    @{ Path = 'gltf/man.grain'; Type = 'application/octet-stream' },
    @{ Path = 'gltf/guardians/02.grain'; Type = 'application/octet-stream' }
  )
  foreach ($asset in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $dist $asset.Path))) { throw "Required runtime file is missing: $($asset.Path)" }
  }

  # A GRN2 model can reference its directory's shared GSM2 motion dictionary.
  # Reject incomplete or mixed build artifacts before the first upload. Also
  # read back every referenced dictionary when checking the published files.
  $dictionaries = @{}
  foreach ($model in (Get-ChildItem -LiteralPath $dist -Recurse -File -Filter '*.grain')) {
    $bytes = [IO.File]::ReadAllBytes($model.FullName)
    if ($bytes.Length -lt 128 -or [BitConverter]::ToUInt32($bytes, 0) -ne 0x324e5247 -or
        [BitConverter]::ToUInt32($bytes, 4) -ne 2 -or [BitConverter]::ToUInt32($bytes, 8) -ne $bytes.Length) {
      throw "Invalid GRN2 model: $($model.FullName)"
    }
    $tag = [BitConverter]::ToUInt32($bytes, 88)
    if (-not $tag) { continue }
    $sidecar = Join-Path $model.DirectoryName '_motion.gseam'
    if (-not $dictionaries.ContainsKey($sidecar)) {
      if (-not (Test-Path -LiteralPath $sidecar -PathType Leaf)) { throw "Missing motion dictionary: $sidecar" }
      $data = [IO.File]::ReadAllBytes($sidecar)
      if ($data.Length -lt 16 -or [BitConverter]::ToUInt32($data, 0) -ne 0x324d5347 -or
          [BitConverter]::ToUInt32($data, 8) -ne $data.Length) {
        throw "Invalid GSM2 motion dictionary: $sidecar"
      }
      $dictionaries[$sidecar] = @{ Tag = [BitConverter]::ToUInt32($data, 4); Length = $data.Length }
      $required += @{ Path = $sidecar.Substring($dist.Length + 1).Replace('\', '/'); Type = 'application/octet-stream' }
    }
    $dictionary = $dictionaries[$sidecar]
    if ($dictionary.Tag -ne $tag -or $dictionary.Length -ne [BitConverter]::ToUInt32($bytes, 96)) {
      throw "Motion dictionary mismatch for $($model.FullName)"
    }
  }

  # Order: the hashed bundles (new names nothing references yet), the other files without a hash, then the engine's
  # WebAssembly and the index.html that loads it back to back, so a new script meets an old WebAssembly (or the other way
  # round) only for the seconds between the two. Old hashed chunks stay for tabs still open on the previous release.
  $bucket = "s3://$($outputs.BucketName)"
  # Scripts and stylesheets get their types named rather than guessed from the machine's MIME table.
  $immutable = 'public,max-age=31536000,immutable'
  $assets = Join-Path $dist 'assets'
  Invoke-Native aws s3 cp $assets "$bucket/assets" --recursive --region $Region '--exclude=*' '--include=*.js' --content-type 'text/javascript; charset=utf-8' --cache-control $immutable --no-progress --only-show-errors
  Invoke-Native aws s3 cp $assets "$bucket/assets" --recursive --region $Region '--exclude=*' '--include=*.css' --content-type 'text/css; charset=utf-8' --cache-control $immutable --no-progress --only-show-errors
  Invoke-Native aws s3 cp $assets "$bucket/assets" --recursive --region $Region '--exclude=*' '--include=*.wasm' --content-type 'application/wasm' --cache-control $immutable --no-progress --only-show-errors
  Invoke-Native aws s3 cp $assets "$bucket/assets" --recursive --region $Region '--exclude=*.js' '--exclude=*.css' '--exclude=*.wasm' '--exclude=*.map' --cache-control $immutable --no-progress --only-show-errors
  $typed = @(
    # Unhashed model and dictionary names must revalidate together. Keep
    # the GLB type for rolling back to an earlier release.
    @{ Pattern = '*.gseam'; Type = 'application/octet-stream'; Cache = 'no-cache' },
    @{ Pattern = '*.grain'; Type = 'application/octet-stream'; Cache = 'no-cache' },
    @{ Pattern = '*.glb'; Type = 'model/gltf-binary'; Cache = 'public,max-age=3600' },
    @{ Pattern = '*.woff2'; Type = 'font/woff2'; Cache = 'public,max-age=3600' }
  )
  # The files without a hash in their names, from a folder laid out as the site (the build, or the copy of what was live
  # before it), with the types and cache lifetimes they are served with: models, fonts and the rest, then the engine's
  # WebAssembly and index.html back to back. A release and its rollback go up the same way.
  function Send-Unhashed([string]$From) {
    # Patterns are written as one `--option=value` token: PowerShell on Linux expands a lone '*' or '/*' argument into file names.
    $excludes = @('--exclude=index.html', '--exclude=release.json', '--exclude=assets/*', '--exclude=*.map', '--exclude=wasm/*')
    foreach ($entry in $typed) { $excludes += "--exclude=$($entry.Pattern)" }
    Invoke-Native aws s3 cp $From $bucket --recursive --region $Region @excludes --cache-control 'public,max-age=3600' --no-progress --only-show-errors
    foreach ($entry in $typed) {
      Invoke-Native aws s3 cp $From $bucket --recursive --region $Region '--exclude=*' "--include=$($entry.Pattern)" '--exclude=assets/*' '--exclude=wasm/*' '--exclude=*.map' --content-type $entry.Type --cache-control $entry.Cache --no-progress --only-show-errors
    }
    # The WebAssembly keeps its name across engine releases. It goes up without a cache lifetime, so browsers and (with
    # the stack's StaticRevalidateCachePolicy) the edges ask whether it changed; unchanged bytes change nothing.
    $wasm = Join-Path $From 'wasm'
    if (Test-Path -LiteralPath $wasm) {
      Invoke-Native aws s3 cp $wasm "$bucket/wasm" --recursive --region $Region --content-type application/wasm --cache-control no-cache --no-progress --only-show-errors
    }
    Invoke-Native aws s3 cp (Join-Path $From 'index.html') "$bucket/index.html" --region $Region --cache-control 'no-cache,max-age=0,must-revalidate' --content-type 'text/html; charset=utf-8' --no-progress --only-show-errors
  }

  # Invalidations name what changes in place: the files without a content hash and release.json. The edges keep assets/
  # (Vite's bundles) and models/ (the server's catalog files, named by their SHA-256).
  $paths = @(foreach ($item in Get-ChildItem -LiteralPath $dist -Force) {
    if ($item.Name -in @('assets', 'models', 'release.json')) { continue }
    $name = [Uri]::EscapeDataString($item.Name)
    if ($item.PSIsContainer) { "/$name/*" } else { "/$name" }
  }) + '/release.json'
  # One `--option=value` token like the patterns above, in the AWS CLI's shorthand, with a reference of its own each time.
  function New-InvalidationBatch {
    "--invalidation-batch=Paths={Quantity=$($paths.Count),Items=[$($paths -join ',')]},CallerReference=$([guid]::NewGuid().ToString('N'))"
  }

  # What is live now under every name the release overwrites (all but the hashed bundles, about as large as those files
  # in the build), to put back if the published release fails its checks below. A file the release adds stays: nothing
  # the previous index.html loads names it.
  $previous = Join-Path ([IO.Path]::GetTempPath()) "mogaesup-web-previous-$([guid]::NewGuid().ToString('N'))"
  $previousLive = Join-Path $previous 'live'
  New-Item -ItemType Directory -Path $previousLive -Force | Out-Null
  $previousIndex = Join-Path $previousLive 'index.html'
  $previousRelease = Join-Path $previous 'previous-release.json'
  foreach ($item in (Get-ChildItem -LiteralPath $dist -Force | Where-Object { $_.Name -ne 'assets' })) {
    if ($item.PSIsContainer) {
      # A prefix that holds nothing yet copies nothing.
      Invoke-Native aws s3 cp "$bucket/$($item.Name)" (Join-Path $previousLive $item.Name) --recursive --region $Region '--exclude=*.map' --only-show-errors
    } else {
      # None on the first deploy, or for a file this release adds. Windows PowerShell turns redirected stderr into errors
      # under 'Stop'.
      $ErrorActionPreference = 'Continue'
      & aws s3 cp "$bucket/$($item.Name)" (Join-Path $previousLive $item.Name) --region $Region --only-show-errors 2>$null
      $copied = $LASTEXITCODE -eq 0
      $ErrorActionPreference = 'Stop'
      if (-not $copied) { Remove-Item -LiteralPath (Join-Path $previousLive $item.Name) -Force -ErrorAction SilentlyContinue }
    }
  }
  $ErrorActionPreference = 'Continue'
  & aws s3 cp "$bucket/release.json" $previousRelease --region $Region --only-show-errors 2>$null
  if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $previousRelease -Force -ErrorAction SilentlyContinue }
  $ErrorActionPreference = 'Stop'
  $published = $false
  function Restore-Previous {
    if (-not $published) { return }
    Write-Warning 'The published release failed its checks; putting the previous files without a hash, WebAssembly and index.html back.'
    if (Test-Path -LiteralPath $previousIndex) {
      Send-Unhashed $previousLive
      if (-not (Test-Path -LiteralPath $previousRelease)) {
        [IO.File]::WriteAllText($previousRelease, '{"git_commit":null}', (New-Object System.Text.UTF8Encoding $false))
      }
      Invoke-Native aws s3 cp $previousRelease "$bucket/release.json" --region $Region --cache-control no-cache --content-type 'application/json' --no-progress --only-show-errors
      Invoke-Native aws cloudfront create-invalidation --distribution-id $outputs.DistributionId (New-InvalidationBatch) --output json | Out-Null
    } else {
      Write-Warning 'There was no previous index.html to put back.'
    }
  }
  try {
    $published = $true
    Send-Unhashed $dist
    # Which commit the site runs (also for a deploy made by hand).
    $releaseFile = Join-Path $previous 'release.json'
    $utf8 = New-Object System.Text.UTF8Encoding $false
    [IO.File]::WriteAllText($releaseFile, (([ordered]@{ git_commit = $releaseCommit; deployed_at = (Get-Date).ToUniversalTime().ToString('o'); by = $(if ($inPipeline) { 'pipeline' } else { 'manual' }) }) | ConvertTo-Json -Compress), $utf8)
    Invoke-Native aws s3 cp $releaseFile "$bucket/release.json" --region $Region --cache-control no-cache --content-type 'application/json' --no-progress --only-show-errors

    $invalidation = Invoke-Native aws cloudfront create-invalidation --distribution-id $outputs.DistributionId (New-InvalidationBatch) --output json | ConvertFrom-Json
    # index.html is served without caching; the wait covers the edges' older models and engine files. One that runs out
    # leaves the checks below to decide.
    $invalidated = $false
    foreach ($attempt in 1..2) {
      try {
        Invoke-Native aws cloudfront wait invalidation-completed --distribution-id $outputs.DistributionId --id $invalidation.Invalidation.Id
        $invalidated = $true
        break
      } catch {
        Write-Host "CloudFront invalidation $($invalidation.Invalidation.Id) is still in progress ($attempt)"
      }
    }
    if (-not $invalidated) { Write-Warning "CloudFront invalidation $($invalidation.Invalidation.Id) did not finish within 20 minutes; edges keep older files until it does." }

    # The published page is this build, the API answers through the same origin, and a missing model is not the app.
    $site = $outputs.SiteUrl
    $page = Invoke-WebRequest -UseBasicParsing -Uri "$site/?verify=$([DateTime]::UtcNow.Ticks)"
    $local = [IO.File]::ReadAllText((Join-Path $dist 'index.html'))
    if ($page.Content -ne $local) { throw 'Published index.html differs from dist/index.html.' }
    # These engine files must be the uploaded build, with types the browser can load.
    foreach ($asset in $required) {
      $assetPath = Join-Path $dist $asset.Path
      $assetUrl = "$site/$($asset.Path)"
      $assetHead = Invoke-WebRequest -UseBasicParsing -Method Head -Uri $assetUrl
      if ([string]$assetHead.Headers['Content-Type'] -notlike "$($asset.Type)*") {
        throw "Unexpected runtime file content type: $($asset.Path)"
      }
      $download = [IO.Path]::GetTempFileName()
      try {
        Invoke-WebRequest -UseBasicParsing -Uri $assetUrl -OutFile $download
        if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $assetPath -Algorithm SHA256).Hash) {
          throw "Published runtime file differs from dist: $($asset.Path)"
        }
      } finally {
        Remove-Item -LiteralPath $download -Force
      }
      Write-Host "Verified runtime file: $($asset.Path)"
    }
    if ($stack.Parameters | Where-Object { $_.ParameterKey -eq 'ApiVpcOriginId' -and $_.ParameterValue }) {
      $health = Invoke-RestMethod -Uri "$site/api/health"
      if ($health.status -ne 'ok') { throw "API health through CloudFront: $($health | ConvertTo-Json -Compress)" }
      Write-Host "API through CloudFront: $($health | ConvertTo-Json -Compress)"
    }
    try {
      $missing = Invoke-WebRequest -UseBasicParsing -Method Head -Uri "$site/gltf/missing-model.grain"
      $missingType = $missing.Headers['Content-Type']
    } catch { $missingType = '' }
    if ($missingType -like 'text/html*') { throw 'A missing model returned the application HTML.' }
  } catch {
    $failure = $_
    try { Restore-Previous } catch { Write-Warning "The previous release could not be put back: $_" }
    throw $failure
  } finally {
    Remove-Item -LiteralPath $previous -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Host "Deployed and verified: $site $releaseCommit (invalidation $($invalidation.Invalidation.Id))"
  # release.json says `by: manual`; .github/scripts/deploy_bases.py has the next run deploy the build its checks made.
  if (-not $inPipeline) { Write-Host 'Built on this PC: the next pipeline run on main deploys the web again from its checked build.' }

  # Uploads never delete, so files a release dropped stay public until pruned. assets/ keeps older bundles for tabs still
  # open on them (only their source maps go), models/ is the server's catalog and release.json is written above.
  if ($Prune) {
    $keys = Invoke-Native aws s3api list-objects-v2 --bucket $outputs.BucketName --region $Region --query 'Contents[].Key' --output json | ConvertFrom-Json
    $stale = @(foreach ($key in $keys) {
      if ($key -like 'models/*' -or $key -eq 'release.json') { continue }
      if ($key -like '*.map' -or ($key -notlike 'assets/*' -and -not (Test-Path -LiteralPath (Join-Path $dist $key) -PathType Leaf))) { $key }
    })
    if ($Apply -and $stale.Count -gt 0) {
      # Only while this build is the live one: a release that went up since holds files this build does not.
      $live = (Invoke-Native aws s3 cp "$bucket/release.json" '-' --region $Region --only-show-errors) -join "`n" | ConvertFrom-Json
      if ($live.git_commit -ne $releaseCommit) { throw "The live release is now $($live.git_commit), not $releaseCommit; nothing was deleted." }
    }
    foreach ($key in $stale) {
      if ($Apply) {
        Invoke-Native aws s3 rm "$bucket/$key" --region $Region --only-show-errors | Out-Null
        Write-Host "Deleted: $key"
      } else {
        Write-Host "Not in this build: $key"
      }
    }
    if ($Apply -and $stale.Count -gt 0) {
      # The edges keep assets/ copies for a year, so the whole distribution is cleared once.
      $cleared = Invoke-Native aws cloudfront create-invalidation --distribution-id $outputs.DistributionId '--paths=/*' --output json | ConvertFrom-Json
      Write-Host "Deleted $($stale.Count) files; CloudFront invalidation $($cleared.Invalidation.Id) clears them from the edges."
    } else {
      Write-Host "$($stale.Count) files in $bucket are not in this build."
    }
  }
} finally {
  Pop-Location
}
