# Complete Docker Commands Reference

## 🚀 Quick Start Commands

### Start Everything (Clean Build)

```bash
docker compose up --build -d
```

- `--build`: Rebuilds images from scratch (compiles TypeScript)
- `-d`: Detached mode (runs in background)
- Wait ~45 seconds for all services to become healthy

### Start Everything (Use Cached Images)

```bash
docker compose up -d
```

- Faster startup using existing images
- Use when code hasn't changed

### Start and Watch Logs

```bash
docker compose up --build
```

- Runs in foreground, shows all service logs
- Press Ctrl+C to stop (containers remain running)

---

## 📊 Checking Status

### View All Services Status

```bash
docker compose ps
```

Shows: service names, status (running/healthy), ports

### Detailed Service Info

```bash
docker compose ps --format "table {{.Name}}\t{{.Status}}\t{{.Ports}}"
```

Custom formatted output

### Check If Services Are Healthy

```bash
docker compose ps --filter "health=healthy"
```

Shows only healthy services

### Check Service Health Status

```bash
docker inspect enterprise-cqrs-event-architecture-command-service-1 --format='{{.State.Health.Status}}'
```

Returns: `healthy`, `unhealthy`, or `starting`

---

## 📝 Viewing Logs

### Follow All Logs (Real-Time)

```bash
docker compose logs -f
```

- `-f`: Follow mode (tail logs)
- Shows logs from all 6 services

### View Logs for Specific Service

```bash
docker compose logs command-service
docker compose logs consumer-service
docker compose logs query-service
docker compose logs broker
docker compose logs db
docker compose logs read-db
```

### Follow Specific Service Logs

```bash
docker compose logs -f command-service
```

### View Last 100 Lines

```bash
docker compose logs --tail=100 command-service
```

### View Logs with Timestamps

```bash
docker compose logs -f -t command-service
```

### View Logs Since Specific Time

```bash
docker compose logs --since 5m command-service  # Last 5 minutes
docker compose logs --since 2h consumer-service  # Last 2 hours
```

### Search Logs for Errors

```bash
# PowerShell
docker compose logs command-service | Select-String "error" -Context 2

# Bash/Linux
docker compose logs command-service | grep -i error -A 2 -B 2
```

### Export Logs to File

```bash
docker compose logs > logs.txt
docker compose logs command-service > command-service.log
```

---

## 🛑 Stopping and Cleaning

### Stop All Services (Keep Containers)

```bash
docker compose stop
```

- Stops containers but doesn't remove them
- Fast restart with `docker compose start`

### Stop Specific Service

```bash
docker compose stop command-service
```

### Start Stopped Services

```bash
docker compose start
```

### Remove Stopped Containers

```bash
docker compose down
```

- Stops AND removes containers
- Keeps volumes (data persists)

### Remove Everything (Including Volumes)

```bash
docker compose down -v
```

- ⚠️ **WARNING**: Deletes all database data
- Use for complete clean slate

### Remove Everything + Images

```bash
docker compose down -v --rmi all
```

- Removes containers, volumes, AND images
- Forces complete rebuild on next `up`

### Remove Only Specific Service

```bash
docker compose rm -f -s -v command-service
```

- `-f`: Force removal
- `-s`: Stop before removing
- `-v`: Remove volumes

---

## 🔄 Rebuilding and Restarting

### Rebuild All Services

```bash
docker compose build
```

- Only builds images (doesn't start)
- Use when code changed

### Rebuild Specific Service

```bash
docker compose build command-service
docker compose build consumer-service
docker compose build query-service
```

### Rebuild Without Cache (Clean Build)

```bash
docker compose build --no-cache
```

- Forces full rebuild (slower but ensures freshness)

### Rebuild and Restart Service

```bash
docker compose up -d --build --force-recreate command-service
```

- Rebuilds image
- Recreates container even if config unchanged

### Restart All Services (No Rebuild)

```bash
docker compose restart
```

### Restart Specific Service

```bash
docker compose restart command-service
```

### Recreate Containers (No Build)

```bash
docker compose up -d --force-recreate
```

- Recreates containers without rebuilding images

---

## 🔍 Debugging and Inspection

### Execute Command Inside Running Container

```bash
# PostgreSQL write database
docker compose exec db psql -U postgres

# PostgreSQL read database
docker compose exec read-db psql -U postgres

# Command service shell
docker compose exec command-service sh

# Check Node.js version
docker compose exec command-service node --version

# Check TypeScript compiled files
docker compose exec command-service ls -la dist/
```

### Run One-Off Command in New Container

```bash
docker compose run --rm command-service npm run build
```

- `--rm`: Remove container after exit

### View Container Resource Usage

```bash
docker stats
```

- Shows CPU, memory, network usage (live)

### Inspect Container Details

```bash
docker inspect enterprise-cqrs-event-architecture-command-service-1
```

- Shows full container configuration (JSON)

### View Container Environment Variables

```bash
docker compose exec command-service env
```

### Check Network Connectivity

```bash
# Test database connection from command service
docker compose exec command-service ping db

# Test RabbitMQ connection
docker compose exec command-service nc -zv broker 5672
```

---

## 🗄️ Database Operations

### Connect to Write Database (Command DB)

```bash
docker compose exec db psql -U postgres -d postgres
```

Common queries:

```sql
-- List all tables
\dt

-- View products
SELECT * FROM products LIMIT 10;

-- View outbox events
SELECT id, topic, payload->>'eventType' as event_type, created_at, published_at
FROM outbox ORDER BY id DESC LIMIT 20;

-- Count unpublished events
SELECT COUNT(*) FROM outbox WHERE published_at IS NULL;

-- Exit psql
\q
```

### Connect to Read Database (Query DB)

```bash
docker compose exec read-db psql -U postgres -d postgres
```

Common queries:

```sql
-- View all tables
\dt

-- Product sales metrics
SELECT * FROM product_sales_view ORDER BY total_revenue DESC LIMIT 10;

-- Category metrics
SELECT * FROM category_metrics_view ORDER BY total_revenue DESC;

-- Customer LTV
SELECT * FROM customer_ltv_view ORDER BY total_spent DESC LIMIT 10;

-- Sync lag
SELECT
  last_processed_event_timestamp,
  EXTRACT(EPOCH FROM (NOW() - last_processed_event_timestamp)) as lag_seconds
FROM sync_status WHERE id = 1;

-- Exit psql
\q
```

### Backup Write Database

```bash
docker compose exec db pg_dump -U postgres postgres > backup_write.sql
```

### Backup Read Database

```bash
docker compose exec read-db pg_dump -U postgres postgres > backup_read.sql
```

### Restore Database from Backup

```bash
# Restore write DB
docker compose exec -T db psql -U postgres postgres < backup_write.sql

# Restore read DB
docker compose exec -T read-db psql -U postgres postgres < backup_read.sql
```

### Reset All Data (Nuclear Option)

```bash
# Stop services
docker compose down -v

# Start fresh
docker compose up -d

# Wait for initialization
sleep 45
```

---

## 🐰 RabbitMQ Operations

### Access RabbitMQ Management UI

```
URL: http://localhost:15672
Username: guest
Password: guest
```

### View Queue Stats (CLI)

```bash
docker compose exec broker rabbitmqctl list_queues
```

### View Connections

```bash
docker compose exec broker rabbitmqctl list_connections
```

### View Channels

```bash
docker compose exec broker rabbitmqctl list_channels
```

### Purge Queue (Delete All Messages)

```bash
docker compose exec broker rabbitmqctl purge_queue order-events
docker compose exec broker rabbitmqctl purge_queue product-events
docker compose exec broker rabbitmqctl purge_queue customer-events
```

### Check Broker Status

```bash
docker compose exec broker rabbitmqctl status
```

---

## 📦 Image Management

### List All Images

```bash
docker images
```

### List Project Images Only

```bash
docker images | grep enterprise-cqrs-event-architecture
```

### Remove Unused Images

```bash
docker image prune -a
```

### View Image Size

```bash
docker images enterprise-cqrs-event-architecture-command-service
```

### Tag Image for Registry

```bash
docker tag enterprise-cqrs-event-architecture-command-service:latest myregistry/command-service:v1.0
```

---

## 🌐 Network Operations

### List Networks

```bash
docker network ls
```

### Inspect Project Network

```bash
docker network inspect enterprise-cqrs-event-architecture_default
```

### View Network Connectivity

```bash
# See which containers are on the network
docker network inspect enterprise-cqrs-event-architecture_default --format='{{range .Containers}}{{.Name}} {{end}}'
```

---

## 🔧 Volume Management

### List All Volumes

```bash
docker volume ls
```

### Inspect Volume

```bash
docker volume inspect enterprise-cqrs-event-architecture_postgres-data
docker volume inspect enterprise-cqrs-event-architecture_postgres-read-data
docker volume inspect enterprise-cqrs-event-architecture_rabbitmq-data
```

### Remove Unused Volumes

```bash
docker volume prune
```

---

## 🧪 Testing and Development

### Run Smoke Tests

```bash
powershell -File .\tests\smoke.ps1
```

### Check API Health Endpoints

```bash
# Command service health
curl http://localhost:8080/health

# Query service health
curl http://localhost:8081/health

# Consumer service health
curl http://localhost:8082/health
```

### Test API Endpoints

```bash
# Create product
curl -X POST http://localhost:8080/api/products \
  -H "Content-Type: application/json" \
  -d '{"name":"Test Product","category":"test","price":10,"stock":100}'

# Create order
curl -X POST http://localhost:8080/api/orders \
  -H "Content-Type: application/json" \
  -d '{"customerId":999,"items":[{"productId":1,"quantity":1,"price":10}]}'

# Query analytics
curl http://localhost:8081/api/product-sales/1
curl http://localhost:8081/api/sync-status
```

### Watch Service Logs While Testing

```bash
# Terminal 1: Watch logs
docker compose logs -f command-service consumer-service

# Terminal 2: Run tests
powershell -File .\tests\smoke.ps1
```

---

## 🚨 Troubleshooting Commands

### Service Won't Start

```bash
# Check logs for errors
docker compose logs command-service

# Check if port already in use
netstat -ano | findstr :8080  # Windows
lsof -i :8080                  # Linux/Mac

# Force recreate
docker compose up -d --force-recreate command-service
```

### Database Connection Issues

```bash
# Check if database is healthy
docker compose ps db

# Try connecting manually
docker compose exec command-service nc -zv db 5432

# Check environment variables
docker compose exec command-service env | grep DATABASE

# Restart database
docker compose restart db
```

### RabbitMQ Connection Issues

```bash
# Check broker status
docker compose ps broker

# Check connection from service
docker compose exec command-service nc -zv broker 5672

# View consumer logs
docker compose logs consumer-service | grep -i "broker\|rabbit\|connection"

# Restart broker
docker compose restart broker
```

### High Memory Usage

```bash
# Check resource usage
docker stats

# View specific service
docker stats enterprise-cqrs-event-architecture-command-service-1

# Limit memory (add to docker-compose.yml)
# services:
#   command-service:
#     deploy:
#       resources:
#         limits:
#           memory: 512M
```

### Slow Performance

```bash
# Check CPU/memory
docker stats

# Check database queries
docker compose exec db psql -U postgres -c "SELECT * FROM pg_stat_activity;"

# Check queue depth
docker compose exec broker rabbitmqctl list_queues
```

### Container Keeps Restarting

```bash
# View recent logs
docker compose logs --tail=50 command-service

# Check exit code
docker inspect enterprise-cqrs-event-architecture-command-service-1 --format='{{.State.ExitCode}}'

# Disable restart (for debugging)
docker compose up --no-recreate command-service
```

---

## 🎯 Production Deployment

### Build for Production

```bash
# Build optimized images
docker compose build --no-cache

# Tag for registry
docker tag enterprise-cqrs-event-architecture-command-service:latest registry.example.com/command-service:1.0.0

# Push to registry
docker push registry.example.com/command-service:1.0.0
```

### Health Check Before Deployment

```bash
# All services healthy?
docker compose ps | grep "healthy"

# Run smoke tests
powershell -File .\tests\smoke.ps1

# Check sync lag
curl http://localhost:8081/api/sync-status
```

### Rolling Update

```bash
# Update one service at a time
docker compose up -d --no-deps --build command-service
docker compose up -d --no-deps --build consumer-service
docker compose up -d --no-deps --build query-service
```

### Zero-Downtime Deployment

```bash
# Scale to 2 instances
docker compose up -d --scale query-service=2

# Update image
docker compose build query-service

# Restart one at a time
docker compose up -d --no-deps --scale query-service=2 query-service
```

---

## 📋 Common Workflows

### Daily Development Workflow

```bash
# Morning: Start everything
docker compose up -d

# Code changes made...

# Rebuild and restart affected service
docker compose up -d --build command-service

# View logs
docker compose logs -f command-service

# Run tests
powershell -File .\tests\smoke.ps1

# End of day: Stop
docker compose stop
```

### Complete Reset Workflow

```bash
# Stop and remove everything
docker compose down -v --rmi all

# Clean Docker system
docker system prune -a --volumes

# Fresh start
docker compose up --build -d

# Wait for health
sleep 45

# Verify
docker compose ps
```

### Debug Event Flow

```bash
# Terminal 1: Watch outbox
docker compose exec db psql -U postgres -c "SELECT id, topic, payload->>'eventType', published_at FROM outbox ORDER BY id DESC;"

# Terminal 2: Watch consumer
docker compose logs -f consumer-service

# Terminal 3: Watch RabbitMQ
docker compose exec broker watch rabbitmqctl list_queues

# Terminal 4: Create test order
curl -X POST http://localhost:8080/api/orders ...

# Terminal 5: Check read model
docker compose exec read-db psql -U postgres -c "SELECT * FROM product_sales_view;"
```

---

## 🔑 Environment Variables

### View All Environment Variables

```bash
docker compose exec command-service env
```

### Override Environment Variables

```bash
# Create .env file (already exists as .env.example)
cp .env.example .env

# Edit .env with your values

# Restart to apply
docker compose down
docker compose up -d
```

### Set Temporary Environment Variable

```bash
DATABASE_URL=postgresql://postgres:postgres@db:5432/postgres docker compose up -d
```

---

## 📊 Monitoring and Metrics

### Real-Time Container Stats

```bash
docker stats --format "table {{.Container}}\t{{.CPUPerc}}\t{{.MemUsage}}"
```

### Check Disk Usage

```bash
docker system df
```

### Detailed Disk Usage

```bash
docker system df -v
```

### Export Metrics

```bash
docker stats --no-stream --format "{{.Container}},{{.CPUPerc}},{{.MemUsage}}" > metrics.csv
```

---

## 🆘 Emergency Commands

### Kill All Containers Immediately

```bash
docker compose kill
```

### Emergency Stop (No Graceful Shutdown)

```bash
docker kill $(docker ps -q)
```

### Remove All Containers (Nuclear)

```bash
docker rm -f $(docker ps -aq)
```

### Clean Everything (Complete Reset)

```bash
docker compose down -v --rmi all
docker system prune -a --volumes -f
docker network prune -f
docker volume prune -f
```

---

## 📚 Additional Resources

### View Docker Compose Config

```bash
docker compose config
```

### Validate docker-compose.yml

```bash
docker compose config --quiet
echo $?  # 0 = valid, 1 = invalid
```

### Get Docker Compose Version

```bash
docker compose version
```

### View Docker Info

```bash
docker info
```

---

**💡 Tip**: Add these commands to your `~/.bashrc` or PowerShell profile as aliases for faster access!

**Example Aliases** (PowerShell):

```powershell
function dcup { docker compose up -d --build }
function dcdown { docker compose down -v }
function dclogs { docker compose logs -f $args }
function dcps { docker compose ps }
function dcrestart { docker compose restart $args }
```

**Example Aliases** (Bash):

```bash
alias dcup='docker compose up -d --build'
alias dcdown='docker compose down -v'
alias dclogs='docker compose logs -f'
alias dcps='docker compose ps'
alias dcrestart='docker compose restart'
```
