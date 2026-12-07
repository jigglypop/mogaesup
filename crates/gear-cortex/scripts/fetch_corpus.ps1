<#
.SYNOPSIS
  Download and clean open-license Korean-English parallel corpora (OPUS Tatoeba v2023-04-12 &
  ManyThings/Tatoeba CC-BY-2.0, with optional OPUS TED2020 supplement) AND open-license
  Korean/English colloquial dialogue corpora (songys/Chatbot_data MIT + DailyDialog) into
  `crates/gear-cortex/data/`.

.DESCRIPTION
  Outputs UTF-8 (no BOM) files ready for `gear-cortex` v0.8.1+ CLI:
    - data/tatoeba_ko_en.tsv      : clean, concise Tatoeba `ko<TAB>en` grounding pairs
    - data/kor_eng.tsv            : `ko<TAB>en` deduplicated parallel pairs
    - data/ko_sentences.txt       : monolingual Korean sentences (1 per line)
    - data/en_sentences.txt       : monolingual English sentences (1 per line)
    - data/ko_colloquial.txt      : cleaned Korean colloquial dialogue utterances (<= 16 tokens)
    - data/ko_dialogue_pairs.tsv  : cleaned Korean `Q<TAB>A` colloquial dialogue pairs
    - data/en_colloquial.txt      : cleaned English colloquial dialogue utterances (<= 16 tokens)
    - data/en_dialogue_pairs.tsv  : cleaned English `Q<TAB>A` colloquial dialogue pairs
#>
param(
    [int]$MaxPairs = 25000,
    [int]$MaxColloquialUtterances = 20000,
    [int]$MaxDialoguePairs = 20000,
    [switch]$IncludeTed,
    [switch]$ForceDownload
)

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CrateDir = Split-Path -Parent $ScriptDir
$DataDir = Join-Path $CrateDir 'data'
$RawDir = Join-Path $DataDir 'raw'

New-Item -ItemType Directory -Force -Path $RawDir | Out-Null

$TatoebaUrl = 'https://object.pouta.csc.fi/OPUS-Tatoeba/v2023-04-12/moses/en-ko.txt.zip'
$ManyThingsUrl = 'https://www.manythings.org/anki/kor-eng.zip'
$TedUrl = 'https://object.pouta.csc.fi/OPUS-TED2020/v1/moses/en-ko.txt.zip'
$KoChatbotUrl = 'https://raw.githubusercontent.com/songys/Chatbot_data/master/ChatbotData.csv'
$EnDailyDialogUrl = 'https://huggingface.co/datasets/roskoN/dailydialog/resolve/main/train.zip'

$seen = New-Object 'System.Collections.Generic.HashSet[string]'
$tatoebaPairs = New-Object 'System.Collections.Generic.List[string]'
$pairs = New-Object 'System.Collections.Generic.List[string]'
$koLines = New-Object 'System.Collections.Generic.List[string]'
$enLines = New-Object 'System.Collections.Generic.List[string]'

$reHangul = [regex]'[\uAC00-\uD7A3]'
$reLatin = [regex]'[A-Za-z]'
$reSpaces = [regex]'\s+'
$reTedNoise = [regex]'(?i)(\((laughter|applause|music|cheering|sighs|video|audio|박수|웃음|음악|환호)\)|♪|♫|\[.*\]|^[-–—]+\s|\.\.\.)'

function Add-CleanPair([string]$koRaw, [string]$enRaw, [bool]$isTatoeba = $false) {
    if ($pairs.Count -ge $MaxPairs) { return }
    if ([string]::IsNullOrWhiteSpace($koRaw) -or [string]::IsNullOrWhiteSpace($enRaw)) { return }
    $ko = $reSpaces.Replace($koRaw.Trim(), ' ')
    $en = $reSpaces.Replace($enRaw.Trim(), ' ')
    if ($ko.Length -lt 2 -or $ko.Length -gt 180 -or $en.Length -lt 3 -or $en.Length -gt 180) { return }
    if (-not $reHangul.IsMatch($ko)) { return }
    if (-not $reLatin.IsMatch($en)) { return }
    if ($ko.Contains("`t") -or $en.Contains("`t")) { return }
    if (-not $isTatoeba) {
        # Filter verbose TED2020 stage directions and filler-heavy lecture rambles
        if ($reTedNoise.IsMatch($ko) -or $reTedNoise.IsMatch($en)) { return }
        if ($ko.Length -gt 75 -or $en.Length -gt 95) { return }
        if (($en.Split(' ').Length) -gt 15 -or ($ko.Split(' ').Length) -gt 13) { return }
    }
    $key = "$ko`t$en"
    if ($seen.Add($key)) {
        $pairs.Add($key)
        $koLines.Add($ko)
        $enLines.Add($en)
        if ($isTatoeba) {
            $tatoebaPairs.Add($key)
        }
    }
}

# 1. OPUS Tatoeba v2023-04-12 (CC-BY-2.0) — Moses parallel files (`Tatoeba.en-ko.en` + `Tatoeba.en-ko.ko`)
$tatoebaZip = Join-Path $RawDir 'opus_tatoeba_en_ko.zip'
$tatoebaExtract = Join-Path $RawDir 'opus_tatoeba'
Write-Host "[1/3] Loading OPUS Tatoeba v2023-04-12 (en-ko)..."
try {
    if ($ForceDownload -or -not (Test-Path $tatoebaZip)) {
        & curl.exe -fsSL --retry 2 --max-time 60 -o $tatoebaZip $TatoebaUrl
    }
    if (Test-Path $tatoebaZip) {
        if ($ForceDownload -or -not (Test-Path $tatoebaExtract)) {
            if (Test-Path $tatoebaExtract) { Remove-Item -Recurse -Force $tatoebaExtract }
            Expand-Archive -Path $tatoebaZip -DestinationPath $tatoebaExtract -Force
        }
        $enFile = Get-ChildItem -Path $tatoebaExtract -Filter '*.en' | Select-Object -First 1
        $koFile = Get-ChildItem -Path $tatoebaExtract -Filter '*.ko' | Select-Object -First 1
        if ($enFile -and $koFile) {
            $enReader = [System.IO.StreamReader]::new($enFile.FullName, [System.Text.Encoding]::UTF8)
            $koReader = [System.IO.StreamReader]::new($koFile.FullName, [System.Text.Encoding]::UTF8)
            try {
                while ($pairs.Count -lt $MaxPairs) {
                    $eLine = $enReader.ReadLine()
                    $kLine = $koReader.ReadLine()
                    if ($null -eq $eLine -or $null -eq $kLine) { break }
                    Add-CleanPair $kLine $eLine $true
                }
            } finally {
                $enReader.Dispose()
                $koReader.Dispose()
            }
            Write-Host "  -> OPUS Tatoeba loaded: $($tatoebaPairs.Count) clean pairs"
        }
    }
} catch {
    Write-Warning "OPUS Tatoeba download skipped: $($_.Exception.Message)"
}

# 2. ManyThings / Tatoeba curated conversational pairs (`kor.txt`: `en<TAB>ko<TAB>attribution`)
if ($pairs.Count -lt $MaxPairs) {
    $manyZip = Join-Path $RawDir 'manythings_kor_eng.zip'
    $manyExtract = Join-Path $RawDir 'manythings'
    Write-Host "[2/3] Checking ManyThings/Tatoeba kor-eng.zip..."
    try {
        if ($ForceDownload -or -not (Test-Path $manyZip)) {
            & curl.exe -fsSL --retry 2 --max-time 60 -A 'Mozilla/5.0' -o $manyZip $ManyThingsUrl
        }
        if (Test-Path $manyZip) {
            if ($ForceDownload -or -not (Test-Path $manyExtract)) {
                if (Test-Path $manyExtract) { Remove-Item -Recurse -Force $manyExtract }
                Expand-Archive -Path $manyZip -DestinationPath $manyExtract -Force
            }
            $korTxt = Get-ChildItem -Path $manyExtract -Filter 'kor.txt' | Select-Object -First 1
            if ($korTxt) {
                $reader = [System.IO.StreamReader]::new($korTxt.FullName, [System.Text.Encoding]::UTF8)
                try {
                    while ($pairs.Count -lt $MaxPairs) {
                        $line = $reader.ReadLine()
                        if ($null -eq $line) { break }
                        $cols = $line.Split("`t")
                        if ($cols.Length -ge 2) {
                            Add-CleanPair $cols[1] $cols[0] $true
                        }
                    }
                } finally {
                    $reader.Dispose()
                }
                Write-Host "  -> After ManyThings merge: Tatoeba pairs = $($tatoebaPairs.Count)"
            }
        }
    } catch {
        Write-Warning "ManyThings download skipped: $($_.Exception.Message)"
    }
}

# 3. Optional / Auto-supplement from OPUS TED2020 (strictly filtered for concise non-filler sentences)
if ($IncludeTed -or $pairs.Count -lt 12000) {
    $tedZip = Join-Path $RawDir 'opus_ted2020_en_ko.zip'
    $tedExtract = Join-Path $RawDir 'opus_ted2020'
    Write-Host "[3/3] Supplementing with filtered concise OPUS TED2020 (en-ko) up to $MaxPairs pairs..."
    try {
        if ($ForceDownload -or -not (Test-Path $tedZip)) {
            & curl.exe -fsSL --retry 2 --max-time 120 -o $tedZip $TedUrl
        }
        if (Test-Path $tedZip) {
            if ($ForceDownload -or -not (Test-Path $tedExtract)) {
                if (Test-Path $tedExtract) { Remove-Item -Recurse -Force $tedExtract }
                Expand-Archive -Path $tedZip -DestinationPath $tedExtract -Force
            }
            $enFile = Get-ChildItem -Path $tedExtract -Filter '*.en' | Select-Object -First 1
            $koFile = Get-ChildItem -Path $tedExtract -Filter '*.ko' | Select-Object -First 1
            if ($enFile -and $koFile) {
                $enReader = [System.IO.StreamReader]::new($enFile.FullName, [System.Text.Encoding]::UTF8)
                $koReader = [System.IO.StreamReader]::new($koFile.FullName, [System.Text.Encoding]::UTF8)
                try {
                    while ($pairs.Count -lt $MaxPairs) {
                        $eLine = $enReader.ReadLine()
                        $kLine = $koReader.ReadLine()
                        if ($null -eq $eLine -or $null -eq $kLine) { break }
                        Add-CleanPair $kLine $eLine $false
                    }
                } finally {
                    $enReader.Dispose()
                    $koReader.Dispose()
                }
                Write-Host "  -> After filtered OPUS TED2020 supplement: total pairs = $($pairs.Count)"
            }
        }
    } catch {
        Write-Warning "OPUS TED2020 supplement skipped: $($_.Exception.Message)"
    }
} else {
    Write-Host "[3/3] Already reached $($pairs.Count) clean Tatoeba pairs (TED2020 supplement skipped)."
}

if ($pairs.Count -eq 0) {
    throw "Failed to collect any KO-EN parallel pairs. Check network access."
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$tatoebaPath = Join-Path $DataDir 'tatoeba_ko_en.tsv'
$tsvPath = Join-Path $DataDir 'kor_eng.tsv'
$koPath = Join-Path $DataDir 'ko_sentences.txt'
$enPath = Join-Path $DataDir 'en_sentences.txt'

[System.IO.File]::WriteAllLines($tatoebaPath, $tatoebaPairs, $utf8NoBom)
[System.IO.File]::WriteAllLines($tsvPath, $pairs, $utf8NoBom)
[System.IO.File]::WriteAllLines($koPath, $koLines, $utf8NoBom)
[System.IO.File]::WriteAllLines($enPath, $enLines, $utf8NoBom)

$tatoebaBytes = (Get-Item $tatoebaPath).Length
$tsvBytes = (Get-Item $tsvPath).Length

# ============================================================================
# 4. Public Korean & English Colloquial Dialogue Corpora (Chatbot_data + DailyDialog)
# ============================================================================
$koColloquialSeen = New-Object 'System.Collections.Generic.HashSet[string]'
$koColloquialList = New-Object 'System.Collections.Generic.List[string]'
$koPairSeen = New-Object 'System.Collections.Generic.HashSet[string]'
$koPairList = New-Object 'System.Collections.Generic.List[string]'

$enColloquialSeen = New-Object 'System.Collections.Generic.HashSet[string]'
$enColloquialList = New-Object 'System.Collections.Generic.List[string]'
$enPairSeen = New-Object 'System.Collections.Generic.HashSet[string]'
$enPairList = New-Object 'System.Collections.Generic.List[string]'

$reBadChars = [regex]'[\p{Cc}\[\]{}<>|\\/*_`~^#@$%=+]'
$reMultiPunct = [regex]'([!?.,])\1{1,}'
$reEnContraction = [regex]"([A-Za-z])\s*['\u2019\u2018]\s*([A-Za-z])"
$reSpaceBeforePunct = [regex]'\s+([,.!?])'
$reMissingSpaceAfterDot = [regex]'([A-Za-z])\.([A-Za-z])'
$reUrl = [regex]'(?i)(https?://|www\.)'

function Clean-KoColloquial([string]$raw) {
    if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
    $s = $raw.Trim().Trim('"').Replace("`t", ' ')
    if ($reUrl.IsMatch($s)) { return $null }
    $s = $reBadChars.Replace($s, ' ')
    $s = $reMultiPunct.Replace($s, '$1')
    $s = $reSpaces.Replace($s, ' ').Trim()
    if ($s.Length -lt 2 -or $s.Length -gt 90) { return $null }
    if (-not $reHangul.IsMatch($s)) { return $null }
    $toks = $s.Split(' ', [System.StringSplitOptions]::RemoveEmptyEntries)
    if ($toks.Length -lt 1 -or $toks.Length -gt 16) { return $null }
    return $s
}

function Clean-EnColloquial([string]$raw) {
    if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
    $s = $raw.Trim().Replace([char]0x2019, "'").Replace([char]0x2018, "'").Replace([char]0x201C, '"').Replace([char]0x201D, '"').Replace([char]0x3002, '.').Replace("`t", ' ')
    if ($reUrl.IsMatch($s)) { return $null }
    $s = $reEnContraction.Replace($s, '$1''$2')
    $s = $reMissingSpaceAfterDot.Replace($s, '$1. $2')
    $s = $reSpaceBeforePunct.Replace($s, '$1')
    $s = $reBadChars.Replace($s, ' ')
    $s = $reMultiPunct.Replace($s, '$1')
    $s = $reSpaces.Replace($s, ' ').Trim()
    if ($s.Length -lt 3 -or $s.Length -gt 110) { return $null }
    if (-not $reLatin.IsMatch($s)) { return $null }
    if ($reHangul.IsMatch($s)) { return $null }
    $toks = $s.Split(' ', [System.StringSplitOptions]::RemoveEmptyEntries)
    if ($toks.Length -lt 2 -or $toks.Length -gt 16) { return $null }
    return $s
}

# 4a. Korean Colloquial Dialogue: songys/Chatbot_data (MIT License, Q/A everyday Korean pairs)
$koCsv = Join-Path $RawDir 'ko_chatbot_data.csv'
Write-Host "[4/5] Loading Korean colloquial dialogue corpus (songys/Chatbot_data)..."
try {
    if ($ForceDownload -or -not (Test-Path $koCsv)) {
        & curl.exe -fsSL --retry 2 --max-time 60 -o $koCsv $KoChatbotUrl
    }
    if (Test-Path $koCsv) {
        $rows = Import-Csv -Path $koCsv -Encoding UTF8
        foreach ($row in $rows) {
            $q = Clean-KoColloquial $row.Q
            $a = Clean-KoColloquial $row.A
            if ($q -and $koColloquialList.Count -lt $MaxColloquialUtterances -and $koColloquialSeen.Add($q)) {
                $koColloquialList.Add($q)
            }
            if ($a -and $koColloquialList.Count -lt $MaxColloquialUtterances -and $koColloquialSeen.Add($a)) {
                $koColloquialList.Add($a)
            }
            if ($q -and $a -and $koPairList.Count -lt $MaxDialoguePairs) {
                $pk = "$q`t$a"
                if ($koPairSeen.Add($pk)) {
                    $koPairList.Add($pk)
                }
            }
        }
        Write-Host "  -> KO colloquial utterances: $($koColloquialList.Count) | Q/A pairs: $($koPairList.Count)"
    }
} catch {
    Write-Warning "Korean colloquial corpus download skipped: $($_.Exception.Message)"
}

# 4b. English Colloquial Dialogue: DailyDialog (IJCNLP open multi-turn everyday conversations)
$enDdZip = Join-Path $RawDir 'en_dailydialog_train.zip'
$enDdExtract = Join-Path $RawDir 'en_dailydialog'
Write-Host "[5/5] Loading English colloquial dialogue corpus (DailyDialog)..."
try {
    if ($ForceDownload -or -not (Test-Path $enDdZip)) {
        & curl.exe -fsSL --retry 2 --max-time 90 -o $enDdZip $EnDailyDialogUrl
    }
    if (Test-Path $enDdZip) {
        if ($ForceDownload -or -not (Test-Path $enDdExtract)) {
            if (Test-Path $enDdExtract) { Remove-Item -Recurse -Force $enDdExtract }
            Expand-Archive -Path $enDdZip -DestinationPath $enDdExtract -Force
        }
        $ddFile = Get-ChildItem -Recurse -Path $enDdExtract -Filter 'dialogues_train.txt' | Select-Object -First 1
        if ($ddFile) {
            $reader = [System.IO.StreamReader]::new($ddFile.FullName, [System.Text.Encoding]::UTF8)
            try {
                while ($enColloquialList.Count -lt $MaxColloquialUtterances -or $enPairList.Count -lt $MaxDialoguePairs) {
                    $line = $reader.ReadLine()
                    if ($null -eq $line) { break }
                    $rawTurns = $line -split '__eou__'
                    $prevClean = $null
                    foreach ($rt in $rawTurns) {
                        $c = Clean-EnColloquial $rt
                        if ($c) {
                            if ($enColloquialList.Count -lt $MaxColloquialUtterances -and $enColloquialSeen.Add($c)) {
                                $enColloquialList.Add($c)
                            }
                            if ($prevClean -and $prevClean -ne $c -and $enPairList.Count -lt $MaxDialoguePairs) {
                                $pk = "$prevClean`t$c"
                                if ($enPairSeen.Add($pk)) {
                                    $enPairList.Add($pk)
                                }
                            }
                        }
                        $prevClean = $c
                    }
                }
            } finally {
                $reader.Dispose()
            }
            Write-Host "  -> EN colloquial utterances: $($enColloquialList.Count) | Q/A pairs: $($enPairList.Count)"
        }
    }
} catch {
    Write-Warning "English colloquial corpus download skipped: $($_.Exception.Message)"
}

$koColloquialPath = Join-Path $DataDir 'ko_colloquial.txt'
$koPairsPath = Join-Path $DataDir 'ko_dialogue_pairs.tsv'
$enColloquialPath = Join-Path $DataDir 'en_colloquial.txt'
$enPairsPath = Join-Path $DataDir 'en_dialogue_pairs.tsv'

[System.IO.File]::WriteAllLines($koColloquialPath, $koColloquialList, $utf8NoBom)
[System.IO.File]::WriteAllLines($koPairsPath, $koPairList, $utf8NoBom)
[System.IO.File]::WriteAllLines($enColloquialPath, $enColloquialList, $utf8NoBom)
[System.IO.File]::WriteAllLines($enPairsPath, $enPairList, $utf8NoBom)

Write-Host ""
Write-Host "=== Corpus Ready ==="
Write-Host "  TAT : $tatoebaPath ($($tatoebaPairs.Count) pairs, $tatoebaBytes B)"
Write-Host "  TSV : $tsvPath ($($pairs.Count) pairs, $tsvBytes B)"
Write-Host "  KO  : $koPath ($($koLines.Count) lines)"
Write-Host "  EN  : $enPath ($($enLines.Count) lines)"
Write-Host "  KO-COLLOQ : $koColloquialPath ($($koColloquialList.Count) utterances)"
Write-Host "  KO-PAIRS  : $koPairsPath ($($koPairList.Count) Q/A pairs)"
Write-Host "  EN-COLLOQ : $enColloquialPath ($($enColloquialList.Count) utterances)"
Write-Host "  EN-PAIRS  : $enPairsPath ($($enPairList.Count) Q/A pairs)"
Write-Host "  Sample KO dialogue pairs:"
for ($i = 0; $i -lt [Math]::Min(5, $koPairList.Count); $i++) {
    Write-Host "    [$($i + 1)] $($koPairList[$i])"
}
Write-Host "  Sample EN dialogue pairs:"
for ($i = 0; $i -lt [Math]::Min(5, $enPairList.Count); $i++) {
    Write-Host "    [$($i + 1)] $($enPairList[$i])"
}
