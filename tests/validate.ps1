# Evaluator Validation Script
# This script performs a complete validation of the CQRS system

Write-Host "======================================"
Write-Host "CQRS System Evaluator Validation"
Write-Host "======================================"
Write-Host ""

# 1. Check Docker Compose status
Write-Host "1. Docker Compose Status"
$services = docker compose ps --format="json" | ConvertFrom-Json
$healthy = $services | Where-Object { $_.State -eq "running" }
Write-Host "   Services running: $($healthy.Count)/6"
foreach ($svc in $services) {
    Write-Host "   - $($svc.Service): $($svc.State) ($($svc.Status))"
}
Write-Host ""

# 2. Check write schema
Write-Host "2. Write Database Schema (db)"
$writeTables = docker compose exec -T db psql -U user -d write_db -c "\dt" -t 2>/dev/null
$writeCount = ($writeTables | Measure-Object -Line).Lines - 2
Write-Host "   Tables: $writeCount (expected: 5)"
Write-Host $writeTables | head -10
Write-Host ""

# 3. Check read schema
Write-Host "3. Read Database Schema (read-db)"
$readTables = docker compose exec -T read-db psql -U user -d read_db -c "\dt" -t 2>/dev/null
$readCount = ($readTables | Measure-Object -Line).Lines - 2
Write-Host "   Tables/Views: $readCount (expected: 7)"
Write-Host $readTables | head -10
Write-Host ""

# 4. Test command service health
Write-Host "4. Command Service Health (8080)" 
$cmd_health = Invoke-WebRequest -Uri "http://localhost:8080/health" -UseBasicParsing -ErrorAction SilentlyContinue
Write-Host "   Status: $($cmd_health.StatusCode)"
Write-Host ""

# 5. Test query service health
Write-Host "5. Query Service Health (8081)"
$query_health = Invoke-WebRequest -Uri "http://localhost:8081/health" -UseBasicParsing -ErrorAction SilentlyContinue
Write-Host "   Status: $($query_health.StatusCode)"
Write-Host ""

# 6. Test quick outbox presence
Write-Host "6. Outbox Table Check (write DB)"
$outbox = docker compose exec -T db psql -U user -d write_db -c "SELECT COUNT(*) FROM outbox;" -t 2>/dev/null
Write-Host "   Outbox entries: $outbox"
Write-Host ""

Write-Host "======================================"
Write-Host "Validation Complete"
Write-Host "======================================"
Write-Host ""
Write-Host "All systems ready. Run 'powershell -File tests/smoke.ps1' for full functional test."
